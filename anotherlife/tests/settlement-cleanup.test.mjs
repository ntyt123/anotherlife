import test from 'node:test';
import assert from 'node:assert/strict';
import {createHarness,clone} from './harness.mjs';
import {sceneNames,nameMention} from '../lib/scene-presence.mjs';
import {settlementRoster,promptState} from '../lib/save-care.mjs';
import {humanSockHours} from '../lib/scent-clock.mjs';
import {loadClient} from './client-harness.mjs';
import {planScentTextSync} from '../lib/scent-text-sync.mjs';
import {wardrobeTasks} from '../lib/data-integrity.mjs';
const parts=['袜子','内衣','内裤'];
function actor(姓名){
  const 穿着=Object.fromEntries(parts.map(k=>[k,{物品:'棉'+k,材质:'棉',穿着小时:1,穿着时长:'1 小时',气味强度:2,气味:'原有描述'}]));
  return {姓名,性别:'女',年龄:28,穿着,最近出场:1,当前状态:'在窗边休息'};
}
async function fixture(t,reply){
  const e=await createHarness({fetchImpl:async()=>{throw Error('offline')},stream:async function*(r){
    yield {type:'text-delta',index:0,text:reply?.(r)??'{}'};yield {type:'finish',reason:{kind:'stop'}};
  }});t.after(e.cleanup);
  const s=e.api.defaultState();Object.assign(s,{gameId:'test',phase:'play',simulation:{enabled:false},npcs:[actor('小圆'),actor('林青')]});
  Object.assign(s.protagonist,{姓名:'主角',性别:'男',年龄:30});s.world.当前日期时间='2026年1月5日 10:00';
  Object.assign(s.story,{underSeedV2:1,current_message_index:40,dataCompletion:{wardrobes:Object.fromEntries([['protagonist','主角'],['npc','小圆'],['npc','林青']].map(k=>[JSON.stringify(k),true]))}});
  s.config.scentByAI=true;e.api.tickSockScent(s,'');return {e,s};
}

test('快照和系统提示去技术字段，原档、状态、0、false、自定义值仍在',async t=>{
  const {e,s}=await fixture(t);s.npcs[0].重要=true;
  Object.assign(s.npcs[0].穿着.袜子,{_scentTextSync:{textHash:'hashOnlyMarker'},_上一双:'旧袜',状态:'干净',_自记:false,剩余:0});
  const before=clone(s),snap=JSON.parse(e.api.settleSnapshot(s,'小圆说话。')),raw=await e.api.settleSystemPrompt(s,'test','小圆说话。');
  assert.doesNotMatch(raw,/hashOnlyMarker|_scentTextSync|_上一双|"dataCompletion"|"sockTick"|"underSeedV2"/);
  assert.match(raw,/sceneNpcs/);assert.match(raw,/原有描述/);assert.deepEqual(clone(s),before);
  const value=snap.npcs[0].穿着.袜子;assert.equal(value.状态,'干净');assert.equal(value._自记,false);assert.equal(value.剩余,0);
  const ds=e.api.settleToDiffs(s,{chars:[{姓名:'小圆',穿着:{袜子:{状态:'卷边',_scentTextSync:{textHash:'fake'}}}}]});
  e.api.applyDiffs(s,ds);assert.equal(s.npcs[0].穿着.袜子._scentTextSync.textHash,'hashOnlyMarker');
  e.api.rollbackDiffs(s,ds);assert.deepEqual(clone(s.npcs[0]),before.npcs[0]);assert.equal(e.requests.length,0);
});

test('旧回复排除物名、外形，不误伤同段本人、点头和脸红',async t=>{
  const {e,s}=await fixture(t),body='搬起小圆凳，仰起小圆脸，看着小圆桌上的小圆点。';
  assert.equal(nameMention(body,'小圆'),false);
  for(const line of ['小圆脸红了。','小圆点头。','小圆坐下。'])assert.equal(nameMention(body+line,'小圆'),true);
  assert.equal(settlementRoster(s,body).full.has('小圆'),false);delete s.story.dataCompletion;
  assert.ok(!wardrobeTasks(s,body).some(x=>x.姓名==='小圆'));assert.equal(planScentTextSync(s,{body}).length,0);
  Object.assign(s.npcs[0].穿着.袜子,{穿着时长:'约一小时',_上一双:'另一双'});
  const previous=clone(s.npcs[0].穿着);
  s.world.当前日期时间='2026年1月5日 10:10';e.api.tickSockScent(s,body);e.api.tickUnderScent(s,s._lastDh,body);e.api.markAppearances(s,body,40,[]);
  assert.deepEqual(clone(s.npcs[0].穿着),previous);assert.equal(s.npcs[0].最近出场,1);
  s.npcs[0].最近出场=40;s.transcript=[{seq:3,role:'assistant',body:'小圆回家。'},{seq:4,role:'assistant',body}];
  await e.api.truncateFrom(s,40);assert.equal(s.npcs[0].最近出场,3);
});

test('出场元数据区分无人、仅提及、分镜、缺省、冲突姓名与未知人',async t=>{
  const {s}=await fixture(t),body='林青说起小圆，另一头她正在收拾行李。';
  assert.deepEqual([...sceneNames(s,body,[])],[]);assert.deepEqual([...sceneNames(s,body,['林青','无名'])],['林青']);
  assert.deepEqual([...sceneNames(s,body,undefined)],['小圆','林青']);assert.deepEqual([...sceneNames(s,'小圆桌',['小圆'])],[]);
  assert.deepEqual([...sceneNames(s,'她正在整理行李。',['小圆'])],['小圆']);s.npcs.push(actor('小圆'));
  assert.deepEqual([...sceneNames(s,body,['小圆','林青'])],['林青']);
});

test('普通轮：仅提及不续期、不计时、不发辅助同步，出场与时钟回退',async t=>{
  const {e,s}=await fixture(t,r=>!r.system?.includes('sceneNpcs')?'林青说起小圆的往事。':JSON.stringify({sceneNpcs:['林青'],world:{当前日期时间:'2026年1月5日 10:10'},summary:'谈往事。'}));
  s.npcs[1].穿着={};s.npcs[1].性别='男';s.config.toolMode=false;s.config.settle={model:'test',provider:'test'};
  s._当前状态追踪={npc0:{文本:s.npcs[0].当前状态,时:10},npc1:{文本:s.npcs[1].当前状态,时:10}};
  const before=clone(s);const entry=await e.api.runTurn(s,'继续','继续',{gameId:'test'});
  assert.equal(entry.body,'林青说起小圆的往事。');assert.equal(s.npcs[1].最近出场,40);assert.equal(s.npcs[0].最近出场,1);
  assert.ok(s._当前状态追踪.npc0.时>10);assert.equal(s._当前状态追踪.npc1.时,0);
  assert.equal(e.requests.filter(r=>r.system?.includes('成年女性衣物此刻的外观与气味')).length,0);
  assert.equal(e.requests.filter(r=>r.system?.includes('sceneNpcs')).length,1);
  assert.ok(!entry.diffs.some(d=>d.path.includes('sceneNpcs')));assert.equal(s.npcs[0].穿着.袜子.穿着小时,1);
  await e.api.truncateFrom(s,40);assert.equal(s.npcs[1].最近出场,1);assert.equal(s.story.sockTick,before.story.sockTick);
  assert.deepEqual(clone(s._当前状态追踪),before._当前状态追踪);
});

test('男性空字段读取、整套更新、结算和再读均不重建；老档非空清理可回退',async t=>{
  const {e,s}=await fixture(t);s.npcs=[{姓名:'老周',性别:'男',穿着:{袜子:{物品:'棉袜',气味:''}}}];e.seed('test',s);
  for(let n=0;n<2;n++){
    const z=await e.api.loadState('test'),sock=()=>z.npcs[0].穿着.袜子;assert.ok(!Object.hasOwn(sock(),'气味'));
    const ds=e.api.settleToDiffs(z,{chars:[{姓名:'老周',穿着:{上衣:{物品:'外套'+n},袜子:{物品:'棉袜',气味:''}}}]});e.api.applyDiffs(z,ds);
    assert.ok(!Object.hasOwn(sock(),'气味'));assert.ok(!e.api.tickSockScent(z,'老周').some(d=>d.by==='male'));
    await e.api.saveState(z);sock().气味='旧记录';const out=e.api.tickSockScent(z,'');assert.equal(out.filter(d=>d.by==='male').length,1);
    e.api.rollbackDiffs(z,out);assert.equal(sock().气味,'旧记录');
  }
});

test('主角计时写主角路径，撤销不会把穿着写到存档根',async t=>{
  const {e,s}=await fixture(t);s.protagonist=actor('主角');const before=clone(s.protagonist);
  const ds=e.api.tickUnderScent(s,1/6,'主角独自出门。',new Set());
  assert.ok(ds.some(d=>d.path.join('.')==='protagonist.穿着.内衣.穿着小时'));
  e.api.rollbackDiffs(s,ds);assert.deepEqual(clone(s.protagonist),before);assert.equal(s.穿着,undefined);
});

test('连续六次十分钟等于一小时，三处同步、旧小时值不丢，跨天无24小时尾数',async t=>{
  const {e,s}=await fixture(t);const one=clone(s);
  function go(state,time){
    state.world.当前日期时间='2026年1月5日 '+time;
    const ds=e.api.tickSockScent(state,'小圆');ds.push(...e.api.tickUnderScent(state,state._lastDh,'小圆'));return ds;
  }
  for(const time of ['10:10','10:20','10:30','10:40','10:50','11:00'])go(s,time);
  go(one,'11:00');for(const k of parts){const slot=s.npcs[0].穿着[k];assert.equal(slot.穿着小时,2);assert.equal(slot.穿着时长,'2 小时');assert.equal(slot.气味强度,one.npcs[0].穿着[k].气味强度)}
  assert.equal(humanSockHours(47.7),'1 天 23 小时 42 分钟');assert.equal(humanSockHours(48),'2 天');assert.equal(humanSockHours(0),'刚换上');assert.equal(humanSockHours(1/6),'10 分钟');
  const slot=s.npcs[0].穿着.袜子;slot.穿着小时=46.2;const ds=go(s,'12:30');assert.equal(slot.穿着小时,47.7);
  assert.equal(slot.穿着时长,'1 天 23 小时 42 分钟');e.api.rollbackDiffs(s,ds);assert.equal(slot.穿着小时,46.2);
});

test('普通模式连续两次重算不重复计时，删轮恢复轮前，投影不泄露旧哈希',async t=>{
  const {e,s}=await fixture(t,()=>JSON.stringify({world:{当前日期时间:'2026年1月5日 10:10'},sceneNpcs:['小圆'],summary:'正在交谈。'}));
  s.config.settle={model:'test',provider:'test'};s.config.toolMode=false;
  s.npcs[0].穿着.袜子._scentTextSync={textHash:'hashMarker'};
  assert.doesNotMatch(JSON.stringify(promptState(s).npcs),/hashMarker/);assert.equal(s.npcs[0].穿着.袜子._scentTextSync.textHash,'hashMarker');
  s.transcript=[{role:'assistant',body:'小圆提到了林青。',seq:39,diffs:[],summary:'谈话。'}];e.seed('test',s);
  for(let n=0;n<2;n++){
    await e.call('regenerateLatestVars',{gameId:'test'});const z=e.getState('test');
    for(const k of parts){assert.equal(z.npcs[0].穿着[k].穿着小时,70/60);assert.equal(z.npcs[1].穿着[k].穿着小时,1)}
    assert.equal(z.npcs[0].最近出场,39);assert.equal(z.npcs[1].最近出场,1);
    await e.api.truncateFrom(z,39);assert.equal(z.story.sockTick,s.story.sockTick);assert.equal(z.npcs[0].最近出场,1);
    for(const k of parts)assert.equal(z.npcs[0].穿着[k].穿着小时,1);
  }
  assert.equal(e.requests.length,2);
});

const text=x=>Array.isArray(x)?x.map(text).join(''):x && typeof x==='object'?text(x.kids):String(x??'');
const walk=x=>Array.isArray(x)?x.flatMap(walk):x&&typeof x==='object'?[x,...walk(x.kids)]:[];
const noisy=[{path:['_当前状态追踪'],to:{npc0:{文本:'追踪细节'}}},{path:['_lastDh'],to:1/6},{path:['story','sockTick'],to:28590480},
  {path:['npcs',0,'穿着','袜子','穿着小时'],to:1.1666666666666667},{path:['npcs',0,'穿着','袜子','_scentTextSync'],to:{signature:'hashMarker'}},
  {path:['npcs',1,'穿着','袜子','气味'],from:'',by:'male'},{path:['npcs',0,'最近出场'],to:40}];
const old={上衣:{物品:'外套',状态:'整齐',简介:'旧简介',_scentTextSync:{textHash:'hashMarker'}},袜子:{物品:'棉袜',穿着小时:1}};
const next={上衣:{物品:'外套',状态:'皱了'},袜子:{物品:'棉袜',穿着小时:2}};

test('手机实际组件统计可见项；整套只列变动字段、同字段合并、无内部差分空组',async t=>{
  const {e,s}=await fixture(t);const diffs=[...noisy,{path:['npcs',0,'穿着'],_prev:old,to:next},
    {path:['npcs',0,'穿着','上衣','状态'],from:'皱了',to:'整理过'}, {path:['protagonist','金钱'],from:1,to:0},
    {path:['world','当前地点'],from:'窗边',to:''}];const history=clone(diffs);
  s.transcript=[{role:'assistant',body:'第一段',seq:38,diffs:noisy},{role:'assistant',body:'第二段',seq:39,diffs}];e.seed('test',s);
  const c=loadClient();c.setViewport(320,568);const f=c.render().functions;f.initLoaded(await e.call('getState',{gameId:'test'}));f.openGenericTab('play');
  const panels=walk(c.render().tree).filter(n=>n.type==='details'&&text(n).startsWith('结算详情'));
  assert.equal(panels.length,2);assert.match(text(panels[0]),/本轮无可见变化/);
  const v=text(panels[1]);assert.match(v,/结算详情（4 项）/);assert.match(v,/穿着 · 上衣 · 状态整齐 → 整理过/);assert.match(v,/简介− 旧简介/);
  assert.match(v,/金钱1 → 0/);assert.match(v,/当前地点− 窗边/);assert.doesNotMatch(v,/hashMarker|追踪细节|_lastDh|sockTick|最近出场|皱了|棉袜|气味|穿着小时/);
  assert.deepEqual(diffs,history);assert.equal(walk(panels[1]).filter(n=>n.props?.className?.startsWith('sim-df')).length,4);
});

test('旧整表、主角单部位、跨天旧标签及空值，展示不修改原差分',()=>{
  const c=loadClient();const ds=[{path:['npcs'],_prev:[{姓名:'小圆',穿着:old}],to:[{姓名:'小圆',穿着:next}]},
    {path:['protagonist','穿着','上衣'],from:{物品:'衬衣',状态:'干净'},to:{物品:'衬衣',状态:'潮湿'}},
    {path:['npcs',0,'穿着','袜子','穿着时长'],to:'1 天 24 小时'}];const before=clone(ds);
  const rows=c.api.settlementRows(ds,{});assert.equal(rows.length,4);const v=text(c.api.SettleDetail(rows));
  assert.match(v,/整齐 → 皱了/);assert.match(v,/干净 → 潮湿/);assert.match(v,/2 天/);assert.doesNotMatch(v,/hashMarker|衬衣|24 小时/);assert.deepEqual(ds,before);
});
