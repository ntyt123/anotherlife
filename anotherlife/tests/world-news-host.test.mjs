import test from 'node:test';
import assert from 'node:assert/strict';
import {createHarness,clone} from './harness.mjs';
import {createSimulation,updateSimulationSettings,currentNews} from '../lib/generic-simulation.mjs';
import {fillOrdinaryCreation} from './creation-fixtures.mjs';
const news=(issue=1)=>({news:[...Array.from({length:5},(_,i)=>({origin:'real',kind:'rumor',time:'2026年1月'+(i+1)+'日',content:'第'+issue+'期第'+i+'区：'+'本地有人提议举办一场邻里读书交流活动，具体安排仍在讨论。'})),...Array.from({length:5},(_,i)=>({origin:'real',kind:'event',time:'2026年1月'+(i+1)+'日',content:'第'+issue+'期第'+i+'区：'+'公共图书馆公布了本周的开放安排，阅读区将增加服务时段。'}))]});
const text=x=>(async function*(){yield{type:'text-delta',index:0,text:JSON.stringify(x)};yield{type:'finish',reason:{kind:'stop'}};})();
const tool=(name,args)=>(async function*(){yield{type:'tool-call-delta',id:name,index:0,name,argumentsDelta:JSON.stringify(args)};yield{type:'finish',reason:{kind:'tool-calls'}};})();
async function rig(options={}){let result=news();const e=await createHarness({stream:o=>{const names=(o.tools||[]).map(t=>t.name);if(names.includes('emit_simulation_background'))return tool('emit_simulation_background',result);if(names.includes('game'))return tool('game',{...(o.tools[0].parameters.properties.news?result:{}),think:'按现有设定展开日常。',game_content:'你在窗前整理今天的日程，随后准备出门。',summary:'时间：2026年1月1日 上午\n地点：家\n发生的事：你整理日程，准备出门。',options:['出门','留在家','查看日程']});if(names.includes('emit_state_update'))return text({summary:'你安排了一天的日常。'});return text({chars:[],profiles:[]});}});const s=e.api.defaultState();s.gameId='test';s.phase='character';s.protagonist.姓名='样本主角';s.protagonist.性别='男';s.protagonist.金钱=1234;s.world.世界观类型='现代';s.world.当前日期时间='2026年1月1日 星期四 08:00:00 晴';s.config.settle={provider:'test',model:'test-model'};s.simulation=updateSimulationSettings(createSimulation(),{settings:{managementEnabled:false,boundSystemEnabled:false,worldNewsEnabled:options.worldNewsEnabled!==false,worldNewsInterval:3}});s.simulation.setupReady=true;fillOrdinaryCreation(s);s.npcs=[];e.seed('test',s);return{e,s,setResult:v=>result=v};}
const open=(e,s)=>e.call('openGame',{gameId:'test',protagonist:s.protagonist,npcs:s.npcs,skillsItems:s.skills_items,simulationOptions:s.simulation});
const newsRequests=e=>e.requests.filter(o=>(o.tools||[]).some(t=>t.name==='emit_simulation_background'||(t.name==='game'&&t.parameters.properties.news)));
test('真实开局自动生成世界动态，不等三轮，两类各五条且当前可显示',async()=>{const {e,s}=await rig();try{const r=await open(e,s);assert.equal(r.phase,'play');assert.ok(r.transcript.some(x=>x.role==='assistant'&&Number(x.seq)===0));assert.equal(newsRequests(e).length,1);assert.equal(r.simulation.news.items.filter(x=>x.kind==='rumor').length,5);assert.equal(r.simulation.news.items.filter(x=>x.kind==='event').length,5);assert.equal(r.simulation.news.error,'');assert.equal(currentNews(clone(r),clone(r.simulation)).length,10);assert.equal(r.protagonist.金钱,1234);}finally{e.cleanup();}});
test('已开局且保存旧ReferenceError的存档可手动刷新恢复，不重生正文',async()=>{const {e,s}=await rig();try{s.phase='play';s.story.current_message_index=1;s.transcript=[{role:'assistant',seq:0,textVersion:'opening',body:'已有开场正文。',diffs:[]}];s.simulation.news.error='promptText is not defined';e.seed('test',s);const r=await e.call('simulationRefresh',{gameId:'test',kind:'news'});assert.equal(newsRequests(e).length,1);assert.equal(r.simulation.news.items.length,10);assert.equal(r.simulation.news.error,'');assert.equal(r.transcript[0].body,'已有开场正文。');assert.ok(!e.requests.some(o=>(o.tools||[]).some(t=>t.name==='game')));}finally{e.cleanup();}});
test('正文附刊读取已保存世界动态提示词覆盖，不静默退回默认',async()=>{const {e,s}=await rig();try{await e.call('promptSave',{key:'news',text:'自定义动态规则：只描述当前世界中的日常变化。'});await open(e,s);assert.equal(newsRequests(e).length,1);assert.match(newsRequests(e)[0].system,/自定义动态规则：只描述当前世界中的日常变化/);}finally{e.cleanup();}});
test('两类均不足三条时保旧记录、保存具体错误、不自动重试',async()=>{const {e,s,setResult}=await rig();try{const first=await open(e,s),previous=clone(first.simulation.news.items);assert.equal(previous.length,10);setResult({news:news().news.slice(0,1)});const r=await e.call('simulationRefresh',{gameId:'test',kind:'news'});assert.deepEqual(clone(r.simulation.news.items),previous);assert.match(r.simulation.news.error,/传闻15～20条、大事8～10条/);assert.equal(newsRequests(e).length,2);assert.equal(r.protagonist.金钱,1234);}finally{e.cleanup();}});
test('首轮之后仍每三次成功正文更新，未到间隔不增加动态请求',async()=>{const {e,s}=await rig();try{await open(e,s);assert.equal(newsRequests(e).length,1);for(let i=1;i<=3;i++){await e.call('generateStory',{gameId:'test',input:'整理日程 '+i});assert.equal(newsRequests(e).length,i===3?2:1);}assert.equal(e.getState('test').simulation.news.items.length,10);}finally{e.cleanup();}});
test('关闭自动世界动态时开局及手动刷新都不请求，不擅自开启',async()=>{const {e,s}=await rig({worldNewsEnabled:false});try{const r=await open(e,s);assert.equal(r.simulation.settings.worldNewsEnabled,false);assert.equal(newsRequests(e).length,0);await e.call('simulationRefresh',{gameId:'test',kind:'news'});assert.equal(newsRequests(e).length,0);}finally{e.cleanup();}});

test('真实刷新只接收有正文证据的公开剧情，下一期不重复',async()=>{const {e,s,setResult}=await rig();try{await open(e,s);const current=e.getState('test'),quote='某八卦账号曝光罗伊与田曦薇签署的协议';current.transcript.push({role:'assistant',seq:1,textVersion:'v-public',body:quote+'，相关截图已经公开，双方暂未回应。',diffs:[]});current.story.current_message_index=2;e.seed('test',current);setResult({...news(2),storyNews:[{kind:'rumor',time:'2023年11月17日',content:'有账号称罗伊与田曦薇的协议已经曝光，双方暂未回应。',sourceSeq:1,sourceEvidence:current.transcript.at(-1).body,audience:'public',newsValue:'entertainment',publicChannel:'某八卦账号'}]});let r=await e.call('simulationRefresh',{gameId:'test',kind:'news'});assert.equal(r.simulation.news.items.length,11);assert.equal(r.simulation.news.storyScanSeq,1);const request=newsRequests(e).at(-1);assert.match(request.messages[0].content[0].text,/某八卦账号曝光罗伊与田曦薇签署的协议/);setResult(news(3));r=await e.call('simulationRefresh',{gameId:'test',kind:'news'});assert.equal(r.simulation.news.items.length,10);assert.ok(!r.simulation.news.items.some(x=>x.content.includes('罗伊')));}finally{e.cleanup();}});

test('编造剧情证据不能进入，普通新闻中的角色名被过滤，其他有效新闻正常更新',async()=>{const {e,s,setResult}=await rig();try{const first=await open(e,s),previous=clone(first.simulation.news.items),bad=news(2);bad.news[0].content='样本主角被传私下签署协议。';setResult({...bad,storyNews:[{kind:'rumor',time:'2026年1月',content:'样本主角的秘密已经曝光。',sourceSeq:0,sourceEvidence:'正文从未出现的曝光原文。'}]});const r=await e.call('simulationRefresh',{gameId:'test',kind:'news'});assert.equal(r.simulation.news.items.length,previous.length-1);assert.equal(r.simulation.news.error,'');assert.ok(!r.simulation.news.items.some(x=>x.content.includes('样本主角')));}finally{e.cleanup();}});

test('只更新合格栏目，旧栏保留原正文版本，失败间隔后再试，成功后恢复正常周期',async t=>{
  const {e,s,setResult}=await rig();t.after(e.cleanup);
  s.simulation.settings.worldNewsInterval=5;
  const first=await open(e,s),oldEvents=clone(first.simulation.news.items.filter(x=>x.kind==='event'));
  assert.equal(newsRequests(e)[0].model,'test-model');assert.equal(newsRequests(e)[0].maxTokens,32000);
  const step=()=>e.call('generateStory',{gameId:'test',input:'继续'});
  setResult({news:news(2).news.slice(0,4)});
  for(let i=0;i<5;i++)await step();
  const after=e.getState('test'),n=after.simulation.news;
  assert.equal(n.lastSuccessSeq,5);assert.equal(n.items.length,9);assert.match(n.error,/传闻已更新.*大事0条/);
  assert.deepEqual(clone(n.items.filter(x=>x.kind==='event')),oldEvents);
  assert.ok(n.items.filter(x=>x.kind==='rumor').every(x=>x.sourceSeq===5));
  after.transcript.find(x=>x.seq===0&&x.role==='assistant').textVersion='changed';
  assert.equal(currentNews(after,after.simulation).length,4);
  setResult(news(3));await step();assert.equal(newsRequests(e).length,2);await step();
  assert.equal(newsRequests(e).length,3);assert.equal(e.getState('test').simulation.news.error,'');
  for(let i=0;i<4;i++)await step();assert.equal(newsRequests(e).length,3);await step();assert.equal(newsRequests(e).length,4);
});
test('世界新闻单项轻量保存不生成新闻，下次请求读取新预算，清空恢复20000',async t=>{
  const {e,s}=await rig();t.after(e.cleanup);
  const save=news=>e.call('saveTokens',{gameId:'test',tokenKey:'news',tokens:{news}});
  const reply=await save(24576);assert.equal(reply.tokens.news,24576);assert.equal(reply.tokenReceipt,1);
  assert.equal(e.requests.length,0);assert.equal(reply.__simulatorReply,undefined);
  await open(e,s);assert.equal(newsRequests(e).at(-1).maxTokens,36576);
  const count=e.requests.length;await save(null);assert.equal(e.requests.length,count);
  await e.call('simulationRefresh',{gameId:'test',kind:'news'});
  assert.equal(newsRequests(e).length,2);assert.equal(newsRequests(e).at(-1).maxTokens,20000);
});
test('独立新闻槽位使用指定模型、预算与思考强度，结算配置保持不变',async t=>{
  const {e,s}=await rig();t.after(e.cleanup);
  const config={news:{provider:'test',model:'world-news'},tokens:{news:24321},reasoning:{news:'low',settle:'high'}};
  await e.call('saveConfig',{gameId:'test',config});await open(e,s);
  assert.equal(newsRequests(e).length,1);assert.equal(newsRequests(e)[0].model,'test-model');
  assert.equal(newsRequests(e)[0].maxTokens,36321);
  await e.call('simulationRefresh',{gameId:'test',kind:'news'});
  const last=newsRequests(e).at(-1);assert.equal(last.model,'world-news');assert.equal(last.maxTokens,24321);assert.equal(last.reasoningEffort,'low');
  assert.equal(e.getState('test').config.settle.model,'test-model');
  assert.equal(e.requests.filter(r=>r.model==='world-news').length,1);
  await assert.rejects(e.call('simulationNewsSettings',{gameId:'test',worldNewsRetryInterval:0}),/重试间隔/);
  const before=e.getState('test'),count=e.requests.length;
  const after=await e.call('simulationNewsSettings',{gameId:'test',worldNewsEnabled:true,worldNewsInterval:6,worldNewsRetryInterval:4});
  assert.equal(after.simulation.settings.worldNewsRetryInterval,4);assert.equal(after.simulation.settings.worldNewsInterval,6);
  assert.equal(e.requests.length,count);assert.deepEqual(clone(after.simulation.news),clone(before.simulation.news));
  assert.deepEqual(clone(after.simulation.management),clone(before.simulation.management));
  assert.deepEqual(clone(after.transcript.at(-1).diffs.at(-1).path),['simulation','settings']);
});
test('截断、只有思考、工具失败均不误用思考内容或同轮重发，旧闻不变',async t=>{
  let finish='max-tokens';
  const e=await createHarness({stream:()=> (async function*(){
    if(finish==='error')throw Error('tool not supported');
    yield {type:'reasoning-delta',index:0,text:JSON.stringify(news())};
    yield {type:'finish',reason:{kind:finish}};
  })()});t.after(e.cleanup);
  const s=e.api.defaultState();s.gameId='test';s.phase='play';s.config.settle={provider:'test',model:'settle-only'};
  s.config.reasoning={settle:'medium'};s.transcript=[{role:'assistant',seq:0,body:'开局。',diffs:[]}];
  s.simulation=updateSimulationSettings(createSimulation(),{settings:{worldNewsEnabled:true}});
  s.simulation.news.items=news().news;e.seed('test',s);
  for(const [kind,match] of [['max-tokens',/截断/],['stop',/只返回思考/],['error',/tool not supported/]]){
    finish=kind;const before=e.requests.length;
    const r=await e.call('simulationRefresh',{gameId:'test',kind:'news'});
    assert.match(r.simulation.news.error,match);assert.deepEqual(clone(r.simulation.news.items),news().news);
    assert.equal(e.requests.length,before+1);assert.equal(e.requests.at(-1).reasoningEffort,'medium');
  }
});
