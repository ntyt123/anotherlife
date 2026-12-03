const ppText = value => typeof value === 'string' ? value.trim() : value == null ? '' : String(value).trim();
const ppObject = value => value && typeof value === 'object' && !Array.isArray(value);
const ppList = value => Array.isArray(value) ? value : ppText(value) ? ppText(value).split(/[、,，;；/|]+/).map(x => x.trim()).filter(Boolean) : [];
const ppClip = (value, length = 90) => { const text = ppText(value); return text.length > length ? text.slice(0, length) + '…' : text; };
const ppNumber = value => { if (value == null || ppText(value) === '') return null; const n = Number(value); return Number.isFinite(n) ? Math.max(0, Math.min(100, Math.round(n))) : null; };
const ppLevel = value => {
  const direct = ppNumber(value);
  if (direct != null) return direct;
  const text = ppText(value);
  if (/^(无|没有|没有过|none|-|—)$/i.test(text)) return 0;
  if (/弱|很轻|轻微|一点点|低/.test(text)) return 33;
  if (/强|很|高|厉害|浓/.test(text)) return 100;
  if (/中|一般|平常/.test(text)) return 66;
  return null;
};
const ppDate = value => {
  const m = ppText(value).match(/(\d{4})\s*[年\-/]\s*(\d{1,2})\s*[月\-/]\s*(\d{1,2})/);
  if (!m) return null;
  const y = +m[1], month = +m[2], day = +m[3], date = new Date(Date.UTC(y, month - 1, day));
  return date.getUTCFullYear() === y && date.getUTCMonth() === month - 1 && date.getUTCDate() === day ? [y, month, day] : null;
};
export function privateAdult(actor, date) {
  const rawAge = ppText(actor?.年龄), match = rawAge.match(/^(\d+(?:\.\d+)?)\s*(?:周?岁)?$/u);
  if (rawAge && !match) return false;
  const birth = ppDate(actor?.生日), now = ppDate(date);
  if (birth && now) return now[0] - birth[0] - (now[1] < birth[1] || (now[1] === birth[1] && now[2] < birth[2]) ? 1 : 0) >= 18;
  return !!(match && Number(match[1]) >= 18);
}
function ppTrace(value) {
  if (typeof value === 'string') return { text: ppText(value), strength: null };
  if (!ppObject(value)) return { text: ppText(value), strength: null };
  return { text: ppText(value.描述 || value.状态 || value.痕迹), strength: ppNumber(value.强度) };
}
function ppDesire(actor, rel) {
  for (const owner of [actor, rel]) for (const key of ['欲望', '欲望度', '情欲']) {
    if (owner?.[key] != null && ppText(owner[key])) return ppLevel(owner[key]);
  }
  return null;
}
function ppKinks(actor) {
  return ppList(actor?.性癖).flatMap(item => {
    if (ppObject(item)) return [ppText(item.名称 || item.名字 || item.性癖 || item.标签)].filter(Boolean);
    return [ppText(item)].filter(Boolean);
  }).filter((x, i, a) => a.indexOf(x) === i).slice(0, 8);
}
function ppSensitive(actor) {
  const levels = ppObject(actor?.敏感度) ? actor.敏感度 : {};
  const named = ppList(actor?.敏感点).map(item => ppObject(item) ? ppText(item.部位 || item.名称 || item.名字) : ppText(item)).filter(Boolean);
  const parts = [...new Set([...named, ...Object.keys(levels).filter(k => ppNumber(levels[k]) != null)])];
  return parts.slice(0, 12).map(part => {
    const raw = ppList(actor?.敏感点).find(item => ppObject(item) && ppText(item.部位 || item.名称 || item.名字) === part);
    const level = ppNumber(levels[part]);
    const reaction = ppObject(raw) ? ppText(raw.反应 || raw.描述 || raw.感觉) : '';
    return { part, level, reaction, known: level == null ? '未量化' : level >= 81 ? '敏感开关' : level >= 61 ? '一碰就软' : level >= 41 ? '会出声、会主动凑' : level >= 21 ? '有反应但能忍住' : '轻微或尚未探索' };
  });
}
function ppGarments(actor) {
  const wear = ppObject(actor?.穿着) ? actor.穿着 : {};
  return ['内衣', '内裤', '袜子'].flatMap(slot => {
    const item = wear[slot];
    if (!ppObject(item) || !ppText(item.物品)) return [];
    const stains = ppObject(item.沾染) ? Object.entries(item.沾染).flatMap(([kind, value]) => {
      const strength = ppNumber(value?.强度), text = ppText(value?.描述);
      return strength > 0 || text ? [{ kind, strength, text }] : [];
    }) : [];
    return [{ slot, item: ppText(item.物品), wearTime: ppText(item.穿着时长), condition: ppText(item.状态), scent: ppText(item.气味), strength: ppNumber(item.气味强度), stains }];
  });
}
function ppTraces(actor) {
  const body = ppObject(actor?.身体) ? actor.身体 : {};
  const traces = Object.entries(body).flatMap(([part, value]) => {
    const trace = ppTrace(value);
    return trace.text ? [{ part, ...trace }] : [];
  });
  const fluid = ppTrace(actor?.体内);
  if (fluid.text) traces.push({ part: '体内', ...fluid });
  return traces;
}
function buildPrivateProfileUncached(actor, rel = {}, date = '') {
  const empty = { adult: privateAdult(actor, date), desire: null, current: '', kinks: [], sensitive: [], garments: [], traces: [], publicSide: '', privateSide: '', cardLines: [] };
  if (!privateAdult(actor, date)) return empty;
  const profile = {
    ...empty,
    desire: ppDesire(actor, rel), current: ppText(actor?.身体状态), kinks: ppKinks(actor), sensitive: ppSensitive(actor),
    garments: ppGarments(actor), traces: ppTraces(actor), publicSide: ppText(actor?.表性格), privateSide: ppText(actor?.里性格)
  };
  const lines = [];
  const preference = [...profile.kinks.slice(0, 2), ...profile.sensitive.slice(0, 1).map(x => x.part + (x.level == null ? '' : ' ' + x.level))];
  if (preference.length) lines.push({ label: '私密', text: ppClip(preference.join(' · '), 80) });
  if (profile.garments.length) {
    const item = [...profile.garments].sort((a, b) => Math.max(0, ...b.stains.map(x => x.strength || 0)) - Math.max(0, ...a.stains.map(x => x.strength || 0)) || (b.strength || 0) - (a.strength || 0))[0];
    lines.push({ label: item.slot, text: ppClip([item.item, item.condition, item.scent].filter(Boolean).join(' · '), 100) });
  }
  if (profile.traces.length) lines.push({ label: '余韵', text: ppClip(profile.traces[0].part + ' · ' + profile.traces[0].text, 90) });
  profile.cardLines = lines.slice(0, 3);
  return profile;
}

const ppCache = new WeakMap(), ppMetrics = new Map(), ppEmptyRelation = {};
export function buildPrivateProfile(actor, rel = ppEmptyRelation, date = '', gameId = '', revision = 0) {
  if (!ppObject(actor)) return buildPrivateProfileUncached(actor, rel, date);
  const relation = ppObject(rel) ? rel : ppEmptyRelation, key = ppText(date) + '|' + (Number(revision) || 0), metricKey = String(gameId || '');
  let byRelation = ppCache.get(actor); if (!byRelation) { byRelation = new WeakMap(); ppCache.set(actor, byRelation); }
  let bucket = byRelation.get(relation); if (!bucket) { bucket = new Map(); byRelation.set(relation, bucket); }
  const metric = ppMetrics.get(metricKey) || { calls: 0, hits: 0, lastMs: 0, at: 0 }; metric.calls++;
  if (bucket.has(key)) {
    metric.hits++; metric.at = Date.now(); ppMetrics.set(metricKey, metric); return bucket.get(key);
  }
  const started = globalThis.performance?.now?.() ?? Date.now(), profile = buildPrivateProfileUncached(actor, relation, date);
  metric.lastMs = (globalThis.performance?.now?.() ?? Date.now()) - started; metric.at = Date.now(); ppMetrics.set(metricKey, metric); bucket.set(key, profile);
  return profile;
}
export function privateProfileStats(gameId) {
  const metric = ppMetrics.get(String(gameId || ''));
  return metric ? { stage: '私密档案', ms: metric.lastMs, outcome: 'ok', at: metric.at, count: metric.calls, hits: metric.hits } : null;
}

export const PRIVATE_PROFILE_CSS_PREFIX = `.sim-private-panel .sim-private-subhead{display:flex;align-items:center;gap:7px;margin:12px 0 7px;padding-bottom:5px;border-bottom:1px solid rgba(151,71,92,.13);font-size:12px;font-weight:750;color:#874154}.sim-private-panel .sim-private-subhead::before{content:'◆';font-size:8px;opacity:.65}.sim-private-panel .sim-private-desire-wrap{padding:10px 11px;border-radius:10px;background:rgba(151,71,92,.055)}.sim-private-panel .sim-private-current-label{font-size:11px;color:#874154;font-weight:700;margin-bottom:3px}.sim-private-panel .sim-private-contrast>div{min-width:0}.sim-private-panel .sim-private-extra{padding:9px 10px;border-radius:9px;background:rgba(151,71,92,.045)}.sim-private-panel .sim-private-trace-link{width:100%;border:0;text-align:left;font:inherit;cursor:pointer}.sim-private-panel .sim-private-trace-link:hover{background:rgba(151,71,92,.11)}@media(max-width:640px){.sim-private-panel .sim-private-desire{grid-template-columns:58px 1fr 34px}}`;

export const PRIVATE_PROFILE_CSS_LEGACY = `.sim-private-panel{border:1px solid rgba(151,71,92,.24);border-radius:14px;background:linear-gradient(145deg,rgba(151,71,92,.075),rgba(255,255,255,.04));padding:14px;margin-top:12px}.sim-private-heading{display:flex;align-items:center;gap:8px;font-weight:800;color:#874154;margin-bottom:11px}.sim-private-heading .sim-ibtn{margin-left:auto}.sim-private-desire{display:grid;grid-template-columns:72px 1fr 38px;align-items:center;gap:8px;font-size:13px}.sim-private-track{height:8px;border-radius:99px;background:rgba(151,71,92,.12);overflow:hidden}.sim-private-fill{height:100%;border-radius:99px;background:linear-gradient(90deg,#db8a9e,#a63f67)}.sim-private-current{margin:9px 0 0;padding:8px 10px;border-left:3px solid #b76b80;background:rgba(151,71,92,.07);line-height:1.7}.sim-private-section{margin-top:13px}.sim-private-section-title{font-size:12px;font-weight:700;color:#874154;margin-bottom:7px}.sim-private-tags{display:flex;flex-wrap:wrap;gap:6px}.sim-private-tag{padding:3px 9px;border:1px solid rgba(151,71,92,.25);border-radius:999px;background:rgba(255,255,255,.34);font-size:12px}.sim-private-sensitive{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:7px}.sim-private-sensitive-item{padding:8px 10px;border-radius:9px;background:rgba(151,71,92,.06)}.sim-private-sensitive-head{display:flex;justify-content:space-between;gap:8px;font-size:13px;font-weight:700}.sim-private-sensitive-note{font-size:12px;opacity:.7;margin-top:4px;line-height:1.55}.sim-private-garments{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}.sim-private-garment{padding:10px 11px;border:1px solid rgba(151,71,92,.15);border-radius:10px;background:rgba(255,255,255,.32);line-height:1.7}.sim-private-garment-title{font-weight:700;color:#713e50;margin-bottom:4px}.sim-private-row{display:flex;gap:7px;font-size:12px;margin:3px 0}.sim-private-row b{min-width:44px;color:#874154;font-weight:600}.sim-private-traces{display:flex;flex-direction:column;gap:5px}.sim-private-trace{display:flex;gap:8px;padding:7px 9px;border-radius:8px;background:rgba(151,71,92,.055);line-height:1.65}.sim-private-trace b{min-width:52px;color:#874154}.sim-private-contrast{display:grid;grid-template-columns:1fr 1fr;gap:8px}.sim-private-contrast>div{padding:9px 11px;border-radius:9px;background:rgba(151,71,92,.055);line-height:1.7}.sim-private-contrast b{display:block;color:#874154;margin-bottom:3px}@media(max-width:640px){.sim-private-sensitive,.sim-private-garments,.sim-private-contrast{grid-template-columns:1fr}}`;

export const PRIVATE_PROFILE_CSS = PRIVATE_PROFILE_CSS_PREFIX + PRIVATE_PROFILE_CSS_LEGACY;

export function createPrivateProfilePanel(React) {
  const h = React.createElement;
  const section = (title, children, key) => children == null || (Array.isArray(children) && !children.length) ? null : h('section', { className: 'sim-private-section', key }, h('div', { className: 'sim-private-section-title' }, title), children);
  return function PrivateProfilePanel({ actor, rel, date, action, extra, hasExtra = true, hideHeading = false, gameId = '', revision = 0, traceTarget, onTrace }) {
    const profile = buildPrivateProfile(actor, rel, date, gameId, revision);
    if (!profile.adult) return null;
    const hasContent = profile.desire != null || profile.current || profile.kinks.length || profile.sensitive.length || profile.traces.length || profile.publicSide || profile.privateSide || (extra && hasExtra) || action;
    if (!hasContent) return null;
    const sensitive = [...profile.sensitive].sort((a, b) => (b.level == null ? -1 : b.level) - (a.level == null ? -1 : a.level));
    return h('div', { className: 'sim-private-panel' }, h('style', null, PRIVATE_PROFILE_CSS),
      hideHeading ? null : h('div', { className: 'sim-private-heading' }, '🔥 私密档案', action || null),
      profile.desire != null ? h('div', { className: 'sim-private-desire-wrap' }, h('div', { className: 'sim-private-current-label' }, '当前欲望'), h('div', { className: 'sim-private-desire' }, h('span', null, profile.current ? '状态' : '强度'), h('div', { className: 'sim-private-track' }, h('div', { className: 'sim-private-fill', style: { width: profile.desire + '%' } })), h('b', null, profile.desire))) : null,
      profile.current ? h('div', { className: 'sim-private-current' }, h('div', { className: 'sim-private-current-label' }, '当前状态'), profile.current) : null,
      section('性癖与兴奋点', profile.kinks.length ? h('div', { className: 'sim-private-tags' }, profile.kinks.map(x => h('span', { className: 'sim-private-tag', key: x }, x))) : null, 'kinks'),
      section('敏感部位', sensitive.length ? h('div', { className: 'sim-private-sensitive' }, sensitive.map(item => h('div', { className: 'sim-private-sensitive-item', key: item.part },
        h('div', { className: 'sim-private-sensitive-head' }, h('span', null, item.part), item.level == null ? null : h('b', null, item.level)),
        item.level == null ? null : h('div', { className: 'sim-private-track', style: { marginTop: 6 } }, h('div', { className: 'sim-private-fill', style: { width: item.level + '%' } })),
        h('div', { className: 'sim-private-sensitive-note' }, item.reaction || item.known)))) : null, 'sensitive'),
      section('身体痕迹与余韵', profile.traces.length ? h('div', { className: 'sim-private-traces' }, profile.traces.map(item => {
        const target = traceTarget?.(item.part), content = [h('b', null, item.part), h('span', null, item.text + (item.strength == null ? '' : ' · ' + item.strength + '/100'))];
        return target ? h('button', { type: 'button', className: 'sim-private-trace sim-private-trace-link', key: item.part, title: '查看' + target, onClick: () => onTrace?.(target) }, content) : h('div', { className: 'sim-private-trace', key: item.part }, content);
      })) : null, 'traces'),
      section('私密反差', profile.publicSide || profile.privateSide ? h('div', { className: 'sim-private-contrast' },
        profile.publicSide ? h('div', null, h('b', null, '外在'), profile.publicSide) : null,
        profile.privateSide ? h('div', null, h('b', null, '私下'), profile.privateSide) : null) : null, 'contrast'),
      hasExtra && extra ? h('div', { className: 'sim-private-extra' }, h('div', { className: 'sim-private-subhead' }, '私密资料'), extra) : null);
  };
}
