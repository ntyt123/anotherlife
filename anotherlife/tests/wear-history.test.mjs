import test from 'node:test';
import assert from 'node:assert/strict';
import { buildWearHistory, createWearHistoryPanel, createWearHistoryStore } from '../lib/wear-history.mjs';
import { createViewFolds } from '../lib/view-folds.js';
import { createHarness } from './harness.mjs';
import { loadClient } from './client-harness.mjs';

const wear = (item, extra = {}) => ({ 上衣: { 物品: item, 稀有度: 'R', 状态: '整洁', 气味: '棉布味', 穿着时长: '半日', ...extra } });
const actor = (id, name, extra = {}) => ({ actorId: id, 姓名: name, ...extra });
function fixture() {
  const first = actor('a', '甲', { 穿着: wear('旧衬衣') });
  const other = actor('other', '乙', { 穿着: wear('外套') });
  const secondWear = wear('旧衬衣', { 状态: '起褶' });
  const finalWear = wear('新连衣裙', { 气味: '织物清香', 穿着时长: '刚换上' });
  return {
    _revision: 4,
    world: { 当前日期时间: '2026年5月4日', 当前地点: '宿舍' },
    npcs: [other, actor('a', '甲', { 穿着: finalWear })],
    transcript: [
      { role: 'assistant', seq: 1, diffs: [{ path: ['npcs', 0], to: first, _had: false }, { path: ['world', '当前日期时间'], _had: true, _prev: '2026年5月1日', to: '2026年5月1日' }] },
      { role: 'assistant', seq: 2, diffs: [{ path: ['npcs', 0, '穿着', '上衣', '状态'], _had: true, _prev: '整洁', to: '起褶' }, { path: ['world', '当前日期时间'], _had: true, _prev: '2026年5月1日', to: '2026年5月2日' }] },
      { role: 'assistant', seq: 3, diffs: [{ path: ['npcs', 0], to: other, _had: false }, { path: ['npcs', 1, '穿着', '上衣', '气味强度'], _had: true, _prev: 1, to: 2 }] },
      { role: 'assistant', seq: 4, diffs: [{ path: ['npcs', 1, '穿着'], _had: true, _prev: secondWear, to: finalWear }, { path: ['world', '当前日期时间'], _had: true, _prev: '2026年5月2日', to: '2026年5月4日' }] }
    ]
  };
}

test('跨NPC插入与数组下标变化仍按actorId还原换衣历史', () => {
  const state = fixture(), before = JSON.stringify(state), result = buildWearHistory(state, state.npcs[1]);
  assert.equal(result.events.length, 3);
  assert.ok(Number.isFinite(result.durationMs) && result.durationMs >= 0);
  assert.deepEqual(result.events.map(event => event.kind), ['换衣', '变化', '穿上']);
  assert.equal(result.events[0].before.物品, '旧衬衣');
  assert.equal(result.events[0].after.物品, '新连衣裙');
  assert.equal(result.events[0].time, '2026年5月4日');
  assert.equal(result.events[1].changes[0], '状态');
  assert.equal(JSON.stringify(state), before);
});

test('只有强度累计等内部数值变化不生成记录，限制条数会明确截断', () => {
  const state = fixture(), result = buildWearHistory(state, state.npcs[1], { limit: 2 });
  assert.equal(result.events.length, 2);
  assert.equal(result.truncated, true);
  assert.equal(result.events.some(event => event.seq === 3), false);
});

test('没有可靠对比变化时返回空，不拿当前穿着补历史', () => {
  const state = fixture(); state.transcript = [];
  const result = buildWearHistory(state, state.npcs[1]);
  assert.deepEqual(result.events, []);
  assert.equal(result.truncated, false);
});

test('共享历史按游戏角色修订缓存，修订变化才重算', () => {
  let calls = 0; const store = createWearHistoryStore({ buildHistory: () => ({ events: [], durationMs: ++calls }) });
  const state = { gameId: 'g', _revision: 2 }, person = actor('a', '甲');
  assert.equal(store.get(state, person).durationMs, 1);
  assert.equal(store.get(state, person).durationMs, 1);
  assert.equal(store.get({ ...state, _revision: 3 }, person).durationMs, 2);
  assert.equal(store.get(state, actor('b', '乙')).durationMs, 3);
  assert.equal(calls, 3);
});

test('真实角色详情挂载穿着历史并传入当前角色与存档', async () => {
  const host = await createHarness(), state = host.api.defaultState(); host.cleanup();
  state.gameId = 'test'; state.phase = 'play'; state.simulation = { enabled: false };
  state.npcs = [actor('history', '历史角色', { 年龄: 30, 穿着: wear('新衣') })];
  state.transcript = [{ role: 'assistant', seq: 1, diffs: [{ path: ['npcs', 0, '穿着'], _had: true, _prev: wear('旧衣'), to: wear('新衣') }] }];
  const before = JSON.stringify(state), client = loadClient(async name => name.endsWith('/ping') ? { protocol: 16 } : state);
  client.render().functions.initLoaded(state); client.render().functions.openNpcByActorId('history');
  const render = () => client.render().functions.npcModalView();
  const walk = (node, out = []) => { if (Array.isArray(node)) node.forEach(x => walk(x, out)); else if (node && typeof node === 'object') { out.push(node); walk(node.kids || [], out); } return out; };
  const mounted = walk(render()).find(node => node.props?.actor?.actorId === 'history' && node.props?.state);
  assert.ok(mounted);
  assert.equal(mounted.props.gameId, 'test');
  assert.equal(mounted.props.actor.穿着.上衣.物品, '新衣');
  assert.equal(mounted.props.state.transcript.length, 1);
  assert.equal(JSON.stringify(state), before);
});

test('时间线最近五条与更早折叠、旧新详情和稀有度完整呈现', () => {
  const state = fixture(), base = state.transcript[3];
  let prior = state.npcs[1].穿着;
  for (let seq = 5; seq <= 8; seq++) {
    const next = wear('第' + seq + '件');
    state.transcript.push({ ...base, seq, diffs: [{ path: ['npcs', 1, '穿着'], _had: true, _prev: prior, to: next }] });
    prior = next;
  }
  state.npcs[1].穿着 = prior;
  const slots = []; let cursor = 0;
  const React = { createElement: (type, props, ...kids) => ({ type, props: props || {}, kids }), useState(initial) { const i = cursor++; if (!(i in slots)) slots[i] = typeof initial === 'function' ? initial() : initial; return [slots[i], value => { slots[i] = typeof value === 'function' ? value(slots[i]) : value; }]; }, useEffect() {} };
  const Panel = createWearHistoryPanel(React, { foldProps: createViewFolds() });
  const render = () => { cursor = 0; return Panel({ state, actor: state.npcs[1], gameId: 'test' }); };
  const closed = render(); assert.equal(closed.props.open, false);
  const node = { open: true }; closed.props.onToggle({ currentTarget: node, target: node });
  const tree = render(), text = JSON.stringify(tree);
  assert.equal(tree.props.open, true);
  const stat = Panel.stats('test');
  assert.ok(stat && stat.ms >= 0 && stat.count === 7);
  assert.ok(text.includes('sim-wear-timeline'));
  assert.ok(text.includes('sim-wear-compare'));
  assert.ok(text.includes('更早'), text.slice(0, 1600));
  assert.ok(text.includes('旧衬衣'));
  assert.ok(text.includes('新连衣裙'));
  assert.ok(text.includes('sim-wear-rarity r-R'));
  assert.ok(text.includes('@media(max-width:620px)'));
});
