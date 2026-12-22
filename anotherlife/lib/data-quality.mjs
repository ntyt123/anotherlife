import { duplicateActorGroups, isProtagonistEntry, rosterAge, rosterMissing, rosterName, rosterNorm } from './roster-tools.mjs';

const qText = value => String(value == null ? '' : value).trim();
const qObject = value => value != null && typeof value === 'object' && !Array.isArray(value);
const qNumber = value => { if (value == null || value === '') return null; const number = Number(value); return Number.isFinite(number) ? number : null; };
const qName = value => qText(value?.姓名 || value?.名字 || value?.对象 || value?.name);
const qTime = value => {
  const match = qText(value).match(/(\d{4})\D+(\d{1,2})\D+(\d{1,2})(?:\D+(\d{1,2})\D*(\d{1,2})?)?/);
  return match ? Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), Number(match[4] || 0), Number(match[5] || 0)) : null;
};

// 只在手动体检时统计。以还原后的紧凑 JSON 为准，不序列化整本历史，不泄露动态键名或正文。
export function storageBreakdown(raw) {
  const size = v => Buffer.byteLength(JSON.stringify(v) ?? '');
  const modules = { transcript:'历史消息', summaries:'剧情总结', npcs:'人物档案', 手机:'手机', simulation:'模拟系统', protagonist:'主角', relationships:'关系', config:'本局配置' };
  const fields = { diffs:'回退记录', body:'正文与玩家输入', ctx:'上下文记录', options:'行动选项', summary:'逐轮小结' };
  const rows = [], details = Object.fromEntries(Object.values(fields).map(k=>[k,0]));
  const list = Array.isArray(raw.transcript) ? raw.transcript : [];
  let history = 2 + Math.max(0,list.length-1), other = 0, total = 2 + Math.max(0,Object.keys(raw).length-1);
  for (const t of list) {
    history += size(t);
    for (const [key,label] of Object.entries(fields)) if (t?.[key] !== undefined) details[label] += size(t[key]);
  }
  for (const [key,value] of Object.entries(raw)) {
    const bytes = key === 'transcript' && Array.isArray(value) ? history : size(value);
    total += size(key) + 1 + bytes;
    if (Object.hasOwn(modules,key)) rows.push([modules[key],bytes]);
    else other += bytes;
  }
  if (other) rows.push(['其余资料',other]);
  const largest = (a,b) => b[1]-a[1];
  return { total, messages:list.length, rows:rows.sort(largest), history:Object.entries(details).filter(([,n])=>n).sort(largest) };
}

export function buildDataQualityReport(state, { missingAvatars = [] } = {}) {
  const issues = [], counts = new Map(), truncated = new Set();
  let serial = 0;
  const add = (severity, category, title, detail, extra = {}, cap = 30) => {
    const key = category + '|' + title, count = counts.get(key) || 0;
    if (count >= cap) { truncated.add(key); return; }
    counts.set(key, count + 1);
    issues.push({ id: 'q' + (++serial), severity, category, title, detail, ...extra });
  };
  const turns = (Array.isArray(state?.transcript) ? state.transcript : []).filter(turn => turn && typeof turn === 'object');
  const assistants = turns.filter(turn => turn.role === 'assistant');

  for (const turn of assistants) {
    if (!qText(turn.body)) add('error', '存档与历史', '助手轮次缺正文', '第 ' + turn.seq + ' 轮没有可显示正文。', { path: ['transcript', turn.seq, 'body'], seq: turn.seq, action: { tab: 'play' } });
    if (!qText(turn.textVersion)) add('info', '存档与历史', '旧轮次缺版本号', '第 ' + turn.seq + ' 轮未记录 textVersion，旧格式可以保留，但无法精确区分版本。', { path: ['transcript', turn.seq, 'textVersion'], seq: turn.seq, action: { tab: 'play' } });
    for (const diff of Array.isArray(turn.diffs) ? turn.diffs : []) {
      if (diff?._had === true && diff._prev === undefined && diff.from === undefined) add('error', '存档与历史', '差分缺回退依据', '第 ' + turn.seq + ' 轮的 ' + JSON.stringify(diff.path || []) + ' 标记为已有值，但没有旧值。', { path: diff.path || [], seq: turn.seq, action: { tab: 'play' } });
    }
  }
  const summaries = (Array.isArray(state?.summaries) ? state.summaries : []).filter(item => item && !item.stale).map(item=>({start:qNumber(item.start ?? item.from),end:qNumber(item.end ?? item.to)})).filter(item=>item.start!=null && item.end!=null).sort((a, b) => a.start - b.start || b.end - a.end);
  let through = null;
  for (const item of summaries) {
    const first = Number(item.start), last = Number(item.end);
    if (last < first) continue;
    if (through != null && first > through+1) add('review','存档与历史','摘要覆盖存在间隔','第 '+(through+1)+' 至 '+(first-1)+' 轮没有摘要覆盖；需结合正文确认是否有意跳过。',{seq:first,action:{tab:'play'}});
    if (through != null && first <= through) add('info','存档与历史','摘要范围重叠','第 '+first+' 至 '+last+' 轮与早前摘要重叠。前文只跳过被完整覆盖的可用段，历史原件保留。',{seq:first,action:{tab:'play'}});
    through = Math.max(through ?? last,last);
  }

  const world = state?.world || {};
  if (!qText(world.当前日期时间)) add('info', '世界与时间', '当前日期时间缺失', '世界资料没有当前日期时间。', { path: ['world', '当前日期时间'], action: { tab: 'world' } });
  if (!qText(world.当前地点)) add('info', '世界与时间', '当前地点缺失', '世界资料没有当前地点，起始地点不能代替当前所在位置。', { path: ['world', '当前地点'], action: { tab: 'world' } });
  let previousTime = null;
  for (const turn of assistants) {
    const diffs = Array.isArray(turn.diffs) ? turn.diffs : [];
    const scene = diffs.find(diff => Array.isArray(diff.path) && diff.path.join('.') === 'world.叙事时间' && qText(diff.to));
    for (const diff of diffs) {
      if (!Array.isArray(diff.path) || diff.path.join('.') !== 'world.当前日期时间') continue;
      const next = qTime(diff.to);
      if (next != null && previousTime != null && next < previousTime && !scene) add('review', '世界与时间', '主线时间出现倒退', '第 ' + turn.seq + ' 轮时间早于此前记录；可能是回忆或改写，需结合正文核对。', { path: diff.path, seq: turn.seq, action: { tab: 'play' } });
      if (next != null) previousTime = next;
    }
  }

  const hero = state?.protagonist || {}, money = qNumber(hero.金钱), initialMoney = qNumber(state?.starting?.protagonist?.金钱);
  if (money != null && initialMoney != null) {
    let expected = initialMoney, chainBroken = false, moneyChanges = 0;
    for (const turn of assistants) for (const diff of Array.isArray(turn.diffs) ? turn.diffs : []) {
      if (!Array.isArray(diff.path) || diff.path.join('.') !== 'protagonist.金钱') continue;
      const from = qNumber(diff._prev !== undefined ? diff._prev : diff.from), to = qNumber(diff.to);
      if (from != null && from !== expected && !chainBroken) {
        add('review', '财务与经营', '现金历史存在断点', '第 ' + turn.seq + ' 轮账务旧值为 ' + from + '，此前推算为 ' + expected + '；可能是手动调账，不据此自动改余额。', { path: diff.path, seq: turn.seq, action: { tab: 'assets' } });
        chainBroken = true;
      }
      if (to != null) { expected = to; moneyChanges++; }
    }
    if (moneyChanges && expected !== money) add('review', '财务与经营', '当前现金与最后账务记录不同', '最后记录为 ' + expected + '，当前为 ' + money + '；请核对是否存在未入账调整。', { path: ['protagonist', '金钱'], action: { tab: 'assets' } });
  }
  for (const [collection, category] of [['实体资产', '财务与经营'], ['住所', '财务与经营']]) {
    const list = Array.isArray(hero[collection]) ? hero[collection] : [];
    const seen = new Map();
    list.forEach((item, index) => {
      const key = rosterNorm(item?.名称 || item?.名字) + '|' + rosterNorm(item?.位置 || item?.归属 || item?.产权人);
      if (!key.replace(/\|/g, '')) return;
      if (seen.has(key)) add('review', category, collection + '存在同名条目', '「' + qText(item.名称 || item.名字) + '」与另一条记录名称和归属相同，需确认是否为不同资产。', { path: ['protagonist', collection, index], action: { tab: 'assets', key: collection, index } });
      else seen.set(key, index);
    });
  }

  const npcs = Array.isArray(state?.npcs) ? state.npcs : [], relations = Array.isArray(state?.relationships) ? state.relationships : [];
  for (const actor of npcs) if (isProtagonistEntry(actor, state)) add('error', '角色与关系', '列表中存在主角同名卡', '「' + rosterName(actor) + '」已从角色列表隐藏，可人工确认移除误卡。', { actorId: actor.actorId, action: { cleanup: true } });
  for (const rel of relations) if (isProtagonistEntry(rel, state)) add('error', '角色与关系', '关系中存在主角误卡', '「' + rosterName(rel) + '」不会生成角色卡，可人工确认移除。', { action: { cleanup: true } });
  for (const group of duplicateActorGroups(state)) add('review', '角色与关系', '发现严格重复角色候选', group.names.join(' / ') + '；进入合并窗口后逐项确认。', { actorId: group.actorIds[0], action: { merge: true } });
  const relationByName = name => relations.find(rel => rosterNorm(qName(rel)) === rosterNorm(name));
  const sceneDate = world.叙事时间 || world.当前日期时间 || '';
  for (const actor of npcs) {
    const name = rosterName(actor), missing = rosterMissing(actor, relationByName(name));
    const labels = { name: '姓名', identity: '身份', wear: '穿着', relationship: '关系', profile: '基础档案' };
    for (const [key, label] of Object.entries(labels)) if (missing[key]) add('info', '角色与关系', '角色缺' + label, '「' + (name || '未命名') + '」缺少' + label + '。', { actorId: actor.actorId, path: ['npcs', actor.actorId], action: { tab: 'npcs', actorId: actor.actorId } });
    const declared = qNumber(actor.年龄), computed = rosterAge(actor, sceneDate);
    if (actor.生日 && declared != null && computed != null && Math.abs(declared - computed) > 1) add('review', '角色与关系', '生日与年龄不一致', '「' + name + '」按叙事日期计算为 ' + computed + ' 岁，字段记录为 ' + declared + ' 岁。', { actorId: actor.actorId, action: { tab: 'npcs', actorId: actor.actorId } });
  }
  const actorNames = new Set([rosterNorm(hero.姓名), ...npcs.map(actor => rosterNorm(rosterName(actor)))].filter(Boolean));
  for (const rel of relations) {
    const name = rosterNorm(qName(rel));
    if (name && !actorNames.has(name)) add('review', '角色与关系', '关系指向未登记角色', '「' + qName(rel) + '」只有关系记录，没有对应角色卡。', { action: { tab: 'relations' } });
  }

  const owners = [hero, ...npcs];
  for (const owner of owners) {
    const ownerName = qName(owner) || '未命名';
    for (const [slot, value] of Object.entries(qObject(owner.穿着) ? owner.穿着 : {})) {
      if (qText(value?.物品) && !qText(value?.简介)) add('info', '穿着与物品', '衣物缺简介', ownerName + ' 的 ' + slot + '「' + qText(value.物品) + '」缺少简介。', { actorId: owner.actorId, action: { tab: owner === hero ? 'protagonist' : 'npcs', actorId: owner.actorId } });
      if (qText(value?.稀有度) && !['N', 'R', 'SR', 'SSR', 'UR'].includes(qText(value.稀有度).toUpperCase())) add('review', '穿着与物品', '衣物稀有度无法识别', ownerName + ' 的 ' + slot + ' 稀有度为「' + qText(value.稀有度) + '」。', { actorId: owner.actorId });
    }
    const seenItems = new Set();
    for (const item of Array.isArray(owner.物品) ? owner.物品 : []) {
      const name = qText(item?.名称 || item?.名字 || item?.name);
      if (name && seenItems.has(rosterNorm(name))) add('review', '穿着与物品', '角色存在同名物品', ownerName + ' 的「' + name + '」出现多次，需确认是否为不同物品。', { actorId: owner.actorId });
      seenItems.add(rosterNorm(name));
    }
  }

  const knownIds = new Set(npcs.map(actor => qText(actor.actorId)).filter(Boolean));
  for (const [threadId, messages] of Object.entries(state?.手机?.线程 || {})) {
    if (!Array.isArray(messages)) continue;
    const ids = new Set();
    for (const message of messages) {
      if (!qText(message?.id)) add('review', '手机与社交', '消息缺消息编号', threadId + ' 中有一条消息缺少 id。', { action: { tab: 'phone', threadId } });
      else if (ids.has(message.id)) add('error', '手机与社交', '线程内消息编号重复', threadId + ' 中消息 ' + message.id + ' 重复。', { action: { tab: 'phone', threadId } });
      ids.add(message?.id);
      if (!qText(message?.方向)) add('info', '手机与社交', '旧消息缺方向', threadId + ' 中一条旧消息没有收发方向，可保留并人工核对。', { action: { tab: 'phone', threadId } });
      const peer = qText(message?.peerActorId);
      if (peer && !knownIds.has(peer) && peer !== qText(hero.actorId)) add('review', '手机与社交', '消息指向未登记角色', threadId + ' 中 peerActorId=' + peer + ' 没有对应角色。', { action: { tab: 'phone', threadId } });
    }
  }
  for (const [groupId, group] of Object.entries(state?.手机?.群 || {})) for (const member of Array.isArray(group?.成员) ? group.成员 : []) if (!actorNames.has(rosterNorm(member))) add('review', '手机与社交', '群成员未登记', '群「' + qText(group?.群名 || groupId) + '」成员「' + qText(member) + '」没有角色卡。', { action: { tab: 'phone' } });

  for (const missing of missingAvatars) add('error', '资源与附件', '头像文件缺失', '「' + missing.key + '」引用的文件不存在：' + missing.file, { path: ['avatars', missing.key] });
  for (const turn of assistants.slice(-20)) for (const issue of Array.isArray(turn.issues) ? turn.issues : []) {
    const step = qText(issue.step || issue.kind || '变量更新'), why = qText(issue.why || issue.message || issue.error);
    if (!why || (step==='星途' && why.includes('到「星途模拟」页打开开关'))) continue;
    add(step === 'settle' ? 'error' : 'info', '最近结算', '第 ' + turn.seq + ' 轮 · ' + step, why, { path: ['transcript', turn.seq, 'issues'], seq: turn.seq, action: { tab: 'play' } }, 40);
  }

  const summary = { error: 0, review: 0, info: 0 };
  for (const issue of issues) summary[issue.severity]++;
  return { generatedAt: Date.now(), summary, issues, truncated: [...truncated] };
}
