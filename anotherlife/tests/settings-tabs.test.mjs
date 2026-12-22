import test from 'node:test';
import assert from 'node:assert/strict';
import {createHarness,clone} from './harness.mjs';
import {loadClient} from './client-harness.mjs';

const gameId='test';
const walk=n=>Array.isArray(n)?n.flatMap(walk):n&&typeof n==='object'?[n,...walk(n.kids||[])]:[];
const text=n=>Array.isArray(n)?n.map(text).join(''):n&&typeof n==='object'?text(n.kids||[]):String(n??'');
const flush=()=>new Promise(resolve=>setImmediate(resolve));
async function rig(t,opts={},intercept) {
  const e=await createHarness(opts); t.after(e.cleanup);
  const s=e.api.defaultState();s.gameId=gameId;s.phase='play';s._revision=7;
  s.world.时代与年份='2024';s.protagonist.姓名='小林';s.story.current_message_index=1;
  s.transcript=[{role:'assistant',seq:0,body:'一个普通的下午。',summary:'时间：下午 地点：家里 发生的事：读书。',diffs:[]}];
  e.seed(gameId,s);
  const calls=[];
  const c=loadClient(async(name,args)=>{
    const api=name.split('/').pop().replace(/-([a-z])/g,(_,x)=>x.toUpperCase());
    calls.push([api,args]);return intercept?.(api,args)??e.call(api,args);
  });
  c.render().functions.initLoaded(s);c.render().functions.openSettings();
  const nodes=()=>walk(c.render().tree);
  const button=label=>nodes().find(n=>n.props?.onClick&&text(n)===label);
  const page=name=>nodes().find(n=>n.props?.['aria-pressed']!=null&&text(n)===name).props.onClick();
  const panel=()=>nodes().find(n=>n.props?.className==='sim-setting-pane'&&!n.props.hidden);
  const field=label=>walk(panel()).find(n=>n.props?.label===label);
  return {e,s,c,calls,nodes,button,page,panel,field};
}

test('窄屏六分类：切换不运行维护、只显示当前类、危险区默认折叠',async t=>{
  const {e,c,calls,nodes,page,panel}=await rig(t);c.setViewport(360,740);
  const nav=nodes().find(n=>n.props?.className==='sim-setting-nav');
  assert.equal(text(nav),'常规模型写作记忆存档更多');
  assert.match(text(panel()),/叙述人称/);
  for(const [k,pattern] of [['模型',/高级参数 · 输出上限/],['写作',/长期偏好/],['记忆',/整理未总结的部分/],['更多',/查看日志/],['存档',/快照管理/]]){
    page(k);assert.match(text(panel()),pattern);assert.equal(nodes().filter(n=>n.props?.className==='sim-setting-pane'&&!n.props.hidden).length,1);
    assert.doesNotMatch(text(panel()),/试生图|补齐电话|补全回退依据|重建历史小结/);
  }
  assert.equal(walk(panel()).find(n=>n.props?.className?.includes('sim-setting-danger')).props.open,undefined);
  assert.match(text(panel()),/导出正文/);assert.equal(calls.length,0);assert.equal(e.requests.length,0);
});

test('草稿切页保留，独立即时设置不夹带草稿，撤销不回滚已保存的正文配置',async t=>{
  const {page,field,button,e,s,calls}=await rig(t);
  assert.ok(button('保存设定').props.disabled);page('记忆');field('最小基线字段').props.onChange('临时草稿');
  page('常规');field('最小字数（0=不指定）').props.onChange('777');await flush();await flush();
  assert.equal(calls.find(([n])=>n==='saveConfig')[1].config.baseline,s.config.baseline);
  page('记忆');assert.equal(field('最小基线字段').props.value,'临时草稿');button('撤销修改').props.onClick();
  assert.equal(field('最小基线字段').props.value,s.config.baseline);
  assert.equal(e.getState(gameId).config.bodyMinWords,777);
  field('单轮命中上限').props.onChange('37');page('模型');await button('保存设定').props.onClick();
  assert.deepEqual(clone(calls.at(-1)[1].config),{retrieveMax:37});assert.equal(e.getState(gameId).config.retrieveMax,37);
  assert.equal(e.getState(gameId).config.bodyMinWords,777);assert.ok(button('保存设定').props.disabled);
});

test('保存失败不吞草稿',async t=>{
  const {page,field,button}=await rig(t,{},api=>{if(api==='saveConfig') throw Error('写入失败')});
  page('记忆');field('最小基线字段').props.onChange('待重试');await button('保存设定').props.onClick();
  assert.equal(field('最小基线字段').props.value,'待重试');assert.ok(!button('保存设定').props.disabled);
});

test('体检只读，兼容工具仅按候选显示，取消补号不发请求',async t=>{
  const {e,s,calls,page,panel,button}=await rig(t);page('存档');await button('开始检查').props.onClick();
  assert.doesNotMatch(text(panel()),/旧版存档兼容工具|备份并修复所选/);
  s.npcs=[{姓名:'阿天'}];s.transcript[0].diffs=[{path:['world','天气'],from:'晴',to:'阴'}];
  s.transcript.push({role:'assistant',seq:1,body:'隐藏轮',excludeFromContext:true,diffs:[]});
  e.seed(gameId,s);const before=e.getState(gameId);await button('重新检查').props.onClick();
  assert.match(text(panel()),/补齐电话 · 调用模型/);assert.match(text(panel()),/补全回退依据/);assert.doesNotMatch(text(panel()),/重建历史小结/);
  const pending=button('补齐电话 · 调用模型').props.onClick();button('取消').props.onClick();await pending;
  assert.equal(calls.some(([n])=>n==='backfillPhones'),false);assert.deepEqual(e.getState(gameId),before);assert.equal(e.requests.length,0);
  const fix=button('补全回退依据').props.onClick();button('确定').props.onClick();await fix;
  assert.equal(e.getState(gameId).transcript[0].diffs[0]._had,true);assert.equal(button('补全回退依据'),undefined);
  assert.equal(e.requests.length,0);
});

test('危险操作取消或宿主尚未重启，不发出重置请求',async t=>{
  const {calls,page,button}=await rig(t,{},api=>api==='ping'?{protocol:16}:undefined);
  page('存档');for(const answer of ['取消','确定']){
    const pending=button('清空本局数据').props.onClick();button(answer).props.onClick();await pending;
  }
  assert.ok(!calls.some(([n])=>n==='resetAll'));
});

for(const phase of ['character','world','all']) test('重置 '+phase+'：保留差异，重置前快照可恢复原正文',async t=>{
  const {e,s}=await rig(t);const result=await e.call(phase==='all'?'resetAll':'resetPhase',{gameId,phase,expectedRevision:7});
  assert.equal(result.transcript.length,0);assert.equal(result.phase,phase==='character'?'character':'world');
  assert.equal(result.world.时代与年份==='2024',phase==='character');
  const snaps=await e.call('snapList',{gameId});assert.equal(snaps.items.length,1);
  const restored=await e.call('snapRestore',{gameId,id:snaps.items[0].id});
  assert.equal(restored.transcript[0].body,s.transcript[0].body);assert.equal(restored.protagonist.姓名,'小林');
  assert.equal(restored.world.时代与年份,'2024');assert.equal(e.requests.length,0);
});

test('版本过期、备份失败均拒绝重置，原存档不变',async t=>{
  const {e}=await rig(t,{writeFailure:p=>p.includes('simulator-snap-')?Error('快照未写入'):null});
  const before=e.getState(gameId);
  for(const api of ['resetPhase','resetAll']){
    await assert.rejects(e.call(api,{gameId,expectedRevision:5}),/已变化/);
    await assert.rejects(e.call(api,{gameId,expectedRevision:7}),/快照未写入/);
    assert.deepEqual(e.getState(gameId),before);
  }
});

test('快照位满时保留现有快照，不允许清空或重置',async t=>{
  const {e}=await rig(t);const before=e.getState(gameId);
  const {max}=await e.call('snapList',{gameId});
  for(let i=0;i<max;i++) await e.call('snapSave',{gameId,name:'旧快照'+i});
  for(const api of ['resetPhase','resetAll']) await assert.rejects(e.call(api,{gameId}),/快照最多/);
  assert.equal((await e.call('snapList',{gameId})).items.length,max);assert.deepEqual(e.getState(gameId),before);
});

test('清空后的空档重载版本一致，不能用旧确认再次清档',async t=>{
  const {e}=await rig(t);const cleared=await e.call('resetAll',{gameId,expectedRevision:7});
  assert.equal((await e.api.loadState(gameId))._revision,cleared._revision);
  await assert.rejects(e.call('resetAll',{gameId,expectedRevision:7}),/已变化/);
});

test('旧版工具无有效输出时不会发起第二次付费请求',async t=>{
  const {e,s}=await rig(t,{stream:()=> (async function*(){
    yield {type:'text-delta',index:0,text:'（这一轮模型只输出了思考过程）'};
    yield {type:'finish',reason:{kind:'stop'}};
  })()});
  s.config.phone=s.config.summary={provider:'test',model:'test'};s.npcs=[{姓名:'小周'}];s.transcript[0].summary='旧小结';e.seed(gameId,s);
  await assert.rejects(e.call('backfillPhones',{gameId}),/补齐电话失败/);
  assert.equal(e.requests.length,1);assert.equal(e.getState(gameId).npcs[0].联系方式,undefined);
  const result=await e.call('rebuildSummaries',{gameId});assert.equal(result.失败批,1);
  assert.equal(e.requests.length,2);assert.equal(e.getState(gameId).transcript[0].summary,'旧小结');
});

test('固定栏铃铛在正文、笔记和设置都可点；与原开关双向同步且只提交 sound',async t=>{
  const {e,s,c,nodes,calls}=await rig(t);
  s.config.sound={on:true,vol:0.35};e.seed(gameId,s);
  const loaded=await e.call('getState',{gameId});c.render().functions.initLoaded(loaded);
  c.setViewport(360,740);c.render().functions.openGenericTab('play');
  const quick=()=>nodes().find(n=>n.props?.['aria-label']==='正文提示音');
  const nav=nodes().find(n=>n.props?.className==='sim-rail-nav');
  assert.equal(nav.kids[0].props['aria-label'],'正文提示音');assert.match(text(nav),/🔔.*↑.*↓.*⇩/);
  assert.ok(!walk(nodes().find(n=>n.props?.className==='sim-rail-tabs')).some(n=>n.props?.['aria-label']==='正文提示音'));
  assert.equal(quick().props['aria-pressed'],true);assert.match(c.api.getCSS(),/sim-rail-tab\.sim-sound-toggle\{min-height:44px/);
  const before=c.api.txFingerprint(loaded);await quick().props.onClick();
  assert.equal(quick().props['aria-pressed'],false);assert.match(text(quick()),/🔕/);
  assert.deepEqual(clone(calls.find(([api])=>api==='saveConfig')[1].config),{sound:{on:false,vol:0.35}});
  assert.equal(e.getState(gameId).config.sound.on,false);assert.equal(c.api.txFingerprint(c.render().functions.getState()),before);
  c.render().functions.openGenericTab('notes');assert.equal(quick().props['aria-pressed'],false);
  c.render().functions.openSettings();const settings=nodes().find(n=>n.type?.name==='SoundCfg');
  const previous=walk(settings.type()).find(n=>text(n)==='🔕 关'&&n.props?.onClick);assert.ok(previous);
  await previous.props.onClick();assert.equal(quick().props['aria-pressed'],true);
  assert.deepEqual(clone(e.getState(gameId).config.sound),{on:true,vol:0.35});assert.equal(e.requests.length,0);
});

test('生成中可随时静音，保存不解除忙碌、不清输入，失败恢复开关',async t=>{
  let reject;
  const {c,nodes}=await rig(t,{},api=>api==='saveConfig'?new Promise((_,fail)=>{reject=fail}):undefined);
  const f=c.render().functions;f.openGenericTab('play');f.setOpeningBusy(true);f.setInput('还没有发出的行动');
  const quick=()=>nodes().find(n=>n.props?.['aria-label']==='正文提示音');
  assert.equal(quick().props['aria-pressed'],true);assert.ok(!quick().props.disabled);
  const save=quick().props.onClick();assert.equal(quick().props['aria-pressed'],false);await flush();
  assert.equal(c.render().functions.getBusy(),true);reject(new Error('测试拒绝写盘'));await save;
  assert.equal(quick().props['aria-pressed'],true);assert.equal(c.render().functions.getBusy(),true);
  assert.equal(c.render().functions.getInput(),'还没有发出的行动');assert.match(text(nodes()),/提示音设置保存失败/);
});

test('连续点击两次以前一次保存确认值为回退基准，不丢失后一次切换',async t=>{
  const pending=[];
  const {s,nodes,calls}=await rig(t,{},api=>api==='saveConfig'?new Promise((resolve,reject)=>pending.push({resolve,reject})):undefined);
  const quick=()=>nodes().find(n=>n.props?.['aria-label']==='正文提示音');
  const first=quick().props.onClick(),second=quick().props.onClick();await flush();
  assert.deepEqual(calls.filter(([api])=>api==='saveConfig').map(([,a])=>a.config.sound.on),[false,true]);
  pending[0].resolve({...s,config:{...s.config,sound:{on:false}}});await first;assert.equal(quick().props['aria-pressed'],true);
  pending[1].reject(new Error('存盘失败'));await second;assert.equal(quick().props['aria-pressed'],false);
});

test('远端大档：旧协议模拟丢分片复现超时，新界面保存世界新闻只收小回执且下一轮仍走增量',async t=>{
  const {receiveStateReply,stateBasis}=await import('../lib/state-transfer.mjs');
  const {e,s,c,calls,page,nodes}=await rig(t);
  s.config.tokens={story:12345,news:21000};s.story.current_message_index=99;
  s.transcript=Array.from({length:100},(_,seq)=>({seq,role:'assistant',body:'测试'.repeat(4000),textVersion:'v'+seq,diffs:[]}));
  e.seed(gameId,s);
  const old=await e.call('saveTokens',{gameId,tokens:s.config.tokens});assert.ok(old.__simulatorReply.parts>1);
  await assert.rejects(receiveStateReply(old,{timeoutMs:10,read:()=>new Promise(()=>{}),release:id=>e.call('releaseReply',{gameId,id})}),/存档读取超时/);
  assert.equal(e.getState(gameId).config.tokens.news,21000);
  const loaded=await c.api.call('getState',{},gameId);c.render().functions.initLoaded(loaded);page('模型');calls.length=0;
  const news=()=>nodes().find(n=>n.props?.['aria-label']==='世界新闻输出上限');
  await news().props.onBlur({target:{value:'21000'}});assert.equal(calls.length,0);
  const before=c.render().functions.getState();await news().props.onBlur({target:{value:'24576'}});
  assert.deepEqual(calls.map(x=>x[0]),['saveTokens']);assert.deepEqual(clone(calls[0][1].tokens),{news:24576});
  const after=c.render().functions.getState();assert.equal(before.transcript,after.transcript);assert.equal(after.transcript.length,100);
  assert.equal(news().props.defaultValue,24576);assert.equal(after.config.tokens.story,12345);assert.equal(after._revision,e.getState(gameId)._revision);
  assert.match(text(nodes()),/世界新闻 · 已保存 24576 token/);assert.equal(e.requests.length,0);
  await news().props.onBlur({target:{value:''}});assert.equal(news().props.defaultValue,20000);
  assert.deepEqual(clone(calls[1][1].syncBasis),stateBasis(after));assert.equal(e.getState(gameId).config.tokens.news,undefined);
  assert.equal(e.getState(gameId).config.tokens.story,12345);assert.equal(calls.length,2);
});

test('远端按项确认：连续修改不覆盖其他设备刚保存的设置，越界显示真实上限',async t=>{
  const {e,s,c,page,nodes,calls}=await rig(t);page('模型');
  const other=await e.call('saveTokens',{gameId,tokenKey:'summary',tokens:{summary:8888,story:3333}});
  assert.ok(JSON.stringify(other).length<512);assert.equal(other.transcript,undefined);assert.deepEqual(clone(other.tokens),{summary:8888});
  const input=label=>nodes().find(n=>n.props?.['aria-label']===label+'输出上限');
  const first=input('世界新闻').props.onBlur({target:{value:'999999'}}),second=input('正文').props.onBlur({target:{value:'12345'}});
  await Promise.all([first,second]);assert.deepEqual(calls.filter(x=>x[0]==='saveTokens').map(x=>x[1].tokenKey),['news','story']);
  assert.deepEqual(e.getState(gameId).config.tokens,{summary:8888,story:12345,news:65536});assert.equal(input('世界新闻').props.defaultValue,65536);
  assert.equal(c.render().functions.getState()._revision,s._revision);assert.equal(e.requests.length,0);
  const revision=e.getState(gameId)._revision;
  await assert.rejects(e.call('saveTokens',{gameId,tokenKey:'__proto__',tokens:{}}),/字段无效/);
  await assert.rejects(e.call('saveTokens',{gameId,tokenKey:'news',tokens:{}}),/字段无效/);
  assert.equal(e.getState(gameId)._revision,revision);
});

test('旧宿主不能接收新版单项提交；写盘失败、错局确认不冒充保存成功',async t=>{
  for(const failure of ['old','disk','wrong']){
    const {e,c,page,nodes,calls}=await rig(t,{},(api,args)=>{
      if(api==='ping'&&failure==='old')return {protocol:16};
      if(api!=='saveTokens')return;
      if(failure==='disk')throw Error('测试写盘失败');
      return {gameId:'another',tokenReceipt:1,tokenKey:'news',tokens:args.tokens,previousRevision:7,revision:8};
    });
    page('模型');const before=c.render().functions.getState();
    await nodes().find(n=>n.props?.['aria-label']==='世界新闻输出上限').props.onBlur({target:{value:'24444'}});
    assert.equal(c.render().functions.getState(),before);assert.equal(c.render().functions.getBusy(),false);
    assert.match(text(nodes()),failure==='old'?/重启服务端 DSH/:failure==='disk'?/测试写盘失败/:/未收到有效保存确认/);
    assert.equal(calls.filter(([api])=>api==='saveTokens').length,failure==='old'?0:1);assert.equal(e.requests.length,0);
  }
});

test('无版本单文件旧档：只读体检不迁移，四类设置回执不回传正文，重开留住旧字段和回退记录',async t=>{
  const {e,s,c,calls,page,panel,button}=await rig(t);
  delete s._revision;delete s.gameId;
  s.旧字段={保留:'只在旧档中出现的内容'};s.transcript[0].excludeFromContext=true;
  s.transcript[0].diffs=[{path:['world','天气'],from:'晴',to:'阴'}];
  s.config.extraOption='keep';s.config.tokens={news:24576};e.seed(gameId,s);
  const before=e.getState(gameId),report=await e.call('dataQualityReport',{gameId});
  assert.equal(report.storage.total,Buffer.byteLength(JSON.stringify(before)));
  assert.equal(report.storage.messages,1);assert.equal(report.storage.history.find(x=>x[0]==='回退记录')[1],Buffer.byteLength(JSON.stringify(s.transcript[0].diffs)));
  assert.doesNotMatch(JSON.stringify(report.storage),/旧字段|普通的下午|天气|只在旧档/);
  page('存档');await button('开始检查').props.onClick();assert.match(text(panel()),/存档体积.*历史消息明细.*回退记录/);
  assert.deepEqual(e.getState(gameId),before);const loaded=await c.api.call('getState',{},gameId);let rev=loaded._revision;
  for(const [kind,args] of [['saveConfig',{config:{sound:{on:false}}}],['saveReasoning',{reasoning:{body:'high'}}],['setSkin',{skin:'neon'}],['saveOracleAgent',{on:false}]]){
    const receipt=await c.api.call(kind,args,gameId);
    assert.equal(receipt.kind,kind);assert.equal(receipt.settingsReceipt,1);assert.equal(receipt.previousRevision,rev);
    assert.equal(receipt.unchanged,true);assert.equal(receipt.transcript,undefined);assert.equal(receipt.world,undefined);rev=receipt.revision;
  }
  const after=await c.api.call('getState',{},gameId);
  assert.deepEqual(clone(after.transcript),clone(loaded.transcript));assert.deepEqual(clone(after.旧字段),s.旧字段);
  assert.equal(after.skin,'neon');assert.equal(after.config.extraOption,'keep');assert.equal(after.config.tokens.news,24576);
  assert.equal(after.config.oracleAgent,false);assert.equal(after.config.sound.on,false);assert.equal(after.config.reasoning.body,'high');
  assert.equal(after._revision,rev);assert.equal(e.getState(gameId)._historyArchive,undefined);assert.equal(e.requests.length,0);
  assert.ok(!calls.some(([api])=>api==='replyChunk'));
  const legacy=await e.call('setSkin',{gameId,skin:'paper'});assert.equal(legacy.transcript.length,1);assert.ok(legacy.world);
});

test('分块旧档：多兆历史不随设置回传，皮肤与提示音不替换本地历史，不丢其它设置草稿',async t=>{
  const {e,s,c,calls,page,button,field,nodes}=await rig(t);
  s.story.current_message_index=70;s.transcript=Array.from({length:141},(_,seq)=>({role:'assistant',seq,body:'历史'.repeat(2600),diffs:[{path:['world','旧字段'],from:seq,to:seq+1}]}));e.seed(gameId,s);
  const legacy=await e.call('saveConfig',{gameId,config:{retrieveMax:27}});assert.ok(legacy.__simulatorReply.parts>1);
  const stored=e.getState(gameId);assert.ok(stored._historyArchive.chunks.length>0);
  const loaded=await c.api.call('getState',{},gameId);c.render().functions.initLoaded(loaded);page('记忆');field('最小基线字段').props.onChange('暂不提交');
  const history=c.render().functions.getState().transcript;calls.length=0;
  page('常规');await button('霓虹玻璃').props.onClick();assert.equal(c.render().functions.getState().skin,'neon');
  await nodes().find(n=>n.props?.['aria-label']==='正文提示音').props.onClick();
  const next=c.render().functions.getState();assert.equal(next.config.sound.on,false);assert.equal(next.transcript,history);
  assert.equal(next._revision,e.getState(gameId)._revision);assert.deepEqual(calls.map(x=>x[0]),['setSkin','saveConfig']);
  assert.equal(calls[1][1].settingsReceipt,1);assert.ok(calls[1][1].syncBasis.revision>loaded._revision);
  page('记忆');assert.equal(field('最小基线字段').props.value,'暂不提交');assert.notEqual(e.getState(gameId).config.baseline,'暂不提交');
  assert.deepEqual(e.getState(gameId)._historyArchive,stored._historyArchive);
  const report=await e.call('dataQualityReport',{gameId});assert.equal(report.storage.messages,141);
  assert.ok(report.storage.total>2*1024*1024);assert.equal(report.__simulatorReply,undefined);
  const reopened=await c.api.call('getState',{},gameId);assert.deepEqual(clone(reopened.transcript),clone(history));assert.equal(e.requests.length,0);
});

test('旧端整档回退、新端错局拒绝、跨端剧情更新不推进本地历史基线',async t=>{
  const old=await rig(t,{},api=>api==='ping'?{protocol:16}:undefined);
  const whole=await old.c.api.call('saveConfig',{config:{retrieveMax:32}},gameId);
  assert.ok(whole.transcript);assert.equal(old.calls.at(-1)[1].settingsReceipt,undefined);
  const invalid=await rig(t,{},api=>api==='saveConfig'?{settingsReceipt:1,kind:'saveConfig',gameId:'other',config:{},previousRevision:7,revision:8}:undefined);
  await assert.rejects(invalid.c.api.call('saveConfig',{config:{}},gameId),/保存未确认/);
  const {e,s,c,calls}=await rig(t);const loaded=await c.api.call('getState',{},gameId);s._revision=10;s.transcript[0].body='另一设备修改了正文。';e.seed(gameId,s);
  const changed=await c.api.call('setSkin',{skin:'neon'},gameId);assert.equal(changed.unchanged,false);
  await c.api.call('saveReasoning',{reasoning:{body:'low'}},gameId);
  assert.equal(calls.at(-1)[1].syncBasis.revision,loaded._revision);assert.equal(e.getState(gameId).transcript[0].body,s.transcript[0].body);
});
