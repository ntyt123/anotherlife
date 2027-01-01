import { adultDate, isAdult } from './adulthood.mjs';
import { isExcludedFromContext } from './context-exclusion.mjs';
import { intimacyDateOf } from './intimacy-core.mjs';
import { registry } from './scene-presence.mjs';
import { nonempty } from './story-profiles.mjs';
import { turnDates } from './shared-history.mjs';

// 正文取材，不是事件预测。沿用同一次选人；旧回复、模糊指代或选人失败时只用通用分寸。
export const INTIMACY_PICK = '可选 intimate：仅限玩家本轮要写或接续的成人亲密场景。例："intimate":{"actors":["hero","npc.2"],"cue":"本轮输入的连续短句"}。只列同一场的实际当事人（主角 hero，其他须在 ids 且 tiers 为现场），不列旁人。续场核对近文与本轮原意。仅当输入明确指定某项行为，可在 intimate 内用 act 给对应的简短类型名。普通亲昵、调侃吃醋、工作表演、转场、收尾、拒绝继续、讨论或指代不明均省略。';

export const INTIMACY_STORY = [
  '从这个人平常怎么待眼前这个人写起。把眼下想不想、愿意到哪、谁先开口、身体是否舒服、彼此熟不熟和对某件事会不会分开。愿意尝试可以很主动；熟手也会犹豫或叫停。好奇、喜欢、想逗对方开心，本身就可以是动机。',
  '顺着他们正在说的事、各自的心情和对方的反应，写出属于这两人的来回。直率和腼腆、玩心和体贴可以并存，也会换人带节奏。熟悉可以藏在一个不用解释的动作里；不熟悉可以只是换个办法。别给人贴路线标签、照抄范例或安排固定阶段。',
  '让人自己的话和选择算数。别把主动改口解说成顺从，把害羞写成勉强，或替双方添上亏欠、赔偿、道德评语和关系里程碑。确有顾虑、不适或拒绝时照实写，不拿玩笑、沉默或身体反应抵消。接得上原来的谈兴和生活，也可以在这里停住。',
].join('\n');

const list = v => Array.isArray(v) ? v : [];
const text = v => typeof v === 'string' ? v.trim() : '';
const lines = v => (Array.isArray(v) ? v : [v]).map(text).filter(Boolean);
const dateKey = value => {
  const [year,month,day] = adultDate(value) || [];
  return day ? year*10000 + month*100 + day : 0;
};

// 不把自由文本、快照、对象名、ID、计数或地点带入正文。只核对已点到的具体类型。
const actParts = new Map([['性交','穴'],['口交','口'],['手部性接触','手'],['足交','足'],['乳交','乳'],['肛交','肛']]);
function pairedHistory(state, person, act, prior) {
  const events = list(state.protagonist?.intimacyHistory?.events);
  if (!events.length) return '';
  const turns = new Map();
  for (const t of prior) turns.set(t.seq, turns.has(t.seq) || isExcludedFromContext(t) || !text(t.body) ? null : t);
  const now = intimacyDateOf(state), seen = new Set(), actors = [state.protagonist,person.actor];
  const today = dateKey(now);
  if (!today) return '';
  let matched = false;
  for (const [index,e] of events.entries()) {
    if (!text(e?.id) || list(e.partners).length!==1) continue;
    const p = e.partners[0];
    // 有身份就不回退姓名；旧无 ID 档只认唯一且未被归档复用的原名。
    const key = text(p?.id), stable = text(p?.actorId);
    if (!key || (stable && stable!==person.id)) continue;
    if (key.startsWith('legacy:')) {
      if (!stable && text(p.name)!==person.name) continue;
    } else if (key!==person.id) continue;
    const {sourceSeq:a,lastSeq:b,sourceTextVersion:av,lastTextVersion:bv} = e;
    if (!Number.isSafeInteger(a) || !Number.isSafeInteger(b) || a<0 || b<a || b-a>=turns.size ||
        !text(av) || !text(bv) || turns.get(a)?.textVersion!==av || turns.get(b)?.textVersion!==bv) continue;
    // 跨轮累计不能拆分。中间有续接的轮次还要核对当时写入的版本，避免把旧稿事实搬过来。
    let complete = true;
    for (let i=a; i<=b; i++) {
      const t = turns.get(i);
      if (!t || list(t.diffs).some(d=>{
        const p=d?.path;
        return p?.[0]==='protagonist' && p[1]==='intimacyHistory' && p[2]==='events' &&
          p[3]===index && p[4]==='lastTextVersion' && d.to!==t.textVersion;
      })) { complete = false; break; }
    }
    const first = dateKey(e.time), last = dateKey(e.lastTime);
    if (!complete || !first || last<first || last>today ||
        !actors.every(n=>isAdult(n,e.time,now) && isAdult(n,e.lastTime,now))) continue;
    if (!list(p.acts).some(x=>text(x?.type))) continue;
    seen.add(e.id);
    if (actParts.has(act) && p.acts.some(x=>x?.type===act)) matched = true;
  }
  if (!seen.size) return '';
  return '仅这两人：此前有过' + (seen.size>1?'多场':'') + '共同的亲密经历。' +
    (matched ? '其中涉及过「'+act+'」，不推断当时的分工、完成程度或感受。' : '') +
    '只作连续性参考，不安排重演，不推断其他行为是否首次，也不让旁人知情。';
}

// 只标注当前仍在档的条件是何时记下的，不删旧限制，也不把结算落点当成精确事发时刻。
function boundaryDates(person, prior) {
  const values = lines(person.actor.底线).slice(0,4);
  if (!values.length) return '';
  const path = person.key==='hero' ? ['protagonist','底线'] : ['npcs',person.index,'底线'];
  const dates = new Map();
  for (const t of prior) {
    for (const d of list(t.diffs)) {
      if (!Array.isArray(d?.path) || d.path.length!==path.length || !path.every((part,i)=>d.path[i]===part)) continue;
      const next = lines(d.to), before = lines(d._prev ?? d.from);
      for (const v of values) {
        if (!next.includes(v)) dates.delete(v);
        else if (!before.includes(v)) dates.set(v,isExcludedFromContext(t) ? '' : turnDates(t));
      }
    }
  }
  const refs = values.flatMap((v,i)=>dates.get(v) ? ['第'+(i+1)+'条记录于'+dates.get(v)] : []);
  return refs.length ? person.name+'·底线：'+refs.join('，')+'。' : '';
}

// 仅在已核实的当事人上取白名单字段；不复制整个人物、历史账本或把一次经历当作偏好。
function preferenceRows(persons,act) {
  const rows = [], part = actParts.get(act);
  for (const {actor,name} of persons) {
    const fields = {亲密偏好:text(actor.亲密偏好), 性癖:nonempty(actor.性癖) ?? actor.fetishes,
      敏感点:nonempty(actor.敏感点) ?? actor.sensitive_points, 敏感度:nonempty(actor.敏感度) ?? actor.sensitivity};
    // 只按已点明的项目取标准档位，不读旧自由文本、冲突档位或推断某一方的分工。
    if (part) {
      const levels = new Set(list(actor.经验).map(v=>text(v).match(/^([口手足乳穴肛])\s*[：:]\s*(未涉足|生涩|熟悉|接受|熟练|炉火纯青)$/u))
        .filter(m=>m?.[1]===part).map(m=>m[2]));
      if (levels.size===1) fields.相关经验档位=part+'：'+[...levels][0];
    }
    const data = nonempty(fields);
    if (data) rows.push(JSON.stringify({姓名:name,...data}));
  }
  return rows.length ? ['【本场当事人的亲密偏好】只在这段相处中参考，可不写。不是动作清单、镜头要求或推进指令。经验档位不代表分工或同意。对方不一定知情或接受，以各自当下意愿、界限与感受为准。',...rows].join('\n') : '';
}

export function intimacyStory(state, input, picked, choice, guide=INTIMACY_STORY) {
  const cue = text(choice?.cue), keys = list(choice?.actors);
  if (!cue || cue.length>120 || !text(input).includes(cue) || keys.length<2 || keys.length>6 || new Set(keys).size!==keys.length) return '';
  const here = new Set(picked.filter(e=>e.tier==='现场').map(e=>e.id));
  const {hero,people} = registry(state), now = intimacyDateOf(state), persons = [];
  for (const key of keys) {
    if (key==='hero') persons.push({key,name:hero || '主角',actor:state.protagonist});
    else {
      const p = here.has(key) && people.find(x=>x.key===key);
      if (!p) return '';
      const index = Number(key.slice(4));
      persons.push({...p,index,actor:state.npcs[index]});
    }
  }
  if (!persons.every(p=>isAdult(p.actor,now))) return '';
  // 沿用人物往事的旧文开关；关掉后只保留当前场景写法，不从历史取材。
  const prior = state.config?.storyTools ? list(state.transcript).filter(t=>
    t?.role==='assistant' && Number.isSafeInteger(t.seq) && t.seq<state.story?.current_message_index) : [];
  const pair = keys.length===2 && keys.includes('hero') && persons.find(p=>p.key!=='hero');
  // NPC 的底线在现场资料中；主角的可能未被单独选中。不要只带偏好却漏掉限制。
  const boundary = keys.includes('hero') && !picked.some(e=>e.id==='p.底线') && nonempty(state.protagonist.底线);
  return ['【亲密相处·仅正文】只供场景当时明确成年的当事人参考。选材不决定实际出场、意愿和结果。',guide,
    here.size>1 && '本段仅供：'+persons.map(p=>p.name).join('、')+'。',
    boundary && '主角·底线：'+JSON.stringify(boundary),
    preferenceRows(persons,text(choice.act)),
    pair && prior.length && pairedHistory(state,pair,text(choice.act),prior),
    ...persons.map(p=>boundaryDates(p,prior)),
  ].filter(Boolean).join('\n');
}
