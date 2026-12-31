import test from 'node:test';
import assert from 'node:assert/strict';
import {createHarness} from './harness.mjs';
import {applyIntimacyEvents} from '../lib/intimacy-core.mjs';
import {INTIMACY_STORY, intimacyStory} from '../lib/intimacy-story.mjs';

const tag = '【亲密相处·仅正文】';
const first = '2026年4月1日 20:00';
const scene = {actors:['hero','npc.0'],cue:'接着写两个人的亲密相处',act:'口交'};
const pick = {ids:['npc.0'],tiers:{'npc.0':'现场'},intimate:scene};
const here = [{id:'npc.0',tier:'现场'}];
const render = (s,choice=scene,actors=here,input=scene.cue) => intimacyStory(s,input,actors,choice);
function fixture() {
  return {gameId:'test',phase:'play',world:{当前日期时间:first},protagonist:{姓名:'苏晴',年龄:25},
    npcs:[{姓名:'宋秋',年龄:24,actorId:'actor:autumn',身份:'画家',表性格:'安静',里性格:'爱开玩笑'},
      {姓名:'沈雨',年龄:26,actorId:'actor:rain',身份:'乐手'}],config:{storyTools:true},
    story:{current_message_index:1},simulation:{enabled:false},transcript:[]};
}
function record(s, seq=1, options={}) {
  const textVersion='version-'+seq;
  const row={eventId:options.id || 'new',mode:options.id?'continue':'record',location:'隐去地址',
    snapshot:{initiative:'面板专属发起方',detail:'离线私密快照'},partners:[{partner:options.partner || 'actor:autumn',
      acts:[{type:options.type || scene.act,count:0,countKnown:false}]}]};
  const r=applyIntimacyEvents(s,[row],{seq,textVersion});
  assert.equal(r.accepted,true);
  s.transcript.push({role:'assistant',body:'两人关上了门。',seq,textVersion,diffs:r.diffs});
  s.story.current_message_index=seq+1;
  return s.protagonist.intimacyHistory.events.at(-1);
}

test('写法不依赖有过几次；无账、旧档六项、选择失败、普通转场均不猜第一次或强制进入',()=>{
  const s=fixture();s.npcs[0].经验={口:'未涉足'};
  assert.ok(render(s).includes(INTIMACY_STORY));assert.doesNotMatch(render(s),/仅这两人|口交|未涉足/);
  for(const bad of [null,{},true,'x',{...scene,cue:''},{...scene,cue:'只出现在前文'},
    {actors:['npc.0','npc.0'],cue:scene.cue},{...scene,actors:['hero','npc.0','npc.1']},
    {...scene,actors:['hero','npc.99']},{...scene,actors:['hero','__proto__']}]) assert.equal(render(s,bad),'');
  for(const tier of ['提及','远程','',undefined])assert.equal(render(s,scene,[{id:'npc.0',tier}]),'');
  assert.equal(render(s,scene,here,'去入口交接画框，脱掉外套。'),'');
  assert.equal(render(s,scene,[]),'');
});

test('只核实当事人曾有共同经历，具体行为需匹配；不照搬档案、场次、快照或推断感受',()=>{
  const s=fixture();record(s,1,{partner:'actor:rain'});record(s,2,{type:'手部性接触'});
  const before=JSON.stringify(s),other=render(s);
  assert.match(other,/仅这两人/);assert.doesNotMatch(other,/其中涉及过|手部性接触|隐去地址|沈雨|口交|多场|面板专属|离线私密快照|version-|actor:|int:/);
  assert.equal(JSON.stringify(s),before);
  record(s,3);assert.match(render(s),/多场[\s\S]*其中涉及过「口交」/);
  assert.doesNotMatch(render(s,{...scene,act:'扩写秘密'}),/其中涉及过|扩写秘密/);
  const fake=record(s,4,{type:'未校验自由文本'});
  assert.doesNotMatch(render(s,{...scene,act:fake.partners[0].acts[0].type}),/未校验自由文本/);
  s.config.storyTools=false;assert.match(render(s),/亲密相处/);assert.doesNotMatch(render(s),/仅这两人|其中涉及过/);
});

test('另一场、围观者及 NPC 双人分镜不借主角的历史，主角不是所有分镜的当事人',()=>{
  const s=fixture();const row=record(s);const both=here.concat({id:'npc.1',tier:'现场'});
  assert.match(render(s,scene,both),/本段仅供：苏晴、宋秋/);
  assert.doesNotMatch(render(s,{...scene,actors:['hero','npc.1']},both),/仅这两人|宋秋/);
  assert.doesNotMatch(render(s,{...scene,actors:['hero','npc.0','npc.1']},both),/仅这两人|其中涉及过/);
  row.partners.push({...row.partners[0],id:'actor:rain',actorId:'actor:rain'});
  assert.doesNotMatch(render(s),/仅这两人/);
  s.protagonist.年龄=17;
  const npc=render(s,{...scene,actors:['npc.1','npc.0']},both);
  assert.match(npc,/本段仅供：沈雨、宋秋/);assert.doesNotMatch(npc,/苏晴|仅这两人/);
});

test('成年与身份从严：缺年龄、生日冲突、重名、旧名已归档都不能带出记录',()=>{
  for(const mutate of [s=>delete s.protagonist.年龄,s=>s.npcs[0].年龄=17,s=>s.npcs[0].年龄='不详',
    s=>s.npcs[0].生日='2008-04-02',s=>s.npcs[1].姓名='宋秋',s=>s.npcs[1].actorId='actor:autumn',
    s=>s.simulation.actorRefs=[{name:'宋秋',archived:true}]]) {
    const s=fixture();record(s);mutate(s);assert.equal(render(s),'');
  }
  const s=fixture();const ev=record(s);s.npcs[0].姓名='宋知秋';assert.match(render(s),/仅这两人/);
  s.npcs[0].actorId='actor:replacement';assert.doesNotMatch(render(s),/仅这两人/);
  s.npcs[0].actorId='actor:autumn';s.npcs[0].生日='2008-04-01';
  ev.time='2026年3月31日';assert.doesNotMatch(render(s),/仅这两人/);
  ev.time=first;ev.lastTime='2026年2月30日';assert.doesNotMatch(render(s),/仅这两人/);
  ev.lastTime='2026年4月2日';assert.doesNotMatch(render(s),/仅这两人/);
  ev.lastTime=first;assert.match(render(s),/仅这两人/);
});

test('旧账本无 actorId 时仅桥接未冲突的本名，不能用同名覆盖已有标识',()=>{
  const s=fixture();delete s.npcs[0].actorId;const row=record(s,1,{partner:'宋秋'});
  assert.match(render(s),/仅这两人/);s.npcs[0].actorId='stable';assert.match(render(s),/仅这两人/);
  row.partners[0].actorId='other';assert.doesNotMatch(render(s),/仅这两人/);
});

test('续接事件只算一次，首尾及中间的版本、排除、未来、缺轮与重复消息都从严过滤',()=>{
  const s=fixture();const {id}=record(s);record(s,2,{id});record(s,3,{id});
  assert.match(render(s),/仅这两人/);assert.doesNotMatch(render(s),/多场/);
  for(const i of [0,1,2])for(const bad of [{textVersion:''},{textVersion:'不同版本'},{excludeFromContext:true},{body:''}]){
    const x=structuredClone(s);Object.assign(x.transcript[i],bad);assert.doesNotMatch(render(x),/仅这两人/);
  }
  const duplicate=structuredClone(s);duplicate.transcript.push(s.transcript[1]);assert.doesNotMatch(render(duplicate),/仅这两人/);
  s.story.current_message_index=3;assert.doesNotMatch(render(s),/仅这两人/);
  s.story.current_message_index=4;s.transcript.splice(1,1);assert.doesNotMatch(render(s),/仅这两人/);
});

test('旧底线只标记录日和对应序号；跨日保留范围、原话和既有界限，不抄他人记录',()=>{
  const s=fixture();const saved=['不许录音','今天早点回家'];s.npcs[0].底线=saved;
  s.transcript.push({seq:1,role:'assistant',body:'关了录音机。',diffs:[
    {path:['world','当前日期时间'],_prev:'2025年4月1日 23:00',to:'2025年4月2日 00:05'},
    {path:['npcs',0,'底线'],_prev:[saved[0]],to:saved},
    {path:['npcs',1,'底线'],to:saved},
  ]});s.story.current_message_index=2;
  const txt=render(s);assert.match(txt,/宋秋·底线：第2条记录于2025年4月1日至2025年4月2日/);
  assert.doesNotMatch(txt,/第1条记录|录音|回家|沈雨/);assert.deepEqual(s.npcs[0].底线,['不许录音','今天早点回家']);
  s.transcript[0].excludeFromContext=true;assert.doesNotMatch(render(s),/记录于/);
});

const card={character_book:{entries:['NSFW 场景引擎','NSFW 用词表','NSFW 桥段结构库','鞋袜气味引擎'].map((tag,i)=>({comment:'[模拟器参考] '+tag,content:'@@参考 | 动作,入口\n'+(i===3?'服装标记':'旧场景标记'+i)}))}};
const story=r=>r.system.includes('【创作立场】');
const selector=r=>r.system.includes('上下文筛选器');
const settle=r=>r.system.includes('后台变量结算器');
async function setup(t,opts={}){
  const e=await createHarness({card,fetchImpl(){throw Error('offline')},stream:async function*(r){
    const body='两人在门口停下。';
    if(r.tools?.some(tool=>tool.name==='game'))yield {type:'block-end',index:0,block:{type:'tool-call',id:'g',name:'game',arguments:{game_content:body,options:[]}}};
    else {
      const text=selector(r)?opts.pick??pick:settle(r)?{summary:'两人停下。',intimacyEvents:[]}:body;
      yield {type:'text-delta',index:0,text:typeof text==='string'?text:JSON.stringify(text)};
    }
    yield {type:'finish',reason:{kind:'stop'}};
  }});t.after(e.cleanup);
  const s=e.api.defaultState(),seed=fixture();Object.assign(s,{...seed,story:{...s.story,...seed.story},config:{...s.config,...seed.config,toolMode:!!opts.tool,settle:{provider:'test',model:'settle'},baseline:'姓名',scentByAI:false}});
  record(s);e.seed(s.gameId,s);return {e,s};
}

test('选人一次，预览不写档；不让情绪模板误入后台或无关衣着，后台继续记事件',async t=>{
  const opts={}, {e,s}=await setup(t,opts);const before=JSON.stringify(e.getState('test'));
  const preview=await e.call('previewSystemPrompt',{gameId:'test',input:scene.cue});
  assert.ok(preview.ok);assert.equal(e.requests.length,1);assert.ok(selector(e.requests[0]));assert.match(e.requests[0].system,/可选 intimate/);
  assert.doesNotMatch(JSON.stringify(e.requests[0]),/仅这两人|离线私密快照|intimacyHistory|旧场景标记/);
  assert.equal(preview.text.split(tag).length,2);assert.match(preview.text,/其中涉及过「口交」/);
  assert.doesNotMatch(preview.text,/老练的人才|他推进一步|旧场景标记|离线私密快照|服装标记/);
  assert.equal(JSON.stringify(e.getState('test')),before);
  const daily='到入口交接衣服，脱掉外套，动作很快。';
  for(const answer of [{ids:['npc.0']},pick,{ids:['npc.0'],tiers:{'npc.0':'远程'},intimate:{...scene,cue:daily}},'非法输出']){
    opts.pick=answer;const p=await e.api.storySystemPrompt(s,daily);assert.doesNotMatch(p,/亲密相处·仅正文|仅这两人|旧场景标记|情事桥段结构/);
  }
  for(const body of [daily,'两人在家亲吻。']){
    const sys=await e.api.settleSystemPrompt(s,s.gameId,body);
    assert.match(sys,/服装标记/);assert.match(sys,/性经验事件账本/);assert.match(sys,/接吻不是另一种/);
    assert.match(sys,/不升格成长期底线/);assert.doesNotMatch(sys,/亲密相处·仅正文|旧场景标记|就必须更新对应角色|主动／被动／会什么|六个部位.*初始一律/);
  }
});

test('现有提示词编辑入口可独立调整和重置，不替换私密结算协议，手写风格也不能越过年龄核对',async t=>{
  const {e,s}=await setup(t);const key='intimacyStory';const list=await e.call('promptOverrides');
  assert.equal(list.prompts.find(p=>p.key===key).default,INTIMACY_STORY);
  await e.call('promptSave',{key,text:'手改亲密写法'});await e.call('promptSave',{key:'secrets',text:'手改私密结算'});
  const p=await e.api.storySystemPrompt(s,scene.cue);assert.match(p,/手改亲密写法/);assert.doesNotMatch(p,/愿意尝试可以很主动|手改私密结算/);
  const q=await e.api.settleSystemPrompt(s,s.gameId,'两人在场。');assert.match(q,/手改私密结算/);assert.doesNotMatch(q,/手改亲密写法/);
  s.npcs[0].年龄=17;assert.doesNotMatch(await e.api.storySystemPrompt(s,scene.cue),/手改亲密写法|仅这两人/);
  s.npcs[0].年龄=24;await e.call('promptReset',{key});assert.ok((await e.api.storySystemPrompt(s,scene.cue)).includes(INTIMACY_STORY));
});

for(const tool of [false,true])test('生成、续场、重发与改写只用对应上下文，历史提示不进入消息回执，工具='+tool,async t=>{
  const opts={tool,pick:{...pick,intimate:{...scene,cue:'继续'}}};const {e}=await setup(t,opts), gameId='test';
  await e.call('generateStory',{gameId,input:'继续'});
  await e.call('regenFrom',{gameId,seq:2});
  assert.equal(e.requests.filter(selector).length,2);assert.equal(e.requests.filter(story).length,2);
  for(const r of e.requests.filter(story)){
    assert.equal(r.system.split(tag).length,2);assert.match(r.system,/仅这两人/);
    assert.doesNotMatch(r.system,/多场|旧场景标记|离线私密快照/);
  }
  const snap=e.getState(gameId),u=snap.transcript.find(t=>t.seq===2&&t.role==='user');
  assert.doesNotMatch(JSON.stringify(u.ctx),/仅这两人|亲密相处·仅正文|离线私密快照/);
  const calls=e.requests.length;await e.call('regenFrom',{gameId,seq:1,rewrite:true});assert.equal(e.requests.length,calls+1);
  const rewrite=e.requests.at(-1);assert.match(rewrite.system,/【重写】/);assert.match(rewrite.system,/不删去原有顾虑/);
  assert.doesNotMatch(JSON.stringify(rewrite),/仅这两人|离线私密快照|亲密相处·仅正文|其中涉及过/);
  const after=e.getState(gameId);assert.equal(after.transcript.at(-1).seq,2);
  assert.deepEqual(after.protagonist.intimacyHistory,snap.protagonist.intimacyHistory);
  assert.doesNotMatch(render(after),/仅这两人/);await e.api.truncateFrom(after,1);assert.equal(after.protagonist.intimacyHistory,undefined);
});

test('正文只读工具严格遵循已声明集合，不能绕回神谕直接取私密账本',async t=>{
  const e=await createHarness({stream:async function*(r,n){
    if(n===1){yield {type:'tool-call-delta',id:'x',name:'get_state',index:0,argumentsDelta:JSON.stringify({path:'protagonist.intimacyHistory'})};yield {type:'finish',reason:{kind:'tool-calls'}};}
    else {yield {type:'text-delta',index:0,text:'本轮结束。'};yield {type:'finish',reason:{kind:'stop'}};}
  }});t.after(e.cleanup);const s=fixture();record(s);
  await e.api.callStoryModel(s,'test',[{role:'system',content:'测试'},{role:'user',content:'交接画框。'}],{});
  assert.equal(e.requests.length,2);const reply=JSON.stringify(e.requests[1]);
  assert.match(reply,/未提供这个工具/);assert.doesNotMatch(reply,/离线私密快照|隐去地址/);
});
