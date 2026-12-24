import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness } from './harness.mjs';
import { loadClient } from './client-harness.mjs';

const walk = (node, out = []) => { if (Array.isArray(node)) node.forEach(x => walk(x, out)); else if (node && typeof node === 'object') { out.push(node); walk(node.kids || [], out); } return out; };
const words = node => ['string', 'number'].includes(typeof node) ? String(node) : Array.isArray(node) ? node.map(words).join('') : node && node.type !== 'style' ? words(node.kids || []) : '';
const npc = () => ({
  actorId: 'npc:adult', 姓名: '成年对象', 年龄: 24, 生日: '2002-01-01', 性别: '女', 身份: '学生', 最近出场: 1,
  欲望: 64, 性癖: ['恋袜'], 敏感点: ['后颈'], 敏感度: { 后颈: 72 }, 表性格: '在外克制', 里性格: '私下黏人', 身体状态: '嗓音仍有些哑',
  穿着: { 内裤: { 物品: '浅粉棉内裤', 状态: '裆布起褶', 气味: '贴肤的热气', 沾染: { 动情: { 强度: 46, 描述: '裆布有一小片深色' } } } },
  身体: { 颈侧: { 描述: '有一处吻痕', 强度: 60 } }, 私密物品: [{ 名称: '白棉袜', 藏处: '抽屉最里层', 来历: '上次留下的' }]
});
async function fixture(custom = npc()) {
  const e = await createHarness(), state = e.api.defaultState(); e.cleanup();
  state.gameId = 'test'; state.phase = 'play'; state.world.当前日期时间 = '2026年11月1日 12:00';
  state.npcs = [custom]; state.relationships = [];
  const client = loadClient(async () => ({ ok: true }));
  client.render().functions.initLoaded(state);
  const view = client.render(), nav = walk(view.tree).find(n => n.type === 'button' && typeof n.props?.onClick === 'function' && /角色$/u.test(words(n)) && words(n).length < 8);
  if (nav) nav.props.onClick();
  return { client, state };
}

test('实际角色列表显示已有私密摘要，不另调模型', () => {
  return fixture().then(({ client }) => {
    const tree = client.render().tree, nodes = walk(tree), privateCard = nodes.find(n => n.props?.className === 'sim-npc-private');
    assert.ok(privateCard);
    const text = words(privateCard);
    assert.match(text, /恋袜/); assert.match(text, /后颈 72/); assert.doesNotMatch(text, /浅粉棉内裤|颈侧/);
  });
});

test('实际角色详情将衣物与档案分开，并保留补录按钮与私密物品', () => {
  return fixture().then(({ client }) => {
    client.render().functions.openNpcByActorId('npc:adult');
    const modal = client.render().functions.npcModalView(), nodes = walk(modal);
    const component = nodes.find(n => n.type?.name === 'PrivateProfilePanel' && n.props?.actor?.actorId === 'npc:adult');
    assert.ok(component, '应挂载私密档案组件');
    const tree = component.type(component.props), text = words(tree), all = walk(tree);
    assert.doesNotMatch(text,/当前欲望/);
    for (const expected of ['性癖与兴奋点', '敏感部位', '身体痕迹与余韵', '私密反差', '私密物品', '白棉袜']) assert.ok(text.includes(expected), expected);
    assert.doesNotMatch(text,/当前贴身状态/);
    assert.ok(nodes.some(n => typeof n.props?.title === 'string' && n.props.title.includes('补录私密设定')));
    assert.doesNotMatch(words(modal), /🩹 身体/);
  });
});

test('未成年角色列表和详情不显示私密摘要', () => {
  const underage = { ...npc(), 年龄: 17, 生日: '2009-01-01' };
  return fixture(underage).then(({ client }) => {
    assert.equal(walk(client.render().tree).some(n => n.props?.className === 'sim-npc-private'), false);
    client.render().functions.openNpcByActorId('npc:adult');
    const modal = client.render().functions.npcModalView();
    const component = walk(modal).find(n => n.type?.name === 'PrivateProfilePanel' && n.props?.actor?.actorId === 'npc:adult');
    assert.equal(component ? component.type(component.props) : null, null);
    assert.equal(walk(modal).some(n => n.props?.title?.includes?.('补录私密设定')), false);
  });
});

test('旧格式空资料角色不出卡片摘要，详情仅保留补录入口', () => {
  return fixture({ actorId: 'npc:adult', 姓名: '普通成年人', 年龄: 30 }).then(({ client }) => {
    assert.equal(walk(client.render().tree).some(n => n.props?.className === 'sim-npc-private'), false);
    client.render().functions.openNpcByActorId('npc:adult');
    const modal = client.render().functions.npcModalView();
    const component = walk(modal).find(n => n.type?.name === 'PrivateProfilePanel' && n.props?.actor?.actorId === 'npc:adult');
    assert.equal(component, undefined);
    assert.doesNotMatch(words(modal), /私密档案/);
    assert.ok(walk(modal).some(n => typeof n.props?.title === 'string' && n.props.title.includes('补录私密设定')));
  });
});
