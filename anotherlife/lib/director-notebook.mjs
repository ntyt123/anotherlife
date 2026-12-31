import {createHash, randomUUID} from 'node:crypto';
import {Buffer} from 'node:buffer';
import {createSerialQueue, assertSafeValue} from './runtime-core.mjs';

// 与客户端导入校验同源，tests/director-sync.test.mjs 比对正文，禁止把未知字段存回去。
const notebookFormat = 'anotherlife.director.v1';
function noteTime(value, clock = false) {
  const raw = String(value || '').trim();
  const parts = clock ? raw.match(/(?:^|\D)(\d{1,4})\s*[年./-]\s*(\d{1,2})\s*[月./-]\s*(\d{1,2})(?!\d)(?:[^\d]*?(\d{1,2})[:：](\d{2}))?/)
    : raw.match(/^(\d{4})-(\d{2})(?:-(\d{2})(?:[ T](\d{2}):(\d{2}))?)?$/);
  if (!parts) return null;
  const [,year,month,day,hour,minute] = parts;
  const d = new Date(0);
  d.setUTCFullYear(+year, +month - 1, +(day || 1));
  if (!+year || d.getUTCFullYear() !== +year || d.getUTCMonth() !== +month-1 || d.getUTCDate() !== +(day || 1) || +hour > 23 || +minute > 59) return null;
  d.setUTCHours(+(hour || 0), +(minute || 0));
  const start = d.getTime();
  if (!day) d.setUTCMonth(+month);
  else if (!hour) d.setUTCDate(+day + 1);
  else d.setUTCMinutes(+minute + 1);
  return { start, end:d.getTime() };
}
function notePacks(raw) {
  let parsed;
  try { parsed = JSON.parse(raw.replace(/^\uFEFF/, '')); } catch { throw Error('请导入有效的 UTF-8 JSON 故事包。'); }
  const rows = parsed?.format === notebookFormat ? parsed.packs : [parsed];
  const field = (s,n) => typeof s === 'string' && s.trim() && s.length <= n;
  function valid(row, ids) {
    if (!field(row?.id,96) || ids.has(row.id)) return false;
    ids.add(row.id);
    return true;
  }
  const ids = new Set();
  if (parsed?.format && parsed.format !== notebookFormat) throw Error('不支持的手记格式版本。');
  if (!Array.isArray(rows) || rows.length > 100) throw Error('故事包列表无效或超过 100 个包。');
  return rows.map((p,i) => {
    if (!valid(p,ids) || (p.enabled != null && typeof p.enabled !== 'boolean') || !field(p.name,128) || !Array.isArray(p.stories) || !p.stories.length || p.stories.length > 2000)
      throw Error('第 '+(i+1)+' 个包需要唯一 id、name 和 1～2000 条 stories。');
    const seen = new Set();
    const stories = p.stories.map((s,j) => {
      const prefix = '第 '+(i+1)+' 包第 '+(j+1)+' 条：';
      if (!valid(s,seen) || !field(s.title,160) || !field(s.plot,40000) || !field(s.sample,40000))
        throw Error(prefix+'需唯一 id、标题 title、剧情 plot 和范文 sample，正文各限 4 万字。');
      if (typeof s.date !== 'string' || s.until != null && typeof s.until !== 'string') throw Error(prefix+'日期需为文本。');
      const a = noteTime(s.date), b = noteTime(s.until || s.date);
      if (!field(s.date,16) || (s.until && !field(s.until,16)) || !a || !b || b.end <= a.start)
        throw Error(prefix+'日期范围错误，请用 YYYY-MM、YYYY-MM-DD 或 YYYY-MM-DD HH:mm。');
      if (['enabled','done','folded'].some(k=>s[k] != null && typeof s[k] !== 'boolean')) throw Error(prefix+'开关、折叠和完成标记须为布尔值。');
      return {id:s.id, date:s.date, until:s.until || '', title:s.title, plot:s.plot, sample:s.sample, enabled:s.enabled!==false, done:s.done===true, folded:s.folded===true};
    });
    stories.sort((a,b)=>noteTime(a.date).start-noteTime(b.date).start);
    return {id:p.id, name:p.name, enabled:p.enabled!==false, stories};
  });
}

// 独立的插件数据，不与主档、角色、策划、上下文或模型工具相连。
const limit = 16 * 1024 * 1024;
const slot = 'directorNotebooksV1';
const plain = v => v && typeof v === 'object' && !Array.isArray(v);
const fail = reason => ({ok:false, reason});
const bytes = s => Buffer.byteLength(s,'utf8');

// 只传可操作的分类，绝不把异常原文、路径或手记片段带到客户端或日志。
function storageFailure(err, fallback='storage') {
  if (err?.code==='ENOSPC' || err?.code==='EDQUOT') return fail('space');
  if (['EACCES','EPERM','EROFS'].includes(err?.code)) return fail('permission');
  if (err?.name==='RangeError' && /插件全局数据超过/.test(err.message)) return fail('quota');
  if (err?.message==='当前 Tavern 不支持插件数据') return fail('unsupported');
  return fail(fallback);
}

export function registerDirectorNotebook({ctx, reg, fs, directory}) {
  const uploads = new Map(), committing = new Map(), serial = createSerialQueue();
  const forget = token => { clearTimeout(uploads.get(token)?.timer); uploads.delete(token); };
  ctx.effect(() => () => { for (const token of uploads.keys()) forget(token); });
  function route(name, run) {
    reg(name, async args => {
      const id = args.gameId;
      if (typeof id !== 'string' || !id || id !== id.trim() || id.length > 512) return fail('invalid');
      if (!directory || !['resolve','stat','readText','writeText'].every(m=>typeof fs?.[m]==='function')) return fail('unsupported');
      const key = createHash('sha256').update(JSON.stringify(id)).digest('hex');
      try { return await run(key,args); }
      catch (err) { return storageFailure(err); }
    });
  }
  function open(data, key) {
    if (data !== null && !plain(data)) throw Error('data');
    const all = data?.[slot];
    if (all !== undefined && !plain(all)) throw Error('slot');
    const existing = all?.[key];
    if (existing === undefined) return {version:'empty',packs:[]};
    return checkedBook(existing);
  }
  function checkedBook(existing) {
    if (!plain(existing) || typeof existing.version!=='string' || !existing.version || existing.version==='empty' ||
        existing.version.length>64 || !Array.isArray(existing.packs)) throw Error('book');
    const packs = notePacks(JSON.stringify({format:notebookFormat,packs:existing.packs}));
    return {version:existing.version,packs};
  }
  // 与策划一样，使用服务端工作区内的独立文件。仅确认文件不存在时才查旧库；
  // 旧包留在原处，空局首次写文件也须匹配旧库删除后的版本。绝不在写失败后换库重试。
  async function locate(key) {
    const file = directory + 'anotherlife-director-' + key + '.json';
    let target, info, raw;
    try {
      if ((await fs.lstat?.(file))?.type==='symlink') return fail('fileInvalid');
      target=await fs.resolve(file);
      info=await fs.stat(target);
      if (info!==undefined) {
        if (!info || info.type==='directory' || info.type==='symlink' || info.size>limit+256) return fail('fileInvalid');
        raw=await fs.readText(target);
      }
    } catch (err) { return storageFailure(err,'fileRead'); }
    if (info!==undefined) {
      try {
        const book=assertSafeValue(JSON.parse(raw));
        if (book?.format!==notebookFormat || book.key!==key) return fail('fileInvalid');
        return {book:checkedBook(book),target,info};
      } catch { return fail('fileInvalid'); }
    }
    if (typeof ctx.tavern.readPluginData!=='function') return fail('unsupported');
    const data=await ctx.tavern.readPluginData();
    const book=open(data,key);
    return book.packs.length ? {book,data} : {book,target};
  }
  async function publish({target,info},key,version,packs) {
    const body=JSON.stringify({format:notebookFormat,key,version,packs});
    const intent=info ? {kind:'replaceIfVersion',version:info.version} : {kind:'createIfAbsent'};
    try { await fs.writeText(target,body,intent); }
    catch (err) { return storageFailure(err,'fileWrite'); }
    // 写接口返回不代表本局已可读。直接比对完整内容（含局键和新版本），不经过旧库或缓存。
    try { if (await fs.readText(target)===body) return {ok:true,version}; }
    catch { /* 回读失败也不能重新写入 */ }
    return fail('fileVerify');
  }
  route('directorGet', async (key,args) => {
    // 写回执超时后，读到旧版本（特别是空库）不能据此允许重复导入。
    if (committing.has(key)) return fail('saving');
    const source=await locate(key);
    if (committing.has(key)) return fail('saving');
    if (!source.book) return source;
    const {version,packs}=source.book;
    return {ok:true, version, ...(args.version === version ? {unchanged:true} : {packs})};
  });
  // 尚有包的旧库是全局单文档，保留原有跨局串行及原子更新保护。
  function commit(key, expected, change) {
    const pending = serial(slot, async () => {
      const source=await locate(key);
      if (!source.book) return source;
      if (expected!==source.book.version) return fail('conflict');
      const packs=change(source.book.packs);
      if (!packs) return fail('invalid');
      if (bytes(JSON.stringify({format:notebookFormat,packs}))>limit) return fail('size');
      // 最后一个包移除后只留版本号，拒绝过期设备把旧内容写回来。
      const version=randomUUID();
      if (source.target) return publish(source,key,version,packs);
      let updated=false;
      const update=data=>{
        if (open(data,key).version!==expected) throw fail('conflict');
        updated=true;
        return {...data,[slot]:{...data[slot],[key]:{version,packs}}};
      };
      try {
        if (typeof ctx.tavern.updatePluginData==='function') await ctx.tavern.updatePluginData(update);
        else if (typeof ctx.tavern.savePluginData==='function') await ctx.tavern.savePluginData({data:update(source.data)});
        else return fail('unsupported');
      } catch (err) {
        if (err?.ok===false && err.reason==='conflict') return fail('conflict');
        throw err;
      }
      return updated ? {ok:true,version} : fail('storage');
    });
    committing.set(key,pending);
    return pending.finally(() => { if (committing.get(key)===pending) committing.delete(key); });
  }
  // callHost 请求上限 256 KiB。上传票据只在当前进程短暂存在，齐片且校验通过后才提交。
  route('directorPut', async (key,{version,token,index,parts,data}) => {
    if (typeof version!=='string' || !version || version.length>64 || typeof data!=='string' || !data || data.length>60000 ||
        !Number.isInteger(parts) || parts<1 || parts>1024 || !Number.isInteger(index) || index<0 || index>=parts) return fail('upload');
    if (index===0) {
      if (token || uploads.size>=6) return fail('upload');
      token=randomUUID();
      uploads.set(token,{key,version,parts,chunks:[],size:0});
    }
    const ticket = uploads.get(token);
    if (!ticket || ticket.key!==key || ticket.version!==version || ticket.parts!==parts || ticket.chunks.length!==index) return fail('upload');
    ticket.chunks.push(data);
    ticket.size+=bytes(data);
    if (ticket.size>limit) { forget(token); return fail('size'); }
    if (index+1<parts) {
      clearTimeout(ticket.timer);
      ticket.timer=setTimeout(()=>forget(token),120000);
      ticket.timer.unref?.();
      return {ok:true,token,next:index+1};
    }
    forget(token);
    const raw=ticket.chunks.join('');
    if (bytes(raw)>limit) return fail('size');
    let packs;
    try {
      const input=JSON.parse(raw);
      assertSafeValue(input);
      if (input?.format!==notebookFormat || !input.packs?.length) return fail('invalid');
      packs=notePacks(raw);
    } catch { return fail('invalid'); }
    return commit(key,version,()=>packs);
  });
  // 翻页不请求；勾选只发目标 ID 和布尔值，不重传整本，也不读写行动或策划草稿。
  route('directorPatch', (key,{version,packId,storyId,field,value}) => commit(key,version,packs=>{
    const i=packs.findIndex(p=>p.id===packId);
    if (i<0) return null;
    if (field==='remove' && storyId===undefined && value===true) return packs.filter((_,k)=>k!==i);
    if (typeof value!=='boolean' || !(field==='enabled' || (field==='done' && storyId!==undefined))) return null;
    const target=storyId===undefined ? packs[i] : packs[i].stories.find(s=>s.id===storyId);
    if (!target) return null;
    target[field]=value;
    return packs;
  }));
}
