import test from 'node:test';
import assert from 'node:assert/strict';
import {createHarness,clone} from './harness.mjs';
import {loadClient} from './client-harness.mjs';

const gameId='test', original='重复🙂\r\n\r\n  重复🙂  \r\n后面不能动。';
const base={gameId,seq:0,revision:7,textVersion:'v0',start:10,end:12,replacement:'修改'};
async function rig(t,count=2){
  const e=await createHarness({fetchImpl:async()=>{throw Error('offline')}});
  t.after(()=>{assert.equal(e.requests.length,0); e.cleanup()});
  const s=e.api.defaultState(); Object.assign(s,{gameId,phase:'play',_revision:7});
  s.story.current_message_index=count;s.story.summarised_through=1;
  s.summaries=[{start:0,end:0,content:'旧段'},{start:1,end:1,content:'其他段'},{start:0,end:1,stale:true,content:'已过期'}];
  s.transcript=Array.from({length:count},(_,seq)=>[
    {role:'user',seq,body:'保留行动',sent:'另一段'},
    {role:'assistant',seq,textVersion:'v'+seq,body:original,summary:'小结',options:['等待'],diffs:[{path:['protagonist','金钱'],from:30,to:20}],feelingEvidence:[]}
  ]).flat();e.seed(gameId,s);
  return {s,e,edit:args=>e.call('editStorySlice',{...base,...args})};
}
const back=result=>({revision:result._revision,textVersion:result.transcript[1].textVersion,undo:true});

test('只改同文第二处；不改其他轮、差分及变量，撤销精确恢复小结、旧版本及过期标记',async t=>{
  const {s,e,edit}=await rig(t);
  const result=await edit(), actual=e.getState(gameId);
  assert.equal(actual.transcript[1].body,'重复🙂\r\n\r\n  修改🙂  \r\n后面不能动。');
  assert.notEqual(actual.transcript[1].textVersion,'v0');assert.ok(actual._revision>7);
  const expected=clone(s);expected._revision=actual._revision;
  Object.assign(expected.transcript[1],{body:actual.transcript[1].body,textVersion:actual.transcript[1].textVersion,summary:''});
  expected.summaries[0].stale=true;expected.story.summarised_through=-1;
  assert.deepEqual(actual,expected);
  const restored=await edit(back(result));assert.ok(restored._revision>result._revision);
  assert.deepEqual(e.getState(gameId),{...clone(s),_revision:restored._revision});
  await assert.rejects(edit(back(restored)),/撤销/);
});

test('拒绝旧版本、空正文、越界、切开表情和重复提交；其他存档写入后不能撤销',async t=>{
  const {e,edit}=await rig(t);const before=e.getState(gameId);
  for(const args of [{revision:0},{textVersion:'x'},{seq:8},{start:-1},{end:999},{end:11.5},{end:10},{start:3},{start:0,end:original.length,replacement:'  '},{replacement:'重复'},{replacement:null}])
    await assert.rejects(edit(args));
  assert.deepEqual(e.getState(gameId),before);
  const [a,b]=await Promise.allSettled([edit(),edit()]);assert.equal(a.status,'fulfilled');assert.equal(b.status,'rejected');
  await e.call('editTurnBody',{gameId,role:'assistant',seq:1,body:'新变化'});
  await assert.rejects(edit(back(a.value)));assert.equal(e.getState(gameId).transcript[3].body,'新变化');
});

test('归档旧轮删除和截断不触及后续轮；撤销兼容没有原始 textVersion 的旧档',async t=>{
  const {s,e,edit}=await rig(t,65);delete s.transcript[1].textVersion;e.seed(gameId,s);
  await e.api.saveState(await e.api.loadState(gameId));assert.ok(e.getState(gameId)._historyArchive);
  const first=await e.api.loadState(gameId);
  const cut=await edit({revision:first._revision,textVersion:first.transcript[1].textVersion,end:original.length,replacement:''});
  assert.equal(cut.transcript[1].body,original.slice(0,10));assert.deepEqual(clone(cut.transcript.slice(2)),clone(first.transcript.slice(2)));
  const restored=await edit(back(cut));assert.deepEqual(clone(restored.transcript),clone(first.transcript));
  assert.ok(e.getState(gameId)._historyArchive);
});

const walk=x=>Array.isArray(x)?x.flatMap(walk):x&&typeof x==='object'?[x,...walk(x.kids)]:[];
const text=x=>Array.isArray(x)?x.map(text).join(''):x&&typeof x==='object'?text(x.kids):String(x??'');
async function ui(t){
  const {e}=await rig(t),calls=[];
  const c=loadClient((name,args)=>{calls.push(name);return e.handles.get(name)(args)});
  c.setViewport(320,568);const f=c.render().functions;f.initLoaded(await e.call('getState',{gameId}));f.openGenericTab('play');
  const nodes=()=>walk(c.render().tree),by=label=>nodes().find(n=>n.type==='button'&&text(n)===label);
  function tap(){
    by('局部编辑').props.onClick();const body=nodes().find(x=>x.props?.onClickCapture&&x.props.className==='sim-body-text');
    const p=walk(body).find(n=>n.props?.['data-story-line']===2);assert.equal(text(p),'重复🙂');
    const node={dataset:{storyLine:2},closest:()=>({parentElement:body})};
    body.props.onClickCapture({currentTarget:body,target:{closest:()=>node},stopPropagation(){}});
  }
  return {e,by,calls,tap,editor:()=>nodes().find(n=>n.props?.['aria-label']==='编辑选中文字')};
}

test('手机单点选段修改、撤销；取消不写入，不发生成/结算请求',async t=>{
  const {e,by,calls,tap,editor}=await ui(t);
  tap();assert.equal(editor().props.defaultValue,'重复🙂');by('取消').props.onClick();assert.equal(calls.length,0);
  tap();editor().props.onChange({target:{value:'选中第二处'}});await by('保存修改').props.onClick();
  assert.equal(e.getState(gameId).transcript[1].body,original.replace('  重复🙂','  选中第二处'));
  await by('撤销修改').props.onClick();assert.equal(e.getState(gameId).transcript[1].body,original);
  assert.deepEqual(calls.map(v=>v.split('/').at(-1)),['ping','edit-story-slice','edit-story-slice']);
});

test('手机光标截断先确认，返回不保存，确认只截当前轮',async t=>{
  const {e,by,calls,tap,editor}=await ui(t);tap();assert.equal(by('保留到光标').props.disabled,true);
  editor().props.onSelect({target:{selectionEnd:1}});by('保留到光标').props.onClick();by('返回').props.onClick();assert.equal(calls.length,0);
  editor().props.onSelect({target:{selectionEnd:1}});by('保留到光标').props.onClick();await by('确认删除').props.onClick();
  const list=e.getState(gameId).transcript;assert.equal(list[1].body,original.slice(0,11));assert.equal(list[3].body,original);
});

test('连续选区按原文行和 DOM UTF16 偏移定位，支持跨段、嵌套，跨卡片拒绝，隐藏标记回退原段',()=>{
  const c=loadClient(),turn={role:'assistant',seq:0,body:original};
  const block={parentElement:{classList:{contains:x=>x==='sim-body-text'}}},msg={dataset:{seq:'0'}};
  const node=(i,text,b=block)=>({nodeType:3,parentElement:{closest:()=>({dataset:{storyLine:i},textContent:text,closest:q=>q==='.sim-md-block'?b:msg})}});
  const select=(a,b)=>c.api.storySelection({contains:()=>true},{startContainer:a,endContainer:b,startOffset:1,endOffset:2,
    cloneRange:()=>({selectNodeContents(el){this.row=el},setEnd(n,k){this.k=k},toString(){return this.row.textContent.slice(0,this.k)}})},[turn]);
  const p=node(2,'重复🙂'),q=node(3,'后面不能动。');
  assert.equal(select(p,p).start,11);assert.equal(select(p,q).end,original.indexOf('后面')+2);
  assert.equal(select(p,node(3,'后面不能动。',{})),null);
  turn.body='**片段**[source:1]';assert.equal(select(node(0,'片段'),node(0,'片段')).whole,true);
  const css=c.api.getCSS();assert.match(css,/sim-slice-bar .sim-btn[^}]+min-height:44px/);assert.match(css,/sim-slice-mask .sim-modal-b[^}]+overflow:auto/);
});

test('手机单点后可以直接删一段或只删段内选区，先预览再确认',async t=>{
  const {e,by,tap,editor}=await ui(t);tap();by('删除这段').props.onClick();assert.ok(by('确认删除'));
  by('返回').props.onClick();editor().props.onSelect({target:{selectionStart:1,selectionEnd:2}});
  by('删除所选').props.onClick();await by('确认删除').props.onClick();
  assert.equal(e.getState(gameId).transcript[1].body,original.replace('  重复🙂','  重🙂'));
});
