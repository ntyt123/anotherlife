import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness } from './harness.mjs';
import { loadClient } from './client-harness.mjs';

const walk = (node, out = []) => { if (Array.isArray(node)) node.forEach(x => walk(x, out)); else if (node && typeof node === 'object') { out.push(node); walk(node.kids || [], out); } return out; };
const words = node => typeof node === 'string' || typeof node === 'number' ? String(node) : Array.isArray(node) ? node.map(words).join('') : node && typeof node === 'object' ? words(node.kids || []) : '';
const cls = (node, name) => String(node.props?.className || '').split(' ').includes(name);
const flush = () => new Promise(resolve => setImmediate(resolve));
const baseIssues = [
  { id: 'e', severity: 'error', category: '财务与经营', title: '现金断链', detail: '现金与记录不同', path: ['protagonist', '金钱'], action: { tab: 'assets' } },
  { id: 'r', severity: 'review', category: '世界与时间', title: '时间倒退', detail: '可能是回忆', action: { tab: 'play' } },
  { id: 'i', severity: 'info', category: '角色与关系', title: '角色缺身份', detail: '甲缺身份', action: { actorId: 'a' } },
  { id: 'a', severity: 'error', category: '资源与附件', title: '头像文件缺失', detail: '文件不存在' }
];
async function fixture(issues = baseIssues) {
  const host = await createHarness(), state = host.api.defaultState(); host.cleanup();
  state.gameId = 'test'; state.phase = 'play'; state.simulation = { enabled: false }; state.npcs = [{ actorId: 'a', 姓名: '甲', 年龄: 30 }, { actorId: 'b', 姓名: '甲', 年龄: 31 }];
  const calls = [], report = { generatedAt: 1, summary: { error: 2, review: 1, info: 1 }, issues, truncated: [] };
  const client = loadClient(async (name, args) => {
    calls.push([name, args]); if (name.endsWith('/ping')) return { protocol: 16 };
    if (name.endsWith('/data-quality-report')) return report;
    if (name.endsWith('/remove-protagonist-copies')) return { state, removed: 1 };
    return state;
  });
  client.render().functions.initLoaded(state); client.render().functions.openGenericTab('settings');
  walk(client.render().tree).find(n => n.type==='button' && words(n)==='存档' && 'aria-pressed' in n.props).props.onClick();
  return { state, client, calls, report };
}
async function openReport(f) {
  const details = walk(f.client.render().tree).find(node => cls(node, 'sim-quality'));
  assert.equal(details.props.open, false);
  details.props.onToggle({ currentTarget: { open: true } }); await flush(); await flush(); await flush();
}

test('全局报告默认折叠，展开后显示多类问题并可按级别分类筛选', async () => {
  const f = await fixture(); await openReport(f);
  let text = words(f.client.render().tree);
  for (const value of ['财务与经营', '世界与时间', '角色与关系', '资源与附件', '现金断链', '时间倒退', '头像文件缺失']) assert.ok(text.includes(value), value);
  const details = walk(f.client.render().tree).find(node => cls(node, 'sim-quality'));
  const selects = walk(details).filter(node => node.type === 'select');
  selects[0].props.onChange({ target: { value: 'error' } });
  text = words(f.client.render().tree);
  assert.ok(text.includes('现金断链')); assert.ok(!text.includes('可能是回忆'));
  const after = walk(f.client.render().tree).find(node => cls(node, 'sim-quality'));
  const next = walk(after).filter(node => node.type === 'select');
  next[0].props.onChange({ target: { value: 'all' } });
  const again = walk(f.client.render().tree).find(node => cls(node, 'sim-quality'));
  const finalSelects = walk(again).filter(node => node.type === 'select');
  finalSelects[1].props.onChange({ target: { value: '世界与时间' } });
  text = words(f.client.render().tree); assert.ok(text.includes('时间倒退')); assert.ok(!text.includes('现金与记录不同'));
});

test('报告角色跳转到真实详情，重复候选跳转原合并窗口', async () => {
  const f = await fixture([...baseIssues, { id: 'm', severity: 'review', category: '角色与关系', title: '重复角色', detail: '甲 / 甲', action: { merge: true } }]);
  await openReport(f);
  walk(f.client.render().tree).find(node => node.props?.onClick && words(node) === '打开角色').props.onClick();
  assert.ok(f.client.render().functions.npcModalView());
  f.client.render().functions.openGenericTab('settings');
  walk(f.client.render().tree).find(node => node.props?.onClick && words(node) === '进入合并').props.onClick();
  assert.ok(walk(f.client.render().tree).some(node => words(node) === '合并候选 1'));
});

test('主角误卡清理需要确认，确认后调用专用宿主接口', async () => {
  const f = await fixture([{ id: 'c', severity: 'error', category: '角色与关系', title: '主角同名卡', detail: '主角误卡', action: { cleanup: true } }]);
  await openReport(f);
  walk(f.client.render().tree).find(node => node.props?.onClick && words(node) === '确认移除误卡').props.onClick();
  assert.ok(words(f.client.render().tree).includes('相似姓名与历史正文保留'));
  walk(f.client.render().tree).find(node => node.props?.onClick && words(node) === '确定').props.onClick(); await flush(); await flush();
  assert.ok(f.calls.some(([name]) => name.endsWith('/remove-protagonist-copies')));
});
