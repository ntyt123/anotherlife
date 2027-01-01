import {Buffer} from 'node:buffer';
import {createHash, randomUUID} from 'node:crypto';
import {inflateRawSync, crc32} from 'node:zlib';
import {assertSafeValue, createSerialQueue} from './runtime-core.mjs';

// 仅笔记页显式访问。按局独立于普通笔记、导出附件、历史、快照和模型工具。
const MiB = 1024 ** 2, maxOne = 4 * MiB, maxShelf = 16 * MiB, maxItems = 100;
const format = 'anotherlife.documents.v1';
const hash = value => createHash('sha256').update(value).digest('hex');
const fail = reason => ({ok:false,reason});
const bad = () => { throw Error('invalid document'); };
const validName = value => typeof value==='string' && value.length<=180 && value===value.trim() &&
  !/[\\/:*?"<>|\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/u.test(value) && /^.+\.docx$/i.test(value);

// 只读标准 DOCX 的中央目录和两个指定的 XML。绝不解包到磁盘，不解析外部引用。
export function wordBody(file) {
  if (file.length>maxOne || file.length<22 || file.readUInt32LE(0)!==0x04034b50) bad();
  let end=file.length-22;
  while (end>=Math.max(0,file.length-65557) && (file.readUInt32LE(end)!==0x06054b50 || end+22+file.readUInt16LE(end+20)!==file.length)) end--;
  if (end<Math.max(0,file.length-65557) || file.readUInt32LE(end+4)!==0) bad();
  const count=file.readUInt16LE(end+10), start=file.readUInt32LE(end+16);
  if (!count || count>1024 || file.readUInt16LE(end+8)!==count || start+file.readUInt32LE(end+12)!==end) bad();
  const parts=new Map();
  let p=start, total=0;
  for (let i=0;i<count;i++) {
    if (p+46>end || file.readUInt32LE(p)!==0x02014b50) bad();
    const flags=file.readUInt16LE(p+8), method=file.readUInt16LE(p+10), len=file.readUInt16LE(p+28);
    const name=file.toString('utf8',p+46,p+46+len);
    const offset=file.readUInt32LE(p+42), compressed=file.readUInt32LE(p+20), size=file.readUInt32LE(p+24);
    total+=size;
    if (!len || len>512 || parts.has(name) || /(^\/|\\|:|\0|(?:^|\/)\.\.(?:\/|$)|vbaProject|^word\/(?:activeX|embeddings)\/)/i.test(name) ||
        (flags & 1) || (method!==0 && method!==8) || total>48*MiB || offset+30>start || file.readUInt32LE(offset)!==0x04034b50 ||
        file.readUInt16LE(offset+6)!==flags || file.readUInt16LE(offset+8)!==method || file.readUInt16LE(offset+26)!==len ||
        file.toString('utf8',offset+30,offset+30+len)!==name) bad();
    const from=offset+30+len+file.readUInt16LE(offset+28);
    if (from+compressed>start) bad();
    parts.set(name,{from,size,compressed,method,crc:file.readUInt32LE(p+16)});
    p+=46+len+file.readUInt16LE(p+30)+file.readUInt16LE(p+32);
  }
  if (p!==end) bad();
  function xml(name,max) {
    const part=parts.get(name);
    if (!part || !part.size || part.size>max) bad();
    const data=file.subarray(part.from,part.from+part.compressed);
    const plain=part.method ? inflateRawSync(data,{maxOutputLength:part.size}) : data;
    if (plain.length!==part.size || crc32(plain)!==part.crc) bad();
    const text=new TextDecoder('utf-8',{fatal:true}).decode(plain);
    if (/<!\s*(?:DOCTYPE|ENTITY)|\0/i.test(text)) bad();
    return text;
  }
  const types=xml('[Content_Types].xml',256*1024);
  if (!types.includes('/word/document.xml') || !types.includes('application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml') || /macroEnabled|vbaProject/i.test(types)) bad();
  const body=xml('word/document.xml',4*MiB);
  if (!/<(?:\w+:)?document[\s>]/.test(body) || !/<(?:\w+:)?body[\s>]/.test(body) || !/<\/(?:\w+:)?document\s*>\s*$/.test(body)) bad();
  return body;
}

function decode(data) {
  if (typeof data!=='string' || !data.length || data.length>4*Math.ceil(maxOne/3)) bad();
  const file=Buffer.from(data,'base64');
  if (!file.length || file.length>maxOne || file.toString('base64')!==data) bad();
  return file;
}
const listing=({version,items})=>({ok:true,version,items:items.map(({name,size,at})=>({name,size,at}))});
const storageError=e=>fail(['ENOSPC','EDQUOT'].includes(e?.code)?'space':['EACCES','EPERM','EROFS'].includes(e?.code)?'permission':'storage');

export function registerNoteDocuments({ctx,reg,fs,directory}) {
  const serial=createSerialQueue(), tickets=new Map();
  const drop=token=>{clearTimeout(tickets.get(token)?.timer);tickets.delete(token);};
  ctx.effect(()=>()=>{ for (const token of tickets.keys()) drop(token); });
  function expose(name,run) {
    reg(name,async args=>{
      const id=args.gameId;
      if (typeof id!=='string' || !id || id.length>512 || id!==id.trim()) return fail('invalid');
      if (!directory || !['resolve','stat','readText','writeText'].every(m=>typeof fs?.[m]==='function')) return fail('unsupported');
      const key=hash(JSON.stringify(id));
      try {return await serial(key,()=>run(key,args));} catch(e) {return storageError(e);}
    });
  }
  async function open(key) {
    const path=directory+'anotherlife-documents-'+key+'.json';
    if ((await fs.lstat?.(path))?.type==='symlink') return fail('damaged');
    const target=await fs.resolve(path), info=await fs.stat(target);
    if (info===undefined) return {target,version:'empty',items:[]};
    if (!info || (info.type && info.type!=='file') || info.size>23*MiB) return fail('damaged');
    const text=await fs.readText(target);
    try {
      const shelf=assertSafeValue(JSON.parse(text));
      if (shelf.format!==format || shelf.key!==key || typeof shelf.version!=='string' || !/^[a-f0-9-]{36}$/.test(shelf.version) ||
          !Array.isArray(shelf.items) || shelf.items.length>maxItems) bad();
      const seen=new Set();let bytes=0;
      for (const item of shelf.items) {
        if (!validName(item.name) || seen.has(item.name) || !Number.isSafeInteger(item.at) || item.at<0) bad();
        seen.add(item.name);
        const file=decode(item.data);bytes+=file.length;
        if (file.length!==item.size || bytes>maxShelf || hash(file)!==item.hash) bad();
      }
      return {target,info,version:shelf.version,items:shelf.items};
    } catch {return fail('damaged');}
  }
  async function change(key,{name,version,replace},file) {
    if (!validName(name)) return fail('invalid');
    const shelf=await open(key);
    if (!shelf.items) return shelf;
    if (version!==shelf.version) return fail('conflict');
    const items=shelf.items.filter(x=>x.name!==name), exists=items.length!==shelf.items.length;
    if (file) {
      if (exists!==(replace===true)) return fail('conflict');
      if (items.length>=maxItems || items.reduce((n,x)=>n+x.size,file.length)>maxShelf) return fail('size');
      items.unshift({name,size:file.length,at:Date.now(),hash:hash(file),data:file.toString('base64')});
    } else if (!exists) return fail('conflict');
    // 移除最后一份后仅留空目录版本，旧窗口不能把已删文档传回来。
    const next={format,key,version:randomUUID(),items}, raw=JSON.stringify(next);
    const guard=shelf.info ? {kind:'replaceIfVersion',version:shelf.info.version} : {kind:'createIfAbsent'};
    await fs.writeText(shelf.target,raw,guard);
    if (await fs.readText(shelf.target)!==raw) return fail('verify');
    return listing(next);
  }
  expose('docShelfList',async key=>{
    const shelf=await open(key);return shelf.items?listing(shelf):shelf;
  });
  expose('docShelfRead',async (key,{name,version,download})=>{
    const shelf=await open(key);
    if (!shelf.items) return shelf;
    const item=shelf.items.find(x=>x.name===name);
    if (!item || version!==shelf.version) return fail('conflict');
    if (download===true) return {ok:true,data:item.data};
    try {return {ok:true,xml:wordBody(decode(item.data))};} catch {return fail('preview');}
  });
  expose('docShelfRemove',(key,args)=>change(key,args));
  // ASCII 分片小于 RPC 帧限制。只有最后一片触及文件，任何一步失败均不自动补写。
  expose('docShelfPut',async (key,args)=>{
    const {version,name,index,parts,data,replace}=args;
    let token=args.token;
    if (!validName(name) || typeof replace!=='boolean' || typeof version!=='string' || !version || version.length>64 ||
        !Number.isInteger(index) || !Number.isInteger(parts) || parts<1 || parts>120 || index<0 || index>=parts ||
        typeof data!=='string' || !data.length || data.length>49152 || !/^[A-Za-z0-9+/]+=*$/.test(data)) return fail('invalid');
    if (!index) {
      if (token || tickets.size>=6) return fail('upload');
      token=randomUUID();tickets.set(token,{key,version,name,parts,replace,bytes:0,pieces:[]});
    }
    const ticket=tickets.get(token);
    if (!ticket || ticket.key!==key || ticket.version!==version || ticket.name!==name || ticket.replace!==replace ||
        ticket.parts!==parts || ticket.pieces.length!==index) return fail('upload');
    ticket.bytes+=data.length;
    if (ticket.bytes>4*Math.ceil(maxOne/3)) {drop(token);return fail('size');}
    ticket.pieces.push(data);
    if (index+1<parts) {
      clearTimeout(ticket.timer);ticket.timer=setTimeout(()=>drop(token),120000);ticket.timer.unref?.();
      return {ok:true,next:index+1,token};
    }
    drop(token);
    let file;
    try {file=decode(ticket.pieces.join(''));wordBody(file);} catch {return fail('invalid');}
    return change(key,args,file);
  });
}
