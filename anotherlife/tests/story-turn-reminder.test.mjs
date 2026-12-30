import test from 'node:test';
import assert from 'node:assert/strict';
import { readingPrompt } from '../lib/sensory-prefs.mjs';
import { createHarness } from './harness.mjs';

const marker = '【落笔前，回到人物本身】';
const stance = '【创作立场】';
const historyGuide = '【前文怎么用】';
const sceneGuide = '【现场与对白】';
const headings = ['① 叙事切入','② 时空与信息','③ 本轮任务','④ 人物与因果','⑤ 选材与新鲜度','⑥ 文风与镜头','⑦ 推进与落点'];

function plan(text) {
  const start = text.indexOf(headings[0]);
  assert.notEqual(start,-1,'缺少叙事切入');
  assert.equal(text.split(headings[0]).length,2,'只给一份导演模板');
  const rows = text.slice(start).split('\n',7).map(row => row.trim());
  assert.deepEqual(rows.map(row => row.split('：')[0]),headings);
  assert.match(rows[1],/原约.*明确变更.*共同往事.*依据/);
  assert.match(rows[5],/独特之处.*不照搬范例/);
  assert.match(rows[2],/过渡.*参与.*过程.*结果.*重大选择/);
  assert.match(rows[6],/具体进展.*停笔时的现场.*默认落在活动中.*指定终点/);
  assert.match(rows[6],/商量.*选项/);
  assert.match(rows[3],/有对白时.*说给谁.*听进/);
  assert.match(rows[4],/眼前.*细写.*顺势.*新意.*只记选中.*不列.*清单/);
  assert.doesNotMatch(rows[4],/能略过的是什么/);
  return rows;
}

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

// 提示只改变选材，不删前文。无前文也能写眼前，换输出模板也保留正文规则。
function checkScene(sys) {
  assert.equal(sys.split(sceneGuide).length,2);
  const start=sys.indexOf(sceneGuide), end=sys.indexOf('【输出格式】',start);
  assert.ok(start>sys.indexOf('【展开玩家输入】') && end>start);
  const scene=sys.slice(start,end);
  assert.match(scene,/有对白时.*说话人.*以为对方知道/);
  assert.match(scene,/双方都懂.*新变化.*读者.*核对细节.*长话照说.*逐字/);
  assert.match(scene,/随口.*听的人.*回应.*下一句/);
  assert.match(scene,/兴致.*小事.*旧话题.*不硬凑问答/);
  assert.match(sys,/物件.*方位.*一句.*定稿.*改口/);
  assert.match(sys,/副词.*动作.*轻重/);
  assert.match(sys,/当地日期.*赛果.*路线.*有把握/);
  assert.match(sys,/空档.*生活.*共同往事.*主角.*承诺/);
  assert.match(scene,/商量.*选项/);
  if(sys.includes(historyGuide)) {
    const memory=sys.slice(sys.indexOf(historyGuide),start);
    assert.match(memory,/旧事可以只影响.*旁白.*抢先/);
    assert.match(memory,/玩家点题.*触景生情.*回忆/);
  }
}

// 快进指定要到达的场景，不必从那里起笔；明确指定开场、略过和停点仍优先。
function checkTransition(sys) {
  const rules=sys.slice(sys.indexOf('【展开玩家输入】'),sys.indexOf('【输出格式】'));
  assert.match(rules,/快进到.*抵达.*不等于指定开场/);
  assert.match(rules,/直接切入.*自然过渡.*详略/);
  assert.match(rules,/明确指定.*写起.*略过.*写到……为止.*停/);
  assert.equal(sys.split('【场景与停点】').length,2);
  assert.match(rules,/过渡.*真正展开.*具体进展后停在活动中.*不要只写到抵达.*完整章节/);
  assert.match(rules,/指定的停点优先.*写全过程.*跳到事后.*下一站.*另有安排.*续场.*自然结束/);
  assert.doesNotMatch(sys,/具体互动可以自然完成|可自然收束或停在进行中|按本轮要求和事情进展自然收束/);
  assert.doesNotMatch(sys,/第一幕直接落在那里|日常衔接能带过就带过|就尽早写到事情本身/);
}

for (const toolMode of [false,true]) test('开局及连续两轮：快进可过渡，指定开场与篇幅优先，近场只提醒一次，工具=' + toolMode, async t => {
  const e = await createHarness({stream: async function* (r) {
    const body = '场内响起掌声。', think = '① 叙事切入：侧台，掌声渐起。';
    if (r.tools?.some(x => x.name === 'game')) {
      yield {type:'block-end',index:0,block:{type:'tool-call',id:'story',name:'game',arguments:{think,game_content:body,options:[]}}};
    } else yield {type:'text-delta',index:0,text:story(r) ? '<导演笔记>'+think+'</导演笔记>\n'+body : '{"ids":[]}'};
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
  const inputs = ['直接快进到周五晚上的演出，设定这场演出大获成功，全场起立，写1000字。',
    '切换到队友视角，不写路上，直接从庆功宴开席写起，写到散席为止。'];
  for (const input of inputs) await e.call('generateStory',{gameId,input});
  const requests=e.requests.filter(story);
  assert.equal(requests.length,3);
  const {prompts} = await e.call('promptOverrides');
  const panelOutput = prompts.find(p => p.key === 'output').default;
  assert.match(panelOutput,/普通文本.*调用 game/);
  const panelPlan = plan(panelOutput);
  const world = prompts.find(p => p.key === 'world').default;
  requests.forEach((r,i) => {
    const sys=String(r.system), msg=user(r);
    assert.equal(Boolean(r.tools?.some(x=>x.name==='game')),toolMode);
    assert.equal(sys.split(stance).length,2);
    assert.deepEqual(plan(sys),panelPlan);
    assert.ok(sys.includes(world) && world.includes('不在场'));
    assert.equal(sys.includes(historyGuide),i>0);
    assert.equal(sys.includes('【提交方式】'),toolMode);
    assert.equal(sys.includes('</导演笔记>'),!toolMode);
    checkTransition(sys); checkScene(sys);
    const reminder=msg.slice(msg.indexOf(marker));
    assert.doesNotMatch(reminder,/快进|按玩家指定的起点开场|慢写也从那里开始/);
    assert.match(reminder,/连贯.*这次想看的事/);
    assert.match(reminder,/旧事.*对方听.*顺着/);
    assert.match(reminder,/定稿.*勘误/);
    assert.match(reminder,/指定的范围和停点.*写出进展.*留在场中/);
    assert.match(sys,/场景还在进行.*当下接着做.*转场可以是提案/);
    assert.ok(!msg.includes(sceneGuide));
    assert.equal(sys.split('【职业生活】').length,2);
    assert.ok(!msg.includes('【职业生活】'));
    assert.ok(sys.indexOf(stance)<sys.indexOf('【人物记忆】'));
    assert.ok(sys.includes('尊重玩家明确指定的情节、结果和成长时机'));
    assert.ok(sys.includes('关键人物此刻各自在意什么') && sys.includes('知情来源'));
    assert.ok(!sys.includes(marker)); assert.equal(msg.split(marker).length,2);
    assert.ok(msg.includes('不为纠偏刻意制造失误') && !msg.includes('补满细节与旁人反应'));
    if(i){
      const before=msg.split(marker)[0];
      assert.ok(before.includes(inputs[i-1]) && before.includes('【作者补充的调整】'));
      assert.equal(sys.split(s.config.styleNotes).length,2);
      assert.ok(!msg.includes(s.config.styleNotes));
    }
    if(i===1) assert.ok(msg.endsWith('本轮正文篇幅按上面玩家自己提出的要求执行，不要套用设置里的字数。'));
  });
  const saved=e.getState(gameId);
  assert.deepEqual(saved.transcript.filter(m=>m.role==='user').slice(-2).map(m=>m.body),inputs);
  const last=saved.transcript.at(-1);
  assert.equal(last.body,'场内响起掌声。'); assert.match(last.think,/侧台，掌声渐起/);
  for(const data of [saved,e.requests.filter(r=>!story(r)),e.api.summaryRules({段句数:10}),await e.api.settleSystemPrompt(s,gameId,'排练结束。')]) {
    assert.ok(!JSON.stringify(data).includes(sceneGuide));
    assert.doesNotMatch(JSON.stringify(data),/【场景与停点】|一个话题聊完/);
    assert.ok(!JSON.stringify(data).includes(historyGuide) && !JSON.stringify(data).includes(headings[4]));
    assert.ok(!JSON.stringify(data).includes(marker) && !JSON.stringify(data).includes(stance) && !JSON.stringify(data).includes('【职业生活】'));
  }
});

test('近期原文只给一次：已完成的指令与仍有效的事实分开，先定场再写七项',async t=>{
  const e=await createHarness(); t.after(e.cleanup);
  const s=e.api.defaultState(); s.gameId='test'; s.phase='play'; s.simulation={enabled:false};
  s.protagonist.姓名='小叶'; s.world.当前日期时间='2026年5月1日 09:00';
  Object.assign(s.config,{styleBoost:false,toolMode:false,recentRounds:2,bodyMinWords:0,bodyMaxWords:0});
  s.transcript=[{seq:0,role:'assistant',body:'窗外很远的旧事',diffs:[]},
    {seq:1,role:'user',body:'这一段切到鼓手视角。'},{seq:1,role:'assistant',body:'排除的旧动作',excludeFromContext:true,diffs:[]},
    {seq:2,role:'user',body:'更正：他只是觉得好玩。'},{seq:2,role:'assistant',body:'约好了午后见。',diffs:[]}];
  s.story.current_message_index=3; e.seed(s.gameId,s);
  await e.call('savePerson',{person:'1'});
  const input='直接快进到两点碰头，写到试完音为止。';
  const {ok,text,steps}=await e.call('previewSystemPrompt',{gameId:s.gameId,input});
  assert.ok(ok && steps.find(x=>x.k==='最近正文').on);
  assert.ok(!text.includes('窗外很远的旧事') && !text.includes('排除的旧动作'));
  for(const item of [...s.transcript.slice(1).filter(m=>!m.excludeFromContext).map(m=>m.body),historyGuide]) assert.equal(text.split(item).length,2,item);
  assert.ok(text.indexOf('约好了午后见。')<text.indexOf(historyGuide) && text.indexOf(historyGuide)<text.indexOf(headings[0]));
  assert.match(text,/第一人称.*作者指令不当作主角言行/);
  checkTransition(text); checkScene(text);
  assert.match(text,/临时.*视角.*不自动续用/); assert.match(text,/人物刚知道.*读者/);
  assert.match(text,/同一个笑点/); assert.match(text,/慢写.*变化/);
  const rows=plan(text);
  assert.match(rows[0],/起笔.*衔接/);
  assert.match(rows[1],/发生.*传递.*获知/); assert.match(rows[5],/具体/);
  assert.ok(!text.includes(marker)); assert.deepEqual(e.getState(s.gameId).transcript,s.transcript);
});

test('只剩前情摘要时保留事实；明确要求回忆、逐字引语和独处均不被场景提示改写',async t=>{
  const e=await createHarness(); t.after(e.cleanup);
  const s=e.api.defaultState(); s.gameId='test'; s.protagonist.姓名='小叶';
  const fact='秋收前答应把缺角的红碗还给隔壁。', note='本轮独处，完整回忆借碗经过，逐字保留「等稻子黄了再来」。';
  s.summaries=[{start:0,end:2,content:fact}]; s.story.current_message_index=4;
  s.transcript=[{seq:3,role:'assistant',body:'不参与的往事。',excludeFromContext:true,diffs:[]}];
  Object.assign(s.config,{styleBoost:false,styleNotes:note,toolMode:false});
  const before=JSON.stringify([s.transcript,s.summaries]);
  for(const ggStory of [false,true]) {
    const sys=await e.api.storySystemPrompt(s,'独自整理旧物。',{all:true,ggStory});
    for(const text of [fact,note,historyGuide]) assert.equal(sys.split(text).length,2,text);
    assert.ok(sys.indexOf(fact)<sys.indexOf(historyGuide) && sys.indexOf(historyGuide)<sys.indexOf(sceneGuide));
    assert.doesNotMatch(sys,/不参与的往事。|【最近剧情（逐轮原文）】/);
    checkScene(sys); plan(sys);
  }
  assert.equal(e.requests.length,0);
  assert.equal(JSON.stringify([s.transcript,s.summaries]),before);
});

test('手改输出和世界规则仍整块覆盖，重置后恢复七项，正文规则不挤入定制模板',async t=>{
  const e=await createHarness(); t.after(e.cleanup);
  const s=e.api.defaultState(); s.gameId='test'; s.config.toolMode=true;
  const output='【输出格式】我的两行制作提示。',world='【世界怎么运转】保留作者的场外线。';
  for(const [key,text] of Object.entries({output,world})) await e.call('promptSave',{key,text});
  const read=()=>e.api.storySystemPrompt(s,'这一晚直接从收工后写起。',{all:true});
  const custom=await read(); assert.equal(custom.split(output).length,2); assert.equal(custom.split(world).length,2);
  assert.ok(!custom.includes(headings[4]) && !custom.includes('那七节'));
  assert.ok(!e.api.STORY_SUBMIT_TOOL.parameters.properties.think.description.includes('七节'));
  assert.ok(custom.includes('【展开玩家输入】') && custom.includes('【提交方式】'));
  checkTransition(custom); checkScene(custom);
  assert.equal(custom.includes('默认落在活动中'),false);
  await e.call('promptReset',{key:'output'}); const restored=await read(); plan(restored);
  assert.ok(restored.includes(world) && !restored.includes(output)); assert.equal(e.requests.length,0);
});

for (const toolMode of [false,true]) test('重发重建当轮选材，单段重写不带新导演任务或后文，工具='+toolMode,async t=>{
  const e=await createHarness({stream:async function*(r){
    const body='鼓手先试了脚下的踏板。';
    if(r.tools?.some(x=>x.name==='game')) yield {type:'block-end',index:0,block:{type:'tool-call',id:'story',name:'game',arguments:{game_content:body}}};
    else yield {type:'text-delta',index:0,text:story(r)||r.system.includes('【重写】') ? body : '{"ids":[]}'};
    yield {type:'finish',reason:{kind:'stop'}};
  }}); t.after(e.cleanup);
  const s=e.api.defaultState(),gameId='test',input='切到乐队，看看缺席这几周的变化。';
  Object.assign(s,{gameId,phase:'play',simulation:{enabled:false}}); s.protagonist.姓名='乐手';
  s.world.当前日期时间='2026年5月1日 09:00'; s.story.current_message_index=2;
  s.sensoryPrefs={enabled:true,emotion:true,intensity:'浓厚',parts:{肩颈:'重点'}};
  Object.assign(s.config,{toolMode,settle:{model:''},styleNotes:'听鼓点。'});
  s.transcript=[{seq:0,role:'assistant',body:'前一晚他寄走一张明信片。',diffs:[]},
    {seq:1,role:'user',body:input},{seq:1,role:'assistant',body:'待换旧版本。',diffs:[]}];
  e.seed(gameId,s); await e.call('regenFrom',{gameId,seq:1});
  const calls=e.requests.filter(story); assert.equal(calls.length,1);
  const [r]=calls,msg=user(r); plan(r.system); checkScene(r.system);
  assert.equal(msg.split(input).length,2); assert.equal(msg.split(marker).length,2);
  assert.ok(!r.system.includes(input) && !r.system.includes('待换旧版本。') && r.system.includes(historyGuide));
  assert.ok(r.system.includes('局部审美·浓厚') && r.system.includes('【情感表现与关系分寸·仅正文】'));
  assert.match(r.system,/换了人物.*同一个镜头/);
  const before=e.requests.length; await e.call('regenFrom',{gameId,seq:1,rewrite:true});
  assert.equal(e.requests.length,before+1); const rewrite=e.requests.at(-1);
  assert.match(rewrite.system,/只改写原文.*不推进剧情/);
  for(const x of [historyGuide,sceneGuide,'【场景与停点】',headings[4],marker,'前一晚他寄走一张明信片。','待换旧版本。']) assert.ok(!JSON.stringify(rewrite).includes(x));
});

// 只验证发往各模型的真实材料与回包落盘，不以模拟台词断言线上模型能选中正确停点。
for(const toolMode of [false,true])test('进入长场景与明确结束：整轮重发只换目标稿，时间、选项、小结从当下续接，工具='+toolMode,async t=>{
  const where='老戏院二层',clock='2025年6月2日 15:25:00',now='台上响起锣声。她凑过来问他刚才听懂了几句。';
  const e=await createHarness({fetchImpl(){throw Error('offline')},stream:async function*(r){
    const output=story(r)?now:r.system.includes('后台变量结算器')?
      {world:{当前日期时间:clock,当前地点:where},summary:'戏还在演。',paidExpenses:[],sharedEvents:[]}:{ids:['p.姓名']};
    if(story(r)&&toolMode)yield {type:'block-end',index:0,block:{type:'tool-call',id:'s',name:'game',arguments:{game_content:output,options:[]}}};
    else yield {type:'text-delta',index:0,text:typeof output==='string'?output:JSON.stringify(output)};
    yield {type:'finish',reason:{kind:'stop'}};
  }});t.after(e.cleanup);
  const s=e.api.defaultState(),gameId='test',input='直接快进到周一下午三点，散会后去车站接朋友看戏。她六点还有趟车。';
  Object.assign(s,{gameId,phase:'play',simulation:{enabled:false}});s.protagonist.姓名='周乐';s.world.当前日期时间='2025年6月2日 11:00:00';
  Object.assign(s.config,{toolMode,storyTools:false,styleBoost:false,styleNotes:'留意听戏人的反应。',settle:{provider:'test',model:'s'},retrieve:{provider:'test',model:'r'}});
  s.story.current_message_index=2;s.transcript=[{role:'assistant',seq:0,body:'她买了戏票。',diffs:[]},{role:'user',seq:1,body:input},
    {role:'assistant',seq:1,body:'旧稿已经散场。',diffs:[]}];e.seed(gameId,s);
  await e.call('regenFrom',{gameId,seq:1});const replay=await e.api.loadState(gameId),u=replay.transcript.at(-2);
  assert.equal(replay.world.当前日期时间,clock);assert.equal(replay.world.当前地点,where);assert.equal(replay.transcript.at(-1).body,now);
  assert.equal(replay.transcript.at(-1).summary,'戏还在演。');assert.equal(u.body,input);assert.equal(u.sent??u.body,input);
  assert.equal(u.ctx.check.rev,(await e.call('ping',{gameId})).rev);assert.match(u.ctx.check.rev,/^host-v\d+-\d+\.\d+\.\d+-[a-f0-9]{12}$/);
  assert.equal(u.ctx.check.recall.source,'off');assert.equal(u.ctx.check.overrides.length,0);
  const finish='接着看完这出戏，再送她去车站，写到检票为止。';
  await e.call('generateStory',{gameId,input:finish});const stories=e.requests.filter(story);
  assert.equal(stories.length,2);assert.equal(e.requests.filter(r=>r.system.includes('上下文筛选器')).length,2);
  for(const [i,r] of stories.entries()){
    checkTransition(r.system);plan(r.system);assert.equal(user(r).split(i?finish:input).length,2);
    assert.doesNotMatch(r.system,/旧稿已经散场|炒肝|选座→|host-v\d+-/);
    assert.match(user(r),/一个话题聊完，不等于整场结束/);
    if(toolMode)assert.match(r.tools.find(x=>x.name==='game').parameters.properties.summary.description,/正进行到哪一步/);
  }
  const settle=e.requests.filter(r=>r.system.includes('后台变量结算器'));assert.equal(settle.length,2);
  for(const r of settle){assert.match(r.system,/实际停下的那一刻.*预计结束时间.*选项提前结算/);assert.doesNotMatch(JSON.stringify(r),/【场景与停点】|一个话题聊完|host-v\d+-/);}
  const saved=JSON.parse((await e.call('exportSession',{gameId})).json).state;
  assert.equal(saved.transcript.find(x=>x.role==='user'&&x.seq===1).ctx.check.rev,u.ctx.check.rev);
});

test('镜头组织与档位独立：不靠编动作、凑清单或固定次序写深，单段重写不加新任务',()=>{
  for (const intensity of ['轻度','中度','浓厚']) {
    const prefs={enabled:true,emotion:true,parts:{容貌:'偏爱',身姿:'重点'},intensity};
    const q=readingPrompt(prefs), [daily,adult]=q.split('【成人审美范围】');
    assert.match(daily,/细看.*顺序/); assert.match(adult,/偏好.*取景.*次序/);
    assert.match(adult,/为特写.*不适.*动作/);assert.ok(adult.includes('局部审美·'+intensity));
    if(intensity==='浓厚'){
      assert.match(adult,/一小段的主体.*静止.*写深/);
      assert.doesNotMatch(adult,/衣料的垂落与贴合.*再接回原来的话头/);
    }
    for(const x of [readingPrompt(prefs,true),readingPrompt({...prefs,enabled:false}),readingPrompt({...prefs,parts:{}})])assert.doesNotMatch(x,/偏好决定取景/);
  }
});
