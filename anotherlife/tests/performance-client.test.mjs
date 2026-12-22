import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness } from './harness.mjs';
import { loadClient } from './client-harness.mjs';

const walk = (node, out = []) => { if (Array.isArray(node)) node.forEach(x => walk(x, out)); else if (node && typeof node === 'object') { out.push(node); walk(node.kids || [], out); } return out; };
const words = node => typeof node === 'string' || typeof node === 'number' ? String(node) : Array.isArray(node) ? node.map(words).join('') : node && typeof node === 'object' ? words(node.kids || []) : '';
const cls = (node, name) => String(node.props?.className || '').split(' ').includes(name);
async function fixture(callHost) {
  const host = await createHarness(), state = host.api.defaultState(); host.cleanup();
  state.gameId = 'test'; state.phase = 'play'; state.simulation = { enabled: false }; state.protagonist.姓名 = '主角';
  state.npcs = [{ actorId: 'a', 姓名: '甲', 年龄: 30, 性别: '女', 欲望: 32, 穿着: { 内衣: { 物品: '棉内衣', 气味: '热气' } } }, { actorId: 'b', 姓名: '甲', 年龄: 31, 性别: '女' }];
  const client = loadClient(callHost || (async name => name.endsWith('/ping') ? { protocol: 16 } : state));
  client.render().functions.initLoaded(state); return { state, client };
}

test('角色短摘要缓存复用且关系、角色对象或叙事日期变化会失效', async () => {
  const { state, client } = await fixture();
  const actor = state.npcs[0], rel = { 对象: '甲', 欲望: 30 };
  const first = client.render().functions.npcCardData(actor, rel);
  const second = client.render().functions.npcCardData(actor, rel);
  assert.equal(first.privateLines, second.privateLines);
  const changedRel = client.render().functions.npcCardData(actor, { ...rel, 欲望: 80 });
  assert.notEqual(first.privateLines, changedRel.privateLines);
  const cloned = client.render().functions.npcCardData({ ...actor }, rel);
  assert.notEqual(first.privateLines, cloned.privateLines);
  state.world.叙事时间 = '2027年1月1日';
  const later = client.render().functions.npcCardData(actor, rel);
  assert.notEqual(second.privateLines, later.privateLines);
});

test('真实角色卡片仅一条私密摘要且单行省略', async () => {
  const { state, client } = await fixture(); state.npcs[0].性癖 = ['恋袜'];
  client.render().functions.initLoaded(state); client.render().functions.openGenericTab('npcs');
  const tree = client.render().tree, box = walk(tree).find(node => cls(node, 'sim-npc-private'));
  assert.ok(box); assert.equal(walk(box).filter(node => cls(node, 'sim-npc-private-line')).length, 1);
  assert.ok(words(box).includes('私密')); assert.ok(!words(box).includes('棉内衣')); assert.ok(!words(box).includes('热气'));
  assert.ok(client.source.includes('.sim-npc-private-line>span:last-child{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}'));
});

test('合并候选关闭时不显示数量，打开后才扫描严格候选', async () => {
  const { client } = await fixture(); client.render().functions.openGenericTab('npcs');
  let button = walk(client.render().tree).find(node => words(node) === '合并候选');
  assert.ok(button); button.props.onClick();
  button = walk(client.render().tree).find(node => words(node) === '合并候选 1');
  assert.ok(button);
});

test('性能分组默认折叠，展开读取最近耗时且不改变状态', async () => {
  const calls = [];
  const { state, client } = await fixture(async (name, args) => {
    calls.push([name, args]);
    if (name.endsWith('/ping')) return { protocol: 16 };
    if (name.endsWith('/performance-stats')) return { items: [{ stage: '读取存档', ms: 12, outcome: 'ok', at: 1796200000000 }] };
    return state;
  });
  client.render().functions.openGenericTab('settings');
  walk(client.render().tree).find(n=>n.props?.className==='sim-setting-nav').kids.flat()[5].props.onClick();
  const before = JSON.stringify(state), details = walk(client.render().tree).find(node => cls(node, 'sim-performance'));
  assert.ok(details); assert.equal(details.props.open, false);
  const node = { open: true }; details.props.onToggle({ currentTarget: node });
  await new Promise(resolve => setImmediate(resolve)); await new Promise(resolve => setImmediate(resolve));
  const text = words(client.render().tree);
  assert.ok(text.includes('读取存档')); assert.ok(text.includes('12 ms'));
  assert.ok(calls.some(([name]) => name.endsWith('/performance-stats')));
  assert.equal(JSON.stringify(state), before);
});
