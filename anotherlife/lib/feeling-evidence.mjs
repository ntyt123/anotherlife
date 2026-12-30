import {letterLines,inLetter} from './letter-boundary.mjs';
import {createHash} from 'node:crypto';
import {isExcludedFromContext} from './context-exclusion.mjs';

// 只索引当轮原句，永远不接收结算模型归纳的情感标签。元数据跟随消息归档和截断。
export const FEELING_RULE = '【情感原文】仅当玩家明确设定或更正了感情，或本轮正文直接写明人物的真实感受、转变或不再如此，才可提交 feelingEvidence 数组，每条 {感受者,对象,来源,原文}。前两项用档案姓名（主角可写“主角”），来源填“玩家”或“正文”，原文逐字连续摘录一句足以辨明人物和语境的话（含否定、条件和时间，最多240字）。没有就省略。信内文字、行动要求、猜想、假设、他人评价、单纯台词或照顾等行为都不能证明内心，不在想法、备注或总结里替人物定性。不因单方面感受推定对方知情、回应或关系改变。';
export const FEELING_SCHEMA = {
  type:'array',description:'可选，仅明确的情感原文，见【情感原文】。',items:{type:'object',properties:{感受者:{type:'string'},对象:{type:'string'},来源:{type:'string',enum:['玩家','正文']},原文:{type:'string'}},required:['感受者','对象','来源','原文'],additionalProperties:false}
};
const digest = value => createHash('sha256').update(value).digest('hex');
const text = value => typeof value === 'string' ? value.trim() : '';
const name = actor => text(actor?.姓名 || actor?.名字);
function registry(s) {
  const names = new Map(), ids = new Map();
  function index(map,key,actor) { if (key) map.set(key,map.has(key) ? null : actor); }
  for (const actor of [s.protagonist,...(s.npcs||[])]) if (actor) {
    index(names,name(actor),actor); index(ids,text(actor.actorId),actor);
  }
  return {names,ids};
}
export function playerSource(turn) {
  if (turn?.body !== '【开局】') return text(turn?.body);
  // 自动开局只认原始设定/补充，不把自动拼接的规则或变量当作玩家自述。
  const raw = text(turn.sent);
  if (!raw.startsWith('【开局】初始资料已经解析并确认。')) return '';
  return [...raw.matchAll(/(?:^|\n)【(?:原始解析输入（背景参考，以已确认档案为准）|补充信息)】\n([\s\S]*?)(?=\n(?:\n)?【|$)/g)].map(m=>m[1]).join('\n');
}
// 避免把“并不是因为她喜欢他”截成“她喜欢他”。补全同一句的限定，不把模型截句当事实。
function sentence(raw,quote) {
  const at = raw.indexOf(quote);
  if (at<0 || raw.indexOf(quote,at+1)>=0) return '';
  const end = /[。！？!?\n]/u;
  let left=at, right=at+quote.length;
  while (left>0 && !end.test(raw[left-1]) && right-left<=320) left--;
  while (right<raw.length && !end.test(raw[right-1]) && right-left<=320) right++;
  return right-left>320 ? '' : raw.slice(left,right).trim();
}
export function recordFeelings(s,turn,user,items) {
  if (!Array.isArray(items)) return;
  const {names} = registry(s), seen = new Set(), accepted = [];
  const resolve = v => text(v)==='主角' ? s.protagonist : names.get(text(v));
  const ref = actor => actor===s.protagonist ? {hero:true} : {name:name(actor),id:text(actor.actorId)};
  const hidden=letterLines(turn.body);
  for (const row of items.slice(0,16)) {
    const source = row?.来源, excerpt = text(row?.原文);
    const raw = source==='正文' ? text(turn.body) : source==='玩家' ? playerSource(user) : '';
    if (excerpt.length<2 || excerpt.length>240) continue;
    const quote = sentence(raw,excerpt);
    if (!quote || inLetter(hidden,excerpt)) continue;
    const a = resolve(row.感受者), b = resolve(row.对象);
    if (!a || !b || a===b) continue;
    const key = JSON.stringify([source,quote,ref(a),ref(b)]);
    if (seen.has(key)) continue;
    seen.add(key);
    accepted.push({who:ref(a),target:ref(b),source,quote,hash:digest(raw)});
  }
  // 失败或不完整的重算不能抹去原文；有效新数组替换同一轮，不叠加。
  if (accepted.length) turn.feelingEvidence = accepted;
  else if (!items.length) delete turn.feelingEvidence;
}
export function feelingIndex(s) {
  const {names,ids} = registry(s), result = new Map(), users = new Map();
  const actor = ref => ref?.hero ? s.protagonist : ref?.id ? ids.get(ref.id) : names.get(ref?.name);
  for (const turn of s.transcript||[]) {
    if (turn?.role==='user') { users.set(turn.seq,users.has(turn.seq) ? null : turn); continue; }
    if (turn?.role!=='assistant' || !Array.isArray(turn.feelingEvidence)) continue;
    const hashes = new Map(),hidden=letterLines(turn.body);
    for (const item of turn.feelingEvidence.slice(0,16)) {
      const {source,quote,hash,who,target} = item || {};
      const raw = source==='玩家' ? playerSource(users.get(turn.seq)) : source==='正文' && !isExcludedFromContext(turn) ? text(turn.body) : '';
      if (!raw || !text(quote) || quote.length>320 || !raw.includes(quote) || inLetter(hidden,quote)) continue;
      if (!hashes.has(source)) hashes.set(source,digest(raw));
      if (hash!==hashes.get(source)) continue;
      const a = actor(who), b = actor(target);
      if (!a || !b || a===b) continue;
      const entry = {轮次:turn.seq,来源:source,感受者:name(a)||'主角',对象:name(b)||'主角',原文:quote};
      for (const n of [a,b]) if (n!==s.protagonist) {
        const rows = result.get(n) || [];
        rows.push(entry); result.set(n,rows);
      }
    }
  }
  return result;
}
// 同一条在双方同时命中时只发一次。限定单人预算，保留首条和近期转折，原始证据不删。
export function selectedFeelings(s,entries) {
  if (!entries.some(e=>e.id.startsWith('npc.'))) return [];
  const index = feelingIndex(s), selected = new Set();
  for (const e of entries) if (e.id.startsWith('npc.')) {
    const rows = index.get(s.npcs[Number(e.id.slice(4))]) || [];
    const visible = rows.length>6 ? [rows[0],...rows.slice(-5)] : rows;
    for (const row of visible) selected.add(row);
  }
  return [...selected].sort((a,b)=>a.轮次-b.轮次);
}
