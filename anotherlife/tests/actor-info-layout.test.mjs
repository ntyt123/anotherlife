import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness } from './harness.mjs';
import { loadClient } from './client-harness.mjs';

const walk = (node, out = []) => { if (Array.isArray(node)) node.forEach(x => walk(x, out)); else if (node && typeof node === 'object') { out.push(node); walk(node.kids || [], out); } return out; };
const words = node => typeof node === 'string' || typeof node === 'number' ? String(node) : Array.isArray(node) ? node.map(words).join('') : node && typeof node === 'object' ? words(node.kids || []) : '';
const cls = (node, name) => String(node.props?.className || '').split(' ').includes(name);
const fullActor = (id = 'a', name = '甲') => ({ actorId: id, 姓名: name, 性别: '女', 年龄: 30, 身份: '演员', 艺人咖位: '二线', 表性格: '克制', 里性格: '谨慎', 背景: '普通家庭', 当前状态: '排练结束', 外貌: '眉眼清晰', 好感度: 80, 信任度: 70, 当前状况: '好感 强', 欲望: 30, 代表作品: ['作品甲'], 标签: ['冷静'], 特点: ['认真'], 技能: [{ name: '表演' }], 粉丝: { 本周: 2, 层级: { 唯粉: { 量: 10, 周: 2 } } }, 穿着: { 上衣: { 物品: '衬衣' } }, 物品: [{ 名称: '手机' }] });
async function fixture(actor = fullActor()) {
  const host = await createHarness(), state = host.api.defaultState(); host.cleanup();
  state.gameId = 'test'; state.phase = 'play'; state.simulation = { enabled: false }; state.npcs = [actor]; state.world.当前日期时间 = '2026年5月20日';
  const calls = [], client = loadClient(async (name, args) => { calls.push([name, args]); if (name.endsWith('/ping')) return { protocol: 16 }; return { ...state, state }; });
  client.render().functions.initLoaded(state); client.render().functions.openNpcByActorId(actor.actorId);
  const tree = () => client.render().functions.npcModalView();
  const folds = () => walk(tree()).filter(node => cls(node, 'sim-actor-fold'));
  return { state, client, calls, tree, folds };
}

test('查看模式次要分区默认轻量折叠，标签特点合并，编辑模式全部展开', async () => {
  const f = await fixture(), folds = f.folds();
  assert.ok(folds.length >= 6);
  assert.ok(folds.every(node => node.props.open === false));
  assert.equal(folds.filter(node => words(node).includes('标签与特点')).length, 1);
  assert.equal(folds.filter(node => words(node).includes('📚 代表作品')).length, 1);
  assert.ok(folds.some(node => words(node).includes('🕸 关系数据')));
  assert.ok(!walk(f.tree()).some(node => words(node) === '✨ 特点'));
  walk(f.tree()).find(node => node.props?.['aria-label'] === '编辑角色').props.onClick();
  assert.ok(f.folds().every(node => node.props.open === true));
});

test('首屏改浅色轻量标题，外貌性格折叠且关系数值不在基本网格重复', async () => {
  const f = await fixture(), profile = f.folds().find(node => words(node).includes('外貌与性格'));
  assert.ok(profile); assert.equal(profile.props.open, false);
  assert.ok(walk(profile).some(node => node.props?.label === '外貌'));
  assert.ok(walk(profile).some(node => node.props?.label === '表性格'));
  const basic = walk(f.tree()).find(node => cls(node, 'sim-face-fields'));
  assert.ok(basic);
  assert.ok(!walk(basic).some(node => ['好感度', '信任度', '欲望'].includes(node.props?.label)));
  const text = JSON.stringify(f.tree());
  assert.ok(text.includes('.sim-modal.sim-actor-modal>.sim-actor-modal-h{background:#f3f6f8'));
  assert.ok(text.includes('.sim-actor-modal .sim-modal-b>*{flex:0 0 auto}'));
  assert.ok(text.includes('.sim-actor-modal .sim-modal-b>.sim-panel>.sim-panel-h'));
  assert.ok(f.folds().some(node => words(node).includes('私密档案')));
});

test('折叠选择按角色隔离，不会展开另一位角色的同一分区', async () => {
  const first = await fixture(fullActor('a', '甲')), fold = first.folds().find(node => words(node).includes('演艺资料'));
  const node = { open: true }; fold.props.onToggle({ currentTarget: node, target: node });
  assert.ok(first.folds().find(node => words(node).includes('演艺资料')).props.open);
  const second = await fixture(fullActor('b', '乙'));
  assert.equal(second.folds().find(node => words(node).includes('演艺资料')).props.open, false);
});

test('空演艺空私密空技能不显示折叠标题', async () => {
  const f = await fixture({ actorId: 'empty', 姓名: '空白角色', 年龄: 30, 性别: '女', 穿着: {} });
  const text = f.folds().map(words).join('|');
  assert.ok(!text.includes('演艺资料'));
  assert.ok(!text.includes('私密档案'));
  assert.ok(!text.includes('代表作品'));
  assert.ok(!text.includes('技能'));
  assert.ok(!text.includes('粉丝与舆论'));
});

test('私密刷新入口位于折叠标题且阻止冒泡，原调用保留', async () => {
  const f = await fixture(), fold = f.folds().find(node => words(node).includes('私密档案'));
  const action = walk(fold).find(node => cls(node, 'sim-actor-fold-action'));
  let prevented = false, stopped = false;
  action.props.onClick({ preventDefault() { prevented = true; }, stopPropagation() { stopped = true; } });
  assert.equal(prevented, true); assert.equal(stopped, true);
  walk(action).find(node => node.type === 'button').props.onClick();
  await new Promise(resolve => setImmediate(resolve));
  assert.ok(f.calls.some(([name, args]) => name.endsWith('/refresh-secrets') && args.name === '甲'));
});
