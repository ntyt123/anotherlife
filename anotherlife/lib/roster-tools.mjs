import {relationDetail, retiredMetric} from './relationship-fields.mjs';
const own = (object, key) => Object.prototype.hasOwnProperty.call(object || {}, key);
const object = value => value != null && typeof value === 'object' && !Array.isArray(value);
const copy = value => value === undefined ? undefined : JSON.parse(JSON.stringify(value));
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

export const rosterText = value => String(value == null ? '' : value).trim();
export const rosterNorm = value => rosterText(value).normalize('NFKC').toLocaleLowerCase().replace(/\s+/g, '');
export const rosterName = actor => rosterText(actor?.姓名 || actor?.名字 || actor?.对象 || actor?.name);

export function rosterAliases(actor) {
  const values = [actor?.曾用名, actor?.旧名, actor?.原名, actor?.别名];
  return [...new Set(values.flatMap(value => Array.isArray(value) ? value : rosterText(value).split(/[、,，;；/]+/)).map(rosterText).filter(Boolean))];
}

export function isProtagonistEntry(actor, state) {
  const hero = state?.protagonist || {};
  const heroName = rosterNorm(hero.姓名 || hero.名字), heroId = rosterText(hero.actorId);
  const name = rosterNorm(rosterName(actor)), id = rosterText(actor?.actorId || actor?.id);
  return Boolean(id && heroId && id === heroId || name && heroName && name === heroName || actor?.isProtagonist === true || actor?.kind === 'protagonist');
}

function dateParts(value) {
  const match = rosterText(value).match(/(\d{4})\D+(\d{1,2})\D+(\d{1,2})/);
  return match ? match.slice(1).map(Number) : null;
}

export function rosterAge(actor, sceneDate = '') {
  const birth = dateParts(actor?.生日), now = dateParts(sceneDate);
  if (birth && now) {
    let age = now[0] - birth[0];
    if (now[1] < birth[1] || now[1] === birth[1] && now[2] < birth[2]) age--;
    return age >= 0 && age < 150 ? age : null;
  }
  const raw = actor?.年龄;
  if (raw == null || raw === '') return null;
  const age = Number(raw);
  return Number.isFinite(age) && age >= 0 ? age : null;
}

export function rosterMissing(actor, relation = {}) {
  const wear = object(actor?.穿着) ? Object.values(actor.穿着).some(slot => rosterText(slot?.物品)) : false;
  const relationText = rosterText(actor?.与主角关系 || relation?.关系 || relationDetail(relation?.当前状况));
  return {
    name: !rosterName(actor),
    identity: !rosterText(actor?.身份),
    wear: !wear,
    relationship: !relationText,
    profile: ['表性格', '里性格', '背景'].some(key => !rosterText(actor?.[key]))
  };
}

function missingMatches(missing, mode) {
  if (mode === 'any') return Object.values(missing).some(Boolean);
  return own(missing, mode) ? missing[mode] : true;
}

export function filterRosterEntries(items, options = {}, state = {}) {
  const query = rosterNorm(options.query), identity = rosterNorm(options.identity);
  const sceneDate = options.sceneDate || state?.world?.叙事时间 || state?.world?.当前日期时间 || '';
  const min = options.ageMin === '' || options.ageMin == null ? null : Number(options.ageMin);
  const max = options.ageMax === '' || options.ageMax == null ? null : Number(options.ageMax);
  const filtered = (Array.isArray(items) ? items : []).filter(item => {
    const actor = item.n || item.r || {};
    if (isProtagonistEntry(actor, state)) return false;
    const names = [rosterName(actor), ...rosterAliases(actor)].map(rosterNorm);
    if (query && ![...names, rosterNorm(actor?.身份)].some(value => value.includes(query))) return false;
    if (identity && !rosterNorm(actor?.身份).includes(identity)) return false;
    if (options.important === 'important' && !item.n?.重要) return false;
    if (options.important === 'normal' && item.n?.重要) return false;
    const sex = rosterText(actor?.性别);
    if (options.sex === 'male' && !sex.includes('男')) return false;
    if (options.sex === 'female' && !sex.includes('女')) return false;
    if (options.sex === 'unknown' && sex) return false;
    if (options.sex === 'other' && (!sex || sex.includes('男') || sex.includes('女'))) return false;
    if (options.archive === 'current' && item.archived || options.archive === 'archived' && !item.archived) return false;
    const age = rosterAge(actor, sceneDate);
    if ((min != null || max != null) && age == null && !options.includeUnknownAge) return false;
    if (age != null && (min != null && age < min || max != null && age > max)) return false;
    return missingMatches(rosterMissing(actor, item.r), options.missing || 'all');
  });
  const byName = (a, b) => rosterName(a.n || a.r).localeCompare(rosterName(b.n || b.r), 'zh-CN');
  const last = item => Number.isFinite(Number(item.last)) ? Number(item.last) : 0;
  const age = item => rosterAge(item.n || item.r, sceneDate);
  return filtered.sort((a, b) => {
    if (options.sort === 'important') return Number(Boolean(b.n?.重要)) - Number(Boolean(a.n?.重要)) || last(b) - last(a) || byName(a, b);
    if (options.sort === 'name') return byName(a, b);
    if (options.sort === 'ageAsc' || options.sort === 'ageDesc') {
      const aa = age(a), bb = age(b);
      if (aa == null || bb == null) return aa == null && bb == null ? byName(a, b) : aa == null ? 1 : -1;
      return (options.sort === 'ageAsc' ? aa - bb : bb - aa) || byName(a, b);
    }
    return last(b) - last(a) || byName(a, b);
  });
}

export function duplicateActorGroups(state) {
  const actors = (Array.isArray(state?.npcs) ? state.npcs : []).filter(actor => !isProtagonistEntry(actor, state));
  const parent = actors.map((_, index) => index);
  const root = index => parent[index] === index ? index : (parent[index] = root(parent[index]));
  const join = (a, b) => { const ra = root(a), rb = root(b); if (ra !== rb) parent[rb] = ra; };
  const tokens = new Map();
  actors.forEach((actor, index) => {
    const keys = [rosterText(actor?.actorId) && 'id:' + rosterText(actor.actorId), ...[rosterName(actor), ...rosterAliases(actor)].map(name => name && 'name:' + rosterNorm(name))].filter(Boolean);
    for (const key of keys) {
      if (tokens.has(key)) join(index, tokens.get(key));
      else tokens.set(key, index);
    }
  });
  const groups = new Map();
  actors.forEach((actor, index) => {
    const key = root(index);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(actor);
  });
  return [...groups.values()].filter(group => group.length > 1).map(actors => ({
    actorIds: actors.map(actor => rosterText(actor.actorId)).filter(Boolean),
    names: actors.map(rosterName),
    actors
  }));
}

function valuesAt(actor, path) {
  let value = actor;
  for (const key of path) {
    if (value == null || !own(value, key)) return undefined;
    value = value[key];
  }
  return value;
}

function setAt(actor, path, value) {
  let target = actor;
  for (let i = 0; i < path.length - 1; i++) {
    if (!object(target[path[i]])) target[path[i]] = {};
    target = target[path[i]];
  }
  target[path.at(-1)] = copy(value);
}

function collectConflicts(primary, other, primaryId, otherId, path, map) {
  for (const key of new Set([...Object.keys(primary || {}), ...Object.keys(other || {})])) {
    if (key === 'actorId' || !path.length && retiredMetric(key)) continue;
    const a = primary?.[key], b = other?.[key], next = [...path, key];
    if (object(a) && object(b)) collectConflicts(a, b, primaryId, otherId, next, map);
    else if (a !== undefined && b !== undefined && !Array.isArray(a) && !Array.isArray(b) && !same(a, b)) {
      const id = next.join('.');
      if (!map.has(id)) map.set(id, { path: next, choices: [] });
      const conflict = map.get(id);
      for (const [actorId, value] of [[primaryId, a], [otherId, b]]) {
        if (!conflict.choices.some(choice => choice.actorId === actorId)) conflict.choices.push({ actorId, value: copy(value) });
      }
    }
  }
}

export function actorMergeConflicts(actors, primaryId) {
  const primary = actors.find(actor => rosterText(actor.actorId) === primaryId);
  if (!primary) return [];
  const map = new Map();
  for (const other of actors) if (other !== primary) collectConflicts(primary, other, primaryId, rosterText(other.actorId), [], map);
  return [...map.values()];
}

function mergeValue(primary, secondary) {
  if (primary === undefined) return copy(secondary);
  if (secondary === undefined) return copy(primary);
  if (Array.isArray(primary) && Array.isArray(secondary)) {
    const out = copy(primary);
    for (const value of secondary) if (!out.some(item => same(item, value))) out.push(copy(value));
    return out;
  }
  if (object(primary) && object(secondary)) {
    const out = copy(primary);
    for (const [key, value] of Object.entries(secondary)) out[key] = mergeValue(out[key], value);
    return out;
  }
  return copy(primary);
}

function remapReferences(value, idMap) {
  if (typeof value === 'string') return idMap.get(value) || value;
  if (Array.isArray(value)) return value.map(item => remapReferences(item, idMap));
  if (!object(value)) return value;
  const out = {};
  for (const [key, item] of Object.entries(value)) {
    const nextKey = idMap.get(key) || key, nextValue = remapReferences(item, idMap);
    out[nextKey] = own(out, nextKey) ? mergeValue(out[nextKey], nextValue) : nextValue;
  }
  return out;
}

export function mergeActorGroup(state, actorIds, primaryId, resolutions = {}) {
  if (state?.phase === 'character') throw new Error('请先进入正文，再合并已保存角色');
  const ids = [...new Set((actorIds || []).map(rosterText).filter(Boolean))];
  if (ids.length < 2 || !ids.includes(primaryId)) throw new Error('合并至少需要两名角色和一张主卡');
  const actors = (state.npcs || []).filter(actor => ids.includes(rosterText(actor.actorId)));
  if (actors.length !== ids.length) throw new Error('角色列表已经变化，请重新检查重复候选');
  if (actors.some(actor => isProtagonistEntry(actor, state))) throw new Error('主角条目不能参与NPC合并');
  const primary = actors.find(actor => rosterText(actor.actorId) === primaryId);
  const others = actors.filter(actor => actor !== primary);
  const next = copy(state);
  const idMap = new Map(others.map(actor => [rosterText(actor.actorId), primaryId]));
  for (const key of Object.keys(next)) if (!['transcript', 'starting', '_historyArchive', 'npcs', 'relationships'].includes(key)) next[key] = remapReferences(next[key], idMap);
  let merged = copy(primary);
  for (const other of others) merged = mergeValue(merged, other);
  merged.actorId = primaryId;
  merged.姓名 = rosterName(primary);
  merged.曾用名 = [...new Set([...rosterAliases(primary), ...others.flatMap(actor => [rosterName(actor), ...rosterAliases(actor)])].filter(name => name && name !== rosterName(primary)))];
  merged.重要 = actors.some(actor => actor.重要);
  merged.追踪粉丝 = actors.some(actor => actor.追踪粉丝);
  merged.最近出场 = Math.max(0, ...actors.map(actor => Number(actor.最近出场) || 0));
  for (const conflict of actorMergeConflicts(actors, primaryId)) {
    const sourceId = resolutions[conflict.path.join('.')];
    if (!sourceId) continue;
    const source = actors.find(actor => rosterText(actor.actorId) === sourceId);
    if (!source) throw new Error('冲突字段选择了候选之外的角色');
    setAt(merged, conflict.path, valuesAt(source, conflict.path));
  }
  merged = mergeValue(merged, { actorId: primaryId, 姓名: rosterName(primary), 曾用名: merged.曾用名, 重要: merged.重要, 追踪粉丝: merged.追踪粉丝, 最近出场: merged.最近出场 });
  const aliases = new Map(others.flatMap(actor => [rosterName(actor), ...rosterAliases(actor)].map(name => [rosterNorm(name), rosterName(primary)])));
  const relationships = (next.relationships || []).map(rel => {
    const value = remapReferences(rel, idMap);
    for (const key of ['姓名', '对象', '名字']) if (aliases.has(rosterNorm(value[key]))) value[key] = rosterName(primary);
    return value;
  }).sort((a, b) => Number(rosterNorm(a.对象 || a.姓名) === rosterNorm(primary.姓名)) - Number(rosterNorm(b.对象 || b.姓名) === rosterNorm(primary.姓名)));
  const uniqueRelations = [];
  for (const relation of relationships) {
    const key = rosterText(relation.actorId) || rosterNorm(relation.对象 || relation.姓名 || relation.名字);
    const index = uniqueRelations.findIndex(item => (rosterText(item.actorId) || rosterNorm(item.对象 || item.姓名 || item.名字)) === key);
    if (index < 0) uniqueRelations.push(relation);
    else uniqueRelations[index] = mergeValue(uniqueRelations[index], relation);
  }
  next.npcs = (next.npcs || []).filter(actor => !ids.includes(rosterText(actor.actorId)));
  next.npcs.push(merged);
  next.relationships = uniqueRelations;
  return next;
}
