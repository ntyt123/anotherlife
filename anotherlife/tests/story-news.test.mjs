import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeStoryNews, newsGenerationRules, newsRequestContext, NEWS_RULES } from '../lib/news-text.mjs';
import { applyBackgroundResult, createSimulation, simulationBasis, SIMULATION_BACKGROUND_TOOL } from '../lib/generic-simulation.mjs';

const body='某八卦账号曝光罗伊与田曦薇签署的协议，相关截图已经公开，双方暂未回应。';
const state=()=>({world:{世界观类型:'现代',当前日期时间:'2023年11月17日'},protagonist:{姓名:'罗伊'},npcs:[{姓名:'田曦薇'}],transcript:[{role:'assistant',seq:1,textVersion:'v1',body}],simulation:{...createSimulation(),news:{...createSimulation().news,storyScanSeq:0}}});
const globals=()=>[...Array.from({length:5},(_,i)=>({origin:'real',kind:'rumor',time:'2023年11月',content:'其他公众人物的新传闻'+i})),...Array.from({length:5},(_,i)=>({origin:'real',kind:'event',time:'2023年11月',content:'公开大事'+i}))];
const story=(overrides={})=>({kind:'rumor',time:'2023年11月17日',content:'有账号称罗伊与田曦薇的协议已经曝光，双方暂未回应。',sourceSeq:1,sourceEvidence:'某八卦账号曝光罗伊与田曦薇签署的协议',...overrides});

test('公开剧情必须有正文证据，未提及曝光和角色名旁路均被过滤',()=>{
 const s=state(),valid=mergeStoryNews(s,{news:globals(),storyNews:[story()]});assert.equal(valid.news.length,11);assert.match(valid.news.at(-1).content,/协议已经曝光/);
 const invalid=mergeStoryNews(s,{news:globals(),storyNews:[story({sourceEvidence:'正文从未提到的曝光原文。'})]});assert.equal(invalid.news.length,10);
 const bypass=mergeStoryNews(s,{news:[{origin:'real',kind:'rumor',time:'2023年11月',content:'罗伊被传私下签署协议。'},...globals()],storyNews:[]});assert.equal(bypass.news.length,10);assert.ok(!bypass.news.some(x=>x.content.includes('罗伊')));
});

test('没有公开剧情时storySources为空，成功后不重复扫描旧曝光',()=>{
 const s=state(),request=newsRequestContext(s,3);assert.equal(request.storySources.length,1);assert.equal(request.storySources[0].seq,1);
 const m=createSimulation(),tasks={news:true,units:[],basis:simulationBasis(s,m)},applied=applyBackgroundResult(s,m,tasks,{news:globals()},3);
 assert.equal(applied.simulation.news.storyScanSeq,1);s.simulation=applied.simulation;assert.equal(newsRequestContext(s,4).storySources.length,0);
});

test('规则禁止主动曝光，storyNews可选且最多两条',()=>{
 const rules=newsGenerationRules(NEWS_RULES);assert.match(rules,/不得为凑数主动曝光/);assert.match(rules,/不等于公开曝光/);assert.match(rules,/sourceEvidence/);
 const schema=SIMULATION_BACKGROUND_TOOL.parameters.properties.storyNews;assert.equal(schema.maxItems,3);assert.equal(schema.items.additionalProperties,false);assert.ok(schema.items.required.includes('sourceEvidence'));
});
