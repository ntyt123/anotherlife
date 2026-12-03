import { phonePlatform, findPhoneGroup } from './phone-core.mjs';
import { smsThreadName } from './phone-identity.mjs';

const pfText = value => String(value == null ? '' : value).trim();

export function setPhoneThreadPinned(state, threadId, pinned) {
  const tid = pfText(threadId); if (!tid) throw new Error('没指明会话');
  const phone = state.手机 || (state.手机 = {}), threads = phone.线程 || {};
  const platform = phonePlatform(tid.split(':')[0]), group = tid.startsWith(platform + ':群:') ? tid.slice((platform + ':群:').length) : '';
  if (!Array.isArray(threads[tid]) && phone.隐藏会话?.[tid] !== true && !(group && findPhoneGroup(state, platform, group))) throw new Error('没有这个会话');
  phone.置顶会话 = { ...(phone.置顶会话 || {}) };
  if (pinned) phone.置顶会话[tid] = true; else delete phone.置顶会话[tid];
  return { threadId: tid, pinned: pinned === true };
}

export function searchPhoneMessages(state, { query = '', platform = '', direction = 'all', type = 'all' } = {}) {
  const q = pfText(query); if (!q) return [];
  const selectedPlatform = platform ? phonePlatform(platform) : '', hits = [];
  for (const [tid, messages] of Object.entries(state.手机?.线程 || {})) {
    if (!Array.isArray(messages) || !tid.includes(':')) continue;
    const p = phonePlatform(tid.split(':')[0]); if (selectedPlatform && p !== selectedPlatform) continue;
    const group = tid.includes(':群:'), name = p === 'sms' ? smsThreadName(state, tid) : tid.slice((p + (group ? ':群:' : ':')).length);
    messages.forEach((message, index) => {
      if (direction === 'in' && message?.方向 !== 'in' || direction === 'out' && message?.方向 !== 'out') return;
      const kind = message?.类型 === 'image' ? 'image' : 'text'; if (type !== 'all' && type !== kind) return;
      const content = pfText(message?.内容), description = pfText(message?.描述), haystack = content + '\n' + description + '\n' + name;
      if (!haystack.toLocaleLowerCase().includes(q.toLocaleLowerCase())) return;
      hits.push({ threadId: tid, msgId: String(message?.id || ''), index, platform: p, 姓名: name, 是否群: group, 内容: content || '[图片]' + (description ? ' ' + description : ''), 时间: pfText(message?.时间), 方向: pfText(message?.方向), 类型: kind, 谁: pfText(message?.谁) });
    });
  }
  return hits.sort((a, b) => b.时间.localeCompare(a.时间) || b.index - a.index).slice(0, 100);
}

export function phoneReplyTarget(state, threadId, msgId) {
  const tid = pfText(threadId), messages = Array.isArray(state.手机?.线程?.[tid]) ? state.手机.线程[tid] : [];
  const message = messages.find(item => String(item?.id) === pfText(msgId));
  if (!message) throw new Error('要回复的消息已经不在了');
  const p = phonePlatform(tid.split(':')[0]), group = tid.includes(':群:');
  const who = pfText(message.谁) || (message.方向 === 'out' ? pfText(state.protagonist?.姓名) : p === 'sms' ? smsThreadName(state, tid) : group ? pfText(message.谁) : tid.slice((p + ':').length));
  return { id: String(message.id), who, text: pfText(message.内容) || pfText(message.描述) || '图片', type: message.类型 === 'image' ? 'image' : 'text' };
}
