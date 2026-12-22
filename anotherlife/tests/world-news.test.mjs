import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {cleanNewsContent,NEWS_RULES,NEWS_TARGET} from '../lib/news-text.mjs';
import {applyBackgroundResult,createSimulation,updateSimulationSettings,SIMULATION_BACKGROUND_TOOL,simulationBasis} from '../lib/generic-simulation.mjs';
import {createGenericViews} from '../lib/generic-client.js';
const rumor=i=>({origin:'real',kind:'rumor',time:'2024年10月'+(i+1)+'日',content:'第'+i+'地：' + '圈内传出某男演员与同组女演员私下往来的消息，双方均未回应。'});
const event=i=>({origin:'real',kind:'event',time:'2024年10月'+(i+1)+'日',content:'第'+i+'地：' + '国庆假期正式开始，多地景区迎来客流高峰。'});
const state=()=>({world:{世界观类型:'现代',时代与年份:'2024年'},transcript:[{role:'assistant',seq:3,textVersion:'v1',body:'正文'}],simulation:{profile:{id:'modern',description:''}}});
const sim=()=>updateSimulationSettings(createSimulation(),{settings:{worldNewsEnabled:true}});
const tasks=(st,sm)=>({news:true,units:[],basis:simulationBasis(st,sm)});
const walk=(n,out=[])=>{if(Array.isArray(n))n.forEach(x=>walk(x,out));else if(n&&typeof n==='object'){out.push(n);walk(n.kids||[],out);}return out;};
const words=n=>typeof n==='string'?n:Array.isArray(n)?n.map(words).join(''):n&&typeof n==='object'&&n.type!=='style'?words(n.kids||[]):'';
function mount(props){
 const hooks=[];let index=0;
 const React={createElement:(type,p,...kids)=>({type,props:p||{},kids}),useState(init){const i=index++;if(!(i in hooks))hooks[i]=typeof init==='function'?init():init;return[hooks[i],v=>{hooks[i]=typeof v==='function'?v(hooks[i]):v;}];},useRef(init){const i=index++;if(!(i in hooks))hooks[i]={current:init};return hooks[i];},useEffect(){}};
 const {GenericPanel}=createGenericViews(React);
 index=0;return GenericPanel(props);
}
const key=JSON.stringify(['现代','','modern','']);
const oldItems=[{id:'n1',kind:'rumor',title:'行业传闻',time:'2026-01-01 09:03:00',region:'上海 影视广告行业',source:'模拟行业传闻，未经独立核实',content:'模拟影视行业交流圈出现未经核实的说法：有品牌可能在元旦后接洽演员。目前没有证据表明罗伊收到邀约；此消息不构成合同、排期或收入。',worldKey:key},{id:'n2',origin:'real',kind:'event',title:'国庆',time:'2024年10月1日',content:'国庆假期正式开始。',worldKey:key}];
test('只删机制免责，不把未核实或无证据的消息洗成实锤',()=>{assert.equal(cleanNewsContent(oldItems[0].content).includes('未经核实'),true);assert.equal(cleanNewsContent('有品牌接洽演员的消息未经独立核实。'),'有品牌接洽演员的消息未经独立核实。');assert.ok(cleanNewsContent(oldItems[0].content).includes('没有证据'));assert.ok(!cleanNewsContent(oldItems[0].content).includes('不构成'));assert.equal(cleanNewsContent('有品牌可能在元旦后接洽演员拍摄新春主题短片。'),'有品牌可能在元旦后接洽演员拍摄新春主题短片。');assert.equal(cleanNewsContent('国庆假期正式开始，多地景区迎来客流高峰。'),'国庆假期正式开始，多地景区迎来客流高峰。');});
test('新版出刊要求分层热榜和世界大事，声明追更与来源字段',()=>{
 assert.deepEqual(NEWS_TARGET,{rumor:15,event:8});assert.match(NEWS_RULES,/传闻15～20条，大事8～10条/);
 assert.match(NEWS_RULES,/不写来源、地区、确认状态/);assert.match(NEWS_RULES,/传闻就是传闻/);
 const schema=SIMULATION_BACKGROUND_TOOL.parameters.properties.news;assert.equal(schema.minItems,0);assert.deepEqual(schema.items.properties.origin.enum,['real']);
 const fields=['content','heat','kind','origin','previousId','time','title','topic'];
 assert.deepEqual(Object.keys(schema.items.properties).sort(),fields);assert.deepEqual(schema.items.required.slice().sort(),fields);assert.equal(schema.items.additionalProperties,false);
});
test('有现实来源的无标题稿，传闻与大事各5条正常接受',()=>{const s=state(),m=sim(),result={news:[...Array.from({length:5},(_,i)=>rumor(i)),...Array.from({length:5},(_,i)=>event(i))]};const out=applyBackgroundResult(s,m,tasks(s,m),result,4);const items=out.simulation.news.items;assert.equal(items.length,10);assert.equal(items.filter(x=>x.kind==='rumor').length,5);assert.equal(items.filter(x=>x.kind==='event').length,5);for(const it of items){assert.equal(Object.hasOwn(it,'region'),false);assert.equal(Object.hasOwn(it,'source'),false);assert.equal(Object.hasOwn(it,'title'),false);assert.ok(it.time&&it.content);}});
test('数量低于目标时每类有效3条仍可独立更新',()=>{
  for(const [a,b] of [[4,6],[3,5],[5,3]]){
    const s=state(),m=sim();const out=applyBackgroundResult(s,m,tasks(s,m),{news:[...Array.from({length:a},(_,i)=>rumor(i)),...Array.from({length:b},(_,i)=>event(i))]},4);
    assert.equal(out.simulation.news.items.length,a+b);assert.equal(out.simulation.news.error,'');
  }
});
test('旧记录缺少来源时不冒充真实，标明现实来源的旧大事照常阅读',()=>{const st={gameId:'g',world:{世界观类型:'现代'},transcript:[],simulation:{enabled:true,settings:{worldNewsEnabled:true},profile:{id:'modern',description:''},news:{items:oldItems}}};const hk=[];let idx=0;const React={createElement:(t,p,...k)=>({type:t,props:p||{},kids:k}),useState(init){const i=idx++;if(!(i in hk))hk[i]=typeof init==='function'?init():init;return[hk[i],v=>{hk[i]=typeof v==='function'?v(hk[i]):v;}];},useRef(init){const i=idx++;if(!(i in hk))hk[i]={current:init};return hk[i];},useEffect(){}};const {GenericPanel}=createGenericViews(React);const render=()=>{idx=0;return GenericPanel({state:st,mode:'world',onCall:async()=>st,onStage:()=>{}});};let tree=render();assert.ok(walk(tree).some(n=>n.props.className==='sim-news-shell'));const 传闻文本=words(tree);assert.doesNotMatch(传闻文本,/上海 影视广告行业|模拟行业传闻|行业传闻|不构成/);assert.doesNotMatch(传闻文本,/未经核实|没有证据/);assert.equal(walk(tree).filter(n=>n.props.className==='sim-news-item').length,0);const 大事=walk(tree).find(n=>n.props.className==='sim-news-tab'&&words(n).startsWith('大事'));大事.props.onClick();tree=render();const 文本=words(tree);assert.match(文本,/2024年10月1日/);assert.match(文本,/国庆假期正式开始。/);assert.equal(walk(tree).filter(n=>n.props.className==='sim-news-item').length,1);});
test('样式是主题卡片、序号与窄屏适配，不再使用默认大标题卡',()=>{const src=fs.readFileSync(new URL('../client.js',import.meta.url),'utf8');assert.match(src,/const NEWS_CSS=/);assert.match(src,/\.sim-news-item\{/);assert.match(src,/\.sim-news-idx\{/);assert.match(src,/@media\(max-width:650px\)/);assert.match(src,/sim-news-tabs/);assert.doesNotMatch(src,/row\('地区',x\.region\)/);});
