import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness, clone } from './harness.mjs';
import { isAdult, adultScentActor } from '../lib/adulthood.mjs';
import { privateAdult } from '../lib/private-profile.mjs';
import { intimacyAdult } from '../lib/intimacy-core.mjs';
import { plainOracleBackground } from '../lib/oracle-context.mjs';
import { storyHistory, usableSummaries } from '../lib/context-exclusion.mjs';
const gameId = 'test';
const text = value => (async function*(){yield {type:'text-delta', index:0, text:value};yield {type:'finish',reason:{kind:'stop'}};})();
const game = body => (async function*(){yield {type:'tool-call-delta',index:0,name:'game',id:'g',argumentsDelta:JSON.stringify({game_content:body})};yield {type:'finish',reason:{kind:'tool-calls'}};})();
const isStory = r => r.tools?.some(t => t.name === 'game');
async function rig(t, count = 15, reply = () => game('窗外下起了小雨。')) {
  const e = await createHarness({ stream: r => isStory(r) ? reply() : text('补缺成功') });
  t.after(() => e.cleanup());
  const s = e.api.defaultState();
  Object.assign(s, {gameId,phase:'play',simulation:{enabled:false}});
  s.story.current_message_index = count;
  s.protagonist.金钱 = 90;
  s.config.toolMode = true;
  s.config.recentRounds = 2;
  s.transcript = Array.from({length:count}, (_,seq) => [
    {role:'user',seq,body:`ACT_${seq}_END`},
    {role:'assistant',seq,body:`BODY_${seq}_END`,textVersion:`v${seq}`,summary:`MINI_${seq}_END`,options:['等一等'],diffs:seq === 1 ? [{path:['protagonist','金钱'],from:100,to:90,_prev:100}] : []},
  ]).flat();
  s.summaries = [0,5,10].filter(start => start+5 <= count).map(start => ({start,end:start+4,content:`BLOCK_${start}_END`,name:`第${start}段`}));
  e.seed(gameId, s);
  return {e,s};
}
test('主档缺失时只读备份；连续保存不产生空档，主动重置不复活', async t => {
  const {e,s} = await rig(t,10);
  e.files.delete(e.api.statePath(gameId));
  const backup = e.api.backupPath(gameId);
  e.files.set(backup, JSON.stringify(s));
  const r = await e.api.loadState(gameId);
  assert.equal(r.recoveryInfo.missingPrimary,true);
  assert.equal(r.transcript.length,20);
  assert.equal(e.files.has(e.api.statePath(gameId)),false);
  for (const skin of ['dark','light']) await e.call('saveFields',{gameId,patch:{skin}});
  assert.equal(e.getState(gameId).transcript.length,20);
  assert.equal(JSON.parse(e.files.get(backup)).transcript.length,20);
  assert.equal((await e.call('resetAll',{gameId})).transcript.length,0);
});
test('主档缺失且备份损坏时拒绝写入，新局没有任何文件仍能打开', async t => {
  const {e} = await rig(t);
  assert.equal((await e.api.loadState('empty')).phase,'world');
  e.files.delete(e.api.statePath(gameId)); e.files.set(e.api.backupPath(gameId),'{');
  await assert.rejects(e.call('saveFields',{gameId,patch:{skin:'dark'}}),/损坏/);
  assert.equal(e.files.has(e.api.statePath(gameId)),false);
});
for(const value of ['服务暂时不可用，请稍后重试。','抱歉，我无法继续这段故事。','没有有效正文工具调用','503 Service Unavailable','（这一轮模型只输出了思考过程，没有给出答案）\n拒答']) {
  test('工具和可见正文均不结算、不推进：'+value.slice(0,10), async t => {
    let asTool = false;
    const {e,s} = await rig(t,2,()=>asTool ? game(value) : text(value));
    s.config.settle.model='settler'; e.seed(gameId,s);
    const before = e.files.get(e.api.statePath(gameId));
    for (asTool of [true,false]) {
      await assert.rejects(e.call('generateStory',{gameId,input:'出门'}),/可用正文/);
      assert.equal(e.files.get(e.api.statePath(gameId)),before);
    }
    assert.equal(e.requests.filter(isStory).length,2);
    assert.ok(!e.requests.some(r=>r.tools?.some(t=>t.name==='emit_state_update')));
  });
}
test('正文引用服务提示、正常短句不被当作错误',async t=>{
  const {e} = await rig(t,2,()=>text('“服务暂时不可用，请稍后重试。”他放下手机。'));
  await e.call('generateStory',{gameId,input:'试试'});
  assert.match(e.getState(gameId).transcript.at(-1).body,/放下手机/);
});
test('只重写原文：不发后续历史、不截断、不二次扣款，保留原差分可回退',async t=>{
  const {e,s}=await rig(t,6);
  s.config.settle.model='settler'; e.seed(gameId,s);
  await e.call('regenFrom',{gameId,seq:1,rewrite:true});
  const saved=e.getState(gameId), target=saved.transcript[3];
  assert.equal(e.requests.length,1);
  const req=JSON.stringify(e.requests[0]);
  assert.match(req,/BODY_1_END/);assert.match(req,/MINI_1_END/);assert.doesNotMatch(req,/BODY_5_END/);
  assert.equal(target.body,'窗外下起了小雨。');assert.notEqual(target.textVersion,'v1');
  assert.equal(saved.story.current_message_index,6);assert.equal(saved.transcript.at(-1).body,'BODY_5_END');
  assert.equal(saved.protagonist.金钱,90);assert.deepEqual(clone(target.diffs),clone(s.transcript[3].diffs));
  assert.equal(target.summary,'');assert.equal(saved.summaries[0].stale,true);
  await e.call('deleteFrom',{gameId,seq:1});assert.equal(e.getState(gameId).protagonist.金钱,100);
});
test('开场也可独立改写；失败时未覆盖正文与后续轮次',async t=>{
  const {e}=await rig(t,6,()=>text('服务暂时不可用，请稍后重试。'));
  const before=e.files.get(e.api.statePath(gameId));
  await assert.rejects(e.call('regenFrom',{gameId,seq:0,rewrite:true}),/保留原文/);
  assert.equal(e.files.get(e.api.statePath(gameId)),before);
});
for (const [setting,actual] of [[1,1],[2,2],[0,4],[60,60]]) test(`最近正文设置 ${setting} 实际发送 ${actual} 轮，不重复、不绕过开关`,async t=>{
  const {e,s}=await rig(t,70);
  s.config.recentRounds=setting;s.config.summaryOpts={every:4};
  s.transcript[139].excludeFromContext=true;s.transcript[7].excludeFromContext=true;
  e.seed(gameId,s);
  await e.call('generateStory',{gameId,input:'继续散步'});
  const req=JSON.stringify(e.requests.find(isStory));
  assert.doesNotMatch(req,/BODY_69_END|BLOCK_0_END|BODY_3_END|MINI_3_END/);
  assert.equal(req.match(/ACT_\d+_END/g)?.length,actual);
  assert.equal((req.match(/BODY_\d+_END/g)||[]).length,actual-1);
  assert.ok(req.includes('ACT_69_END'));assert.ok(!req.includes(`ACT_${69-actual}_END`));
});
test('独立上下文预览过滤同段旧摘要',async t=>{
  const {e}=await rig(t);
  await e.call('setTurnContext',{gameId,seq:3,includeInContext:false});
  const view=await e.call('previewContext',{gameId,input:'继续'});
  assert.doesNotMatch(view.text,/BLOCK_0_END/);assert.match(view.text,/BLOCK_5_END/);
});
test('不因伪造模型更新给年龄未知或未成年角色写入私密字段',async t=>{
  const {e,s}=await rig(t,2);s.npcs=[{姓名:'甲',年龄:17}];s.protagonist.年龄='';
  const diffs=e.api.settleToDiffs(s,{protagonist:{性癖:['测试标记'],金钱:80},chars:[{姓名:'甲',性癖:['测试标记']},{姓名:'乙',性癖:['测试标记']}]});
  assert.doesNotMatch(JSON.stringify(diffs),/测试标记/);assert.match(JSON.stringify(diffs),/金钱/);
});
test('千轮档按段数保留前情与小结，近期原文不按字符截断',async t=>{
  const {s}=await rig(t,1000);s.summaries=[];s.config.storyOpts={保留段:3};
  s.transcript.at(-1).body='正文'.repeat(30000)+'完整尾部';
  const {text}=storyHistory(s,2);
  assert.equal(text.match(/MINI_/g).length,3);assert.ok(text.endsWith('完整尾部'));
});
test('编辑清除旧小结，关闭和重开前文都不会复用错误版本的摘要',async t=>{
  const {e,s}=await rig(t);s.config.summary={provider:'test',model:'summary'};e.seed(gameId,s);
  await e.call('editTurnBody',{gameId,seq:13,role:'assistant',body:'改过的剧情'});
  let saved=e.getState(gameId);assert.equal(saved.story.summarised_through,9);
  assert.doesNotMatch(plainOracleBackground(saved),/BLOCK_10_END/);
  assert.doesNotMatch(storyHistory(saved,1).text,/MINI_13_END/);
  await e.call('setTurnContext',{gameId,seq:6,includeInContext:false});
  await e.call('runSummary',{gameId,start:5,end:9,replace:true});
  assert.doesNotMatch(JSON.stringify(e.requests.at(-1)),/BODY_6_END/);
  assert.equal(usableSummaries(e.getState(gameId)).length,2);
  await e.call('setTurnContext',{gameId,seq:6,includeInContext:true});
  assert.equal(usableSummaries(e.getState(gameId)).length,1);
});
test('删中段、补缺、回退都按真实连续覆盖计算，不重做后面完整摘要',async t=>{
  const {e,s}=await rig(t);s.config.summary={provider:'test',model:'summary'};e.seed(gameId,s);
  await e.call('summaryDelete',{gameId,index:1});assert.equal(e.getState(gameId).story.summarised_through,4);
  await e.call('runSummary',{gameId});
  assert.equal(e.getState(gameId).story.summarised_through,14);
  assert.doesNotMatch(JSON.stringify(e.requests.at(-1)),/BODY_10_END/);
  await e.call('deleteFrom',{gameId,seq:8});assert.equal(e.getState(gameId).story.summarised_through,4);
});
test('成年判定入口一致，未知年龄和矛盾资料不发起刷新',async t=>{
  const {e,s}=await rig(t,2);const date='2026-01-02';s.world.当前日期时间=date;
  for (const [actor,expected] of [[{},false],[{年龄:17},false],[{年龄:18},true],[{年龄:25,生日:'2011-05-04'},false],[{生日:'2008-01-03'},false],[{生日:'2008-01-02'},true]]) {
    const n={姓名:'甲',性别:'女',...actor};
    for (const fn of [isAdult,adultScentActor,intimacyAdult,privateAdult]) assert.equal(fn(n,date),expected);
    if (!expected) {s.npcs=[n];e.seed(gameId,s);await assert.rejects(e.call('refreshSecrets',{gameId,name:'甲'}),/成年|18/);}
  }
  assert.equal(e.requests.length,0);
});

test('自动总结只补第一个缺口，不覆盖紧随的完整段',async t=>{
  const {e,s}=await rig(t,15);
  s.config.summary={provider:'test',model:'summary'};s.config.summaryOpts={every:10};
  s.summaries.splice(1,1);s.story.summarised_through=14;e.seed(gameId,s);
  await e.call('generateStory',{gameId,input:'再走一步'});
  const state=e.getState(gameId);
  assert.deepEqual(clone(state.summaries.map(x=>[x.start,x.end])),[[0,4],[5,9],[10,14]]);
  assert.equal(state.summaries.at(-1).content,'BLOCK_10_END');
  assert.equal(state.story.summarised_through,14);
});
test('无检索工具时同样遵守保留段数，不再重复注入已覆盖小结',async t=>{
  const {s}=await rig(t,20);
  s.summaries.push({start:15,end:19,content:'BLOCK_15_END'});
  s.config.storyOpts={保留段:2};s.config.storyTools=false;
  const {memory,text}=storyHistory(s,2);
  assert.equal(memory.match(/BLOCK_/g).length,2);
  assert.match(memory,/BLOCK_15_END/);assert.match(memory,/BLOCK_10_END/);
  assert.doesNotMatch(text,/MINI_1[0-7]_END/);
});
