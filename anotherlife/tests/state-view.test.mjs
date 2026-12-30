import test from 'node:test';
import assert from 'node:assert/strict';
import {createHarness,clone} from './harness.mjs';
import {loadClient} from './client-harness.mjs';
import {createHistoryStorage} from '../lib/history-storage.mjs';
import {createViewStore,readSection} from '../lib/state-view.mjs';
const gameId='test', reader='window', bytes=x=>Buffer.byteLength(JSON.stringify(x));
const walk=n=>Array.isArray(n)?n.flatMap(walk):n&&typeof n==='object'?[n,...walk(n.kids||[])]:[];
const pause=()=>new Promise(r=>setImmediate(r));
const oldWarning='日常实付：付款人、金额、原句或重复项未能核实，未另扣，请核对。';
const long='旧档详情'.repeat(1250);
async function rig(t,archive=true){
  const reads=[],calls=[],effects=[];
  const e=await createHarness({fetchImpl(){throw Error('offline');},readFailure(k){reads.push(k);},stream:async function*(req){
    const text=req.system.includes('上下文筛选器')?{ids:['npc.0'],memories:[]}:req.system.includes('后台变量结算器')?
      {world:{当前日期时间:'2014年9月3日 08:30'},protagonist:{金钱:123},summary:'买了茶叶。',paidExpenses:[{}]}:'新正文。';
    yield {type:'text-delta',index:0,text:typeof text==='string'?text:JSON.stringify(text)};
    yield {type:'finish',reason:{kind:'stop'}};
  }});t.after(e.cleanup);
  const s=e.api.defaultState();Object.assign(s,{phase:'play',_revision:7,simulation:{enabled:false}});
  Object.assign(s.config,{scentByAI:false,toolMode:false,storyTools:true,body:{provider:'test',model:'b'},retrieve:{provider:'test',model:'r'},settle:{provider:'test',model:'s'}});
  s.protagonist.姓名='小安';s.protagonist.金钱=150;s.world.当前日期时间='2014年9月3日 08:00';s.story.current_message_index=120;
  s.npcs=[{姓名:'秋生',actorId:'q',身份:'手艺人',背景:long},{姓名:'木木',actorId:'m',身份:'厨师',背景:long}];
  s.relationships=[{对象:'秋生',关系:'邻居',备注:long}];s.实体资产=[{名称:'屋子',简介:long}];
  s.手机={线程:{'sms:1234567':[{peerActorId:'q',内容:long}]}};s.summaries=[{name:'旧街',start:0,end:9,content:long}];
  s.transcript=Array.from({length:240},(_,i)=>{
    const seq=Math.floor(i/2);
    return i%2===0?{role:'user',seq,body:'行动'+seq,sent:long,ctx:{via:'main',count:3,text:long}}:
      {role:'assistant',seq,body:seq===9?'red RED 旧文':'旧文'+seq,summary:'小结'+seq,options:['选择'+seq],think:long,
        diffs:[{path:['npcs',0,'背景'],to:long,_prev:long,_had:true}],issues:seq===119?[{step:'账务',why:oldWarning+'；购房付款尚未入账，请核对实际付款金额'},{step:'结算',why:'保留这条'}]:[{step:'账务',why:oldWarning}]};
  });
  const store=createHistoryStorage({directory:'memory/',write:(k,v)=>e.files.set(k,JSON.stringify(v))});
  const primary=archive?await store.prepare(s,gameId):s;e.seed(gameId,primary);
  const client=loadClient(async(name,args)=>{const result=await e.handles.get(name)(args);calls.push({name:name.split('/').at(-1),args,result});return result;},{onEffect(fn){effects.push(fn);}});
  const rpc=(name,args={})=>client.api.call(name,{reader,...args},gameId);
  const section=(kind,args={})=>rpc('readSection',{kind,revision:7,...args}).then(r=>r.data);
  const home=()=>rpc('getState');
  return {s,e,client,primary,reads,calls,home,rpc,section,effects};
}

test('分段档侧栏和首屏只读主档，首屏14条，按需跨块、上下文、思考、差分和总结',async t=>{
  const {s,e,reads,rpc,home,section,calls}=await rig(t);
  const panel=await rpc('getState',{reader:'panel'});assert.equal(panel.messageCount,240);assert.ok(bytes(panel)<500);assert.equal(panel.transcript,undefined);
  const x=await home();assert.equal(x._view.total,240);assert.equal(x._view.start,226);assert.equal(x.transcript.length,14);
  assert.equal(x.transcript.at(-1).options[0],'选择119');assert.equal(x.npcs[0].背景,undefined);assert.equal(x.smsPeers['sms:1234567'][0],'q');
  assert.equal(x.实体资产,undefined);assert.equal(x.手机,undefined);assert.equal(x.summaries[0].content.length,160);
  assert.doesNotMatch(JSON.stringify(x),/旧档详情(?:旧档详情){50}/);assert.equal(reads.filter(k=>k.includes('-history-')).length,0);assert.deepEqual(e.writes.filter(k=>k!=='memory/simulator-turn.log'),[]);
  const page=await section('page',{at:86});assert.equal(page.start,72);assert.equal(page.entries.length,14);
  assert.equal(page.entries.at(-1).body,s.transcript[85].body);assert.equal(reads.filter(k=>k.includes('-history-')).length,2);
  const detail=(kind,t)=>section(kind,{seq:t.seq,at:t._at,role:t.role,version:t.textVersion});
  assert.equal(await detail('ctx',page.entries[0]),long);assert.equal(await detail('think',page.entries[1]),long);
  assert.equal((await detail('diffs',page.entries[1]))[0]._prev,long);assert.equal(await section('summary',{index:0}),long);
  assert.equal((await section('actor',{index:1,actorId:'m'})).npc.背景,long);assert.equal((await section('assets')).实体资产[0].简介,long);
  await assert.rejects(section('page',{at:666}),/范围|位置/);await assert.rejects(section('actor',{index:1,actorId:'q'}),/变化/);
  await assert.rejects(detail('ctx',{...page.entries[0],textVersion:'stale'}),/变化/);
  assert.deepEqual(e.writes.filter(k=>k!=='memory/simulator-turn.log'),[]);assert.equal(e.requests.length,0);assert.equal(calls.filter(x=>x.name==='reply-chunk').length,0);
});

test('无分段、无内嵌 gameId、无 textVersion 的旧档原样读，旧客户端仍可完整导出和查询',async t=>{
  const {s,e,home,section,client}=await rig(t,false);const x=await home();assert.equal(x.gameId,gameId);assert.equal(x.transcript.length,14);
  const full=await client.api.call('getState',{},gameId);assert.equal(full.transcript.length,240);assert.equal(full.transcript.at(-1).textVersion,x.transcript.at(-1).textVersion);
  assert.deepEqual(clone(await section('search',{query:'ReD'})),[{at:19,seq:9,count:2}]);
  const file=await client.api.call('exportSession',{},gameId);const saved=JSON.parse(file.json).state;
  assert.equal(saved.transcript.length,240);assert.equal(saved.transcript[1].diffs[0]._prev,long);assert.equal(saved.summaries[0].content,s.summaries[0].content);
  assert.equal(e.getState(gameId).transcript[0].textVersion,undefined);assert.equal(e.requests.length,0);
});

test('费用不渲染，合并警告中仍保留房款和失败；关闭不发 RPC、无写入，旧版也不需要清档',async t=>{
  const {e,home,client,calls}=await rig(t);const x=await home();const a=client.render().functions;a.initLoaded(x);a.openGenericTab('play');
  const nodes=()=>walk(client.render().tree),items=()=>nodes().filter(n=>n.props?.className==='sim-issue');
  assert.equal(items().length,2);assert.doesNotMatch(JSON.stringify(items()),/日常实付/);assert.match(JSON.stringify(items()),/购房付款/);assert.match(JSON.stringify(items()),/保留这条/);
  const before=calls.length,writes=e.writes.length;nodes().find(n=>n.props?.className==='sim-issue-x').props.onClick({stopPropagation(){}});await pause();
  assert.equal(items().length,0);assert.equal(calls.length,before);assert.equal(e.writes.length,writes);assert.equal(e.getState(gameId)._revision,7);
  const changed=clone(x);changed.transcript.at(-1).textVersion='new';client.render().functions.commit(changed);assert.equal(items().length,2);
});

test('真实客户端翻页与展开上下文按需取数，不改变最新轮和正文指纹，不预读其它页',async t=>{
  const {client,home,calls}=await rig(t);const x=await home(),a=client.render().functions;a.initLoaded(x);a.openGenericTab('play');
  const nodes=()=>walk(client.render().tree),count=()=>nodes().filter(n=>n.props?.className?.includes('sim-msg assistant')).length;
  assert.equal(count(),7);const fp=client.api.txFingerprint(x);
  const btn=nodes().find(n=>typeof n.props?.onClick==='function' && String(n.kids?.[0]).startsWith('加载更早'));
  await btn.props.onClick();assert.equal(count(),14);assert.equal(client.api.txFingerprint(client.render().functions.getState()),fp);
  const ctx=nodes().find(n=>n.type==='details' && n.props?.className==='sim-think' && JSON.stringify(n.kids).includes('本轮注入'));
  ctx.props.onToggle({currentTarget:{open:true}});ctx.props.onToggle({currentTarget:{open:true}});
  for(let i=0;i<30&&!calls.some(x=>x.args.kind==='ctx');i++)await pause();
  assert.deepEqual(calls.filter(x=>x.name==='read-section').map(x=>x.args.kind),['page','ctx']);
});

test('编辑后只回实际变化；拒绝过期详情和目录覆盖，完整单人编辑不破坏其他人、手机或旧历史',async t=>{
  const {e,home,rpc,section,calls}=await rig(t);const x=await home(),base={viewBase:x._view,readRevision:7};
  await assert.rejects(rpc('saveFields',{...base,patch:{npcs:x.npcs}}),/目录/);
  await assert.rejects(rpc('saveDraft',{...base,npcs:x.npcs}),/分项/);
  await assert.rejects(rpc('editState',{...base,path:['summaries'],value:x.summaries}),/目录/);
  await assert.rejects(e.api.saveState(x),/阅读窗口/);
  const change={field:'npcs',index:0,name:'秋生',actorId:'q',value:x.npcs[0]};
  await assert.rejects(rpc('saveActors',{revision:7,changes:[change]}),/完整人物/);
  const actor=(await section('actor',{index:0,actorId:'q'})).npc;
  const next=await rpc('saveActors',{...base,revision:7,changes:[{...change,value:{...actor,身份:'画师'}}]});
  assert.equal(next.transcript.length,14);assert.equal(next._view.total,240);assert.ok(next._revision>7);assert.equal(calls.at(-1).result.__windowDelta,1);
  await assert.rejects(section('summary',{index:0}),/变化/);await assert.rejects(rpc('summaryDelete',{...base,index:0}),/变化/);
  await assert.rejects(rpc('editTurnBody',{...base,seq:9,role:'assistant',body:'错误覆盖'}),/变化/);
  const z=await e.api.loadState(gameId);assert.equal(z.npcs[0].身份,'画师');assert.equal(z.npcs[1].背景,long);assert.equal(z.summaries[0].content,long);
  assert.equal(z.手机.线程['sms:1234567'][0].内容,long);assert.equal(z.transcript[1].diffs[0]._prev,long);assert.equal(z.transcript[19].body,'red RED 旧文');
  const y=await rpc('editTurnBody',{readRevision:next._revision,viewBase:next._view,seq:9,role:'assistant',body:'改好的旧文'});
  assert.equal((await section('page',{at:20,revision:y._revision})).entries.at(-1).body,'改好的旧文');assert.equal(y._view.total,240);
});

test('生成、重发、重算、删除均为小窗口；生成不返回注入和回退，过期重算不请求模型',async t=>{
  const {e,home,rpc,calls}=await rig(t);let current=await home();
  for(const [name,input,total] of [['generateStory',{input:'买茶叶。'},242],['regenFrom',{seq:120},242],['regenerateLatestVars',{},242],['deleteFrom',{seq:120},240]]){
    current=await rpc(name,{...input,readRevision:current._revision,viewBase:current._view});
    const wire=calls.at(-1).result;assert.equal(current._view.total,total);assert.equal(current.transcript.length,14);
    assert.equal(wire.__windowDelta,1);assert.ok(bytes(wire)<60000);assert.equal(wire.entries.some(x=>x.ctx?.text),false);
    assert.ok(wire.entries.every(x=>!x.diffs?.some(d=>d._prev)));assert.equal((await e.api.loadState(gameId)).transcript.length,total);
  }
  const n=e.requests.length;await assert.rejects(rpc('regenerateLatestVars',{readRevision:7}),/变化/);assert.equal(e.requests.length,n);
});

test('归档仅写改变的页；缓存容量为零不重复写，越界索引、冷块损坏不可当空页返回',async()=>{
  const files=new Map();let writes=0;const opts={directory:'',cacheBytes:0,read:k=>files.get(k),write(k,v){writes++;files.set(k,v);}};
  const a=createHistoryStorage(opts),s={gameId,transcript:Array.from({length:200},(_,i)=>({seq:i,role:'assistant',body:String(i)}))};
  const x=await a.prepare(s);assert.equal(writes,4);const b=createHistoryStorage(opts),hydrated=await b.hydrate(x);await b.prepare(hydrated);assert.equal(writes,4);
  hydrated.transcript[80].body='更新';await b.prepare(hydrated);assert.equal(writes,5);
  const corrupt=clone(x);corrupt._historyArchive.count++;assert.throws(()=>b.size(corrupt),/条数/);
  const [one,two]=files.keys();files.set(one,files.get(two));await assert.rejects(b.readWindow(x,0,14),/校验/);await assert.rejects(b.hydrate(x),/校验/);
});

test('目录基线只按游戏和版本复用，支持嵌套状态和字段删除；凭据丢失退至首屏',async t=>{
  const {s}=await rig(t);s.gameId=gameId;s.ggStorySearch=true;const views=createViewStore(),counts=new WeakMap();
  const x=views.pack(s,{gameId},counts);delete s.ggStorySearch;s._revision++;
  const out=views.pack({state:s,ok:true},{gameId,viewBase:x._view},counts);assert.deepEqual(out.state.removed,['ggStorySearch']);assert.equal(out.ok,true);
  assert.ok(views.pack(s,{gameId,viewBase:{...x._view,revision:999}},counts)._view);
  views.clear();const fresh=views.pack(s,{gameId,viewBase:x._view},counts);assert.equal(fresh.transcript.length,14);assert.equal(fresh._view.total,240);
});

test('跨200轮搜索、旧版歌词定位、关系变更与目录字段均使用全部正文；版本不能串用',async t=>{
  const {s}=await rig(t);s.transcript.push(...Array.from({length:200},(_,i)=>({role:'assistant',seq:120+i,body:'后来。',diffs:[]})));
  s.transcript[1].diffs=[{path:['npcs',0,'身份'],_had:true,_prev:'学徒',to:'手艺人'}];
  const get=(kind,opts={})=>readSection(s,{kind,revision:7,...opts});
  assert.deepEqual(get('search',{query:'Red'}),[{at:19,seq:9,count:2}]);assert.equal(get('versions').length,320);assert.equal(get('versions')[0][2],1);
  assert.ok(get('relations',{round:0}).changes.includes(0));assert.ok(get('relations').graph.nodes.every(n=>!n.actor));
  assert.throws(()=>get('search',{query:'red',revision:6}),/变化/);assert.throws(()=>get('任意路径'),/未知/);
});

test('旧宿主无能力时不发窗口参数；损坏增量只补读一次，不重发生成',async t=>{
  const {e}=await rig(t,false);const sent=[];
  const legacy=loadClient(async (name,args)=>{if(name.endsWith('/ping'))return {protocol:16};sent.push(args);return {gameId,ok:true};});
  await legacy.api.call('getState',{reader:'window'},gameId);assert.equal(sent[0].reader,undefined);
  const actions=[];const c=loadClient(async(name,args)=>{actions.push(name);if(name.endsWith('/generate-story'))return {__windowDelta:1,base:'invalid',view:{id:'broken'}};return e.handles.get(name)(args);});
  const x=await c.api.call('generateStory',{reader,input:'继续'},gameId);assert.equal(x.transcript.length,14);
  assert.deepEqual(actions.map(x=>x.split('/').at(-1)),['ping','generate-story','get-state']);
});

test('实际 App 的初始化、点击正文人名、人物目录与其他分页效果；不先加载全档或预取档案',async t=>{
  const {client,effects,calls}=await rig(t);
  let app=client.render();
  async function runEffect(fragment,ready) {
    const fn=effects.find(f=>String(f).includes(fragment));assert.ok(fn,fragment);fn();
    for(let i=0;i<150;i++) {
      await new Promise(r=>setTimeout(r,5));effects.length=0;app=client.render();
      if(ready(app.functions.getState()))return;
    }
    assert.fail('资料未就绪：'+fragment);
  }
  await runEffect("call('getState', {}, gameId, progress)",s=>!!s?._view);
  assert.equal(calls.find(x=>x.name==='get-state').args.reader,'window');assert.equal(calls.some(x=>x.name==='read-section'),false);
  assert.equal(app.functions.getState().transcript.length,14);assert.equal(app.functions.getState().npcs[0].背景,undefined);
  const load='for(const part of sections)';
  app.functions.openNpcByActorId('q');effects.length=0;app=client.render();
  assert.match(JSON.stringify(app.functions.npcModalView()),/正在读取人物/);
  await runEffect(load,s=>!!s.npcs[0].背景);assert.ok(app.functions.npcModalView());assert.equal(app.functions.getState().npcs[1].背景,undefined);
  app.functions.npcModalView().props.onClick();app.functions.openGenericTab('npcs');effects.length=0;app=client.render();
  await runEffect(load,s=>!!s.npcs[1].背景);assert.equal(app.functions.getState().npcs[1].背景,long);
  app.functions.openGenericTab('skills');effects.length=0;app=client.render();await runEffect(load,s=>!!s.实体资产?.length);
  app.functions.openGenericTab('relations');effects.length=0;app=client.render();await runEffect(load,()=>calls.some(x=>x.args.kind==='relations'));
  assert.deepEqual(calls.filter(x=>x.name==='read-section').map(x=>x.args.kind),['actor','roster','assets','relations']);
});
