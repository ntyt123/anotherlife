import test from 'node:test';
import assert from 'node:assert/strict';
import {createHarness,planningStream,clone} from './harness.mjs';
import {loadClient} from './client-harness.mjs';

const walk=t=>Array.isArray(t)?t.flatMap(walk):t?.kids?[t,...walk(t.kids)]:[];
const text=t=>Array.isArray(t)?t.map(text).join(''):t?.kids?text(t.kids):String(t??'');
const wait=()=>new Promise(r=>setImmediate(r));
async function rig(t){
  const e=await createHarness({stream:planningStream,fetchImpl:async()=>{throw Error('offline')}});t.after(e.cleanup);
  const s=e.api.defaultState();s.gameId='test';s.phase='play';s.transcript=[{role:'assistant',seq:0,body:'开场',diffs:[]}];e.seed('test',s);
  await e.call('planningChat',{gameId:'test',text:'旅行'});await e.call('planningFinalize',{gameId:'test'});
  const calls=[];
  const c=loadClient((name,args)=>{
    calls.push({name,args});
    if(name.endsWith('/generate-story')){
      const next=clone(s);next.transcript.push({role:'assistant',body:'到了车站',seq:1,diffs:[]});return next;
    }
    return e.handles.get(name)(args);
  });
  c.setViewport(320,568);const render=()=>c.render();const f=render().functions;f.initLoaded(s);f.openGenericTab('play');
  const all=(cls,root=render().tree)=>walk(root).filter(n=>n.props?.className?.split(' ').includes(cls));
  const find=(cls,root)=>all(cls,root)[0];const label=(str,root=render().tree)=>walk(root).find(n=>n.props?.onClick&&text(n)===str);
  const click=async n=>{assert.ok(n,'应存在按钮');assert.ok(!n.props.disabled);await n.props.onClick();await wait()};
  const open=()=>click(find('sim-plan-btn'));const card=i=>walk(find('sim-plan-body')).find(n=>n.props?.['data-plan-step']===i);
  const input=()=>render().functions.getInput();const set=v=>render().functions.setInput(v);
  return {c,e,s,calls,all,find,label,click,open,card,input,set,render};
}

test('20条规划均可手动追加，原有空白和换行逐字保留，追加不发送也不写两份档',async t=>{
  const {e,calls,all,find,label,click,open,card,input,set}=await rig(t);const snapshot=[...e.files];
  const prior='  先等一下🙂  \n我还有话说。  ';set(prior);await open();
  assert.equal(all('sim-plan-stage-tools').length,20);
  for(let i=0;i<20;i++)assert.ok(label('追加到输入框',card(i)));
  const append=label('追加到输入框',card(11));set(prior+'！');await click(append);
  assert.equal(input(),prior+'！\n节点12：路线说明12');assert.ok(!find('sim-plan-float'));assert.match(text(find('sim-plan-dock')),/12\/20/);
  await click(label('›'));assert.equal(input(),prior+'！\n节点12：路线说明12');assert.match(text(find('sim-plan-peek')),/路线说明13/);
  await click(label('追加'));assert.equal(input(),prior+'！\n节点12：路线说明12\n节点13：路线说明13');
  set('换行结尾\r\n');await click(label('追加'));assert.equal(input(),'换行结尾\r\n节点13：路线说明13');
  set('');await click(label('追加'));assert.equal(input(),'节点13：路线说明13');
  assert.equal(calls.filter(x=>x.name.endsWith('/planning-get')).length,1);assert.ok(!calls.some(x=>/generate-story|planning-evaluate/.test(x.name)));
  assert.equal(e.requests.length,2);assert.deepEqual([...e.files],snapshot);
});

test('浏览不改变评估；发送后保留原浏览步，下一条无需打开浮窗或额外请求',async t=>{
  const {e,find,click,label,open,card,input,set,render,calls}=await rig(t);set('购买车票');await open();
  await click(label('在正文旁看',card(0)));assert.ok(label('‹').props.disabled);assert.equal(input(),'购买车票');
  await click(label('›'));assert.match(text(find('sim-plan-peek')),/节点2 · 待推进/);
  await render().functions.sendTurn();await wait();assert.equal(input(),'');assert.equal(render().functions.getState().transcript.at(-1).body,'到了车站');
  assert.equal(calls.find(x=>x.name.endsWith('/generate-story')).args.input,'购买车票');assert.ok(!find('sim-plan-float'));
  const n=calls.length;await click(label('›'));assert.match(text(find('sim-plan-peek')),/路线说明3/);
  await click(find('sim-plan-jump'));assert.ok(!find('sim-plan-peek'));await click(find('sim-plan-jump'));assert.ok(find('sim-plan-peek'));
  await click(label('‹'));assert.match(text(find('sim-plan-peek')),/路线说明2/);assert.equal(n,calls.length);
  await click(label('✕',find('sim-plan-dock')));assert.ok(!find('sim-plan-dock'));await open();await click(label('在正文旁看',card(19)));
  assert.ok(label('›').props.disabled);assert.equal(input(),'');assert.equal(e.requests.length,2);
  assert.ok(!(await e.call('planningGet',{gameId:'test'})).arc.evaluation);
});

test('完整弧线和讨论独立记住阅读位置；重新打开按步骤加偏移定位，不受上方内容高度变化影响',async t=>{
  const {find,open,label,click,render}=await rig(t);await open();
  const el={dataset:{planStep:'12'},getBoundingClientRect:()=>({top:75,bottom:295})};
  const scroller={scrollTop:0,clientHeight:440,getBoundingClientRect:()=>({top:100}),querySelectorAll:()=>[el],querySelector:()=>null};
  const body=()=>find('sim-plan-body').props;body().ref(scroller);scroller.scrollTop=1680;await click(label('关闭'));
  assert.match(text(find('sim-plan-dock')),/13\/20/);await open();
  const restored={...scroller,scrollTop:0,querySelector:sel=>{assert.equal(sel,'[data-plan-step="12"]');return {getBoundingClientRect:()=>({top:1920,height:230})}}};
  body().ref(restored);assert.equal(restored.scrollTop,1845);const ref=body().ref;render().functions.setInput('正在修改');assert.equal(body().ref,ref);
  await click(label('讨论记录'));const discussion={...scroller,scrollTop:0};body().ref(discussion);discussion.scrollTop=374;
  await click(find('sim-modal-x',find('sim-plan-float')));await open();const again={...scroller,scrollTop:0};body().ref(again);assert.equal(again.scrollTop,374);
  await click(label('当前弧线'));const third={...restored,scrollTop:0};body().ref(third);assert.equal(third.scrollTop,1845);
});

test('手动评估、切局与删除清除过期的快捷入口，旧按钮不能跨局写入',async t=>{
  const {c,e,s,find,click,label,open,card,set,input}=await rig(t);set('保留');await open();
  await click(label('在正文旁看',card(13)));const stale=label('追加');assert.ok(!walk(c.render('other').tree).some(n=>n.props?.className==='sim-plan-dock'));
  stale.props.onClick();assert.equal(c.render('other').functions.getInput(),'');assert.equal(input(),'保留');
  s.transcript.push({role:'assistant',seq:1,body:'已上车'});e.seed('test',s);await open();await click(label('评估当前进度'));
  await click(label('关闭'));assert.match(text(find('sim-plan-dock')),/2\/20/);await open();await click(label('完成并删除'));await click(label('确认完成'));
  assert.ok(!find('sim-plan-dock'));assert.equal(input(),'保留');assert.equal(e.requests.length,3);await open();assert.ok(!find('sim-plan-stage-tools'));
});

test('从大窗直接行动会自动收起，视口同时容纳末几条时保留手选末步',async t=>{
  const {find,open,click,label,card,set,render}=await rig(t);set('只发送我写的这一句');await open();
  await click(label('在正文旁看',card(19)));await open();
  const items=[17,18,19].map((i,j)=>({dataset:{planStep:String(i)},getBoundingClientRect:()=>({top:10+100*j,bottom:106+100*j,height:96})}));
  const node={scrollTop:0,clientHeight:315,getBoundingClientRect:()=>({top:0}),querySelector:()=>items.at(-1),querySelectorAll:()=>items};
  find('sim-plan-body').props.ref(node);await render().functions.sendTurn();await wait();
  assert.ok(!find('sim-plan-float'));assert.ok(!find('sim-plan-peek'));assert.match(text(find('sim-plan-dock')),/20\/20/);assert.ok(label('›').props.disabled);
});
