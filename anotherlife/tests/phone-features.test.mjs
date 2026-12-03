import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness } from './harness.mjs';
import { searchPhoneMessages, phoneReplyTarget } from '../lib/phone-features.mjs';
import { smsThreadId } from '../lib/phone-identity.mjs';

const plain = value => JSON.parse(JSON.stringify(value));
async function setup() {
  const e = await createHarness(), s = e.api.defaultState(); s.gameId = 'test'; s.phase = 'play'; s.protagonist.姓名 = '玩家'; s.world.当前日期时间 = '2026年8月26日 09:30';
  s.npcs = [{ actorId: 'a', 姓名: '甲', 年龄: 30, 联系方式: { 电话: '1001', 微信: 'wx-a' } }, { actorId: 'b', 姓名: '乙', 年龄: 31, 联系方式: { 电话: '1002', 微信: 'wx-b' } }];
  const a = smsThreadId(s, '甲'), b = smsThreadId(s, '乙');
  s.手机.线程[a] = [{ id: a + '#1', 方向: 'in', 类型: 'text', 内容: '记住带钥匙', 时间: '2026年8月26日 09:20' }];
  s.手机.线程[b] = [{ id: b + '#1', 方向: 'out', 类型: 'image', 内容: '', 描述: '记住这张照片', 时间: '2026年8月26日 09:25' }];
  e.seed('test', s); return { e, s, a, b };
}

test('会话置顶优先，搜索支持平台方向与图片类型', async () => {
  const { e, a, b } = await setup();
  try {
    await e.call('phonePin', { gameId: 'test', threadId: a, pinned: true });
    const list = await e.call('phoneThreads', { gameId: 'test', 平台: 'sms' });
    assert.equal(list.threads[0].threadId, a); assert.equal(list.threads[0].置顶, true);
    const current = await e.api.loadState('test'); current.手机.群 = { 'wechat:临时群': { 群名: '临时群', 平台: 'wechat', 成员: ['甲', '乙'], 建群时间: '2026年8月26日 09:00' } }; e.seed('test', current);
    await e.call('phonePin', { gameId: 'test', threadId: 'wechat:群:临时群', pinned: true });
    assert.equal((await e.call('phoneThreads', { gameId: 'test', 平台: 'wechat' })).threads[0].置顶, true);
    assert.equal((await e.call('phoneSearch', { gameId: 'test', query: '记住' })).items.length, 2);
    assert.equal((await e.call('phoneSearch', { gameId: 'test', query: '记住', direction: 'out' })).items[0].threadId, b);
    assert.equal((await e.call('phoneSearch', { gameId: 'test', query: '记住', type: 'image' })).items[0].类型, 'image');
    assert.deepEqual(plain(searchPhoneMessages(await e.api.loadState('test'), { query: '不存在' })), []);
  } finally { e.cleanup(); }
});

test('引用回复保存原消息摘要并进入回复模型上下文', async () => {
  const { e, s, a, b } = await setup();
  try {
    assert.equal(phoneReplyTarget(s, a, a + '#1').text, '记住带钥匙');
    assert.throws(() => phoneReplyTarget(s, b, a + '#1'), /已经不在/);
    await e.call('phoneSend', { gameId: 'test', threadId: a, text: '我拿了', replyTo: a + '#1' });
    const thread = await e.call('phoneThread', { gameId: 'test', threadId: a });
    const out = thread.messages.find(x => x.方向 === 'out');
    assert.equal(out.replyTo, a + '#1'); assert.equal(out.replyPreview, '记住带钥匙'); assert.equal(out.replyAuthor, '甲');
    assert.ok(JSON.stringify(e.requests.at(-1)).includes('回复甲的「记住带钥匙」'));
  } finally { e.cleanup(); }
});

test('动态收藏筛选与转发快照，原帖删除后转发仍可读', async () => {
  const { e, s } = await setup();
  try {
    s.手机.动态.朋友圈 = [{ id: 'old', 作者: '玩家', 时间: '2026年8月26日 09:20', 正文: '原帖', 图片: [], 赞: [], 评论: [], 自己发的: true }]; e.seed('test', s);
    let result = await e.call('feedFavorite', { gameId: 'test', 平台: '朋友圈', id: 'old' });
    assert.equal(result.favorite, true); assert.equal(result.item.已收藏, true);
    assert.equal((await e.call('feedList', { gameId: 'test', 平台: '朋友圈', 收藏: true })).items.length, 1);
    result = await e.call('feedRepost', { gameId: 'test', 平台: '朋友圈', id: 'old', 正文: '转发时的话', actionId: 'rp1' });
    assert.equal(result.item.转发.正文, '原帖'); assert.equal(result.item.转发.作者, '玩家');
    await assert.rejects(e.call('feedRepost', { gameId: 'test', 平台: '朋友圈', id: 'old', 正文: '改动内容', actionId: 'rp1' }), /不一致/);
    await e.call('feedRemove', { gameId: 'test', 平台: '朋友圈', id: 'old' });
    const list = await e.call('feedList', { gameId: 'test', 平台: '朋友圈' });
    assert.equal(list.items.length, 1); assert.equal(list.items[0].转发.正文, '原帖');
    assert.equal((await e.call('feedList', { gameId: 'test', 平台: '朋友圈', 收藏: true })).items.length, 0);
  } finally { e.cleanup(); }
});
