import test from 'node:test';
import assert from 'node:assert/strict';
import { createIntimacyPanel } from '../lib/intimacy-client.js';
import { intimacyEnabled, intimacySummary, intimacyContext, applyIntimacyEvents, INTIMACY_RULES, INTIMACY_SCHEMA } from '../lib/intimacy-core.mjs';

const state = () => ({
  gameId: 'intimates', phase: 'play',
  world: { 当前日期时间: '2026年11月1日 10:00', 当前地点: '住所' },
  protagonist: { 姓名: '成年主角', 年龄: 25 },
  npcs: [{ 姓名: '成年对象', 年龄: 24, actorId: 'actor:a', 穿着: { 袜子: { 物品: '当前黑袜', 气味: '当前气味' } } }]
});
const payload = () => ({
  eventId: 'new_1', mode: 'record', partners: [{ partner: 'actor:a', acts: [{ type: '性交', count: 1, countKnown: true }] }],
  snapshot: {
    garments: [{ actor: '成年对象', slot: '袜子', item: '白棉短袜', wearTime: '一整天', condition: '袜口松塌，袜底还带着体温', scent: '热棉下压着脚掌的酸咸汗味', stains: '前掌汗湿', handling: '脱下后被拿在指间嗅闻', keptBy: '成年主角', ignored: '不得保存' }],
    fluids: [{ actor: '成年对象', type: '汗', location: '白棉袜前掌', state: '潮热，贴着棉布留下湿意', ignored: '不得保存' }]
  }
});
const apply = (s, value, seq = 1) => applyIntimacyEvents(s, value, { seq, textVersion: 'v' + seq });
const React = { createElement: (type, props, ...kids) => ({ type, props: props || {}, kids }) };
const Panel = createIntimacyPanel(React, { intimacyEnabled, intimacySummary });
const walk = (node, out = []) => { if (Array.isArray(node)) node.forEach(x => walk(x, out)); else if (node && typeof node === 'object') { out.push(node); walk(node.kids || [], out); } return out; };
const words = node => ['string', 'number'].includes(typeof node) ? String(node) : Array.isArray(node) ? node.map(words).join('') : node && node.type !== 'style' ? words(node.kids || []) : '';

test('工具schema保持既有扁平结构，提示与校验仍支持衣物体液数组', () => {
  const properties = INTIMACY_SCHEMA.items.properties.snapshot.properties;
  assert.deepEqual(Object.keys(properties), ['initiative', 'aftercare', 'trace', 'clothing', 'scent', 'detail']);
  assert.equal(Object.hasOwn(properties, 'garments'), false);
  assert.equal(Object.hasOwn(properties, 'fluids'), false);
  assert.match(INTIMACY_RULES, /不要拿角色当前穿着冒充当时快照/);
  assert.match(INTIMACY_RULES, /脱下、收走、藏起、嗅闻或保留/);
});

test('衣物与体液按事件保存，仅保留白名单字段', () => {
  const s = state(), result = apply(s, [payload()]);
  assert.equal(result.accepted, true);
  const snapshot = s.protagonist.intimacyHistory.events[0].snapshot;
  assert.equal(snapshot.garments.length, 1);
  assert.equal(snapshot.garments[0].item, '白棉短袜');
  assert.equal(snapshot.garments[0].keptBy, '成年主角');
  assert.equal(snapshot.garments[0].ignored, undefined);
  assert.equal(snapshot.fluids[0].location, '白棉袜前掌');
  assert.equal(snapshot.fluids[0].ignored, undefined);
});

test('续接省略数组保留旧档案，提交新数组替换而不重复', () => {
  const s = state(); apply(s, [payload()]);
  const id = s.protagonist.intimacyHistory.events[0].id;
  const continued = { ...payload(), eventId: id, mode: 'continue' };
  delete continued.snapshot;
  apply(s, [continued], 2);
  assert.equal(s.protagonist.intimacyHistory.events[0].snapshot.garments.length, 1);
  const replacement = { ...payload(), eventId: id, mode: 'continue', snapshot: { garments: [{ actor: '成年对象', slot: '内裤', item: '浅粉棉内裤', scent: '贴肤的热气' }] } };
  apply(s, [replacement], 3);
  const snapshot = s.protagonist.intimacyHistory.events[0].snapshot;
  assert.equal(snapshot.garments.length, 1);
  assert.equal(snapshot.garments[0].item, '浅粉棉内裤');
  assert.equal(snapshot.fluids.length, 1);
});

test('事件卡展示衣物气味沾染处置与体液，不读取当前穿着', () => {
  const s = state(); apply(s, [payload()]);
  const tree = Panel({ state: s }), text = words(tree), nodes = walk(tree);
  assert.ok(nodes.some(n => n.props?.className === 'sim-intimacy-intimates'));
  for (const expected of ['贴身衣物与体液', '白棉短袜', '热棉下压着脚掌的酸咸汗味', '前掌汗湿', '脱下后被拿在指间嗅闻', '成年主角', '白棉袜前掌', '潮热，贴着棉布留下湿意']) assert.ok(text.includes(expected), expected);
  assert.doesNotMatch(text, /当前黑袜|当前气味/);
});

test('旧事件没有新数组时不显示衣物体液档案，不补造历史', () => {
  const s = state(), value = payload(); delete value.snapshot; apply(s, [value]);
  const text = words(Panel({ state: s }));
  assert.doesNotMatch(text, /贴身衣物与体液|当前黑袜|当前气味/);
});

test('新增衣物体液档案不进入正文账本上下文', () => {
  const s = state(); apply(s, [payload()]);
  const context = intimacyContext(s);
  for (const privateText of ['白棉短袜', '酸咸汗味', '白棉袜前掌', 'garments', 'fluids']) assert.equal(context.includes(privateText), false);
});
