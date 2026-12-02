import test from 'node:test';
import assert from 'node:assert/strict';
import { buildDataQualityReport } from '../lib/data-quality.mjs';

const actor = (id, name, extra = {}) => ({ actorId: id, 姓名: name, 性别: '女', 年龄: 30, 身份: '演员', 表性格: '冷静', 里性格: '谨慎', 背景: '家庭', 穿着: { 上衣: { 物品: '衬衣', 简介: '常穿' } }, ...extra });
const base = () => ({ gameId: 'test', protagonist: { actorId: 'player', 姓名: '主角', 金钱: 100, 穿着: {} }, starting: { protagonist: { 金钱: 100 } }, world: { 当前日期时间: '2026年5月20日', 当前地点: '上海' }, npcs: [actor('a', '甲')], relationships: [{ 对象: '甲', 关系: '同事' }], transcript: [], summaries: [] });
const titles = report => report.issues.map(issue => issue.title);

test('历史正文差分与摘要间隔分别报告，不混为角色问题', () => {
  const s = base(); s.transcript = [{ role: 'assistant', seq: 2, body: '', textVersion: '', diffs: [{ path: ['protagonist', '金钱'], _had: true, to: 90 }] }]; s.summaries = [{ start: 0, end: 2 }, { start: 5, end: 7 }];
  const report = buildDataQualityReport(s);
  for (const title of ['助手轮次缺正文', '旧轮次缺版本号', '差分缺回退依据', '摘要覆盖存在间隔']) assert.ok(titles(report).includes(title), title);
});

test('时间倒退只列待核对，明确叙事回忆不误报', () => {
  const s = base(); s.transcript = [
    { role: 'assistant', seq: 1, body: '一', textVersion: '1', diffs: [{ path: ['world', '当前日期时间'], to: '2026年5月2日' }] },
    { role: 'assistant', seq: 2, body: '二', textVersion: '2', diffs: [{ path: ['world', '当前日期时间'], to: '2020年1月1日' }] },
    { role: 'assistant', seq: 3, body: '三', textVersion: '3', diffs: [{ path: ['world', '当前日期时间'], to: '2010年1月1日' }, { path: ['world', '叙事时间'], to: '2010年1月1日' }] }
  ];
  const rows = buildDataQualityReport(s).issues.filter(issue => issue.title === '主线时间出现倒退');
  assert.equal(rows.length, 1); assert.equal(rows[0].severity, 'review'); assert.equal(rows[0].seq, 2);
});

test('现金只展示断链证据，不改余额也不把手动调整直接判错', () => {
  const s = base(); s.transcript = [{ role: 'assistant', seq: 1, body: '一', textVersion: '1', diffs: [{ path: ['protagonist', '金钱'], _prev: 80, from: 80, to: 90 }] }]; s.protagonist.金钱 = 95;
  const report = buildDataQualityReport(s), text = JSON.stringify(report);
  assert.ok(titles(report).includes('现金历史存在断点'));
  assert.ok(titles(report).includes('当前现金与最后账务记录不同'));
  assert.ok(text.includes('不据此自动改余额'));
  assert.equal(s.protagonist.金钱, 95);
});

test('角色主角误卡严格重复缺项年龄和关系覆盖', () => {
  const s = base(); s.npcs.push(actor('hero', '主角'), actor('b', '甲', { 年龄: 12, 生日: '2000-01-01', 身份: '', 穿着: {} }), actor('c', '未知关系'));
  s.relationships.push({ 对象: '主角' }, { 对象: '没有角色' });
  const report = buildDataQualityReport(s), names = titles(report);
  for (const title of ['列表中存在主角同名卡', '关系中存在主角误卡', '发现严格重复角色候选', '角色缺身份', '生日与年龄不一致', '关系指向未登记角色']) assert.ok(names.includes(title), title);
  assert.ok(report.issues.find(issue => issue.title === '列表中存在主角同名卡').action.cleanup);
});

test('穿着物品检查简介稀有度和同名项', () => {
  const s = base(); s.npcs[0].穿着.上衣 = { 物品: '衬衣', 稀有度: '传奇' }; s.npcs[0].物品 = [{ 名称: '手机' }, { 名称: '手机' }];
  const names = titles(buildDataQualityReport(s));
  for (const title of ['衣物缺简介', '衣物稀有度无法识别', '角色存在同名物品']) assert.ok(names.includes(title), title);
});

test('手机消息编号方向引用和群成员分别报告', () => {
  const s = base(); s.手机 = { 线程: { 'sms:甲': [{ id: 'x', 方向: 'in' }, { id: 'x', 方向: '' }, { id: '', peerActorId: 'missing' }] }, 群: { g: { 群名: '同学群', 成员: ['不存在'] } } };
  const names = titles(buildDataQualityReport(s));
  for (const title of ['线程内消息编号重复', '消息缺消息编号', '旧消息缺方向', '消息指向未登记角色', '群成员未登记']) assert.ok(names.includes(title), title);
});

test('头像缺失与最近结算问题进入全局报告', () => {
  const s = base(); s.transcript = [{ role: 'assistant', seq: 8, body: '正文', textVersion: 'v', issues: [{ step: 'settle', why: 'JSON失败' }] }];
  const report = buildDataQualityReport(s, { missingAvatars: [{ key: 'npc:甲', file: 'missing.img' }] });
  assert.ok(report.issues.some(issue => issue.category === '资源与附件' && issue.severity === 'error'));
  assert.ok(report.issues.some(issue => issue.category === '最近结算' && issue.severity === 'error'));
});

test('空数组和合法旧归档不自动算异常，报告按类别限制数量', () => {
  const s = base(); s.npcs = Array.from({ length: 40 }, (_, i) => actor('a' + i, '角色' + i, { 身份: '' }));
  const report = buildDataQualityReport(s);
  assert.equal(report.issues.filter(issue => issue.title === '角色缺身份').length, 30);
  assert.ok(report.truncated.includes('角色与关系|角色缺身份'));
});
