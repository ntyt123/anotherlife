// 只观察当前正文渠道。不得补调外部搜索、执行模型要求的工具，或把模型自述当成联网回执。
function clean(value, max = 160) {
  const s = String(value ?? '').slice(0, 16000)
    .replace(/<(think|reasoning|thought|分析|思考)\b[^>]*>[\s\S]*?(?:<\/\1>|$)/gi, '')
    .replace(/(?:authorization|bearer|api[ _-]?key|x-goog-api-key|cookie|password|access_token|密钥)["'\s:=]+[^\r\n]*/gi, '[已隐藏]')
    .replace(/(?:sk-|AIza|eyJ)[\w.-]{8,}/g, '[已隐藏]')
    .replace(/https?:\/\/[^\s<>"'）】]+/gi, raw => {
      try { const u = new URL(raw); return u.origin + u.pathname; } catch { return '[链接已省略]'; }
    }).replace(/[\x00-\x09\x0b-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g, ' ');
  return s.length > max ? s.slice(0, max) + '…' : s;
}

// 不复制服务端错误原文：部分中转会回显请求头、账号和凭据。
function failureLabel(failure, error) {
  const message = String(failure?.message || error?.message || error || '');
  const status = String(failure?.status || error?.status || message.match(/\b[45]\d\d\b/)?.[0] || '');
  const label = /^([45]\d\d)$/.test(status) ? 'HTTP ' + status + ' ' : '';
  if (/timeout|timed out|超时|没有新内容|秒没有返回/i.test(message)) return label + '等待模型超时';
  if (status === '503' || /high demand|overloaded/i.test(message)) return label + '上游暂不可用或负载过高';
  if (status === '429') return label + '限流或额度不足';
  if (['401','403'].includes(status)) return label + '认证或权限错误';
  if (/function.?call|tool[s]? (?:not|is not)|unsupported.*tool|不支持工具/i.test(message)) return label + '工具参数或兼容性错误';
  if (/ECONNRESET|\bSSE\b|socket|stream ended|fetch failed/i.test(message)) return label + '连接异常或断流';
  return label + '请求异常或无有效输出';
}

export async function probeBodySearch({ callMainModel, selection, gameTool, reasoningEffort, temperature, rev, declaration }) {
  const start = Date.now();
  const date = new Date(start - 3 * 86400000).toISOString().slice(0, 10);
  const query = `请现在使用渠道内置的联网搜索，分别核对：① NASA Astronomy Picture of the Day 在 ${date} 发布的英文标题；② 芒果TV《忙忙碌碌寻宝藏》第4期（下）的官方标题。每条给出原始标题、官方详情页链接和简短证据。找不到就标明未核实。若无法实际联网，只回答“未联网”及简短原因，不凭记忆猜测或编造链接。`;
  const system = '这是联网能力诊断，不进行角色扮演。只回答公开资料核查结果，300字以内，不输出思考过程。' +
    (gameTool ? '请用 game 的 game_content 提交答案，其他字段留空。' : '直接以纯文本回答。');
  const types = new Set(), urls = new Set();
  let finish, response, error, firstMs, queryCount = 0, sourceCount = 0, usage = '';
  function onChunk(chunk) {
    firstMs ??= Date.now() - start;
    if (types.size < 20) types.add(clean(chunk.type, 42));
    if (chunk.type === 'finish') finish = chunk.reason;
    if (chunk.type === 'usage' && chunk.usage) {
      usage = Object.entries(chunk.usage).filter(([key, value]) => /^(input|output|total|reasoning|prompt|completion|cacheRead|cacheWrite)(Tokens)?$/i.test(key) && Number.isFinite(value)).map(([k,v]) => k + '=' + v).join(' ');
    }
    // DSH 可能只给标准流块。仅看可见结构化字段，不解析回答里的伪元数据，也不导出 replayState。
    for (const meta of [chunk, chunk.block, chunk.metadata, chunk.providerMetadata, chunk.providerMetadata?.google, chunk.reason]) {
      const g = meta?.groundingMetadata ?? meta?.grounding_metadata;
      if (!g) continue;
      const queries = g.webSearchQueries ?? g.web_search_queries;
      const sources = g.groundingChunks ?? g.grounding_chunks;
      if (Array.isArray(queries)) queryCount = Math.max(queryCount, queries.filter(x => typeof x === 'string' && x.trim()).length);
      if (Array.isArray(sources)) {
        const web = sources.filter(x => /^https?:\/\//i.test(x?.web?.uri));
        sourceCount = Math.max(sourceCount, web.length);
        for (const source of web.slice(0, 4)) {
          try { if (urls.size < 4) urls.add(new URL(source.web.uri).hostname); } catch { /* 忽略无效来源 */ }
        }
      }
    }
  }
  const { provider, model } = selection;
  try {
    response = await callMainModel([{role:'system',content:system},{role:'user',content:query}], {
      provider, model, reasoningEffort, temperature, purpose:'正文联网调试', maxTokens:4096,
      firstChunkMs:180000, idleMs:120000, onChunk, ...(gameTool ? {tools:[gameTool],wantTools:true} : {})
    });
  } catch (e) { error = e; }
  finish ??= response?.finish;
  const calls = response?.toolCalls || [];
  const game = calls.find(c => c.name === 'game');
  let answer = '';
  if (game) {
    try { const value = JSON.parse(game.args)?.game_content; if (typeof value === 'string') answer = value; } catch { /* 不回显损坏的参数 */ }
  }
  const kind = finish?.kind;
  const failed = !!error || ['error','aborted','stopped'].includes(kind);
  const output = answer || response?.text || '';
  const outcome = failed ? '请求失败：' + failureLabel(finish?.failure, error) :
    !kind ? '缺少结束标记' : kind === 'max-tokens' ? '输出达到上限' : !output.trim() ? '未取得可读答案' : '已收到回答';
  const evidence = queryCount || sourceCount ? `可见 groundingMetadata：查询 ${queryCount}，网页来源 ${sourceCount} ${[...urls].join(' ')}` :
    '未见结构化搜索证据（可能未搜索，或渠道未透传；回答与链接不算证明）';
  const log = [
    '【正文联网调试】' + rev, '开始：' + new Date(start).toISOString() + ' · ' + clean(provider) + '/' + clean(model),
    `提交：${gameTool ? 'game' : '纯文本'} · 思考档 ${clean(reasoningEffort || '默认')} · 温度 ${temperature} · 上限 4096`,
    declaration || '仅提示模型使用渠道原生搜索，未显式声明 Google Search，未调用插件搜索。',
    '问题：' + query, '结果：' + outcome + ' · finish=' + clean(kind || '未收到', 32),
    `首包 ${firstMs ?? '—'} ms · 总耗时 ${Date.now()-start} ms · 流块 ${[...types].join(',') || '无'}`,
    '模型返回的工具（不执行）：' + (calls.slice(0, 8).map(c => clean(c.name, 48)).join(', ') || '无'),
    ...(usage ? ['用量：' + usage] : []), '搜索证据：' + evidence,
    (failed ? '失败前的输出' : '模型回答') + (answer ? '（game_content）' : '（文本）') + '：', clean(output, 3500).trim() || '（空）'
  ].join('\n');
  return { ok: !failed && !!output.trim(), log };
}
