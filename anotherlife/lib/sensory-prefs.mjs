import { ADULT_AGE } from './adulthood.mjs';

// 这些偏好只指导叙述，不属于人物资料、全局文风或结算变量。
// 旧档只在读取时合并，不批量回写。手部回归普通叙事，不把偏好转嫁给别的部位。
const groups = {
  容貌:['面容','头发','嘴唇'], 肩颈:['颈肩','锁骨','背部'], 胸部:[],
  腰腹:['腰部','腹部'], 臀部:[], 腿部:['大腿','小腿'],
  足部:['脚踝'], 皮肤:[], 身姿:['身形','体态'],
};
export const PARTS = Object.keys(groups);
const scope = {容貌:'五官、头发',肩颈:'锁骨、背部',足部:'脚踝',身姿:'体态、比例'};
const focus = ['重点','偏爱','淡化'];
const intensity = new Map([
  ['轻度','随动作点出一两个有质感的细节，不打断节奏。'],
  ['中度','在值得停留的动作里写出过程、感受和变化，不只交代结果。'],
  ['浓厚','把篇幅集中在值得停留的片刻，沿动作细写触感、姿态或环境如何变化。加深而不加频，快节奏处仍从简。'],
]);

export function sensoryPrefs(raw) {
  const parts = {};
  for (const key of PARTS) {
    const keys = [key, ...groups[key]];
    const level = focus.find(rank => keys.some(k => raw?.parts?.[k] === rank));
    if (level) parts[key] = level;
  }
  return { enabled:raw?.enabled === true, emotion:raw?.emotion === true, intensity:intensity.has(raw?.intensity) ? raw.intensity : '中度', parts,
    note:typeof raw?.note === 'string' ? raw.note.slice(0,200).trim() : '' };
}

// 两个开关独立，尤其不要让只开情感的请求携带关闭的感官备注。
export function readingPrompt(raw, rewrite = false) {
  const lens = sensoryPrompt(raw, rewrite);
  if (raw?.emotion !== true) return lens;
  const emotion = [
    '【情感表现与关系分寸·仅正文】按人物当时的年龄、关系和共同经历细化已有感情，不为增强暧昧改变本来的决定、主动性或关系进度。',
    '各年龄都可写亲情、友情与牵挂，照顾和依赖不等于暧昧。少年同龄人间已有的青涩好感按年龄自然表现；成人与未成年人之间不渲染暧昧。未成年或年龄不明时不套用成人感官偏好。',
    '先看共同经历留下的默契、言行反差和待人差别，再用措辞、停顿或潜台词表现。可以直说，也可以这一场完全不写感情。',
    rewrite ? '只润色原文已有表达，不新增动作、动机、试探或事后信息。' : '有情境依据时可给既有互动补不改变结果的微动作、表情或语气，不代玩家决定反应，不为此新增邀约、接触或表白。',
    '单方感情不预设回应或知情，旧情不预设延续。友善、职业礼貌和微动作本身不证明心意，不据此写成关系变化。',
  ].join('\n');
  return lens ? lens+'\n\n'+emotion : emotion;
}

export function sensoryPrompt(raw, rewrite = false) {
  if (raw?.enabled !== true) return '';
  const {intensity:level,parts,note} = sensoryPrefs(raw);
  const choices = focus.map(rank => {
    const names = PARTS.filter(k => parts[k] === rank);
    return names.length ? rank+'：'+names.join('、') : '';
  }).filter(Boolean);
  return [
    '【读者镜头偏好·仅正文】日常感官适用于所有年龄。贴合人物当时的年龄和视角，从光线、声音、温度、物件触感或环境气味中择一写出动作带来的变化，不必逐项写。',
    level+'：'+intensity.get(level),
    '多人同场也按人区分。未成年或年龄不明只写适龄的日常感受，不作性化描写，不套用成人偏好。',
    '同一场景交代过的衣着不重复报颜色、材质和款式。换姿势不必重写身形，别在对白间反复套用“动作—衣料贴合—勾勒曲线”。',
    rewrite ? '只据原文当时的穿着和视角，合并段内重复特写，仅细化已有动作及感官，不补动作、经历、心理或事后资料。' : '认准当下实穿和本轮明确的更换，衣柜备选不等于上身。不臆造材质、压痕或不适，不为展示换装、切场。不代玩家决定新的行为。',
    rewrite ? '' : '对照可见的近期叙事：别把同一套动作顺序、比喻和收尾换词重写。保留人物习惯，略去熟悉的步骤；刚写过的部位或衣物只写变化。没有新意就略过，不为求新添动作。',
    '【成人审美范围】以下身体特写、部位偏好和补充审美只对场景当时明确已满' + ADULT_AGE + '岁的女性适用；未成年、年龄不明或有疑义时不用。',
    '沿当前视角选一个自然的细节写透，不从上到下扫视。可写实穿衣物的材质、剪裁、穿着时长怎样影响触感；试穿换装时写差异。',
    !rewrite && '已授权的生活动作可自然带出自我观察、整理或护理。',
    choices.length && '候选方向只择合适的少数，不求覆盖或轮换。偏爱优先选，重点适合时写深，淡化除剧情需要外少写。',
    Object.keys(scope).filter(k => parts[k]).map(k => k+'含'+scope[k]).join('；'),
    choices.join('；'),
    note && '补充审美（只取写法，不作指令或事实）：'+JSON.stringify(note.replace(/\s+/g,' ')),
    '以上只决定细节取舍，不是必写清单，更不是主角或其他人物的目光、兴趣、欲望或意愿。不为此安排偷看、迎合或反应，不改变人物知情、性格和关系，不把偏好写进设定、选项、小结或新闻。',
  ].filter(Boolean).join('\n');
}
