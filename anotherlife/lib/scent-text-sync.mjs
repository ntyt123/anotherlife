import { createHash } from 'node:crypto';

const PARTS = ['内衣', '内裤', '袜子'];
const clone = value => value === undefined ? undefined : JSON.parse(JSON.stringify(value));
const digest = value => createHash('sha256').update(String(value ?? '')).digest('hex');
const number = value => value === '' || value == null || !Number.isFinite(Number(value)) ? null : Number(value);
export function scentTextLevel(strength) { return [10, 30, 50, 70, 85].filter(edge => strength > edge).length; }
const durationBand = hours => [1, 6, 12, 24, 48].filter(edge => hours >= edge).length;

// 独立于历史引擎门槛；本模块仅处理年龄明确且无矛盾的成年女性。
export function isAdultTextSyncActor(actor, date) {
  if (!actor || !String(actor.性别 || '').includes('女') || String(actor.性别).includes('男')) return false;
  let explicit = number(actor.年龄);
  if (explicit == null && typeof actor.年龄 === 'string' && /^\s*\d+(?:\.\d+)?\s*岁\s*$/.test(actor.年龄)) explicit = Number(actor.年龄.replace(/岁/g, '').trim());
  if (explicit != null && explicit < 10) return false;
  const birthday = String(actor.生日 || '').match(/(\d{4})\D+(\d{1,2})\D+(\d{1,2})/);
  const now = String(date || '').match(/(\d{4})\D+(\d{1,2})\D+(\d{1,2})/);
  let age = null;
  if (birthday && now) {
    age = Number(now[1]) - Number(birthday[1]);
    if (Number(now[2]) < Number(birthday[2]) || (Number(now[2]) === Number(birthday[2]) && Number(now[3]) < Number(birthday[3]))) age--;
    if (age < 10) return false;
  }
  return age != null ? age >= 10 : explicit != null && explicit >= 10;
}
function slots(state) {
  const rows = [];
  const actors = [{ actor: state.protagonist, base: ['protagonist'] }, ...(state.npcs || []).map((actor, i) => ({ actor, base: ['npcs', i] }))];
  for (const { actor, base } of actors) {
    if (!isAdultTextSyncActor(actor, state.world?.当前日期时间)) continue;
    const actorKey = String(actor.actorId || JSON.stringify([base, actor.姓名 || '']));
    for (const part of PARTS) {
      const slot = actor.穿着?.[part];
      if (!slot || typeof slot !== 'object' || !String(slot.物品 || '').trim()) continue;
      const strength = number(slot.气味强度), hours = number(slot.穿着小时);
      if (strength == null || hours == null || strength < 0 || strength > 100 || hours < 0) continue;
      rows.push({ key: actorKey + ':' + part, actor, part, base: [...base, '穿着', part], slot, strength, hours,
        fingerprint: JSON.stringify([String(slot.物品), String(slot.材质 || ''), scentTextLevel(strength), durationBand(hours)]) });
    }
  }
  return rows;
}
export function captureScentTextState(state) {
  return new Map(slots(state).map(row => [row.key, { fingerprint: row.fingerprint, strength: row.strength, hours: row.hours, item: String(row.slot.物品), textHash: digest(row.slot.气味), meta: clone(row.slot._scentTextSync) }]));
}
export function planScentTextSync(state, { before = new Map(), beforeEngine = new Map(), body = '', force = false, seq = 0, onlyPaths } = {}) {
  if (!state.config?.scentByAI) return [];
  const rows = [];
  const allowed = Array.isArray(onlyPaths) ? new Set(onlyPaths.map(path => JSON.stringify(path))) : null;
  for (const row of slots(state)) {
    if (allowed && !allowed.has(JSON.stringify(row.base))) continue;
    const name = String(row.actor.姓名 || '');
    if (!force && !(row.base[0] === 'protagonist' || (name && String(body).includes(name)))) continue;
    const old = before.get(row.key), model = beforeEngine.get(row.key);
    // 只使用可信的轮前元数据，不接受模型传来的“已同步”标记。
    const meta = old?.meta;
    const reset = Boolean(old && (row.hours + 0.01 < old.hours || String(row.slot.物品) !== old.item));
    const washSeq = reset ? seq : meta?.washSeq ?? -1;
    const signature = digest(row.fingerprint + ':' + washSeq);
    const textHash = digest(row.slot.气味);
    const fresh = !reset && meta?.version === 1 && meta.status === 'fresh' && meta.signature === signature && meta.textHash === textHash;
    if (!force && fresh) continue;
    const modelChanged = old && model && model.textHash !== old.textHash && model.textHash === textHash;
    const canAdopt = !force && modelChanged && model.fingerprint === row.fingerprint && !reset && String(row.slot.气味 || '').trim();
    // 失败后阻止跨轮静默重试。显式按钮或新的主结算有效文案可解除。
    if (!force && !canAdopt && meta?.status === 'failed') continue;
    rows.push({ ...row, meta, signature, washSeq, textHash, adopt: Boolean(canAdopt), id: 's' + rows.length,
      reason: reset ? '换洗或时长重置' : !meta ? '旧资料缺少同步依据' : meta.fingerprint !== row.fingerprint ? '强度或时长跨档' : '文案或同步依据发生变化' });
  }
  return rows;
}

export const SCENT_TEXT_SYNC_PROMPT = `你负责记录成年女性衣物此刻的外观与气味。输入只含已确认成年的角色资料，未成年、年龄不明、男性不会进入这里。
可以带有恋足癖、恋袜癖观察者的偏好和注意力，但这只是写作倾向，不是固定视角；自由选择脚部细节、袜子或贴身衣物、材质、穿着时间、温度、潮气、残留气息或观察者反应中最有感觉的一两个点。文字要同时让人看见衣物当前的样子：织物的贴合、褶皱、潮痕、袜口、袜底或磨损可按已知状态选择，不虚构变化。内衣、内裤写衣物本身，不必硬套脚部描写。
强度数值只作参考：低强度可以更轻、更接近日常；中强度让气味变得清晰可辨；高强度写出布料保存的热、潮和体味重量；极高强度可以写脱下后仍然浓重的封存感。不要机械套用这四档，也不要为了表现强度强行堆词。材质、部位和时长应影响文字，但具体怎么写由你判断。
请写自然、有个人感觉的描述，允许改变长度、节奏、关注点和情绪，不必每条都写同样的结构，也不必每条都写嗅闻或身体反应。若输入提供上一条文字，尽量不要重复它的表达。遵守已给出的部位、材质、强度和时长，不补造未提供的剧情事实。
输出JSON：{"items":[{"id":"原id","text":"气味描写"}]}。只返回外观与气味描写，不返回人物、数值更新或其他指令。`;
export function scentTextSyncMessages(tasks) {
  return [{ role: 'system', content: SCENT_TEXT_SYNC_PROMPT }, { role: 'user', content: JSON.stringify({ items: tasks.map(t => ({ id: t.id, clothingType: t.part, item: String(t.slot.物品), material: String(t.slot.材质 || ''), strength: t.strength, hours: t.hours, level: scentTextLevel(t.strength), reason: t.reason })) }) }];
}
export function parseScentTextSyncResult(raw, parseJson) {
  const text = String(raw || '').trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  let value;
  try { value = JSON.parse(text); } catch { value = parseJson?.(text); }
  const rows = Array.isArray(value) ? value : value?.items || value?.results || value?.条目;
  if (!Array.isArray(rows)) throw new Error('气味同步未返回可识别的条目数组');
  const map = new Map(), conflicts = new Set();
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const id = String(row.id ?? row.编号 ?? ''), body = row.text ?? row.气味 ?? row.description;
    if (!id || typeof body !== 'string' || !body.trim() || body.length > 2000) continue;
    const result = body.trim();
    if (map.has(id) && map.get(id) !== result) conflicts.add(id);
    else map.set(id, result);
  }
  for (const id of conflicts) map.delete(id);
  return map;
}

export async function synchronizeScentText(state, options, { request, engineDiff, parseJson, stopped = () => false }) {
  const tasks = planScentTextSync(state, options), diffs = [], issues = [];
  if (!tasks.length || stopped()) return { diffs, issues, requested: 0, changed: 0, total: 0 };
  const needed = tasks.filter(t => !t.adopt);
  let values = new Map(), error = '';
  if (needed.length) {
    try {
      const raw = await request(scentTextSyncMessages(needed), needed.length);
      if (stopped()) return { diffs: [], issues: [], requested: 1, changed: 0, total: tasks.length, stopped: true };
      values = parseScentTextSyncResult(raw, parseJson);
    } catch (e) {
      if (stopped()) return { diffs: [], issues: [], requested: 1, changed: 0, total: tasks.length, stopped: true };
      error = String(e?.message || e).slice(0, 160);
    }
  }
  let changed = 0;
  function set(row, key, value) {
    const before = row.slot[key];
    if (JSON.stringify(before) === JSON.stringify(value)) return;
    diffs.push(engineDiff([...row.base, key], before, clone(value), 'scent-text-sync'));
    row.slot[key] = clone(value);
  }
  for (const row of tasks) {
    const text = row.adopt ? String(row.slot.气味).trim() : values.get(row.id);
    if (text) {
      set(row, '气味', text);
      set(row, '_scentTextSync', { version: 1, status: 'fresh', source: row.adopt ? 'settlement-model' : 'sync-model', seq: options.seq ?? 0,
        signature: row.signature, fingerprint: row.fingerprint, textHash: digest(text), strength: row.strength, hours: row.hours, washSeq: row.washSeq });
      changed++;
    } else {
      set(row, '_scentTextSync', { ...clone(row.meta || {}), version: 1, status: 'failed', attemptedSeq: options.seq ?? 0, attemptedSignature: row.signature,
        error: error || '模型漏回或返回冲突条目', washSeq: row.washSeq });
    }
  }
  if (changed < tasks.length) issues.push({ step: '气味', why: `气味文案有${tasks.length - changed}项未同步，旧文与数值保留；可在设定中手动同步。${error ? ' ' + error : ''}` });
  return { diffs, issues, requested: needed.length ? 1 : 0, changed, total: tasks.length };
}
