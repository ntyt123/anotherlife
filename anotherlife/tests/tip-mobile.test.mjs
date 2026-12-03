import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness } from './harness.mjs';
import { loadClient } from './client-harness.mjs';

const walk = (node, out = []) => { if (Array.isArray(node)) node.forEach(x => walk(x, out)); else if (node && typeof node === 'object') { out.push(node); walk(node.kids || [], out); } return out; };
const hasClass = (node, name) => String(node.props?.className || '').split(' ').includes(name);
const findChip = tree => walk(tree).find(node => hasClass(node, 'sim-chip') && node.props?.onClick && walk(node).some(x => x.kids?.includes('浅粉内裤')));

test('手机详情固定在安全区域，正文独立滚动且可关闭', async () => {
  const host = await createHarness(), state = host.api.defaultState(); host.cleanup();
  state.gameId = 'test'; state.phase = 'play'; state.simulation = { enabled: false };
  state.npcs = [{ actorId: 'a', 姓名: '甲', 年龄: 30, 性别: '女', 穿着: { 内裤: { 物品: '浅粉内裤', 气味: '长气味正文', 气味强度: 78 } } }];
  const client = loadClient(async name => name.endsWith('/ping') ? { protocol: 16 } : state); client.setViewport(390, 700);
  let view = client.render(); view.functions.initLoaded(state); view.functions.openNpcByActorId('a');
  view = client.render();
  let modal = view.functions.npcModalView(), grid = walk(modal).find(node => node.props?.renderChip && Array.isArray(node.props?.slots));
  let rendered = grid.type(grid.props), chip = findChip(rendered); assert.ok(chip);
  chip.props.onClick({ currentTarget: { getBoundingClientRect: () => ({ left: 10, top: 600, bottom: 640 }) } });
  view = client.render(); modal = view.functions.npcModalView(); grid = walk(modal).find(node => node.props?.renderChip && Array.isArray(node.props?.slots));
  rendered = grid.type(grid.props);
  const tip = walk(rendered).find(node => hasClass(node, 'sim-tip'));
  assert.ok(tip); assert.ok(hasClass(tip, 'compact'));
  assert.equal(tip.props.style.left, '12px'); assert.equal(tip.props.style.top, '12px'); assert.equal(tip.props.style.bottom, '12px');
  assert.equal(tip.props.style.transform, 'none');
  assert.ok(walk(rendered).some(node => hasClass(node, 'sim-tip-backdrop')));
  assert.ok(client.source.includes('.sim-tip.compact .sim-tip-rows{flex:1 1 auto;min-height:0;overflow-y:auto'));
  assert.ok(client.source.includes("event.key === 'Escape'"));
  walk(tip).find(node => node.props?.['aria-label'] === '关闭详情').props.onClick({ stopPropagation() {} });
  view = client.render(); modal = view.functions.npcModalView(); grid = walk(modal).find(node => node.props?.renderChip && Array.isArray(node.props?.slots));
  rendered = grid.type(grid.props);
  assert.ok(!walk(rendered).some(node => hasClass(node, 'sim-tip')));
});
