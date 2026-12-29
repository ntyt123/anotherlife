import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness } from './harness.mjs';
import { loadClient } from './client-harness.mjs';
import { planStoryPhone, applyStoryPhoneDiff, storyPhoneBodyHash } from '../lib/story-phone.mjs';
import { buildPhoneStoryBridge } from '../lib/phone-story.mjs';
import { storyHistory } from '../lib/context-exclusion.mjs';

const stamp = '2018-02-03 13:01';
function fixture(s, platform='wechat', seq=3, marker='沿河等船') {
  s.gameId='test'; s.phase='play'; s.story.current_message_index=seq+1;
  s.protagonist.姓名='小周'; s.npcs=[{姓名:'小江',年龄:23}];
  const body=platform==='sms' ? [':::sms','发件人|小江','收件人|小周','时间|'+stamp,'内容|'+marker,':::'].join('\n') :
    [':::'+platform,'联系人|小江','时间|'+stamp,'小江|'+marker,'我|我带上那本书',':::'].join('\n');
  const events=platform==='sms'?[]:[{platform,time:stamp,sender:'小江',recipient:'小周',content:marker},
    {platform,time:stamp,sender:'小周',recipient:'小江',content:'我带上那本书'}];
  const p=planStoryPhone(s,{body,events,seq});
  assert.equal(p.issues.length,0);
  for(const d of p.diffs) applyStoryPhoneDiff(s,d);
  const row={role:'assistant',seq,body,phoneEvents:p.events,phoneEventsBodyHash:storyPhoneBodyHash(body),summary:'约在河边。'};
  s.transcript.push({role:'user',seq,body:'看看消息'},row);
  return row;
}
const hits=(s,k)=>s.split(k).length-1;
const offline=async t=>{const e=await createHarness({fetchImpl(){throw Error('offline')}});t.after(()=>e.cleanup());return e;};
for (const platform of ['wechat','qq','sms']) test(platform+'：只有可见原文完全覆盖的旧消息在正文去重，结算和记录不变',async t=>{
  const e=await offline(t), s=e.api.defaultState();fixture(s,platform);
  const original=JSON.stringify(s),bridge=buildPhoneStoryBridge(s);
  assert.equal(bridge.input,'');assert.match(bridge.context,/沿河等船/);
  for(const toolMode of [true,false]){
    const v={...s,config:{...s.config,toolMode}};
    const sys=await e.api.storySystemPrompt(v,'继续',{all:true});
    assert.equal(hits(sys,'沿河等船'),1);
    if(platform!=='sms')assert.equal(hits(sys,'我带上那本书'),1);
    assert.doesNotMatch(sys,/已带入过正文的近期手机记忆/);
  }
  assert.match(await e.api.settleSystemPrompt(s,'test','继续',bridge),/沿河等船/);
  assert.equal(JSON.stringify(s),original);assert.equal(e.requests.length,0);
});

test('同文不等于同一条：来源轮、说话人、平台、会话、时间、卡片和指纹都要匹配',async t=>{
  const e=await offline(t),s=e.api.defaultState(),row=fixture(s);
  const b=buildPhoneStoryBridge(s), {body}=row;
  assert.match(b.storyContext([]),/沿河等船/);
  for(const patch of [{seq:2},{role:'user'},{excludeFromContext:true},{phoneEventsBodyHash:'old'},
      ...[['小江|沿','我|沿'],[':::wechat',':::qq'],['联系人|小江','联系人|小林'],['13:01','14:05'],['沿河等船','沿河等船吗'],['联系人|','群名|']].map(([a,z])=>{
        const text=body.replace(a,z);return {body:text,phoneEventsBodyHash:storyPhoneBodyHash(text)};
      })]) assert.match(b.storyContext([{...row,...patch}]),/沿河等船/,JSON.stringify(patch));
  assert.doesNotMatch(b.storyContext([row]),/沿河等船/);
  assert.match(b.context,/沿河等船/);
});

test('旧记忆预算先截取再投影，不补进更早的话；手机手改、新消息与同文群聊按原渠道送达',async t=>{
  const e=await offline(t),s=e.api.defaultState(),row=fixture(s),chat=s.手机.线程['wechat:小江'];
  const old={id:'older',类型:'text',轮次:1,方向:'in',内容:'窗口以外'};
  chat.unshift(old);s.transcript.unshift({role:'assistant',seq:1,body:'旧事',phoneInputRefs:buildPhoneStoryBridge(s).refs});
  const b=buildPhoneStoryBridge(s,{oldLimit:2});assert.match(b.context,/沿河等船/);
  assert.doesNotMatch(b.storyContext([row]),/窗口以外|沿河等船/);
  chat[1].内容='现在改到桥东';chat.push({...old,id:'fresh',轮次:4,内容:'沿河等船'});
  s.手机.线程['wechat:群:邻里']=[{...old,id:'group',谁:'小江',轮次:4,内容:'沿河等船',可见成员:['小江','小周','小林']}];
  const next=buildPhoneStoryBridge(s);assert.equal(next.refs.length,3);
  assert.equal(hits(next.input,'沿河等船'),2);assert.match(next.input,/现在改到桥东.*记录已修订/);
  assert.match(next.settlement,/小林/);assert.doesNotMatch(next.storyContext([row]),/我带上那本书/);
});

test('叙事、状态结算与长期记忆区分已讲过的谈资和仍有影响的事实',async t=>{
  const e=await offline(t),s=e.api.defaultState();fixture(s);
  const sys=await e.api.storySystemPrompt(s,'接着吃饭',{all:true});
  const settle=await e.api.settleSystemPrompt(s,'test','他们各自回了家。');
  for (const prompt of [sys,settle]) assert.match(prompt,/一时的谈资.*长期.*约定/);
  assert.match(settle,/主角和配角.*当前状态.*聊天纪要/);
  for(const x of [sys,settle])assert.match(x,/每条.*说话人.*收发.*方向/);
  assert.doesNotMatch(settle,/100字内机械摘录|一句话小总结/);
  assert.match(settle,/三段式小结/);
  const desc=e.api.SETTLE_TOOL.parameters.properties.summary.description;
  assert.equal(desc,e.api.STORY_SUBMIT_TOOL.parameters.properties.summary.description);
  assert.equal(desc.split('\n').length,4);assert.match(desc,/时间：.*\n· 地点：.*\n· 发生的事：/);
  assert.match(sys,/出现次数.*重要性/);assert.equal(e.requests.length,0);
});

test('同一时刻同文、方向相反时只提示核对，不吞消息或回写；无可见依据则不提示',async t=>{
  const e=await offline(t),s=e.api.defaultState(),row=fixture(s);
  row.body=row.body.replace('小江|沿河等船','我|沿河等船').replace('我|我带上那本书','小江|我带上那本书');
  row.phoneEventsBodyHash=storyPhoneBodyHash(row.body);
  const snap=JSON.stringify(s),b=buildPhoneStoryBridge(s);
  const q=b.storyContext([row]);assert.equal(hits(q,'方向相反'),2);
  assert.match(q,/沿河等船/);assert.match(q,/我带上那本书/);
  assert.doesNotMatch(b.context+b.storyContext([])+b.input+b.settlement,/核对提示/);
  assert.equal(JSON.stringify(s),snap);
});

const mini=n=>'· 时间：冬夜\n· 地点：渡口\n· 发生的事：MINI_'+n+'_END，改约次日过河。';
function timeline(count=14) {
  const transcript=Array.from({length:count},(_,seq)=>[
    {seq,role:'user',body:'ACT_'+seq+'_END',sent:'PRIVATE_SENT',ctx:{text:'PRIVATE_CONTEXT'}},
    {seq,role:'assistant',body:'BODY_'+seq+'_END。'+'远处的灯亮了。'.repeat(25),summary:mini(seq),diffs:[]},
  ]).flat();
  return {transcript,summaries:[],config:{recentRounds:3,storyOpts:{保留段:20,分层回看:10}}};
}
const layer=(s,n=10,pending)=>storyHistory(s,3,pending,n);

test('分层为明确选择：旧入口、关闭、非法值、总数不大于原文时逐字保持原拼法',()=>{
  const s=timeline(),base=storyHistory(s,3);
  for(const n of [undefined,0,1,3,-5,'x',Infinity])assert.deepEqual(storyHistory(s,3,undefined,n),base);
  assert.doesNotMatch(base.text,/ACT_4_END|分层回看/);
  const long=timeline(90);assert.equal(hits(layer(long,200).text,'ACT_'),60);
  assert.equal(hits(layer(timeline(2)).text,'ACT_'),2);
});

test('3+7保留玩家更正和长输入，当前请求单发，不带旧发送附注；最近原文、逐轮小结各一次',()=>{
  const s=timeline(),pending={role:'user',seq:14,body:'NOW_END'};s.transcript.push(pending);
  const correction='更正：不是他主动答应的。'+'补充'.repeat(5000)+'长输入最后一句';
  s.transcript[8].body+=correction;s.transcript[13].excludeFromContext=true;
  const snap=JSON.stringify(s),h=layer(s,10,pending);
  assert.ok(h.text.includes(correction));assert.match(h.text,/【分层回看】/);
  assert.doesNotMatch(h.text,/ACT_3_END|NOW_END|PRIVATE_|BODY_6_END|MINI_6_END/);
  for(let n=4;n<14;n++){
    assert.equal(hits(h.text,'ACT_'+n+'_END'),1);
    assert.equal(hits(h.text,'BODY_'+n+'_END'),n<11?0:1);
    assert.equal(hits(h.text,'MINI_'+n+'_END'),n<11&&n!==6?1:0);
  }
  assert.equal(h.recent.length,6);assert.equal(JSON.stringify(s),snap);
});

test('长摘要与回看部分相交不截断，交集不重抄小结；整段已替代可跳过，缺口不丢',()=>{
  const s=timeline();s.summaries=[{start:1,end:5,content:'跨界仍有独有事件'},
    {start:6,end:8,content:'有逐轮覆盖'}, {start:9,end:10,stale:true,content:'已过期'}];
  const {memory,text}=layer(s);
  assert.match(memory,/跨界仍有独有事件/);assert.doesNotMatch(memory,/有逐轮覆盖|已过期/);
  assert.doesNotMatch(text,/MINI_[1-5]_END/);assert.match(text,/ACT_4_END/);
  for(const n of [6,7,8,9,10])assert.equal(hits(text,'MINI_'+n+'_END'),1);
  s.transcript=s.transcript.filter(t=>t.seq!==7);
  assert.match(layer(s).memory,/有逐轮覆盖/);
  s.transcript.find(t=>t.seq===4&&t.role==='assistant').excludeFromContext=true;
  const clean=layer(s);assert.doesNotMatch(clean.memory+clean.text,/跨界仍有独有事件|MINI_4_END|BODY_4_END/);assert.match(clean.text,/ACT_4_END/);
});

test('中段没有可信小结时回退原文，不拿截断或失效的小结顶替，不复活排除项',()=>{
  const s=timeline();const get=n=>s.transcript[2*n+1];
  get(4).summary='';get(5).summary='旧格式残片';get(6).summaryStale=true;get(7).simulationTurnComplete=false;
  get(8).summary=mini(8).replace('冬夜','');get(9).summary={时间:'昨天'};get(10).excludeFromContext=true;
  const h=layer(s);for(let n=4;n<=9;n++)assert.equal(hits(h.text,'BODY_'+n+'_END'),1);
  assert.doesNotMatch(h.text,/旧格式残片|MINI_[4-9]_END|BODY_10_END|MINI_10_END|object Object/);
  assert.equal(hits(h.text,'ACT_10_END'),1);
});

test('跨层手机：小结不能抵扣原消息，只有确实回退原文才消重；预览与不检索模式一致',async t=>{
  const e=await offline(t),s=e.api.defaultState();const row=fixture(s,'wechat',3);
  const newer=timeline(7).transcript.filter(v=>v.seq>3);s.transcript.push(...newer);s.story.current_message_index=7;
  s.config.recentRounds=3;s.config.storyOpts={分层回看:4};s.config.storyTools=false;
  for(const good of [true,false]){
    row.summary=good?mini(3):'';e.seed(s.gameId,s);
    const sys=await e.api.storySystemPrompt(s,'看船',{all:true});
    assert.equal(hits(sys,'沿河等船'),1);assert.equal(sys.includes('MINI_3_END'),good);
    assert.equal(sys.includes('小江|沿河等船'),!good);
    assert.match(sys,/【分层回看】/);
  }
  assert.equal(e.requests.length,0);
});

test('实际预览、生成和整轮重发走同一层，检索只读原近期原文，编辑后退回正文',async t=>{
  const isStory=r=>String(r.system).includes('【创作立场】');
  const e=await createHarness({stream:async function*(r){yield{type:'text-delta',index:0,text:isStory(r)?'窗外的汽笛响了两声。':'{"ids":["p.姓名"]}'};yield{type:'finish',reason:{kind:'stop'}};}});t.after(()=>e.cleanup());
  const gameId='test',s=e.api.defaultState(),rows=timeline();
  Object.assign(s,{gameId,phase:'play',simulation:{enabled:false},transcript:rows.transcript});s.story.current_message_index=14;
  Object.assign(s.config,rows.config,{toolMode:false,summaryOpts:{every:20}});e.seed(gameId,s);
  const preview=await e.call('previewSystemPrompt',{gameId,input:'等船。'});
  assert.ok(preview.ok && preview.steps.find(x=>x.k==='分层回看')?.on);
  assert.match(preview.text,/ACT_4_END/);assert.doesNotMatch(preview.text,/BODY_4_END/);
  await e.call('generateStory',{gameId,input:'等船。'});
  await e.call('editTurnBody',{gameId,role:'assistant',seq:4,body:'修订后的渡船消息'});
  await e.call('regenFrom',{gameId,seq:14});
  const stories=e.requests.filter(isStory);assert.equal(stories.length,2);
  for(const r of stories){assert.equal(hits(r.system,'【分层回看】'),1);assert.equal(hits(r.system,'ACT_4_END'),1);assert.doesNotMatch(r.system,/窗外的汽笛响了两声|BODY_4_END/);assert.equal(hits(JSON.stringify(r.messages),'等船。'),1);}
  assert.match(stories[0].system,/MINI_4_END/);assert.doesNotMatch(stories[1].system,/MINI_4_END/);assert.match(stories[1].system,/修订后的渡船消息/);
  for(const r of e.requests.filter(r=>!isStory(r)))assert.doesNotMatch(JSON.stringify(r),/ACT_4_END|【分层回看】/);
});

test('360 宽记忆页：新档默认关，保存只改分层总数，原文 3 轮与保留段不变，能关回去',async t=>{
  const e=await offline(t),s=e.api.defaultState();s.gameId='test';s.phase='play';s.config.recentRounds=3;s.config.storyOpts={保留段:11};e.seed('test',s);
  const saves=[];const c=loadClient(async(name,args)=>{const k=name.split('/').pop().replace(/-([a-z])/g,(_,x)=>x.toUpperCase());if(k==='saveConfig'){saves.push(args);if(saves.length===4)throw Error('写入失败');}return e.call(k,args);});
  c.setViewport(360,740);c.render().functions.initLoaded(s);c.render().functions.openSettings();
  const walk=n=>Array.isArray(n)?n.flatMap(walk):n&&typeof n==='object'?[n,...walk(n.kids||[])]:[];
  const nodes=()=>walk(c.render().tree);
  nodes().find(n=>n.props?.onClick&&n.kids?.[0]==='记忆').props.onClick();
  const input=()=>nodes().find(n=>n.props?.['aria-label']==='分层回看总轮数');
  assert.ok(input());assert.equal(Number(input().props.defaultValue),0);assert.equal(saves.length,0);
  for(const [raw,value] of [['10',10],['100',60],['',0]]){
    await input().props.onBlur({target:{value:raw}});
    const cfg=e.getState('test').config;assert.equal(cfg.recentRounds,3);assert.equal(cfg.storyOpts.保留段,11);assert.equal(cfg.storyOpts.分层回看,value);
    assert.equal(Number(input().props.defaultValue),value);
  }
  assert.equal(saves.length,3);assert.equal(e.requests.length,0);
  for(const x of saves)assert.deepEqual(Object.keys(x.config),['storyOpts']);
  const ev={target:{value:'8'}};await input().props.onBlur(ev);
  assert.equal(ev.target.value,'0');assert.equal(Number(input().props.defaultValue),0);
  assert.equal(e.getState('test').config.storyOpts.分层回看,0);assert.equal(saves.length,4);
});

test('同一条卡片不能抵消两条记录，独立收发、改写后的原文和可见成员快照仍保留',async t=>{
  const e=await offline(t),s=e.api.defaultState(),row=fixture(s),list=s.手机.线程['wechat:小江'];
  list.push({...list[0],id:'legacy-duplicate'});
  let b=buildPhoneStoryBridge(s);assert.equal(hits(b.storyContext([row]),'沿河等船'),1);
  assert.equal(hits(b.storyContext([{...row,body:row.body+'改过'}]),'沿河等船'),2);
  list[1].可见成员=['小周','小江'];b=buildPhoneStoryBridge(s);assert.match(b.storyContext([row]),/我带上那本书/);
  const old=timeline();old.transcript[10].body='【开局】不可发送';
  assert.doesNotMatch(layer(old).text,/不可发送/);
});

test('局部覆盖不能顶替无正文的缺轮；长摘要过期或超出保留段数，中层逐轮小结要重新出现',()=>{
  const s=timeline();s.config.storyOpts.保留段=1;
  s.summaries=[{start:1,end:4,content:'第一段'}, {start:3,end:6,content:'交叉段'}];
  let x=layer(s);assert.match(x.memory,/交叉段/);assert.doesNotMatch(x.text,/MINI_[4-6]_END/);
  s.summaries[1].stale=true;x=layer(s);assert.doesNotMatch(x.memory,/交叉段/);assert.match(x.text,/MINI_6_END/);
  s.transcript[13].body='';s.transcript[13].summary='';s.summaries=[{start:5,end:7,content:'缺少正文的那一轮'}];
  assert.match(layer(s).memory,/缺少正文的那一轮/);
});
