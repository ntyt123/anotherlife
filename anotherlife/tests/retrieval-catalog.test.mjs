import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness } from './harness.mjs';

async function fixture(t, answer, slot = true) {
  const e = await createHarness({ stream: async function* () {
    yield { type: 'text-delta', index: 0, text: answer };
    yield { type: 'finish', reason: { kind: 'stop' } };
  }});
  t.after(() => e.cleanup());
  const s = e.api.defaultState();
  s.gameId = 'test';
  s.phase = 'play';
  Object.assign(s.config, { baseline: '姓名', retrieveMax: 2, retrieve: slot ? { provider: 'test', model: 'r' } : {} });
  Object.assign(s.protagonist, { 姓名: '基线主角', 里性格: '基线性格', 物品: [{ 名称: '旧书签' }] });
  s.npcs = Array.from({length: 405}, (_, i) => ({姓名: '成员_' + i, 身份: '排练组', 背景: '甲'.repeat(100) + '原始档案_' + i + '_完'}));
  s.relationships = s.npcs.map(n => ({对象: n.姓名, 关系: '同事', 备注: '记录_' + n.姓名}));
  s.skills_items.技能 = [{ 名称: '弦乐' }];
  s.实体资产 = [{ 名称: '工作室', 楼层: [{ 名称: '二楼', 设施: '琴房标记' }] }];
  s.虚拟资产 = [{ 名称: '版权库', 备注: '最后资产标记' }];
  e.seed(s.gameId, s);
  return { e, s };
}

for (const slot of [true, false]) test('完整短目录只请求一次，正文只取命中项：' + (slot ? '检索槽' : '主模型'), async t => {
  const { e, s } = await fixture(t, '{"ids":["npc.404","rel.404"]}', slot);
  const sys = await e.api.storySystemPrompt(s, '继续排练', {});
  assert.equal(e.requests.length, 1);
  const cat = JSON.stringify(e.requests[0].messages).split('【候选条目（id | 说明）】').at(-1);
  const ids = [...cat.matchAll(/(npc|rel)\.(\d+) \| /g)].map(m => m[1] + '.' + m[2]);
  assert.equal(ids.length, 405);
  assert.equal(new Set(ids).size, 405);
  assert.doesNotMatch(cat,/rel\.\d+ \|/);
  for (const id of ['npc.404', 'item.0', 'skill.0', 'as.0', 'as.0.f0', 'vs.0']) assert.ok(cat.includes(id + ' | '), id);
  assert.ok(!cat.includes('原始档案_'));
  for (const text of ['基线主角', '基线性格', '原始档案_404_完', '记录_成员_404']) assert.ok(sys.includes(text), text);
  assert.ok(!sys.includes('原始档案_0_完') && !sys.includes('最后资产标记'));
  assert.equal(e.api.CONTEXT_BY_GAME.get('test').via, slot ? 'retrieve' : 'main');
});

test('超限时保留模型先选的有效唯一项，不被目录开头挤掉', async t => {
  const { e } = await fixture(t, '{"ids":["bad",42," vs.0 ","vs.0","as.0.f0","npc.0"]}');
  const view = await e.call('previewContext', {gameId: 'test', input: '核对资产'});
  assert.equal(view.mode, 'ai');
  assert.ok(view.ids.includes('vs.0') && view.ids.includes('as.0.f0'));
  assert.ok(!view.ids.includes('npc.0') && !view.ids.includes('as.0'));
  assert.match(view.text, /琴房标记/);
  assert.match(view.text, /最后资产标记/);
});

test('空选仍只用基线，非法回复仍能回退查到尾部人物', async t => {
  for (const answer of ['{"ids":[]}', '格式错误']) {
    const { e } = await fixture(t, answer);
    const view = await e.call('previewContext', {gameId: 'test', input: '请成员_404上台'});
    assert.equal(e.requests.length, 1);
    assert.equal(view.mode, answer.startsWith('{') ? 'ai' : 'fallback');
    assert.equal(view.ids.includes('npc.404'), view.mode === 'fallback');
    assert.match(view.text, /基线性格/);
  }
});
