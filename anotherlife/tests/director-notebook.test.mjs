import test from 'node:test';
import assert from 'node:assert/strict';
import {createHarness,planningStream,clone} from './harness.mjs';
import {loadClient} from './client-harness.mjs';
import {createHash} from 'node:crypto';

const walk=t=>Array.isArray(t)?t.flatMap(walk):t?.kids?[t,...walk(t.kids)]:[];
const text=t=>Array.isArray(t)?t.map(text).join(''):t?.kids?text(t.kids):String(t??'');
const tick=()=>new Promise(resolve=>setImmediate(resolve));
const key='anotherlife:director:v1:test';
const bookKey=createHash('sha256').update(JSON.stringify('test')).digest('hex');
const bookFile='memory/anotherlife-director-'+bookKey+'.json';
// 只豁免本局精确路径，其他所有文件（含日志、主档和策划）仍须逐个核对。
const unrelated=e=>[...e.files].filter(([file])=>file!==bookFile);
const pack=(stories,id='pack')=>({id,name:'本机标题'+id,stories});
const story=(id,date,more={})=>({id,date,title:'标题-'+id,plot:'情节-'+id,sample:'范文-'+id,...more});
const apiCall = name => !/\/(?:ping|director-get|director-put|director-patch)$/.test(name);
const memoryStore = () => {
  const storage={data:null,async readPluginData(){return clone(storage.data);},async updatePluginData(fn){storage.data=clone(fn(clone(storage.data)));}};
  return storage;
};
async function setup(t,arc=false,remote=memoryStore(),writeFailure) {
  const e=await createHarness({tavern:remote,stream:planningStream,writeFailure,fetchImpl:async()=>{throw Error('offline')}});t.after(e.cleanup);
  const s=e.api.defaultState();s.gameId='test';s.phase='play';s.world.当前日期时间='2017年4月2日 星期日 16:35:00';
  s.transcript=[{role:'assistant',seq:0,body:'开场',diffs:[]}];e.seed('test',s);
  if(arc){await e.call('planningChat',{gameId:'test',text:'旧讨论'});await e.call('planningFinalize',{gameId:'test'});}
  await tick(); // 宿主加载时有一条异步启动日志，之后再截取完整文件快照。
  return device(e,s,remote);
}
function device(e,s,remote,intercept,timers) {
  const data=new Map(),reads=[],calls=[],sync=[];
  const savedBook=()=>e.files.get(bookFile)??JSON.stringify(remote.data?.directorNotebooksV1?.[bookKey]);
  const storage={getItem(k){reads.push(k);return data.get(k)??null;},setItem(k,v){data.set(k,v);},removeItem(k){data.delete(k);}};
  const c=loadClient(async(name,args)=>{
    (apiCall(name)?calls:sync).push({name,args});
    if(name.endsWith('/generate-story'))return clone(s);
    const handler=()=>e.handles.get(name)(args);
    return intercept ? intercept(name,args,handler) : handler();
  },{storage,timers});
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
  return {e,c,render,data,storage,remote,savedBook,reads,calls,sync,load,all,find,label,click,toggle,file,boxes,card,input,question,s};
}

test('关闭时不读包；只展开本期一条。快进、回退、同日和未知日期均不改进度',async t=>{
  const {e,reads,data,sync,savedBook,calls,toggle,file,card,click,load,find,render}=await setup(t);
  const files=[...e.files];assert.ok(!find('sim-book-float'));assert.ok(!reads.includes(key));assert.equal(sync.length,0);await toggle();
  await file(pack([story('late','2017-04-02 17:15'),story('next','2017-05'),story('early','2016-04'),story('day','2017-04-02'),story('twin','2017-04-02')]));
  assert.match(card(),/正当时.*标题-day/);assert.doesNotMatch(card(),/标题-(late|next|early|twin)/);
  await click('下一条');assert.match(card(),/标题-twin/);await click('下一条');assert.match(card(),/今天稍后.*标题-late/);
  await click('下一条');assert.match(card(),/标题-day/);await click('上一条');assert.match(card(),/标题-late/);
  await click('全部时间线');assert.match(card(),/标题-day/);await click('下一条');await click('回到最近');
  assert.match(card(),/标题-day/);await click('上一条');assert.match(card(),/已过 .*标题-early/);
  assert.ok(!data.has(key));const before=savedBook(),sent=sync.length;await toggle();const count=()=>reads.filter(k=>k===key).length, n=count();load('test','2017-04-02 17:15:59');render();assert.equal(count(),n);assert.equal(sync.length,sent);
  await toggle();assert.match(card(),/标题-late/);await toggle();load('test','2017-04-03 11:00:00');await toggle();assert.match(card(),/已过 1 天.*标题-day/);await click('全部时间线');assert.match(card(),/28 天后.*标题-next/);
  await toggle();load('test','2019-01-10');await toggle();assert.match(card(),/本月暂无剧情/);await click('全部时间线');assert.match(card(),/已过 .*标题-next/);
  await toggle();load('test','未知');await toggle();assert.match(card(),/日期未设.*标题-early/);
  assert.equal(savedBook(),before);assert.deepEqual(unrelated(e),files);assert.equal(e.requests.length+calls.length,0);
});

test('跨包按日期合排，月份与区间可重叠，独立开关、跳过和完成只靠手动',async t=>{
  const {e,savedBook,toggle,file,card,click,load,boxes,calls}=await setup(t);
  await toggle();await file({format:'anotherlife.director.v1',packs:[pack([story('a','2017-03',{until:'2017-05'}),story('b','2017-06')]),pack([story('a2','2017-04-02')],'2')]});
  assert.match(card(),/标题-a2/);await click('跳过此条');assert.match(card(),/标题-a/);await click('标为完成');assert.match(card(),/本月剧情已全部处理/);assert.doesNotMatch(card(),/标题-b/);
  await click('全部时间线');assert.match(card(),/标题-b/);
  await click('管理');assert.deepEqual(boxes().map(n=>n.props.checked),[true,true,true,true,false]);
  await file(pack([story('a','2017-03',{until:'2017-04'}),story('b','2017-05'),story('c','2017-08')]));
  await click('确认更新');assert.match(card(),/标题-b/);assert.equal(JSON.parse(savedBook()).packs[0].stories[0].done,true);
  await click('管理');await boxes()[0].props.onChange({target:{checked:false}});await click('返回手记');assert.match(card(),/没有待办/);
  await click('管理');await boxes()[0].props.onChange({target:{checked:true}});await click('恢复待办');await click('返回手记');assert.match(card(),/标题-a/);
  await toggle();load('test','2017-05-01');await toggle();assert.match(card(),/标题-b/);await click('管理');await click('移除');await click('确认移除');
  assert.equal(JSON.parse(savedBook()).packs.length,1);assert.equal(e.requests.length+calls.length,0);
});

test('填入只追加范文，不改草稿空白、不发送、不带剧情和其他节点；编辑后行动只发最终文本',async t=>{
  const {e,render,savedBook,click,toggle,file,input,find,calls}=await setup(t);const files=[...e.files];
  const sample='  只到这里。\n  第二行  ';const prior='  已写🙂  \r\n';render().functions.setInput('旧输入');
  await toggle();await file(pack([story('q','2017-04',{sample}),story('private','2018-04')]));const saved=savedBook();
  render().functions.setInput(prior);await click('填入行动框');assert.equal(input(),prior+sample);assert.ok(!find('sim-book-float'));
  assert.ok(!JSON.stringify(render().functions.getState()).includes(sample));assert.equal(e.requests.length+calls.length,0);assert.deepEqual(unrelated(e),files);
  render().functions.setInput('只保留我自己的动作');await render().functions.sendTurn();await tick();
  assert.equal(calls.find(x=>x.name.endsWith('/generate-story')).args.input,'只保留我自己的动作');assert.doesNotMatch(JSON.stringify(calls),/只到这里|private|情节-q|本机标题/);
  assert.equal(savedBook(),saved);
});

for (const arc of [false,true]) test('复制到策划只填剧情，显式发送才有请求；保留讨论和行动草稿 · '+(arc?'已定稿':'讨论中'),async t=>{
  const {e,render,savedBook,calls,toggle,file,click,find,input,question}=await setup(t,arc);
  const before=e.requests.length, files=[...e.files], old=await e.call('planningGet',{gameId:'test'});
  render().functions.setInput('行动草稿');await click(find('sim-plan-btn'));
  if(arc)await click('讨论记录');find('sim-plan-prompt').props.onChange({target:{value:'旧提问  '}});await click('关闭');
  await toggle();await file(pack([story('pick','2017-04'),story('hidden','2017-09')]));const saved=savedBook();
  await click('复制到剧情策划');assert.ok(!find('sim-book-float'));assert.ok(find('sim-plan-float'));assert.equal(input(),'行动草稿');
  assert.equal(question(),'旧提问  \n情节-pick');assert.equal(e.requests.length,before);assert.deepEqual(unrelated(e),files);
  assert.doesNotMatch(JSON.stringify(calls),/pick|hidden|本机标题|范文|旧提问|行动草稿/);
  find('sim-plan-prompt').props.onChange({target:{value:'修改后的情节-pick'}});await click('发送讨论');
  assert.equal(e.requests.length,before+1);const request=JSON.stringify(e.requests.at(-1));assert.match(request,/修改后的情节-pick/);assert.doesNotMatch(request,/hidden|本机标题|范文|旧提问|行动草稿/);
  const result=await e.call('planningGet',{gameId:'test'});assert.deepEqual(result.arc,old.arc);assert.equal(result.discussion.length,old.discussion.length+2);
  assert.equal(result.lastEvaluatedTurn,old.lastEvaluatedTurn);assert.equal(input(),'行动草稿');assert.equal(question(),'');assert.equal(savedBook(),saved);
  if(arc){
    await assert.rejects(e.call('planningChat',{gameId:'test',text:'过时',discussionVersion:old.version}),/已变化/);
    await assert.rejects(e.call('planningChat',{gameId:'test',text:'缺少版本'}),/已有弧线/);
    await assert.rejects(e.call('planningFinalize',{gameId:'test',discussionVersion:result.version}),/已有弧线/);assert.equal(e.requests.length,before+1);
  }
});

test('切局后旧按钮和迟到文件不生效，不串行动草稿与策划草稿',async t=>{
  const {load,toggle,file,find,click,label,savedBook,card,input,question,e}=await setup(t);
  await toggle();await file(pack([story('a','2017-04')]));await click('填入行动框');await toggle();await click('复制到剧情策划');
  assert.equal(question(),'情节-a');await click('关闭');await toggle();const old=label('填入行动框');await click('管理');
  let resolve;const delayed=file(null,{text:()=>new Promise(r=>{resolve=r})});load('second');assert.ok(!find('sim-book-float'));await toggle();await click(old);
  resolve(JSON.stringify(pack([story('x','2017-04')],'other')));await delayed;
  assert.doesNotMatch(card(),/标题-a|标题-x/);assert.equal(input(),'');assert.equal(JSON.parse(savedBook()).packs.length,1);
  await file(pack([story('y','2017-04')]));await click('复制到剧情策划');assert.equal(question(),'情节-y');assert.equal(e.requests.length,0);
});

test('格式错误不覆盖原数据；异窗版本冲突不重写；特殊字符不能生成 HTML',async t=>{
  const {toggle,file,savedBook,card,click,find,all,calls,e}=await setup(t);
  await toggle();await file('\uFEFF'+JSON.stringify(pack([story('__proto__','2016-02-29',{plot:'<img src="a">'})])));
  assert.match(card(),/本月暂无剧情/);await click('全部时间线');
  assert.equal(text(find('sim-book-plot')),'<img src="a">');assert.ok(!all().some(n=>n.type==='img' && n.props.src==='a'));
  await click('管理');const safe=savedBook();
  for(const item of ['invalid',{},pack([story('bad','2017-02-29')]),pack([story('bad','2017-04-04 24:00')]),pack([story('bad','2017-04',{until:'2016-03'})]),pack([story('dup','2017-04'),story('dup','2018-02')]),pack([story('id','2017-04',{enabled:'false'})])]){
    await file(item);assert.ok(find('sim-book-error'));assert.equal(savedBook(),safe);
  }
  // 模拟另一登录端在本设备保存前抢先修改。
  const book=JSON.parse(savedBook());book.version='newer';e.files.set(bookFile,JSON.stringify(book));
  await click('返回手记');await click('标为完成');assert.match(card(),/另一设备/);assert.equal(JSON.parse(savedBook()).version,'newer');
  await click('刷新');await click('管理');book.packs=null;e.files.set(bookFile,JSON.stringify(book));
  await toggle();await toggle();assert.match(card(),/无法读取/);assert.equal(calls.length+e.requests.length,0);
});

test('讨论草稿与完整手记在场时，实际宿主的检索、正文、结算、日志和存档均不带入标记',async t=>{
  const remote=memoryStore();
  const e=await createHarness({tavern:remote,fetchImpl(){throw Error('offline')},stream:async function* (r){
    const body=String(r.system).includes('【创作立场】')?'路口的绿灯亮了。':String(r.system).includes('后台变量结算器')?'{"summary":"街口"}':'{"ids":[]}';
    yield {type:'text-delta',index:0,text:body};yield {type:'finish',reason:{kind:'stop'}};
  }});t.after(e.cleanup);
  const s=e.api.defaultState();Object.assign(s,{gameId:'test',phase:'play',simulation:{enabled:false}});
  s.protagonist.姓名='玩家';s.story.current_message_index=1;s.world.当前日期时间='2017年4月2日 08:30:00';
  Object.assign(s.config,{storyTools:false,toolMode:false,retrieve:{provider:'test',model:'r'},settle:{provider:'test',model:'s'}});
  s.transcript=[{role:'assistant',seq:0,body:'开场',diffs:[]}];e.seed('test',s);
  const raw=JSON.stringify(pack([story('private_917','2017-04'),story('next_634','2018-02'),story('off_833','2017-04',{enabled:false})]));
  const calls=[], c=loadClient(async(name,args)=>{if(!name.endsWith('/director-put'))calls.push({name,args});return e.handles.get(name)(args);});
  const f=c.render().functions;f.initLoaded(s);f.openGenericTab('play');
  const click=async label=>{const n=walk(c.render().tree).find(n=>n.props?.onClick && text(n)===label);assert.ok(n && !n.props.disabled);await n.props.onClick();await tick();};
  await click('📓');assert.equal(remote.data,null);assert.ok(!e.files.has(bookFile));
  const input=walk(c.render().tree).find(n=>n.props?.type==='file' && n.props?.['aria-label']==='导入故事包');
  await input.props.onChange({target:{files:[{text:async()=>raw}]}});await tick();assert.match(e.files.get(bookFile),/private_917/);assert.equal(remote.data,null);
  await click('复制到剧情策划');await click('关闭');await click('📓');await click('填入行动框');
  assert.equal(e.requests.length,0);assert.match(c.render().functions.getInput(),/private_917/);
  c.render().functions.setInput('我先过马路。');await c.render().functions.sendTurn();await tick();
  assert.ok(e.requests.some(r=>r.model==='r'));assert.ok(e.requests.some(r=>r.model==='s'));
  assert.ok(e.requests.some(r=>String(r.system).includes('【创作立场】')));assert.match(JSON.stringify(e.requests),/我先过马路/);
  const exported=await e.call('exportSession',{gameId:'test'});
  assert.doesNotMatch(JSON.stringify([e.requests,calls,exported,unrelated(e),remote.data,e.api.CONTEXT_BY_GAME.get('test')]),/private_917|next_634|off_833|本机标题/);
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
  await click('全部时间线');assert.doesNotMatch(card(),/情节-|范文-/);
  await click('下一条');assert.match(card(),/标题-y/);assert.doesNotMatch(card(),/情节-|范文-/);
  await click('填入行动框');assert.equal(input(),'范文-y');assert.equal(calls.length+e.requests.length,0);
});

test('独立浏览器只在打开或刷新时读取同一远端本局，电脑导入、手机跳过，过时操作不覆盖',async t=>{
  const pc=await setup(t),{e,s,remote}=pc,phone=device(e,s,remote);
  assert.equal(text(pc.find('sim-book-launch')),'📓');assert.equal(pc.find('sim-book-launch').props.title,'导演手记');
  const icons=walk(pc.find('sim-input')).filter(n=>['sim-opts-btn','sim-plan-btn','sim-book-launch'].includes(n.props?.className));
  assert.deepEqual(icons.map(text),['🎯','🧭','📓']);assert.doesNotMatch(text(pc.find('sim-find')),/📓/);
  assert.equal(remote.data,null);await pc.toggle();await pc.file(pack([story('one','2017-04'),story('two','2017-04')]));
  assert.equal(phone.sync.length,0);await phone.toggle();assert.match(phone.card(),/标题-one/);
  await phone.click('跳过此条');assert.match(phone.card(),/标题-two/);
  assert.doesNotMatch(JSON.stringify(phone.sync),/范文|情节/);
  const after=phone.savedBook();await pc.click('标为完成');assert.match(pc.card(),/另一设备/);assert.equal(pc.savedBook(),after);
  await pc.click('刷新');assert.match(pc.card(),/标题-two/);await pc.click('标为完成');
  await phone.toggle();await phone.toggle();assert.match(phone.card(),/没有待办/);
  await phone.click('管理');await phone.click('恢复待办');await phone.boxes()[0].props.onChange({target:{checked:false}});
  await pc.click('刷新');assert.match(pc.card(),/没有待办/);await pc.click('管理');assert.deepEqual(pc.boxes().map(n=>n.props.checked),[false,false,true]);
  await pc.click('移除');await pc.click('确认移除');await phone.click('刷新');assert.equal(phone.boxes().length,0);
  assert.equal(pc.data.has(key)||phone.data.has(key),false);assert.equal(e.requests.length,0);
});

test('旧浏览器数据不读不改，不显示临时入口；只同步主动选择的文件，删除后不回灌',async t=>{
  const pc=await setup(t),{e,s,remote}=pc,phone=device(e,s,remote);
  const raw=JSON.stringify({format:'anotherlife.director.v1',packs:[pack([story('local_only','2017-04',{done:true})])]});
  pc.data.set(key,raw);await pc.toggle();assert.equal(remote.data,null);assert.ok(pc.find('sim-book-import'));
  assert.doesNotMatch(pc.card(),/迁移|本机旧版|旧包|local_only/);assert.ok(!pc.reads.includes(key));
  await pc.file(pack([story('first','2017-04',{done:true}),story('second','2017-05')]));
  assert.match(pc.card(),/本月剧情已全部处理/);await pc.click('全部时间线');assert.match(pc.card(),/标题-second/);assert.doesNotMatch(JSON.stringify([pc.sync,remote.data,pc.savedBook()]),/local_only/);
  await pc.click('管理');assert.ok(pc.label('导出备份'));assert.doesNotMatch(pc.card(),/迁移|本机旧版|旧包/);
  await phone.toggle();assert.match(phone.card(),/本月剧情已全部处理/);await phone.click('全部时间线');assert.match(phone.card(),/标题-second/);await phone.click('管理');await phone.click('移除');await phone.click('确认移除');
  await pc.click('刷新');await pc.toggle();await pc.toggle();assert.equal(pc.boxes().length,0);assert.ok(pc.find('sim-book-import'));
  assert.equal(JSON.parse(pc.savedBook()).packs.length,0);assert.ok(!pc.reads.includes(key));assert.equal(pc.data.get(key),raw);
  assert.equal(pc.sync.filter(x=>x.name.endsWith('/director-put')).length,1);assert.equal(e.requests.length,0);
});

test('配额或回执异常保留备份；旧宿主不提供本机回退或导入',async t=>{
  const remote=memoryStore();let quota=false;const save=remote.updatePluginData;
  remote.updatePluginData=fn=>{if(quota)throw Error('private_quota');return save(fn)};
  remote.data={directorNotebooksV1:{[bookKey]:{version:'old',packs:[pack([story('one','2017-04')])]}}};
  const pc=await setup(t,false,remote),{e,s}=pc;
  await pc.toggle();const before=pc.savedBook();quota=true;
  await pc.click('标为完成');assert.match(pc.card(),/保存未确认/);assert.doesNotMatch(pc.card(),/private_quota/);assert.equal(pc.savedBook(),before);assert.ok(pc.label('导出备份'));
  quota=false;let lost=true;
  const phone=device(e,s,remote,async(name,args,run)=>{const r=await run();if(name.endsWith('/director-patch') && lost){lost=false;throw Error('offline')};return r;});
  await phone.toggle();await phone.click('标为完成');assert.match(phone.card(),/已核对/);assert.match(phone.card(),/没有待办/);
  assert.equal(phone.sync.filter(x=>x.name.endsWith('/director-get')).length,2);
  assert.equal(phone.sync.filter(x=>x.name.endsWith('/director-patch')).length,1);
  const old=device(e,s,remote,async(name,args,run)=>name.endsWith('/ping')?{...await run(),directorFiles:undefined}:run());old.data.set(key,JSON.stringify(pack([story('local_only','2017-04')])));
  await old.toggle();assert.match(old.card(),/重启服务端/);assert.doesNotMatch(old.card(),/迁移|本机旧版|local_only/);assert.ok(!old.reads.includes(key));assert.ok(!old.find('sim-book-import'));assert.equal(old.sync.length,1);
});

test('关闭或切局后的迟到远端回包不串局；同局重开会等待已发出的保存完成',async t=>{
  const pc=await setup(t),{e,s,remote}=pc;await pc.toggle();await pc.file(pack([story('test-only','2017-04')]));
  let unlock;const hold=new Promise(r=>{unlock=r});
  const phone=device(e,s,remote,async(name,args,run)=>{if(name.endsWith('/director-get')&&args.gameId==='test')await hold;return run()});
  const loading=phone.toggle();await tick();phone.load('other');await phone.toggle();unlock();await loading;assert.doesNotMatch(phone.card(),/test-only/);
  let release;const pause=new Promise(r=>{release=r});const tablet=device(e,s,remote,async(name,args,run)=>{if(name.endsWith('/director-patch'))await pause;return run()});
  await tablet.toggle();const saving=tablet.click('标为完成');await tick();await tablet.toggle();const reopening=tablet.toggle();await tick();assert.match(tablet.card(),/正在读取/);
  release();await Promise.all([saving,reopening]);assert.match(tablet.card(),/没有待办/);assert.ok(!tablet.label('填入行动框'));
});

test('大包上传每片小于 256 KiB；压缩多片回读，标记只发 ID，不重传场景',async t=>{
  const pc=await setup(t),{e,s,remote}=pc,phone=device(e,s,remote);
  const storyText='🚲'.repeat(4200)+'测'.repeat(24500)+'\\"'.repeat(2500);
  const many=Array.from({length:26},(_,i)=>story('s'+i,'2017-04',{plot:storyText,sample:'示例'+i+storyText,folded:true}));
  await pc.toggle();await pc.file(pack(many));assert.match(pc.card(),/标题-s0/);
  const chunks=pc.sync.filter(x=>x.name.endsWith('/director-put'));
  assert.ok(chunks.length>20);assert.ok(chunks.every(x=>Buffer.byteLength(JSON.stringify(x.args))<256*1024));
  await phone.toggle();assert.ok(phone.calls.some(x=>x.name.endsWith('/reply-chunk')));assert.ok(phone.calls.some(x=>x.name.endsWith('/release-reply')));
  assert.doesNotMatch(phone.card(),/示例/);await phone.click('标为完成');assert.match(phone.card(),/标题-s1/);
  await phone.click('填入行动框');assert.equal(phone.input(),many[1].sample);
  assert.ok(phone.sync.every(x=>JSON.stringify(x.args).length<512));assert.equal(e.requests.length,0);
});

test('约 800 KiB 中文手记经小帧 JSON 通道导入、异端无压缩回读和整包开关，不漏字也不发送未定义字段',async t=>{
  const remote=memoryStore();let blocked=0;
  // 模拟 3.5 空库、旧写入服务完全拒绝及带宽限制。
  delete remote.updatePluginData;
  remote.savePluginData=async()=>{blocked++;throw Error('private_payload')};
  const {e,s}=await setup(t,false,remote),sizes=[];
  const frame=async (name,args)=>{
    const wire=JSON.stringify({name,args});sizes.push(Buffer.byteLength(wire));
    if(Object.values(args).includes(undefined)||sizes.at(-1)>=65536)throw Error('bad frame');
    const reply=await e.handles.get(name)({...JSON.parse(wire).args,replyEncoding:'json'});
    sizes.push(Buffer.byteLength(JSON.stringify({result:reply})));if(sizes.at(-1)>=65536)throw Error('oversize');
    return clone(reply);
  };
  const pc=device(e,s,remote,frame),phone=device(e,s,remote,frame);
  const rows=Array.from({length:225},(_,i)=>story('s'+i,'2017-04',{sample:'测'.repeat(1100)+'🚲\\"'+i}));
  await pc.toggle();await pc.file(pack(rows));assert.match(pc.card(),/标题-s0/);assert.equal(e.writes.filter(p=>p===bookFile).length,1);
  await phone.toggle();assert.match(phone.card(),/标题-s0/);await phone.click('管理');assert.equal(phone.boxes().length,226);
  await phone.boxes()[0].props.onChange({target:{checked:false}});assert.equal(e.writes.filter(p=>p===bookFile).length,2);assert.equal(blocked,0);
  await pc.click('刷新');assert.match(pc.card(),/没有待办/);assert.ok(Math.max(...sizes)<65536);
  assert.deepEqual(JSON.parse(pc.savedBook()).packs[0].stories.map(x=>x.sample),rows.map(x=>x.sample));assert.equal(e.requests.length,0);
});

test('中途断开不能到达提交，不假称回执丢失，不重传，也不锁死首次导入',async t=>{
  const {e,s,remote}=await setup(t);let puts=0;
  const app=device(e,s,remote,async(name,args,run)=>{if(name.endsWith('/director-put')&&++puts===2)throw Error('private_payload');return run()});
  await app.toggle();await app.file(pack(Array.from({length:6},(_,i)=>story('k'+i,'2017-04',{plot:'字'.repeat(32000)}))));
  assert.match(app.card(),/第 2.*未提交/);assert.doesNotMatch(app.card(),/private_payload|保存未确认/);assert.equal(puts,2);
  assert.equal(remote.data,null);assert.ok(!e.files.has(bookFile));assert.ok(app.find('sim-book-import'));await app.click('刷新');assert.equal(puts,2);
  assert.match(app.card(),/本局暂无故事包/);
});

test('末片写入后回执丢失或无版本，只核对一次实际内容；不同结果不误报成功',async t=>{
  for(const mode of ['missing','empty','changed']){
    const {e,s,remote}=await setup(t);
    const app=device(e,s,remote,async(name,args,run)=>{
      const r=await run();if(!name.endsWith('/director-put')||!r.version)return r;
      if(mode==='changed'){const book=JSON.parse(app.savedBook());book.packs[0].stories[0].sample='另一台设备更改';e.files.set(bookFile,JSON.stringify(book))}
      if(mode==='empty')return {ok:true};throw Error('private_payload');
    });
    await app.toggle();await app.file(pack([story('a','2017-04')]));
    assert.equal(app.sync.filter(x=>x.name.endsWith('/director-put')).length,1);
    assert.equal(app.sync.filter(x=>x.name.endsWith('/director-get')).length,2);
    if(mode==='changed'){assert.match(app.card(),/不一致/);assert.doesNotMatch(app.card(),/已核对/);assert.match(app.savedBook(),/另一台设备更改/)}
    else {assert.match(app.card(),/已核对/);assert.match(app.card(),/标题-a/)}
    assert.doesNotMatch(app.card(),/private_payload/);
  }
});

test('回执和核对均无响应有时限，允许刷新；核对失败仍只可备份旧版，迟到结果不改当前页',async t=>{
  const {e,s,remote}=await setup(t);const timers=new Map(),pending=[];let block=false;
  const app=device(e,s,remote,async(name,args,run)=>{
    const r=await run();if(block)return new Promise(resolve=>pending.push(()=>resolve(r)));return r;
  },{setTimeout(fn,ms){timers.set(fn,ms);return fn},clearTimeout(fn){timers.delete(fn)}});
  await app.toggle();await app.file(pack([story('last','2017-04')]));block=true;
  const save=app.click('标为完成');await tick();
  for(let i=0;i<2;i++){assert.equal(timers.size,1);assert.equal(pending.length,i+1);[...timers.keys()][0]();await tick()}
  await save;assert.equal(timers.size,0);assert.match(app.card(),/超时/);assert.ok(app.label('导出备份'));assert.ok(!app.find('sim-book-import'));
  block=false;await app.click('刷新');assert.match(app.card(),/没有待办/);await app.click('管理');
  for(const finish of pending.reverse())finish();await tick();assert.ok(app.label('恢复待办'));assert.equal(app.sync.filter(x=>x.name.endsWith('/director-patch')).length,1);
});

test('初次连接迟迟没有响应时能按刷新重连，不让旧握手发出迟到的手记请求',async t=>{
  const {e,s,remote}=await setup(t);const timers=new Map();let resume,first=true;
  const app=device(e,s,remote,async(name,args,run)=>{
    if(first&&name.endsWith('/ping')){first=false;await new Promise(r=>{resume=r})}return run();
  },{setTimeout(fn,ms){timers.set(fn,ms);return fn},clearTimeout(fn){timers.delete(fn)}});
  const launch=app.toggle();await tick();assert.equal(timers.size,1);[...timers.keys()][0]();await launch;
  assert.match(app.card(),/读取超时/);assert.ok(!app.find('sim-book-import'));
  await app.click('刷新');assert.ok(app.find('sim-book-import'));resume();await tick();
  assert.equal(app.sync.filter(x=>x.name.endsWith('/director-get')).length,1);assert.equal(timers.size,0);
});

test('独立文件拒写时只核对一次，刷新确认空局才允许手动重选，不自动重发或改写插件数据',async t=>{
  let blocked=true,attempts=0;
  const app=await setup(t,false,memoryStore(),name=>{
    if(name!==bookFile)return;
    attempts++;if(blocked)return Error('private_file_error');
  });
  const input=pack([story('a','2017-04')]);
  await app.toggle();await app.file(input);
  assert.match(app.card(),/服务器写入手记文件出错.*空手记/);assert.doesNotMatch(app.card(),/private_file_error/);
  assert.equal(app.sync.filter(x=>x.name.endsWith('/director-get')).length,2);
  assert.equal(app.sync.filter(x=>x.name.endsWith('/director-put')).length,1);
  assert.ok(!app.find('sim-book-import'));assert.equal(app.savedBook(),undefined);
  blocked=false;await app.click('刷新');assert.equal(attempts,1);assert.match(app.card(),/本局暂无故事包/);
  assert.ok(app.find('sim-book-import'));await app.file(input);assert.equal(attempts,2);
  await app.click('刷新');assert.match(app.card(),/标题-a/);assert.equal(attempts,2);assert.equal(app.remote.data,null);
});

const arrow=(app,name)=>app.all().find(n=>n.type==='button'&&n.props['aria-label']===name);

test('当月优先此刻、当天、限时、整月、过期、未来；全部时间线只按日期，翻阅不提交',async t=>{
  const app=await setup(t),{toggle,file,find,click,card,sync,calls,e,savedBook}=app;
  await toggle();await file({format:'anotherlife.director.v1',packs:[
    pack([story('a','2017-04'),story('b','2017-04'),story('yesterday','2017-04-01'),
      story('later','2017-04-02 16:36'),story('today','2017-04-02'),story('earlier','2017-04-02 16:34'),
      story('span','2017-03-25',{until:'2017-04-10'}),story('now','2017-04-02 16:35'),
      story('gone','2017-03-31 23:59'),story('next','2017-05-01'),story('last','2017-04-30 23:59')],'甲'),
    pack([story('a','2017-04'),story('disabled','2017-04',{enabled:false}),story('done','2017-04',{done:true})],'乙'),
    {...pack([story('never','2017-04')],'丙'),enabled:false}]});
  const before=savedBook(),n=sync.length;
  assert.match(card(),/本月待办 10 条 · 2 个故事包/);
  for(const [id,src] of [['now'],['today'],['span'],['a'],['b'],['a','乙'],['yesterday'],['earlier'],['later'],['last']]){
    assert.equal(text(find('sim-book-scroll').kids.find(n=>n?.type==='strong')),'标题-'+id);
    assert.equal(text(find('sim-book-source')),'本机标题'+(src||'甲'));
    if(id==='earlier')assert.match(card(),/今天已过/);
    if(id==='last')assert.match(card(),/28 天后/);
    await click('下一条');
  }
  assert.match(card(),/标题-now.*1 \/ 10/);await click('上一条');assert.match(card(),/标题-last.*10 \/ 10/);
  await click('全部时间线');assert.match(card(),/标题-now/);await click('下一条');assert.match(card(),/标题-later/);
  await click('回到最近');await click('当月待办');assert.match(card(),/标题-now/);
  assert.equal(savedBook(),before);assert.equal(sync.length,n);assert.equal(calls.length+e.requests.length,0);
});

test('不同包同 ID 定位正确：中间跳过顺移、末条完成回首、清空不越月，可分别恢复',async t=>{
  const app=await setup(t),{toggle,file,savedBook,card,click,boxes,label,find}=app;
  await toggle();await file({format:'anotherlife.director.v1',packs:[
    pack([story('one','2017-04'),story('same','2017-04')],'甲'),
    pack([story('same','2017-04'),story('last','2017-04'),story('future','2017-05')],'乙')]});
  await click('下一条');await click('下一条');assert.equal(text(find('sim-book-source')),'本机标题乙');
  await click('跳过此条');assert.match(card(),/标题-last.*3 \/ 3/);
  const [a,b]=JSON.parse(savedBook()).packs;assert.equal(a.stories[1].enabled,true);assert.equal(b.stories[0].enabled,false);assert.equal(b.stories[0].done,false);
  await click('标为完成');assert.match(card(),/标题-one.*1 \/ 2/);
  await click('标为完成');assert.match(card(),/标题-same/);assert.ok(label('上一条').props.disabled&&label('下一条').props.disabled);
  await click('标为完成');assert.match(card(),/本月待办 0 条.*本月剧情已全部处理/);assert.doesNotMatch(card(),/future/);assert.ok(!label('填入行动框'));
  await click('管理');await boxes()[4].props.onChange({target:{checked:true}});await click('恢复待办');await click('返回手记');
  assert.match(card(),/本月待办 2 条 · 2 个故事包.*标题-one/);
  await click('下一条');assert.match(card(),/本机标题乙.*标题-same/);
});

test('跨年、闰月和区间末分钟：可看相邻空月、刷新、回本月，选中外月也能填入对应草稿',async t=>{
  const app=await setup(t),{click,toggle,load,file,card,savedBook,sync,input}=app;
  load('test','2020年1月31日 23:57');await toggle();await file(pack([
    story('year','2019-12-31 23:59',{until:'2020-02-01 00:00'}),story('leap','2020-02-29 23:59'),story('may','2020-05')]));
  const saved=savedBook(),n=sync.length;
  await click(arrow(app,'上个月'));assert.match(card(),/2019年12月.*标题-year/);await click('回到本月');
  await click(arrow(app,'下个月'));assert.match(card(),/2020年2月.*当月待办 2 条/);
  await click(arrow(app,'下个月'));assert.match(card(),/2020年3月.*该月暂无剧情/);assert.doesNotMatch(card(),/标题-/);
  await click(arrow(app,'上个月'));assert.equal(sync.length,n);await click('刷新');assert.match(card(),/2020年2月.*标题-year/);
  await click('下一条');assert.match(card(),/标题-leap/);await click('填入行动框');assert.equal(input(),'范文-leap');assert.equal(savedBook(),saved);
  await toggle();assert.match(card(),/2020年1月.*本月待办 1 条/);
});

test('打开期间游戏日期跨月自动归位，未知时间不猜月份；首尾合法年月按键有边界',async t=>{
  const app=await setup(t),{load,toggle,file,card,click,savedBook,sync}=app;
  await toggle();await file(pack([story('a','2017-04'),story('b','2017-04'),story('c','2017-05'),story('d','0001-01'),story('z','9999-12')]));
  const before=savedBook(),n=sync.length;await click('下一条');assert.match(card(),/标题-b/);
  load('test','2017-05-03');assert.match(card(),/2017年5月.*标题-c/);
  load('test','2017-04-01');assert.match(card(),/2017年4月.*标题-a/);
  load('test','未知');assert.match(card(),/日期未设.*标题-d/);assert.ok(!arrow(app,'上个月'));
  load('test','0001-01-01');assert.ok(arrow(app,'上个月').props.disabled);assert.match(card(),/标题-d/);
  load('test','9999-12-31');assert.ok(arrow(app,'下个月').props.disabled);assert.match(card(),/标题-z/);
  assert.equal(savedBook(),before);assert.equal(sync.length,n);
});

test('异月提交等回执再翻页，旧按钮不重提，跨月条目只需处理一次',async t=>{
  const {e,s,remote}=await setup(t);let release;
  const app=device(e,s,remote,async(name,args,run)=>{
    if(name.endsWith('/director-patch'))await new Promise(resolve=>{release=resolve});
    return run();
  });
  await app.toggle();await app.file(pack([story('flex','2017-04'),story('range','2017-04',{until:'2017-05'}),story('later','2017-05-21')]));
  assert.match(app.card(),/标题-range/);await app.click(arrow(app,'下个月'));
  const old=app.label('标为完成'),saving=app.click(old);await tick();
  assert.match(app.card(),/2017年5月.*标题-range.*正在同步/);assert.ok(app.label('下一条').props.disabled);
  assert.ok(arrow(app,'上个月').props.disabled);assert.ok(app.label('全部时间线').props.disabled);
  await old.props.onClick();release();await saving;assert.match(app.card(),/2017年5月.*标题-later/);
  await old.props.onClick();await app.click('回到本月');assert.match(app.card(),/本月待办 1 条.*本月可安排.*标题-flex/);
  assert.equal(app.sync.filter(x=>x.name.endsWith('/director-patch')).length,1);assert.equal(e.requests.length,0);
});
