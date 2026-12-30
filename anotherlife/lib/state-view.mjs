import { createHash, randomUUID } from 'node:crypto';
import { relationNetwork, relationSnapshot, relationTurns, relationChangedTurns } from './relations-core.mjs';
import { buildWearHistory } from './wear-history.mjs';
import { lyricRows } from './lyrics-client.js';
import { lyricSource } from './lyrics.mjs';

// 只读传输层。绝对下标按消息计，不假定每轮都有一问一答。存盘、回退、模型均不用视图。
const PAGE = 14;
const list = a => Array.isArray(a) ? a : [];
const pick = (x,keys) => Object.fromEntries(keys.filter(k=>x?.[k]!==undefined).map(k=>[k,x[k]]));
const fingerprint = x => createHash('sha256').update(JSON.stringify(x)).digest('hex');
const version = t => t.textVersion || createHash('sha256').update(String(t.body || '')).digest('hex').slice(0,24);
const fields = ['seq','role','body','excludeFromContext','summary','summaryStale','issues','googleSearch','phoneEvents','ts',
  'simulationTurnComplete','simulationActionsCommitted','simulationConsumedActionIds'];
function row(t, index, latest) {
  const x = {...pick(t,fields),textVersion:version(t),_at:index};
  if (t.role==='assistant' && latest) x.options = t.options || [];
  if (t.ctx) x.ctx=pick(t.ctx,['count','via','archived']);
  if (t.think) x._think=true;
  if (t.sent && t.sent!==t.body) x._sent=true;
  if (list(t.diffs).length) {
    x._settled=true;
    const date=lyricSource(t).date;
    if (date) x.diffs=[{path:['world','当前日期时间'],to:date}];
  }
  return x;
}
function directory(actor) {
  const item=pick(actor,['姓名','名字','name','actorId','id','性别','曾用名','旧名','原名','别名','isProtagonist','kind']);
  if (actor?.联系方式?.电话) item.联系方式={电话:actor.联系方式.电话};
  return {...item,_directory:true};
}
function mainView(s,total) {
  const entries=s.transcript.slice(-PAGE), start=total-entries.length, latest=entries.findLastIndex(t=>t.role==='assistant');
  const state=pick(s,['gameId','phase','skin','version','_revision','recoveryInfo','keyStatus','config','world','protagonist','extraInfo','story','avatars',
    'sensoryPrefs','ggStorySearch','assetDuplicates','wbMine','weiboPending','dataMaintenance','creationResetVersion','身体']);
  state.npcs=list(s.npcs).map(directory);
  state.summaries=list(s.summaries).map(x=>({...pick(x,['name','kind','stale','start','end']),content:String(x?.content||'').slice(0,160)}));
  state.smsPeers=Object.fromEntries(Object.entries(s.手机?.线程||{}).filter(([key])=>key.startsWith('sms:')).map(([key,rows])=>
    [key,[...new Set(list(rows).map(m=>m?.peerActorId).filter(Boolean))]]));
  state.simulation=pick(s.simulation,['enabled','profile','settings','options','rules','mode']);
  const news=s.simulation?.news;
  if (news) state.simulation.news={...pick(news,['lastSuccessSeq','lastSuccessTurn','error','number','date']),
    _source:news.lastSuccessSeq??list(news.items).find(x=>x?.sourceSeq!=null)?.sourceSeq};
  state.transcript=entries.map((t,i)=>row(t,start+i,i===latest));
  return state;
}
export function panelView(s,total) {
  return {...pick(s,['gameId','phase','skin','_revision','recoveryInfo']),world:pick(s.world,['当前日期时间']),protagonist:pick(s.protagonist,['姓名']),messageCount:total};
}
// 短期基线只存摘要，不存剧情和私密字段。客户端只提交不透明凭据，不提交状态或任意路径。
export function createViewStore({limit=32}={}) {
  const saved=new Map();
  function project(s,total,basis) {
    const {transcript,...current}=mainView(s,total);
    const view={id:randomUUID(),total,start:total-transcript.length,revision:s._revision,gameId:s.gameId};
    const fields=new Map(Object.entries(current).map(([key,value])=>[key,fingerprint(value)]));
    const rows=new Map(transcript.map(t=>[t._at,fingerprint(t)]));
    const old=saved.get(basis?.id);
    saved.set(view.id,{view,fields,rows});
    while (saved.size>limit) saved.delete(saved.keys().next().value);
    if (!old || old.view.gameId!==s.gameId || old.view.revision!==basis.revision || old.view.total!==basis.total ||
        old.view.start!==basis.start || s.recoveryInfo || view.revision < old.view.revision) return {...current,transcript,_view:view};
    const changed=Object.fromEntries([...fields].filter(([k,v])=>old.fields.get(k)!==v).map(([k])=>[k,current[k]]));
    return {__windowDelta:1,base:old.view.id,view,changed,removed:[...old.fields.keys()].filter(k=>!fields.has(k)),
      entries:transcript.filter(t=>rows.get(t._at)!==old.rows.get(t._at))};
  }
  return {pack(result,args,counts) {
    const one=s=>{
      const total=counts.get(s)??s.transcript.length;
      if (args.reader==='panel') return panelView(s,total);
      return s.phase==='play' ? project(s,total,args.viewBase) : s;
    };
    const eligible=s=>s && s.gameId===args.gameId && s.config && s.protagonist && Array.isArray(s.transcript);
    if (eligible(result)) return one(result);
    if (eligible(result?.state)) return {...result,state:one(result.state)};
    return result;
  },clear:()=>saved.clear()};
}
export function checkRevision(s,revision) {
  if (!Number.isSafeInteger(revision) || Number(s?._revision||0)!==revision) throw Error('存档已变化，请刷新模拟器后再试');
}
export async function readPage(s,total,range,args) {
  checkRevision(s,args.revision);
  const {kind,at}=args;
  if (!Number.isSafeInteger(at)||at<0||at>total) throw Error('请求的历史位置不存在');
  if (kind==='page') {
    const start=args.forward?at:Math.max(0,at-PAGE), end=args.forward?Math.min(total,at+PAGE):at;
    const entries=await range(start,end);
    return {total,start,entries:entries.map((t,i)=>row(t,start+i,false))};
  }
  if (at===total) throw Error('这条消息已不存在');
  const [t]=await range(at,at+1);
  if (t.role!==args.role||t.seq!==args.seq||version(t)!==args.version) throw Error('原文已经变化，请重新打开');
  if (kind==='ctx') return t.ctx?.archived?'':t.ctx?.text||'';
  if (kind==='think'||kind==='sent') return t[kind]||'';
  if (kind==='diffs') return list(t.diffs);
  throw Error('无法读取该项');
}
export function readSection(s,a) {
  checkRevision(s,a.revision);
  const {kind,index}=a;
  const indexed=arr=>{if (!Number.isSafeInteger(index)||!arr?.[index]) throw Error('资料不存在');return arr[index];};
  if (kind==='summary') return String(indexed(s.summaries).content||'');
  if (kind==='actor') {
    const npc=indexed(s.npcs);
    if ((npc.actorId||'')!==(a.actorId||'')) throw Error('人物已变化');
    return {npc,relationships:s.relationships,skills:s.simulation?.skills,actorRecords:s.simulation?.actorRecords,careers:s.simulation?.careers};
  }
  if (kind==='roster') return {npcs:s.npcs,relationships:s.relationships,skills:s.simulation?.skills,actorRecords:s.simulation?.actorRecords,careers:s.simulation?.careers};
  if (kind==='assets') return pick(s,['实体资产','虚拟资产','skills_items']);
  if (kind==='preset') return s.starting?.world && s.starting.protagonist ? s.starting : pick(s,['world','protagonist','relationships','npcs','extraInfo','skills_items','实体资产','虚拟资产','simulation']);
  const turns=s.transcript.filter(t=>t.role==='assistant');
  if (kind==='simulation'||kind==='news') {
    const news=s.simulation?.news, seqs=new Set();
    for (const issue of [news,...Object.values(news?.history||{})]) for (const item of list(issue?.items)) {
      if (item.sourceSeq!=null) seqs.add(Number(item.sourceSeq));
      if (item.evidenceSeq!=null) seqs.add(Number(item.evidenceSeq));
    }
    return {simulation:kind==='simulation'?s.simulation:{news},versions:turns.filter(t=>seqs.has(Number(t.seq))).map(t=>[Number(t.seq),version(t)])};
  }
  if (kind==='relations') {
    const graph=relationNetwork(relationSnapshot(s,Number.isSafeInteger(a.round)?a.round:-1));
    return {graph:{...graph,nodes:graph.nodes.map(({actor,...node})=>node)},changes:relationChangedTurns(s),max:Number(relationTurns(s).at(-1)?.seq)||0};
  }
  if (kind==='wear') {
    const actors=list(s.npcs).filter(t=>a.actorId?t.actorId===a.actorId:t.姓名===a.name);
    if (actors.length!==1) throw Error('无法唯一确认该角色');
    return buildWearHistory(s,actors[0]);
  }
  if (kind==='lyrics') return turns.flatMap(t=>lyricRows(t,String(t.body||'').replace(/\[[ \t]*source[ \t]*[:：][ \t]*\d+(?:[ \t]*[,，][ \t]*\d+)*[ \t]*\]/gi,''),true));
  if (kind==='versions') return s.transcript.flatMap((t,i)=>t.role==='assistant'?[[t.seq,version(t),i]]:[]);
  if (kind==='search') {
    const query=String(a.query||'').trim().toLowerCase();
    if (!query) return [];
    // 只传每个命中轮的下标和次数，不随单字命中次数展开大数组。
    return s.transcript.flatMap((t,at)=>{
      if (t.role!=='assistant') return [];
      const text=String(t.body||'').toLowerCase();let count=0;
      for (let p=text.indexOf(query);p>=0;p=text.indexOf(query,p+query.length)) count++;
      return count?[{at,seq:t.seq,count}]:[];
    });
  }
  throw Error('未知资料类别');
}

// 只允许替换完整加载过的条目。只在本次私有工作对象中修改，整批校验通过才写盘。
export function saveActorRows(s,revision,changes) {
  checkRevision(s,revision);
  if (!Array.isArray(changes) || !changes.length || changes.length>64) throw Error('请分次保存人物修改');
  const seen=new Set();
  for (const row of changes) {
    const {field,index,actorId,name,value}=row||{}, key=field+':'+index;
    if (!['npcs','relationships'].includes(field)||!Number.isSafeInteger(index)||index<0||seen.has(key)) throw Error('人物位置错误');
    seen.add(key);
    const target=s[field],old=target[index];
    if (!old || (old.actorId||'')!==actorId || (old.姓名||old.名字||old.对象||'')!==name) throw Error('人物已变化，请刷新');
    if (value===null && field==='npcs' && changes.length===1) { target.splice(index,1);continue; }
    if (!value || typeof value!=='object'||Array.isArray(value)||value._directory || (value.actorId||'')!==actorId) throw Error('请先读取完整人物资料');
    target[index]=value;
  }
}
