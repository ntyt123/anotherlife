import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness, clone } from './harness.mjs';
import { createSimulation } from '../lib/generic-simulation.mjs';
import {checkExpenses} from '../lib/expense-evidence.mjs';
import {storyPhoneBodyHash} from '../lib/story-phone.mjs';

const date = time => '2012年8月25日 星期六 ' + time + ':00 晴';
const args = { gameId: 'test' };
const update = (time, label) => ({
  world: { 当前日期时间: date(time) }, protagonist: { 特点: [label] },
  chars: [{ 姓名: '同伴甲', 当前想法: label }], sceneNpcs: ['同伴甲'], summary: label,
});
const clock = d => d.path.join('.') === 'world.当前日期时间';
async function fixture(t, simulation, legacy = false) {
  let reply, kind;
  const e = await createHarness({ stream: async function* () {
    yield { type: 'text-delta', index: 0, text: JSON.stringify(reply) };
    yield { type: 'finish', reason: { kind } };
  }});
  t.after(e.cleanup);
  const s = e.api.defaultState();
  Object.assign(s, args, { phase: 'play', simulation: simulation ? createSimulation() : { enabled: false } });
  s.simulation.enabled = simulation;
  s.simulation.setupReady = true;
  s.config.settle = { provider: 'test', model: 'test' };
  s.config.scentByAI = false;
  Object.assign(s.protagonist, { 姓名: '样本甲', 年龄: 25, 金钱: 100, 特点: ['轮前特点'] });
  s.npcs = [{ 姓名: '同伴甲', actorId: 'mate', 年龄: 27, 性别: '男', 当前想法: '轮前想法', 最近出场: 2 }];
  s.world.当前日期时间 = date('19:45'); s.world.当前地点 = '原地点';
  s.story.current_message_index = 4;
  e.api.tickSockScent(s, '');
  const start = s.story.sockTick;
  const diffs = [];
  function apply(path, to) {
    const d = { path, to }; e.api.applyDiffs(s, [d]); diffs.push(d);
  }
  // 已落盘的兜底，以及旧版直接在同一轮追加的多轮重核。
  for (const time of legacy ? ['20:30','21:15','21:30'] : ['20:30']) {
    apply(['world','当前日期时间'], date(time));
    apply(['protagonist','特点'], ['旧结算' + time]);
    apply(['npcs',0,'当前想法'], '旧结算' + time);
  }
  apply(['world','当前地点'], '旧结算地点');
  if (simulation) {
    apply(['protagonist','金钱'], 125);
    apply(['protagonist','物品'], [{ 名字: '徽章', 来历: '系统奖励' }]);
  }
  s.story.sockTick = start + (legacy ? 105 : 45);
  diffs.push({path:['story','sockTick'],by:'runtime',_had:true,_prev:start,to:start+45});
  s.transcript = [{seq:3,role:'user',body:'玩家的原始更正'},
    {seq:3,role:'assistant',body:'同伴甲收拾好行李。',textVersion:'v3',summary:'原小结',diffs,issues:[]}];
  e.seed('test', s);
  const run = (value, finish = 'stop') => { reply = value; kind = finish; return e.call('regenerateLatestVars', args); };
  return { e, run, start };
}

for (const modern of [false, true]) {
  const mode = modern ? '模拟局' : '普通局';
  for (const legacy of [false,true]) test(mode + (legacy ? '旧追加链' : '兜底后') + '连续重算只从轮前快照替换一次', async t => {
    const { e, run, start } = await fixture(t, modern, legacy);
    for (const [time,label,minutes] of [['20:30','第一次重算',45],['20:00','第二次重算',15]]) {
      const value = update(time, label);
      if (modern) Object.assign(value.protagonist, { 金钱: 999, 物品: [] });
      await run(value);
      const r = e.requests.at(-1), req = JSON.stringify(r.messages);
      for (const marker of [date('19:45'),'轮前特点','轮前想法','原地点']) assert.ok(r.system.includes(marker), marker);
      assert.doesNotMatch(r.system, /旧结算|第一次重算/);
      assert.doesNotMatch(req, /上一轮的变量结算没成功/);
      assert.match(req, /玩家的原始更正/); assert.match(req, /同伴甲收拾好行李/);
      const z = e.getState('test'), last = z.transcript.at(-1);
      assert.equal(z.world.当前日期时间, date(time)); assert.equal(z.world.当前地点, '原地点');
      assert.equal(z.story.sockTick, start + minutes); assert.equal(z._lastDh, minutes / 60);
      assert.equal(last.diffs.filter(clock).length, 1); assert.equal(last.diffs.find(clock)._prev, date('19:45'));
      assert.equal(last.diffs.filter(d => d.path.join('.') === 'protagonist.特点').length, 1);
      assert.equal(last.textVersion, 'v3'); assert.equal(last.summary, label);
      assert.deepEqual(z.protagonist.特点, [label]); assert.equal(z.npcs[0].当前想法, label);
      assert.equal(z.npcs[0].最近出场, 3);
      if (modern) { assert.equal(z.protagonist.金钱,125); assert.equal(z.protagonist.物品[0].名字,'徽章'); }
      await e.api.truncateFrom(z,3);
      assert.equal(z.world.当前日期时间,date('19:45')); assert.equal(z.story.sockTick,start);
      assert.equal(z.protagonist.金钱,100); assert.deepEqual(z.protagonist.特点,['轮前特点']);
      assert.equal(z.npcs[0].最近出场,2); assert.equal(z.npcs[0].当前想法,'轮前想法');
    }
    assert.equal(e.requests.length,2);
  });
  test(mode + '截断、空包或遗失原有时间更新时不发布临时回退', async t => {
    const { e, run } = await fixture(t,modern);
    const before = clone(e.getState('test'));
    for(const [value,kind] of [[update('20:00','半截'),'length'],[{}],[{summary:'只给了摘要'}],[{world:{当前日期时间:''}}]]) {
      await assert.rejects(run(value,kind));
      assert.deepEqual(e.getState('test'),before);
    }
    assert.equal(e.requests.length,4);
  });
}

for (const modern of [false,true]) {
  const mode = modern ? '模拟局' : '普通局';
  test(mode + '旧档时间仅有 from 且缺失计时游标差分，按轮前时间重建', async t => {
    const {e,run,start} = await fixture(t,modern,true);
    const s = e.getState('test'), last = s.transcript.at(-1);
    last.diffs = last.diffs.filter(d => d.path.join('.') !== 'story.sockTick');
    for (const d of last.diffs.filter(clock)) { d.from = d._prev; delete d._prev; delete d._had; }
    e.seed('test',s);
    await run(update('20:00','核对'));
    const out=e.getState('test'); assert.equal(out._lastDh,0.25);
    await e.api.truncateFrom(out,3); assert.equal(out.story.sockTick,start);
  });
  test(mode + '同一路径后续手改冲突先拦截，不花一次请求', async t => {
    const {e,run} = await fixture(t,modern);
    await e.call('editState',{...args,path:['protagonist','特点'],value:['玩家手改']});
    const saved=e.getState('test');
    await assert.rejects(run(update('20:00','重算')),/已有其他修改/);
    assert.deepEqual(e.getState('test'),saved); assert.equal(e.requests.length,0);
  });
}

const aug=2012*12+7,sept='2012年9月3日 12:31',oct='2012年10月3日 18:10';
const endAt=(time,extra={})=>({summary:'经过一段时间',world:{当前日期时间:time},protagonist:{金钱:9999},...extra});
const monthlyRows=s=>s.transcript.at(-1).diffs.filter(d=>d.by==='monthly');
async function simulatedMonth(t,{cursor=aug,expense=20,missed=false}={}) {
  const {e,run}=await fixture(t,true),s=e.getState('test');
  s.protagonist.收支={月收入:100,月支出:expense};s._收支结算月=cursor;
  if(missed)s.transcript.at(-1).diffs.find(clock).to=s.world.当前日期时间=sept;
  e.seed('test',s);
  return {e,run:async(time,extra)=>{await run(endAt(time,extra));return e.getState('test');}};
}
for(const missed of [true,false])test('模拟重算只补未结月份，保留原奖励且整轮可逆：'+(missed?'旧档已到下月，游标滞后':'首次修正为跨月'),async t=>{
  const {e,run}=await simulatedMonth(t,{missed});
  for(const [time,expected,n] of [[sept,205,1],[sept,205,1],[oct,285,2],[oct,285,2]]){
    const s=await run(time),ds=monthlyRows(s);
    assert.equal(s.protagonist.金钱,expected);assert.equal(s._收支结算月,aug+n);
    assert.equal(ds.length,n);assert.equal(ds[0]._prev,125);assert.equal(ds.at(-1).to,expected);
    assert.equal(s.transcript.at(-1).diffs.filter(d=>d.path[0]==='_收支结算月').length,n);
    assert.equal(s.protagonist.物品[0].名字,'徽章');
    await e.api.truncateFrom(s,3);assert.equal(s.protagonist.金钱,100);assert.equal(s._收支结算月,aug);
  }
  assert.equal(e.requests.length,4);
});

test('模拟重算已确认的手动入账不再发；日期向前纠正也不能越过已结月份再领',async t=>{
  const {e,run}=await simulatedMonth(t,{missed:true});await e.call('settleNow',args);
  for(const time of [sept,date('20:00'),sept]) {
    const s=await run(time);assert.equal(s.protagonist.金钱,205);assert.equal(s._收支结算月,aug+1);assert.equal(monthlyRows(s).length,1);
  }
  const next=await run(oct);assert.equal(next.protagonist.金钱,285);assert.equal(next._收支结算月,aug+2);
  await e.api.truncateFrom(next,3);assert.equal(next.protagonist.金钱,100);assert.equal(next._收支结算月,aug);
});

test('模拟旧档有本轮月款但缺游标差分，只修基准；下一月不重放，删轮还原起点',async t=>{
  const {e,run}=await simulatedMonth(t,{missed:true});const s=e.getState('test');
  s.transcript.at(-1).diffs.push({path:['protagonist','金钱'],_had:true,_prev:125,from:125,to:205,by:'monthly'});
  s.protagonist.金钱=205;e.seed('test',s);
  const out=await run(sept);assert.equal(out.protagonist.金钱,205);assert.equal(out._收支结算月,aug+1);
  const later=await run(oct);assert.equal(later.protagonist.金钱,285);assert.equal(monthlyRows(later).length,2);
  await e.api.truncateFrom(later,3);assert.equal(later._收支结算月,aug);assert.equal(later.protagonist.金钱,100);
});

test('模拟局重算只恢复收支游标，无收入支出不写金额，原本没有游标时删轮仍为空',async t=>{
  const {e,run}=await simulatedMonth(t);const s=e.getState('test');delete s._收支结算月;s.protagonist.收支={};e.seed('test',s);
  const out=await run(sept);assert.equal(out._收支结算月,aug+1);assert.equal(monthlyRows(out).length,0);
  await e.api.truncateFrom(out,3);assert.equal(out._收支结算月,undefined);
});

test('模拟重算负净额一次补两月，拒绝未完成的结算且后续不重复扣',async t=>{
  const {e,run}=await simulatedMonth(t,{expense:126.25});const start=e.getState('test');
  const s=await run(oct);assert.equal(s.protagonist.金钱,72.5);assert.equal(s._收支结算月,aug+2);
  assert.equal(monthlyRows(s).length,1);assert.equal((await run(oct)).protagonist.金钱,72.5);
  const before=e.getState('test');await assert.rejects(run(''));assert.deepEqual(e.getState('test'),before);
  assert.equal(start.protagonist.金钱,125);
});

for(const [label,cursor,time,extra,month] of [['初次',null,sept,{},aug+1],['重置时间',aug,sept,{resetIncomeBaseline:true},aug+1],['跳过年代',aug,'2023年8月25日 18:00',{},aug+132]])
  test('模拟重算'+label+'只定基准，不凭空补款',async t=>{
    const {run}=await simulatedMonth(t,{cursor});const s=await run(time,extra);
    assert.equal(s._收支结算月,month);assert.equal(s.protagonist.金钱,125);assert.equal(monthlyRows(s).length,0);
  });

test('普通重算跨月从原余额结一次，退回本月不再发薪',async t=>{
  const {e,run}=await fixture(t,false);
  const s=e.getState('test');s._收支结算月=2012*12+7;s.protagonist.收支={月收入:100,月支出:20};e.seed('test',s);
  for(const time of ['2012年9月1日 10:00','2012年9月1日 11:00',date('20:00')]){
    await run({world:{当前日期时间:time},summary:'新时间'});
    const out=e.getState('test');assert.equal(out.protagonist.金钱,time.includes('9月')?180:100);
    await e.api.truncateFrom(out,3);assert.equal(out.protagonist.金钱,100);assert.equal(out._收支结算月,2012*12+7);
  }
});

test('模拟补充职业变更只留下轮前到最终的记录，用原轮号，演员身份不漂移',async t=>{
  const {e,run}=await fixture(t,true);
  const s=e.getState('test');s.simulation.careers=[{id:'role',actorId:'player',title:'学徒'}];e.seed('test',s);
  let id;
  for(const title of ['领班','组长']){
    await run({...update('20:00',title),chars:[{姓名:'新同事',年龄:30,性别:'男'}],simulationUpdates:{careers:[{id:'role',actorId:'player',title}]}});
    const out=e.getState('test');const history=out.simulation.careers[0].history;
    assert.equal(history.length,1);assert.equal(history[0].title,'学徒');assert.equal(history[0].turn,3);
    assert.equal(out.npcs.length,2);id ||= out.npcs[1].actorId;assert.ok(id);assert.equal(out.npcs[1].actorId,id);
    await e.api.truncateFrom(out,3);assert.equal(out.npcs.length,1);assert.equal(out.simulation.careers[0].title,'学徒');
  }
});

test('首轮未留下任何结算差分可以直接重算，空容器与错误包不发布',async t=>{
  const {e,run}=await fixture(t,true);const s=e.getState('test'),last=s.transcript.at(-1);
  e.api.rollbackDiffs(s,last.diffs);last.diffs=[];last.issues=[{step:'settle',why:'首轮失败'}];e.seed('test',s);
  for(const value of [{world:{}},{error:'bad'}]){
    await assert.rejects(run(value));assert.deepEqual(e.getState('test'),s);
  }
  await run(update('20:00','正常结果'));const out=e.getState('test');
  assert.equal(out.world.当前日期时间,date('20:00'));assert.equal(out.transcript.at(-1).diffs.filter(clock).length,1);
  assert.ok(!out.transcript.at(-1).issues?.some(x=>x.step==='settle'));
});

const payQuote='样本甲起身去柜台把三十四块钱的账结了',payment={付款人:'样本甲',金额:34,原文:payQuote};
const paidBody='外面下起了雨。'+payQuote+'——主食二十四，其他十元，朋友没跟他抢。';
const cashRow=d=>d.path.join('.')==='protagonist.金钱';
test('主角日常实付只凭当轮真实、唯一、完整的收据；金额与原文逐笔核，重复和不明不猜',()=>{
  const s={protagonist:{姓名:'样本甲',货币名:'人民币',金钱:100.06}};
  const check=(v=payment,b=paidBody,more=[],opts={})=>checkExpenses(s,b,[v,...more],[],opts);
  assert.equal(check().next,66.06);
  const another={付款人:'样本甲',金额:12.35,原文:'样本甲扫码付了12.35元'};
  assert.equal(check(payment,paidBody+'\n'+another.原文+'。',[another]).next,53.71);
  assert.equal(checkExpenses(s,paidBody,undefined,[]).next,undefined);
  for(const entry of [{金额:35},{付款人:'同伴甲'},{金额:'34'},{金额:-34},{金额:1.005},{原文:'样本甲花了三十四元'},null])
    assert.match(check(entry?{...payment,...entry}:null).why,/未另扣/);
  assert.match(check(payment,paidBody,[payment]).why,/重复/);
  const repeated={...payment,原文:'样本甲付了34元'};
  assert.match(check(payment,paidBody+'\n'+repeated.原文+'。',[repeated]).why,/重复/);
  for(const body of ['「'+payQuote+'。」','上次'+payQuote,'如果'+payQuote,'<think>\n'+paidBody+'\n</think>',':::wechat\n'+paidBody+'\n:::',paidBody+'\n'+paidBody,payQuote+'吗？'])
    assert.match(check(payment,body).why,/未另扣/);
  for(const 原文 of ['样本甲想支付34元','样本甲并没有支付34元','样本甲看着同伴甲付了34元','样本甲的朋友付了34元','样本甲说她付了34元','样本甲付了34元5角','样本甲付了34元或更多','样本甲付了34美元','样本甲付了三十四万块钱'])
    assert.match(check({...payment,原文},原文+'。').why,/未另扣/,原文);
  assert.match(check(payment,paidBody,[],{blocked:true}).why,/不完整/);
  s.protagonist.货币名='美元';assert.match(check().why,/本币/);
  s.protagonist.货币名='人民币';s.protagonist.金钱=2;assert.match(check().why,/余额不足/);
});
async function paidFixture(t,modern=true){
  const {e,run}=await fixture(t,modern),s=e.getState('test'),a=s.transcript.at(-1);
  Object.assign(s.protagonist,{货币名:'人民币',金钱:100,收支:{月收入:100,月支出:20}});
  s.starting={protagonist:{金钱:100}};s._收支结算月=aug;
  Object.assign(a,{body:paidBody,phoneEventsBodyHash:storyPhoneBodyHash(paidBody),simulationTurnComplete:true});
  a.diffs=a.diffs.filter(d=>!cashRow(d));e.seed('test',s);
  const recalc=async (opts={})=>{await run({summary:'结清。',paidExpenses:[payment],world:{当前日期时间:sept},...opts});return e.getState('test');};
  return {e,run,recalc};
}
for (const modern of [false,true])test('日常付款与月结独立，反复重算与回退不重复 '+modern,async t=>{
  const {e,recalc}=await paidFixture(t,modern);
  for(let i=0;i<3;i++){
    const s=await recalc(modern?{protagonist:{金钱:666}}:{}),a=s.transcript.at(-1);
    assert.equal(s.protagonist.金钱,146);assert.equal(a.diffs.filter(cashRow).length,2);
    assert.equal(a.diffs.filter(d=>d.by==='paidExpense').length,1);assert.equal(monthlyRows(s).length,1);
    assert.equal(a.expenseCheck.state,modern && i?'已有资金差分':'凭据补差');
    assert.equal(a.expenseCheck.submitted,1);assert.doesNotMatch(JSON.stringify(a.expenseCheck),/三十四/);
    assert.ok(!a.issues?.some(x=>x.why.startsWith('日常实付')));
    await e.api.truncateFrom(s,3);assert.equal(s.protagonist.金钱,100);assert.equal(s._收支结算月,aug);
  }
  assert.equal(e.requests.length,3);assert.match(e.requests[0].system,/paidExpenses.*只列总额/);
  assert.ok(e.requests[0].tools.some(x=>x.parameters.required.includes('paidExpenses')));
});
test('旧档模拟重算只补月结之外的实付；缺凭据、已扣、其他已提交资金及坏回包保持安全',async t=>{
  const {e,recalc,run}=await paidFixture(t);const m=await recalc({paidExpenses:undefined});
  assert.equal(m.protagonist.金钱,180);assert.equal(m.transcript.at(-1).expenseCheck.state,'未提交');
  const first=await recalc(),second=await recalc();assert.equal(first.protagonist.金钱,146);assert.equal(second.protagonist.金钱,146);
  assert.deepEqual(second.transcript.at(-1).diffs.filter(cashRow).map(d=>[d._prev,d.to,d.by]),[[100,180,'monthly'],[180,146,'paidExpense']]);
  await assert.rejects(run({summary:'截断',paidExpenses:[payment]},'length'));assert.deepEqual(e.getState('test'),second);
  for(const value of [146,173]){
    const st=clone(m);st.protagonist.金钱=value;st.transcript.at(-1).diffs.push({path:['protagonist','金钱'],_had:true,_prev:180,to:value});e.seed('test',st);
    const checked=await recalc();assert.equal(checked.protagonist.金钱,value);assert.equal(checked.transcript.at(-1).diffs.filter(cashRow).length,2);
    if(value===173)assert.equal(checked.transcript.at(-1).expenseCheck.state,'待核');
  }
});
test('重算不能把手工余额、正文被改、旧差分不连续、币种不明当作漏扣；反复核对不洗白证据',async t=>{
  const {e,recalc}=await paidFixture(t);const m=await recalc({paidExpenses:[]});
  for(const edit of [(s,a)=>s.protagonist.金钱=181,(s,a)=>a.phoneEventsBodyHash='other',(s,a)=>a.textVersion='other',
    (s,a)=>a.simulationTurnComplete=false,(s,a)=>a.diffs.find(cashRow)._prev=101,(s,a)=>s.protagonist.货币名='外币']){
    const st=clone(m);edit(st,st.transcript.at(-1));e.seed('test',st);
    for(let i=0;i<2;i++){
      const s=await recalc();assert.equal(s.protagonist.金钱,st.protagonist.金钱);
      const a=s.transcript.at(-1);assert.equal(a.expenseCheck.state,'待核');assert.ok(!a.issues?.some(x=>x.why.includes('日常实付')));
    }
  }
});
test('首算实际请求支持独立凭据，模型已扣、只给凭据、重复凭据与跨月分别结算',async t=>{
  let response;
  const e=await createHarness({fetchImpl(){throw Error('offline')},stream:async function*(r){
    const reply=r.system.includes('上下文筛选器')?{ids:['p.姓名']}:r.system.includes('后台变量结算器')?response:paidBody;
    yield {type:'text-delta',index:0,text:typeof reply==='string'?reply:JSON.stringify(reply)};
    yield {type:'finish',reason:{kind:'stop'}};
  }});t.after(e.cleanup);
  for(const [amount,rows,expected,status] of [[66,[payment],146,'已有资金差分'],[undefined,[payment],146,'凭据补差'],[undefined,[payment,payment],180,'待核'],[undefined,undefined,180,'未提交'],[74,[payment],154,'待核']]){
    const s=e.api.defaultState();Object.assign(s,args,{phase:'play',simulation:{enabled:false}});
    Object.assign(s.protagonist,{姓名:'样本甲',金钱:100,货币名:'人民币',收支:{月收入:100,月支出:20}});
    s.world.当前日期时间=date('19:45');s._收支结算月=aug;
    Object.assign(s.config,{settle:{provider:'test',model:'s'},retrieve:{provider:'test',model:'r'},toolMode:false,scentByAI:false});
    response={world:{当前日期时间:sept},summary:'结清账单。',...(amount!=null?{protagonist:{金钱:amount}}:{}),paidExpenses:rows};
    await e.api.runTurn(s,'结账。','结账。',args);const a=s.transcript.at(-1);
    assert.equal(a.expenseCheck.state,status);assert.equal(s.protagonist.金钱,expected);assert.equal(monthlyRows(s).length,1);
    assert.ok(!a.issues?.some(x=>String(x.why).includes('日常实付')));
    assert.doesNotMatch(JSON.stringify((await e.call('turnProgress',args))?.why||{}),/日常实付/);
    assert.equal(s.protagonist.paidExpenses,undefined);assert.equal(s.paidExpenses,undefined);
    await e.api.truncateFrom(s,a.seq);assert.equal(s.protagonist.金钱,100);
  }
});
