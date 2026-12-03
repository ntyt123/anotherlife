import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness } from './harness.mjs';
import { loadClient } from './client-harness.mjs';
import { createViewFolds } from '../lib/view-folds.js';

const walk = (node, out = []) => { if (Array.isArray(node)) node.forEach(x => walk(x, out)); else if (node && typeof node === 'object') { out.push(node); walk(node.kids || [], out); } return out; };
const words = node => typeof node === 'string' || typeof node === 'number' ? String(node) : Array.isArray(node) ? node.map(words).join('') : node && typeof node === 'object' ? words(node.kids || []) : '';
const person = (id, name, full = false) => ({ actorId: id, 姓名: name, 年龄: 30, 性别: '女', 最近出场: id === 'a' ? 2 : 1, 欲望: 40, 表性格: '克制', 里性格: '黏人', 穿着: { 上衣: { 物品: name + '上衣' } }, 代表作品: full ? ['作品'] : [], 艺人咖位: full ? '二线' : '' });

test('折叠控制支持编程设置与批量设置且按游戏隔离', () => {
  const folds = createViewFolds(); folds.set('g', 'actor:a:private', true); folds.setMany('g', ['actor:a:skills', 'actor:a:relations'], true);
  assert.equal(folds('g', 'actor:a:private', false).open, true);
  assert.equal(folds('g', 'actor:a:skills', false).open, true);
  assert.equal(folds('h', 'actor:a:private', false).open, false);
});

test('角色分区导航展开当前角色、自动隐藏无资料项并切换下一位', async () => {
  const host = await createHarness(), state = host.api.defaultState(); host.cleanup();
  state.gameId = 'test'; state.phase = 'play'; state.simulation = { enabled: false }; state.npcs = [person('a', '甲', true), person('b', '乙')]; state.story.current_message_index = 2;
  const client = loadClient(async name => name.endsWith('/ping') ? { protocol: 16 } : state);
  let view = client.render(); view.functions.initLoaded(state); view.functions.openNpcByActorId('a');
  view = client.render(); let modal = view.functions.npcModalView(), nav = walk(modal).find(node => node.props?.['aria-label'] === '角色资料分区');
  assert.ok(nav); assert.ok(words(nav).includes('演艺')); assert.ok(words(nav).includes('私密'));
  walk(nav).find(node => words(node) === '私密' && node.props?.onClick).props.onClick();
  view = client.render(); modal = view.functions.npcModalView();
  assert.equal(walk(modal).find(node => node.props?.['data-actor-section'] === 'private').props.open, true);
  nav = walk(modal).find(node => node.props?.['aria-label'] === '角色资料分区');
  walk(nav).find(node => node.props?.['aria-label'] === '下一位角色').props.onClick();
  view = client.render(); modal = view.functions.npcModalView();
  assert.ok(walk(modal).some(node => node.props?.className === 'nm' && words(node) === '乙'));
  nav = walk(modal).find(node => node.props?.['aria-label'] === '角色资料分区');
  assert.ok(!words(nav).includes('演艺'));
  assert.equal(walk(modal).find(node => node.props?.['data-actor-section'] === 'private').props.open, false);
  assert.equal(walk(nav).find(node => node.props?.['aria-label'] === '上一位角色').props.disabled, false);
});

test('全部展开收起仅影响当前角色，资料定位保留输入并报告未命中', async () => {
  const host = await createHarness(), state = host.api.defaultState(); host.cleanup();
  state.gameId = 'test'; state.phase = 'play'; state.simulation = { enabled: false }; state.npcs = [person('a', '甲', true)];
  const client = loadClient(async name => name.endsWith('/ping') ? { protocol: 16 } : state);
  let view = client.render(); view.functions.initLoaded(state); view.functions.openNpcByActorId('a'); view = client.render();
  let modal = view.functions.npcModalView(), nav = walk(modal).find(node => node.props?.['aria-label'] === '角色资料分区');
  walk(nav).find(node => words(node) === '全部展开').props.onClick();
  view = client.render(); modal = view.functions.npcModalView();
  assert.ok(walk(modal).filter(node => node.props?.['data-actor-section'] && node.type === 'details').every(node => node.props.open));
  nav = walk(modal).find(node => node.props?.['aria-label'] === '角色资料分区');
  const input = walk(nav).find(node => node.props?.['aria-label'] === '在角色详情中定位资料');
  input.props.onChange({ target: { value: '不存在的内容' } });
  view = client.render(); modal = view.functions.npcModalView(); nav = walk(modal).find(node => node.props?.['aria-label'] === '角色资料分区');
  walk(nav).find(node => words(node) === '定位').props.onClick();
  view = client.render(); modal = view.functions.npcModalView(); nav = walk(modal).find(node => node.props?.['aria-label'] === '角色资料分区');
  assert.ok(words(nav).includes('未找到'));
  walk(nav).find(node => words(node) === '全部收起').props.onClick();
  view = client.render(); modal = view.functions.npcModalView();
  assert.ok(walk(modal).filter(node => node.props?.['data-actor-section'] && node.type === 'details').every(node => !node.props.open));
});
