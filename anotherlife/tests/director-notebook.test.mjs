import test from 'node:test';
import assert from 'node:assert/strict';
import {createHarness,planningStream,clone} from './harness.mjs';
import {loadClient} from './client-harness.mjs';

const walk=t=>Array.isArray(t)?t.flatMap(walk):t?.kids?[t,...walk(t.kids)]:[];
const text=t=>Array.isArray(t)?t.map(text).join(''):t?.kids?text(t.kids):String(t??'');
const tick=()=>new Promise(resolve=>setImmediate(resolve));
const key='anotherlife:director:v1:test';
const pack=(stories,id='pack')=>({id,name:'本机标题'+id,stories});
const story=(id,date,more={})=>({id,date,title:'标题-'+id,plot:'情节-'+id,sample:'范文-'+id,...more});
async function setup(t,arc=false) {
  const e=await createHarness({stream:planningStream,fetchImpl:async()=>{throw Error('offline')}});t.after(e.cleanup);
  const s=e.api.defaultState();s.gameId='test';s.phase='play';s.world.当前日期时间='2017年4月2日 星期日 16:35:00';
  s.transcript=[{role:'assistant',seq:0,body:'开场',diffs:[]}];e.seed('test',s);
  if(arc){await e.call('planningChat',{gameId:'test',text:'旧讨论'});await e.call('planningFinalize',{gameId:'test'});}
  await tick(); // 宿主加载时有一条异步启动日志，之后再截取完整文件快照。
  const data=new Map(),reads=[],calls=[];
  const storage={getItem(k){reads.push(k);return data.get(k)??null;},setItem(k,v){data.set(k,v);},removeItem(k){data.delete(k);}};
  const c=loadClient(async(name,args)=>{
    calls.push({name,args});
    if(name.endsWith('/generate-story'))return clone(s);
    return e.handles.get(name)(args);
  },{storage});
  let id='test';const render=()=>c.render(id);
  const load=(next='test',date=s.world.当前日期时间)=>{id=next;const f=render().functions;f.initLoaded({...s,gameId:id,world:{...s.world,当前日期时间:date}});f.openGenericTab('play');};load();
  const all=()=>walk(render().tree);
  const find=cls=>all().find(n=>n.props?.className?.split(' ').includes(cls));
  const label=title=>all().find(n=>n.props?.onClick&&text(n)===title);
  const click=async n=>{if(typeof n==='string')n=label(n);assert.ok(n);assert.ok(!n.props.disabled);await n.props.onClick();await tick();};
  const toggle=()=>click(find('sim-book-launch'));
  const file=async(value,extra={})=>{const input=all().find(n=>n.props?.type==='file'&&n.props?.['aria-label']==='导入故事包');assert.ok(input);await input.props.onChange({target:{files:[{text:async()=>typeof value==='string'?value:JSON.stringify(value),...extra}]}});await tick();};
  const boxes=()=>walk(find('sim-book-float')).filter(n=>n.props?.type==='checkbox');
  const card=()=>text(find('sim-book-float'));
  const input=()=>render().functions.getInput(),question=()=>find('sim-plan-prompt')?.props.value;
  return {e,c,render,data,storage,reads,calls,load,all,find,label,click,toggle,file,boxes,card,input,question,s};
}

test('关闭时不读包；只展开本期一条。快进、回退、同日和未知日期均不改进度',async t=>{
  const {e,reads,data,calls,toggle,file,card,click,load,find,render}=await setup(t);
  const files=[...e.files];assert.ok(!find('sim-book-float'));assert.ok(!reads.includes(key));await toggle();
  await file(pack([story('late','2017-04-02 17:15'),story('next','2017-05'),story('early','2016-04'),story('day','2017-04-02'),story('twin','2017-04-02')]));
  assert.match(card(),/正当时.*标题-day/);assert.doesNotMatch(card(),/标题-(late|next|early|twin)/);
  await click('下一条');assert.match(card(),/标题-twin/);await click('下一条');assert.match(card(),/今天稍后.*标题-late/);
  await click('回到最近');assert.match(card(),/标题-day/);await click('上一条');assert.match(card(),/已过 .*标题-early/);
  const before=data.get(key);await toggle();const count=()=>reads.filter(k=>k===key).length, n=count();load('test','2017-04-02 17:15:59');render();assert.equal(count(),n);
  await toggle();assert.match(card(),/标题-late/);await toggle();load('test','2017-04-03 11:00:00');await toggle();assert.match(card(),/28 天后.*标题-next/);
  await toggle();load('test','2019-01-10');await toggle();assert.match(card(),/已过 .*标题-next/);
  await toggle();load('test','未知');await toggle();assert.match(card(),/日期未设.*标题-early/);
  assert.equal(data.get(key),before);assert.deepEqual([...e.files],files);assert.equal(e.requests.length+calls.length,0);
});

test('跨包按日期合排，月份与区间可重叠，独立开关、跳过和完成只靠手动',async t=>{
  const {e,data,toggle,file,card,click,load,boxes,calls}=await setup(t);
  await toggle();await file({format:'anotherlife.director.v1',packs:[pack([story('a','2017-03',{until:'2017-05'}),story('b','2017-06')]),pack([story('a2','2017-04-02')],'2')]});
  assert.match(card(),/标题-a2/);await click('跳过此条');assert.match(card(),/标题-a/);await click('标为完成');assert.match(card(),/标题-b/);
  await click('管理');assert.deepEqual(boxes().map(n=>n.props.checked),[true,true,true,true,false]);
  await file(pack([story('a','2017-03',{until:'2017-04'}),story('b','2017-05'),story('c','2017-08')]));
  await click('确认更新');assert.match(card(),/标题-b/);assert.equal(JSON.parse(data.get(key)).packs[0].stories[0].done,true);
  await click('管理');boxes()[0].props.onChange({target:{checked:false}});await click('看最近');assert.match(card(),/没有待办/);
  await click('管理');boxes()[0].props.onChange({target:{checked:true}});await click('恢复待办');await click('看最近');assert.match(card(),/标题-a/);
  await toggle();load('test','2017-05-01');await toggle();assert.match(card(),/标题-b/);await click('管理');await click('移除');await click('确认移除');
  assert.equal(JSON.parse(data.get(key)).packs.length,1);assert.equal(e.requests.length+calls.length,0);
});

test('填入只追加范文，不改草稿空白、不发送、不带剧情和其他节点；编辑后行动只发最终文本',async t=>{
  const {e,render,data,click,toggle,file,input,find,calls}=await setup(t);const files=[...e.files];
  const sample='  只到这里。\n  第二行  ';const prior='  已写🙂  \r\n';render().functions.setInput('旧输入');
  await toggle();await file(pack([story('q','2017-04',{sample}),story('private','2018-04')]));const saved=data.get(key);
  render().functions.setInput(prior);await click('填入行动框');assert.equal(input(),prior+sample);assert.ok(!find('sim-book-float'));
  assert.ok(!JSON.stringify(render().functions.getState()).includes(sample));assert.equal(e.requests.length+calls.length,0);assert.deepEqual([...e.files],files);
  render().functions.setInput('只保留我自己的动作');await render().functions.sendTurn();await tick();
  assert.equal(calls.find(x=>x.name.endsWith('/generate-story')).args.input,'只保留我自己的动作');assert.doesNotMatch(JSON.stringify(calls),/只到这里|private|情节-q|本机标题/);
  assert.equal(data.get(key),saved);
});

for (const arc of [false,true]) test('复制到策划只填剧情，显式发送才有请求；保留讨论和行动草稿 · '+(arc?'已定稿':'讨论中'),async t=>{
  const {e,render,data,calls,toggle,file,click,find,input,question}=await setup(t,arc);
  const before=e.requests.length, files=[...e.files], old=await e.call('planningGet',{gameId:'test'});
  render().functions.setInput('行动草稿');await click(find('sim-plan-btn'));
  if(arc)await click('讨论记录');find('sim-plan-prompt').props.onChange({target:{value:'旧提问  '}});await click('关闭');
  await toggle();await file(pack([story('pick','2017-04'),story('hidden','2017-09')]));const saved=data.get(key);
  await click('复制到剧情策划');assert.ok(!find('sim-book-float'));assert.ok(find('sim-plan-float'));assert.equal(input(),'行动草稿');
  assert.equal(question(),'旧提问  \n情节-pick');assert.equal(e.requests.length,before);assert.deepEqual([...e.files],files);
  assert.doesNotMatch(JSON.stringify(calls),/pick|hidden|本机标题|范文|旧提问|行动草稿/);
  find('sim-plan-prompt').props.onChange({target:{value:'修改后的情节-pick'}});await click('发送讨论');
  assert.equal(e.requests.length,before+1);const request=JSON.stringify(e.requests.at(-1));assert.match(request,/修改后的情节-pick/);assert.doesNotMatch(request,/hidden|本机标题|范文|旧提问|行动草稿/);
  const result=await e.call('planningGet',{gameId:'test'});assert.deepEqual(result.arc,old.arc);assert.equal(result.discussion.length,old.discussion.length+2);
  assert.equal(result.lastEvaluatedTurn,old.lastEvaluatedTurn);assert.equal(input(),'行动草稿');assert.equal(question(),'');assert.equal(data.get(key),saved);
  if(arc){
    await assert.rejects(e.call('planningChat',{gameId:'test',text:'过时',discussionVersion:old.version}),/已变化/);
    await assert.rejects(e.call('planningChat',{gameId:'test',text:'缺少版本'}),/已有弧线/);
    await assert.rejects(e.call('planningFinalize',{gameId:'test',discussionVersion:result.version}),/已有弧线/);assert.equal(e.requests.length,before+1);
  }
});

test('切局后旧按钮和迟到文件不生效，不串行动草稿与策划草稿',async t=>{
  const {load,toggle,file,find,click,label,data,card,input,question,e}=await setup(t);
  await toggle();await file(pack([story('a','2017-04')]));await click('填入行动框');await toggle();await click('复制到剧情策划');
  assert.equal(question(),'情节-a');await click('关闭');await toggle();const old=label('填入行动框');await click('管理');
  let resolve;const delayed=file(null,{text:()=>new Promise(r=>{resolve=r})});load('second');assert.ok(!find('sim-book-float'));await toggle();await click(old);
  resolve(JSON.stringify(pack([story('x','2017-04')],'other')));await delayed;
  assert.doesNotMatch(card(),/标题-a|标题-x/);assert.equal(input(),'');assert.equal(JSON.parse(data.get(key)).packs.length,1);
  await file(pack([story('y','2017-04')]));await click('复制到剧情策划');assert.equal(question(),'情节-y');assert.equal(e.requests.length,0);
});

test('格式和容量错误不覆盖原数据；异窗版本冲突不重写；特殊字符不能生成 HTML',async t=>{
  const {storage,toggle,file,data,card,click,find,all,calls,e}=await setup(t);
  await toggle();await file('\uFEFF'+JSON.stringify(pack([story('__proto__','2016-02-29',{plot:'<img src="a">'})])));
  assert.equal(text(find('sim-book-plot')),'<img src="a">');assert.ok(!all().some(n=>n.type==='img' && n.props.src==='a'));
  await click('管理');const safe=data.get(key);
  for(const item of ['invalid',{},pack([story('bad','2017-02-29')]),pack([story('bad','2017-04-04 24:00')]),pack([story('bad','2017-04',{until:'2016-03'})]),pack([story('dup','2017-04'),story('dup','2018-02')]),pack([story('id','2017-04',{enabled:'false'})])]){
    await file(item);assert.ok(find('sim-book-error'));assert.equal(data.get(key),safe);
  }
  const put=storage.setItem;storage.setItem=()=>{throw Error('quota')};await file(pack([story('b','2017-04')],'test2'));assert.match(card(),/未保存/);assert.equal(data.get(key),safe);
  storage.setItem=put;data.set(key,'changed');await click('看最近');await click('标为完成');assert.match(card(),/另一窗口/);assert.equal(data.get(key),'changed');
  await toggle();await toggle();assert.match(card(),/无法读取/);assert.equal(calls.length+e.requests.length,0);
});

test('讨论草稿与完整手记在场时，实际宿主的检索、正文、结算、日志和存档均不带入标记',async t=>{
  const e=await createHarness({fetchImpl(){throw Error('offline')},stream:async function* (r){
    const body=String(r.system).includes('【创作立场】')?'路口的绿灯亮了。':String(r.system).includes('后台变量结算器')?'{"summary":"街口"}':'{"ids":[]}';
    yield {type:'text-delta',index:0,text:body};yield {type:'finish',reason:{kind:'stop'}};
  }});t.after(e.cleanup);
  const s=e.api.defaultState();Object.assign(s,{gameId:'test',phase:'play',simulation:{enabled:false}});
  s.protagonist.姓名='玩家';s.story.current_message_index=1;s.world.当前日期时间='2017年4月2日 08:30:00';
  Object.assign(s.config,{storyTools:false,toolMode:false,retrieve:{provider:'test',model:'r'},settle:{provider:'test',model:'s'}});
  s.transcript=[{role:'assistant',seq:0,body:'开场',diffs:[]}];e.seed('test',s);
  const raw=JSON.stringify(pack([story('private_917','2017-04'),story('next_634','2018-02'),story('off_833','2017-04',{enabled:false})]));
  const calls=[], c=loadClient(async(name,args)=>{calls.push({name,args});return e.handles.get(name)(args);},{storage:{getItem:k=>k===key?raw:null,setItem(){},removeItem(){}}});
  const f=c.render().functions;f.initLoaded(s);f.openGenericTab('play');
  const click=async label=>{const n=walk(c.render().tree).find(n=>n.props?.onClick && text(n)===label);assert.ok(n && !n.props.disabled);await n.props.onClick();await tick();};
  await click('手记');await click('复制到剧情策划');await click('关闭');await click('手记');await click('填入行动框');
  assert.equal(e.requests.length,0);assert.match(c.render().functions.getInput(),/private_917/);
  c.render().functions.setInput('我先过马路。');await c.render().functions.sendTurn();await tick();
  assert.ok(e.requests.some(r=>r.model==='r'));assert.ok(e.requests.some(r=>r.model==='s'));
  assert.ok(e.requests.some(r=>String(r.system).includes('【创作立场】')));assert.match(JSON.stringify(e.requests),/我先过马路/);
  assert.doesNotMatch(JSON.stringify([e.requests,calls,[...e.files],e.api.CONTEXT_BY_GAME.get('test')]),/private_917|next_634|off_833|本机标题/);
});

test('已评估后重写正文，再补充讨论保留弧线、评估和待重评标记，不自动评估',async t=>{
  const {e,s}=await setup(t,true);const call=(name,args={})=>e.call(name,{gameId:'test',...args});
  s.transcript.push({role:'assistant',seq:1,body:'已出发',diffs:[]});e.seed('test',s);
  const first=await call('planningEvaluate');assert.ok(first.arc.evaluation);
  s.transcript[1].body='决定明天出发';e.seed('test',s);
  const old=await call('planningGet');assert.equal(old.needsReview,true);const n=e.requests.length;
  const updated=await call('planningChat',{discussionVersion:old.version,text:'只讨论可能性'});
  assert.equal(e.requests.length,n+1);assert.equal(updated.needsReview,true);assert.deepEqual(updated.arc,first.arc);
  assert.equal(updated.lastEvaluatedTurn,first.lastEvaluatedTurn);assert.ok((await call('planningGet')).needsReview);
});

test('防剧透条目按需分别展开，翻页重置，未展开时仍可手动填入单一草稿',async t=>{
  const {toggle,file,all,card,click,input,calls,e}=await setup(t);
  await toggle();await file(pack([story('x','2017-04',{folded:true}),story('y','2017-05',{folded:true})]));
  assert.match(card(),/标题-x.*展开剧情.*展开示范文案/);assert.doesNotMatch(card(),/情节-|范文-/);
  const details=()=>all().filter(n=>n.type==='details'&&n.props?.onToggle);
  details()[0].props.onToggle({currentTarget:{open:true}});assert.match(card(),/情节-x/);assert.doesNotMatch(card(),/范文-/);
  details()[1].props.onToggle({currentTarget:{open:true}});assert.match(card(),/范文-x/);
  await click('下一条');assert.match(card(),/标题-y/);assert.doesNotMatch(card(),/情节-|范文-/);
  await click('填入行动框');assert.equal(input(),'范文-y');assert.equal(calls.length+e.requests.length,0);
});
