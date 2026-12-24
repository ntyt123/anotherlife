import { SCENT_TEXT_SYNC_PROMPT } from '../lib/scent-text-sync.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness, clone } from './harness.mjs';
import { isAdultTextSyncActor } from '../lib/scent-text-sync.mjs';
const stream = text => (async function* () { yield { type: 'text-delta', index: 0, text }; yield { type: 'finish', reason: { kind: 'stop' } }; })();
const requests = e => e.requests.filter(r => String(r.system).includes(SCENT_TEXT_SYNC_PROMPT));
async function fixture({ blank = false, ai = true, age = 30, birthday = '', parts = ['袜子'], badWear = false } = {}) {
  const e = await createHarness({ stream: r => {
    if (String(r.system).includes('补录某个角色的穿着')) return stream(JSON.stringify({ 穿着: badWear ? {} : Object.fromEntries(parts.map(k => [k, { 物品: '日常棉' + k, 稀有度: 'N', 状态: '', 简介: '日常轮换使用，洗后仍能看见细小折痕', 穿着时长: '一整天', 气味: blank ? '' : '带点汗味', 气味强度: 999, 穿着小时: 999 }])) }));
    throw new Error('意外模型请求');
  } });
  const s = e.api.defaultState(); s.gameId = 'test'; s.phase = 'play'; s.simulation = { enabled: false }; s.config.scentByAI = ai; s.config.settle = { provider: 'test', model: 'test' }; s.world.当前日期时间 = '2026年11月6日 12:00'; s.story.underSeedV2 = 1;
  s.protagonist.姓名 = '主角'; s.protagonist.性别 = '男'; s.protagonist.年龄 = 30;
  const clothes = () => Object.fromEntries(['内衣','内裤','袜子'].map(k => [k, { 物品: '日常棉' + k, 稀有度: 'N', 状态: '', 简介: '日常轮换使用，洗后仍能看见细小折痕', 气味: '旧的普通衣物记录。', 气味强度: 68, 穿着小时: 36, 穿着时长: '1天12小时', 材质: '棉', ...(k === '袜子' ? { _上一双: '日常棉袜子' } : {}) }]));
  s.npcs = [{ actorId: 'a', 姓名: '目标甲', 性别: '女', 年龄: age, 生日: birthday, 穿着: clothes() }, { actorId: 'b', 姓名: '其他乙', 性别: '女', 年龄: 30, 穿着: clothes() }];
  s.transcript = [{ role: 'assistant', seq: 0, body: '目标甲与其他乙在整理资料。', diffs: [], options: [], issues: [] }]; s.story.current_message_index = 1;
  e.seed('test', s); const loaded = await e.api.loadState('test'); e.seed('test', loaded); return { e, before: clone(loaded) };
}
test('刷新穿着仅请求一次，采用这一份回复的文案并保留数值',async t=>{
  const {e,before}=await fixture();t.after(e.cleanup);const result=await e.call('refreshWear',{gameId:'test',name:'目标甲'});
  assert.equal(requests(e).length,0);assert.equal(e.requests.length,1);assert.deepEqual(clone(result.issues),[]);
  const x=e.getState('test').npcs[0].穿着.袜子;assert.equal(x.气味,'带点汗味');assert.equal(x.气味强度,68);assert.equal(x.穿着小时,36);
  assert.equal(x._scentTextSync,undefined);assert.notEqual(x.穿着时长,'一整天');assert.equal(x._上一双,before.npcs[0].穿着.袜子._上一双);
  assert.doesNotMatch(String(e.requests[0].system),/一句短语|另按数值同步/);
});
test('仅更新目标的已重生成部位，同人其他部位和另一人全部不变', async () => {
  const { e, before } = await fixture(); try { await e.call('refreshWear', { gameId: 'test', name: '目标甲' }); const s = e.getState('test'); assert.deepEqual(s.npcs[1], before.npcs[1]); for (const k of ['内衣','内裤']) assert.deepEqual(s.npcs[0].穿着[k], before.npcs[0].穿着[k]); assert.equal(e.requests.length, 1); } finally { e.cleanup(); }
});
test('重生成贴身衣物的补值也隔离目标，不碰其他部位和全档', async () => {
  const { e, before } = await fixture({ parts: ['内衣'] }); try { await e.call('refreshWear', { gameId: 'test', name: '目标甲' }); const s = e.getState('test'); assert.deepEqual(s.npcs[1], before.npcs[1]); assert.deepEqual(s.npcs[0].穿着.袜子, before.npcs[0].穿着.袜子); assert.deepEqual(s.npcs[0].穿着.内裤, before.npcs[0].穿着.内裤); assert.equal(s.story.underSeedV2, before.story.underSeedV2); assert.equal(requests(e).length, 0); assert.equal(e.requests.length, 1); } finally { e.cleanup(); }
});
test('多部位重生成不追加同步，最终衣物纳入可回退diff', async () => {
  const { e, before } = await fixture({ parts: ['袜子','内衣','内裤'] }); try { await e.call('refreshWear', { gameId: 'test', name: '目标甲' }); const s = e.getState('test'); assert.equal(requests(e).length, 0); assert.equal(e.requests.length, 1); const ds = s.transcript[0].diffs; assert.equal(ds.length, 3); assert.ok(ds.every(d => d._had && Object.hasOwn(d, '_prev'))); e.api.rollbackDiffs(s, ds); assert.deepEqual(clone(s.npcs[0].穿着), before.npcs[0].穿着); } finally { e.cleanup(); }
});
test('同件衣物漏回文案保留旧文和数值，无失败标记也不重试',async t=>{
  const {e,before}=await fixture({blank:true});t.after(e.cleanup);const r=await e.call('refreshWear',{gameId:'test',name:'目标甲'});
  assert.equal(requests(e).length,0);assert.equal(r.issues.length,0);const x=e.getState('test').npcs[0].穿着.袜子;
  assert.equal(x.气味,before.npcs[0].穿着.袜子.气味);assert.equal(x.气味强度,68);assert.equal(x._scentTextSync,undefined);assert.equal(e.requests.length,1);
});
test('不开AI文案时服饰请求仍仅一次，不触发独立同步', async () => {
  const { e } = await fixture({ ai: false }); try { await e.call('refreshWear', { gameId: 'test', name: '目标甲' }); assert.equal(requests(e).length, 0); assert.equal(e.requests.length, 1); } finally { e.cleanup(); }
});
test('未成年、生日推算未成年或年龄未知不进入新增文案同步', async () => {
  for (const options of [{ age: 17 }, { age: '', birthday: '2011-01-01' }, { age: '', birthday: '' }]) { const { e } = await fixture(options); try { await e.call('refreshWear', { gameId: 'test', name: '目标甲' }); assert.equal(requests(e).length, 0); assert.equal(e.getState('test').npcs[0].穿着.袜子.气味, ''); } finally { e.cleanup(); } }
  assert.equal(isAdultTextSyncActor({ 性别: '女', 生日: '2011-01-01' }, '2026-11-06'), false);
});
test('衣物生成本身失败时，整项不保存、不触发气味请求', async () => {
  const { e, before } = await fixture({ badWear: true }); try { await assert.rejects(e.call('refreshWear', { gameId: 'test', name: '目标甲' }), /空/); assert.deepEqual(e.getState('test'), before); assert.equal(requests(e).length, 0); } finally { e.cleanup(); }
});
