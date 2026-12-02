import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness } from './harness.mjs';

async function fixture() {
  const e = await createHarness(), s = e.api.defaultState();
  s.gameId = 'test'; s.phase = 'play'; s.config.settle = { provider: 'test', model: 'test' }; e.seed('test', s); return { e, s };
}

test('性能记录覆盖存档读取写回、字段保存与结算槽位，不保存内容', async () => {
  const { e, s } = await fixture();
  try {
    await e.call('getState', { gameId: 'test' });
    await e.call('saveFields', { gameId: 'test', patch: { world: s.world } });
    await e.api.callSlot(s, 'settle', [], { tag: '测试结算' });
    const result = await e.call('performanceStats', { gameId: 'test' });
    for (const stage of ['读取存档', '写回存档', '保存字段', '变量结算']) assert.ok(result.items.some(row => row.stage === stage), stage);
    for (const row of result.items) {
      assert.deepEqual(Object.keys(row).sort(), ['at', 'ms', 'outcome', 'stage'].sort());
      assert.ok(Number.isFinite(row.ms) && row.ms >= 0);
    }
  } finally { e.cleanup(); }
});

test('最近20条按新到旧保留，失败操作也记录结果', async () => {
  const { e, s } = await fixture();
  try {
    for (let i = 0; i < 24; i++) await e.call('saveFields', { gameId: 'test', patch: { world: { ...s.world, 序号: i } } });
    await assert.rejects(() => e.call('mergeActors', { gameId: 'test', actorIds: [], primaryId: '', resolutions: {} }));
    const result = await e.call('performanceStats', { gameId: 'test' });
    assert.equal(result.items.length, 20);
    assert.equal(result.items[0].stage, '角色合并');
    assert.equal(result.items[0].outcome, 'error');
    assert.ok(result.items[0].at >= result.items.at(-1).at);
  } finally { e.cleanup(); }
});

test('不同游戏性能记录隔离', async () => {
  const { e, s } = await fixture();
  try {
    await e.call('saveFields', { gameId: 'test', patch: { world: s.world } });
    const other = await e.call('performanceStats', { gameId: 'other' });
    assert.deepEqual(JSON.parse(JSON.stringify(other.items)), []);
  } finally { e.cleanup(); }
});
