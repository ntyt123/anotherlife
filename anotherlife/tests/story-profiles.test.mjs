import test from 'node:test';
import assert from 'node:assert/strict';
import {createHarness} from './harness.mjs';
import {fillOrdinaryCreation} from './creation-fixtures.mjs';
import {nonempty, storyProfiles} from '../lib/story-profiles.mjs';

const keys = ['上衣','鞋子','袜子','头部'];
const actor = () => ({姓名:'林青',性别:'男',年龄:32,重要:true,追踪粉丝:true,最近出场:17,actorId:'hidden-key',
  身份:'场务',标签:['场务','同事','夜班','夜班'],外貌:'眉梢浅痣',与主角关系:'同事',关系备注:'曾来接站',当前想法:'想换夜班',
  空字段:{列表:[' ',{},null]},好感度:0,好感:0,信任度:0,是否艺人:false,气味:'',当前状态:'  ',
  穿着:{头部:{气味:''},上衣:{物品:'蓝外套',状态:'袖口沾水',气味:'旧痕'},鞋子:'布鞋'},上衣:{物品:'蓝外套',状态:'袖口沾水'},袜子:{物品:'白袜',气味:'旧痕'}});
const relation = () => ({对象:'林青',关系:'同事',备注:'曾来接站',当前状况:'未读消息',附加:['',null],actorId:'hidden-key'});

test('递归移除空白、空结构，保留原文、否定、零值和 false，不按值跨属性去重', () => {
  const v = {名称:'  阿甲  ',空:[{空:[]},null,undefined,' \t'],数据:[0,false,'没有',{}, {天数:0,次数:0}]};
  assert.deepEqual(nonempty(v),{名称:'  阿甲  ',数据:[0,false,'没有',{天数:0,次数:0}]});
  assert.equal(v.空.length,4);
});

test('穿着合并平铺与标准部位，保留外貌，面板想法和标签不入正文；不改原档',()=>{
  const raw={npcs:[actor()],relationships:[relation()]}, before=structuredClone(raw);
  const [n]=storyProfiles(raw,keys).npcs;
  assert.deepEqual(n.穿着,{上衣:{物品:'蓝外套',状态:'袖口沾水'},鞋子:{物品:'布鞋'},袜子:{物品:'白袜'}});
  assert.equal(n.标签,undefined);
  assert.equal(n.外貌,'眉梢浅痣'); assert.equal(n.当前想法,undefined);
  for (const k of ['当前状态','空字段','上衣','好感','气味','重要','最近出场','actorId','追踪粉丝']) assert.ok(!(k in n),k);
  assert.equal(n.好感度,undefined);assert.equal(n.信任度,undefined);assert.equal(n.是否艺人,false);
  assert.deepEqual(raw,before);
});

test('不同物品或相冲突的衣物状态不互相覆盖，不给同一件衣服写两遍名字',()=>{
  const a=actor(); a.上衣.状态='干燥'; a.鞋子={物品:'皮鞋',状态:'有尘'};
  const [n]=storyProfiles({npcs:[a]},keys).npcs;
  assert.deepEqual(n.穿着旧字段待核实,{上衣:{状态:'干燥'},鞋子:{物品:'皮鞋',状态:'有尘'}});
  assert.deepEqual(n.穿着.上衣,{物品:'蓝外套',状态:'袖口沾水'});
  assert.equal(n.穿着.鞋子.物品,'布鞋');
});

async function env(t,ids) {
  const e=await createHarness({stream:async function* (r){
    const body=String(r.system).includes('【输出格式】') ? '林青向你挥手。' : JSON.stringify({ids});
    yield {type:'text-delta',index:0,text:body};yield {type:'finish',reason:{kind:'stop'}};
  }});t.after(()=>e.cleanup());
  const s=e.api.defaultState(); Object.assign(s,{gameId:'test',phase:'play',npcs:[actor()],relationships:[relation()]});
  Object.assign(s.protagonist,{姓名:'陈风',性别:'男',金钱:0,外貌:'左脸酒窝',上衣:{物品:'灰衬衫',气味:'旧痕',气味强度:0},穿着:{鞋子:{物品:'跑鞋',状态:'',气味:''}},物品:[{}, {名称:'手账',简介:' '}]});
  Object.assign(s.config,{baseline:'姓名,上衣,金钱',toolMode:false,settle:{model:''}});
  return {e,s};
}
async function picked(e,s) {
  await e.api.storySystemPrompt(s,'林青来接站',{});
  return JSON.parse(e.api.CONTEXT_BY_GAME.get('test').text);
}

test('检索短目录与实际正文同源，倒序选中关系和人物也去重，单件物品仍按真实下标',async t=>{
  const {e,s}=await env(t,['rel.0','npc.0','p.物品','item.1','p.外貌']);
  const before=structuredClone(s.protagonist), data=await picked(e,s), text=JSON.stringify(data);
  const catalog=JSON.stringify(e.requests[0].messages);
  assert.match(catalog,/item\.1 \|/);assert.doesNotMatch(catalog,/item\.0 \||hidden-key|旧痕|气味/);
  assert.doesNotMatch(text,/hidden-key|气味|旧痕|空字段|当前状态/);
  for(const val of ['林青','眉梢浅痣','灰衬衫','跑鞋','左脸酒窝','未读消息']) assert.ok(text.includes(val),val);
  for(const val of ['同事','曾来接站','手账','蓝外套']) assert.equal(text.split(val).length,2,val);
  assert.equal(data.主角.金钱,0);assert.deepEqual(structuredClone(s.protagonist),before);assert.equal(e.requests.length,1);
});

test('孤立关系保留独立编号、物品不串号；配对成功只选人物就有关系事实',async t=>{
  const {e,s}=await env(t,['rel.0','item.1']);s.npcs=[];const r=await picked(e,s);
  assert.equal(r.相关[0].内容.关系,'同事');assert.equal(r.相关[1].内容.名称,'手账');
  assert.doesNotMatch(JSON.stringify(r),/眉梢浅痣/);
  const b=await env(t,['npc.0']);const data=await picked(b.e,b.s);assert.equal(data.相关.length,1);assert.match(JSON.stringify(data),/未读消息/);
});

test('仅在两边完整名单都唯一且ID不冲突时才合并；保留不同的关系文字',async t=>{
  const {e,s}=await env(t,['npc.0','rel.0']);
  for (const mode of ['人物同名','关系同名','ID不符','关系不同','缺项']) {
    s.npcs=[actor()];s.relationships=[relation()];
    if(mode==='人物同名') s.npcs.push(actor());
    if(mode==='关系同名') s.relationships.push(relation());
    if(mode==='ID不符') s.relationships[0].actorId='another';
    if(mode==='关系不同') s.relationships[0].关系='邻居';
    if(mode==='缺项') delete s.npcs[0].与主角关系;
    const [n,r]=(await picked(e,s)).相关;
    assert.equal(n.内容.与主角关系,'同事');
    if (mode==='关系不同') assert.equal(n.内容.关系档案.关系,'邻居');
    if (mode==='关系不同'||mode==='缺项') assert.equal(r,undefined);
    else assert.equal(r.内容.关系,'同事',mode);
  }
});

test('检索失败回退也清空壳；开局全量同样去重，保留女性主角已有非空数据',async t=>{
  const {e,s}=await env(t,null); const r=await picked(e,s);
  assert.doesNotMatch(JSON.stringify(r),/气味|hidden-key|空字段/);
  assert.equal(e.api.CONTEXT_BY_GAME.get('test').mode,'fallback');
  s.protagonist.性别='女';s.protagonist.年龄=30;
  await e.api.storySystemPrompt(s,'',{all:true});
  const all=JSON.parse(e.api.CONTEXT_BY_GAME.get('test').text);
  assert.equal(all.主角.穿着.上衣.气味强度,0);
  assert.equal(all.相关[0].内容.外貌,'眉梢浅痣');assert.equal(e.requests.length,1);
});

test('开局与自动开局重发仅系统消息给角色档案，保留玩家原始输入和独立结算模板',async t=>{
  const {e,s}=await env(t,[]);s.phase='character';s.world.当前日期时间='2025年1月1日 10:00';
  s.parseInput={character:'玩家手写的独特习惯'};
  s.npcs[0].物品=[{名称:'折扇',空壳标记:{字段:''}}];
  fillOrdinaryCreation(s);e.seed('test',s);
  await e.call('openGame',{gameId:'test',protagonist:s.protagonist,npcs:s.npcs,skillsItems:s.skills_items,extraInfo:'自定义背景'});
  await e.call('regenFrom',{gameId:'test',seq:0});
  const stories=e.requests.filter(r=>String(r.system).includes('【输出格式】'));
  assert.equal(stories.length,2);
  for(const r of stories){
    const user=r.messages.find(m=>m.role==='user').content.map(b=>b.text).join('');
    assert.match(user,/玩家手写的独特习惯/);assert.match(user,/自定义背景/);
    assert.doesNotMatch(user,/眉梢浅痣|空壳标记|hidden-key|旧痕/);
    assert.match(r.system,/【全部设定（开局）】/);assert.match(r.system,/眉梢浅痣/);
    assert.doesNotMatch(r.system,/空壳标记|hidden-key|旧痕/);
  }
  assert.equal(e.getState('test').npcs[0].重要,true);
  assert.ok(JSON.parse(e.api.settleSnapshot(s)).protagonist.穿着.鞋子);
});


test('旧档只合并同文，去想法不误删同文状态，不覆盖玩家自定义栏或修改原对象',async t=>{
  const {e,s}=await env(t,['npc.0','rel.0']);
  const n=s.npcs[0];
  Object.assign(n,{表性格:'乐于助人',里性格:' 乐于助人 ',特点:['爱修钟','喜欢帮忙'],标签:['爱修钟','乐于助人','夜班'],背景:'曾在钟表铺长大',当前状态:'在等车',当前想法:'在等车'});
  const before=JSON.stringify(n);
  const result=(await picked(e,s)).相关[0].内容;
  assert.deepEqual(result.平常倾向与特点,{表里性格:'乐于助人',特点:['爱修钟','喜欢帮忙']});
  assert.deepEqual(result.经历与往来,{背景:'曾在钟表铺长大',关系备注:'曾来接站'});
  assert.deepEqual(result.各自最近记录,{当前状态:'在等车'});
  assert.equal(JSON.stringify(n),before);
  n.平常倾向与特点={表性格:'旧值',里性格:'旧值'};n.各自最近记录='玩家原文';
  const custom=(await picked(e,s)).相关[0].内容;
  assert.equal(custom.各自最近记录,'玩家原文');assert.equal(custom.当前想法,undefined);assert.equal(custom.当前状态,'在等车');
  assert.equal(custom.平常倾向与特点.里性格,'旧值');assert.equal(custom.表性格,'乐于助人');
});

test('关系备注只在配对可靠时并入经历；不同记录同时保留，不混同角色所想',async t=>{
  const {e,s}=await env(t,['rel.0','npc.0']);
  delete s.npcs[0].关系备注;
  Object.assign(s.npcs[0],{表性格:'会先问清到站时间',里性格:'担心别人白等',当前想法:'他大概不来了'});
  let [n,rel]=(await picked(e,s)).相关;
  assert.equal(rel,undefined);assert.equal(n.内容.经历与往来.关系备注,'曾来接站');
  assert.equal(n.内容.平常倾向与特点.里性格,'担心别人白等');
  assert.equal(n.内容.各自最近记录,undefined);assert.doesNotMatch(JSON.stringify(n),/他大概不来了/);
  s.npcs[0].关系备注='第一次并未见面';
  [n,rel]=(await picked(e,s)).相关;
  assert.equal(rel,undefined);assert.equal(n.内容.关系档案.备注,'曾来接站');assert.equal(n.内容.经历与往来.关系备注,'第一次并未见面');
  delete s.npcs[0].关系备注;s.npcs.push(actor());
  [rel,n]=(await picked(e,s)).相关;
  assert.equal(rel.内容.备注,'曾来接站');assert.equal(n.内容.经历与往来,undefined);
});

test('旧档数组和嵌套性格不被断句或同义猜测，主角原文与字段归属不变',async t=>{
  const {e,s}=await env(t,['npc.0','p.当前想法']);
  Object.assign(s.npcs[0],{性格:{表:['不急于答复'],里:'愿意再考虑'},特点:'慢热、喜欢画画',人物背景:'独自学画'});
  Object.assign(s.protagonist,{当前想法:'玩家自己写的想法',表性格:'一样',里性格:'一样'});
  const result=await picked(e,s),n=result.相关[0].内容;
  assert.deepEqual(n.平常倾向与特点.性格,s.npcs[0].性格);
  assert.equal(n.平常倾向与特点.特点,'慢热、喜欢画画');assert.equal(n.人物背景,'独自学画');
  assert.equal(result.主角.当前想法,undefined);assert.equal(s.protagonist.当前想法,'玩家自己写的想法');assert.equal(result.主角.表性格,result.主角.里性格);
});

test('正文仅解释如何读档；建档与结算各自负责写入，不要求每轮填满或覆盖旧固定资料',async t=>{
  const {e,s}=await env(t,['npc.0']);
  const story=await e.api.storySystemPrompt(s,'继续',{});
  const settle=await e.api.settleSystemPrompt(s,'test','林青在站牌边看表。');
  assert.equal(story.split('【读人物档案】').length,2);assert.match(story,/不因反复出现.*状态和穿着.*上次记录.*未必知情/);
  assert.doesNotMatch(story,/【NPC分栏记录】/);assert.doesNotMatch(settle,/【读人物档案】|娇憨灵动、软糯甜美|全归「当前状态」|chars 里必须同时有一条完整条目/);
  assert.match(settle,/【NPC分栏记录】.*动态字段各自有变化才更新/);assert.match(settle,/两者可以只变一项/);
  assert.match(settle,/不把一方的心声当作双方共识/);assert.match(settle,/固定资料变更依据/);
  const {NPC_PROFILE_RULES,NPC_PROFILE_GENERATION_RULES}=await import('../lib/npc-profile.mjs');
  for(const text of [NPC_PROFILE_RULES,NPC_PROFILE_GENERATION_RULES,settle]){
    assert.match(text,/表里可以一致.*不强造反差/);assert.match(text,/特点只补别栏没写过/);assert.match(text,/不追记每轮互动/);
  }
  assert.equal(e.requests.length,1);
});
