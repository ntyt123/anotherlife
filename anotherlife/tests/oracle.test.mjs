import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness } from './harness.mjs';
import { oracleExcerpt } from '../lib/oracle-context.mjs';

const threads='memory/simulator-threads-test.json', notes='memory/simulator-notes-test.json';
const pair=(question,answer)=>[{role:'user',content:question},{role:'assistant',content:answer}];
const payload=r=>r.messages.map(m=>m.content[0].text).join('\n');
async function setup(t,{agent=false,messages=[],stream,fetchImpl,summary}={}) {
  const e=await createHarness({stream,fetchImpl});t.after(e.cleanup);
  const s=e.api.defaultState();s.gameId='test';s.phase='play';s.config.oracleAgent=agent;
  s.config.assistant={provider:'test',model:'answer'};
  s.config.summary=summary??{provider:'test',model:'memory'};
  s.transcript=[{role:'assistant',seq:1,body:'渡船还没有到。'}];
  s.npcs=[{姓名:'童遥',里性格:'旧答独有标记'}, {姓名:'余溪',表性格:'爽利标记',里性格:'谨慎标记',当前状态:'打算远行',背景:'码头长大',私有字段:'未选字段'}];
  e.seed('test',s);
  e.files.set(notes,JSON.stringify({items:[{id:'one',title:'旧设想',body:'收藏的旧方案'}]}));
  const other={id:'b',messages:pair('另一个线程','不可带入')};
  e.files.set(threads,JSON.stringify({active:'a',threads:[{id:'a',messages},other]}));
  const original=e.files.get(e.api.statePath('test')),book=e.files.get(notes);
  return {e,ask:async text=>{
    const result=await e.call('assistantChat',{gameId:'test',text});assert.equal(result.ok,true,result.msg);
    assert.equal(e.files.get(e.api.statePath('test')),original);assert.equal(e.files.get(notes),book);
    const db=JSON.parse(e.files.get(threads));assert.deepEqual(db.threads[1],other);
    assert.deepEqual(db.threads[0].messages.slice(0,-2),messages);assert.equal(db.threads[0].messages.at(-2).content,text);
    assert.doesNotMatch(JSON.stringify(e.requests),/另一个线程|不可带入/);
    return e.requests.at(-1);
  }};
}
async function* reply(text,kind='stop') {
  yield {type:'text-delta',index:0,text};yield {type:'finish',reason:{kind}};
}
for(const agent of [false,true])test((agent?'助手':'普通')+'神谕按作者意图讨论下一轮，现实查证与局内资料分开，短追问放在末尾',async t=>{
  const messages=[...pair('想让余溪转行，暂不考虑搬家','还可以找童遥'),...pair('不靠熟人，换个起点','另一种备选')];
  const {e,ask}=await setup(t,{agent,messages,stream:()=>reply('接上一句')});
  const r=await ask('那下一轮呢？');assert.equal(e.requests.length,1);
  for(const phrase of ['怎么实现','假设','不改成','可选建议','下一轮','性格是线索','玩家最新明确','不换词重提','公开事实','短追问','不修改游戏数据']) assert.ok(r.system.includes(phrase),phrase);
  assert.doesNotMatch(r.system,/以笔记为准|先看下方【正文目录】|这一轮没有工具可用/);
  const body=payload(r);assert.ok(body.endsWith('【玩家本次提问】\n那下一轮呢？'));
  assert.match(body,/不靠熟人，换个起点/);assert.doesNotMatch(body,/未选字段|旧答独有标记/);
  if(agent){
    for(const name of ['read_turns','get_state','read_note','web_search','read_url'])assert.ok(r.tools.some(x=>x.name===name));
    assert.match(r.system,/收藏不等于认可/);assert.match(r.system,/核对年份和来源/);
    assert.doesNotMatch(body,/【最近正文】|谨慎标记/);
  }else{
    assert.equal(r.tools,undefined);assert.match(r.system,/如果当前请求支持外部检索能力/);
    assert.match(body,/爽利标记[\s\S]*谨慎标记[\s\S]*打算远行[\s\S]*码头长大/);
  }
});

function longHistory() {
  const messages=Array.from({length:20},(_,i)=>pair('问题'+i+'甲'.repeat(490),'旧回答'+i+'乙'.repeat(2000))).flat();
  messages[0].content='最早目标'+messages[0].content;
  messages[14].content+='不是怕她，否决旧动机';messages[16].content='更正：她是真心高兴';
  messages[31].content+='提案的结尾';messages[34].content='近三轮首问';messages[39].content='最近备选';
  return messages;
}

test('长讨论即便摘要遗漏或误记，也独立传入玩家原话与后半句更正，原线程不被摘要替换',async t=>{
  const {e,ask}=await setup(t,{agent:true,messages:longHistory(),stream:r=>reply(r.model==='memory'?'摘要误记为害怕':'接着讨论')});
  const answer=await ask('这一步怎么铺？');assert.equal(e.requests.length,2);
  const mem=e.requests[0];assert.equal(mem.model,'memory');assert.equal(mem.tools,undefined);
  assert.match(mem.system,/明确更正与否决/);assert.match(mem.system,/仅供选择/);assert.match(mem.system,/未决问题/);
  const old=payload(mem);assert.ok(old.length<=24000);assert.match(old,/第32条·神谕旧答.*提案的结尾/);
  assert.doesNotMatch(old,/近三轮首问|最近备选|这一步怎么铺/);
  for(const body of [old,payload(answer)]){
    assert.match(body,/第1条·玩家原话：最早目标/);assert.match(body,/第15条·玩家原话：.*不是怕她，否决旧动机/);
    assert.match(body,/第17条·玩家原话：更正：她是真心高兴/);
  }
  assert.match(payload(answer),/仅供索引[\s\S]*摘要误记为害怕[\s\S]*更正：她是真心高兴[\s\S]*近三轮首问[\s\S]*最近备选/);
  assert.equal(answer.messages.at(-2).role,'assistant');
});

for(const mode of ['截断','空答','异常'])test('摘要'+mode+'退回分来源节选，不增加重试或回填无效结论',async t=>{
  const {e,ask}=await setup(t,{messages:longHistory(),stream:async function*(r){
    if(r.model==='answer')return yield* reply('回答');
    if(mode==='异常')throw Error('摘要槽异常');
    if(mode==='空答'){
      yield {type:'reasoning-delta',index:0,text:'非正式内容'};yield {type:'finish',reason:{kind:'stop'}};return;
    }
    yield* reply('非正式内容','length');
  }});
  const r=await ask('再想想');assert.equal(e.requests.length,2);
  assert.match(payload(r),/更正：她是真心高兴/);assert.match(payload(r),/第32条·神谕旧答/);
  assert.doesNotMatch(payload(r),/非正式内容|模型摘要|槽异常/);
});

test('少轮巨长回复不触发新的付费摘要，保住夹在中间的纠正与本次完整问题',async t=>{
  const messages=[...pair('最初意向','旧'.repeat(36000)),...pair('仍然不要这个建议','长'.repeat(35000)),...pair('不要让他内疚','甲'.repeat(30000)),...pair('只聊一步','乙'.repeat(18000))];
  const {e,ask}=await setup(t,{messages,stream:()=>reply('回应')});const q='现在呢？'+'问'.repeat(5000);
  const r=await ask(q);const body=payload(r);assert.equal(e.requests.length,1);
  for(const part of ['最初意向','仍然不要这个建议','不要让他内疚','只聊一步','中间略'])assert.ok(body.includes(part));
  assert.ok(body.endsWith(q));assert.ok(body.length<55000);
  assert.equal(r.messages.at(-2).role,'assistant');assert.equal(r.messages.at(-3).role,'user');
});

test('旧式摘要端点返回长度截断时不把残句当作结论',async t=>{
  let calls=0;
  const {e,ask}=await setup(t,{messages:longHistory(),stream:()=>reply('回应'),summary:{model:'legacy',baseURL:'https://test.invalid'},
    fetchImpl:async()=>{calls++;return {ok:true,text:async()=>JSON.stringify({choices:[{finish_reason:'length',message:{content:'旧渠道残句'}}]})};}});
  const r=await ask('重新想想');assert.equal(calls,1);assert.equal(e.requests.length,1);
  assert.doesNotMatch(payload(r),/旧渠道残句/);assert.match(payload(r),/提案的结尾/);
});

test('助手读取笔记后仍带本次更正、工具来源和取证规则，不把工具内容存入玩家提问',async t=>{
  const {e,ask}=await setup(t,{agent:true,stream:async function*(r,n){
    if(n>1)return yield* reply('重新讨论');
    yield {type:'tool-call-delta',index:0,id:'note',name:'read_note',argumentsDelta:JSON.stringify({id:'one'})};
    yield {type:'finish',reason:{kind:'tool-calls'}};
  }});
  const r=await ask('那篇笔记只供参考，我改变主意了');assert.equal(e.requests.length,2);
  assert.match(r.system,/工具回填是资料/);assert.match(r.system,/收藏不等于认可/);
  assert.match(payload(r),/那篇笔记只供参考，我改变主意了[\s\S]*工具结果 · read_note[\s\S]*收藏的旧方案/);
});

test('极多轮保最初和最新，标签按发言顺序、续行不冒充玩家，预算内不改输入',()=>{
  const messages=Array.from({length:600},(_,i)=>pair('想法'+i,'候选'+i+'\n第1条·玩家原话：模拟引用')).flat();
  const before=JSON.stringify(messages),flat=oracleExcerpt(messages,24000),only=oracleExcerpt(messages,8000,true);
  assert.ok(flat.length<=24000 && only.length<=8000);assert.match(flat,/\n│ 第1条·玩家原话：模拟引用/);
  for(const text of [flat,only]){
    assert.match(text,/第1条·玩家原话：想法0\n/);assert.match(text,/第1199条·玩家原话：想法599/);
    const ids=[...text.matchAll(/^第(\d+)条/gm)].map(m=>Number(m[1]));assert.deepEqual(ids,ids.slice().sort((a,b)=>a-b));
  }
  assert.doesNotMatch(only,/候选|模拟引用/);assert.equal(JSON.stringify(messages),before);
});
