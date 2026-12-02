import test from 'node:test';
import assert from 'node:assert/strict';
import { rosterAge, rosterMissing, isProtagonistEntry, filterRosterEntries, duplicateActorGroups, actorMergeConflicts, mergeActorGroup } from '../lib/roster-tools.mjs';

const actor = (id, name, extra = {}) => ({ actorId: id, 姓名: name, 性别: '女', 年龄: 20, 身份: '演员', 穿着: { 上衣: { 物品: '衬衣' } }, 表性格: '冷静', 里性格: '谨慎', 背景: '普通家庭', ...extra });
const state = () => ({ phase: 'play', gameId: 'test', protagonist: { 姓名: '罗伊', actorId: 'player' }, world: { 当前日期时间: '2026年5月20日' }, npcs: [], relationships: [], transcript: [{ seq: 1, body: '历史正文不动' }] });

test('年龄按生日和叙事日期计算，未知不猜', () => {
  assert.equal(rosterAge(actor('a', '甲', { 生日: '2000-05-19' }), '2026年5月20日'), 26);
  assert.equal(rosterAge(actor('a', '甲', { 生日: '2000-05-21' }), '2026年5月20日'), 25);
  assert.equal(rosterAge({ 姓名: '无生日' }, '2026年5月20日'), null);
});

test('主角按编号或规范化姓名拦截，不进入普通角色筛选', () => {
  const s = state();
  assert.equal(isProtagonistEntry(actor('x', ' 罗　伊 '), s), true);
  assert.equal(isProtagonistEntry(actor('player', '别的名字'), s), true);
  assert.equal(isProtagonistEntry(actor('x', '罗伊然'), s), false);
  assert.deepEqual(filterRosterEntries([{ n: actor('x', '罗伊') }, { n: actor('y', '罗伊然') }], {}, s).map(x => x.n.姓名), ['罗伊然']);
});

test('默认最近提到全体倒序，重要优先可单独切换', () => {
  const items = [{ n: actor('a', '旧重要', { 重要: true }), last: 2 }, { n: actor('b', '新普通'), last: 9 }, { n: actor('c', '中普通'), last: 5 }];
  assert.deepEqual(filterRosterEntries(items, { sort: 'recent' }).map(x => x.n.姓名), ['新普通', '中普通', '旧重要']);
  assert.deepEqual(filterRosterEntries(items, { sort: 'important' }).map(x => x.n.姓名), ['旧重要', '新普通', '中普通']);
});

test('性别年龄身份归档和资料缺失组合筛选', () => {
  const items = [
    { n: actor('a', '甲', { 生日: '2010-01-01', 身份: '学生', 表性格: '' }), last: 1 },
    { n: actor('b', '乙', { 性别: '男', 生日: '1980-01-01', 身份: '医生' }), last: 2, archived: true },
    { n: actor('c', '丙', { 年龄: null, 生日: '', 身份: '编辑' }), last: 3 }
  ];
  const filter = options => filterRosterEntries(items, { sceneDate: '2026年5月20日', ...options });
  assert.deepEqual(filter({ sex: 'female', ageMin: 10, ageMax: 18 }).map(x => x.n.姓名), ['甲']);
  assert.deepEqual(filter({ identity: '医生', archive: 'archived' }).map(x => x.n.姓名), ['乙']);
  assert.deepEqual(filter({ ageMin: 1 }).map(x => x.n.姓名), ['乙', '甲']);
  assert.deepEqual(filter({ ageMin: 1, includeUnknownAge: true }).map(x => x.n.姓名), ['丙', '乙', '甲']);
  assert.deepEqual(filter({ missing: 'profile' }).map(x => x.n.姓名), ['甲']);
  assert.deepEqual(filter({ missing: 'wear' }).length, 0);
});

test('重复候选仅严格姓名编号曾用名，不做相似名猜测并排除主角', () => {
  const s = state();
  s.npcs = [actor('a', '张三', { 曾用名: ['小三'] }), actor('b', '小三'), actor('c', '张'), actor('d', '罗伊')];
  const groups = duplicateActorGroups(s);
  assert.equal(groups.length, 1);
  assert.deepEqual(groups[0].actorIds.sort(), ['a', 'b']);
});

test('冲突字段精确到穿着部位字段，由用户选择来源', () => {
  const actors = [actor('a', '甲', { 当前状态: '主卡状态', 穿着: { 上衣: { 物品: '主卡上衣', 状态: '整洁' } } }), actor('b', '甲', { 当前状态: '另一状态', 穿着: { 上衣: { 物品: '另一上衣', 状态: '起褶' } } })];
  const conflicts = actorMergeConflicts(actors, 'a');
  assert.ok(conflicts.some(x => x.path.join('.') === '穿着.上衣.物品'));
  assert.ok(conflicts.some(x => x.path.join('.') === '当前状态'));
});

test('合并保留主卡编号，合并别名数组关系并转接活动引用，历史不变', () => {
  const s = state();
  s.npcs = [actor('a', '甲', { 重要: false, 最近出场: 3, 标签: ['一'], 穿着: { 上衣: { 物品: '主卡上衣' } } }), actor('b', '小三', { 曾用名: ['甲'], 重要: true, 最近出场: 8, 标签: ['二'], 穿着: { 上衣: { 物品: '另一上衣' }, 袜子: { 物品: '棉袜' } } })];
  s.relationships = [{ 对象: '小三', 关系: '旧友' }, { 对象: '甲', 关系: '同事', 备注: '保留' }];
  s.simulation = { actorRecords: { b: { careers: [{ name: '编辑' }] } }, actorRefs: [{ actorId: 'b', name: '小三' }] };
  const before = JSON.stringify(s.transcript);
  const merged = mergeActorGroup(s, ['a', 'b'], 'a', { '穿着.上衣.物品': 'b' });
  assert.equal(merged.npcs.length, 1);
  assert.equal(merged.npcs[0].actorId, 'a');
  assert.equal(merged.npcs[0].穿着.上衣.物品, '另一上衣');
  assert.equal(merged.npcs[0].穿着.袜子.物品, '棉袜');
  assert.deepEqual(merged.npcs[0].曾用名, ['小三']);
  assert.equal(merged.npcs[0].重要, true);
  assert.equal(merged.npcs[0].最近出场, 8);
  assert.equal(merged.relationships.length, 1);
  assert.equal(merged.relationships[0].对象, '甲');
  assert.ok(merged.simulation.actorRecords.a);
  assert.equal(merged.simulation.actorRecords.b, undefined);
  assert.equal(merged.simulation.actorRefs[0].actorId, 'a');
  assert.equal(JSON.stringify(merged.transcript), before);
  assert.equal(s.npcs.length, 2);
});

test('主角或缺失候选不能合并', () => {
  const s = state(); s.npcs = [actor('a', '罗伊'), actor('b', '乙')];
  assert.throws(() => mergeActorGroup(s, ['a', 'b'], 'a'), /主角/);
  assert.throws(() => mergeActorGroup(s, ['a', 'missing'], 'a'), /至少|变化/);
});

test('资料缺失只报告实际项目', () => {
  const missing = rosterMissing(actor('a', '甲', { 身份: '', 穿着: {}, 表性格: '', 与主角关系: '' }), {});
  assert.deepEqual(missing, { name: false, identity: true, wear: true, relationship: true, profile: true });
});
