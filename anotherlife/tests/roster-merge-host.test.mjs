import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness, clone } from './harness.mjs';

const actor = (id, name, extra = {}) => ({ actorId: id, 姓名: name, 性别: '女', 年龄: 30, 身份: '编辑', 穿着: { 上衣: { 物品: '衬衣' } }, ...extra });
async function fixture() {
  const e = await createHarness(), s = e.api.defaultState();
  s.gameId = 'test'; s.phase = 'play'; s.protagonist.姓名 = '主角'; s.protagonist.actorId = 'player';
  s.npcs = [actor('a', '甲', { 最近出场: 2 }), actor('b', '甲', { 最近出场: 7, 重要: true })];
  s.relationships = [{ 对象: '甲', 关系: '同事' }];
  e.seed('test', s); return e;
}

test('正式宿主合并后可用内存撤销点恢复，第二次撤销拒绝', async () => {
  const e = await fixture(), before = clone(await e.api.loadState('test'));
  try {
    const result = await e.call('mergeActors', { gameId: 'test', actorIds: ['a', 'b'], primaryId: 'a', resolutions: {} });
    assert.equal(result.state.npcs.length, 1);
    assert.equal(result.state.npcs[0].重要, true);
    assert.equal(e.getState('test').npcs.length, 1);
    const undone = await e.call('undoActorMerge', { gameId: 'test', undoId: result.undoId });
    assert.equal(undone.npcs.length, 2);
    assert.deepEqual(clone(e.getState('test')).npcs, before.npcs);
    await assert.rejects(() => e.call('undoActorMerge', { gameId: 'test', undoId: result.undoId }), /不能撤销/);
  } finally { e.cleanup(); }
});

test('合并后有新保存则不覆盖新变化，主角候选也不写档', async () => {
  const e = await fixture();
  try {
    const result = await e.call('mergeActors', { gameId: 'test', actorIds: ['a', 'b'], primaryId: 'a', resolutions: {} });
    await e.call('saveFields', { gameId: 'test', patch: { world: { ...e.getState('test').world, 新标记: '后续变化' } } });
    await assert.rejects(() => e.call('undoActorMerge', { gameId: 'test', undoId: result.undoId }), /新变化/);
    assert.equal(e.getState('test').world.新标记, '后续变化');
    const before = clone(e.getState('test'));
    e.getState('test').npcs.push(actor('hero-copy', '主角'));
    await assert.rejects(() => e.call('mergeActors', { gameId: 'test', actorIds: ['hero-copy', 'a'], primaryId: 'a', resolutions: {} }), /主角|变化/);
    assert.deepEqual(clone(e.getState('test')), before);
  } finally { e.cleanup(); }
});
