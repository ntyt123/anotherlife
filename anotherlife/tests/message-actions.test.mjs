import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness, planningStream } from './harness.mjs';
import { loadClient } from './client-harness.mjs';

const tick=()=>new Promise(resolve=>setImmediate(resolve));
const threads='memory/simulator-threads-test.json';
const pair=(q,a)=>[{role:'user',content:q},{role:'assistant',content:a}];
const texts=rows=>Array.from(rows,m=>m.content);
async function rig(t,oracle=false) {
  let out='答一',reason='stop';
  const e=await createHarness({stream:r=>r.system.includes('16至24步') || r.system.includes('statuses') ? planningStream(r) : (async function*(){
    yield {type:'text-delta',index:0,text:out};yield {type:'finish',reason:{kind:reason}};
  })()});t.after(e.cleanup);
  const s=e.api.defaultState();s.gameId='test';s.phase='play';s.transcript=[{seq:0,role:'assistant',body:'开场'}];
  s.config.oracleAgent=false;s.config.assistant={provider:'test',model:'oracle'};e.seed('test',s);
  const call=(name,args={})=>e.call(name,{gameId:'test',...args});
  const ask=text=>call(oracle?'assistantChat':'planningChat',{text});
  const get=()=>call(oracle?'threadsGet':'planningGet');
  const rows=data=>oracle?data.messages:data.discussion;
  const change=(data,index,mode,args={})=>call(oracle?'threadsDeleteMessages':'planningMessage',{id:data.id,index,mode,version:data.version,action:'delete',...args});
  const answer=(text,finish='stop')=>{out=text;reason=finish;};
  return {e,s,call,ask,get,rows,change,answer};
}
for(const oracle of [false,true]) {
  const label=oracle?'神谕':'策划';
  test(label+'：重复问题只删除指定问答，过期界面、越界与无效范围不改记录；后续请求不再带入',async t=>{
    const {e,ask,get,rows,change,answer,call}=await rig(t,oracle);
    await ask('相同问题');answer('第二份旧答');await ask('相同问题');answer('后文');await ask('保留问题');
    const before=await get(),main=JSON.stringify(e.getState('test'));
    const next=await change(before,3,'pair');
    assert.deepEqual(texts(rows(next)),['相同问题','答一','保留问题','后文']);
    await assert.rejects(change(before,2,'tail'),/变化/);
    await assert.rejects(change(next,-1,'single'),/变化/);
    await assert.rejects(change(next,0,'unknown'),/范围/);
    assert.equal(e.requests.length,3);assert.equal(JSON.stringify(e.getState('test')),main);
    assert.equal((await get()).version,next.version);
    await ask('新的提问');assert.doesNotMatch(JSON.stringify(e.requests.at(-1)),/第二份旧答/);
    if(!oracle){await call('planningFinalize');assert.doesNotMatch(JSON.stringify(e.requests.at(-1)),/第二份旧答/);}
  });
  test(label+'：连续单删留下的不同轮消息绝不能重新配对；从回复往后删除保留问题',async t=>{
    const {e,ask,get,rows,change,answer,call}=await rig(t,oracle);
    await ask('甲');answer('答乙');await ask('乙');await ask('丙');
    let db=await change(await get(),1,'single');db=await change(db,1,'single');
    assert.deepEqual(texts(rows(db)),['甲','答乙','丙','答乙']);
    for (const i of [0,1]) await assert.rejects(change(db,i,'pair'),/完整/);
    if(oracle)await assert.rejects(call('assistantChat',{threadId:db.id,text:'甲',regenIndex:1,version:db.version}),/原提问/);
    else await assert.rejects(change(db,1,null,{action:'regenerate'}),/原提问/);
    db=await change(db,3,'tail');assert.deepEqual(texts(rows(db)),['甲','答乙','丙']);
    await change(db,0,'tail');assert.equal(rows(await get()).length,0);assert.equal(e.requests.length,3);
  });
  test(label+'：原位重答只带对应问题及之前讨论，重复内容和后续记录不变',async t=>{
    const {e,ask,get,rows,change,answer,call}=await rig(t,oracle);
    await ask('同一句');answer('旧答要换');await ask('同一句');answer('后面答复');await ask('后面问题');
    let db=await get();const regen=()=>oracle?call('assistantChat',{threadId:db.id,text:'同一句',regenIndex:3,version:db.version}):change(db,3,null,{action:'regenerate'});
    answer('替换成功');await regen();assert.equal(e.requests.length,4);
    assert.doesNotMatch(JSON.stringify(e.requests.at(-1)),/旧答要换|后面问题|后面答复/);
    db=await get();assert.deepEqual(texts(rows(db)),['同一句','答一','同一句','替换成功','后面问题','后面答复']);
    answer('  ');if(oracle)assert.equal((await regen()).ok,false);else await assert.rejects(regen(),/为空/);
    assert.equal((await get()).version,db.version);
    answer('截断','length');await assert.rejects(regen(),/截断/);assert.equal((await get()).version,db.version);
  });
}

test('策划编辑只改玩家发言，定稿后清理全部讨论仍保留弧线、评估、重评提示和其他局',async t=>{
  const {e,s,ask,call,get,change}=await rig(t);
  e.seed('other',{...s,gameId:'other'});await call('planningChat',{gameId:'other',text:'另一局'});
  await ask('误粘内容');const db=await get();
  await assert.rejects(change(db,1,null,{action:'edit',text:'改AI'}));
  await assert.rejects(change(db,0,null,{action:'edit',text:'  '}));
  await change(db,0,null,{action:'edit',text:'只谈下一轮'});
  assert.equal(e.requests.length,2);await call('planningFinalize');
  assert.match(JSON.stringify(e.requests.at(-1)),/只谈下一轮/);assert.doesNotMatch(JSON.stringify(e.requests.at(-1)),/误粘内容/);
  s.transcript.push({seq:1,role:'assistant',body:'后来'});e.seed('test',s);
  const evaluated=await call('planningEvaluate');assert.ok(evaluated.arc.evaluation);
  s.transcript[1].body='新分支';e.seed('test',s);
  const clean=await change(await get(),0,'tail');assert.equal(clean.needsReview,true);
  assert.deepEqual(clean.arc,evaluated.arc);assert.equal(clean.lastEvaluatedTurn,evaluated.lastEvaluatedTurn);
  assert.equal((await get()).discussion.length,0);assert.equal(e.requests.length,4);
  assert.equal((await call('planningGet',{gameId:'other'})).discussion[0].content,'另一局');
});

test('神谕删除首轮更新自动标题、去除工具与思考，不碰其他线程或已存笔记',async t=>{
  const {e,change,get,ask}=await rig(t,true);
  const untouched={id:'b',title:'其他',messages:pair('旁支','不变')};
  const first=pair('误发题干_Z19','误发回复_Y31');Object.assign(first[1],{think:'私有思考',trace:[{name:'旧工具'}]});
  e.files.set(threads,JSON.stringify({active:'a',threads:[{id:'a',title:'误发题干_Z19',messages:[...first,...pair('下一个问题','回答')]},untouched]}));
  const notes='memory/simulator-notes-test.json';e.files.set(notes,JSON.stringify({items:[{id:'n',body:'保留笔记'}]}));
  const db=await get();await assert.rejects(change(db,0,'tail',{id:'b'}),/变化/);
  await change(db,0,'pair');assert.equal(e.requests.length,0);assert.equal((await get()).title,'下一个问题');
  assert.doesNotMatch(e.files.get(threads),/误发题干_Z19|误发回复_Y31|私有思考|旧工具/);
  assert.deepEqual(JSON.parse(e.files.get(threads)).threads[1],untouched);assert.match(e.files.get(notes),/保留笔记/);
  await ask('续问');assert.doesNotMatch(JSON.stringify(e.requests.at(-1)),/误发题干_Z19|误发回复_Y31/);
});

const nodes=tree=>Array.isArray(tree)?tree.flatMap(nodes):tree?.kids?[tree,...nodes(tree.kids)]:[];
function view(e,s){
  const c=loadClient((name,args)=>e.handles.get(name)(args));c.setViewport(320,568);c.render().functions.initLoaded(s);
  const all=(cls,root=c.render().tree)=>nodes(root).filter(n=>n.props?.className?.split(' ').includes(cls));
  const find=(cls,root)=>all(cls,root)[0];
  const click=async n=>{assert.ok(n,'按钮存在');assert.ok(!n.props.disabled,'按钮可用');await n.props.onClick();await tick();};
  const hit=(root,text)=>click(nodes(root).find(n=>n.kids[0]===text));
  const input=(cls,value)=>find(cls).props.onChange({target:{value}});
  return {c,all,find,click,hit,input};
}
test('320px 策划消息栏：复制受限回退原文，编辑、重生成和确认取消均保留未发送输入',async t=>{
  const {e,s,ask,get,answer}=await rig(t);await ask('错字');await ask('保留');
  const {find,all,click,hit,input}=view(e,s);await click(find('sim-plan-btn'));
  const press=(i,text)=>hit(all('sim-plan-card')[i],text);
  input('sim-plan-prompt','未发草稿');await press(0,'复制');assert.equal(find('sim-msg-edit').props.value,'错字');await press(0,'收起原文');
  await press(0,'编辑');input('sim-msg-edit','修订后');await press(0,'保存修改');
  assert.equal((await get()).discussion[0].content,'修订后');assert.equal(e.requests.length,2);
  answer('新答');await press(1,'重新生成');assert.equal((await get()).discussion[1].content,'新答');
  await press(0,'删除');await press(0,'从此处删除');await press(0,'取消删除');assert.equal(all('sim-plan-card').length,4);
  await press(1,'删除');await press(1,'删除本轮问答');await press(1,'确认删除');
  assert.equal(all('sim-plan-card').length,2);assert.equal(find('sim-plan-prompt').props.value,'未发草稿');
  assert.deepEqual(texts((await get()).discussion),['保留','答一']);assert.equal(e.requests.length,3);
});
test('320px 神谕：从玩家消息删本轮、从回答删尾段，不影响草稿或新线程',async t=>{
  const {e,s,get}=await rig(t,true);const {c,all,find,click,hit,input}=view(e,s);
  await click(nodes(c.render().tree).find(n=>n.props?.title==='神谕'));
  for(const text of ['误发','保留']){input('sim-as-in',text);await hit(find('sim-as-foot'),'发送');await tick();}
  input('sim-as-in','未发');const press=(i,text)=>hit(all('sim-as-m')[i],text);
  assert.equal(all('sim-as-m').length,4);
  await press(1,'重新生成');assert.equal(all('sim-as-m').length,4);
  await press(0,'删除');await press(0,'删除本轮问答');await press(0,'确认删除');
  assert.equal(all('sim-as-m').length,2);await press(1,'删除');await press(1,'从此处删除');await press(1,'确认删除');
  assert.equal(all('sim-as-m').length,1);assert.equal(find('sim-as-in').props.value,'未发');
  assert.deepEqual(texts((await get()).messages),['保留']);assert.equal(e.requests.length,3);
});
