import test from 'node:test';
import assert from 'node:assert/strict';
import {createHarness} from './harness.mjs';
import {storyProfiles,distinctStoryEntries} from '../lib/story-profiles.mjs';
import {buildPhoneStoryBridge} from '../lib/phone-story.mjs';
import {phoneCharacterContext} from '../lib/phone-context.mjs';
import {simulationFrame,simulationContext,createSimulation,applyBackgroundResult,simulationBasis} from '../lib/generic-simulation.mjs';
import {mergeStoryNews} from '../lib/news-text.mjs';
import {BUILTIN_STYLE_BODY} from '../lib/builtin-writing-style.mjs';
import {news} from './simulation-fixtures.mjs';

const answer={ids:['npc.0','npc.1','npc.2','npc.2','p.当前想法','p.chars','p.relationships','p.当前日期时间','p.技能','skill.0','w.当前日期时间'],
  tiers:{'npc.0':'现场','npc.1':'远程','npc.2':'提及','npc.3':'现场'},contacts:['npc.1','npc.3']};
const omit=/藏心_|藏签_|过期子表|维护日志_|过期时间_/;
const simData=source=>JSON.parse(source.split('【通用模拟资料】\n')[1].split('\n')[0]);
const story=r=>String(r.system).includes('【创作立场】');
const narrative=(e,s)=>JSON.parse(e.api.CONTEXT_BY_GAME.get(s.gameId).text);
const hits=(s,word)=>s.split(word).length-1;
async function rig(t,reply=JSON.stringify(answer),toolMode=false) {
  const e=await createHarness({fetchImpl(){throw Error('offline')},stream:async function* (r){
    if(story(r) && toolMode) yield {type:'block-end',index:0,block:{type:'tool-call',id:'g',name:'game',arguments:{game_content:'在门外碰了面。',options:[]}}};
    else yield {type:'text-delta',index:0,text:story(r)?'在门外碰了面。':String(r.system).includes('后台变量结算器')?'{"summary":"碰面"}':reply};
    yield {type:'finish',reason:{kind:'stop'}};
  }});t.after(()=>e.cleanup());
  const s=e.api.defaultState();Object.assign(s,{gameId:'test',phase:'play',simulation:{enabled:false}});
  s.story.current_message_index=1;s.story.dataCompletion={wardrobeErrors:{某人:'维护日志_勿发'}};
  Object.assign(s.config,{baseline:'姓名,当前想法,标签,chars,relationships,当前日期时间',toolMode,settle:{model:''},styleNotes:'作者原文：谈起「当前想法」这四个字。'});
  Object.assign(s.world,{当前日期时间:'2026年1月5日 09:00',世界观类型:'现代'});
  Object.assign(s.protagonist,{姓名:'小孟',当前想法:'藏心_本人',current_thoughts:'藏心_英文',标签:['藏签_本人'],表性格:'能说',里性格:'怕冷场',
    chars:[{姓名:'过期子表甲',当前状态:'旧地点',当前想法:'藏心_旧表'}],relationships:[{对象:'过期子表乙',关系:'旧关系',备注:'旧记录'}],当前日期时间:'过期时间_过去',
    技能:[{名字:'速记',等级:'熟练',说明:'能记下会谈要点',来源:'学习'}]});
  s.skills_items.技能=structuredClone(s.protagonist.技能);
  s.npcs=['同伴','助理','邻居','旁人'].map((姓名,i)=>({当前想法:'藏心_'+i,标签:['藏签_'+i],current_thoughts:'藏心_旧键',商业标签:['藏签_旧键'],
    当前想法备注:'藏心_备注',当前想法补充:'藏心_补充',姓名,actorId:'npc:'+i,身份:'同事'+i,年龄:26,特点:'爱动脑'+i,表性格:'话多'+i,里性格:'胆小'+i,
    当前状态:'等候'+i,背景:'旧识'+i,行程:['周五回'+i],外貌:'右手有痣'+i,穿着:{上衣:{物品:'衣服'+i}},上衣:{物品:'旧衣服'+i},
    物品:[{名称:'戏票'+i,标签:['票根'+i]}],私密物品:['手账'+i],身体:{详情:'身体项'+i},经验:['详情'+i],代表作品:['作品'+i],全网粉丝数:111+i,
    底线:'要征询'+i,健康状况:'恢复'+i,妊娠状态:'健康记录'+i,联系方式:{电话:13700000000+i,微信:'wx_'+i},自定栏:{资料:'自写'+i}}));
  s.relationships=s.npcs.map((n,i)=>({对象:n.姓名,关系:'同学',备注:'计划'+i,当前想法:'藏心_关系',tags:['藏签_关系']}));
  return {e,s};
}

for(const slot of [true,false])test('同一次检索按整轮分层，现场资料不做话题二筛，已选与资料范围不互相越权，独立检索槽='+slot,async t=>{
  const {e,s}=await rig(t);s.config.retrieve=slot?{provider:'test',model:'r'}:{};
  const before=JSON.stringify(s),sys=await e.api.storySystemPrompt(s,'先和同伴通话再见面，核对助理的号码。',{});
  const catalog=JSON.stringify(e.requests[0]);assert.equal(e.requests.length,1);assert.match(catalog,/tiers.*现场.*远程.*提及/);
  for(const part of [catalog,sys])assert.doesNotMatch(part,omit);
  assert.doesNotMatch(catalog,/p\.当前想法|p\.标签|p\.chars|p\.relationships|1370000000|身体项|戏票|作品2/);
  const v=narrative(e,s);assert.equal(v.进度,undefined);assert.equal(v.主角.里性格,'怕冷场');assert.equal(v.主角.当前想法,undefined);
  assert.deepEqual(v.相关.map(x=>x.资料范围),['现场','远程','提及']);assert.doesNotMatch(sys,/衣服3|自写3|13700000003/);
  const [here,remote,mentioned]=v.相关.map(r=>r.内容);
  assert.deepEqual(here.物品,[{名称:'戏票0',标签:['票根0']}]);assert.equal(here.身体.详情,'身体项0');assert.equal(here.全网粉丝数,111);
  assert.deepEqual(here.代表作品,['作品0']);assert.equal(here.穿着.上衣.物品,'衣服0');assert.equal(here.穿着旧字段待核实.上衣.物品,'旧衣服0');
  assert.equal(here.联系方式.电话,'已记录');assert.equal(mentioned.联系方式.微信,'已记录');assert.equal(remote.联系方式.电话,13700000001);
  assert.equal(remote.平常倾向与特点.里性格,'胆小1');assert.equal(mentioned.平常倾向与特点.里性格,undefined);
  assert.doesNotMatch(JSON.stringify([remote,mentioned]),/身体项|详情|戏票|作品|衣服|粉丝|手账|右手有痣/);
  for(const [i,n]of [here,remote,mentioned].entries()){
    assert.equal(n.年龄,26);assert.equal(n.平常倾向与特点.特点,'爱动脑'+i);assert.equal(n.经历与往来.关系备注,'计划'+i);
    assert.equal(n.各自最近记录.当前状态,'等候'+i);assert.equal(n.底线,'要征询'+i);assert.equal(n.健康状况,'恢复'+i);
    assert.equal(n.妊娠状态,'健康记录'+i);assert.equal(n.行程[0],'周五回'+i);assert.equal(n.自定栏.资料,'自写'+i);
  }
  assert.equal(hits(sys,'能记下会谈要点'),1);assert.equal(JSON.stringify(s),before);
});

test('最后一份有效回复决定选人及档位，不拼接先前试选，保留上限与去重',async t=>{
  const {e,s}=await rig(t,'{"ids":["npc.2"],"tiers":{"npc.1":"远程"}}\n```json\n{"ids":["bad","npc.1","npc.1","npc.0","npc.2"],"tiers":{"npc.0":"提及"}}\n```');
  s.config.retrieveMax=2;e.seed('test',s);const v=await e.call('previewContext',{gameId:'test',input:'继续'});
  assert.equal(v.mode,'ai');assert.equal(e.requests.length,1);assert.deepEqual(Array.from(v.ids.filter(id=>id.startsWith('npc.'))),['npc.1','npc.0']);
  assert.match(v.text,/衣服1/);assert.doesNotMatch(v.text,/衣服0|自写2/);
});

for(const reply of ['{"ids":["npc.0"]}','["npc.0"]','{"ids":["npc.0"],"tiers":{"npc.0":"猜想"}}','非法回复',null])test('老返回、坏分层、回退及开局不会猜距离或重新带入面板信息：'+reply,async t=>{
  const {e,s}=await rig(t,reply);const sys=await e.api.storySystemPrompt(s,'同伴来接我。',{all:reply===null});
  assert.doesNotMatch(sys,omit);assert.equal(e.requests.length,reply===null?0:1);
  const ctx=e.api.CONTEXT_BY_GAME.get('test');assert.equal(ctx.mode,reply===null?'all':reply==='非法回复'?'fallback':'ai');
  assert.match(ctx.text,/衣服0/);assert.match(ctx.text,/戏票0/);assert.match(ctx.text,/作品0/);
  if(reply===null)assert.match(ctx.text,/衣服3/);
});

test('只有联系方式列表而缺失 ids 不能越权选人；嵌套关系只清人物字段，不清玩家文句',async t=>{
  const {e,s}=await rig(t,'{"contacts":["npc.3"]}');
  s.protagonist.人物关系=[{对象:'朋友',标签:['藏签_旧'],当前想法:'藏心_旧关系',备注:'话里提到标签和当前想法。'}];
  s.config.baseline+=',人物关系';
  s.npcs[0].各自最近记录={当前状态:'刚到',当前想法:'藏心_嵌套'};
  const before=JSON.stringify(s),sys=await e.api.storySystemPrompt(s,'同伴找我。',{});
  assert.equal(e.api.CONTEXT_BY_GAME.get('test').mode,'fallback');assert.doesNotMatch(sys,/自写3/);
  assert.match(sys,/话里提到标签和当前想法/);assert.match(sys,/刚到/);
  assert.doesNotMatch(sys+JSON.stringify(e.requests[0]),omit);assert.equal(JSON.stringify(s),before);
});

test('保留自定义文本、时间孤值及非更新行；普通衣物保留状态、感官和特殊品质',()=>{
  const p={姓名:'孟',当前日期时间:'独立日期',chars:['当前想法是书名',{姓名:'作品中的人物',章节:0}],relationships:'私人自定义',
    穿着:{上衣:{物品:'夹克',稀有度:'N',穿着时长:'半日',简介:'粗布'},下衣:{物品:'工装',稀有度:'N',状态:'有漆',穿着时长:'整日'},饰品:{物品:'手链',稀有度:'R',穿着时长:'半日'}}};
  const view=(id,enabled)=>storyProfiles({protagonist:p,simulation:{enabled:true,profile:{id}},sensoryPrefs:{enabled}},[]).protagonist;
  const out=view('modern',false);assert.deepEqual(out.chars,p.chars);assert.equal(out.relationships,p.relationships);assert.equal(out.当前日期时间,p.当前日期时间);
  assert.deepEqual(out.穿着.上衣,{物品:'夹克',简介:'粗布'});assert.deepEqual(out.穿着.饰品,p.穿着.饰品);assert.equal(out.穿着.下衣.穿着时长,'整日');
  assert.equal(view('modern',true).穿着.上衣.穿着时长,'半日');assert.equal(view('fantasy',false).穿着.上衣.稀有度,'N');
});

for(const mode of ['私聊','群聊','朋友圈'])test('仅有新增'+mode+'也要分离正文、独立扮演和后台，不改证据或可见成员',async t=>{
  const {e,s}=await rig(t,'{"ids":[]}');const msg={方向:'in',内容:'三点签收',轮次:1,谁:'同伴',可见成员:['同伴','小孟','邻居']};
  if(mode==='朋友圈')s.手机.动态={朋友圈:[{id:'p',作者:'同伴',轮次:1,正文:msg.内容,赞:['小孟'],评论:[]}]};
  else s.手机.线程={[mode==='群聊'?'wechat:群:一组':'wechat:同伴']:[msg]};
  const before=JSON.stringify(s),b=buildPhoneStoryBridge(s);assert.ok(b.counts.pending>0);assert.equal(b.counts.remembered,0);
  const rendered=b.storyContext([]);assert.match(rendered,/等候0/);assert.match(rendered,/话多0/);assert.doesNotMatch(rendered,omit);
  assert.match(b.input,/三点签收/);assert.match(b.settlement,/三点签收/);assert.match(b.context,/藏心_0/);
  assert.match(phoneCharacterContext(s,s.npcs[0],'同伴'),/藏心_0/);assert.equal(b.refs.length,b.counts.pending);
  const sys=await e.api.storySystemPrompt(s,'接着写',{phoneBridge:b});assert.doesNotMatch(sys,omit);assert.match(sys,/等候0/);
  const settle=await e.api.settleSystemPrompt(s,'test','门铃响了。',b);assert.match(settle,/藏心_0/);assert.match(settle,/改期或兑现.*不混用/);
  assert.equal(JSON.stringify(s),before);
});

test('通用模拟引用：预演、任务、技能、职业、键、别名、重名及已引用归档保留；旧闻日期保留，结算不裁',()=>{
  const sim=createSimulation();sim.enabled=true;sim.settings.boundSystemEnabled=true;
  sim.actorRefs=['player','seen','alias','record','career','skill','task','preview','old','staff','explicit','off','oldOff'].map((actorId,i)=>({actorId,name:i===1?'同事':'人物'+i,archived:actorId.startsWith('old'),aliases:actorId==='alias'?['同事']:actorId==='explicit'?['旧称']:[]}));
  sim.careers=[{actorId:'career'}];sim.skills=[{actorId:'skill'}];sim.boundSystem.tasks=[{rewards:{skills:[{actorId:'task'},{actorName:'旧称'}]}}];
  sim.actorRecords={record:{credits:0,当前想法:'藏心_扩展',标签:['藏签_扩展']},old:{courses:['作曲']}};
  const s={world:{世界观类型:'现代',时代与年份:'2026',当前日期时间:'2026年1月5日'},npcs:[{actorId:'seen',姓名:'同事'}],transcript:[{role:'assistant',seq:1,body:'已归还。',textVersion:'v1'}],simulation:sim};
  s.simulation=applyBackgroundResult(s,sim,{news:true,units:[],basis:simulationBasis(s,sim)},mergeStoryNews(s,{news:news()}),1).simulation;
  const preview={actions:[{actorId:'preview'}],deferred:[{unit:{staff:[{actorId:'staff'}]}}],reports:[{status:'blocked'}]};
  const before=JSON.stringify(s),frame=simulationFrame(s,s.simulation,preview),raw=simData(frame.context),out=frame.storyContext(['npc.0']),v=simData(out);
  assert.deepEqual(v.actorRefs.map(r=>r.actorId),sim.actorRefs.slice(0,-2).map(r=>r.actorId));assert.deepEqual(v.actorRecords.record,{credits:0});
  assert.ok(v.worldNews.length>0);assert.match(out,/公开大事.*日期/);assert.doesNotMatch(out,omit);
  assert.deepEqual(v.worldNews,raw.worldNews.map(({time,title,content,origin})=>JSON.parse(JSON.stringify({time,title,content,origin}))));
  assert.ok(raw.worldNews[0].worldKey);assert.equal(raw.actorRefs.length,sim.actorRefs.length);assert.match(frame.context,omit);
  for(const k of ['operationPreview','management','skills','careers','boundSystem','recentTransactions','processedActionIds'])assert.deepEqual(v[k],raw[k]);
  assert.equal(frame.context,simulationContext(s,s.simulation,preview));assert.equal(JSON.stringify(s),before);
});

test('非演艺职业的重名字段保留，远程人物不从散落的衣着栏泄漏现场细节',()=>{
  const value={姓名:'教练',是否艺人:false,团队:['校田径队'],定位:'接力替补',穿着:'旧格式',上衣:'队服',联系方式:{电话:'号码已作废'}};
  const [remote]=distinctStoryEntries([{id:'npc.2',tier:'远程',value}],['上衣']);
  assert.deepEqual(remote.value.团队,['校田径队']);assert.equal(remote.value.定位,'接力替补');
  assert.equal(remote.value.联系方式.电话,'号码已作废');assert.equal(remote.value.上衣,undefined);
  assert.equal(remote.value.穿着,undefined);assert.equal(value.上衣,'队服');
});

test('技能只有同一人、完全相同的叙事镜像才省去；不同内容、数值成长和扩展信息不丢',()=>{
  const row={名字:'速记',说明:'听记',来源:'自学',等级:'熟练'},value=[row,{...row,说明:'会谈'},{...row,附注:'独有'}];
  const list=[{id:'p.技能',value},{id:'skill.0',value:row}],sim={actorId:'player',name:'速记',description:'听记',source:'自学',levelLabel:'熟练',progressionMode:'narrative'};
  assert.deepEqual(distinctStoryEntries(list,[],[sim]),[{id:'p.技能',value:value.slice(1)}]);
  for(const skills of [[],[{...sim,actorId:'peer'}],[{...sim,progressionMode:'numeric'}],[{...sim,legacyExtra:{改动:true}}]])assert.deepEqual(distinctStoryEntries(list,[],skills),list.slice(0,1));
});

for(const tool of [true,false])test('预览、生成和整轮重发共享分层与同一份模拟预演，后台仍有完整索引，工具='+tool,async t=>{
  const {e,s}=await rig(t,JSON.stringify(answer),tool);const gameId=s.gameId;const input='先和同伴联系，见面时谈起邻居。';
  const sim=s.simulation=createSimulation();sim.enabled=true;sim.settings.worldNewsEnabled=false;sim.setupReady=true;
  sim.actorRefs=[{actorId:'player',name:'小孟'},...s.npcs.map(n=>({name:n.姓名,actorId:n.actorId}))];
  sim.skills=[{id:'note',actorId:'player',name:'速记',description:'能记下会谈要点',source:'学习',levelLabel:'熟练',progressionMode:'narrative'}];
  s.config.settle={provider:'test',model:'test-model'};s.transcript=[{role:'assistant',seq:0,body:'演员们陆续进场。',diffs:[]}];e.seed(gameId,s);
  const preview=await e.call('previewSystemPrompt',{gameId,input});assert.equal(preview.ok,true);assert.equal(e.requests.length,1);
  const chosen=await e.call('previewContext',{gameId,input});assert.equal(chosen.text,e.api.CONTEXT_BY_GAME.get(gameId).text);
  await e.call('generateStory',{gameId,input});await e.call('regenFrom',{gameId,seq:1});
  const stories=e.requests.filter(story),retrieves=e.requests.filter(x=>JSON.stringify(x).includes('【候选条目（id | 说明）】'));
  const settlements=e.requests.filter(x=>String(x.system).includes('后台变量结算器'));
  assert.equal(retrieves.length,4);assert.equal(stories.length,2);assert.equal(settlements.length,2);
  for(const sys of [preview.text,...stories.map(r=>r.system)]){
    assert.equal(hits(sys,'【通用模拟资料】'),1);assert.equal(hits(sys,'能记下会谈要点'),1);assert.doesNotMatch(sys,omit);
    assert.match(sys,/作品0/);assert.doesNotMatch(sys,/身体项1|衣服1|票根2|作品2/);assert.match(sys,/计划2/);
    assert.deepEqual(simData(sys).actorRefs.map(x=>x.actorId),['player','npc:0','npc:1','npc:2']);
  }
  for(const r of retrieves)assert.doesNotMatch(JSON.stringify(r),omit);
  for(const r of settlements)assert.equal(simData(r.system).actorRefs.length,5);
  for(const r of stories){const all=r.system+JSON.stringify(r.messages);assert.equal(hits(all,s.config.styleNotes),1);assert.equal(hits(all,input),1);assert.doesNotMatch(all,omit);}
  const state=e.getState(gameId);assert.equal(state.npcs[0].当前想法,'藏心_0');assert.deepEqual(state.npcs[0].标签,['藏签_0']);
  assert.doesNotMatch(state.transcript.find(x=>x.role==='user'&&x.seq===1).ctx.text,omit);
});

test('内置第四例只换场面，不复制上轮动作程式',()=>{
  const piece=BUILTIN_STYLE_BODY.split('### 示例四：独立于人物视线的作者审美')[1].split('### 示例五')[0];
  assert.match(piece,/二十五岁[\s\S]*小提琴/);assert.doesNotMatch(piece,/卷到膝盖|袜边|墙边坐/);
});
