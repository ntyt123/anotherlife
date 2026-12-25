// GG 兼容性实验：不注册适配器，不接入正式正文或自定义 URL、消息、密钥。
import { probeBodySearch } from './body-search-probe.mjs';

const origin = 'https://gcli.ggchan.dev';
const base = origin + '/v1';
const model = 'pg-gemini-4-neon';
const stop = why => ({ok:false, log:'【GG 直连调试】未发送请求：' + why});

export async function probeGgSearch({ctx, selection, variant, confirmed, temperature, rev}) {
  if (confirmed !== true || !['options','control','gemini','gemini-control'].includes(variant)) return stop('请确认本次直连方式。');
  if (selection.provider !== 'gg' || selection.model !== model) return stop('当前主模型不是 gg/' + model + '。');
  if (typeof fetch !== 'function') return stop('宿主没有 fetch。');
  let key;
  try {
    // 仅取公开脱敏配置中的凭据引用。未能确认归属则停止，不猜环境变量名。
    const rows = ctx.get('settings')?.describe({redactSecrets:true});
    const matches = rows?.filter(r => ['include:llm-pi-ai','llm-pi-ai'].includes(r.ns) && r.value?.providers?.gg);
    if (matches?.length !== 1) return stop('无法从 DSH 公开配置唯一定位 gg 渠道。');
    const route = matches[0].value.providers.gg;
    if (route.api !== 'openai-completions' || ![base,base+'/'].includes(route.baseURL)) return stop('gg 的协议或地址与本次实验不符。');
    if (Object.keys(route.headers || {}).length) return stop('gg 有自定义请求头，不能安全复现。');
    if (typeof route.apiKeyEnv !== 'string' || !/^[A-Za-z_][A-Za-z0-9_]{0,255}$/.test(route.apiKeyEnv)) return stop('未取得 gg 的标准凭据引用。');
    key = (await ctx.get('credentials')?.resolve(route.apiKeyEnv))?.value;
    if (typeof key !== 'string' || !/^[!-~]+$/.test(key)) return stop('gg 凭据不可用。');
    const current = ctx.get('agentDefaultModel')?.currentSelection();
    if (current?.provider !== 'gg' || current?.model !== model) return stop('主模型已切换。');
  } catch { return stop('读取 DSH 渠道配置或凭据失败。'); }

  // 与 SillyTavern 的 AI Studio 来源一样，版本路径相对于站点根地址；不拼接 OpenAI 的 /v1。
  const native = variant === 'gemini' || variant === 'gemini-control';
  const path = native ? '/v1beta/models/' + model + ':streamGenerateContent?alt=sse' : '/v1/chat/completions';
  const extra = variant === 'gemini' ? {tools:[{google_search:{}}]} : variant === 'options' ? {web_search_options:{}} : {};
  const declaration = native ? 'GG 直连 Gemini 原生 · ' + path + ' · 凭据仅用请求头 · ' : 'GG 直连 Chat Completions（非 DSH 适配器）· stream=true · ';
  const info = {status:0, format:'无', annotations:new Set(), done:false, reason:'', frames:0};
  const report = await probeBodySearch({selection, temperature, rev,
    declaration:declaration + (variant === 'gemini' ? '请求体含 tools:[{"google_search":{}}]' :
      variant === 'options' ? '请求体含 "web_search_options":{}' : '对照：请求体无搜索声明') + '。不调用插件搜索。',
    callMainModel: (messages, opts) => {
      const body = native ? {
        systemInstruction:{parts:[{text:messages[0].content}]},
        contents:[{role:'user',parts:[{text:messages[1].content}]}],
        generationConfig:{temperature,maxOutputTokens:opts.maxTokens}, ...extra
      } : {model, messages, temperature, max_tokens:opts.maxTokens, stream:true, ...extra};
      return send({native, path, body}, key, opts.onChunk, info);
    }
  });
  const summary = [
    `HTTP ${info.status || '未取得响应'} · ${info.format} · 数据帧 ${info.frames}` + (native ? ' · 原生结束标记 ' + (info.finishReason || '无') : ' · [DONE] ' + (info.done?'有':'无')),
    native ? '原生流按 finishReason 判断结束，搜索证据看 groundingMetadata；HTTP 成功不代表搜索已执行。' :
      `结构化 URL 引用 ${info.annotations.size}（不单独证明 Google 搜索）；HTTP 成功不代表参数已生效。`,
    info.reason
  ].filter(Boolean).join('\n');
  return {ok:report.ok, log:(report.log + '\n' + summary).replaceAll(key,'[已隐藏]')};
}

// 只提取协议层标签；错误原文、思考、工具参数和完整来源 URL 不进入回执。
function errorHint(err) {
  const text = [err?.param, err?.code, err?.status, err?.message, typeof err === 'string' ? err : ''].join(' ').slice(0,4096);
  if (/google_?search/i.test(text)) return '错误涉及 Google Search 声明。';
  if (/api[_ -]?key|unauthenticated|permission_denied/i.test(text)) return '错误涉及凭据或权限，请核对渠道支持的鉴权方式。';
  if (/model.*(?:not found|not supported|unknown|不存在)|unknown model/i.test(text)) return '错误涉及模型名称或接口支持。';
  if (!/web_search_options/i.test(text)) return '响应含错误，原文已省略。';
  return /not support|unsupported|unknown|unrecognized|not allowed|unexpected|extra inputs|不支持|未知/i.test(text)
    ? '错误明确提及不支持或不识别 web_search_options。' : '错误涉及 web_search_options。';
}

async function send({native, path, body}, key, onChunk, info) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 240000);
  let reader, text = '', finish;
  const tools = new Set();
  const failure = () => ({finish:{kind:'error', failure:{status:info.status >= 400 ? info.status : undefined}}});
  function geminiFrame(packet) {
    const candidate = packet.candidates?.[0];
    if (packet.promptFeedback?.blockReason || packet.prompt_feedback?.block_reason) {
      info.reason = '请求被上游拦截。'; return;
    }
    if (packet.choices) { info.reason = '收到 OpenAI 格式，非 Gemini 原生回复。'; return; }
    const usage = packet.usageMetadata ?? packet.usage_metadata;
    if (usage) onChunk({type:'usage',usage:{
      inputTokens:usage.promptTokenCount ?? usage.prompt_token_count,
      outputTokens:usage.candidatesTokenCount ?? usage.candidates_token_count,
      reasoningTokens:usage.thoughtsTokenCount ?? usage.thoughts_token_count,
      totalTokens:usage.totalTokenCount ?? usage.total_token_count
    }});
    const parts = candidate?.content?.parts;
    if (Array.isArray(parts)) for (const part of parts) {
      if (part?.thought) { onChunk({type:'reasoning-delta'}); continue; }
      if (part?.functionCall || part?.function_call) {
        tools.add('自定义函数'); onChunk({type:'tool-call-delta'}); continue;
      }
      if (typeof part?.text === 'string') { text += part.text; onChunk({type:'text-delta'}); }
    }
    const reason = candidate?.finishReason ?? candidate?.finish_reason;
    if (reason) {
      if (!['STOP','MAX_TOKENS'].includes(reason)) { info.reason = 'Gemini 异常结束，未判定为正常回复。'; return; }
      info.finishReason = reason;
      finish = {kind:reason === 'STOP' ? 'stop' : 'max-tokens'};
    }
  }
  function frame(data) {
    if (data === '[DONE]') { info.done = true; return; }
    const parsed = JSON.parse(data);
    if (native && Array.isArray(parsed)) {
      for (const p of parsed) { consume(p); if (info.reason) break; }
    } else consume(parsed);
  }
  function consume(packet) {
    if (packet?.error) { info.reason = errorHint(packet.error); return; }
    info.frames++;
    const choice = packet.choices?.[0], delta = choice?.delta ?? choice?.message;
    const u = packet.usage;
    if (u) onChunk({type:'usage',usage:{inputTokens:u.prompt_tokens,outputTokens:u.completion_tokens,totalTokens:u.total_tokens}});
    for (const part of [packet, choice, delta, packet.candidates?.[0]]) {
      if (!part) continue;
      const g = part.groundingMetadata ?? part.grounding_metadata;
      if (g) onChunk({type:'grounding',groundingMetadata:g});
      if (Array.isArray(part.annotations)) for (const a of part.annotations) {
        const url = a?.url_citation?.url ?? a?.url;
        if (a?.type==='url_citation' && typeof url==='string' && /^https?:\/\//i.test(url)) info.annotations.add(url);
      }
    }
    if (native) return geminiFrame(packet);
    if (Array.isArray(delta?.tool_calls)) for (const call of delta.tool_calls) {
      const name = call?.function?.name;
      if (name) tools.add(['web_search','google_search','googleSearch','game'].includes(name) ? name : '其他工具');
    }
    if (typeof delta?.content === 'string') text += delta.content;
    onChunk({type:delta?.content ? 'text-delta' : delta?.reasoning_content ? 'reasoning-delta' : delta?.tool_calls ? 'tool-call-delta' : 'data'});
    if (choice?.finish_reason) {
      const reason = choice.finish_reason;
      finish = {kind:reason === 'length' ? 'max-tokens' : reason === 'tool_calls' ? 'tool-calls' : reason === 'stop' ? 'stop' : 'error'};
      if (finish.kind === 'error') info.reason = '异常结束原因，未判定为正常回复。';
    }
  }
  try {
    const auth = native ? {'x-goog-api-key':key} : {Authorization:'Bearer '+key};
    const res = await fetch(origin + path, {method:'POST', redirect:'error', signal:ctrl.signal,
      headers:{'Content-Type':'application/json', Accept:'text/event-stream', ...auth}, body:JSON.stringify(body)});
    info.status = res.status;
    const json = !res.ok || /application\/json/i.test(res.headers.get('content-type') || '');
    info.format = !res.ok ? '错误响应' : json ? 'JSON（非流式）' : 'SSE';
    reader = res.body?.getReader();
    if (!reader) return failure();
    const decoder = new TextDecoder();
    let bytes = 0, pending = '', lines = [];
    function line(s) {
      if (s.startsWith('data:')) lines.push(s.slice(5).trimStart());
      if (!s && lines.length) { const data = lines.join('\n').trim(); lines = []; if (data) frame(data); }
    }
    while (!info.done && !info.reason) {
      const {done, value} = await reader.read();
      bytes += value?.length || 0;
      if (bytes > 1024*1024) { info.reason = '响应超出调试上限，已中止。'; return failure(); }
      pending += decoder.decode(value, {stream:!done});
      if (!json) {
        const rows = pending.split(/\r?\n/);
        pending = rows.pop();
        for (const row of rows) { line(row); if (info.done || info.reason) break; }
      }
      if (done) {
        if (!res.ok) {
          try { info.reason = errorHint(JSON.parse(pending)?.error ?? pending); } catch { info.reason = errorHint(pending); }
          return failure();
        }
        if (json) frame(pending);
        else if (!info.done && !info.reason) { line(pending); line(''); }
        break;
      }
    }
    if (info.reason || !finish) {
      info.reason ||= native ? '缺少 finishReason，无法确认原生回复完整。' : '缺少 finish_reason，无法确认完整回复。';
      return failure();
    }
    return {text:text.replaceAll(key,'[已隐藏]'), finish, toolCalls:[...tools].map(name=>({name}))};
  } catch {
    info.reason = ctrl.signal.aborted ? '请求超时，已中止。' : '连接中断或响应格式不符。';
    return failure();
  } finally {
    clearTimeout(timer);
    ctrl.abort();
    try { await reader?.cancel(); } catch { /* 已中止 */ }
    reader?.releaseLock?.();
  }
}
