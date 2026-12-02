import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness, clone } from './harness.mjs';

const update = state => ({ world: { 当前日期时间: '2026年11月6日 13:00' }, protagonist: { 当前状态: state }, summary: '重算完成。' });
async function fixture(mode) {
  const e = await createHarness({ stream: () => (async function* () {
    if (mode === 'reasoning') {
      yield { type: 'reasoning-delta', index: 0, text: '<think>先核对本轮。</think>\n' + JSON.stringify(update('思考通道结果')) };
      yield { type: 'text-delta', index: 0, text: '<think>只看见检查清单，没有可见JSON。' };
    } else if (mode === 'tool') {
      yield { type: 'reasoning-delta', index: 0, text: JSON.stringify(update('不应覆盖工具的思考结果')) };
      yield { type: 'tool-call-delta', id: 'settle-1', name: 'submit_variables', index: 0, argumentsDelta: JSON.stringify(update('工具调用结果')) };
      yield { type: 'text-delta', index: 0, text: '<think>工具已经提交。' };
    } else if (mode === 'missing-array-close') {
      const malformed = '{"world":{"当前日期时间":"2026年11月6日 13:00"},"intimacyEvents":[{"eventId":"new_1","mode":"record","partners":[],"snapshot":{"detail":"样本快照"}},"summary":"重算完成。","protagonist":{"当前状态":"缺失数组括号已修复"}}';
      yield { type: 'tool-call-delta', id: 'settle-1', name: 'emit_state_update', index: 0, argumentsDelta: malformed };
    } else if (mode === 'concatenated') {
      const full = JSON.stringify(update('重复参数中的有效结果'));
      yield { type: 'tool-call-delta', id: 'settle-1', name: 'emit_state_update', index: 0, argumentsDelta: full };
      yield { type: 'tool-call-delta', id: 'settle-1', name: 'emit_state_update', index: 0, argumentsDelta: full };
    } else {
      yield { type: 'reasoning-delta', index: 0, text: '<think>没有闭合，也没有变量JSON' };
      yield { type: 'text-delta', index: 0, text: '<think>仍然没有有效结果' };
    }
    yield { type: 'finish', reason: { kind: ['tool', 'concatenated', 'missing-array-close'].includes(mode) ? 'tool-calls' : 'stop' } };
  })() });
  const s = e.api.defaultState();
  s.gameId = 'test'; s.phase = 'play'; s.simulation = { enabled: false };
  s.config.settle = { provider: 'test', model: 'test' }; s.config.scentByAI = false;
  s.protagonist.姓名 = '样本主角'; s.protagonist.当前状态 = '旧状态';
  s.world.当前日期时间 = '2026年11月6日 12:00'; s.npcs = [];
  s.transcript = [{ role: 'assistant', seq: 1, body: '本轮需要重算的正文。', textVersion: 'v1', diffs: [], issues: [], options: [] }];
  s.story.current_message_index = 1;
  e.seed('test', s);
  return e;
}

test('重算可见正文只有think时，回退思考通道并剥掉think后接受完整JSON', async () => {
  const e = await fixture('reasoning');
  try {
    await e.call('regenerateLatestVars', { gameId: 'test' });
    const s = e.getState('test');
    assert.equal(s.protagonist.当前状态, '思考通道结果');
    assert.equal(s.world.当前日期时间, '2026年11月6日 13:00');
    assert.equal(e.requests.length, 1);
  } finally { e.cleanup(); }
});

test('有效工具调用仍优先于思考通道JSON', async () => {
  const e = await fixture('tool');
  try {
    await e.call('regenerateLatestVars', { gameId: 'test' });
    assert.equal(e.getState('test').protagonist.当前状态, '工具调用结果');
    assert.equal(e.requests.length, 1);
  } finally { e.cleanup(); }
});

test('工具参数重复或串联完整JSON时逐个识别有效对象', async () => {
  const e = await fixture('concatenated');
  try {
    await e.call('regenerateLatestVars', { gameId: 'test' });
    assert.equal(e.getState('test').protagonist.当前状态, '重复参数中的有效结果');
  } finally { e.cleanup(); }
});

test('intimacyEvents数组漏闭合后直接跟summary时补回数组括号', async () => {
  const e = await fixture('missing-array-close');
  try {
    await e.call('regenerateLatestVars', { gameId: 'test' });
    const s = e.getState('test');
    assert.equal(s.protagonist.当前状态, '缺失数组括号已修复');
    assert.equal(s.world.当前日期时间, '2026年11月6日 13:00');
    assert.equal(s.transcript[0].summary, '重算完成。');
  } finally { e.cleanup(); }
});

test('两个通道都无效时保留原档，不自动重试', async () => {
  const e = await fixture('invalid'), before = clone(e.getState('test'));
  try {
    await assert.rejects(() => e.call('regenerateLatestVars', { gameId: 'test' }), /没给出有效的变量更新/);
    assert.deepEqual(clone(e.getState('test')), before);
    assert.equal(e.requests.length, 1);
  } finally { e.cleanup(); }
});
