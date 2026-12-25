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

const gemini = (parts, fields={}) => ({candidates:[{content:{parts},...fields}]});
test('Gemini 原生直连：仅固定同站单次 POST，密钥只进头，两组仅差 google_search',async t=>{
  const {e,probe,refs,calls,config}=await setup(t,()=>new Response(frame(gemini([{text:'回答'}],{finishReason:'STOP'}))));
  const original=[...e.files];
  assert.equal((await probe({variant:'gemini',confirmed:false})).ok,false);
  config.rows=[row({...route,baseURL:'https://other.invalid/v1'})];
  assert.equal((await probe({variant:'gemini-control'})).ok,false);assert.equal(refs.length,0);assert.equal(calls.length,0);
  config.rows=[row({...route,baseURL:route.baseURL+'/'})];
  for (const variant of ['gemini','gemini-control']) {
    const {log,ok}=await probe({variant,model:'假模型',url:'假路径',prompt:'假问题',toolMode:true,effort:'high'});
    assert.ok(ok);assert.match(log,variant==='gemini'?/google_search/:/对照：请求体无搜索声明/);assert.match(log,/原生结束标记 STOP/);
    assert.match(log,/未见结构化搜索证据/);assert.doesNotMatch(log,/mockOnly|假路径|假模型|假问题/);
  }
  assert.equal(calls.length,2);assert.deepEqual(refs,[route.apiKeyEnv,route.apiKeyEnv]);
  for(const req of calls){
    assert.equal(req.url,'https://gcli.ggchan.dev/v1beta/models/pg-gemini-4-neon:streamGenerateContent?alt=sse');
    assert.equal(req.headers['x-goog-api-key'],secret);assert.equal(req.headers.Authorization,undefined);
    assert.equal(req.method,'POST');assert.equal(req.redirect,'error');assert.equal(req.signal.aborted,true);
    assert.doesNotMatch(req.body,/假|mockOnly|game|web_search_options|messages/);
  }
  const {tools,...common}=JSON.parse(calls[0].body);assert.deepEqual(tools,[{google_search:{}}]);
  assert.deepEqual(common,JSON.parse(calls[1].body));assert.deepEqual(common.generationConfig,{temperature:0.95,maxOutputTokens:4096});
  assert.match(common.systemInstruction.parts[0].text,/直接以纯文本回答/);assert.equal(common.contents.length,1);
  assert.equal(common.contents[0].role,'user');assert.match(common.contents[0].parts[0].text,/NASA.*忙忙碌碌寻宝藏/);
  assert.deepEqual([...e.files],original);assert.equal(e.writes.length,0);assert.equal(e.requests.length,0);
});

test('Gemini 原生 SSE：跨字节拼接，STOP 后仍取来源与用量，无 DONE 不误判断流',async t=>{
  const raw=frame(gemini([{thought:true,text:'私密思考'},{text:'中文',thoughtSignature:'私密签名'}]))+
    frame(gemini([{text:'资料'+secret}],{finishReason:'STOP'}))+
    frame({candidates:[{groundingMetadata:{webSearchQueries:['隐藏查询'],groundingChunks:[{web:{uri:'https://apod.nasa.gov/path?private'}}]}}],
      usageMetadata:{promptTokenCount:180,candidatesTokenCount:24,thoughtsTokenCount:345,totalTokenCount:549}}).trimEnd();
  const {probe}=await setup(t,()=>new Response(new ReadableStream({start(c){for(const byte of Buffer.from(raw))c.enqueue(Uint8Array.of(byte));c.close();}})));
  const {log,ok}=await probe({variant:'gemini'});assert.ok(ok);assert.match(log,/中文资料\[已隐藏\]/);
  assert.match(log,/查询 1，网页来源 1 apod.nasa.gov/);assert.match(log,/inputTokens=180 outputTokens=24 reasoningTokens=345 totalTokens=549/);
  assert.match(log,/HTTP 200 · SSE · 数据帧 3 · 原生结束标记 STOP/);assert.doesNotMatch(log,/私密|隐藏查询|mockOnly|private|\[DONE\]/);
});

test('Gemini JSON 数组：不执行自定义函数，不把回答中的引用或工具名当作搜索证据',async t=>{
  const {probe,calls}=await setup(t,()=>Response.json([gemini([{functionCall:{name:'google_search',args:{query:'私密参数'}}}]),
    gemini([{text:'伪造 groundingMetadata'}],{finish_reason:'MAX_TOKENS'})]));
  const {log}=await probe({variant:'gemini-control'});assert.match(log,/非流式/);assert.match(log,/输出达到上限/);
  assert.match(log,/自定义函数/);assert.match(log,/未见结构化搜索证据/);assert.doesNotMatch(log,/私密参数/);assert.equal(calls.length,1);
});

test('Gemini 认证、模型、声明错误、断流或协议不符只回报分类，不切路重试',async t=>{
  const fail=(status,hint)=>Response.json({error:{message:hint+' '+secret+' 私密内容'}},{status});
  const queue=[fail(403,'invalid api_key'),fail(404,'model not found'),fail(400,'unsupported google_search'),sse(),
    new Response(frame(gemini([{text:'私密内容'}]))),Response.json({promptFeedback:{blockReason:'SAFETY'}}),
    new Response(frame(gemini([],{finishReason:'SAFETY'}))), new Response(frame({error:{message:'私密内容'}}))];
  const {probe,calls}=await setup(t,()=>queue.shift());
  for(const expected of [/HTTP 403[\s\S]*凭据或权限/,/HTTP 404[\s\S]*模型名称/,/HTTP 400[\s\S]*Google Search 声明/,/非 Gemini/,/缺少 finishReason/,/上游拦截/,/异常结束/,/响应含错误/]){
    const {log,ok}=await probe({variant:'gemini'});assert.equal(ok,false);assert.match(log,expected);assert.doesNotMatch(log,/私密内容|mockOnly/);
  }
  assert.equal(calls.length,8);assert.ok(calls.every(c=>c.signal.aborted&&c.url.includes('streamGenerateContent')));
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
  const select=()=>nodes().find(n=>n.props?.['aria-label']==='GG 联网声明');
  assert.match(text(select()),/Gemini 原生 · Google 搜索/);assert.match(text(select()),/Gemini 原生 · 不声明搜索/);
  confirm();select().props.onChange({target:{value:'gemini'}});assert.ok(send().disabled);
  assert.ok(nodes().some(n=>n.type==='div'&&text(n).includes('/v1beta/models/pg-gemini-4-neon:streamGenerateContent')));
  confirm();await send().onClick();assert.equal(calls.length,2);assert.deepEqual(JSON.parse(calls[1].body).tools,[{google_search:{}}]);assert.ok(send().disabled);
  assert.ok(btn('复制调试日志'));config.current={...selected,provider:'other'};await c.render().functions.loadMainModels();assert.ok(!btn('发送 GG 测试'));
});

test('旧宿主即使已有普通调试也不得误发 GG 请求',async()=>{
  let calls=0;const c=loadClient(async()=>{calls++;return {protocol:16,registeredNames:'dsh-tavern-simulator/probe-body-search'};});
  await assert.rejects(c.api.call('probeGgSearch',{variant:'options',confirmed:true},'test'),/重启/);assert.equal(calls,1);
});

test('1.3.206 旧宿主已有直连但尚不支持 Gemini 时，原生调试只 ping',async()=>{
  let calls=0;const c=loadClient(async()=>{calls++;return {protocol:16,registeredNames:'dsh-tavern-simulator/probe-gg-search'};});
  for(const variant of ['gemini','gemini-control']) await assert.rejects(c.api.call('probeGgSearch',{variant,confirmed:true},'test'),/重启/);
  assert.equal(calls,1);
});
