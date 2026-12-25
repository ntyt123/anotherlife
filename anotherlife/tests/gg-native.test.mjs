import test from 'node:test';
import assert from 'node:assert/strict';
import {createHarness} from './harness.mjs';
import {loadClient} from './client-harness.mjs';
import {geminiBody} from '../lib/gg-native.mjs';
import {createSimulation,updateSimulationSettings} from '../lib/generic-simulation.mjs';
import {news} from './simulation-fixtures.mjs';

const selected={provider:'gg',model:'pg-gemini-4-neon'};
const secret='mockOnly_abcdef987';
const gameId='test', input='门外下起雨来。';
const story='她在屋檐下停了一会儿，收起雨伞，轻轻推开了门。';
const packet=(text=story,finishReason='STOP')=>({candidates:[{content:{parts:[{text}]},finishReason}]});
const frame=x=>'data: '+JSON.stringify(x)+'\r\n\r\n';
const ground={webSearchQueries:['私密查询','私密查询','另一个词'],groundingChunks:[{web:{uri:'https://example.invalid/hidden?query=1'}},{web:{}},{}]};
const proof=()=>new Response(frame({candidates:[{content:{parts:[{thought:true,text:'内部推理'},{text:story.slice(0,6),thoughtSignature:'私密签名'}]}}]})+
  frame(packet(story.slice(6)))+frame({candidates:[{groundingMetadata:ground}]})+frame({grounding_metadata:ground,usageMetadata:{totalTokenCount:100}}));
async function rig(t,{enabled=true,tool=false,fetcher=proof,maxTimerMs}={}) {
  const conf={selected,route:{api:'openai-completions',baseURL:'https://gcli.ggchan.dev/v1',apiKeyEnv:'MOCK_GG'},reads:0};
  const calls=[];
  const e=await createHarness({maxTimerMs,services:{agentDefaultModel:{currentSelection:()=>conf.selected},
    settings:{describe:()=>[{ns:'llm-pi-ai',value:{providers:{gg:conf.route}}}]},
    credentials:{resolve:async()=>{conf.reads++;return {value:secret};}}},
    fetchImpl:async(url,o)=>{calls.push({url,...o});return fetcher(url,o);},
    async *stream(req){
      yield {type:'text-delta',text:req.system?.includes('叙事引擎')?story:'{"summary":"雨中回家。"}'};
      yield {type:'finish',reason:{kind:'stop'}};
    }});
  t.after(e.cleanup);
  const s=e.api.defaultState();s.gameId=gameId;s.phase='play';s.simulation={enabled:false};s.world.当前日期时间='2024年7月15日 12:00';
  s.protagonist.姓名='主角甲';s.protagonist.年龄=30;s.protagonist.是否艺人=false;
  Object.assign(s.config,{toolMode:tool,storyTemp:0.82,bodyMinWords:2200,reasoning:{body:'medium'},tokens:{story:23000},settle:{provider:'test',model:'analysis'}});
  s.story.current_message_index=1;s.transcript=[{role:'assistant',seq:0,textVersion:'v0',body:'窗外响起一阵风声。',diffs:[],options:[],issues:[]}];
  if(enabled)s.ggStorySearch=true;
  e.seed(gameId,s);
  const state=()=>e.getState(gameId),last=()=>state().transcript.at(-1);
  return {e,s,calls,conf,state,last,step:()=>e.call('generateStory',{gameId,input})};
}

test('完整历史按角色转换，长消息、默认档和零温度均保留；不混用函数',()=>{
  const long='旧剧情'.repeat(200000);
  const messages=['system','system','user','assistant','user'].map((role,i)=>({role,content:i===3?long:String(i)}));
  const body=geminiBody(messages,0,65536);
  assert.deepEqual(body.systemInstruction.parts,[{text:'0'},{text:'1'}]);assert.deepEqual(body.contents.map(c=>c.role),['user','model','user']);
  assert.equal(body.contents[1].parts[0].text,long);assert.deepEqual(body.generationConfig,{temperature:0,maxOutputTokens:65536});
  for (const effort of ['low','medium','high','xhigh']) assert.equal(geminiBody(messages,1,6000,effort).generationConfig.thinkingConfig.thinkingLevel,effort.toUpperCase());
  assert.throws(()=>geminiBody(messages,1,6000,'minimal'),/思考档/);
  assert.throws(()=>geminiBody([{role:'tool',content:'test'}],1,6000),/普通文本/);
});

test('隔离宿主流程只直连一次普通正文，保留篇幅、配置和结算；STOP 后统计独立于正文和日志',async t=>{
  const {e,calls,step,last}=await rig(t);await step();assert.equal(calls.length,1);
  const [o]=calls,b=JSON.parse(o.body),sys=b.systemInstruction.parts[0].text;
  assert.equal(o.url,'https://gcli.ggchan.dev/v1beta/models/pg-gemini-4-neon:streamGenerateContent?alt=sse');
  assert.equal(o.headers['x-goog-api-key'],secret);assert.equal(o.redirect,'error');assert.equal(o.signal.aborted,true);
  assert.deepEqual(b.tools,[{google_search:{}}]);assert.deepEqual(b.generationConfig,{temperature:0.82,maxOutputTokens:23000,thinkingConfig:{thinkingLevel:'MEDIUM'}});
  assert.match(sys,/Google 搜索·仅核实公开事实/);assert.match(sys,/录制、制作、播出/);assert.match(sys,/2200字/);assert.match(sys,/窗外响起/);
  assert.match(b.contents.at(-1).parts[0].text,/门外下起雨/);assert.equal(b.contents.length,1);
  assert.ok(e.requests.some(r=>r.model==='analysis'));assert.doesNotMatch(JSON.stringify(e.requests),/Google 搜索·仅核实|google_search|googleSearch/);
  const entry=last();assert.equal(entry.body,story);assert.deepEqual(entry.googleSearch,{queries:2,sources:1,ms:entry.googleSearch.ms,textVersion:entry.textVersion});
  assert.doesNotMatch([...e.files.values()].join(''),/mockOnly|内部推理|私密签名|私密查询|另一个词|example.invalid/);
});

test('无搜索元数据不追加请求；重发、只改写各一次，更新证据版本，不重算改写',async t=>{
  const queue=[proof(),Response.json(packet()),Response.json([packet(story+'窗帘动了一下。'),{groundingMetadata:ground}])];
  const {e,calls,step,last}=await rig(t,{fetcher:()=>queue.shift()});await step();const v=last().textVersion;
  await e.call('regenFrom',{gameId,seq:1});assert.equal(calls.length,2);assert.notEqual(last().textVersion,v);assert.equal(last().googleSearch.queries,0);
  const count=e.requests.length;await e.call('regenFrom',{gameId,seq:1,rewrite:true});assert.equal(calls.length,3);assert.equal(e.requests.length,count);
  assert.equal(last().googleSearch.sources,1);assert.equal(last().googleSearch.textVersion,last().textVersion);assert.match(last().body,/窗帘/);
  assert.match(calls[2].body,/本次只改写措辞/);
});

test('旧档关闭、game、其他主模型均走 DSH，不查凭据，不能从调用参数临时打开',async t=>{
  for(const mode of ['off','game','other']){
    const {e,calls,conf,last}=await rig(t,{enabled:mode!=='off',tool:mode==='game'});
    if(mode==='other')conf.selected={provider:'other',model:'other'};
    await e.call('generateStory',{gameId,input,ggStory:true,ggStorySearch:true});
    const req=e.requests.find(r=>r.system?.includes('叙事引擎'));assert.ok(req);
    assert.equal(req.tools?.[0]?.name==='game',mode==='game');assert.doesNotMatch(req.system,/Google 搜索·仅核实/);
    assert.equal(conf.reads,0);assert.equal(calls.length,0);assert.equal(last().googleSearch,undefined);
  }
});

test('非预期地址、无效思考档不发正文；失败不向 DSH 降级',async t=>{
  const {e,s,calls,conf,step}=await rig(t);conf.route.baseURL='https://example.invalid';await assert.rejects(step(),/地址/);
  s.config.reasoning.body='minimal';e.seed(gameId,s);await assert.rejects(step(),/思考档/);
  assert.equal(conf.reads,0);assert.equal(calls.length,0);assert.ok(!e.requests.some(r=>r.system?.includes('叙事引擎')));
});

test('断流、HTTP 错误和意外函数均保留重发前正文，不重试也不暴露错误原文',async t=>{
  const queue=[proof(),new Response(frame(packet(story,''))),new Response('私密错误'+secret,{status:503}),Response.json({candidates:[{content:{parts:[{functionCall:{name:'game'}}]},finishReason:'STOP'}]})];
  const {e,step,calls,state}=await rig(t,{fetcher:()=>queue.shift()});await step();const before=state();
  for(const pattern of [/finishReason/,/HTTP 503/,/自定义工具/]){
    await assert.rejects(e.call('regenFrom',{gameId,seq:1}),err=>{assert.match(err.message,pattern);assert.doesNotMatch(err.message,/私密错误|mockOnly/);return true;});
    assert.deepEqual(state(),before);
  }
  assert.equal(calls.length,4);assert.ok(!e.requests.some(r=>r.system?.includes('叙事引擎')));
});

test('长流超过 1 MiB，跨帧遮蔽凭据；原生截断保留已有正文',async t=>{
  const raw=frame({candidates:[{content:{parts:[{thought:true,text:'x'.repeat(1100000)},{text:story+secret.slice(0,5)}]}}]})+frame(packet(secret.slice(5),'MAX_TOKENS'));
  const {step,last,calls}=await rig(t,{fetcher:()=>new Response(raw)});await step();assert.equal(calls.length,1);assert.equal(last().body,story+'[已隐藏]');
});

test('首帧前停止立即中断直连，不写空轮或重发', {timeout:4000},async t=>{
  const entered=Promise.withResolvers();const {e,step,calls,state}=await rig(t,{fetcher:(_,o)=>new Promise((_,reject)=>{
    entered.resolve();o.signal.addEventListener('abort',()=>reject(Error('取消')));
  })});const done=assert.rejects(step(),/已停止/);await entered.promise;await e.call('stopGenerate',{gameId});await done;
  assert.equal(calls.length,1);assert.equal(calls[0].signal.aborted,true);assert.equal(state().transcript.length,1);
});

test('首帧超时复用主模型看门狗并释放连接',async t=>{
  const {e,calls}=await rig(t,{fetcher:(_,o)=>new Promise((_,reject)=>o.signal.addEventListener('abort',()=>reject(Error('断流'))))});
  await assert.rejects(e.api.callMainModel([{role:'user',content:input}],{ggStory:true,firstChunkMs:30,reasoningEffort:'high'}),/没有返回任何内容/);
  assert.equal(calls.length,1);assert.equal(calls[0].signal.aborted,true);
});

const walk=n=>Array.isArray(n)?n.flatMap(walk):n&&typeof n==='object'?[n,...walk(n.kids||[])]:[];
const text=n=>Array.isArray(n)?n.map(text).join(''):n&&typeof n==='object'?text(n.kids||[]):String(n??'');
test('320px 设置开关走轻量确认，只存本局，换模型后仍可关闭；勾选不发请求',async t=>{
  const {e,s,calls,conf,state}=await rig(t,{enabled:false});const c=loadClient((key,args)=>e.handles.get(key)(args));
  c.setViewport(320,640);c.render().functions.initLoaded(s);c.render().functions.openSettings();
  const nodes=()=>walk(c.render().tree),box=()=>nodes().find(n=>n.props?.['aria-label']==='启用 Google 原生联网搜索');
  nodes().find(n=>n.props?.onClick&&text(n)==='模型').props.onClick();await c.render().functions.loadMainModels();
  assert.doesNotMatch(text(c.render().tree),/正文联网调试|直连调试|复制调试日志|发送 GG 测试/);
  assert.ok(![...e.handles.keys()].some(k=>/probe-(body|gg)-search$/.test(k)));
  assert.equal(box().props.checked,false);await box().props.onChange({target:{checked:true}});assert.equal(state().ggStorySearch,true);assert.equal(box().props.checked,true);
  assert.notEqual((await e.api.loadState('other')).ggStorySearch,true);assert.equal(conf.reads,0);assert.equal(calls.length,0);
  conf.selected={provider:'other',model:'other'};await c.render().functions.loadMainModels();assert.match(text(c.render().tree),/已暂停/);
  await box().props.onChange({target:{checked:false}});assert.equal(state().ggStorySearch,undefined);assert.equal(box(),undefined);
});
test('旧宿主只 ping；默认 game 禁止授权，客户端不误报普通模式',async t=>{
  let count=0;const old=loadClient(async()=>{count++;return {protocol:16,settingsReceipt:1};});
  await assert.rejects(old.api.call('saveStorySearch',{enabled:true},gameId),/重启/);assert.equal(count,1);
  const {e,s}=await rig(t,{enabled:false});delete s.config.toolMode;e.seed(gameId,s);
  await assert.rejects(e.call('saveStorySearch',{gameId,enabled:true}),/关闭/);
  const c=loadClient((key,args)=>e.handles.get(key)(args));c.render().functions.initLoaded(s);c.render().functions.openSettings();
  assert.match(text(c.render().tree),/✅ 走工具/);
});
test('搜索统计只显示在对应版本的叙事上，无记录不声称搜过',async t=>{
  const {s}=await rig(t);const c=loadClient();c.setViewport(320,640);const entry=s.transcript[0];
  entry.googleSearch={queries:4,sources:6,ms:93438,textVersion:'v0'};c.render().functions.initLoaded(s);
  assert.match(text(c.render().tree),/查询 4 条 · 网页来源 6 条 · 正文耗时 93.4 秒/);
  entry.googleSearch.queries=entry.googleSearch.sources=0;assert.match(text(c.render().tree),/未见搜索记录/);
  entry.textVersion='new';assert.doesNotMatch(text(c.render().tree),/未见搜索记录|正文耗时/);
});

test('开局直连可停止，未返回正文时不覆盖既有档案', {timeout:4000},async t=>{
  const entered=Promise.withResolvers();const {e,s,calls,state}=await rig(t,{fetcher:(_,o)=>new Promise((_,reject)=>{
    entered.resolve();o.signal.addEventListener('abort',()=>reject(Error('取消')));
  })});const before=state();const done=assert.rejects(e.call('openGame',{gameId,protagonist:s.protagonist,npcs:[]}),/已停止/);
  await entered.promise;assert.match((await e.call('turnProgress',{gameId})).text,/Google 联网已启用/);
  await e.call('stopGenerate',{gameId});await done;assert.equal(calls.length,1);assert.deepEqual(state(),before);assert.equal(e.api.RUNNING.has(gameId),false);
});

test('导入或回退不能借旧设置或伪造差分开启搜索，关闭后恢复快照也不重开',async t=>{
  const {e,s,calls,state}=await rig(t);const {id}=await e.call('snapSave',{gameId,name:'联网时'});
  await e.call('saveStorySearch',{gameId,enabled:false});await e.call('snapRestore',{gameId,id});assert.notEqual(state().ggStorySearch,true);
  s.transcript[0].diffs=[{path:['ggStorySearch'],_had:true,_prev:true}];
  await e.call('importSession',{gameId,json:JSON.stringify(s)});assert.notEqual(state().ggStorySearch,true);
  await e.call('regenFrom',{gameId,seq:0});assert.notEqual(state().ggStorySearch,true);assert.equal(calls.length,0);
});

test('附刊继续使用同一份纯文本请求和合并预算，不将新闻写入正文',async t=>{
  const raw=story+'\n<world_news>'+JSON.stringify({news:news()})+'</world_news>';
  const {e,s,calls,step,last}=await rig(t,{fetcher:()=>Response.json(packet(raw))});
  s.simulation=updateSimulationSettings(createSimulation(),{settings:{worldNewsEnabled:true,worldNewsInterval:1}});
  s.simulation.setupReady=true;s.config.tokens={story:60000,news:8000};s.config.news={provider:'test',model:'news-only'};e.seed(gameId,s);
  await step();assert.equal(calls.length,1);assert.equal(last().body,story);const b=JSON.parse(calls[0].body);
  assert.equal(b.generationConfig.maxOutputTokens,65536);assert.match(b.systemInstruction.parts[0].text,/本轮附刊·世界动态/);
  assert.ok(!e.requests.some(r=>r.model==='news-only'));
});
