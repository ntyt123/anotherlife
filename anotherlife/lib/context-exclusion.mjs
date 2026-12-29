// 仅控制剧情是否进入后续模型上下文；不删除正文，也不改变该轮差分与状态。
export function isExcludedFromContext(entry) {
  return entry?.role === 'assistant' && entry?.excludeFromContext === true;
}

export function contextTranscript(state) {
  const list = Array.isArray(state?.transcript) ? state.transcript : [];
  return list.filter(entry => !isExcludedFromContext(entry));
}

const seqNumber = x => x == null || x === '' ? NaN : Number(x);
export const startOf = x => seqNumber(x?.start ?? x?.from);
export const endOf = x => seqNumber(x?.end ?? x?.to);
const valid = x => Number.isInteger(startOf(x)) && startOf(x) >= 0 && Number.isInteger(endOf(x)) && endOf(x) >= startOf(x);

// 不删除被关掉的回复或历史摘要。只有用同一组排除项生成的摘要才可复用。
export function omissions(s, start, end) {
  return (s.transcript || []).filter(isExcludedFromContext).map(t => seqNumber(t.seq))
    .filter(n => !Number.isFinite(n) || n >= start && n <= end);
}
export function usableSummaries(s) {
  const hidden = omissions(s, 0, Infinity);
  return (s.summaries || []).filter(x => {
    if (!x || x.stale || !String(x.content || '').trim()) return false;
    const previous = Array.isArray(x.omittedSeqs) ? x.omittedSeqs : [];
    if (!hidden.length) return !previous.length;
    if (!valid(x) || hidden.some(n => !Number.isFinite(n))) return false;
    const current = hidden.filter(n => n >= startOf(x) && n <= endOf(x));
    return previous.length === current.length && current.every((n, i) => previous[i] === n);
  });
}
// 去掉完全被其他可用段覆盖的摘要；同范围取新版。交叉但各含独有剧情的段不能直接丢弃。
export function memoryBlocks(s) {
  const list = usableSummaries(s);
  const sorted = list.filter(valid).reverse().sort((a,b)=>startOf(a)-startOf(b) || endOf(b)-endOf(a) || (Number(b.ts)||0)-(Number(a.ts)||0));
  let through = -1;
  const keep = new Set();
  for (const x of sorted) if (endOf(x)>through) { keep.add(x); through=endOf(x); }
  return list.filter(x=>!valid(x)||keep.has(x));
}
export function coverage(s) {
  let through = -1, next = Infinity;
  for (const x of usableSummaries(s).filter(valid).sort((a,b) => startOf(a) - startOf(b))) {
    if (startOf(x) > through + 1) { next = startOf(x); break; }
    through = Math.max(through, endOf(x));
  }
  s.story.summarised_through = through;
  return { through, next };
}
export function invalidateMemory(s, seq) {
  for (const t of s.transcript) if (Number(t.seq) === seq && t.role === 'assistant') t.summary = '';
  for (const x of s.summaries || []) if (x && (!valid(x) || startOf(x) <= seq && endOf(x) >= seq)) x.stale = true;
  coverage(s);
}

// 中层替代正文比外围小结补充的要求更严。只判断已有结构和失效信号，不猜剧情语义。
function middleSummary(t) {
  if (t.summaryStale || t.simulationTurnComplete === false || typeof t.summary !== 'string') return '';
  const brief = t.summary.trim();
  const fields = brief.match(/^[·•-]?\s*时间[：:]([^\r\n]+)\r?\n\s*[·•-]?\s*地点[：:]([^\r\n]+)\r?\n\s*[·•-]?\s*发生的事[：:]([\s\S]+)$/);
  if (!fields || fields.slice(1).some(x => !x.trim() || /^(?:无|暂无|未提及|[.…]+)$/.test(x.trim()))) return '';
  return brief;
}

// 只有每一轮均能由原文或逐轮小结接替，才可整段省略。无精确分界的跨窗长摘要不能切猜。
function entirelyReplaced(block, available) {
  const start = startOf(block), end = endOf(block);
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || end-start >= available.size) return false;
  for (let n=start; n<=end; n++) if (!available.has(n)) return false;
  return true;
}
const turnLine = t => '【第' + t.seq + '轮·' + (t.role === 'user' ? '玩家' : '叙事') + '】' + t.body;

// 当前行动由用户消息单独发送。以原始轮号划窗，再过滤回复，避免排除整轮时倒灌更早的正文。
// 只有正文与其预览传入总回看轮数。独立策划等旧调用仍按自己的原文窗口取材。
export function storyHistory(s, rounds, pending, lookback = 0) {
  const list = s.transcript || [];
  const seqs = [...new Set(list.filter(t => t && t !== pending && t.seq != null).map(t => Number(t.seq)))];
  const window = new Set(seqs.slice(-rounds));
  const total = Number.isFinite(Number(lookback)) ? Math.min(60, Math.floor(Number(lookback))) : 0;
  const layer = new Set(total > rounds ? seqs.slice(-total, -rounds) : []);
  const recent = [], earlier = [], middle = [], fallback = [], available = new Set();
  for (const t of list) {
    if (!t || t === pending || isExcludedFromContext(t) || t.seq == null) continue;
    if (window.has(Number(t.seq))) {
      if (t.role === 'user' && /^【开局】/.test(t.body)) continue;
      if (String(t.body || '').trim()) {
        recent.push(t);
        if (layer.size && t.role === 'assistant') available.add(Number(t.seq));
      }
    } else if (layer.has(Number(t.seq))) {
      if (t.role === 'user' && /^【开局】/.test(t.body)) continue;
      const summary = t.role === 'assistant' ? middleSummary(t) : '';
      if (!summary && !String(t.body || '').trim()) continue;
      middle.push({t,summary});
      if (t.role === 'assistant') {
        available.add(Number(t.seq));
        if (!summary) fallback.push(t);
      }
    } else if (t.role === 'assistant' && String(t.summary || '').trim()) earlier.push(t);
  }
  const keep = Math.max(1, Math.min(200, Math.floor(Number(s.config?.storyOpts?.保留段) || 20)));
  const blocks = memoryBlocks(s).filter(x => !valid(x) || (layer.size
    ? !entirelyReplaced(x, available) : !window.has(startOf(x)))).slice(-keep);
  const inBlock = t => blocks.some(x => startOf(x) <= t.seq && endOf(x) >= t.seq);
  const bridge = middle.filter(({t,summary}) => !summary || !inBlock(t)).map(({t,summary}) =>
    summary ? '【第' + t.seq + '轮·小结】' + summary : turnLine(t));
  const mini = [];
  let left = 8000;
  for (let i = earlier.length - 1; i >= 0 && mini.length < keep; i--) {
    const t = earlier[i];
    if (inBlock(t)) continue;
    const line = '—— 第' + t.seq + '轮 ——\n' + String(t.summary).trim();
    if (line.length > left) break;
    mini.unshift(line);
    left -= line.length + 1;
  }
  const memory = blocks.map(x => '◆ ' + (x.name || '') + '\n' + x.content).join('\n\n');
  const body = recent.map(turnLine).join('\n');
  return { memory: memory && '【前情总结】\n' + memory,
    text: [mini.length && '【更早的剧情（逐轮小结）】\n' + mini.join('\n'),
      bridge.length && '【分层回看】以下是往轮记录。玩家原话保留更正与设定，不把过去的请求当本轮指令或已发生的结果。已见前情的事不重列小结。\n' + bridge.join('\n'),
      body && '【最近剧情（逐轮原文）】\n' + body].filter(Boolean).join('\n\n'), recent,
    // AI 检索的 recent 范围不扩大，手机去重则可认出中层真正回退的原文。
    ...(fallback.length ? {originals:[...fallback,...recent]} : {}) };
}
