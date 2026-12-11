// 仅控制剧情是否进入后续模型上下文；不删除正文，也不改变该轮差分与状态。
export function isExcludedFromContext(entry) {
  return entry?.role === 'assistant' && entry?.excludeFromContext === true;
}

export function contextTranscript(state) {
  const list = Array.isArray(state?.transcript) ? state.transcript : [];
  return list.filter(entry => !isExcludedFromContext(entry));
}
