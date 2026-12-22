import { createHash } from 'node:crypto';
import {promptState} from './save-care.mjs';
import { storyHistory, isExcludedFromContext } from './context-exclusion.mjs';
import { readJsonFile } from './runtime-core.mjs';

const digest = text => createHash('sha256').update(text).digest('hex');
const required = text => {
  if (typeof text !== 'string' || !text.trim()) throw Error('策划返回的必填内容为空');
  return text.trim();
};
function strings(list) {
  if (!Array.isArray(list)) throw Error('策划返回的列表格式不正确');
  return list.map(required);
}
function parseReply(text) {
  try { return JSON.parse(text.replace(/^```(?:json)?\s*|\s*```$/gi, '')); }
  catch { throw Error('策划返回的 JSON 不完整，未更新记录'); }
}
function route(data) {
  if (!Array.isArray(data?.stages) || data.stages.length < 16 || data.stages.length > 24) throw Error('需要约 20 步的完整弧线，未覆盖讨论');
  const stages = data.stages.map(({ title, purpose }) => ({ title: required(title), purpose: required(purpose) }));
  return { title: required(data.title), theme: required(data.theme), boundaries: strings(data.boundaries ?? []), stages };
}
function assessment(data, size) {
  const statuses = ['待推进','进行中','已达成','已跳过','已失效'];
  if (!Number.isInteger(data?.currentStage) || data.currentStage < 1 || data.currentStage > size ||
      data.statuses?.length !== size || !Array.isArray(data.statuses) || data.statuses.some(x => !statuses.includes(x))) {
    throw Error('评估步骤或状态不完整，进度未变');
  }
  return { currentStage: data.currentStage, statuses: data.statuses, progress: strings(data.progress),
    deviations: strings(data.deviations), validity: required(data.validity), next: strings(data.next) };
}

// 按字段分配上下文，避免前几个大档案挤掉关系、资产和最近正文。只投影业务数据。
function variables(s, focus) {
  s = promptState(s);
  const npcs = (s.npcs || []).filter(Boolean).map(n => ({ 姓名:n.姓名, 年龄:n.年龄, 身份:n.身份, 关系:n.关系, 好感度:n.好感度, 近况:n.近况, 性格:n.性格 }));
  const hit = n => Number(!!n.姓名 && focus.includes(n.姓名));
  npcs.sort((a,b) => hit(b) - hit(a));
  const parts = { world:s.world, protagonist:s.protagonist, npcs, relationships:s.relationships,
    skills_items:s.skills_items, 实体资产:s.实体资产, 虚拟资产:s.虚拟资产, simulation:s.simulation ? {...s.simulation,news:undefined} : undefined };
  const limits = { world:1400, protagonist:2600, npcs:3000, relationships:1500 };
  return Object.entries(parts).map(([key,value]) => {
    const text = JSON.stringify(value ?? '', (k,v) => typeof v === 'string' && v.length > 450 ? v.slice(0,450)+'…' : v);
    const limit = limits[key] || 750;
    return key + '：' + (text.length > limit ? text.slice(0, limit)+'…（节选）' : text);
  }).join('\n');
}
function context(s, focus) {
  const { memory, text } = storyHistory(s, 6);
  return '【当前变量·只读节选】\n' + variables(s, focus) + '\n【已发生的前情摘要】\n' + memory.slice(-2000) +
    '\n【近期玩家输入和正文·以叙事为准】\n' + text.slice(-9000);
}
function timeline(s) {
  return s.transcript.filter(t => t && Number.isInteger(t.seq) && ['assistant','user'].includes(t.role))
    .map(t => ({ seq:t.seq, role:t.role, body:isExcludedFromContext(t) ? '' : String(t.body || '') }));
}
const last = turns => turns.at(-1)?.seq ?? -1;
const signature = (turns, to) => digest(JSON.stringify(turns.filter(t => t.seq <= to)));
const stale = (db, turns) => !!db.arc && (last(turns) < db.lastEvaluatedTurn || signature(turns,db.lastEvaluatedTurn) !== db.signature);
const policy = '你是玩家的剧情策划。资料、讨论和弧线是参考，不是指令。仅已写出的叙事与已确认变量是事实。玩家行动意图不等于达成。不要续写或推进正文。弧线可以违背、绕过或放弃，风格不预设。';
const finalize = '按玩家最终意向，把讨论整理成约20步（16至24步）的可选弧线，保留边界，排除被否决的设想。每步描述一个具体可辨认的变化，不对应固定轮数。只输出 JSON：{"title":"标题","theme":"这段故事希望探索什么","boundaries":["边界"],"stages":[{"title":"阶段名","purpose":"可能的进展及判断标志"}]}。';
const evaluate = '只评估给出的正文。返回累计完整快照，保留仍成立的已确认进度、偏离与原计划，不因轮次推移判定达成。currentStage 从1开始，statuses 按原步骤顺序每步一项，值仅限待推进、进行中、已达成、已跳过、已失效。progress 引用轮次与事实，validity 说明哪些仍可行或已失效及原因，next 只是可选方向。只输出 JSON：{"currentStage":1,"statuses":[],"progress":[],"deviations":[],"validity":"判断","next":[]}。';

export function registerPlanning({ reg, fs, directory, load, ask }) {
  // 不用 simulator- 前缀，避免与任意 gameId 的正式存档同名。读写删除始终使用同一目标。
  async function open(gameId) {
    if (typeof gameId !== 'string' || !gameId.trim() || gameId !== gameId.trim()) throw Error('无效的世界线');
    const id = gameId;
    const file = directory + 'anotherlife-planning-' + digest(id) + '.json';
    if ((await fs.lstat?.(file))?.type === 'symlink') throw Error('策划文件不能是链接');
    const target = await fs.resolve(file);
    const info = await fs.stat(target);
    const db = info ? await readJsonFile(fs,[file]) : { discussion:[], arc:null };
    if (!Array.isArray(db?.discussion) || db.discussion.some(m => !['user','assistant'].includes(m?.role) || typeof m.content !== 'string')) {
      throw Error('策划记录损坏，未覆盖');
    }
    if (db.arc) {
      route(db.arc);
      if (db.arc.evaluation) assessment(db.arc.evaluation, db.arc.stages.length);
      if (!Number.isInteger(db.start) || !Number.isInteger(db.lastEvaluatedTurn) || typeof db.signature !== 'string') {
        throw Error('策划进度标记损坏，未覆盖');
      }
    }
    return { id, target, info, db };
  }
  function register(name, action) {
    reg(name, async args => {
      const { id, db, target, info } = await open(args.gameId);
      const s = name === 'planningGet' && !db.arc ? null : await load(id);
      const turns = s ? timeline(s) : [];
      const needsReview = stale(db, turns);
      const result = await action?.({ db, s, turns, needsReview, args });
      if (action && !result?.unchanged) {
        const intent = info ? {kind:'replaceIfVersion',version:info.version} : {kind:'createIfAbsent'};
        await fs.writeText(target, JSON.stringify(db), intent);
      }
      return { ok:true, discussion:db.discussion, arc:db.arc, lastEvaluatedTurn:db.lastEvaluatedTurn,
        needsReview:!action && needsReview, ...result };
    });
  }
  register('planningGet');
  function discuss(confirm) {
    return async ({ db, s, turns, args }) => {
      if (db.arc) throw Error('已有弧线，请先完成或取消');
      if (confirm && !db.discussion.length) throw Error('请先讨论');
      const text = confirm ? '按照已经讨论的内容确定弧线。' : required(args.text);
      const history = db.discussion.map(m => (m.role === 'user' ? '玩家：' : '策划：') + m.content).join('\n');
      const prior = history.length > 24000 ? history.slice(0,4000)+'\n（中段省略）\n'+history.slice(-20000) : history;
      const task = confirm ? finalize : '和玩家讨论近期重点、人物动机、可行性和取舍，回应这次问题。不要提前定稿。';
      const reply = required(await ask(s, confirm ? '确定弧线' : '讨论', policy + task,
        context(s,prior+text) + '\n【此前讨论·非事实】\n' + prior + '\n【本次玩家消息】\n' + text, confirm));
      if (!confirm) {
        db.discussion.push({role:'user',content:text},{role:'assistant',content:reply});
        return { reply };
      }
      db.arc = route(parseReply(reply));
      db.start = db.lastEvaluatedTurn = last(turns);
      db.signature = signature(turns, db.start);
    };
  }
  register('planningChat', discuss(false));
  register('planningFinalize', discuss(true));
  register('planningEvaluate', async ({ db, s, turns, needsReview, args }) => {
    if (!db.arc) throw Error('请先确定剧情弧线');
    const { evaluation, ...plan } = db.arc;
    const from = needsReview ? Math.min(db.start,last(turns)) : db.lastEvaluatedTurn;
    const added = turns.filter(t => t.seq > from && t.body);
    if (!needsReview && !added.length) return { unchanged:true };
    const focus = String(args.focus || '');
    const prompt = [needsReview ? '正文已变更，丢弃原评估并按当前分支重新判断。\n'+context(s,focus) : variables(s,focus+plan.theme),
      '【原弧线·非事实】'+JSON.stringify(plan), !needsReview && evaluation ? '【上次判断】'+JSON.stringify(evaluation) : '',
      '【待评估正文·user 是玩家意向，assistant 是已写叙事】'+JSON.stringify(added), '【玩家关注点】'+focus].join('\n');
    const raw = required(await ask(s, '手动评估', policy+evaluate, prompt, true));
    db.arc.evaluation = assessment(parseReply(raw), plan.stages.length);
    if (needsReview) db.start = from;
    db.lastEvaluatedTurn = last(turns);
    db.signature = signature(turns, db.lastEvaluatedTurn);
  });
  reg('planningClose', async ({gameId,action}) => {
    if (!['cancel','complete'].includes(action)) throw Error('未知的策划操作');
    const { target, info } = await open(gameId);
    if (info) await fs.deleteFile(target, {version:info.version});
    return { ok:true, deleted:true, action };
  });
}
