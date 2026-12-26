import test from 'node:test';
import assert from 'node:assert/strict';
import {createHarness,clone} from './harness.mjs';
import {createSimulation,updateSimulationSettings} from '../lib/generic-simulation.mjs';
import {splitTurnNews,turnGameArgs} from '../lib/turn-news.mjs';
import {news} from './simulation-fixtures.mjs';

const story='你打开门，发现门外停着一辆自行车。';
const quote='市文化馆通过官方网站公开宣布本市所有展览向社会免费开放。';
const stamp='仅限本期报纸的测试字样';
const report=()=>({news:news().map((x,i)=>({...x,content:(x.kind==='rumor'?stamp:'公开大事')+x.content,title:'测试标题'+i,topic:i===0?'行业内幕':'旧标签'}))});
const tagged=x=>'<world_news>'+JSON.stringify(x)+'</world_news>';
const has=(o,name)=>o.tools?.some(t=>t.name===name);
async function* answer(text,tool=false,kind='stop'){
  yield tool ? {type:'tool-call-delta',id:'g',index:0,name:'game',argumentsDelta:text} : {type:'text-delta',index:0,text};
  yield {type:'finish',reason:{kind}};
}
async function rig(t,make,{tool=true,interval=1,budget=12000}={}){
  const e=await createHarness({stream:o=>{
    if(has(o,'game')||o.system?.includes('【本轮附刊·世界动态】'))return make(o);
    return answer(has(o,'emit_state_update')?'{"summary":"走出门。"}':'{}');
  }});t.after(e.cleanup);
  const s=e.api.defaultState();s.gameId='test';s.phase='play';s.world.世界观类型='现代';s.world.当前日期时间='2026年1月1日';
  s.protagonist.姓名='样本主角';s.npcs=[];s.config.toolMode=tool;s.config.tokens={story:budget,news:8000};
  s.config.settle={provider:'test',model:'settle-only'};s.config.news={provider:'test',model:'news-only'};
  s.simulation=updateSimulationSettings(createSimulation(),{settings:{worldNewsEnabled:true,worldNewsInterval:interval}});
  s.simulation.setupReady=true;s.story.current_message_index=1;
  s.transcript=[{role:'assistant',seq:0,textVersion:'v0',body:'窗外一片安静。',diffs:[]}];e.seed('test',s);
  return {e,step:async()=>{
    const n=e.requests.length;
    await e.call('generateStory',{gameId:'test',input:'推门出去。'});
    const calls=e.requests.slice(n);
    assert.ok(!calls.some(o=>o.model==='news-only'||has(o,'emit_simulation_background')));
    assert.equal(calls.filter(o=>has(o,'game')||o.system?.includes('【本轮附刊·世界动态】')).length,1);
    const state=e.getState('test');
    return {state,entry:state.transcript.at(-1),paper:state.simulation.news,calls};
  }};
}

test('只在到期轮扩展同一 game 请求；无重复前情，不污染下一轮或结算，预算有界',async t=>{
  const {step}=await rig(t,o=>answer(JSON.stringify({game_content:story,...(o.tools[0].parameters.properties.news?report():{})}),true),{interval:2,budget:60000});
  for(let i=1;i<=4;i++){
    const {calls,entry,state}=await step(),due=i%2===0;
    const req=calls.find(o=>has(o,'game')),schema=req.tools[0].parameters;
    assert.equal(req.tools.length,1);assert.equal(req.maxTokens,due?65536:60000);
    assert.equal(req.system.includes('【本轮附刊·世界动态】'),due);
    assert.equal(!!schema.properties.news,due);assert.equal(!!schema.properties.storyNews,due);
    assert.equal(schema.required.includes('news'),due);assert.equal(entry.body,story);
    assert.ok(!state.transcript.at(-2).body.includes('附刊'));
    assert.ok(!req.system.includes(stamp+'第0区：本地有人提议'));
    assert.equal(req.system.includes('测试标题0'),i===4);
    assert.equal(req.system.includes('四类等权'),due);
    assert.equal(req.system.includes('"行业内幕":1'),i===4);
    assert.ok(calls.some(o=>has(o,'emit_state_update')));
    for(const o of calls.filter(o=>!has(o,'game')))assert.doesNotMatch(JSON.stringify(o),/本轮附刊|仅限本期报纸的测试字样|测试标题0|recentMix/);
    if(i===2){assert.equal(req.system.split(story).length,2);assert.match(req.system,/"storySources":\[0,1,2\]/);}
  }
});

test('附刊引用本轮最终正文并绑定版本；拒绝错引和普通栏主角，随轮撤回',async t=>{
  const x={kind:'event',time:'2026年1月1日',content:quote,sourceSeq:1,sourceEvidence:quote,audience:'public',publicChannel:'官方网站',newsValue:'publicImpact'};
  const data=report();data.news[0].content='样本主角被传私下签了协议。';
  const {e,step}=await rig(t,()=>answer(JSON.stringify({game_content:story+quote,...data,storyNews:[x,{...x,sourceSeq:0,content:'错误轮次的新闻不应通过。'},{...x,audience:'mixed',content:'混入私密信息不应刊出。'}]}),true));
  const {paper,entry}=await step();assert.equal(paper.items.length,10);
  const item=paper.items.find(x=>x.origin==='story');assert.equal(item.evidenceVersion,entry.textVersion);assert.equal(item.evidenceSeq,1);assert.equal(item.content,quote);
  assert.doesNotMatch(JSON.stringify(paper.items),/样本主角|错误轮次|混入私密/);
  await e.call('deleteFrom',{gameId:'test',seq:1});assert.equal(e.getState('test').simulation.news.items.length,0);
});

for(const mode of ['普通文本','误入正文参数','可见JSON'])test(mode+'：正文和选项不含报纸或标记，新闻不作为模型结算依据',async t=>{
  const body=story+'\n[行动选项]\n[稳健路线] 去车站';
  const {step}=await rig(t,()=>mode==='普通文本'?answer(body+'\n'+tagged(report())):mode==='可见JSON'?answer(JSON.stringify({game_content:story,options:['[稳健路线] 去车站'],think:'保留笔记',...report()})):answer(JSON.stringify({game_content:body+'\n'+tagged(report())}),true),{tool:mode!=='普通文本'});
  const {paper,entry,calls}=await step();assert.equal(paper.items.length,10);assert.equal(entry.body,story);assert.match(JSON.stringify(entry.options),/去车站/);
  assert.match(calls.find(o=>o.system?.includes('【本轮附刊·世界动态】')).system,/传闻8～12条[\s\S]+四类等权/);
  if(mode==='可见JSON')assert.equal(entry.think,'保留笔记');
  assert.doesNotMatch(JSON.stringify(calls.find(o=>has(o,'emit_state_update'))),/world_news|仅限本期报纸/);
});

test('新闻尾部损坏按失败间隔保留旧报，不补请求；截断或停止不消耗轮数',async t=>{
  let kind='stop',bad=false;
  const {step}=await rig(t,()=>answer(bad?JSON.stringify({game_content:story}).slice(0,-1)+',"news":[{"content":"损坏':JSON.stringify({game_content:story,...report()}),true,kind));
  const first=clone((await step()).paper);bad=true;
  for(kind of ['max-tokens','stopped']){
    const {paper,entry}=await step();assert.equal(entry.simulationTurnComplete,false);assert.equal(entry.body,story);assert.deepEqual(clone(paper),first);
  }
  kind='stop';const {entry,paper}=await step();assert.equal(entry.body,story);assert.equal(paper.lastAttemptTurn,2);assert.match(paper.error,/新闻列表/);assert.deepEqual(clone(paper.items),first.items);
});

test('附刊尾部不闭合、漏标签和裸稿不冒充正文',()=>{
  assert.equal(splitTurnNews(story+'\n<world_news>{"news":').text,story);
  assert.equal(splitTurnNews(story+'\n'+JSON.stringify(report())).text,story);
  assert.equal(splitTurnNews(JSON.stringify(report())).text,'');
  assert.deepEqual(turnGameArgs('{"game_content":"未闭合'),{});
});
