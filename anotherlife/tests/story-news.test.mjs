import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeStoryNews, newsGenerationRules, newsRequestContext, NEWS_RULES } from '../lib/news-text.mjs';
import { applyBackgroundResult, createSimulation, simulationBasis, SIMULATION_BACKGROUND_TOOL } from '../lib/generic-simulation.mjs';

const body='某八卦账号曝光罗伊与田曦薇签署的协议，相关截图已经公开，双方暂未回应。';
const state=()=>({world:{世界观类型:'现代',当前日期时间:'2023年11月17日'},protagonist:{姓名:'罗伊'},npcs:[{姓名:'田曦薇'}],transcript:[{role:'assistant',seq:1,textVersion:'v1',body}],simulation:{...createSimulation(),news:{...createSimulation().news,storyScanSeq:0}}});
const globals=()=>[...Array.from({length:5},(_,i)=>({origin:'real',kind:'rumor',time:'2023年11月',content:'其他公众人物的新传闻'+i})),...Array.from({length:5},(_,i)=>({origin:'real',kind:'event',time:'2023年11月',content:'公开大事'+i}))];
const story=(overrides={})=>({kind:'rumor',time:'2023年11月17日',content:'有账号称罗伊与田曦薇的协议已经曝光，双方暂未回应。',sourceSeq:1,sourceEvidence:body,audience:'public',newsValue:'entertainment',publicChannel:'某八卦账号',...overrides});

test('公开剧情必须有正文证据，未提及曝光和角色名旁路均被过滤',()=>{
 const s=state(),valid=mergeStoryNews(s,{news:globals(),storyNews:[story()]});assert.equal(valid.news.length,11);assert.match(valid.news.at(-1).content,/协议已经曝光/);
 const invalid=mergeStoryNews(s,{news:globals(),storyNews:[story({sourceEvidence:'某八卦账号刊登正文从未提到的曝光原文。'})]});assert.equal(invalid.news.length,10);
 const bypass=mergeStoryNews(s,{news:[{origin:'real',kind:'rumor',time:'2023年11月',content:'罗伊被传私下签署协议。'},...globals()],storyNews:[]});assert.equal(bypass.news.length,10);assert.ok(!bypass.news.some(x=>x.content.includes('罗伊')));
});

test('没有公开剧情时storySources为空，成功后不重复扫描旧曝光',()=>{
 const s=state(),request=newsRequestContext(s,3);assert.equal(request.storySources.length,1);assert.equal(request.storySources[0].seq,1);
 const m=createSimulation(),tasks={news:true,units:[],basis:simulationBasis(s,m)},applied=applyBackgroundResult(s,m,tasks,{news:globals()},3);
 assert.equal(applied.simulation.news.storyScanSeq,1);s.simulation=applied.simulation;assert.equal(newsRequestContext(s,4).storySources.length,0);
});

test('规则禁止主动曝光，storyNews可选且最多三条',()=>{
 const rules=newsGenerationRules(NEWS_RULES);assert.match(rules,/不得为凑数主动曝光/);assert.match(rules,/不等于公开曝光/);assert.match(rules,/sourceEvidence/);
 const schema=SIMULATION_BACKGROUND_TOOL.parameters.properties.storyNews;assert.equal(schema.maxItems,3);assert.equal(schema.items.additionalProperties,false);assert.ok(schema.items.required.includes('sourceEvidence'));
});

test('群内回复、反向泄露、日常琐事和无渠道声明不出刊；同一话题后来公开报道只取报道部分',()=>{
 const s=state();
 const group='校方在家长群内回复大家，已收到调剂志愿，未提及私下的决定。';
 const routine='校长在个人公开账号上说自己吃了两个包子。';
 const release='市教育局通过官方通告宣布全市调整入学政策，受影响的家庭可重新填报。';
 s.transcript[0].body=group+routine+release;
 const item=story({kind:'event',sourceEvidence:release,publicChannel:'官方通告',newsValue:'publicImpact',content:'市教育局公布入学政策调整，家长群涉及的家庭可重新填报。'});
 const submitted=[
   {...item,sourceEvidence:group,publicChannel:'家长群',audience:'limited',content:group},
   {...item,sourceEvidence:group,publicChannel:'官方通告',content:group},
   {...item,audience:'mixed',content:release+'他没有透露自己的选择。'},
   {...item,sourceEvidence:routine,publicChannel:'个人公开账号',newsValue:'routine',content:routine},
   {...item,newsValue:'entertainment'}, {...item,audience:'private'}, {...item,audience:'unknown'},
   {...item,newsValue:'unknown'}, {...item,publicChannel:''}, {...item,sourceSeq:false},
   {kind:'event',time:item.time,sourceEvidence:group,content:group,sourceSeq:1}, item
 ];
 const result=mergeStoryNews(s,{news:globals(),storyNews:submitted});
 assert.equal(result.news.length,11);
 assert.deepEqual(result.news.at(-1),{kind:'event',time:item.time,content:item.content,origin:'story',evidenceSeq:1,evidenceVersion:'v1'});
 assert.doesNotMatch(JSON.stringify(result.news),/私下的决定|没有透露|两个包子|publicChannel|sourceEvidence/);
});

test('新闻工具和普通 JSON 指令都要求整条信息可公开、渠道在原文内且有报道价值',()=>{
 const schema=SIMULATION_BACKGROUND_TOOL.parameters.properties.storyNews.items;
 const rules=newsGenerationRules('旧模板');
 for(const key of ['audience','newsValue','publicChannel']){
   assert.ok(schema.required.includes(key)&&schema.properties[key]);assert.ok(rules.includes(key));
   assert.equal(mergeStoryNews(state(),{storyNews:[story({[key]:undefined})]}).news.length,0);
 }
 for(const term of ['群内多人知情不等于社会公开','换成同等知名度','反向披露','只据后来的公开片段','每一项事实'])assert.ok(rules.includes(term),term);
});
