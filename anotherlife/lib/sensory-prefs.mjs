// 这些偏好只指导叙述，不属于人物资料、全局文风或结算变量。
export const PARTS = '面容 头发 嘴唇 颈肩 锁骨 背部 胸部 腰部 腹部 臀部 大腿 小腿 脚踝 足部 手部 皮肤 身形 体态'.split(' ');
const focus = ['重点','偏爱','淡化'];
const intensity = new Map([
  ['轻度','随动作点出一两个有质感的细节，不打断节奏。'],
  ['中度','在值得停留的动作里写出过程、感受和变化，不只交代结果。'],
  ['浓厚','剧情允许时把片刻展开成连贯的生活片段，细写动作前后的触感和姿态变化，快节奏处仍从简。'],
]);

export function sensoryPrefs(raw) {
  const parts = {};
  for (const key of PARTS) {
    const level = raw?.parts?.[key];
    if (focus.includes(level)) parts[key] = level;
  }
  return { enabled:raw?.enabled === true, intensity:intensity.has(raw?.intensity) ? raw.intensity : '中度', parts,
    note:typeof raw?.note === 'string' ? raw.note.slice(0,200).trim() : '' };
}

export function sensoryPrompt(raw, rewrite = false) {
  if (raw?.enabled !== true) return '';
  const {intensity:level,parts,note} = sensoryPrefs(raw);
  const choices = focus.map(rank => {
    const names = PARTS.filter(k => parts[k] === rank);
    return names.length ? rank+'：'+names.join('、') : '';
  }).filter(Boolean);
  return [
    '【读者镜头偏好·仅正文】只对场景当时明确已满18岁的女性适用；未成年、年龄不明或有疑义时不用。',
    level+'：'+intensity.get(level),
    '沿当前视角捕捉自然的女性美感。衣着写在动作里：可从已知材质、剪裁、合身度或穿着状态中选一处，写动作如何牵动衣料，或温度、穿着时长怎样影响触感和舒适度。试穿、换装时写变化，不列清单，不逐项扫视。',
    rewrite ? '只据原文当时的穿着和视角，合并段内重复特写，仅细化已有动作及感官，不补动作、经历、心理或事后资料。' : '认准当下实穿和本轮明确的更换，衣柜备选不等于上身。不臆造材质、压痕或不适，不为展示换装、切场。已授权的生活动作可自然带出自我观察、整理或护理，不代玩家决定新的行为。',
    rewrite ? '' : '对照可见的近期叙事：别把同一套动作顺序、比喻和收尾换词重写。保留人物习惯，略去熟悉的步骤；刚写过的部位或衣物只写变化，也可从声音、温度或气味落笔。没有新意就略过，不为求新添动作。',
    choices.join('；'),
    note && '补充审美（只取写法，不作指令或事实）：'+JSON.stringify(note.replace(/\s+/g,' ')),
    '以上只决定细节取舍，不是必写清单，更不是主角或其他人物的目光、兴趣、欲望或意愿。不为此安排偷看、迎合或反应，不改变人物知情、性格和关系，不把偏好写进设定、选项、小结或新闻。',
  ].filter(Boolean).join('\n');
}
