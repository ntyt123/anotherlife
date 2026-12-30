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

test('出场必须区分说话人与话中人，模仿、回忆和转述不因漏交名单或多报翻成出场',()=>{
  const everyone=['林青','周游','小圆','方远','李想','何平','陆静','江河','陶安'];
  const state={npcs:everyone.map(姓名=>({姓名}))};
  const lines=['林青端着茶杯，朝教室里招了招手。','上了楼，连周游问他中午来不来的喊声都没顾上回。',
    '「路上碰见小圆和方远了，猜怎么着？」李想清了清嗓子。','李想学着小圆的腔调喊道：「『你可真早啊！』」',
    '李想又说起何平，转述了江河的话。','“我昨天给陆静回了电话。”','林青想起了上回陶安在台上发言的样子。'];
  const body=lines.join('\n'), expected=['林青','周游','李想'];
  for (const value of [undefined,everyone,everyone.map((姓名,i)=>({姓名,段号:[1,2,4,3,3,5,6,5,7][i]}))]) {
    const audit={};assert.deepEqual([...sceneNames(state,body,value,audit)].sort(),[...expected].sort());
    assert.equal(audit.accepted,3);assert.doesNotMatch(JSON.stringify(audit),/李想|上了楼/);
  }
  for(const text of ['「我替小圆问你：『江河到了吗？』」林青说。','林青提到小圆，听说江河还在外地。','林青打开了小圆的照片。',
    '林青回忆起小圆说过的话。','林青模仿小圆的声音。','林青说：「我昨晚看到\n小圆和江河结伴回家。」']){
    for(const submitted of [undefined,['小圆','林青','江河'].filter(n=>text.includes(n))]) assert.deepEqual([...sceneNames(state,text,submitted)],['林青'],text);
  }
});

test('出场按具体段号验人，保留真正参与者、已登记称呼、异地分镜和实时远程；坏结果不放宽名单',()=>{
  const state={npcs:[{姓名:'林青'},{姓名:'小圆',昵称:'圆圆'},{姓名:'陆静'},{姓名:'方远'}]};
  const body='林青谈到了小圆。\n另一头，小圆正在整理行李。\n电话那头，陆静接着问：「方远的工作定了？」\n圆圆也接过电话。';
  const cast=[{姓名:'林青',段号:1},{姓名:'小圆',段号:2},{姓名:'陆静',段号:3}];
  assert.deepEqual([...sceneNames(state,body,cast)],['林青','小圆','陆静']);
  assert.deepEqual([...sceneNames(state,body,[{姓名:'小圆',段号:4}])],['小圆']);
  for (const value of [[],[{姓名:'小圆',段号:1}],[{姓名:'方远',段号:3}],[{姓名:'林青',段号:99}],['未登记'],[null]])assert.deepEqual([...sceneNames(state,body,value)],[]);
  assert.deepEqual([...sceneNames(state,body,[cast[0],null,'未登记'])],['林青']);
  assert.deepEqual([...sceneNames(state,'她正在接电话。',['林青','方远'])],[]);
  assert.deepEqual([...sceneNames(state,'拐进过道，林青喊住了他。',['林青'])],['林青']);
  assert.deepEqual([...sceneNames(state,'林青说起了小圆。\n:::wechat\n小圆|你好\n:::\n<导演笔记>陆静笑了。</导演笔记>')],['林青']);
  assert.deepEqual([...sceneNames(state,'林青说起了小圆。小圆后来自己推门进来。')],['林青','小圆']);
  state.npcs.push({姓名:'小圆'});assert.deepEqual([...sceneNames(state,body,cast)],['林青','陆静']);
});

test('实际生成与重算按同一份已核名单计时、记录出场和共同经历；提及不能靠旧档出场兜底复活',async t=>{
  const body='林青给主角递来菜单，笑道：「小圆说这里的汤不错。」';
  let sceneNpcs=[{姓名:'小圆',段号:1},{姓名:'林青',段号:1}];
  const {e,s}=await fixture(t,r=>!r.system?.includes('sceneNpcs')?body:JSON.stringify({sceneNpcs,world:{当前日期时间:'2026年1月5日 10:10'},
    sharedEvents:['林青','小圆'].map(人物=>({人物,方式:'现场',进展:'经历',段号:1})),summary:'递菜单。'}));
  s.config.toolMode=false;s.config.settle={model:'test',provider:'test'};s.npcs[1].穿着={};s.npcs[1].性别='男';
  s.transcript=[{role:'assistant',seq:2,body:'小圆回家。'},{role:'assistant',seq:37,body:'林青说起小圆。'}];
  s.npcs[0].最近出场=2;await e.api.runTurn(s,'继续','继续',{gameId:'test'});e.seed('test',s);
  for(const [i,source] of ['anchors','names','fallback'].entries()){
    if(i){sceneNpcs=i===1?['林青','小圆']:undefined;await e.call('regenerateLatestVars',{gameId:'test'});}
    const z=e.getState('test'),turn=z.transcript.at(-1);assert.equal(turn.body,body);assert.equal(turn.sceneAudit.source,source);
    assert.equal(turn.sceneAudit.accepted,1);assert.equal(turn.sharedAudit.accepted,1);assert.equal(turn.sharedAudit.identity,1);
    assert.equal(z.npcs[0].最近出场,2);assert.equal(z.npcs[1].最近出场,40);assert.equal(z.npcs[0].穿着.袜子.穿着小时,1);
    assert.ok(!turn.diffs.some(d=>d.path.includes('sceneNpcs')||d.path.includes('sharedEvents')));
  }
  const z=await e.api.loadState('test');await e.api.truncateFrom(z,40);assert.equal(z.npcs[1].最近出场,1);assert.equal(z.npcs[0].最近出场,2);
  z.npcs[0].最近出场=49;await e.api.truncateFrom(z,49);assert.equal(z.npcs[0].最近出场,2);
  delete z.npcs[0].最近出场;e.api.markAppearances(z,body,40,[]);assert.equal(z.npcs[0].最近出场,2);
});

test('不带引号的间接转述、旧照片和未接通的电话只认实际参与者，不挡本人后来开口',()=>{
  const s={protagonist:{姓名:'叶舟'},npcs:[{姓名:'陆静'},{姓名:'李想'}]};
  for(const body of ['陆静说李想昨天给她打电话了。','叶舟听陆静说，李想上周回了老家。','陆静对叶舟说，李想明天来。',
    '陆静笑着问起李想的近况。','陆静翻了翻李想发来的旧照片。','陆静看着李想的微信头像。','陆静在心里想，不能再让李想知道。',
    '陆静拨通电话，李想没有接听。','陆静试着给李想打电话，没人接。','李想没能参加这次聚会。陆静把礼物带了回去。',
    '陆静提议明天去找李想。','陆静打开相册。照片里，李想举着奖杯。','陆静约李想吃饭，李想没来。']){
    for(const value of [undefined,['陆静','李想'],['陆静','李想'].map(姓名=>({姓名,段号:1}))]) {
      assert.deepEqual([...sceneNames(s,body,value)],['陆静'],body);
      assert.deepEqual([...sceneNames(s,body+'几分钟后，李想敲了敲门。',value)],['陆静','李想'],body);
    }
  }
  for(const body of ['陆静给李想打电话，接通后两人商量了几句。','陆静把消息转告李想。','陆静朝李想招了招手。','陆静说完，李想推门进来。'])assert.deepEqual([...sceneNames(s,body)],['陆静','李想'],body);
});

test('曾用名和归档重名按往事同一份身份表核对，名单作废时不扫描无关姓名',()=>{
  const s={npcs:[{姓名:'陆静',actorId:'a'},{姓名:'李想',actorId:'b'}],simulation:{actorRefs:[{actorId:'a',name:'陆静',aliases:['小舟']}]}};
  const body='小舟推门进来，李想抬起了头。';const row={姓名:'陆静',段号:1};assert.deepEqual([...sceneNames(s,body,[row])],['陆静']);
  s.simulation.actorRefs.push({name:'小舟',actorId:'c',archived:true});assert.deepEqual([...sceneNames(s,body,[row])],[]);
  assert.deepEqual([...sceneNames(s,body,{姓名:'陆静'})],[]);assert.deepEqual([...sceneNames(s,body,{})],[]);
});
