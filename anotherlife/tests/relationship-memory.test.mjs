import test from 'node:test';
import assert from 'node:assert/strict';
import {createHarness} from './harness.mjs';
import {createHistoryStorage} from '../lib/history-storage.mjs';
import {loadClient} from './client-harness.mjs';
import {recordFeelings,selectedFeelings,playerSource} from '../lib/feeling-evidence.mjs';
import {withoutMetrics,relationDetail} from '../lib/relationship-fields.mjs';
import {relationNetwork,relationChangedTurns} from '../lib/relations-core.mjs';
import {promptState,pairs} from '../lib/save-care.mjs';

const gameId='test', old='好感 强 · 信任 中 · 欲望 无', text='林青发现自己仍然很想念周雯，但不想再一起生活。';
const player='更正：周雯已经放下了对林青的感情。';
const item={来源:'正文',感受者:'林青',对象:'周雯',原文:text};
const correction={来源:'玩家',感受者:'周雯',对象:'林青',原文:player};
const people=()=>({protagonist:{姓名:'于光'},npcs:[{姓名:'林青',actorId:'a',外貌:'眉梢小痣',好感度:75,信任度数值:70,欲望:22},{姓名:'周雯',actorId:'b'}],relationships:[{对象:'林青',关系:'旧同学',当前状况:old+' —— 一起送过信',备注:'约好周六还书',信任度:81}]});
const selected=(s,...keys)=>selectedFeelings(s,keys.map(i=>({id:'npc.'+i})));
function one(){const s=people(),turn={role:'assistant',seq:1,body:text},user={role:'user',seq:1,body:player};s.transcript=[user,turn];return {s,turn,user};}
async function env(t,reply){
  const e=await createHarness({fetchImpl:async()=>{throw Error('offline')},stream:async function*(r){
    const answer=reply(r);yield {type:'text-delta',index:0,text:typeof answer==='string'?answer:JSON.stringify(answer)};
    yield {type:'finish',reason:{kind:'stop'}};
  }});t.after(e.cleanup);
  const s=e.api.defaultState();Object.assign(s,{gameId,phase:'play',simulation:{enabled:false},...people()});
  s.world.当前日期时间='2025年5月20日 09:00';
  Object.assign(s.config,{retrieveMax:1,toolMode:false,bodyMinWords:0,bodyMaxWords:0,settle:{model:'settler',provider:'test'},phone:{model:'phone',provider:'test'}});
  return {e,s};
}

test('只接收逐字原文和登记的独立双方；不接收模型的解释、改写和跨来源拼接',()=>{
  const {s,turn,user}=one();recordFeelings(s,turn,user,[{...item,原文:'她一定还爱着她。'}, {...item,来源:'玩家'}, {...item,感受者:'未登记'}, {...item,对象:'林青'}, {...item,结论:'永久'},item,correction]);
  assert.equal(turn.feelingEvidence.length,2);assert.doesNotMatch(JSON.stringify(turn),/永久|一定/);
  assert.deepEqual(selected(s,0,1),[{轮次:1,...item},{轮次:1,...correction}]);
  assert.deepEqual(selected(s,1),selected(s,0));assert.deepEqual(selected(s),[]);
  turn.excludeFromContext=true;assert.deepEqual(selected(s,0),[{轮次:1,...correction}]);
  user.body='改成只写聚餐。';assert.deepEqual(selected(s,0),[]);
  delete turn.excludeFromContext;turn.body='另一场戏。'+text;assert.deepEqual(selected(s,0),[]);
  turn.body=text;s.npcs[0].姓名='林秋';assert.equal(selected(s,1)[0].感受者,'林秋');
  s.npcs[0].actorId='other';assert.deepEqual(selected(s,1),[]);
});

test('摘录不能裁走前置否定和后续条件，重复的短句不猜位置',()=>{
  const {s,turn,user}=one();turn.body='她没有生气。并不是因为林青喜欢周雯，她才决定留下。她没有生气。';
  recordFeelings(s,turn,user,[{...item,原文:'林青喜欢周雯'},{...item,原文:'她没有生气。'}]);
  assert.deepEqual(selected(s,0).map(x=>x.原文),['并不是因为林青喜欢周雯，她才决定留下。']);
});

test('同名、身份冲突和明确的非主角关系都不按名字自动配对',()=>{
  const {s,turn,user}=one();const r=s.relationships[0];
  for(const row of [{...r,主体:'周雯'},{...r,sourceActorId:'b'},{...r,targetActorId:'b'},{...r,actorId:'b'}])assert.deepEqual(pairs(s.npcs,[row]),[-1]);
  s.npcs.push({姓名:'周雯',actorId:'c'});recordFeelings(s,turn,user,[item]);assert.equal(turn.feelingEvidence,undefined);
});

test('玩家指定和否定都能作为当时原文；只索引玩家写的开局片段，不采自动说明',()=>{
  const {s,turn,user}=one();Object.assign(user,{body:'【开局】',sent:'【开局】初始资料已经解析并确认。\n【世界观】\n自动变量\n\n【原始解析输入（背景参考，以已确认档案为准）】\n'+player+'\n\n【补充信息】\n另有交代。\n【已经建好的角色】已有档案'});
  assert.equal(playerSource(user),player+'\n另有交代。');recordFeelings(s,turn,user,[correction,{...correction,原文:'自动变量'}]);assert.deepEqual(selected(s,0),[{轮次:1,...correction}]);
});

test('首条和近期原话按时间保留，展示预算不改变历史，截断后不再引用后续回合',()=>{
  const s=people();s.transcript=[];
  for(let seq=0;seq<9;seq++){const turn={role:'assistant',seq,body:seq+text};recordFeelings(s,turn,null,[{...item,原文:turn.body}]);s.transcript.push(turn);}
  const copy=structuredClone(s);assert.deepEqual(selected(s,1).map(r=>r.轮次),[0,4,5,6,7,8]);assert.deepEqual(s,copy);
  s.transcript.length=2;assert.deepEqual(selected(s,0).map(r=>r.轮次),[0,1]);
});

test('归档后从历史分块取回原句；回退至原轮之前不残留证据',async()=>{
  const {s,turn,user}=one();recordFeelings(s,turn,user,[item,correction]);
  for(let i=2;i<=80;i++)s.transcript.push({role:'user',seq:i,body:'继续'},{role:'assistant',seq:i,body:'走到门口。'});
  const files=new Map(),storage=createHistoryStorage({read:async path=>files.get(path),write:async(path,value)=>files.set(path,value),directory:''});
  const saved=await storage.prepare(s,'memory');assert.ok(saved._historyArchive.count>0);
  const loaded=await storage.hydrate(saved);assert.equal(selected(loaded,0).length,2);
  loaded.transcript.splice(0);assert.deepEqual(selected(loaded,1),[]);
});

test('真实 VM 回合：同一轮结算收原文，单槽预览有关系、外貌和当时感受；重算不叠加，改文失效',async t=>{
  const {e,s}=await env(t,r=>String(r.system).includes('【输出格式】')?text:String(r.system).includes('【情感原文】')?{summary:'两人见面。',feelingEvidence:[item,correction],relationships:[{对象:'林青',关系:'旧同学',好感度:99,当前状况:old}]}:{ids:['npc.0','npc.1']});
  await e.api.runTurn(s,player,player,{gameId});
  const current=s.transcript.at(-1);assert.equal(current.feelingEvidence?.length,2,JSON.stringify(current.issues));
  assert.equal(s.npcs[0].好感度,75);assert.equal(s.relationships[0].当前状况,old+' —— 一起送过信');
  const req=e.requests.filter(r=>String(r.system).includes('【情感原文】'));assert.equal(req.length,1);
  assert.ok(req[0].tools.some(tool=>tool.parameters.properties.feelingEvidence));
  assert.doesNotMatch(req[0].system,/好感度|信任度|好感 强|关系数值/);
  e.seed(gameId,s);const preview=async()=>e.call('previewContext',{gameId,input:'林青在哪里？'});
  const view=await preview();assert.equal(view.mode,'ai');assert.deepEqual([...view.ids.filter(id=>/^(npc|rel)\./.test(id))],['npc.0']);
  for(const token of ['约好周六还书','一起送过信','眉梢小痣',text,player,'情感原文记录'])assert.ok(view.text.includes(token),token);
  assert.doesNotMatch(view.text,/好感度|信任度|好感 强|欲望/);
  const again=await e.call('regenerateLatestVars',{gameId});assert.equal(again.transcript.at(-1).feelingEvidence.length,2);
  assert.ok(JSON.stringify(e.requests.at(-1).messages).includes(player));
  await e.call('editTurnBody',{gameId,seq:current.seq,role:'assistant',body:'她没有说话。'});
  const edited=await preview();assert.doesNotMatch(edited.text,/仍然很想念/);assert.ok(edited.text.includes(player));
});

test('旧档字段、显式路径和整表替换不能恢复分数，变动可逆；其他属性零值和旧行事件不丢',async t=>{
  const {e,s}=await env(t,()=>({}));const oldState=structuredClone(s);
  const projected=promptState(s);assert.doesNotMatch(JSON.stringify(projected.npcs),/好感度|信任度|欲望/);
  assert.equal(projected.relationships[0].当前状况,'一起送过信');
  assert.deepEqual(withoutMetrics({当前关系:old,chars:[{好感度:0,当前状态:old+' —— 还在等车',健康状况:'良好'}]}),{chars:[{当前状态:'还在等车',健康状况:'良好'}]});
  assert.equal(relationDetail('她说——不想走。'),'她说——不想走。');assert.equal(relationDetail('好感 强'),'');
  assert.deepEqual(withoutMetrics({好感:'中 · 信任 强 · 欲望 无',好感度:'强 · 信任 弱 · 欲望 无 —— 她不再隐瞒'}),{好感度:'她不再隐瞒'});
  assert.deepEqual(withoutMetrics({信任:'仍不愿让他碰账本',欲望度:0,上限:0,公开:false}),{信任:'仍不愿让他碰账本',上限:0,公开:false});
  const update={chars:[{姓名:'林青',好感度:1,欲望:98,当前想法:'未必可信。'},{姓名:'吴阳',信任度:10,身份:'同学'}],relationships:[{对象:'周雯',当前状况:old},{对象:'吴阳',关系:'邻居',当前状况:old+' —— 曾借过书'}],other:[{path:['npcs',0,'信任度数值'],value:1},{path:['relationships',0,'好感值'],value:99}]};
  const ds=e.api.settleToDiffs(s,update);e.api.applyDiffs(s,ds);
  assert.equal(s.npcs[0].当前想法,'未必可信。');assert.equal(s.npcs[0].信任度数值,70);assert.equal(s.npcs[2].信任度,undefined);
  assert.equal(s.relationships.length,2);assert.equal(s.relationships[1].当前状况,'曾借过书');assert.equal(s.relationships[0].好感值,undefined);
  e.api.rollbackDiffs(s,ds);assert.deepEqual(structuredClone(s),oldState);
  const blocked=e.api.settleToDiffs(s,{other:[{path:['npcs'],value:[{姓名:'周雯',好感度:21}]}]});
  assert.equal(blocked.length,0); // 整表替换不能绕过固定档案保护
  const whole=e.api.settleToDiffs(s,{other:[{path:['relationships'],value:[{对象:'周雯',信任度:21},{对象:'林青',信任度:99,备注:'还书'}]}]});
  e.api.applyDiffs(s,whole);assert.equal(s.relationships[1].备注,'还书');assert.equal(s.relationships[1].信任度,81);assert.equal(s.relationships[0].信任度,undefined);
  e.api.rollbackDiffs(s,whole);assert.deepEqual(structuredClone(s),oldState);
});

test('手机私聊态度不再加分，真实约定仍落档；关系图和 React 角色卡不展示档位',async t=>{
  const {e,s}=await env(t,()=>({reply:['先别联系了。'],事实:[{类型:'态度',内容:'不满'},{类型:'约定',内容:'明天还书'}]}));
  s.手机.联系人={wechat:['林青']};s.手机.线程={'wechat:林青':[]};e.seed(gameId,s);
  await e.call('phoneSend',{gameId,threadId:'wechat:林青',text:'还书吗？'});
  const actor=e.getState(gameId).npcs[0];assert.equal(actor.好感度,75);assert.equal(actor.约定,'明天还书');assert.doesNotMatch(e.requests[0].system,/好感 强|关系数值|信任度/);
  delete s.relationships[0].备注;
  assert.equal(relationNetwork(s).edges[0].assertions[0].evidence,'一起送过信');
  assert.deepEqual(relationChangedTurns({transcript:[{seq:0,diffs:[{path:['relationships',0,'好感度'],to:70}]}]}),[]);
  const c=loadClient();c.render().functions.initLoaded(s);const info=c.render().functions.npcCardData(actor,s.relationships[0]);
  assert.ok(info.desc.includes('一起送过信'));for(const key of ['aff','tru','des'])assert.ok(!(key in info));
});
