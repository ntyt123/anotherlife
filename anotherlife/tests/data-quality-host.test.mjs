import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness, clone } from './harness.mjs';

async function fixture() {
  const e = await createHarness(), s = e.api.defaultState();
  s.gameId = 'test'; s.phase = 'play'; s.protagonist.姓名 = '罗伊'; s.protagonist.actorId = 'player';
  s.npcs = [{ actorId: 'a', 姓名: '甲' }]; s.avatars = { 'npc:甲': 'missing.img' }; e.seed('test', s); return { e, s };
}

test('正式报告只读检查状态与头像，缺失资源进入报告', async () => {
  const { e } = await fixture();
  try {
    const before = clone(e.getState('test')), report = await e.call('dataQualityReport', { gameId: 'test' });
    assert.ok(report.issues.some(issue => issue.category === '资源与附件' && issue.title === '头像文件缺失'));
    assert.deepEqual(clone(e.getState('test')), before);
  } finally { e.cleanup(); }
});

test('现存头像不误报缺失', async () => {
  const { e, s } = await fixture();
  try {
    s.avatars['npc:甲'] = await e.api.avatarToFile('npc:甲', 'data:image/png;base64,YWJj'); e.seed('test', s);
    const report = await e.call('dataQualityReport', { gameId: 'test' });
    assert.equal(report.issues.some(issue => issue.title === '头像文件缺失'), false);
  } finally { e.cleanup(); }
});

test('人工清理仅移除主角精确误卡，保留相似姓名和历史', async () => {
  const { e, s } = await fixture();
  try {
    s.npcs = [{ actorId: 'copy', 姓名: '罗伊' }, { actorId: 'a', 姓名: '罗伊然' }];
    s.relationships = [{ 对象: '罗伊' }, { 对象: '罗伊然', 关系: '同事' }];
    s.transcript = [{ role: 'assistant', seq: 1, body: '历史正文', textVersion: 'v', diffs: [] }]; e.seed('test', s);
    const result = await e.call('removeProtagonistCopies', { gameId: 'test' });
    assert.equal(result.removed, 2);
    assert.deepEqual(JSON.parse(JSON.stringify(result.state.npcs.map(actor => actor.姓名))), ['罗伊然']);
    assert.deepEqual(JSON.parse(JSON.stringify(result.state.relationships.map(rel => rel.对象))), ['罗伊然']);
    assert.equal(result.state.transcript[0].body, '历史正文');
    const again = await e.call('removeProtagonistCopies', { gameId: 'test' });
    assert.equal(again.removed, 0);
  } finally { e.cleanup(); }
});
