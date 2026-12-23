import { createHash } from 'node:crypto';

// 操作绑定到看到的那份记录。旧档原本按问答相邻排列，不要求预先迁移。
export function messageVersion(scope, messages) {
  return createHash('sha256').update(JSON.stringify([scope,messages])).digest('hex');
}
export function checkMessage(messages, index, expected, actual) {
  if (expected !== actual || !Number.isInteger(index) || !messages[index]) {
    throw Error('消息已变化，请重新打开对话后再操作');
  }
}
export function paired(messages, index) {
  const q = messages[index], a = messages[index+1];
  return q?.role === 'user' && a?.role === 'assistant' && !q.unpaired && !a.unpaired;
}
export function deleteMessages(messages, index, mode) {
  const first = messages[index].role === 'user' ? index : index-1;
  const linked = paired(messages,first);
  if (mode === 'pair') {
    if (!linked) throw Error('没有完整的本轮问答，请改用单条删除');
    messages.splice(first,2);
    return;
  }
  if (mode !== 'single' && mode !== 'tail') throw Error('无效的删除范围');
  // 只标记留下的半轮，防止连续删除后把不同轮的问、答配在一起。
  if (linked && (mode === 'single' || first < index)) messages[first === index ? index+1 : first].unpaired = true;
  messages.splice(index,mode === 'single' ? 1 : messages.length-index);
}
