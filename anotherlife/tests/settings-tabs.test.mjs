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
