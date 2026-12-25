import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness } from './harness.mjs';
import { loadClient } from './client-harness.mjs';

const selected = {provider:'gg',model:'pg-gemini-4-neon'};
const route = {api:'openai-completions',baseURL:'https://gcli.ggchan.dev/v1',apiKeyEnv:'TEST_GG_KEY'};
const row = gg => ({ns:'include:llm-pi-ai',value:{providers:{gg}}});
const frame = obj => 'data: '+JSON.stringify(obj)+'\r\n\r\n';
const reply = text => ({choices:[{delta:{content:text},finish_reason:'stop'}]});
const sse = (text='未联网') => new Response(frame(reply(text))+'data: [DONE]\n\n',{headers:{'Content-Type':'text/event-stream'}});
const secret = 'mockOnly_987654321';
async function setup(t, fetcher=()=>sse(), timers={}) {
  const config={current:selected,rows:[row(route)],key:secret};
  const reads=[], refs=[], calls=[];
  const e = await createHarness({...timers,services:{
    agentDefaultModel:{currentSelection:()=>config.current},
    settings:{describe:o=>{reads.push(o);return config.rows;}},
    credentials:{resolve:async ref=>{refs.push(ref);return {value:config.key};}}
  },fetchImpl:async (url,o)=>{calls.push({url,...o});return fetcher(url,o);}});
  t.after(e.cleanup);await new Promise(resolve=>setImmediate(resolve)); e.writes.length=0;
  const probe = (args={})=>e.call('probeGgSearch',{gameId:'test',confirmed:true,variant:'options',storyTemp:0.95,...args});
  return {config,e,probe,reads,refs,calls};
}

test('GG 直连：两种声明只差顶层字段，按次授权，不接受客户端指定目标或问题', async t=>{
  const {e,probe,reads,refs,calls}=await setup(t);
  const original=[...e.files];
  const result=await probe({prompt:'假问题',model:'假模型',url:'假地址',key:'假密钥',toolMode:true,effort:'high'});
  assert.equal(calls.length,1); assert.equal(result.ok,true);
  assert.match(result.log,/请求体含 "web_search_options":\{\}/); assert.match(result.log,/未见结构化搜索证据/);
  assert.match(result.log,/未联网/);assert.doesNotMatch(result.log,/mockOnly|TEST_GG_KEY|假问题|假模型/);
  assert.match((await probe({variant:'control'})).log,/对照：请求体无搜索声明/);
  assert.equal(calls.length,2);const [a,b]=calls;
  assert.equal(a.url,route.baseURL+'/chat/completions');assert.equal(a.method,'POST');assert.equal(a.redirect,'error');
  assert.equal(a.headers.Authorization,'Bearer '+secret);assert.equal(a.signal.aborted,true);
  const {web_search_options,...common}=JSON.parse(a.body);assert.deepEqual(web_search_options,{});
  assert.deepEqual(common,JSON.parse(b.body));assert.deepEqual(Object.keys(common).sort(),['max_tokens','messages','model','stream','temperature']);
  assert.equal(common.messages.length,2);assert.match(a.body,/NASA.*忙忙碌碌寻宝藏/); assert.doesNotMatch(a.body,/假|game|mockOnly/);
  assert.equal(common.model,selected.model);assert.equal(common.stream,true);assert.equal(common.temperature,0.95);assert.equal(common.max_tokens,4096);
  assert.deepEqual(refs,[route.apiKeyEnv,route.apiKeyEnv]);assert.ok(reads.every(o=>o.redactSecrets===true));
  assert.deepEqual([...e.files],original);assert.equal(e.writes.length,0);assert.equal(e.requests.length,0);
});

test('未确认、主模型变化、路由不明或带自定义头时不解析密钥，不回退发请求',async t=>{
  const {config,e,probe,reads,refs,calls}=await setup(t);
  for(const arg of [{confirmed:false},{confirmed:'yes'},{variant:'wrong'},{gameId:''}])assert.equal((await probe(arg)).ok,false);
  config.current={...selected,provider:'other'};await probe();config.current={...selected,model:'other'};await probe();
  assert.equal(reads.length,0);config.current=selected;
  for(const rows of [[],[row(route),row(route)], [{...row(route),ns:'other'}], ...[
    {api:'google-generative-ai'},{baseURL:route.baseURL+'.other'},{baseURL:'http://gcli.ggchan.dev/v1'},
    {headers:{Authorization:'custom'}},{apiKeyEnv:''},{apiKeyEnv:'Bad ref'}].map(r=>[row({...route,...r})])]) {
    config.rows=rows; assert.match((await probe()).log,/未发送请求/);
  }
  assert.equal(refs.length,0);config.rows=[row(route)];config.key=undefined;assert.match((await probe()).log,/凭据不可用/);
  assert.equal(calls.length,0);assert.equal(e.requests.length,0);
});

test('跨字节 SSE、尾帧用量、结构化查询和引用分开报告；DONE 后主动关流',async t=>{
  let cancelled=false;
  const raw=': keepalive\r\n\r\n'+frame({choices:[{delta:{reasoning_content:'内部思考'}}]})+
    frame({choices:[{delta:{content:'中文'+secret,annotations:[{type:'url_citation',url_citation:{url:'https://example.org/citation?secret=x'}}]}}]})+
    frame({...reply('资料'),grounding_metadata:{web_search_queries:['不导出查询'],grounding_chunks:[{web:{uri:'https://apod.nasa.gov/page?key=secret'}}]}})+
    frame({choices:[],usage:{prompt_tokens:180,completion_tokens:123,total_tokens:303}})+'data: [DONE]\n\n';
  const {probe}=await setup(t,()=>new Response(new ReadableStream({start(c){for(const byte of Buffer.from(raw))c.enqueue(Uint8Array.of(byte));},cancel(){cancelled=true;}})));
  const {log}=await probe();assert.match(log,/中文\[已隐藏\]资料/);assert.match(log,/查询 1，网页来源 1 apod.nasa.gov/);
  assert.match(log,/结构化 URL 引用 1/);assert.match(log,/HTTP 200 · SSE · 数据帧 4/);assert.match(log,/totalTokens=303/);
  assert.doesNotMatch(log,/内部思考|不导出查询|mockOnly|example.org|secret/);assert.equal(cancelled,true);
});

test('HTTP 错误、流内错误、损坏或缺结束的流不泄露原文；不会重试',async t=>{
  const error={error:{param:'web_search_options',message:'Unknown parameter '+secret+' 私密内容'}};
  const queue=[Response.json(error,{status:400}),new Response('私密内容',{status:503}),new Response(frame(error)),new Response('data: {bad}\n\n'),new Response(frame({choices:[{delta:{content:'私密内容'}}]})),new Response('x'.repeat(1024*1024+1))];
  const {probe,calls}=await setup(t,()=>queue.shift());
  for (const pattern of [/HTTP 400[\s\S]*不识别 web_search_options/,/HTTP 503/,/不识别 web_search_options/,/响应格式不符/,/缺少 finish_reason/,/调试上限/]) {
    const {log,ok}=await probe();assert.equal(ok,false);assert.match(log,pattern);assert.doesNotMatch(log,/私密内容|mockOnly|Unknown parameter/);
  }
  assert.equal(calls.length,6);
});

test('流中自定义搜索调用只记名称，不执行工具或误报 Google 联网',async t=>{
  const raw=frame({choices:[{delta:{tool_calls:[{function:{name:'web_search',arguments:'不展示的内容'}}]},finish_reason:'tool_calls'}]});
  const {probe,calls}=await setup(t,()=>new Response(raw));const {log}=await probe();
  assert.equal(calls.length,1);assert.match(log,/工具（不执行）：web_search/);assert.match(log,/未见结构化搜索证据/);assert.doesNotMatch(log,/不展示的内容/);
});

test('非流式回包明确标记，回答中的搜索声明不当证据',async t=>{
  const {probe}=await setup(t,()=>Response.json({choices:[{message:{content:'已联网 {"groundingMetadata":{"webSearchQueries":["伪造"]}}'},finish_reason:'stop'}]}));
  const {log}=await probe();assert.match(log,/非流式/);assert.match(log,/未见结构化搜索证据/);assert.match(log,/已联网/);
});

test('直连超时中止，和普通调试共用并发锁，允许之后手动再发',async t=>{
  const {probe,e,calls}=await setup(t,(_,o)=>new Promise((_,reject)=>o.signal.addEventListener('abort',()=>reject(Error('私密内容')))),{maxTimerMs:20});
  const first=probe();assert.match((await e.call('probeBodySearch',{gameId:'test'})).log,/正在生成或调试/);
  assert.match((await probe()).log,/正在生成或调试/);assert.match((await first).log,/请求超时/);assert.equal(calls.length,1);
  await e.call('probeBodySearch',{gameId:'test',toolMode:false});assert.equal(e.requests.length,1);
});

const walk=n=>Array.isArray(n)?n.flatMap(walk):n&&typeof n==='object'?[n,...walk(n.kids||[])]:[];
const text=n=>Array.isArray(n)?n.map(text).join(''):n&&typeof n==='object'?text(n.kids||[]):String(n??'');
test('窄屏：只显示在匹配的主模型下，切换方案清除授权，一次点击只发一次',async t=>{
  const {e,config,reads,calls}=await setup(t);const c=loadClient((key,args)=>e.handles.get(key)(args));
  const state=e.api.defaultState();state.phase='play';state.gameId='test';state.config.toolMode=false;
  c.setViewport(320,640);c.render().functions.initLoaded(state);c.render().functions.openSettings();
  const nodes=()=>walk(c.render().tree);const btn=label=>nodes().find(n=>n.props?.onClick&&text(n)===label);
  btn('模型').props.onClick();assert.ok(!btn('发送 GG 测试'));await c.render().functions.loadMainModels();
  const confirm=()=>walk(nodes().find(n=>n.type==='label'&&text(n).includes('同意本次'))).find(n=>n.type==='input').props.onChange({target:{checked:true}});
  const send=()=>btn('发送 GG 测试').props;assert.ok(send().disabled);confirm();assert.ok(!send().disabled);
  nodes().find(n=>n.props?.['aria-label']==='GG 联网声明').props.onChange({target:{value:'control'}});
  assert.ok(send().disabled);assert.equal(reads.length,0);confirm();const click=send().onClick;await Promise.all([click(),click()]);
  assert.equal(calls.length,1);assert.ok(!JSON.parse(calls[0].body).web_search_options);assert.ok(send().disabled);
  assert.match(nodes().find(n=>n.props?.['aria-label']==='正文联网调试日志').props.value,/对照：请求体无搜索声明/);
  assert.ok(btn('复制调试日志'));config.current={...selected,provider:'other'};await c.render().functions.loadMainModels();assert.ok(!btn('发送 GG 测试'));
});

test('旧宿主即使已有普通调试也不得误发 GG 请求',async()=>{
  let calls=0;const c=loadClient(async()=>{calls++;return {protocol:16,registeredNames:'dsh-tavern-simulator/probe-body-search'};});
  await assert.rejects(c.api.call('probeGgSearch',{variant:'options',confirmed:true},'test'),/重启/);assert.equal(calls,1);
});
