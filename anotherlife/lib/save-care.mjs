import {nameMention} from './scene-presence.mjs';
import {contextTranscript} from './context-exclusion.mjs';
import {retiredMetric, relationDetail, withoutMetrics, gradeFields, relationshipLists} from './relationship-fields.mjs';
const text = x => String(x ?? '').trim();
const name = row => text(row?.对象 || row?.姓名 || row?.名字);
const aliases = new Map([['健康状态','健康状况'],['健康与伤病','疾病与伤病']]);
const blank = v => v == null || (typeof v === 'string' && !v.trim()) || (Array.isArray(v) && !v.length);
function unique(rows) {
  const map = new Map();
  rows.forEach((x,i) => { const key = name(x); if (key) map.set(key, map.has(key) ? -1 : i); });
  return map;
}
export function pairs(npcs,rels) {
  const actors = unique(npcs), links = unique(rels);
  return rels.map((r,j) => {
    const i = actors.get(name(r));
    // 显式指定另一主体的边不是主角关系；身份有冲突宁可保留独立条目。
    if (!(i >= 0) || links.get(name(r)) !== j || r.主体 || r.sourceActorId || r.source || r.from) return -1;
    const actor = npcs[i];
    if (r.targetActorId && r.targetActorId !== actor.actorId || r.actorId && actor.actorId && r.actorId !== actor.actorId) return -1;
    return i;
  });
}
// 整行/整表替换也不能借旧键改分；仅向同一身份带回旧档原值，不按列表位置转移。
function preserveRetired(row, old) {
  const clean = withoutMetrics(row);
  if (!clean || typeof clean !== 'object' || Array.isArray(clean) || !old) return clean;
  for (const k of Object.keys(old)) if (retiredMetric(k)) clean[k] = old[k];
  for (const key of gradeFields) if (!Object.hasOwn(clean,key) && old[key] && !relationDetail(old[key])) clean[key] = old[key];
  return clean;
}
export function metricPath(path) {
  const [root,...keys] = path || [];
  if (!['npcs','relationships','protagonist'].includes(root)) return false;
  let i = root === 'protagonist' ? 0 : 1;
  while (relationshipLists.includes(keys[i])) i+=2;
  return retiredMetric(keys[i]);
}
function projectedChange(s,d) {
  const [root,i,k] = d.path;
  if (!['npcs','relationships','protagonist'].includes(root)) return d;
  if (metricPath(d.path)) return null;
  let key = root === 'protagonist' ? i : k;
  let offset = root === 'protagonist' ? 1 : 2;
  while (relationshipLists.includes(key)) {
    if (d.path.length===offset+1) return Array.isArray(d.to) ? {...d,to:d.to.map(withoutMetrics)} : d;
    if (d.path.length===offset+2) return {...d,to:withoutMetrics(d.to)};
    offset+=2;
    key=d.path[offset];
  }
  if (gradeFields.includes(key) && typeof d.to === 'string' && d.to) {
    const to = relationDetail(d.to);
    return to ? {...d,to} : null;
  }
  if (key != null) return d;
  if (root === 'protagonist') return {...d,to:preserveRetired(d.to,s.protagonist)};
  const old = s[root] || [];
  const rows = i == null ? d.to : [d.to];
  if (!Array.isArray(rows)) return d;
  const previous = unique(old), incoming = unique(rows);
  const next = rows.map(row => {
    const id = name(row), at = previous.get(id), match = old[at];
    const same = match && incoming.get(id) >= 0 && (i == null || +i === at) && !(row.actorId && match.actorId && row.actorId !== match.actorId);
    return preserveRetired(row,same ? match : null);
  });
  return {...d,to:i == null ? next : next[0]};
}
function health(p,add) {
  const out = {...p};
  for (const [from,k] of aliases) {
    const old = p[from], current = p[k];
    if (blank(old)) { delete out[from]; continue; }
    let next = current;
    if (k === '疾病与伤病') {
      if (!Array.isArray(old) || !old.every(x=>typeof x==='string') || (!blank(current) && !Array.isArray(current))) continue;
      next = [...new Set([...(current || []),...old])];
    } else if (blank(current)) next = old;
    else if (current !== old) out['待核实旧健康记录'] = old;
    const changed = JSON.stringify(current) !== JSON.stringify(next);
    const changes = [{path:['protagonist',from],to:Array.isArray(old)?[]:''}];
    if (changed) changes.push({path:['protagonist',k],to:next});
    const conflict = !blank(current) && JSON.stringify(old)!==JSON.stringify(current);
    add?.('主角 · '+k,from+' '+JSON.stringify(old)+'，'+k+' '+JSON.stringify(current??'')+' → 保留 '+JSON.stringify(next)+'，清空别名',changes,conflict);
    out[k] = next; delete out[from];
  }
  return out;
}
// 手填偏好只由亲密正文读取。这里处理 withoutMetrics 已复制的人物行，不碰源档、回退或旧私密结算字段。
function stripPreference(out) {
  if (!out || typeof out!=='object' || Array.isArray(out)) return out;
  delete out.亲密偏好;
  for (const key of relationshipLists) if (Array.isArray(out[key])) out[key].forEach(stripPreference);
  return out;
}
function promptActor(actor) {
  const out=stripPreference(withoutMetrics(actor));
  if (!out?.穿着 || typeof out.穿着!=='object' || Array.isArray(out.穿着)) return out;
  out.穿着={...out.穿着};
  for (const [part,value] of Object.entries(out.穿着)) {
    if (!value || typeof value!=='object' || Array.isArray(value)) continue;
    const {_scentTextSync,_上一双,...slot}=value;
    out.穿着[part]=slot;
  }
  return out;
}
export function promptState(s) {
  const protagonist = health(s.protagonist || {});
  if (protagonist.当前地点 && s.world?.当前地点) {
    if (protagonist.当前地点 !== s.world.当前地点) protagonist.主角位置记录待核实 = protagonist.当前地点;
    delete protagonist.当前地点;
  }
  return {...s,protagonist:promptActor(protagonist),npcs:(s.npcs||[]).map(promptActor),relationships:(s.relationships||[]).map(r=>stripPreference(withoutMetrics(r)))};
}
export function settlementRoster(s,body='') {
  const turns = contextTranscript(s).filter(t=>t.role==='assistant').slice(-10);
  const recent = [body,...turns.map(t=>t.body)].join('\n');
  const family = [s.protagonist?.配偶,s.protagonist?.子女].flat().map(text).join('、').split(/[、,，]/);
  const full = new Set(), tasks = [], links = new Map((s.relationships || []).map(r=>[name(r),r]));
  for (const t of turns) for (const d of t.diffs || []) {
    if (!Array.isArray(d?.path)) continue;
    const [root,i,k] = d.path;
    if (root==='relationships' && !metricPath(d.path) && !(gradeFields.includes(k) && !relationDetail(d.to))) full.add(name(s[root]?.[i]));
  }
  for (const n of s.npcs || []) {
    const nm = name(n), link = links.get(nm);
    if (!nm || !(full.has(nm) || n.重要 === true || family.includes(nm) || /父亲|母亲|兄弟|姐妹|配偶|夫妻|子女|丈夫|妻子/.test(text(link?.关系 || n.与主角关系)) || nameMention(recent,nm) || Number(n.最近出场) >= Number(s.story?.current_message_index)-10)) continue;
    full.add(nm);
    const fields = [];
    if (blank(n.身份)) fields.push('身份');
    if (blank(n.与主角关系) && blank(link?.关系) && blank(relationDetail(link?.当前状况))) fields.push('与主角关系');
    if (fields.length) tasks.push({姓名:nm,缺项:fields});
  }
  // 在原槽位投影。重点关系总是完整；其余按最近出场排序，超出常规名额的保留核心字段。
  const activity = new Map((s.npcs||[]).map(n=>[name(n),Number(n?.最近出场)||0]));
  const linksByRank = (s.relationships||[]).map((r,i)=>({i,last:activity.get(name(r)) || 0,
    priority:!!(r?.重要 || family.includes(name(r)) || full.has(name(r)) || nameMention(recent,name(r)))}));
  linksByRank.sort((a,b)=>Number(b.priority)-Number(a.priority) || b.last-a.last || b.i-a.i);
  const keep = new Set(linksByRank.filter((row,i)=>i<40 || row.priority).map(row=>row.i));
  const relationships = (s.relationships || []).map((r,i) => {
    if (!r || keep.has(i)) return r;
    return Object.fromEntries(['对象','姓名','名字','actorId','关系','当前状况'].filter(k=>r[k]!=null).map(k=>[k,r[k]]));
  });
  return {relationships,full,tasks};
}
// 在兼容层校验、身份路由之后处理，避免绕过原有的路径和同名保护。
export function routeFields(s, diffs, submitted) {
  const out = [];
  diffs = diffs.map(d=>projectedChange(s,d)).filter(Boolean);
  const primary = new Set([...Object.keys(submitted?.protagonist || {}), ...diffs.filter(d=>d.path[0]==='protagonist').map(d=>d.path[1])]);
  for (const d of diffs) {
    const [root,j,k] = d.path;
    if (root==='protagonist' && ['主角位置记录待核实','待核实旧健康记录'].includes(j)) continue;
    if (root==='protagonist' && aliases.has(j)) {
      const canonical = aliases.get(j);
      if (!primary.has(canonical) && (d.path.length>2 || (canonical==='健康状况' ? typeof d.to==='string' : Array.isArray(d.to)))) out.push({...d,path:[root,canonical,...d.path.slice(2)]});
      continue;
    }
    out.push(d);
  }
  for (const d of out.slice()) {
    const [root,i,k] = d.path;
    if (root==='protagonist' && d.path.length===2) {
      for (const [old,canonical] of aliases) {
        const prev = s.protagonist?.[old];
        if (i!==canonical || blank(prev)) continue;
        // 只有明确等价的旧副本可以随新值退役。不同的旧记录交给预览，不悄悄抹掉。
        if ([s.protagonist?.[canonical],d.to].some(x=>JSON.stringify(x)===JSON.stringify(prev))) {
          out.push({path:['protagonist',old],to:Array.isArray(prev)?[]:''});
        }
      }
    }
  }
  return out;
}
export function carePlan(s) {
  const rows = [], add = (label,detail,changes,manual=false) => rows.push({label,detail,changes,manual});
  health(s.protagonist||{},add);
  const scene = text(s.world?.当前地点), hero = text(s.protagonist?.当前地点);
  if (scene && hero && scene !== hero) add('主角 · 当前地点','旧记录「'+hero+'」→ 清空，按镜头「'+scene+'」继续。仅主角与镜头同地时勾选。',[{path:['protagonist','当前地点'],to:''}],true);
  const {tasks} = settlementRoster(s);
  return {rows,tasks};
}
