import {relationshipLists, withoutMetrics} from './relationship-fields.mjs';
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
// 只处理已知人物栏位，不在姓名、台词、物品标签或玩家自定义文本中搜索替换。
// 现场也不等于当事人。先于目录、固定注入、开局和兜底裁剪；底线、健康和普通性格照旧。
const privateNotes = ['标签','商业标签','tags','当前想法','current_thoughts','当前想法备注','当前想法补充',
  '亲密偏好','性癖','敏感点','敏感度','经验','fetishes','sensitive_points','sensitivity','experience'];
export function storyActorFields(raw) {
  if (!record(raw)) return raw;
  const out = {...raw};
  for (const k of privateNotes) delete out[k];
  for (const k of relationshipLists) if (Array.isArray(out[k])) out[k] = out[k].map(storyActorFields);
  for (const k of ['各自最近记录','平常倾向与特点','关系档案']) {
    if (record(out[k])) out[k] = storyActorFields(out[k]);
  }
  return out;
}
function storyRecord(raw) {
  return nonempty(storyActorFields(withoutMetrics(raw))) || {};
}

// 旧结算曾把整批局部更新写进主角对象。只认有对象名和相应变更字段的行。
function dropMisplacedRows(p, key, names, fields) {
  if (!Array.isArray(p[key])) return;
  p[key] = p[key].filter(row => !record(row) || !names.some(k => row[k]) || !fields.some(k => Object.hasOwn(row,k)));
  if (!p[key].length) delete p[key];
}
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
  const actor = storyRecord(raw);
  for (const k of panel) delete actor[k];
  const male = String(actor.性别 || '').includes('男');
  if (male) { delete actor.气味; delete actor.气味强度; }
  if (same(actor.名字,actor.姓名)) delete actor.名字;
  if (npc) {
    if (same(actor.关系,actor.与主角关系)) delete actor.关系;
    if (same(actor.当前关系,actor.与主角关系)) delete actor.当前关系;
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
  const source = {...state.protagonist};
  dropMisplacedRows(source,'chars',['姓名','名字','name'],['当前状态','current_state','穿着','outfit',...privateNotes]);
  dropMisplacedRows(source,'relationships',['对象','姓名','名字'],['关系','备注','当前状况',...privateNotes]);
  const protagonist = character(source, keys, false);
  // 现代普通衣物的默认档位不作剧情卖点。感官开启、异常状态、长穿和特殊品质仍保留时长。
  if (state.simulation?.enabled && state.simulation.profile?.id === 'modern' && record(protagonist.穿着)) {
    for (const slot of Object.values(protagonist.穿着)) if (record(slot) && slot.物品 && slot.稀有度 === 'N') {
      delete slot.稀有度;
      if (!state.sensoryPrefs?.enabled && !slot.状态 && !slot.气味 && ['半日','整日'].includes(slot.穿着时长)) delete slot.穿着时长;
    }
  }
  if (state.world?.当前日期时间) {
    delete protagonist.当前日期时间;
    delete protagonist.current_datetime;
  }
  return {
    protagonist,
    npcs: npcs.map(n => character(n, keys, true)),
    relationships: relationships.map(r => {
      if (!record(r)) return {};
      const link = storyRecord(r);
      delete link.actorId;
      return link;
    }),
    paired,
  };
}

// 仅在最终正文投影中分栏，检索和结算仍读原字段。保留非字符串、历史别名和玩家自定义键。
const sections = [
  ['平常倾向与特点',['表性格','里性格','性格','特点']],
  ['经历与往来',['背景','关系备注']],
  ['各自最近记录',['当前状态']],
];
// 整轮有现场戏就保留原有完整资料；只有明确的非现场分类才裁剪。
// 不猜话题，不动年龄、底线、健康、伤病、妊娠、关系、行程及自定义设定。
const inPerson = [
  '穿着','穿着旧字段待核实','身体状态','body_state','外貌','体态特征','身高','体重','三围','罩杯','身体','体内','气味','气味强度',
  '是否处女','生理周期','月经状态','自察','物品','私密物品','背包',
  'outfit','appearance','height','weight','measurements','cup','body',
  'is_virgin','menstrual_cycle','menstrual_status','items',
];
const artistDetails = [
  '艺人咖位','定位','资源级别','经纪公司','所属组合','出道时间','微博账号','全网粉丝数','代表作品','主要奖项',
  '当前代言','商业报价','粉丝称呼','当前舆论评价','合约到期','作品履历','抖音粉丝','小红书粉丝','商业价值',
  '团队','团队评价','舆论','舆论来源','舆论热度',
];
const speaking = ['表性格','里性格','性格','surface_personality','inner_personality'];
function presentNpc(entry, wearKeys) {
  const actor = {...entry.value};
  if (entry.tier === '远程' || entry.tier === '提及') {
    // 其他题材的「团队」「定位」等可能是独立设定，不能见到同名字段就一并去掉。
    const artist = actor.是否艺人 === true || ['艺人咖位','经纪公司','全网粉丝数','作品履历','代表作品','粉丝称呼'].some(k=>Object.hasOwn(actor,k));
    if (artist) for (const k of artistDetails) delete actor[k];
    for (const k of inPerson) delete actor[k];
    for (const k of wearKeys) delete actor[k]; // 非标准穿着可能使旧部位未能归并
    if (entry.tier === '提及') for (const k of speaking) delete actor[k];
  }
  if (!entry.contacts && record(actor.联系方式)) {
    const channels = {...actor.联系方式};
    for (const key of ['电话','微信','QQ']) {
      const v = channels[key];
      const code = typeof v === 'string' ? v.trim() : '';
      const account = key === '电话' ? /^[+\d\s()（）.-]+$/.test(code) && code.replace(/\D/g,'').length >= 7
        : /^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(code);
      if ((typeof v === 'number' && v > 0) || account) channels[key]='已记录';
    }
    actor.联系方式 = channels;
  }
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

// 合并仅发生在投影副本中。旧的不同备注保留在独立的关系记录内。
export function joinRelationship(actor, record) {
  const link = {...record};
  for (const key of ['对象','姓名','名字']) if (same(link[key],actor.姓名 || actor.名字)) delete link[key];
  for (const [key,field] of [['关系','与主角关系'],['备注','关系备注'],['当前状况','当前状况']]) {
    if (typeof link[key] === 'string' && !Object.hasOwn(actor,field)) actor[field] = link[key];
    if (same(link[key],actor[field])) delete link[key];
  }
  if (Object.keys(link).length) {
    let key='关系档案';
    while (Object.hasOwn(actor,key)) key+='（关联）';
    actor[key]=link;
  }
}
// 仅当通用模拟随同一正文实际发送，才用它覆盖完全相同的旧技能镜像。
// 不按名称猜测；等级、说明、来源或任何附加字段不一致时保留旧条目。
function sameSkill(left,right) {
  if (!record(left) || !record(right) || !left.名字 || !Object.hasOwn(right,'名字')) return false;
  const keys = Object.keys(left);
  return keys.length === Object.keys(right).length && keys.every(k => Object.hasOwn(right,k) && JSON.stringify(left[k]) === JSON.stringify(right[k]));
}
export function distinctStoryEntries(entries, wearKeys = [], skills = []) {
  const mirrors = (Array.isArray(skills) ? skills : []).filter(x => x && (x.actorId || 'player') === 'player' && x.progressionMode === 'narrative')
    .map(x => nonempty({...x.legacyExtra,名字:x.name,等级:x.levelLabel,说明:x.description,来源:x.source}));
  const whole = entries.find(e => e.id === 'p.技能')?.value;
  const listed = Array.isArray(whole) ? whole : [];
  const allSkills = [...listed,...mirrors];
  const projected = [];
  for (const e of entries) {
    if (e.id === 'p.技能' && Array.isArray(e.value)) {
      const value = e.value.filter(row => !mirrors.some(x => sameSkill(row,x)));
      if (value.length) projected.push({...e,value});
    } else if (e.id.startsWith('skill.')) {
      const value = nonempty(e.value);
      if (!allSkills.some(x => sameSkill(value,x))) projected.push(e);
    } else projected.push(e.id.startsWith('npc.') ? {...e,value:presentNpc(e,wearKeys)} : e);
  }
  const allItems = projected.some(e => e.id==='p.物品');
  return projected.filter(e => !(allItems && e.id.startsWith('item.')));
}
