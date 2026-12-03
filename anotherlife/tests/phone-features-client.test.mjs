import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness } from './harness.mjs';
import { loadClient } from './client-harness.mjs';
import { smsThreadId } from '../lib/phone-identity.mjs';

const tick = () => new Promise(resolve => setTimeout(resolve, 20));
const walk = (node, out = []) => { if (Array.isArray(node)) node.forEach(x => walk(x, out)); else if (node && typeof node === 'object') { out.push(node); walk(node.kids || [], out); } return out; };
const words = node => typeof node === 'string' || typeof node === 'number' ? String(node) : Array.isArray(node) ? node.map(words).join('') : node && typeof node === 'object' ? words(node.kids || []) : '';
async function setup() {
  const host = await createHarness(), state = host.api.defaultState(); state.gameId = 'test'; state.phase = 'play'; state.protagonist.姓名 = '玩家'; state.world.当前日期时间 = '2026年8月26日 09:30';
  state.npcs = [{ actorId: 'a', 姓名: '甲', 年龄: 30, 联系方式: { 电话: '1001', 微信: 'wx-a' } }, { actorId: 'b', 姓名: '乙', 年龄: 31, 联系方式: { 电话: '1002', 微信: 'wx-b' } }];
  const a = smsThreadId(state, '甲'), b = smsThreadId(state, '乙');
  state.手机.线程[a] = [{ id: a + '#1', 方向: 'in', 类型: 'text', 内容: '记住带钥匙', 时间: '2026年8月26日 09:20' }];
  state.手机.线程[b] = [{ id: b + '#1', 方向: 'out', 类型: 'image', 内容: '', 描述: '记住这张照片', 时间: '2026年8月26日 09:25' }];
  state.手机.动态.朋友圈 = [{ id: 'old', 作者: '玩家', 时间: '2026年8月26日 09:20', 正文: '原帖', 图片: [], 赞: [], 评论: [], 自己发的: true }];
  host.seed('test', state);
  const client = loadClient((name, args) => { const fn = host.handles.get(name); if (!fn) throw Error('无接口：' + name); return fn(args); });
  client.render('test').functions.initLoaded(state);
  return { host, client, state, a, b, current: () => client.render('test').functions };
}

test('真实会话列表支持置顶和未读筛选', async () => {
  const { host, client, current, a } = await setup();
  try {
    await current().phoneLoadThreads('sms'); let f = current(), list = f.getPhone().phoneThreadList;
    await f.phonePinThread(list.find(x => x.threadId === a), true); f = current();
    assert.equal(f.getPhone().phoneThreadList[0].置顶, true);
    f.setPhoneView('threads'); f = current(); assert.ok(words(f.phoneBody()).includes('搜索消息'));
    f.setPhoneThreadFilter('unread'); f = current(); const text = words(f.phoneBody());
    assert.ok(text.includes('甲')); assert.ok(!text.includes('乙'));
  } finally { host.cleanup(); }
});

test('全局搜索命中可打开原会话并高亮目标消息', async () => {
  const { host, current, a } = await setup();
  try {
    let f = current(); f.setPhoneView('search'); f.setPhoneGlobalQuery('记住'); f = current(); await f.phoneRunGlobalSearch(); f = current();
    assert.equal(f.getPhone().phoneGlobalItems.length, 2);
    f.phoneOpenSearchHit(f.getPhone().phoneGlobalItems.find(x => x.threadId === a)); await tick(); f = current();
    assert.equal(f.getPhone().phoneThreadId, a); assert.equal(f.getPhone().phoneLocateMessage, a + '#1');
    assert.ok(walk(f.phoneBody()).some(node => String(node.props?.className || '').includes('sim-wx-locate')));
  } finally { host.cleanup(); }
});

test('消息引用从真实操作进入发送并显示引用摘要', async () => {
  const { host, current, a } = await setup();
  try {
    let f = current(); await f.phoneOpenThread('甲', 'sms'); await tick(); f = current();
    const message = f.getPhone().phoneMsgs.find(x => x.id === a + '#1'); f.phoneReplyTo(message); f = current();
    assert.equal(f.getPhone().phoneReply.text, '记住带钥匙');
    f.setPhoneIn('我拿了'); f = current(); await f.phoneSendNow(); await tick(); f = current();
    assert.equal(f.getPhone().phoneReply, null);
    assert.ok(walk(f.phoneBody()).some(node => String(node.props?.className || '').includes('sim-wx-quote')));
  } finally { host.cleanup(); }
});

test('动态收藏筛选与转发使用真实宿主并显示原帖快照', async () => {
  const { host, current } = await setup();
  try {
    let f = current(); f.setPhoneView('feed'); await f.phoneLoadFeed('朋友圈', ''); f = current();
    await f.phoneDoFavorite('old'); f = current();
    assert.ok(words(f.phoneBody()).includes('已收藏'));
    f.setPhoneFeedFavoritesFilter(true); f = current(); await f.phoneLoadFeed('朋友圈', '', true); f = current();
    assert.ok(words(f.phoneBody()).includes('原帖'));
    const repost = walk(f.phoneBody()).find(node => words(node) === '转发' && node.props?.onClick); repost.props.onClick(); f = current();
    assert.equal(f.getPhone().phoneRepostFor, 'old');
    f.setPhoneRepostText('转发时的话'); f = current(); await f.phoneDoRepost('old');
    f = current(); f.setPhoneFeedFavoritesFilter(false); f = current(); await f.phoneLoadFeed('朋友圈', '', false); f = current();
    const text = words(f.phoneBody()); assert.ok(text.includes('转发时的话')); assert.ok(text.includes('原动态 · 玩家'));
  } finally { host.cleanup(); }
});
