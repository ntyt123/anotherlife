import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {stripStorySources, splitStory} from '../lib/story-parser.mjs';
import {plainStoryFallback} from '../lib/story-fallback.mjs';
import {createHarness, clone, pluginRoot} from './harness.mjs';
import {loadClient} from './client-harness.mjs';

const marked = '门开了[source: 2, 4]。\n\n他把钥匙放在桌面上[source: 2, 3]，站在窗边等她回答。';
const clean = '门开了。\n\n他把钥匙放在桌面上，站在窗边等她回答。';
test('截图同格式的多个来源引用只删标记，正文与标点不变', () => {
  assert.equal(stripStorySources(marked), clean);
});
test('支持单编号、大小写、横向空白和中文逗号冒号', () => {
  for (const mark of ['[source:2]', '[SOURCE: 2,4, 18]', '[ source : 2 ， 4 ]', '[source：2]', '[source:\t2,\t4]']) {
    assert.equal(stripStorySources('前' + mark + '后'), '前后');
  }
});
test('英文、普通方括号、链接、非数字或未闭合source标记不误删', () => {
  for (const raw of ['source code', '[行动选项]', '数组[2, 4]', '[source: archive]', '[source: 2a]', '[source: 2,]', '[source: 2, 4', '[资料](https://example.test/source)', '（source: 2）', '[source:\n2]']) {
    assert.equal(stripStorySources(raw), raw);
  }
});
test('只改标记，不裁空格、段落；重复调用稳定', () => {
  const raw = '  第一段[source: 1]\n\n第二段。[source: 2][source: 3]  ';
  const result = '  第一段\n\n第二段。  ';
  assert.equal(stripStorySources(raw), result);
  assert.equal(stripStorySources(result), result);
  assert.equal(stripStorySources(null), '');
});
test('解析器只清正文，导演笔记和选项不被误作正文清理', () => {
  const result = splitStory('<导演笔记>笔记[source: 9]</导演笔记>\n\n' + marked + '\n\n[行动选项]\n[稳健路线] 查看房间[source: 8]\n[激进路线] 推开窗');
  assert.equal(result.body, clean);
  assert.equal(result.think, '笔记[source: 9]');
  assert.deepEqual(result.options, ['[稳健路线] 查看房间[source: 8]', '[激进路线] 推开窗']);
});
test('只有引用不构成可用正文，不把引用保存成剧情', () => {
  assert.equal(splitStory('[source: 2, 4]').body, '');
  assert.equal(plainStoryFallback('[source: 2, 4]').accepted, false);
});

const reply = (raw, args) => (async function* () {
  if (raw) yield {type: 'text-delta', index: 0, text: raw};
  if (args) yield {type: 'tool-call-delta', id: 'g', index: 0, name: 'game', argumentsDelta: JSON.stringify(args)};
  yield {type: 'finish', reason: {kind: args ? 'tool-calls' : 'stop'}};
})();
async function rig({toolMode = false, toolResult = false} = {}) {
  const e = await createHarness({stream: req => {
    const isStory = (req.tools || []).some(t => t.name === 'game') || JSON.stringify(req).includes('【正文长度】');
    if (isStory) return reply(toolResult ? '同次可见文本不应该替代工具正文。' : marked, toolResult ? {game_content: marked, think: '', options: []} : undefined);
    return reply(JSON.stringify({protagonist: {金钱: 900}, summary: '交接钥匙。'}));
  }});
  const s = e.api.defaultState();
  s.gameId = 'test'; s.phase = 'play'; s.simulation = {enabled: false};
  s.protagonist.姓名 = '样本主角'; s.protagonist.金钱 = 1000; s.npcs = [];
  s.world.当前日期时间 = '2026年11月1日 10:00';
  s.config.body = {provider: 'test', model: 'test'};
  s.config.toolMode = toolMode; s.config.scentByAI = false;
  s.config.settle = {provider: 'test', model: 'test'};
  s.story.current_message_index = 1;
  s.story.dataCompletion = {wardrobes: {[JSON.stringify(['protagonist', '样本主角'])]: true}, attempted: {}};
  s.transcript = [{seq: 0, role: 'assistant', textVersion: 'source-test-v0', body: '普通开局。', diffs: [], issues: [], options: []}];
  e.seed('test', s);
  return {e, s};
}
for (const [name, config] of [['普通正文', {toolMode: false}], ['game工具正文', {toolMode: true, toolResult: true}], ['工具未调用时同次普通正文兜底', {toolMode: true}]]) {
  test(name + '：正式生成和结算使用干净正文，不重试、不重写旧轮', async () => {
    const {e} = await rig(config);
    try {
      const old = clone(e.getState('test').transcript[0]);
      await e.call('generateStory', {gameId: 'test', input: '继续交接钥匙'});
      const state = e.getState('test'), entry = state.transcript.filter(t => t.role === 'assistant').at(-1);
      assert.equal(entry.body, clean);
      assert.equal(state.protagonist.金钱, 900);
      assert.deepEqual(clone(state.transcript[0]), old);
      const storyCalls = e.requests.filter(req => (req.tools || []).some(t => t.name === 'game') || JSON.stringify(req).includes('【正文长度】'));
      assert.equal(storyCalls.length, 1);
      const settlement = e.requests.find(req => String(req.system).includes('后台变量结算器'));
      assert.ok(settlement, '真实结算路径必须执行');
      assert.doesNotMatch(JSON.stringify(settlement), /\[source\s*:/i);
      assert.match(JSON.stringify(settlement), /他把钥匙放在桌面上/);
    } finally { e.cleanup(); }
  });
}
const walk = tree => Array.isArray(tree) ? tree.flatMap(walk) : tree && typeof tree === 'object' ? [tree, ...(tree.kids || []).flatMap(walk)] : [];
const words = tree => Array.isArray(tree) ? tree.map(words).join('') : tree && typeof tree === 'object' ? (tree.kids || []).map(words).join('') : typeof tree === 'string' || typeof tree === 'number' ? String(tree) : '';
test('实际App隐藏旧助手正文引用，玩家输入保留，原文不变且无保存RPC', async () => {
  const {e, s} = await rig();
  try {
    s.transcript = [
      {seq: 0, role: 'assistant', body: '开局[source: 1]。', diffs: [], issues: [], options: []},
      {seq: 1, role: 'user', body: '请解释[source: 2, 4]。', diffs: [], issues: [], options: []},
      {seq: 1, role: 'assistant', body: marked, diffs: [], issues: [], options: []},
    ];
    const before = clone(s), calls = [];
    const client = loadClient(async (...args) => { calls.push(args); return null; });
    client.render('test').functions.initLoaded(s);
    const view = client.render('test'), nodes = walk(view.tree);
    const messages = nodes.filter(n => n.props?.className === 'sim-msg assistant');
    assert.equal(messages.length, 2);
    for (const message of messages) {
      const bodyNode = walk(message).find(n => n.props?.className === 'sim-body-text');
      assert.ok(bodyNode); assert.doesNotMatch(words(bodyNode), /\[source\s*:/i);
    }
    const latest = messages.find(n => n.props['data-seq'] === 1);
    assert.match(words(latest), /他把钥匙放在桌面上/);
    const user = nodes.find(n => n.props?.className === 'sim-msg user');
    assert.ok(user); assert.match(words(user), /\[source: 2, 4\]/);
    assert.deepEqual(clone(view.functions.getState()), before);
    assert.deepEqual(clone(s), before);
    assert.equal(calls.length, 0);
  } finally { e.cleanup(); }
});
test('两端引用清理函数逐字一致，防止解析与显示的规则漂移', () => {
  const host = fs.readFileSync(path.join(pluginRoot, 'lib/story-parser.mjs'), 'utf8').replace(/\r\n/g, '\n');
  const client = fs.readFileSync(path.join(pluginRoot, 'client.js'), 'utf8').replace(/\r\n/g, '\n').replace(/^ {8}/gm, '');
  const extract = src => src.match(/function stripStorySources\(value\) \{[^]*?\n\}/)?.[0];
  assert.ok(extract(host)); assert.equal(extract(client), extract(host));
});
