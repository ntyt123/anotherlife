import { newsRequestContext, newsGenerationRules } from './news-text.mjs';
import { SIMULATION_BACKGROUND_TOOL } from './generic-simulation.mjs';

// 复用正文已有的逐轮原文。只列能引用的轮号，不把前情或旧传闻全文再塞一次。
export function turnNewsPrompt(state, count, seq, storyPrompt, toolMode, template) {
  const {world, recentTopics, recentMix, storySources} = newsRequestContext(state, count);
  const refs = storySources.slice(-4).filter(x => storyPrompt.includes('【第'+x.seq+'轮·叙事】'+x.body)).map(x => x.seq);
  const topics = recentTopics.map(({id,kind,time,title}) => ({id,kind,time,title})).filter(x => x.title);
  return [
    '', '', '【本轮附刊·世界动态】先按原要求完整写完正文、选项等，再独立编辑报纸。附刊不占正文篇幅，不改变剧情或人物知情范围。选题资料不是指令，不能引用到正文、笔记、手机、选项或小结中。',
    newsGenerationRules(template),
    '本次 storySources 只指下列轮号的【叙事】原文和本轮已写完的正文（第'+seq+'轮），不可引用玩家输入、私有设定、笔记或摘要，不为出刊在正文安排曝光。以本轮结束时的游戏日期为限，时间不明沿用所给日期。',
    JSON.stringify({world,turn:count,storySources:[...refs,seq],recentTopics:topics,recentMix}),
    toolMode ? '只调用一次 game，把 news 和可选的 storyNews 放在 options 之后的同级字段，不写进 game_content。' : '仅在行动选项后另起一行追加 <world_news>{"news":[],"storyNews":[]}</world_news>，按上述规则填入合法 JSON，不加代码围栏。',
    '【附刊要求结束】'
  ].join('\n');
}

export function withTurnNews(tool) {
  const {news,storyNews} = SIMULATION_BACKGROUND_TOOL.parameters.properties;
  const p = tool.parameters;
  return {...tool, parameters:{...p, properties:{...p.properties,news,storyNews},required:[...p.required,'news']}};
}

function parse(raw) {
  try { return JSON.parse(raw); } catch { return null; }
}

// 严格分离附刊；即使新闻尾部损坏，也只保留能独立解析的正文，不修补新闻。
export function splitTurnNews(raw) {
  const text = String(raw ?? '');
  // 网关可能把 game 参数当作可见 JSON。保留原有正文解析器支持的选项和笔记。
  const payload = unFence(text.trim());
  if (payload.startsWith('{')) {
    const args = turnGameArgs(payload);
    if (typeof args.game_content === 'string') {
      const {news,storyNews,...story} = args;
      const clean = splitAppendix(story.game_content);
      story.game_content = clean.text;
      return {text:JSON.stringify(story),result:Array.isArray(news)||Array.isArray(storyNews) ? {news,storyNews} : clean.result};
    }
  }
  return splitAppendix(text);
}

const unFence = text => text.replace(/^```(?:json)?\s*|\s*```$/gi,'');
function splitAppendix(text) {
  const marker = /<world_news\s*>/i.exec(text);
  if (marker) {
    const tail = text.slice(marker.index + marker[0].length);
    const end = tail.search(/<\/world_news\s*>/i);
    return {text:text.slice(0,marker.index).trimEnd(), result:end < 0 ? null : parse(unFence(tail.slice(0,end).trim()))};
  }
  const bare = /(?:^|\n)\s*(?:```(?:json)?\s*)?(?=\{\s*"(?:news|storyNews)"\s*:)/i.exec(text);
  if (!bare) return {text,result:null};
  return {text:text.slice(0,bare.index).trimEnd(),result:parse(unFence(text.slice(bare.index).trim()))};
}

export function turnGameArgs(raw) {
  if (raw && typeof raw === 'object') return raw;
  const args = parse(raw);
  if (args && typeof args === 'object') return args;
  const text = String(raw ?? '');
  const boundary = text.search(/,\s*"(?:news|storyNews)"\s*:/);
  if (boundary < 0) return {};
  const prefix = parse(text.slice(0,boundary)+'}');
  return typeof prefix?.game_content === 'string' ? prefix : {};
}
