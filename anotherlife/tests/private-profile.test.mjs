import test from 'node:test';
import assert from 'node:assert/strict';
import { privateAdult, buildPrivateProfile, createPrivateProfilePanel, privateProfileStats } from '../lib/private-profile.mjs';

const actor = () => ({
  姓名: '成年对象', 年龄: 24, 生日: '2002-05-20', 表性格: '在外克制寡言', 里性格: '私下黏人，容易嘴硬',
  欲望: 68, 身体状态: '肩头还泛着热，嗓音有些哑', 性癖: ['恋袜', '羞耻', '恋袜'],
  敏感点: ['后颈', { 部位: '耳后', 反应: '被贴近时会缩肩' }], 敏感度: { 后颈: 72, 耳后: 46, 足心: 20 },
  穿着: {
    内衣: { 物品: '米白棉文胸', 状态: '罩杯内侧发潮', 气味: '棉布下压着温热汗意', 气味强度: 38, 穿着时长: '5小时', 沾染: { 汗: { 强度: 24, 描述: '罩杯边缘微湿' } } },
    内裤: { 物品: '浅粉棉内裤', 状态: '裆布起褶', 气味: '贴肤的热气', 沾染: { 动情: { 强度: 46, 描述: '裆布有一小片深色' } } },
    袜子: { 物品: '白棉短袜', 状态: '袜口松塌', 气味: '脚心热汗浸进棉里', 穿着时长: '1天' },
    上衣: { 物品: '当前外衣不进入贴身档案' }
  },
  身体: { 颈侧: { 描述: '有一处吻痕', 强度: 60 }, 肩头: '留着指压红印' },
  体内: { 描述: '尚未清理', 强度: 75 }
});

test('成年门槛按生日和年龄，未成年不显示私密档案', () => {
  assert.equal(privateAdult({ 生日: '2008-05-20' }, '2026年5月19日'), false);
  assert.equal(privateAdult({ 生日: '2008-05-20' }, '2026年5月20日'), true);
  assert.equal(privateAdult({ 年龄: 18 }, '2026年1月1日'), true);
  const profile = buildPrivateProfile({ ...actor(), 年龄: 17, 生日: '2009-01-01' }, {}, '2026年11月1日');
  assert.equal(profile.adult, false);
  assert.equal(profile.cardLines.length, 0);
});

test('复用现有性癖敏感点和表里性格，不创建新字段', () => {
  const source = actor(), before = JSON.stringify(source), profile = buildPrivateProfile(source, {}, '2026年11月1日');
  assert.equal('desire' in profile,false);
  assert.deepEqual(profile.kinks, ['恋袜', '羞耻']);
  assert.equal(profile.sensitive.find(x => x.part === '耳后').reaction, '被贴近时会缩肩');
  assert.equal(profile.sensitive.find(x => x.part === '后颈').known, '一碰就软');
  assert.equal(profile.publicSide, '在外克制寡言');
  assert.equal(profile.privateSide, '私下黏人，容易嘴硬');
  assert.equal(JSON.stringify(source), before);
});

test('私密档案按关系日期与修订缓存并输出性能统计', () => {
  const source = actor(), rel = {};
  const first = buildPrivateProfile(source, rel, '2026年11月1日', 'cache-test', 4);
  assert.equal(buildPrivateProfile(source, rel, '2026年11月1日', 'cache-test', 4), first);
  assert.notEqual(buildPrivateProfile(source, rel, '2026年11月1日', 'cache-test', 5), first);
  const stat = privateProfileStats('cache-test');
  assert.equal(stat.stage, '私密档案'); assert.equal(stat.count, 3); assert.equal(stat.hits, 1);
});

test('旧欲望和关系档位均不再生成面板字段', () => {
  const source = actor(); delete source.欲望;
  assert.equal(buildPrivateProfile(source, { 欲望: '中' }, '2026年11月1日').desire, undefined);
  source.欲望 = 0;
  assert.equal(buildPrivateProfile(source, {}, '2026年11月1日').desire, undefined);
});

test('当前贴身状态复用三类衣物气味穿着和沾染，不混入普通外衣', () => {
  const profile = buildPrivateProfile(actor(), {}, '2026年11月1日');
  assert.equal(profile.garments.length, 3);
  assert.equal(profile.garments.some(x => x.item.includes('当前外衣')), false);
  assert.equal(profile.garments[1].stains[0].kind, '动情');
  assert.equal(profile.garments[1].stains[0].text, '裆布有一小片深色');
  assert.equal(profile.garments[2].wearTime, '1天');
});

test('身体痕迹兼容字符串和对象，并保留体内余韵', () => {
  const profile = buildPrivateProfile(actor(), {}, '2026年11月1日');
  assert.equal(profile.traces.find(x => x.part === '肩头').text, '留着指压红印');
  assert.equal(profile.traces.find(x => x.part === '颈侧').strength, 60);
  assert.equal(profile.traces.at(-1).part, '体内');
  assert.equal(profile.current, '肩头还泛着热，嗓音有些哑');
});

test('卡片仅保留一条私密摘要，不展示穿着气味和余韵', () => {
  const profile = buildPrivateProfile(actor(), {}, '2026年11月1日');
  assert.equal(profile.cardLines.length, 1);
  assert.equal(profile.cardLines[0].label, '私密');
  const text = JSON.stringify(profile.cardLines);
  for (const excluded of ['内衣', '内裤', '袜子', '米白棉文胸', '浅粉棉内裤', '白棉短袜', '余韵', '贴肤的热气']) assert.ok(!text.includes(excluded), excluded);
  const empty = buildPrivateProfile({ 年龄: 30 }, {}, '2026年11月1日');
  assert.equal(empty.cardLines.length, 0);
});

test('详情不重复展示当前穿着，保留其余私密资料与原有入口', () => {
  const React = { createElement: (type, props, ...kids) => ({ type, props: props || {}, kids }) };
  const Panel = createPrivateProfilePanel(React);
  const tree = Panel({ actor: actor(), date: '2026年11月1日', extra: { type: 'div', props: {}, kids: ['原私密物品与自察'] } });
  const text = JSON.stringify(tree);
  assert.doesNotMatch(text,/当前欲望/);
  for (const expected of ['性癖与兴奋点', '敏感部位', '身体痕迹与余韵', '私密反差', '原私密物品与自察']) assert.ok(text.includes(expected), expected);
  assert.equal(text.includes('当前贴身状态'), false);
  assert.equal(text.includes('罩杯边缘微湿'), false);
});

test('私密资料独立成层，敏感部位按强度降序且保留原样式', () => {
  const React = { createElement: (type, props, ...kids) => ({ type, props: props || {}, kids }) };
  const Panel = createPrivateProfilePanel(React);
  const tree = Panel({ actor: actor(), date: '2026年11月1日', extra: { type: 'div', props: {}, kids: ['原私密物品与自察'] } });
  const walk = (node, out = []) => { if (Array.isArray(node)) node.forEach(x => walk(x, out)); else if (node && typeof node === 'object') { out.push(node); walk(node.kids || [], out); } return out; };
  const words = node => typeof node === 'string' || typeof node === 'number' ? String(node) : Array.isArray(node) ? node.map(words).join('') : node && typeof node === 'object' ? words(node.kids || []) : '';
  const heads = walk(tree).filter(node => String(node.props?.className || '') === 'sim-private-sensitive-head').map(words);
  assert.deepEqual(heads, ['后颈72', '耳后46', '足心20']);
  assert.ok(walk(tree).some(node => node.props?.className === 'sim-private-subhead' && words(node) === '私密资料'));
  const css = walk(tree).find(node => node.type === 'style')?.kids.join('') || '';
  assert.ok(!css.includes('.sim-private-desire-wrap'));
  assert.ok(css.includes('.sim-private-sensitive{display:grid'));
});

test('可联动痕迹显示跳转按钮，其他痕迹保持普通文本', () => {
  const React = { createElement: (type, props, ...kids) => ({ type, props: props || {}, kids }) };
  const Panel = createPrivateProfilePanel(React); let target = '';
  const tree = Panel({ actor: actor(), date: '2026年11月1日', traceTarget: part => part === '肩头' ? '内裤' : '', onTrace: slot => { target = slot; } });
  const walk = (node, out = []) => { if (Array.isArray(node)) node.forEach(x => walk(x, out)); else if (node && typeof node === 'object') { out.push(node); walk(node.kids || [], out); } return out; };
  const links = walk(tree).filter(node => String(node.props?.className || '').includes('sim-private-trace-link'));
  assert.equal(links.length, 1); links[0].props.onClick(); assert.equal(target, '内裤');
});

test('只有当前穿着资料时不产生空私密面板', () => {
  const React = { createElement: (type, props, ...kids) => ({ type, props: props || {}, kids }) };
  const Panel = createPrivateProfilePanel(React);
  const onlyWear = { 年龄: 30, 穿着: actor().穿着 };
  assert.equal(Panel({ actor: onlyWear, date: '2026年11月1日' }), null);
});

test('未成年详情整体不显示，成年人无资料时不产生空面板', () => {
  const React = { createElement: (type, props, ...kids) => ({ type, props: props || {}, kids }) };
  const Panel = createPrivateProfilePanel(React);
  assert.equal(Panel({ actor: { ...actor(), 年龄: 17, 生日: '2009-01-01' }, date: '2026年11月1日' }), null);
  assert.equal(Panel({ actor: { 年龄: 30 }, date: '2026年11月1日' }), null);
});
