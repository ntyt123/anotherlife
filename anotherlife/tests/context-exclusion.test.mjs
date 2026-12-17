import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness, clone } from './harness.mjs';
import { loadClient } from './client-harness.mjs';
import { isExcludedFromContext, contextTranscript } from '../lib/context-exclusion.mjs';
import { phoneStoryMemory } from '../lib/phone-context.mjs';
import { storyNewsSources } from '../lib/news-text.mjs';

const BAD = 'UNWANTED_REPLY_9f27';
const BAD_SUMMARY = 'UNWANTED_SUMMARY_53c1';
const GOOD = 'KEPT_REPLY_71bd';
function history() {
  return [
    { seq: 0, role: 'assistant', body: '开局。', summary: '开局小结。', diffs: [] },
    { seq: 1, role: 'user', body: '玩家一。' },
    { seq: 1, role: 'assistant', body: BAD, summary: BAD_SUMMARY, diffs: [{ path: ['protagonist', '金钱'], from: 100, to: 90 }] },
    { seq: 2, role: 'user', body: '玩家二。' },
    { seq: 2, role: 'assistant', body: 'EARLY_KEPT_26a', summary: 'EARLY_SUMMARY_26a', diffs: [] },
    { seq: 3, role: 'user', body: '玩家三。' },
    { seq: 3, role: 'assistant', body: 'RECENT_KEPT_37b', summary: 'RECENT_SUMMARY_37b', diffs: [] },
    { seq: 4, role: 'user', body: '玩家四。' },
    { seq: 4, role: 'assistant', body: GOOD, summary: '最新小结。', diffs: [] },
    { seq: 5, role: 'user', body: '当前输入。' },
  ];
}
async function env() {
  const e = await createHarness();
  const s = e.api.defaultState();
  s.gameId = 'test'; s.phase = 'play'; s.simulation = { enabled: false };
  s.protagonist.姓名 = '测试主角'; s.config.recentRounds = 2;
  s.transcript = history();
  e.seed('test', s);
  return { e, s };
}
const walk = tree => Array.isArray(tree) ? tree.flatMap(walk) : tree && typeof tree === 'object' ? [tree, ...(tree.kids || []).flatMap(walk)] : [];

test('旧回复默认进入上下文，只有AI回复的明确排除标记生效', () => {
  assert.equal(isExcludedFromContext({ role: 'assistant' }), false);
  assert.equal(isExcludedFromContext({ role: 'assistant', excludeFromContext: false }), false);
  assert.equal(isExcludedFromContext({ role: 'assistant', excludeFromContext: true }), true);
  assert.equal(isExcludedFromContext({ role: 'user', excludeFromContext: true }), false);
  assert.equal(contextTranscript({ transcript: history() }).length, 10);
});

test('最近原文、更早轮小结与实际正文提示都跳过被关闭回复，玩家输入保留', async () => {
  const { e, s } = await env();
  try {
    s.transcript.find(t => t.seq === 1 && t.role === 'assistant').excludeFromContext = true;
    const recent = e.api.recentSection(s, 2);
    assert.doesNotMatch(recent, new RegExp(BAD));
    assert.doesNotMatch(recent, new RegExp(BAD_SUMMARY));
    assert.match(recent, /玩家三。/);
    assert.match(recent, /EARLY_SUMMARY_26a/);
    assert.match(recent, /RECENT_KEPT_37b/);
    const prompt = await e.api.storySystemPrompt(s, '当前输入。', { all: true });
    assert.doesNotMatch(prompt, new RegExp(BAD));
    assert.doesNotMatch(prompt, new RegExp(BAD_SUMMARY));
    assert.match(prompt, new RegExp(GOOD));
  } finally { e.cleanup(); }
});

test('后续摘要、神谕目录、搜索与按轮读取都不能带回关闭文本', async () => {
  const { e, s } = await env();
  try {
    s.transcript.find(t => t.seq === 1 && t.role === 'assistant').excludeFromContext = true;
    const summary = e.api.summarySource(s, 1, 4, 1000);
    assert.doesNotMatch(summary, new RegExp(BAD));
    assert.match(summary, /玩家一。/);
    assert.match(summary, /EARLY_KEPT_26a/);
    assert.doesNotMatch(e.api.transcriptIndex(s), new RegExp(BAD));
    assert.doesNotMatch(e.api.recentBodies(s, 5), new RegExp(BAD));
    assert.match(await e.api.runOracleTool(s, 'search_transcript', { query: BAD }, 'test'), /正文里没有/);
    assert.match(await e.api.runOracleTool(s, 'search_transcript', { query: GOOD }, 'test'), new RegExp(GOOD));
    const read = await e.api.runOracleTool(s, 'read_turns', { from: 1, to: 1 }, 'test');
    assert.doesNotMatch(read, new RegExp(BAD));
    assert.match(read, /玩家一。/);
  } finally { e.cleanup(); }
});

test('手机相关剧情、社交动态来源和检索用最近正文都遵守同一开关', async () => {
  const { e, s } = await env();
  try {
    s.transcript.find(t => t.seq === 4 && t.role === 'assistant').excludeFromContext = true;
    assert.equal(phoneStoryMemory(s, [GOOD]), '');
    assert.ok(!storyNewsSources(s).some(t => String(t.body).includes(GOOD)));
    const haystack = e.api.buildHaystack(s, '当前');
    assert.doesNotMatch(haystack, new RegExp(GOOD));
    assert.match(haystack, /RECENT_KEPT_37b/);
  } finally { e.cleanup(); }
});

test('专用接口持久保存开关，可重新开启，正文与差分不变', async () => {
  const { e } = await env();
  try {
    const before = clone(e.getState('test').transcript.find(t => t.seq === 1 && t.role === 'assistant'));
    const off = await e.call('setTurnContext', { gameId: 'test', seq: 1, includeInContext: false });
    const excluded = off.transcript.find(t => t.seq === 1 && t.role === 'assistant');
    assert.equal(excluded.excludeFromContext, true);
    assert.equal(excluded.body, before.body);
    assert.equal(JSON.stringify(excluded.diffs), JSON.stringify(before.diffs));
    assert.equal(e.getState('test').transcript.find(t => t.seq === 1 && t.role === 'assistant').excludeFromContext, true);
    const on = await e.call('setTurnContext', { gameId: 'test', seq: 1, includeInContext: true });
    assert.equal(Object.hasOwn(on.transcript.find(t => t.seq === 1 && t.role === 'assistant'), 'excludeFromContext'), false);
    assert.match(e.api.recentSection(e.getState('test'), 2), new RegExp(BAD_SUMMARY));
    await assert.rejects(e.call('setTurnContext', { gameId: 'test', seq: 1, includeInContext: 'no' }), /参数无效/);
    await assert.rejects(e.call('setTurnContext', { gameId: 'test', seq: 99, includeInContext: false }), /没有找到/);
  } finally { e.cleanup(); }
});

test('生成进行中拒绝切换，避免覆盖正在写入的存档', async () => {
  const { e } = await env();
  try {
    e.api.RUNNING.set('test', { stop: false });
    await assert.rejects(e.call('setTurnContext', { gameId: 'test', seq: 1, includeInContext: false }), /等待当前生成结束/);
    assert.equal(e.getState('test').transcript.find(t => t.seq === 1 && t.role === 'assistant').excludeFromContext, undefined);
  } finally { e.api.RUNNING.delete('test'); e.cleanup(); }
});

test('实际App每条AI回复都有开关，关闭样式可见，点击调用真实保存接口', async () => {
  const { e, s } = await env();
  try {
    s.transcript.find(t => t.seq === 1 && t.role === 'assistant').excludeFromContext = true;
    e.seed('test', s);
    const calls = [], client = loadClient((name, args) => { calls.push([name, args]); return e.handles.get(name)(args); });
    client.render('test').functions.initLoaded(s);
    const view = client.render('test'), messages = walk(view.tree).filter(n => String(n.props?.className || '').startsWith('sim-msg assistant'));
    const excluded = messages.find(n => n.props['data-seq'] === 1), normal = messages.find(n => n.props['data-seq'] === 0);
    assert.match(excluded.props.className, /sim-context-excluded/);
    const offToggle = walk(excluded).find(n => n.type === 'input' && n.props?.type === 'checkbox');
    const onToggle = walk(normal).find(n => n.type === 'input' && n.props?.type === 'checkbox');
    assert.equal(offToggle.props.checked, false); assert.equal(onToggle.props.checked, true);
    await offToggle.props.onChange();
    assert.ok(calls.some(([name, args]) => name.endsWith('/set-turn-context') && args.seq === 1 && args.includeInContext === true));
    assert.equal(client.render('test').functions.getState().transcript.find(t => t.seq === 1 && t.role === 'assistant').excludeFromContext, undefined);
  } finally { e.cleanup(); }
});

test('开关变化不改变前端正文指纹，避免正文滚动跳到最新轮次', async () => {
  const { e } = await env();
  try {
    const before = e.getState('test'), after = clone(before);
    after.transcript.find(t => t.seq === 1 && t.role === 'assistant').excludeFromContext = true;
    const client = loadClient();
    assert.equal(client.api.txFingerprint(before), client.api.txFingerprint(after));
  } finally { e.cleanup(); }
});

const textOf = node => Array.isArray(node) ? node.map(textOf).join('') : node && typeof node === 'object' ? textOf(node.kids || []) : typeof node === 'string' ? node : '';
test('同一回复关闭后正文与恢复入口始终可见，再开启仍显示原文', async () => {
  const { e, s } = await env();
  try {
    const client = loadClient((name, args) => e.handles.get(name)(args));
    client.render('test').functions.initLoaded(s);
    const find = () => walk(client.render('test').tree).find(n => n.props?.['data-seq'] === 1 && String(n.props?.className || '').startsWith('sim-msg assistant'));
    const toggle = n => walk(n).find(x => x.type === 'input' && x.props?.type === 'checkbox');
    let node = find();
    assert.ok(node); assert.equal(toggle(node).props.checked, true);
    await toggle(node).props.onChange();
    node = find(); assert.ok(node, '关闭不能移除回复');
    assert.match(textOf(node), new RegExp(BAD));
    assert.match(textOf(node), /不作为前文/);
    assert.equal(toggle(node).props.checked, false);
    await toggle(node).props.onChange();
    node = find(); assert.ok(node);
    assert.match(textOf(node), new RegExp(BAD));
    assert.equal(toggle(node).props.checked, true);
  } finally { e.cleanup(); }
});
