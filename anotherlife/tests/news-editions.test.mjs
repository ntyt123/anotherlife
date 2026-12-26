import test from 'node:test';
import assert from 'node:assert/strict';
import {createHarness,clone} from './harness.mjs';
import {createGenericViews} from '../lib/generic-client.js';
import {createSimulation,applyBackgroundResult,simulationBasis,simulationContext,diffSimulation} from '../lib/generic-simulation.mjs';
import {mergeStoryNews,newsRequestContext,newsGenerationRules} from '../lib/news-text.mjs';

const base=()=>({gameId:'test',phase:'play',protagonist:{姓名:'林小南'},npcs:[{姓名:'徐海'}],world:{世界观类型:'现代',时代与年份:'2023',当前日期时间:'2023年5月'},simulation:{...createSimulation(),enabled:true},transcript:[{role:'assistant',body:'林小南关上窗，翻开杂志。',seq:1,textVersion:'v1',diffs:[]}]});
const edition=(k,r=16,e=9)=>({news:Array.from({length:r+e},(_,i)=>({kind:i<r?'rumor':'event',title:(i<r?'搭档同台':'博物馆开放')+k+'版'+i,time:'2023年5月',topic:i<r?'名利场':'文化',heat:i<3?'爆':i<9?'热':'新',origin:'real',previousId:'',content:(i<r?'台上两人各坐一边，台下联名注册了新公司。':'市文化局发布了新一批开放名单。')+k+'期第'+i+'则'}))});
function next(s,result){const sim=s.simulation;return applyBackgroundResult(s,sim,{news:true,units:[],basis:simulationBasis(s,sim)},mergeStoryNews(s,result),s.transcript.length).simulation;}
function publish(s,result){s.simulation=next(s,result);return s.simulation.news;}
const walk=x=>Array.isArray(x)?x.flatMap(walk):x&&typeof x==='object'?[x,...walk(x.kids)]:[];
const text=x=>Array.isArray(x)?x.map(text).join(''):x&&typeof x==='object'?x.type==='style'?'':text(x.kids):String(x??'');
function reader(s){
 const hooks=[];let i=0;
 const React={createElement:(type,props,...kids)=>({type,props:props||{},kids}),useEffect(){},useState(init){const j=i++;if(!(j in hooks))hooks[j]=typeof init==='function'?init():init;return[hooks[j],v=>{hooks[j]=typeof v==='function'?v(hooks[j]):v}];},useRef(init){const j=i++;return hooks[j]??={current:init}}};
 const {GenericPanel,WorldNewsNotice}=createGenericViews(React);
 const render=()=>{i=0;return GenericPanel({state:s,mode:'world',onCall(){assert.fail('翻报纸不得调用宿主')}})};
 const select=number=>walk(render()).find(x=>x.props['aria-label']==='选择报纸期次').props.onChange({target:{value:String(number)}});
 return {render,select,paper:()=>WorldNewsNotice({state:s,entry:s.transcript.at(-1)})};
}

test('新闻模板仍支持自定义风格，要求娱乐热榜、现实与剧情两类来源、连续选题和事实边界',()=>{
 const rules=newsGenerationRules('自定义句子');for(const term of ['自定义句子','头条','后续','只允许real','未回应','previousId','8～12','8～10','300～600','150～300','50～150','最多3条'])assert.ok(rules.includes(term),term);
});

test('旧模板更新出刊目标和篇幅，保留玩家补充及来源约束',()=>{
 const rules=newsGenerationRules('【世界动态·当期出刊】news目标：传闻15～20条，大事8～10条。头条有来龙去脉可写180～300字。自定义：短标题。');
 assert.doesNotMatch(rules,/15～20|180～300/);assert.match(rules,/短标题。/);assert.match(rules,/四类等权/);assert.match(rules,/禁止杜撰信源/);
});

test('四类标签混排可读，近期计数只取可见现实传闻，不用旧标签、重复条目或剧情补数',()=>{
 const s=base(),result=edition(1,8,8),topics=['娱乐圈吃瓜','行业内幕','明星趣闻','考古扒皮'];
 result.news.forEach((x,i)=>{x.topic=topics[i%4]});
 const paper=publish(s,result),before=clone(s);
 assert.deepEqual(newsRequestContext(s,1).recentMix,{'娱乐圈吃瓜':2,'行业内幕':2,'明星趣闻':2,'考古扒皮':2});
 for(const label of topics)assert.ok(text(reader(s).paper()).includes(label));
 assert.deepEqual(s,before);
 const first=paper.items[0];paper.items.push({...first},{...first,id:'story',origin:'story',evidenceSeq:1},{...first,id:'older',topic:'旧标签'}, {...first,id:'invalid',sourceTextVersion:'v2'});
 paper.items[3].topic='名利场';assert.deepEqual(newsRequestContext(s,1).recentMix,{'娱乐圈吃瓜':2,'行业内幕':2,'明星趣闻':2,'考古扒皮':1});
 s.transcript[0].excludeFromContext=true;assert.deepEqual(Object.values(newsRequestContext(s,1).recentMix),[0,0,0,0]);
});

test('25条出刊；重复、虚构大事、标题或题材绕过和虚假剧情证据不入栏',()=>{
 const s=base(),result=edition(1),first=result.news[0];
 result.news.push({...first,title:'换汤不换药',content:first.content+'！'},{...first,title:'徐海深夜出门'},{...first,topic:'林小南'},{...first,kind:'event',origin:'fiction',title:'不应进入大事',content:'这是虚构人物的传闻。'});
 result.storyNews=[{...first,sourceSeq:1,sourceEvidence:'未见于故事的虚假公开证据绝不能通过'}];
 const n=publish(s,result);assert.equal(n.items.length,25);assert.deepEqual(n.stats,{submitted:30,filtered:5,duplicates:1,adopted:25});
 const ctx=simulationContext(s,s.simulation);assert.doesNotMatch(ctx,/同台|联名注册/);assert.match(ctx,/文化局/);
 const ui=reader(s);assert.match(text(ui.render()),/娱乐热榜 · 16大事 · 9/);assert.match(text(ui.paper()),/头条爆现实线 · 传闻名利场/);
 assert.equal(walk(ui.paper()).filter(x=>x.type==='li').length,25);assert.equal(walk(ui.render()).filter(x=>x.props.className==='sim-news-copy lead').length,3);
});

test('同轮刷新：新鲜后续可展开前情，重复旧稿不过栏，沿用大事不冒充新报纸',()=>{
 const s=base(),a=edition(1),prior=publish(s,a).items[0],b=edition(2,5,0);
 Object.assign(b.news[0],{heat:'后续',previousId:prior.id,title:'第二天，联名公司开张'});
 Object.assign(b.news[1],{heat:'后续',previousId:'不存在'});b.news.push({...a.news[0],title:'只改了标题'});
 const n=publish(s,b);assert.equal(n.stats.duplicates,1);assert.equal(n.items[0].previousId,prior.id);assert.equal(n.items[1].heat,'新');
 const before=clone(s),ui=reader(s);assert.match(text(ui.paper()),/追这个瓜 · 往期 1 条/);assert.doesNotMatch(text(ui.paper()),/市文化局/);
 ui.select(1);assert.match(text(ui.render()),/搭档同台1版0/);assert.doesNotMatch(text(ui.render()),/联名公司开张/);
 walk(ui.render()).find(x=>text(x)==='回到最新').props.onClick();assert.match(text(ui.render()),/联名公司开张/);assert.deepEqual(s,before);
 assert.throws(()=>publish(s,b),/采用0条/);assert.deepEqual(s,before);
});

test('追更只读有限摘要，不沿用剧情证据或排除、重写、跨世界的记录',()=>{
 const s=base(),a=edition(1);const evidence='徐海通过剧组的公开账号发布了定档消息。';s.transcript[0].body=evidence;
 a.storyNews=Array.from({length:4},(_,i)=>({kind:'rumor',time:'2023年5月',sourceSeq:1,sourceEvidence:evidence,audience:'public',newsValue:'entertainment',publicChannel:'公开账号',content:'剧情专用内容'+i}));
 a.news[0].content+='长文'.repeat(45)+'不传整篇正文'+'转折'.repeat(45)+'最后一刻取消发布会';const n=publish(s,a);assert.equal(n.items.filter(x=>x.origin==='story').length,3);
 let topics=newsRequestContext(s,1).recentTopics;assert.equal(topics.length,25);assert.match(topics[0].brief,/最后一刻取消发布会/);assert.doesNotMatch(JSON.stringify(topics),/不传整篇正文|剧情专用内容|徐海|worldKey|evidence/);
 s.transcript[0].excludeFromContext=true;assert.deepEqual(newsRequestContext(s,1).recentTopics,[]);assert.ok(reader(s).paper());
 s.transcript[0].excludeFromContext=false;s.transcript[0].textVersion='v2';assert.deepEqual(newsRequestContext(s,1).recentTopics,[]);assert.equal(reader(s).paper(),null);
 s.transcript[0].textVersion='v1';s.world.时代与年份='1910';assert.deepEqual(newsRequestContext(s,1).recentTopics,[]);assert.doesNotMatch(text(reader(s).render()),/搭档同台/);
});

test('十期轮换只写单个槽位；撤销恢复旧报纸、关联与原统计',async t=>{
 const e=await createHarness();t.after(e.cleanup);const s=base();
 for(let i=1;i<=13;i++){
  const before=clone(s.simulation),target=next(s,edition(i)),changes=diffSimulation(s.simulation,target);
  if(i>2){const history=changes.filter(d=>d.path[2]==='history');assert.equal(history.length,1);assert.equal(history[0].path.length,4);}
  e.api.applyDiffs(s,changes);assert.deepEqual(clone(s.simulation),target);e.api.rollbackDiffs(s,changes);assert.deepEqual(clone(s.simulation),before);s.simulation=target;
 }
 assert.deepEqual(Object.values(s.simulation.news.history).map(x=>x.number).sort((a,b)=>a-b),[3,4,5,6,7,8,9,10,11,12]);
 assert.equal(newsRequestContext(s,13).recentTopics.length,42);assert.doesNotMatch(simulationContext(s,s.simulation),/搭档同台|博物馆开放12版/);
 assert.equal(walk(reader(s).render()).filter(x=>x.type==='option').length,11);
});

test('真实宿主模型桩：新闻请求按期一次，使用摘要、正确回读并拒绝自动重发',async t=>{
 let result=edition(1);result.news[0].topic='考古扒皮';
 const e=await createHarness({stream:()=> (async function*(){yield{type:'tool-call-delta',index:0,id:'test',name:'emit_simulation_background',argumentsDelta:JSON.stringify(result)};yield{type:'finish',reason:{kind:'tool-calls'}};})()});t.after(e.cleanup);
 const s=Object.assign(e.api.defaultState(),base());s.config.toolMode=true;s.config.settle={provider:'test',model:'test-model'};s.story.current_message_index=2;e.seed('test',s);
 const run=()=>e.call('simulationRefresh',{gameId:'test',kind:'news'});const first=await run();assert.equal(first.simulation.news.items.length,25);
 const schema=e.requests[0].tools.find(x=>x.name==='emit_simulation_background').parameters.properties.news;
 assert.deepEqual(clone(schema.items.properties.origin.enum),['real']);assert.equal(schema.minItems,0);
 assert.doesNotMatch(e.requests[0].system,/origin=fiction|纯虚构圈|real\/fiction/);
 result=edition(2);result.news[0].previousId=first.simulation.news.items[0].id;const second=await run();assert.equal(second.simulation.news.number,2);
 const payload=JSON.parse(e.requests[1].messages[0].content[0].text);assert.equal(payload.recentTopics.length,25);assert.equal(payload.recentMix['考古扒皮'],1);assert.equal(e.requests[1].maxTokens,20000);
 const saved=clone(second.simulation.news.history);result={news:[]};const failed=await run();assert.equal(failed.simulation.news.number,2);assert.deepEqual(clone(e.getState('test').simulation.news.history),saved);assert.equal(e.requests.length,3);
});

test('旧版无来源新闻留档但不展示、不充当追更素材，新稿不允许沿用虚构编号转成真人',()=>{
 const s=base();s.simulation.news.items=[{time:'2023年5月',kind:'rumor',content:'旧报纸保留样本'}];
 const n=publish(s,edition(1));n.items[0].origin='fiction';n.items[0].title='被淘汰的稿件';
 const ui=reader(s);assert.match(n.history.p0.items[0].content,/旧报纸保留样本/);
 assert.doesNotMatch(text(ui.render())+text(ui.paper()),/旧报纸保留样本|被淘汰的稿件|虚构圈/);
 assert.doesNotMatch(JSON.stringify(newsRequestContext(s,2).recentTopics),/旧报纸保留样本|被淘汰的稿件/);
 const b=edition(2);Object.assign(b.news[0],{origin:'real',previousId:n.items[0].id});b.news[1].title='林 小 南';
 const second=publish(s,b);assert.equal(second.stats.filtered,2);assert.equal(second.items.length,23);
 ui.select(1);assert.doesNotMatch(text(ui.render()),/被淘汰的稿件/);assert.match(text(ui.render()),/搭档同台1版1/);
});

test('证据轮早于出刊轮，证据排除只影响生成，重写还隐藏报纸中失效的剧情条目',()=>{
 const s=base(),a=edition(1),source=s.transcript[0];source.body='林小南在发布会上公开宣布了新片的片名。';
 s.transcript.push({role:'assistant',seq:2,textVersion:'v2',body:'随后大家散场。'});
 a.storyNews=[{time:'2023年5月',kind:'event',content:'林小南已公开片名。',sourceSeq:1,sourceEvidence:source.body,audience:'public',newsValue:'publicImpact',publicChannel:'发布会'}];
 publish(s,a);const ui=reader(s);assert.match(text(ui.paper()),/林小南已公开片名/);source.excludeFromContext=true;
 assert.doesNotMatch(simulationContext(s,s.simulation),/林小南已公开片名/);assert.match(text(ui.paper()),/林小南已公开片名/);
 source.textVersion='edited';assert.doesNotMatch(text(ui.paper()),/林小南已公开片名/);assert.match(text(ui.paper()),/市文化局/);
});

test('新稿拒绝虚构、无来源及冒充剧情；只有一条经核对的剧情也能单独刊出',()=>{
 const s=base(),source=s.transcript[0];source.body='林小南在发布会上公开宣布了新片的片名。';
 const story={kind:'event',time:'2023年5月',content:'林小南已公开片名。',sourceSeq:1,sourceEvidence:source.body,audience:'public',newsValue:'publicImpact',publicChannel:'发布会'};
 const mixed=edition(1,5,0);mixed.news.forEach((x,i)=>x.origin=['fiction','story',undefined,'','virtual'][i]);
 assert.throws(()=>publish(s,mixed),/采用0条/);
 const n=publish(s,{...mixed,storyNews:[story]});assert.equal(n.items.length,1);assert.equal(n.stats.filtered,5);assert.equal(n.items[0].origin,'story');
 assert.match(text(reader(s).paper()),/本局公开.*林小南已公开片名/);assert.deepEqual(newsRequestContext(s,1).recentTopics,[]);
 const rules=newsGenerationRules('自定义风格\n游戏虚构线 origin=fiction：用纯虚构圈内故事补稿。');
 assert.match(rules,/自定义风格/);assert.doesNotMatch(rules,/纯虚构圈|origin=fiction/);assert.match(rules,/禁止杜撰信源/);
});

test('旧虚构稿既不作为现实大事进入上下文，也不在部分刷新后重现',()=>{
 const s=base(),n=publish(s,edition(1));for(const x of n.items){x.origin='fiction';x.content='旧虚构稿'+x.id;}
 const before=clone(s);assert.equal(reader(s).paper(),null);assert.doesNotMatch(simulationContext(s,s.simulation),/旧虚构稿/);
 assert.deepEqual(newsRequestContext(s,2).recentTopics,[]);assert.deepEqual(s,before);
 const next=publish(s,edition(2,0,5));assert.equal(next.history.p1.items.length,25);
 assert.doesNotMatch(text(reader(s).render())+text(reader(s).paper()),/旧虚构稿|虚构圈/);
});
