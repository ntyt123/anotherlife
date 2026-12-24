import {contextTranscript} from './context-exclusion.mjs';
const scores = ['好感度','信任度','欲望'];
const text = x => String(x ?? '').trim();
const name = row => text(row?.对象 || row?.姓名 || row?.名字);
const number = x => (typeof x === 'number' || typeof x === 'string') && text(x) && Number.isFinite(+x) && +x >= 0 && +x <= 100 ? +x : null;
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
    return i >= 0 && links.get(name(r)) === j && !(r.actorId && npcs[i].actorId && r.actorId !== npcs[i].actorId) ? i : -1;
  });
}
// 仅采信槽位未改名/重排、末次写入与当前值吻合的历史。手改或同轮冲突须人工核对。
function historyIndex(s) {
  const last = new Map();
  for (const t of s.transcript || []) if (t?.role === 'assistant') {
    for (const d of Array.isArray(t.diffs)?t.diffs:[]) {
      if (!Array.isArray(d?.path)) continue;
      const [root,i,k] = d.path;
      if (!['npcs','relationships'].includes(root)) continue;
      if (i == null) { for (const key of last.keys()) if (key.startsWith(root+':')) last.delete(key); continue; }
      const prefix = root+':'+i+':';
      if (!k || ['姓名','名字','对象','actorId'].includes(k)) {
        for (const field of scores) last.delete(prefix+field);
        if (!k && name(d.to) === name(s[root]?.[i])) for (const field of scores) {
          if (number(d.to?.[field]) != null) last.set(prefix+field,{seq:t.seq,value:number(d.to[field])});
        }
      } else if (scores.includes(k)) last.set(prefix+k,{seq:t.seq,value:number(d.to)});
    }
  }
  return (root,i,k,v) => { const hit = last.get(root+':'+i+':'+k); return hit && hit.value === v ? Number(hit.seq) : null; };
}
function reconcile(s, add) {
  const npcs = (s.npcs || []).slice(), rels = (s.relationships || []).slice();
  let latest;
  pairs(npcs,rels).forEach((i,j) => {
    if (i < 0) return;
    for (const k of scores) {
      const a = number(npcs[i][k]), b = number(rels[j][k]);
      if (b == null || (a == null && !blank(npcs[i][k]))) continue;
      let choice = a ?? b, reason = '仅关系表有数值', uncertain = false;
      if (a != null && a !== b) {
        latest ||= historyIndex(s);
        const at = latest('npcs',i,k,a), bt = latest('relationships',j,k,b);
        uncertain = !Number.isInteger(at) || !Number.isInteger(bt) || at === bt;
        if (!uncertain && bt > at) choice = b;
        reason = '档案 '+a+'（'+(at == null?'轮次不明':'第'+at+'轮')+'），关系表 '+b+'（'+(bt == null?'轮次不明':'第'+bt+'轮')+'）'+(uncertain?'；无法判先后，暂按档案，请核实':'；取较新值');
      }
      if (a !== b) {
        const changes = [{path:['relationships',j,k],to:''}];
        if (a !== choice) changes.unshift({path:['npcs',i,k],to:choice});
        add?.(name(npcs[i])+' · '+k,reason+' → 档案 '+choice+'，清空关系表副本',changes,uncertain);
      }
      npcs[i] = {...npcs[i],[k]:choice};
      rels[j] = {...rels[j]}; delete rels[j][k];
    }
  });
  return {npcs,relationships:rels};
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
export function promptState(s) {
  const protagonist = health(s.protagonist || {});
  if (protagonist.当前地点 && s.world?.当前地点) {
    if (protagonist.当前地点 !== s.world.当前地点) protagonist.主角位置记录待核实 = protagonist.当前地点;
    delete protagonist.当前地点;
  }
  return {...s,...reconcile(s),protagonist};
}
export function settlementRoster(s,body='') {
  const turns = contextTranscript(s).filter(t=>t.role==='assistant').slice(-10);
  const recent = [body,...turns.map(t=>t.body)].join('\n');
  const family = [s.protagonist?.配偶,s.protagonist?.子女].flat().map(text).join('、').split(/[、,，]/);
  const full = new Set(), tasks = [], links = new Map((s.relationships || []).map(r=>[name(r),r]));
  for (const t of turns) for (const d of t.diffs || []) {
    if (!Array.isArray(d?.path)) continue;
    const [root,i,k] = d.path;
    if (root==='relationships' || root==='npcs' && scores.includes(k)) full.add(name(s[root]?.[i]));
  }
  for (const n of s.npcs || []) {
    const nm = name(n), link = links.get(nm);
    if (!nm || !(full.has(nm) || n.重要 === true || family.includes(nm) || /父亲|母亲|兄弟|姐妹|配偶|夫妻|子女|丈夫|妻子/.test(text(link?.关系 || n.与主角关系)) || recent.includes(nm) || Number(n.最近出场) >= Number(s.story?.current_message_index)-10)) continue;
    full.add(nm);
    const fields = [];
    if (blank(n.身份)) fields.push('身份');
    if (blank(n.与主角关系) && blank(link?.关系) && blank(link?.当前状况)) fields.push('与主角关系');
    if (fields.length) tasks.push({姓名:nm,缺项:fields});
  }
  // 在原槽位投影。重点关系总是完整；其余按最近出场排序，超出常规名额的保留核心字段。
  const activity = new Map((s.npcs||[]).map(n=>[name(n),Number(n?.最近出场)||0]));
  const linksByRank = (s.relationships||[]).map((r,i)=>({i,last:activity.get(name(r)) || 0,
    priority:!!(r?.重要 || family.includes(name(r)) || full.has(name(r)) || recent.includes(name(r)))}));
  linksByRank.sort((a,b)=>Number(b.priority)-Number(a.priority) || b.last-a.last || b.i-a.i);
  const keep = new Set(linksByRank.filter((row,i)=>i<40 || row.priority).map(row=>row.i));
  const relationships = (s.relationships || []).map((r,i) => {
    if (!r || keep.has(i)) return r;
    return Object.fromEntries(['对象','姓名','名字','actorId','关系','当前状况',...scores].filter(k=>r[k]!=null).map(k=>[k,r[k]]));
  });
  return {relationships,full,tasks};
}
// 在兼容层校验、身份路由之后处理，避免绕过原有的路径和同名保护。
export function routeFields(s, diffs, submitted) {
  const npcs = [...(s.npcs||[])], rels = [...(s.relationships||[])];
  const out = [], routed = [];
  for (const d of diffs) {
    const [root,i,k] = d.path;
    if (root !== 'npcs' && root !== 'relationships') continue;
    const rows = root === 'npcs' ? npcs : rels;
    if (i == null || !Number.isSafeInteger(+i) || +i<0 || +i>rows.length) continue;
    if (!k) rows[i] = {...d.to};
    else if (['姓名','对象','名字'].includes(k)) rows[i] = {...rows[i],[k]:d.to};
  }
  // 整表替换时旧索引不可复用，不能按替换前的姓名把分数移给别人。
  const reset = diffs.some(d=>d.path.length===1 && ['npcs','relationships'].includes(d.path[0]));
  const matched = reset ? [] : pairs(npcs,rels);
  const explicit = new Set(diffs.filter(d=>d.path[0]==='npcs').map(d=>d.path.slice(1).join('.')));
  const primary = new Set([...Object.keys(submitted?.protagonist || {}), ...diffs.filter(d=>d.path[0]==='protagonist').map(d=>d.path[1])]);
  for (const d of diffs) {
    const [root,j,k] = d.path;
    if (root==='protagonist' && ['主角位置记录待核实','待核实旧健康记录'].includes(j)) continue;
    if (root==='protagonist' && aliases.has(j)) {
      const canonical = aliases.get(j);
      if (!primary.has(canonical) && (d.path.length>2 || (canonical==='健康状况' ? typeof d.to==='string' : Array.isArray(d.to)))) out.push({...d,path:[root,canonical,...d.path.slice(2)]});
      continue;
    }
    const i = matched[j];
    if (root!=='relationships' || !Number.isInteger(i) || i<0 || d.path.length>3) { out.push(d); continue; }
    const item = !k && d.to && typeof d.to === 'object' && !Array.isArray(d.to) ? {...d.to} : null;
    const row = item || {[k]:d.to};
    let moved = false;
    for (const field of scores) {
      if (number(row[field]) == null) continue;
      const actor = npcs[i];
      const direct = Array.isArray(submitted?.chars) && submitted.chars.some(x=>name(x)===name(actor) && number(x?.[field])!=null);
      if (!direct && !explicit.has(i+'.'+field)) {
        if (i >= (s.npcs||[]).length) {
          const inserted = diffs.find(x=>x.path[0]==='npcs' && x.path[1]===i && x.path.length===2);
          if (!inserted) continue;
          inserted.to = {...inserted.to,[field]:number(row[field])};
        } else routed.push({path:['npcs',i,field],to:number(row[field])});
      }
      moved = true;
      if (item) delete item[field];
    }
    if (item) out.push({...d,to:item});
    else if (!moved) out.push(d);
  }
  // 旧档还留有副本时，仅在这一项发生有效更新时清空；差分保留旧值用于回退。
  out.push(...routed);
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
    if (root!=='npcs' || !scores.includes(k) || number(d.to)==null || d.path.length!==3) continue;
    const j = matched.indexOf(+i);
    if (j>=0 && number(s.relationships?.[j]?.[k])!=null) out.push({path:['relationships',j,k],to:''});
  }
  return out;
}
export function carePlan(s) {
  const rows = [], add = (label,detail,changes,manual=false) => rows.push({label,detail,changes,manual});
  reconcile(s,add); health(s.protagonist||{},add);
  const scene = text(s.world?.当前地点), hero = text(s.protagonist?.当前地点);
  if (scene && hero && scene !== hero) add('主角 · 当前地点','旧记录「'+hero+'」→ 清空，按镜头「'+scene+'」继续。仅主角与镜头同地时勾选。',[{path:['protagonist','当前地点'],to:''}],true);
  const {tasks} = settlementRoster(s);
  return {rows,tasks};
}
