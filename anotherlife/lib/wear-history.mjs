const whObject = value => value != null && typeof value === 'object' && !Array.isArray(value);
const whCopy = value => value === undefined ? undefined : JSON.parse(JSON.stringify(value));
const whText = value => String(value == null ? '' : value).trim();
const whSame = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const whNorm = value => whText(value).normalize('NFKC').replace(/\s+/g, '');
const WH_FIELDS = ['物品', '状态', '气味', '穿着时长', '沾染'];

function whSet(target, path, value) {
  if (!path.length) return value;
  let at = target;
  for (let i = 0; i < path.length - 1; i++) {
    const key = path[i];
    if (at[key] == null || typeof at[key] !== 'object') at[key] = typeof path[i + 1] === 'number' ? [] : {};
    at = at[key];
  }
  at[path.at(-1)] = whCopy(value);
  return target;
}

function whDelete(target, path) {
  if (!path.length) return;
  let at = target;
  for (let i = 0; i < path.length - 1; i++) {
    at = at?.[path[i]];
    if (at == null || typeof at !== 'object') return;
  }
  const key = path.at(-1);
  if (Array.isArray(at) && typeof key === 'number') at.splice(key, 1);
  else delete at[key];
}

function whRollback(snapshot, diffs) {
  for (let i = diffs.length - 1; i >= 0; i--) {
    const diff = diffs[i], path = diff?.path;
    if (!Array.isArray(path) || !['npcs', 'world'].includes(path[0])) continue;
    const had = diff._had !== undefined ? diff._had : diff.from !== undefined || diff._prev !== undefined;
    if (had) whSet(snapshot, path, diff._prev !== undefined ? diff._prev : diff.from);
    else whDelete(snapshot, path);
  }
}

function whKey(actor) {
  return whText(actor?.actorId) || 'name:' + whNorm(actor?.姓名 || actor?.名字);
}

function whFind(list, target) {
  const id = whText(target?.actorId), name = whNorm(target?.姓名 || target?.名字);
  return (list || []).find(actor => id && whText(actor?.actorId) === id) || (list || []).find(actor => name && whNorm(actor?.姓名 || actor?.名字) === name);
}

function whSlot(value) {
  const source = whObject(value) ? value : {};
  const out = {};
  for (const key of ['物品', '稀有度', '状态', '气味', '气味强度', '穿着时长', '简介', '沾染']) if (source[key] !== undefined) out[key] = whCopy(source[key]);
  return out;
}

export function buildWearHistory(state, target, { limit = 60 } = {}) {
  const started = Date.now();
  const turns = (state?.transcript || []).filter(turn => turn?.role === 'assistant');
  const snapshot = { npcs: whCopy(state?.npcs || []), world: whCopy(state?.world || {}) };
  const events = [];
  let truncated = false;
  for (let index = turns.length - 1; index >= 0; index--) {
    const turn = turns[index], after = snapshot.npcs;
    const beforeSnapshot = whCopy(snapshot);
    whRollback(beforeSnapshot, Array.isArray(turn.diffs) ? turn.diffs : []);
    const afterActor = whFind(after, target), beforeActor = whFind(beforeSnapshot.npcs, afterActor || target);
    if (afterActor || beforeActor) {
      const afterWear = whObject(afterActor?.穿着) ? afterActor.穿着 : {};
      const beforeWear = whObject(beforeActor?.穿着) ? beforeActor.穿着 : {};
      for (const slot of new Set([...Object.keys(beforeWear), ...Object.keys(afterWear)])) {
        const before = whSlot(beforeWear[slot]), after = whSlot(afterWear[slot]);
        const changes = WH_FIELDS.filter(field => !whSame(before[field], after[field]));
        if (!changes.length) continue;
        const oldItem = whText(before.物品), newItem = whText(after.物品);
        const kind = oldItem !== newItem ? oldItem && newItem ? '换衣' : newItem ? '穿上' : '脱下' : '变化';
        events.push({ seq: turn.seq, time: whText(snapshot.world?.当前日期时间), location: whText(snapshot.world?.当前地点), slot, kind, changes, before, after });
        if (events.length >= limit) { truncated = true; break; }
      }
    }
    snapshot.npcs = beforeSnapshot.npcs;
    snapshot.world = beforeSnapshot.world;
    if (truncated) break;
  }
  return { events, truncated, durationMs: Math.max(0, Date.now() - started) };
}

function whRarity(value) {
  const text = whText(value).toUpperCase();
  return ['UR', 'SSR', 'SR', 'R', 'N'].find(key => text.split(/\s+/).includes(key)) || 'N';
}

export function createWearHistoryStore({ buildHistory = buildWearHistory } = {}) {
  const cache = new Map();
  return {
    get(state, actor) {
      const key = JSON.stringify([String(state?.gameId || ''), String(actor?.actorId || actor?.姓名 || ''), Number(state?._revision) || 0]);
      if (cache.has(key)) return cache.get(key);
      const result = buildHistory(state, actor);
      cache.set(key, result);
      if (cache.size > 100) cache.delete(cache.keys().next().value);
      return result;
    },
    clear() { cache.clear(); }
  };
}

export function createWearHistoryPanel(React, { foldProps, historyStore = createWearHistoryStore() }) {
  const h = React.createElement;
  const css = '.sim-wear-history{margin-top:12px;border:1px solid rgba(102,137,165,.22);border-radius:13px;overflow:hidden;background:linear-gradient(145deg,rgba(102,137,165,.07),rgba(255,255,255,.025))}.sim-wear-history>summary{display:flex;align-items:center;gap:8px;padding:11px 13px;cursor:pointer;list-style:none;font-weight:750;color:#587a96}.sim-wear-history>summary::-webkit-details-marker,.sim-wear-event>summary::-webkit-details-marker,.sim-wear-older>summary::-webkit-details-marker{display:none}.sim-wear-history>summary::before{content:"▸";opacity:.6}.sim-wear-history[open]>summary::before{transform:rotate(90deg)}.sim-wear-history-count{margin-left:auto;font-size:12px;font-weight:500;opacity:.65}.sim-wear-timeline{padding:2px 12px 12px}.sim-wear-event{position:relative;margin:7px 0;border-radius:10px;background:rgba(255,255,255,.34);border:1px solid rgba(102,137,165,.12)}.sim-wear-event>summary{display:grid;grid-template-columns:minmax(110px,.7fr) minmax(180px,2fr);gap:9px;padding:9px 10px;cursor:pointer;list-style:none;align-items:center}.sim-wear-event-meta{display:flex;flex-direction:column;gap:3px;font-size:11px;color:var(--sim-t2)}.sim-wear-event-slot{display:flex;align-items:center;gap:5px;font-size:12px;font-weight:750;color:#587a96}.sim-wear-kind{padding:1px 6px;border-radius:99px;background:rgba(102,137,165,.12);font-size:10px;font-weight:600}.sim-wear-change{display:flex;align-items:center;gap:7px;min-width:0;font-size:13px}.sim-wear-old,.sim-wear-new{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.sim-wear-old{opacity:.58}.sim-wear-new{font-weight:650}.sim-wear-arrow{color:#7d9bb4;flex:0 0 auto}.sim-wear-fields{grid-column:1/-1;display:flex;flex-wrap:wrap;gap:4px}.sim-wear-field{padding:1px 6px;border-radius:5px;background:rgba(102,137,165,.07);font-size:10px;color:var(--sim-t2)}.sim-wear-compare{display:grid;grid-template-columns:1fr 1fr;gap:8px;padding:0 10px 10px}.sim-wear-snapshot{padding:9px 10px;border-radius:8px;background:rgba(102,137,165,.055);min-width:0}.sim-wear-snapshot-title{display:flex;align-items:center;gap:6px;font-weight:700;margin-bottom:5px}.sim-wear-row{display:grid;grid-template-columns:44px 1fr;gap:6px;margin:4px 0;font-size:12px;line-height:1.65}.sim-wear-row b{color:#607e98}.sim-wear-rarity{font-size:10px;padding:1px 5px;border-radius:5px}.sim-wear-older{margin:8px 0 0;padding:7px 9px;border-top:1px dashed rgba(102,137,165,.2)}.sim-wear-older>summary{cursor:pointer;list-style:none;color:var(--sim-t2);font-size:12px}.sim-wear-note{padding:8px 10px;font-size:11px;color:var(--sim-t2)}@media(max-width:620px){.sim-wear-event>summary{grid-template-columns:1fr}.sim-wear-compare{grid-template-columns:1fr}}';
  const text = (label, value) => whText(value) ? h('div', { className: 'sim-wear-row' }, h('b', null, label), h('span', null, whText(value))) : null;
  const stains = value => {
    if (!whObject(value)) return null;
    const rows = Object.entries(value).flatMap(([kind, item]) => {
      const description = whText(item?.描述), strength = Number(item?.强度);
      if (!description && !(strength > 0)) return [];
      return [h('div', { className: 'sim-wear-row', key: kind }, h('b', null, kind), h('span', null, [description, strength > 0 ? Math.round(strength) + '/100' : ''].filter(Boolean).join(' · ')))] ;
    });
    return rows.length ? rows : null;
  };
  const snapshot = (title, value, key) => h('div', { className: 'sim-wear-snapshot', key },
    h('div', { className: 'sim-wear-snapshot-title' }, title + ' · ' + (whText(value?.物品) || '未穿'), h('span', { className: 'sim-wear-rarity r-' + whRarity(value?.稀有度) }, whRarity(value?.稀有度))),
    text('状态', value?.状态), text('气味', value?.气味), text('穿着', value?.穿着时长), text('简介', value?.简介), stains(value?.沾染));
  const eventNode = (event, key) => h('details', { className: 'sim-wear-event', key: key + ':' + event.seq + ':' + event.slot },
    h('summary', null,
      h('div', { className: 'sim-wear-event-meta' }, h('div', { className: 'sim-wear-event-slot' }, event.slot, h('span', { className: 'sim-wear-kind' }, event.kind)), h('span', null, event.time || '时间未记录')),
      h('div', { className: 'sim-wear-change' }, h('span', { className: 'sim-wear-old' }, whText(event.before.物品) || '未穿'), h('span', { className: 'sim-wear-arrow' }, '→'), h('span', { className: 'sim-wear-new' }, whText(event.after.物品) || '未穿')),
      h('div', { className: 'sim-wear-fields' }, event.changes.map(field => h('span', { className: 'sim-wear-field', key: field }, field)))),
    h('div', { className: 'sim-wear-compare' }, snapshot('之前', event.before, 'before'), snapshot('之后', event.after, 'after')));
  const timings = new Map();
  function WearHistoryPanel({ state, actor, gameId, readHistory }) {
    const id = whText(actor?.actorId || actor?.姓名), revision = Number(state?._revision) || 0;
    const folds = foldProps(gameId, 'actor:' + id + ':wear-history', false);
    const [saved, setCache] = React.useState(null);
    const cache=saved?.id===id && saved.revision===revision ? saved : null;
    const load = () => {
      if (cache && !cache.error) return;
      if (readHistory) {
        const ticket={id,revision,pending:true};setCache(ticket);
        readHistory().then(result=>setCache(old=>old===ticket?{id,revision,...result}:old))
          .catch(e=>setCache(old=>old===ticket?{id,revision,error:e.message||String(e)}:old));
        return;
      }
      const result = historyStore.get(state, actor);
      timings.set(String(gameId || ''), { stage: '穿着历史', ms: result.durationMs, outcome: 'ok', at: Date.now(), count: result.events.length });
      setCache({ id, revision, events: result.events, truncated: result.truncated });
    };
    React.useEffect(() => { if (folds.open) load(); }, [folds.open, revision, id]);
    const events = cache?.events || [];
    return h('details', { className: 'sim-wear-history', 'data-actor-section': 'wear-history', ...folds, onToggle: event => { folds.onToggle(event); if (event.currentTarget.open) load(); } },
      h('summary', null, '穿着变化', h('span', { className: 'sim-wear-history-count' }, cache ? events.length + '条' : '展开查看')),
      h('style', null, css),
      cache?.pending ? '正在读取…' : cache?.error ? cache.error : cache ? h('div', { className: 'sim-wear-timeline' },
        events.length ? events.slice(0, 5).map((event, index) => eventNode(event, 'recent:' + index)) : h('div', { className: 'sim-wear-note' }, '还没有可对比的穿着变化。'),
        events.length > 5 ? h('details', { className: 'sim-wear-older' }, h('summary', null, '更早 ' + (events.length - 5) + ' 条'), events.slice(5).map((event, index) => eventNode(event, 'older:' + index))) : null,
        cache.truncated ? h('div', { className: 'sim-wear-note' }, '仅显示最近60条变化。') : null) : null);
  }
  WearHistoryPanel.stats = gameId => timings.get(String(gameId || '')) || null;
  return WearHistoryPanel;
}
