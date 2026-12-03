import test from 'node:test';
import assert from 'node:assert/strict';
import { createWearPresentation } from '../lib/wear-presentation.mjs';
import { createHarness } from './harness.mjs';
import { loadClient } from './client-harness.mjs';

function reactHarness() {
  const slots = []; let cursor = 0;
  const React = { createElement: (type, props, ...kids) => ({ type, props: props || {}, kids }), useState(initial) { const i = cursor++; if (!(i in slots)) slots[i] = typeof initial === 'function' ? initial() : initial; return [slots[i], value => { slots[i] = typeof value === 'function' ? value(slots[i]) : value; }]; } };
  return { React, begin: () => { cursor = 0; }, reset: () => { slots.length = 0; cursor = 0; } };
}
const walk = (node, out = []) => { if (Array.isArray(node)) node.forEach(x => walk(x, out)); else if (node && typeof node === 'object') { out.push(node); walk(node.kids || [], out); } return out; };
const words = node => typeof node === 'string' || typeof node === 'number' ? String(node) : Array.isArray(node) ? node.map(words).join('') : node && typeof node === 'object' ? words(node.kids || []) : '';
const actor = () => ({ actorId: 'a', 姓名: '甲', 身体: { 脚: '脚心已有描述', 背部: '不应混入' }, 穿着: {
  上衣: { 物品: '浅灰色圆领针织毛衣', 稀有度: 'R' },
  内裤: { 物品: '浅粉内裤', 气味: '已有内裤气味全文', 气味强度: 78, 穿着时长: '18小时', 状态: '略有潮湿', 沾染: { 汗: { 强度: 62, 描述: '已有沾染描述' } } },
  袜子: { 物品: '白棉袜', 气味: '已有袜子气味', 气味强度: 45, 穿着时长: '半日' }
} });
const bodyProfile = {
  sensitive: [{ part: '脚心', level: 72, reaction: '已有敏感反应' }],
  traces: [{ part: '腿根', text: '已有身体痕迹', strength: 55 }, { part: '背部', text: '不应混入的身体痕迹', strength: 90 }]
};

test('两列槽位保留部位名、空槽与原衣物回调', () => {
  const { React, begin } = reactHarness(), { SlotGrid } = createWearPresentation(React), person = actor();
  begin(); const tree = SlotGrid({ slots: ['头部', '上衣', '内衣', '内裤', '下衣', '袜子', '鞋子', '饰品'], wear: person.穿着, renderChip: (slot, k) => ({ type: 'span', props: { className: 'sim-chip r-R' }, kids: [slot.物品 + ':' + k] }) });
  const rows = walk(tree).filter(node => String(node.props?.className || '').split(' ').includes('sim-wear-slot'));
  assert.equal(rows.length, 8);
  assert.ok(words(tree).includes('浅灰色圆领针织毛衣:上衣'));
  assert.ok(words(tree).includes('未穿'));
  const css = tree.kids[0].type().kids[0];
  assert.ok(css.includes('grid-template-columns:1fr 1fr'));
  assert.ok(css.includes('@media(max-width:640px)'));
  assert.ok(css.includes('border-left-color:#5fa77a'));
});

test('成年贴身页签展示已有气味时长状态强度和沾染，不改写数据', () => {
  const { React, begin } = reactHarness(), { IntimatePanel } = createWearPresentation(React), person = actor(), before = JSON.stringify(person);
  begin(); let tree = IntimatePanel({ actor: person, adult: true, profile: bodyProfile, gameId: 'g' });
  let text = words(tree);
  for (const value of ['内裤 · 浅粉内裤', '已穿 18小时', '状态：略有潮湿', '已有内裤气味全文', '78/100', '已有沾染描述', '62/100', '腿根 · 痕迹', '已有身体痕迹', '55/100']) assert.ok(text.includes(value), value);
  assert.ok(!text.includes('不应混入的身体痕迹'));
  const tab = walk(tree).find(node => node.props?.role === 'tab' && words(node) === '袜子'); tab.props.onClick();
  begin(); tree = IntimatePanel({ actor: person, adult: true, profile: bodyProfile, gameId: 'g' }); text = words(tree);
  assert.ok(text.includes('袜子 · 白棉袜')); assert.ok(text.includes('已有袜子气味'));
  for (const value of ['脚 · 身体', '脚心已有描述', '脚心 · 敏感', '已有敏感反应', '72/100']) assert.ok(text.includes(value), value);
  assert.ok(!text.includes('不应混入'));
  assert.equal(JSON.stringify(person), before);
});

test('未成年不生成贴身区，成年无资料也不造空卡', () => {
  const { React, begin } = reactHarness(), { IntimatePanel } = createWearPresentation(React), person = actor();
  begin(); assert.equal(IntimatePanel({ actor: person, adult: false, gameId: 'g' }), null);
  begin(); assert.equal(IntimatePanel({ actor: { actorId: 'b', 穿着: { 上衣: { 物品: '外套' } } }, adult: true, profile: bodyProfile, gameId: 'g' }), null);
});

test('页签选择按游戏与角色记忆，不串到另一角色', () => {
  const { React, begin, reset } = reactHarness(), { IntimatePanel } = createWearPresentation(React), person = actor();
  begin(); let tree = IntimatePanel({ actor: person, adult: true, profile: bodyProfile, gameId: 'g' });
  walk(tree).find(node => node.props?.role === 'tab' && words(node) === '袜子').props.onClick();
  const other = { ...actor(), actorId: 'other', 姓名: '乙' };
  reset(); begin(); tree = IntimatePanel({ actor: other, adult: true, profile: bodyProfile, gameId: 'g' });
  assert.ok(words(tree).includes('内裤 · 浅粉内裤'));
  reset(); begin(); tree = IntimatePanel({ actor: person, adult: true, profile: bodyProfile, gameId: 'g' });
  assert.ok(words(tree).includes('袜子 · 白棉袜'));
});

test('外部痕迹联动覆盖当前页签选择', () => {
  const { React, begin } = reactHarness(), { IntimatePanel, selectIntimate } = createWearPresentation(React), person = actor();
  begin(); let tree = IntimatePanel({ actor: person, adult: true, profile: bodyProfile, gameId: 'g' });
  walk(tree).find(node => node.props?.role === 'tab' && words(node) === '袜子').props.onClick();
  assert.equal(selectIntimate('g', person, '内裤'), true);
  begin(); tree = IntimatePanel({ actor: person, adult: true, profile: bodyProfile, gameId: 'g' });
  assert.ok(words(tree).includes('内裤 · 浅粉内裤'));
  assert.equal(selectIntimate('g', person, '鞋子'), false);
});

test('与上次相比延迟计算并缓存，今昔字段使用当前真实值', () => {
  const { React, begin } = reactHarness(); let calls = 0;
  const buildHistory = () => { calls++; return { events: [{ slot: '内裤', kind: '变化', before: { 物品: '浅粉内裤', 状态: '起褶', 气味: '旧气味全文', 气味强度: 45, 穿着时长: '半日', 沾染: { 汗: { 强度: 30, 描述: '旧汗描述' } } }, after: { 物品: '不应采用的历史后值' } }] }; };
  const { IntimatePanel } = createWearPresentation(React, { buildHistory }), person = actor(), state = { _revision: 3 };
  begin(); let tree = IntimatePanel({ actor: person, adult: true, profile: bodyProfile, state, gameId: 'g' });
  assert.equal(calls, 0);
  walk(tree).find(node => node.props?.['aria-expanded'] !== undefined && words(node) === '与上次相比').props.onClick();
  begin(); tree = IntimatePanel({ actor: person, adult: true, profile: bodyProfile, state, gameId: 'g' });
  const text = words(tree);
  for (const value of ['同一件', '起褶 → 略有潮湿', '半日 → 18小时', '45 → 78', '30 → 62', '旧气味全文', '已有内裤气味全文']) assert.ok(text.includes(value), value);
  assert.ok(!text.includes('不应采用的历史后值'));
  assert.equal(calls, 1);
  walk(tree).find(node => node.props?.['aria-expanded'] !== undefined && words(node) === '与上次相比').props.onClick();
  begin(); tree = IntimatePanel({ actor: person, adult: true, profile: bodyProfile, state, gameId: 'g' });
  walk(tree).find(node => node.props?.['aria-expanded'] !== undefined && words(node) === '与上次相比').props.onClick();
  begin(); tree = IntimatePanel({ actor: person, adult: true, profile: bodyProfile, state, gameId: 'g' });
  assert.equal(calls, 1);
  walk(tree).find(node => node.props?.role === 'tab' && words(node) === '袜子').props.onClick();
  begin(); tree = IntimatePanel({ actor: person, adult: true, profile: bodyProfile, state, gameId: 'g' });
  assert.ok(!walk(tree).some(node => String(node.props?.className || '').split(' ').includes('sim-intimate-compare')));
});

test('没有历史时对照展开只显示空态', () => {
  const { React, begin } = reactHarness(), { IntimatePanel } = createWearPresentation(React, { buildHistory: () => ({ events: [] }) }), person = actor();
  begin(); let tree = IntimatePanel({ actor: person, adult: true, profile: bodyProfile, state: { _revision: 1 }, gameId: 'g' });
  walk(tree).find(node => node.props?.['aria-expanded'] !== undefined && words(node) === '与上次相比').props.onClick();
  begin(); tree = IntimatePanel({ actor: person, adult: true, profile: bodyProfile, state: { _revision: 1 }, gameId: 'g' });
  assert.ok(words(tree).includes('还没有可对比的穿着记录。'));
});

test('真实角色详情挂载八槽组件并继续调用原chip', async () => {
  const host = await createHarness(), state = host.api.defaultState(); host.cleanup();
  state.gameId = 'test'; state.phase = 'play'; state.simulation = { enabled: false }; state.npcs = [{ ...actor(), 年龄: 30, 性别: '女' }];
  const client = loadClient(async name => name.endsWith('/ping') ? { protocol: 16 } : state);
  client.render().functions.initLoaded(state); client.render().functions.openNpcByActorId('a');
  const nodes = walk(client.render().functions.npcModalView());
  const grid = nodes.find(node => Array.isArray(node.props?.slots) && node.props?.wear && node.props?.renderChip);
  assert.ok(grid); assert.equal(grid.props.slots.length, 8);
  const rendered = grid.type(grid.props), text = words(rendered);
  assert.ok(text.includes('浅灰色圆领针织毛衣')); assert.ok(text.includes('未穿'));
  const intimate = nodes.find(node => node.props?.adult === true && node.props?.actor?.actorId === 'a');
  assert.ok(intimate); assert.equal(intimate.props.gameId, 'test');
  assert.ok(intimate.props.profile && Array.isArray(intimate.props.profile.traces));
  assert.equal(intimate.props.state.gameId, 'test');
});
