import {pairs as relationshipPairs} from './save-care.mjs';

// 只为正文建副本。结算的待填槽、面板和存档均不能复用这套裁剪。
const record = value => value && typeof value === 'object' && !Array.isArray(value);
export function nonempty(value) {
  if (value == null || (typeof value === 'string' && !value.trim())) return undefined;
  if (Array.isArray(value)) {
    const items = value.map(nonempty).filter(x => x !== undefined);
    return items.length ? items : undefined;
  }
  if (!record(value)) return value; // 包括 0、false 和明确的否定文字
  const fields = Object.entries(value).map(([k,v]) => [k, nonempty(v)]).filter(([,v]) => v !== undefined);
  return fields.length ? Object.fromEntries(fields) : undefined;
}

const same = (a,b) => a === b || (typeof a === 'string' && typeof b === 'string' && a.trim() === b.trim());
const panel = ['actorId','重要','追踪粉丝','最近出场','cpState','cpEpoch','intimacyHistory'];
function wearable(value, npc, male) {
  if (typeof value === 'string') return {物品:value};
  if (!record(value)) return value;
  // NPC 标准栏沿用正文原有可见范围；旧版平铺栏也走相同规则。
  if (npc) return nonempty({物品:value.物品, 状态:value.状态});
  if (!male) return value;
  const slot = {...value};
  delete slot.气味;
  delete slot.气味强度;
  return nonempty(slot);
}

function character(raw, keys, npc) {
  if (!record(raw)) return {};
  const actor = nonempty(raw) || {};
  for (const k of panel) delete actor[k];
  const male = String(actor.性别 || '').includes('男');
  if (male) { delete actor.气味; delete actor.气味强度; }
  if (same(actor.名字,actor.姓名)) delete actor.名字;
  if (same(actor.好感,actor.好感度)) delete actor.好感;
  if (npc) {
    if (same(actor.关系,actor.与主角关系)) delete actor.关系;
    if (same(actor.当前关系,actor.与主角关系)) delete actor.当前关系;
  }
  if (Array.isArray(actor.标签)) {
    const labels = [actor.身份, actor.与主角关系, actor.表性格, actor.里性格, ...[actor.特点].flat()];
    const tags = actor.标签.filter(t => !labels.some(x => same(t,x)));
    if (tags.length) actor.标签 = [...new Set(tags)]; else delete actor.标签;
  }
  if (actor.穿着 !== undefined && !record(actor.穿着)) return actor;
  const wear = actor.穿着 || {};
  const conflicts = {};
  for (const k of new Set([...keys, ...Object.keys(wear)])) {
    const current = wearable(wear[k], npc, male);
    if (current !== undefined) wear[k] = current; else delete wear[k];
    if (!keys.includes(k) || !Object.hasOwn(actor,k)) continue;
    const old = actor[k];
    if (typeof old !== 'string' && !(record(old) && ('物品' in old || '状态' in old || '气味' in old || '气味强度' in old))) continue;
    delete actor[k];
    const legacy = wearable(old, npc, male);
    if (legacy === undefined) continue;
    if (current === undefined) { wear[k] = legacy; continue; }
    // 不拿散落字段覆盖正式穿着，也不把不同衣物的状态拼到一起。
    if (record(current) && same(current.物品,legacy.物品) && Object.keys(legacy).every(field =>
      !Object.hasOwn(current,field) || same(current[field],legacy[field]))) {
      wear[k] = {...legacy,...current};
    } else if (npc && !Object.hasOwn(actor,'穿着旧字段待核实')) {
      // 同一物品只补冲突的状态；不同物品不能假装是当前的第二套穿着。
      conflicts[k] = record(current) && same(current.物品,legacy.物品) ? {状态:legacy.状态} : legacy;
    } else {
      actor[k] = legacy;
    }
  }
  if (Object.keys(conflicts).length) actor.穿着旧字段待核实 = conflicts;
  if (Object.keys(wear).length) actor.穿着 = wear; else delete actor.穿着;
  return actor;
}

export function storyProfiles(state, keys) {
  const {npcs = [], relationships = []} = state;
  // 在剔除内部 ID 前，用完整名单确认无同名歧义，不能只检查命中子集。
  const paired = relationshipPairs(npcs, relationships);
  return {
    protagonist: character(state.protagonist, keys, false),
    npcs: npcs.map(n => character(n, keys, true)),
    relationships: relationships.map(r => {
      if (!record(r)) return {};
      const link = nonempty(r) || {};
      delete link.actorId;
      return link;
    }),
    paired,
  };
}

// 仅在最终正文投影中分栏，检索和结算仍读原字段。保留非字符串、历史别名和玩家自定义键。
// 一句内心话即使碰巧和事实同文，也不能因此删去它的主观含义。
const sections = [
  ['平常倾向与特点',['表性格','里性格','性格','特点','标签']],
  ['经历与往来',['背景','关系备注']],
  ['各自最近记录',['当前状态','当前想法']],
];
function presentNpc(actor) {
  for (const [title,keys] of sections) {
    if (Object.hasOwn(actor,title)) continue;
    const fields = {};
    for (const key of keys) if (Object.hasOwn(actor,key)) {
      fields[key] = actor[key];
      delete actor[key];
    }
    if (typeof fields.表性格 === 'string' && same(fields.表性格,fields.里性格)) {
      fields.表里性格 = fields.表性格;
      delete fields.表性格;
      delete fields.里性格;
    }
    if (Object.keys(fields).length) actor[title] = fields;
  }
  return actor;
}

// 目录编号、单独命中及顺序不变。两项都入选时才折叠可证实的重复内容。
export function distinctStoryEntries(entries) {
  const projected = entries.map(e => e.id.startsWith('npc.') ? {...e,value:{...e.value}} : e);
  const byId = new Map(projected.map(e => [e.id,e]));
  const allItems = byId.has('p.物品');
  const kept = projected.flatMap(e => {
    if (allItems && e.id.startsWith('item.')) return [];
    const actor = e.actorEntry && byId.get(e.actorEntry)?.value;
    if (!actor) return [e];
    const link = {...e.value};
    for (const [key, source] of [['关系','与主角关系'],['备注','关系备注'],['当前状况','当前状况'],['好感度','好感度'],['信任度','信任度'],['欲望','欲望']]) {
      if (same(link[key],actor[source])) delete link[key];
    }
    for (const k of ['对象','姓名','名字']) if (same(link[k],actor.姓名 || actor.名字)) delete link[k];
    if (typeof link.关系 === 'string' && !Object.hasOwn(actor,'与主角关系')) {
      // 只改本次投影。关系单独入选时仍有完整内容。
      actor.与主角关系 = link.关系;
      delete link.关系;
    }
    if (typeof link.备注 === 'string' && !Object.hasOwn(actor,'关系备注')) {
      actor.关系备注 = link.备注;
      delete link.备注;
    }
    return Object.keys(link).length ? [{...e,value:link}] : [];
  });
  for (const e of kept) if (e.id.startsWith('npc.')) presentNpc(e.value);
  return kept;
}
