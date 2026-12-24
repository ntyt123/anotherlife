import test from 'node:test';
import assert from 'node:assert/strict';
import {createHarness,clone} from './harness.mjs';
import {loadClient} from './client-harness.mjs';
import {buildDataQualityReport} from '../lib/data-quality.mjs';
import {carePlan,promptState,settlementRoster} from '../lib/save-care.mjs';
import {storyHistory,coverage,memoryBlocks} from '../lib/context-exclusion.mjs';
const gameId='test';
const turn=(seq,body,diffs=[])=>({seq,role:'assistant',body,textVersion:'v'+seq,diffs,issues:[],options:[]});
async function setup(opts={}) {
  const e=await createHarness(opts), s=e.api.defaultState();
  Object.assign(s,{gameId,phase:'play',simulation:{enabled:false},npcs:[{姓名:'小齐',好感度:70,重要:true}],relationships:[{对象:'小齐',好感度:62,信任度:0,备注:'保留'}]});
  s.story.current_message_index=3;
  s.world.当前地点='书房'; Object.assign(s.protagonist,{姓名:'阿南',健康状态:'恢复期',健康与伤病:['扭伤'],当前地点:'厨房',是否艺人:false});
  s.transcript=[turn(0,'开局'),turn(1,'小齐来访。',[{path:['npcs',0,'好感度'],to:70}]),turn(2,'小齐离开。',[{path:['relationships',0,'好感度'],to:62}])];
  e.seed(gameId,s);return {e,s};
}
const report=e=>e.call('dataQualityReport',{gameId});
const repair=(e,plan,selected,confirm=true)=>e.call('repairSave',{gameId,token:plan.token,selected,confirm});

test('嵌套段不报假间隔，有效大段失效时保留子段和真实缺口；不改历史',()=>{
  const s={story:{},transcript:[],summaries:[[0,19],[9,18],[20,29],[30,39],[30,39],[48,49]].map(([start,end],i)=>({start,end,content:'段落'+i,ts:i}))};
  const raw=JSON.stringify(s.summaries),q=buildDataQualityReport(s);
  assert.equal(q.issues.filter(x=>x.title==='摘要覆盖存在间隔').length,1);
  assert.ok(q.issues.some(x=>x.title==='摘要范围重叠'));
  assert.deepEqual(memoryBlocks(s).map(x=>x.content),['段落0','段落2','段落4','段落5']);
  assert.equal(coverage(s).through,39);assert.doesNotMatch(storyHistory(s,10).memory,/段落1|段落3/);
  assert.equal(JSON.stringify(s.summaries),raw);
  s.transcript=[{...turn(3,'排除'),excludeFromContext:true}];
  assert.equal(memoryBlocks(s)[0].content,'段落1');assert.equal(coverage(s).through,-1);
});

test('旧数值不比较、不修复、不进投影；同名或手改仍保持原档',async t=>{
  const {e,s}=await setup();t.after(e.cleanup);
  const before=clone(s), projected=promptState(s);
  assert.equal(projected.npcs[0].好感度,undefined);assert.equal(projected.npcs[0].信任度,undefined);
  assert.equal(projected.relationships[0].好感度,undefined);assert.equal(projected.relationships[0].备注,'保留');
  assert.deepEqual(clone(s),before);s.npcs[0].好感度=58;
  assert.equal(promptState(s).npcs[0].好感度,undefined);assert.ok(carePlan(s).rows.at(-1).manual);
  s.npcs.push({姓名:'小齐'});assert.equal(carePlan(s).rows.filter(r=>r.label.includes('小齐')).length,0);
});

test('超40关系保持原始索引，近期、重要、家人和新出场优先，排除正文不触发补全',async t=>{
  const {e,s}=await setup();t.after(e.cleanup);s.story.current_message_index=150;
  s.npcs=Array.from({length:50},(_,i)=>({姓名:'旧友'+(100+i),最近出场:1,重要:i===1}));
  s.relationships=s.npcs.map(n=>({对象:n.姓名,备注:'全量',关系:'旧友'}));s.protagonist.配偶='旧友102';
  s.transcript=[{...turn(148,'旧友103'),excludeFromContext:true},turn(149,'旧友104')];
  const snap=JSON.parse(e.api.settleSnapshot(s,'旧友100发来消息。'));
  assert.equal(snap.relationships.length,50);for(const i of [0,1,2,4])assert.equal(snap.relationships[i].备注,'全量');
  assert.equal(snap.relationships[3].备注,undefined);assert.equal(snap.relationships[3].对象,'旧友103');
  assert.equal(settlementRoster(s).tasks.some(x=>x.姓名==='旧友103'),false);
  assert.ok(snap.重点人物资料待核实.some(x=>x.姓名==='旧友100' && x.缺项.includes('身份')));
});

test('兼容关系写法、显式路径及健康别名，统一投影；差分可回退',async t=>{
  const {e,s}=await setup();t.after(e.cleanup);delete s.protagonist.健康与伤病;delete s.protagonist.健康状态;const before=clone(s);
  const ds=e.api.settleToDiffs(s,{relationships:[{对象:'小齐',好感度:64,关系:'同事'}],other:[{path:['relationships',0,'信任度'],value:3}],健康与伤病:['扭伤'],protagonist:{健康状态:'恢复中'}});
  e.api.applyDiffs(s,ds);assert.equal(s.npcs[0].好感度,70);assert.equal(s.npcs[0].信任度,undefined);assert.equal(s.relationships[0].好感度,62);assert.equal(s.relationships[0].信任度,0);assert.equal(s.relationships[0].关系,'同事');
  assert.equal(s.protagonist.健康状况,'恢复中');assert.deepEqual(clone(s.protagonist.疾病与伤病),['扭伤']);
  e.api.rollbackDiffs(s,ds);assert.deepEqual(clone(s),before);
  const patch=e.api.settleToDiffs(s,{chars:[{姓名:'小齐',好感度:73},{姓名:'小陆'}],relationships:[{对象:'小齐',好感度:18},{对象:'小陆',好感度:20},{对象:'室友',关系:'朋友'}]});
  e.api.applyDiffs(s,patch);assert.equal(s.npcs[0].好感度,70);assert.equal(s.npcs[1].好感度,undefined);assert.equal(s.relationships[1].对象,'室友');assert.equal(s.relationships.length,2);
});

test('只读预览、明确确认、白名单、旧预览被拒，快照恢复原始冲突和历史',async t=>{
  const {e,s}=await setup();t.after(e.cleanup);const raw=e.getState(gameId),plan=(await report(e)).repair;
  assert.deepEqual(e.getState(gameId),raw);assert.equal(plan.rows.length,3);assert.equal(plan.rows.at(-1).manual,true);
  await assert.rejects(repair(e,plan,[0],false),/确认/);await assert.rejects(repair(e,plan,[99]),/有效/);
  assert.equal((await e.call('snapList',{gameId})).items.length,0);
  const result=await repair(e,plan,[0,1]);assert.deepEqual(e.getState(gameId).config,raw.config);assert.equal(result.npcs[0].好感度,70);assert.equal(result.relationships[0].信任度,0);assert.equal(result.protagonist.健康状况,'恢复期');assert.deepEqual(clone(result.protagonist.疾病与伤病),['扭伤']);assert.equal(result.protagonist.当前地点,'厨房');
  assert.equal(result.transcript.at(-1).diffs.length,s.transcript.at(-1).diffs.length+4);assert.equal((await report(e)).repair.rows.length,1);
  await assert.rejects(repair(e,plan,[2]),/已变化/);
  const {items}=await e.call('snapList',{gameId});assert.equal(items.length,1);
  const restored=await e.call('snapRestore',{gameId,id:items[0].id});assert.equal(restored.npcs[0].好感度,70);assert.equal(restored.relationships[0].好感度,62);
  assert.deepEqual(clone(restored.transcript),clone(s.transcript));assert.equal(e.requests.length,0);
});

test('快照位已满不覆盖历史或写主档',async t=>{
  const {e}=await setup();t.after(e.cleanup);const raw=e.getState(gameId),plan=(await report(e)).repair;
  const {max}=await e.call('snapList',{gameId});
  for(let i=0;i<max;i++) await e.call('snapSave',{gameId,name:'旧快照'+i});
  await assert.rejects(repair(e,plan,[0]),/快照最多/);assert.deepEqual(e.getState(gameId),raw);
  assert.equal((await e.call('snapList',{gameId})).items.length,max);
});

test('备份写入失败不落主档',async t=>{
  const {e}=await setup({writeFailure:p=>p.includes('simulator-snap-')?Error('模拟快照失败'):null});t.after(e.cleanup);
  const raw=e.getState(gameId),plan=(await report(e)).repair;await assert.rejects(repair(e,plan,[0]),/快照失败/);assert.deepEqual(e.getState(gameId),raw);
});

test('别人出道不再产生星途提醒，旧提醒不进入报告，其他警告保留',async t=>{
  const {e,s}=await setup({stream:request=>(async function*(){const n=request.tools?.some(x=>x.name==='game')?'game':'emit_state_update';yield {type:'tool-call-delta',index:0,id:n,name:n,argumentsDelta:JSON.stringify(n==='game'?{game_content:'同事小齐今天刚出道，发行了首张专辑。阿南在书房看完了报道。',options:[],summary:'朋友出道'}:{world:{当前日期时间:'2026年11月2日'}})};yield {type:'finish',reason:{kind:'tool-calls'}};})()});t.after(e.cleanup);
  s.transcript.at(-1).issues=[{step:'星途',why:'到「星途模拟」页打开开关，演艺资料才会开始生成。'},{step:'资料',why:'保留提示'}];
  Object.assign(s.config,{toolMode:true,settle:{provider:'test',model:'test-model'}});e.seed(gameId,s);
  const q=JSON.stringify(await report(e));assert.doesNotMatch(q,/打开开关/);assert.match(q,/保留提示/);
  const result=await e.call('generateStory',{gameId,input:'看报道'});assert.match(result.transcript.at(-1).body,/出道/);assert.equal(result.protagonist.是否艺人,false);assert.ok(!result.transcript.at(-1).issues?.some(x=>x.step==='星途'));
});

const walk=(n,p)=>Array.isArray(n)?n.flatMap(x=>walk(x,p)):n&&typeof n==='object'?[...(p(n)?[n]:[]),...walk(n.kids||[],p)]:[];
const content=n=>Array.isArray(n)?n.map(content).join(''):n&&typeof n==='object'?content(n.kids||[]):String(n??'');
test('实际设置页体检预览：待核实项不自动勾选，取消不写入，确认只提交索引',async t=>{
  const {e,s}=await setup();t.after(e.cleanup);const calls=[];
  const c=loadClient(async (name,args)=>{calls.push([name,args]);if(name.endsWith('/ping'))return {protocol:16};if(name.endsWith('/data-quality-report'))return report(e);if(name.endsWith('/repair-save'))return s;return null;});
  s.transcript.at(-1).issues=[{step:'星途',why:'到「星途模拟」页打开开关，演艺资料才会开始生成。'},{step:'资料',why:'其他资料提示仍可见'}];
  c.render().functions.initLoaded(s);c.render().functions.openGenericTab('play');
  const story=content(c.render().tree);assert.doesNotMatch(story,/到「星途模拟」页打开开关/);assert.match(story,/其他资料提示仍可见/);
  c.render().functions.openSettings();
  walk(c.render().tree,n=>n.props?.className==='sim-setting-nav')[0].kids.flat()[4].props.onClick();
  const tree=()=>c.render().tree, button=label=>walk(tree(),n=>content(n)===label && (n.type==='button'||typeof n.type==='function'))[0];
  await button('开始检查').props.onClick();assert.match(content(tree()),/主角 · 当前地点/);
  const click=()=>button('备份并修复所选（2）').props.onClick();let done=click();button('取消').props.onClick();await done;assert.equal(calls.some(([n])=>n.endsWith('/repair-save')),false);
  done=click();button('确定').props.onClick();await done;const args=calls.find(([n])=>n.endsWith('/repair-save'))[1];assert.deepEqual(clone(args.selected),[0,1]);assert.equal(args.confirm,true);assert.equal(args.changes,undefined);
});
