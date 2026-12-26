import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness } from './harness.mjs';

const marker = '【落笔前，回到人物本身】';
const stance = '【创作立场】';

test('普通学生切到从业者视角：职业日常不依赖主角星途、文风或联网，旧困境不必占据当下', async t => {
  const e = await createHarness(); t.after(() => e.cleanup());
  const s = e.api.defaultState(); s.gameId = 'test'; s.simulation = {enabled:true};
  Object.assign(s.protagonist, {姓名:'同学', 身份:'学生', 是否艺人:false});
  Object.assign(s.config, {styleBoost:false, toolMode:false, styleNotes:''});
  s.npcs = [{姓名:'同行', 身份:'演员', 当前想法:'还没等到试镜回音。'}];
  const before = JSON.stringify(s.npcs);
  for (const ggStory of [false,true]) {
    const sys = await e.api.storySystemPrompt(s, '切到同行视角，写晚饭。', {all:true,ggStory});
    assert.equal(sys.split('【职业生活】').length,2);
    assert.match(sys,/熟手怎么省力/); assert.match(sys,/仅在涉及现代演艺圈时/);
    assert.match(sys,/片酬和活动待遇/); assert.match(sys,/不凭身份送机会、添人脉或编造真人私事/);
    assert.match(sys,/旧压力可以仍在/); assert.match(sys,/玩家点题、人物自然想起或确实受影响时照实写/);
    assert.match(sys,/不强求苦中作乐或苦乐配对/);
  }
  assert.equal(JSON.stringify(s.npcs),before); assert.equal(e.requests.length,0);
});

test('结算只记真实代价，不给熟手凭空加病伤、疲惫或泄密', async t => {
  const e = await createHarness(); t.after(() => e.cleanup());
  for (const enabled of [true,false]) {
    const s = e.api.defaultState(); s.simulation = {enabled}; s.protagonist.是否艺人 = enabled;
    const sys = await e.api.settleSystemPrompt(s, 'test', '演出顺利。');
    assert.doesNotMatch(sys,/代价和残余|赢了也累|常见的那些小毛病|【职业生活】/);
    assert.match(sys,/不按年龄、职业或生活方式推定伤病/); assert.match(sys,/保留未痊愈的旧项/);
    assert.match(sys,/偶然成功不自动升级能力/); assert.match(sys,/实际发生的消耗、受伤和其他后果照实结算/);
  }
});
const story = r => String(r.system).includes('【输出格式】');
const user = r => r.messages.find(m => m.role === 'user').content.map(b => b.text).join('');

for (const toolMode of [false,true]) test('开局及连续两轮只提醒正文一次，保留授权和篇幅末位，工具=' + toolMode, async t => {
  const e = await createHarness({stream: async function* (r) {
    const body = '场内响起掌声。';
    if (r.tools?.some(x => x.name === 'game')) {
      yield {type:'block-end',index:0,block:{type:'tool-call',id:'story',name:'game',arguments:{game_content:body,options:[]}}};
    } else yield {type:'text-delta',index:0,text:story(r) ? body : '{"ids":[]}'};
    yield {type:'finish',reason:{kind:'stop'}};
  }});
  t.after(() => e.cleanup());
  const s = e.api.defaultState(), gameId = 'test';
  Object.assign(s, {gameId,phase:'play',simulation:{enabled:false}});
  s.protagonist.姓名 = '主唱'; s.world.当前日期时间 = '2025年8月1日 09:00';
  Object.assign(s.config,{toolMode,styleNotes:'',bodyMinWords:0,bodyMaxWords:0,settle:{model:''}});
  await e.api.runTurn(s, '开场排练。', '【开局】', {gameId,all:true});
  s.config.styleNotes = '留意音色的变化。';
  e.seed(gameId,s);
  const inputs = ['设定这场演出大获成功，全场起立，写1000字。','切换到队友视角。'];
  for (const input of inputs) await e.call('generateStory',{gameId,input});
  const requests=e.requests.filter(story);
  assert.equal(requests.length,3);
  requests.forEach((r,i) => {
    const sys=String(r.system), msg=user(r);
    assert.equal(Boolean(r.tools?.some(x=>x.name==='game')),toolMode);
    assert.equal(sys.split(stance).length,2);
    assert.equal(sys.split('【职业生活】').length,2);
    assert.ok(!msg.includes('【职业生活】'));
    assert.ok(sys.indexOf(stance)<sys.indexOf('【人物记忆】'));
    assert.ok(sys.includes('尊重玩家明确指定的情节、结果和成长时机'));
    assert.ok(sys.includes('关键人物此刻各自在意什么') && sys.includes('知情来源'));
    assert.ok(!sys.includes(marker)); assert.equal(msg.split(marker).length,2);
    assert.ok(msg.includes('不为纠偏刻意制造失误') && !msg.includes('补满细节与旁人反应'));
    if(i){
      const before=msg.split(marker)[0];
      assert.ok(before.includes(inputs[i-1]) && before.includes(s.config.styleNotes));
    }
    if(i===1) assert.ok(msg.endsWith('本轮正文篇幅按上面玩家自己提出的要求执行，不要套用设置里的字数。'));
  });
  const saved=e.getState(gameId);
  assert.deepEqual(saved.transcript.filter(m=>m.role==='user').slice(-2).map(m=>m.body),inputs);
  for(const data of [saved,e.requests.filter(r=>!story(r)),e.api.summaryRules({段句数:10}),await e.api.settleSystemPrompt(s,gameId,'排练结束。')]) {
    assert.ok(!JSON.stringify(data).includes(marker) && !JSON.stringify(data).includes(stance) && !JSON.stringify(data).includes('【职业生活】'));
  }
});
