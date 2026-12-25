// GG 兼容性实验：不注册适配器，不接入正式正文或自定义 URL、消息、密钥。
import { probeBodySearch } from './body-search-probe.mjs';

import { nativePath, ggCredential, geminiBody, ggPackets, geminiFrame } from './gg-native.mjs';
const model = 'pg-gemini-4-neon';
const stop = why => ({ok:false, log:'【GG 直连调试】未发送请求：' + why});

export async function probeGgSearch({ctx, selection, variant, confirmed, temperature, rev}) {
  if (confirmed !== true || !['options','control','gemini','gemini-control'].includes(variant)) return stop('请确认本次直连方式。');
  const {key,error} = await ggCredential(ctx,selection);
  if (error) return stop(error);

  // 与 SillyTavern 的 AI Studio 来源一样，版本路径相对于站点根地址；不拼接 OpenAI 的 /v1。
  const native = variant === 'gemini' || variant === 'gemini-control';
  const extra = variant === 'options' ? {web_search_options:{}} : {};
  const declaration = native ? 'GG 直连 Gemini 原生 · ' + nativePath + ' · 凭据仅用请求头 · ' : 'GG 直连 Chat Completions（非 DSH 适配器）· stream=true · ';
  const info = {status:0, format:'无', annotations:new Set(), done:false, reason:'', frames:0};
  const report = await probeBodySearch({selection, temperature, rev,
    declaration:declaration + (variant === 'gemini' ? '请求体含 tools:[{"google_search":{}}]' :
      variant === 'options' ? '请求体含 "web_search_options":{}' : '对照：请求体无搜索声明') + '。不调用插件搜索。',
    callMainModel: (messages, opts) => {
      const body = native ? geminiBody(messages,temperature,opts.maxTokens,variant==='gemini') : {model, messages, temperature, max_tokens:opts.maxTokens, stream:true, ...extra};
      return send({native, body}, key, opts.onChunk, info);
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

async function send({native, body}, key, onChunk, info) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 240000);
  let text = '', finish;
  const tools = new Set();
  const failure = () => ({finish:{kind:'error', failure:{status:info.status >= 400 ? info.status : undefined}}});
  function consume(packet) {
    if (native) return geminiFrame(packet,info,chunk=>{
      if (chunk.type==='text-delta') text+=chunk.text;
      if (chunk.type==='tool-call-delta') tools.add('自定义函数');
      if (chunk.type==='finish') finish=chunk.reason;
      else onChunk(chunk);
    });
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
    for await (const packet of ggPackets(native,body,key,ctrl.signal,info,1024*1024)) consume(packet);
    if (ctrl.signal.aborted) info.reason='请求超时，已中止。';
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
  }
}
