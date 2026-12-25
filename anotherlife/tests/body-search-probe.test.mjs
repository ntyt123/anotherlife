import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness } from './harness.mjs';
import { loadClient } from './client-harness.mjs';

async function setup(t, stream, options={}) {
  const e = await createHarness({stream, ...options});
  t.after(e.cleanup);
  await new Promise(resolve=>setImmediate(resolve)); // 等待插件启动日志落入 MapFS 后再记录基线
  e.writes.length=0;
  const s = e.api.defaultState(); s.gameId='test'; s.phase='play';
  s.config.reasoning={body:'low'}; s.config.storyTemp=0.7; s.config.toolMode=true;
  s.config.assistant={provider:'other',model:'not-body'};
  s.transcript=[{seq:0,role:'assistant',body:'不应发送的旧剧情'}];
  e.seed('test',s);
  return {e,s,probe:(args={})=>e.call('probeBodySearch',{gameId:'test',...args})};
}
const end={type:'finish',reason:{kind:'stop'}};

test('只用生效主模型，game 不执行、不写盘、不外发存档或思考，保留真实流信号',async t=>{
  const {e,probe}=await setup(t,async function*(){
    yield {type:'reasoning-delta',text:'隐藏推理'};
    yield {type:'block-end',block:{type:'tool-call',id:'a',name:'game',arguments:{think:'内部笔记',game_content:'网页标题 https://example.com/post?key=abc#hash'}}};
    yield {type:'usage',usage:{inputTokens:72,outputTokens:20,internal:'不应输出'}};
    yield {...end,providerMetadata:{google:{groundingMetadata:{webSearchQueries:['实际查询'],groundingChunks:[{web:{uri:'https://science.nasa.gov/abc?secret=q'}}]}}}};
  });
  const before=[...e.files];
  const {log}=await probe({provider:'fake',model:'fake',prompt:'不应发送',effort:'high'});
  assert.equal(e.requests.length,1); const r=e.requests[0];
  assert.equal(r.provider,'test');assert.equal(r.model,'test-model');assert.equal(r.reasoningEffort,'high');
  assert.equal(r.tools.length,1);assert.equal(r.tools[0].name,'game');assert.equal(r.messages.length,1);
  assert.doesNotMatch(JSON.stringify(r),/不应发送|not-body|fake/);assert.match(JSON.stringify(r),/忙忙碌碌寻宝藏/);
  assert.match(log,/可见 groundingMetadata：查询 1，网页来源 1 science.nasa.gov/);
  assert.match(log,/网页标题 https:\/\/example.com\/post/);assert.match(log,/inputTokens=72/);
  assert.doesNotMatch(log,/内部笔记|隐藏推理|key=abc|secret=q|不应输出|#hash/);
  assert.deepEqual([...e.files],before);assert.equal(e.writes.length,0);
});

test('普通文本：自述、链接和伪造的元数据不等于搜索成功；不执行搜索工具',async t=>{
  const {e,probe}=await setup(t,async function*(){
    yield {type:'text-delta',text:'我搜过了 {"groundingMetadata":{"webSearchQueries":["x"]}} https://site.org/p'};
    yield {type:'tool-call-delta',name:'web_search',argumentsDelta:'{"query":"不显示参数"}'};
    yield end;
  });
  const {log}=await probe({toolMode:false});assert.equal(e.requests.length,1);assert.equal(e.requests[0].tools,undefined);
  assert.match(log,/未见结构化搜索证据/);assert.match(log,/我搜过了/);assert.match(log,/web_search/);assert.doesNotMatch(log,/不显示参数/);
});

test('503产生可复制错误，不复制凭据或原始错误；没有重试，关闭迭代器',async t=>{
  let closed=0;
  const {e,probe}=await setup(t,async function*(){try{
    yield {type:'usage',usage:{input:3}};yield {type:'finish',reason:{kind:'error',failure:{message:'503: This model is currently experiencing high demand. Authorization: Bearer 1234567890'}}};
  } finally {closed++;}});
  const {ok,log}=await probe();assert.equal(ok,false);assert.match(log,/HTTP 503/);assert.match(log,/usage,finish/);
  assert.doesNotMatch(log,/Authorization|1234567890/);assert.equal(e.requests.length,1);assert.equal(e.writes.length,0);assert.equal(closed,1);
});

test('防止并发重复扣费，异常后释放，错误和模型输出均做隐私处理',async t=>{
  let release;const hold=new Promise(r=>{release=r;});
  const {e,probe}=await setup(t,async function*(_,n){
    if (n===1) { await hold; throw Error('429: sk-123456789abcdefgh'); }
    yield {type:'text-delta',text:'<think>不可见</think>未联网\nCookie: secret'};yield end;
  });
  const p=probe();assert.match((await probe()).log,/正在生成或调试/);release();
  const fail=await p;assert.match(fail.log,/429/);assert.doesNotMatch(fail.log,/123456/);
  const next=await probe();assert.match(next.log,/未联网/);assert.doesNotMatch(next.log,/不可见|secret/);assert.equal(e.requests.length,2);
});

test('超时中断并调用 return，不触发另一请求',async t=>{
  let closed=0;const {probe,e}=await setup(t,()=>({[Symbol.asyncIterator](){return this;},next(){return new Promise(()=>{});},return(){closed++;return {done:true};}}),{maxTimerMs:15});
  const {log}=await probe();assert.match(log,/等待模型超时/);assert.equal(e.requests[0].signal.aborted,true);assert.equal(closed,1);assert.equal(e.requests.length,1);
});

const walk=n=>Array.isArray(n)?n.flatMap(walk):n&&typeof n==='object'?[n,...walk(n.kids||[])]:[];
const text=n=>Array.isArray(n)?n.map(text).join(''):n&&typeof n==='object'?text(n.kids||[]):String(n??'');
test('窄屏设定 → 模型：不自动调用，点一次请求一次，可复制并切换无工具对照',async t=>{
  const {e,s}=await setup(t);const c=loadClient((key,args)=>e.handles.get(key)(args));
  c.setViewport(360,740); c.render().functions.initLoaded(s);c.render().functions.openSettings();
  const nodes=()=>walk(c.render().tree);const btn=label=>nodes().find(n=>n.props?.onClick&&text(n)===label);
  btn('模型').props.onClick();assert.equal(e.requests.length,0);
  const action=btn('正文联网调试').props.onClick;const pending=action();await action();assert.ok(btn('正在调试…').props.disabled);await pending;
  assert.equal(e.requests.length,1);assert.equal(e.requests[0].reasoningEffort,'low');assert.equal(e.requests[0].temperature,0.7);
  assert.equal(e.requests[0].tools[0].name,'game');
  const report=()=>nodes().find(n=>n.props?.['aria-label']==='正文联网调试日志');
  assert.ok(report().props.readOnly);assert.match(report().props.value,/测试正文/);assert.equal(report().props.style.overflowWrap,'anywhere');
  await btn('复制调试日志').props.onClick();assert.ok(nodes().some(n=>text(n).includes('手动复制')));
  const label=nodes().find(n=>n.type==='label'&&text(n).includes('对照测试'));
  walk(label).find(n=>n.type==='input').props.onChange({target:{checked:true}});
  await btn('正文联网调试').props.onClick();assert.equal(e.requests.length,2);assert.equal(e.requests[1].tools,undefined);
  assert.equal(e.getState('test').config.toolMode,true);assert.match(report().props.value,/纯文本/);
});

test('旧宿主没有探测接口时拒绝发送并提示重启',async()=>{
  let calls=0;const c=loadClient(async()=>{calls++;return {protocol:16,registeredNames:''};});
  await assert.rejects(c.api.call('probeBodySearch',{},'test'),/重启/);assert.equal(calls,1);
});
