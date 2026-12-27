// 传输只省略未改变的历史，客户端依然持有完整历史，回退和导出不丢资料。
export function stateBasis(state) {
  const list = state?.transcript || [];
  return {revision: Number(state?._revision) || 0, count: list.length, lastVersion: String(list.at(-1)?.textVersion || '')};
}
export function sameStateBasis(a, b) {
  return !!a && !!b && a.revision === b.revision && a.count === b.count && a.lastVersion === b.lastVersion;
}
export function captureTurnBase(state, expected) {
  const basis = stateBasis(state);
  if (!sameStateBasis(basis, expected)) return null;
  return {basis, entries: (state.transcript || []).map(t => JSON.stringify(t))};
}
export function turnReply(state, base) {
  if (!base) return state;
  const {transcript = [], ...current} = state;
  const changes = [];
  for (let index = 0; index < transcript.length; index++) {
    if (index >= base.entries.length || JSON.stringify(transcript[index]) !== base.entries[index]) changes.push({index, entry: transcript[index]});
  }
  return {__simulatorDelta: 1, gameId: state.gameId, base: base.basis, current, transcript: {length: transcript.length, changes}};
}
export function mergeTurnReply(previous, value) {
  if (!value || value.__simulatorDelta !== 1) return value;
  if (!previous || String(previous.gameId) !== String(value.gameId) || !sameStateBasis(stateBasis(previous), value.base)) throw new Error('存档同步基线已变化，请重新读取');
  const patch = value.transcript;
  if (!patch || !Number.isSafeInteger(patch.length) || patch.length < 0 || !Array.isArray(patch.changes)) throw new Error('存档增量格式错误');
  const list = previous.transcript.slice(0, patch.length), seen = new Set();
  for (const item of patch.changes) {
    if (!Number.isSafeInteger(item.index) || item.index < 0 || item.index >= patch.length || seen.has(item.index) || !item.entry || typeof item.entry !== 'object') throw new Error('存档增量条目无效');
    seen.add(item.index); list[item.index] = item.entry;
  }
  for (let i = 0; i < patch.length; i++) if (!list[i]) throw new Error('存档增量不完整');
  if (!value.current || String(value.current.gameId) !== String(value.gameId) || Number(value.current._revision) <= value.base.revision) throw new Error('存档增量版本无效');
  return {...value.current, transcript: list};
}
export function cloneEditableState(state) {
  const {transcript, ...editable} = state;
  return {...JSON.parse(JSON.stringify(editable)), ...(transcript ? {transcript} : {})};
}
export async function withTransferDeadline(promise, timeoutMs, message) {
  let timer;
  try {
    return await Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(message instanceof Error ? message : new Error(message)), timeoutMs); })]);
  } finally { clearTimeout(timer); }
}
export async function decodeStateReplyText(text) {
  if (typeof DecompressionStream !== 'function') throw new Error('当前浏览器不支持压缩存档，请更新浏览器后刷新');
  const binary = atob(text), bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).text();
}
export async function receiveStateReply(response, {read, release, loading = false, onProgress, timeoutMs = loading ? 120000 : 20000, saved = false}) {
  const receipt = response && response.__simulatorReply;
  if (!receipt) return response;
  const message = saved ? '本轮已保存，界面同步超时；请刷新读取存档，不要重复生成。' : '存档读取超时，请重新读取。';
  if (!receipt.id || !Number.isSafeInteger(receipt.parts) || receipt.parts < 1 || !Number.isSafeInteger(receipt.length) || receipt.length < 0) throw new Error('存档传输格式错误');
  if (receipt.encoding && receipt.encoding !== 'gzip-base64') throw new Error('存档压缩格式不受支持');
  const pieces = new Array(receipt.parts);
  let cursor = 0, completed = 0, stopped = false;
  // 首屏整档共用远端带宽，降低并发；只补读同一回执的只读分片，绝不重新调用业务接口。
  async function readPart(index) {
    const fetchPart = () => Promise.resolve().then(() => read(receipt.id, index));
    const first = fetchPart();
    const deadline = new Error(message);
    try {
      return await withTransferDeadline(first, timeoutMs, deadline);
    } catch (error) {
      if (!loading || saved || stopped || error !== deadline) throw error;
      onProgress?.(completed, receipt.parts, index);
      // callHost 没有取消句柄，原请求迟到仍可用，两个结果只接收一次。
      return withTransferDeadline(Promise.race([first, fetchPart()]), timeoutMs, message);
    }
  }
  try {
    onProgress?.(0, receipt.parts);
    await Promise.all(Array.from({length: Math.min(loading ? 2 : 4, receipt.parts)}, async () => {
      while (!stopped) {
        const index = cursor++;
        if (index >= receipt.parts) return;
        const part = await readPart(index);
        if (stopped) return;
        if (!part || part.index !== index || part.parts !== receipt.parts || typeof part.data !== 'string') throw new Error(saved ? '本轮已保存，但存档分片不完整；请刷新读取，不要重复生成。' : '存档分片不完整，请重试。');
        pieces[index] = part.data;
        completed++;
        onProgress?.(completed, receipt.parts);
      }
    }));
    const encoded = pieces.join('');
    if (encoded.length !== receipt.length) throw new Error('存档传输不完整，请重新读取。');
    const json = receipt.encoding === 'gzip-base64' ? await decodeStateReplyText(encoded) : encoded;
    return JSON.parse(json);
  } finally {
    stopped = true;
    // 缓存释放不影响业务完成；即使清理请求永不返回，界面也不再等待。
    withTransferDeadline(Promise.resolve().then(() => release(receipt.id)), Math.min(timeoutMs, 2000), '释放缓存超时').catch(() => {});
  }
}
