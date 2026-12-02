import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness } from './harness.mjs';
import { loadClient } from './client-harness.mjs';

const walk = (node, out = []) => { if (Array.isArray(node)) node.forEach(x => walk(x, out)); else if (node && typeof node === 'object') { out.push(node); walk(node.kids || [], out); } return out; };
const words = node => typeof node === 'string' || typeof node === 'number' ? String(node) : Array.isArray(node) ? node.map(words).join('') : node && typeof node === 'object' ? words(node.kids || []) : '';
const cls = (node, name) => String(node.props?.className || '').split(' ').includes(name);
const actor = (id, name, extra = {}) => ({ actorId: id, 姓名: name, 性别: '女', 年龄: 25, 身份: '演员', 表性格: '冷静', 里性格: '谨慎', 背景: '普通家庭', 穿着: { 上衣: { 物品: '衬衣' } }, ...extra });
async function fixture(npcs, callHost) {
  const host = await createHarness(), state = host.api.defaultState(); host.cleanup();
  state.gameId = 'test'; state.phase = 'play'; state.simulation = { enabled: false };
  state.protagonist.姓名 = '罗伊'; state.protagonist.actorId = 'player'; state.story.current_message_index = 100;
  state.world.当前日期时间 = '2026年5月20日';
  state.npcs = npcs; state.relationships = [{ 对象: '罗伊', 关系: '自己' }];
  const calls = [], client = loadClient(callHost || (async (name, args) => { calls.push([name, args]); return state; }));
  client.render().functions.initLoaded(state); client.render().functions.openGenericTab('npcs');
  return { state, client, calls, tree: () => client.render().tree, cards: () => walk(client.render().tree).filter(n => cls(n, 'sim-npc')).map(n => words(walk(n).find(x => cls(x, 'nm')))) };
}
const flush = () => new Promise(resolve => setImmediate(resolve));

test('主角NPC和关系生成卡均隐藏，默认最近提到且可切重要优先', async () => {
  const f = await fixture([actor('old', '旧重要', { 重要: true, 最近出场: 82 }), actor('new', '新普通', { 最近出场: 95 }), actor('mid', '中普通', { 最近出场: 90 }), actor('hero', '罗伊', { 最近出场: 99 })]);
  assert.deepEqual(f.cards(), ['新普通', '中普通', '旧重要']);
  assert.equal(words(f.tree()).includes('自己'), false);
  const sort = walk(f.tree()).find(n => n.props?.title === '排序');
  sort.props.onChange({ target: { value: 'important' } });
  assert.deepEqual(f.cards(), ['旧重要', '新普通', '中普通']);
});

test('搜索与性别年龄身份筛选直接作用于真实角色卡片', async () => {
  const f = await fixture([actor('a', '甲', { 生日: '2010-01-01', 身份: '学生' }), actor('b', '乙', { 性别: '男', 年龄: 46, 生日: '', 身份: '医生' })]);
  const search = walk(f.tree()).find(n => n.props?.placeholder === '搜索姓名、曾用名、身份');
  search.props.onChange({ target: { value: '医生' } }); assert.deepEqual(f.cards(), ['乙']);
  search.props.onChange({ target: { value: '' } });
  const sex = walk(f.tree()).find(n => n.props?.title === '性别');
  sex.props.onChange({ target: { value: 'female' } }); assert.deepEqual(f.cards(), ['甲']);
  const min = walk(f.tree()).find(n => n.props?.placeholder === '最小年龄');
  min.props.onChange({ target: { value: '18' } }); assert.deepEqual(f.cards(), []);
});

test('角色超过40张时先渲染40张，显示更多后再增加', async () => {
  const npcs = Array.from({ length: 45 }, (_, i) => actor('a' + i, '角色' + i, { 最近出场: i + 1 }));
  const f = await fixture(npcs);
  assert.equal(f.cards().length, 40);
  const more = walk(f.tree()).find(n => words(n) === '显示更多');
  more.props.onClick(); assert.equal(f.cards().length, 45);
});

test('合并冲突必须人工选择，确认后调用正式接口并可撤销', async () => {
  const host = await createHarness(), state = host.api.defaultState(); host.cleanup();
  const merged = { ...state, phase: 'play', gameId: 'test', protagonist: { 姓名: '罗伊', actorId: 'player' }, npcs: [actor('a', '甲')], relationships: [] };
  const calls = [];
  const f = await fixture([actor('a', '甲', { 当前状态: '主卡' }), actor('b', '甲', { 当前状态: '另一卡' })], async (name, args) => {
    calls.push([name, args]);
    if (name.endsWith('/ping')) return { protocol: 16 };
    if (name.endsWith('/merge-actors')) return { state: merged, undoId: 'undo-1' };
    if (name.endsWith('/undo-actor-merge')) return { ...merged, npcs: [actor('a', '甲'), actor('b', '甲')] };
    return merged;
  });
  walk(f.tree()).find(n => words(n).startsWith('合并候选')).props.onClick();
  walk(f.tree()).find(n => words(n) === '检查合并').props.onClick();
  let confirm = walk(f.tree()).find(n => words(n) === '确认合并');
  assert.equal(confirm.props.disabled, true);
  const conflict = walk(f.tree()).find(n => n.type === 'select' && walk(n).some(x => words(x) === '请选择保留内容'));
  conflict.props.onChange({ target: { value: 'b' } });
  confirm = walk(f.tree()).find(n => words(n) === '确认合并'); assert.equal(confirm.props.disabled, false);
  confirm.props.onClick(); await flush(); await flush(); await flush();
  const call = calls.find(([name]) => name.endsWith('/merge-actors'));
  assert.deepEqual(JSON.parse(JSON.stringify(call[1].resolutions)), { 当前状态: 'b' });
  const undo = walk(f.tree()).find(n => words(n) === '撤销合并');
  undo.props.onClick(); await flush();
  assert.ok(calls.some(([name, args]) => name.endsWith('/undo-actor-merge') && args.undoId === 'undo-1'));
});
