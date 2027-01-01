import test from 'node:test';
import assert from 'node:assert/strict';
import {createHarness} from './harness.mjs';
import {loadClient} from './client-harness.mjs';
import {intimacyStory} from '../lib/intimacy-story.mjs';
import {storyProfiles} from '../lib/story-profiles.mjs';

// 用不含剧情的标记检验资料是否越界；选择结果是桩，不测试模型判断力。
const gameId='test', cue='场记编号甲', group='【本场当事人的亲密偏好】';
const here=[{id:'npc.0',tier:'现场'},{id:'npc.1',tier:'现场'}];
const scene={actors:['hero','npc.0'],cue};
const normal={ids:['npc.0','npc.1','p.亲密偏好','p.性癖','p.经验','p.敏感点','p.敏感度'],tiers:{'npc.0':'现场','npc.1':'现场'}};
const selected={...normal,intimate:scene};
const render=(s,choice=scene,picked=here)=>intimacyStory(s,cue,picked,choice);
const secret=/手填[甲乙丙]|标签[甲乙丙]|部位[甲乙丙]|程度[甲乙丙]|旧概述[甲乙丙]/u;
const mark=who=>({亲密偏好:'手填'+who,性癖:['标签'+who],敏感点:['部位'+who],敏感度:{['程度'+who]:0},经验:'旧概述'+who});
function data(s) {
  Object.assign(s,{gameId,phase:'play',_revision:5,world:{当前日期时间:'2026年6月8日 10:00',当前地点:'剧院'},
    transcript:[{seq:0,role:'assistant',body:'开场。',diffs:[]}],npcs:[
      {姓名:'秋禾',年龄:25,actorId:'autumn',表性格:'表层乙',里性格:'内层乙',底线:['边界乙'],...mark('乙')},
      {姓名:'雨升',年龄:28,actorId:'rain',...mark('丙')}],relationships:[]});
  Object.assign(s.protagonist,{姓名:'林风',年龄:26,表性格:'表层甲',里性格:'内层甲',...mark('甲')});
  Object.assign(s.config,{storyTools:false,toolMode:false,settle:{provider:'test',model:'test'},baseline:'姓名,亲密偏好,性癖,敏感点,敏感度,经验'});
  s.story.current_message_index=1;return s;
}
async function env(t,opts={}) {
  const e=await createHarness({fetchImpl(){throw Error('offline')},stream:async function*(r){
    const result=r.system.includes('上下文筛选器') ? opts.pick??selected :
      r.system.includes('后台变量结算器') ? {summary:'场记。',sceneNpcs:[],intimacyEvents:[]} : opts.reply??'已收到。';
    yield {type:'text-delta',index:0,text:typeof result==='string'?result:JSON.stringify(result)};
    yield {type:'finish',reason:{kind:'stop'}};
  }});t.after(e.cleanup);const s=data(e.api.defaultState());e.seed(gameId,s);return {e,s};
}
const local=()=>data({protagonist:{},story:{},config:{}});

test('当事人精确到本轮人物；旁观者、旧概述、本人不在场的主角资料不混入',()=>{
  const s=local(),before=JSON.stringify(s),p=render(s);
  for(const mark of ['手填甲','手填乙','标签甲','部位乙','程度乙'])assert.equal(p.split(mark).length,2);
  assert.match(p,/不是动作清单、镜头要求/);assert.doesNotMatch(p,/手填丙|标签丙|部位丙|旧概述|雨升|actorId/);
  const other=render(s,{actors:['npc.1','npc.0'],cue});assert.match(other,/手填丙/);assert.doesNotMatch(other,/林风|手填甲|标签甲/);
  assert.equal(JSON.stringify(s),before);s.npcs.reverse();assert.match(render(s),/手填丙/);assert.doesNotMatch(render(s),/手填乙/);
  s.npcs[0].姓名='新称呼';assert.match(render(s),/新称呼.*手填丙/);
});

test('空白与非文本不带出偏好；旧经验只取明确所选项的唯一标准档位',()=>{
  const s=local();for (const a of [s.protagonist,...s.npcs]) Object.assign(a,{亲密偏好:' \n',性癖:[],敏感点:[],敏感度:{}});
  s.npcs[0].亲密偏好={姓名:'手填乙'};s.npcs[0].经验=['口：生涩','手：熟练','旧概述乙'];
  assert.ok(!render(s).includes(group));assert.doesNotMatch(render(s,{...scene,act:'自定'}),secret);
  const act={...scene,act:'手部性接触'};assert.match(render(s,act),/手：熟练/);assert.doesNotMatch(render(s,act),/生涩|旧概述|手填乙/);
  s.npcs[0].经验.push('手：熟悉');assert.ok(!render(s,act).includes(group));
});

test('年龄冲突、叙事时间未成年、同名别名冲突、档案重号、非现场与假引句均不提供',()=>{
  for (const patch of [{年龄:17},{年龄:''},{生日:'2010-01-01'},{actorId:'rain'},{姓名:'雨升'}]) {
    const s=local();Object.assign(s.npcs[0],patch);assert.equal(render(s),'');
  }
  const s=local();s.npcs[1].别名='秋禾';assert.equal(render(s),'');delete s.npcs[1].别名;
  s.world.叙事时间='2012-03-04';s.protagonist.生日='2000-05-06';assert.equal(render(s),'');delete s.world.叙事时间;
  for(const tier of ['提及','远程',''])assert.equal(render(s,scene,[{id:'npc.0',tier}]),'');
  assert.equal(render(s,{...scene,cue:'另一段'}),'');
});

test('普通恋爱、工作、收尾、兜底、基线和开局全量均在建目录前裁剪；表里性格、底线与技能保留',async t=>{
  const opts={pick:normal},{e,s}=await env(t,opts);s.protagonist.技能=[{名字:'烹饪',经验:12}];
  s.npcs[1].fetishes=['别名甲'];s.protagonist.人物关系=[{姓名:'林木',亲密偏好:'手填丙'}];
  const projection=storyProfiles(s,[]);assert.doesNotMatch(JSON.stringify(projection),secret);
  assert.equal(projection.protagonist.技能[0].经验,12);
  for(const input of ['秋禾打趣林风吃醋了。','秋禾和林风在片场排戏。','到此为止，镜头切回剧院。']){
    const p=await e.api.storySystemPrompt(s,input);assert.doesNotMatch(p,secret);assert.ok(!p.includes(group));
    for(const key of ['表层甲','内层甲','表层乙','内层乙','边界乙'])assert.ok(p.includes(key),key);
  }
  opts.pick='非法返回';assert.doesNotMatch(await e.api.storySystemPrompt(s,'秋禾，第一次排练亲吻。'),secret);
  const all=await e.api.storySystemPrompt(s,'',{all:true});assert.doesNotMatch(all,secret);assert.doesNotMatch(all,/别名甲/);
  assert.doesNotMatch(JSON.stringify(e.requests),secret);assert.equal(e.requests.length,4);
});

test('预览只调用原选材一次；正文模板覆盖与历史开关独立，选材和注入回执不存手填文本',async t=>{
  const {e}=await env(t);await e.call('promptSave',{key:'intimacyStory',text:'自定写法'});
  const before=JSON.stringify(e.getState(gameId)),p=await e.call('previewSystemPrompt',{gameId,input:cue});
  assert.ok(p.ok);assert.equal(e.requests.length,1);assert.doesNotMatch(JSON.stringify(e.requests),secret);
  assert.ok(p.steps.some(x=>x.k==='当事人亲密资料'&&x.on));assert.match(p.text,/自定写法/);
  const [body,notes]=p.text.split(group);assert.doesNotMatch(body,secret);assert.match(notes,/手填甲/);assert.match(notes,/手填乙/);assert.doesNotMatch(notes,/手填丙/);
  assert.doesNotMatch(JSON.stringify(e.api.CONTEXT_BY_GAME.get(gameId)),secret);assert.equal(JSON.stringify(e.getState(gameId)),before);
});

test('结算、神谕路径、策划和补录不读手填值；保留旧私密结算协议',async t=>{
  const opts={},{e,s}=await env(t,opts);s.starting={protagonist:{亲密偏好:'手填甲'}};
  const snapshot=e.api.settleSnapshot(s);assert.doesNotMatch(snapshot,/手填/);assert.match(snapshot,/标签乙/);
  assert.doesNotMatch(await e.api.settleSystemPrompt(s,gameId,'场记。'),/手填|本场当事人的亲密偏好/);
  for(const path of ['protagonist','npcs[0]','starting','starting.protagonist.亲密偏好','starting.protagonist.亲密偏好[0]']){
    const reply=await e.api.runOracleTool(s,'get_state',{path},gameId);assert.doesNotMatch(reply,/手填|^手$/);
  }
  await e.call('planningChat',{gameId,text:'讨论剧院。'});
  opts.reply={敏感点:['新项'],亲密偏好:'代填'};await e.call('refreshSecrets',{gameId,name:'秋禾'});
  assert.ok(e.requests.length>=2);assert.doesNotMatch(JSON.stringify(e.requests),/手填/);
  assert.equal(e.getState(gameId).npcs[0].亲密偏好,'手填乙');assert.deepEqual(e.getState(gameId).npcs[0].敏感点,['新项']);
});

test('结算首选、别名、兼容路径及整行提交都不能覆盖、清除或新增手填偏好',async t=>{
  const {e,s}=await env(t);for(const update of [
    {主角:{亲密偏好:'改写'},角色:[{姓名:'秋禾',亲密偏好:'改写'}]},
    {protagonist:{亲密偏好:''},chars:[{姓名:'秋禾',亲密偏好:'改写',当前状态:'排练中'},{姓名:'新角色',年龄:30,亲密偏好:'新填',身份:'同事'}]},
    {other:[{path:['protagonist'],value:{}},{path:['npcs',0],value:{}},{path:'主角.亲密偏好',value:'改写'}],
      diffs:[{path:['npcs',0,'亲密偏好'],to:'改写'},{path:['protagonist','亲密偏好',0],to:5}]}
  ]){
    const ds=e.api.settleToDiffs(s,update);assert.doesNotMatch(JSON.stringify(ds),/亲密偏好/);e.api.applyDiffs(s,ds);
    assert.equal(s.protagonist.亲密偏好,'手填甲');assert.equal(s.npcs[0].亲密偏好,'手填乙');
  }
  assert.equal(s.npcs[0].当前状态,'排练中');assert.equal(s.npcs[2].亲密偏好,undefined);
});

test('选材漏掉主角底线时单独补回；已选不重复，主角不在场时不借用',()=>{
  const s=local();s.protagonist.底线=['边界甲'];assert.match(render(s),/边界甲/);
  assert.doesNotMatch(render(s,scene,[...here,{id:'p.底线'}]),/边界甲/);
  assert.doesNotMatch(render(s,{actors:['npc.0','npc.1'],cue}),/边界甲/);
  s.protagonist.性癖=[];s.protagonist.fetishes=['旧标签'];assert.match(render(s),/旧标签/);
});

test('经真实请求拼装走正文与重发；仅重写、下一轮日常、检索、结算和历史回执均不复制手填文本',async t=>{
  const opts={reply:'场记。'},{e}=await env(t,opts);
  await e.call('generateStory',{gameId,input:cue});await e.call('regenFrom',{gameId,seq:1});
  const tagged=e.requests.filter(r=>r.system.includes(group));assert.equal(tagged.length,2);
  for (const r of tagged){assert.match(r.system,/手填甲/);assert.match(r.system,/手填乙/);assert.doesNotMatch(r.system,/手填丙/);}
  assert.doesNotMatch(JSON.stringify(e.requests.filter(r=>!tagged.includes(r))),/手填/);
  assert.doesNotMatch(JSON.stringify(e.getState(gameId).transcript),/手填/);
  const n=e.requests.length;await e.call('regenFrom',{gameId,seq:1,rewrite:true});
  opts.pick=normal;await e.call('generateStory',{gameId,input:'回到剧院。'});
  const later=e.requests.slice(n);assert.match(later[0].system,/【重写】/);
  assert.ok(later.some(r=>r.system.includes('上下文筛选器')));
  assert.ok(later.some(r=>r.system.includes('【创作立场】')));
  assert.ok(later.some(r=>r.system.includes('后台变量结算器')));
  // 固定文风说明本就含有“作者手填”；按各人完整标记检查。
  assert.doesNotMatch(JSON.stringify(later),/手填[甲乙丙]|本场当事人的亲密偏好/);
  for(const r of later.filter(r=>r.system.includes('【重写】')||r.system.includes('【创作立场】')))assert.doesNotMatch(JSON.stringify(r),secret);
  assert.equal(e.getState(gameId).protagonist.亲密偏好,'手填甲');
});

test('窗口单栏写入、重读、清空及跨局隔离，不覆盖未加载档案或改正文',async t=>{
  const {e,s}=await env(t);delete s.protagonist.亲密偏好;delete s.npcs[0].亲密偏好;e.seed(gameId,s);e.seed('other',{...s,gameId:'other'});
  const reader='window',before=await e.call('getState',{gameId,reader});assert.ok(before.npcs[0]._directory);
  const submit=(revision,index,name,actorId,value)=>e.call('saveIntimacyPreference',{gameId,reader,revision,index,name,actorId,value});
  const a=await submit(before._revision,'hero','林风','','  单独\n保存  ');assert.equal(a.protagonist.亲密偏好,'单独\n保存');
  const b=await submit(a._revision,0,'秋禾','autumn','只此一人');assert.ok(b.npcs[0]._directory);
  const full=e.getState(gameId);assert.equal(full.npcs[0].亲密偏好,'只此一人');assert.equal(full.npcs[1].亲密偏好,'手填丙');
  assert.equal(full.npcs[0].表性格,'表层乙');assert.equal(full.protagonist.亲密偏好,'单独\n保存');assert.equal(full.transcript[0].body,'开场。');
  await submit(b._revision,0,'秋禾','autumn','  ');assert.ok(!Object.hasOwn(e.getState(gameId).npcs[0],'亲密偏好'));
  assert.ok(!Object.hasOwn(e.getState('other').protagonist,'亲密偏好'));assert.equal(e.requests.length,0);
});

test('拒绝过时回执、错人、年龄未确认、非文本以及非法下标，失败不落档',async t=>{
  const {e,s}=await env(t);s.npcs[0].年龄='';e.seed(gameId,s);const before=JSON.stringify(e.getState(gameId));
  for(const patch of [{revision:4},{index:0,actorId:'autumn',name:'秋禾'},{index:-1},{index:'0'},{value:{}},{name:'秋禾'},{actorId:'other'}])
    await assert.rejects(e.call('saveIntimacyPreference',{gameId,revision:5,index:'hero',actorId:'',name:'林风',value:'改',...patch}));
  assert.equal(JSON.stringify(e.getState(gameId)),before);assert.equal(e.requests.length,0);
});

const walk=n=>Array.isArray(n)?n.flatMap(walk):n?.kids?[n,...walk(n.kids)]:[];
const words=n=>Array.isArray(n)?n.map(words).join(''):n?.kids?words(n.kids):String(n??'');
const editor=tree=>walk(tree).find(n=>n.type?.name==='IntimacyPreference');
test('实装 App 主角、旧空白 NPC 均可独立保存，未成年无入口，旧宿主禁止提交',async t=>{
  const {e,s}=await env(t);s.npcs[0]={姓名:'秋禾',actorId:'autumn',年龄:25};s.npcs[1].年龄=16;e.seed(gameId,s);
  const client=loadClient((name,args)=>e.handles.get(name)(args));client.render().functions.initLoaded(s);
  const nav=walk(client.render().tree).find(n=>n.type==='button' && /主角$/u.test(words(n)) && words(n).length<10);nav.props.onClick();
  const page=client.render().tree;assert.doesNotMatch(words(page),/手填甲/);const hero=editor(page);assert.equal(hero.props.value,'手填甲');
  await hero.props.save('界面甲');assert.equal(e.getState(gameId).protagonist.亲密偏好,'界面甲');
  client.render().functions.openNpcByActorId('rain');assert.equal(editor(client.render().functions.npcModalView()),undefined);
  client.render().functions.openNpcByActorId('autumn');const npc=editor(client.render().functions.npcModalView());assert.equal(npc.props.value,'');
  await npc.props.save('界面乙');assert.equal(e.getState(gameId).npcs[0].亲密偏好,'界面乙');assert.equal(e.requests.length,0);
  const old=loadClient(async()=>({protocol:16}));await assert.rejects(old.api.call('saveIntimacyPreference',{},gameId),/重启/);
});
