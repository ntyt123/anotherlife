import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {crc32,deflateRawSync} from 'node:zlib';
import {wordBody} from '../lib/note-documents.mjs';
import {wordPages} from '../lib/note-documents-client.js';
import {createHarness,clone} from './harness.mjs';
import {loadClient} from './client-harness.mjs';

// 只生成临时内存样本，不含真实存档、人物或用户文档。
const gameId='shelf',name='独立故事.docx';
const xml=text=>'<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>'+text+'</w:t></w:r></w:p></w:body></w:document>';
const types='<Types><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>';
function zip(body=xml('未发生的例子'),opts={}) {
  const records=[],directory=[];
  let offset=0;
  for (const [file,value] of [['[Content_Types].xml',types],['word/document.xml',body],...(opts.extra||[])]) {
    const f=Buffer.from(file), bytes=Buffer.from(value), data=opts.store?bytes:deflateRawSync(bytes);
    const header=Buffer.alloc(30),entry=Buffer.alloc(46);
    header.writeUInt32LE(0x04034b50);header.writeUInt16LE(20,4);header.writeUInt16LE(opts.flags||0,6);header.writeUInt16LE(opts.store?0:8,8);
    header.writeUInt32LE(crc32(bytes),14);header.writeUInt32LE(data.length,18);header.writeUInt32LE(bytes.length,22);header.writeUInt16LE(f.length,26);
    entry.writeUInt32LE(0x02014b50);header.copy(entry,6,4,28);entry.writeUInt32LE(offset,42);
    directory.push(entry,f);records.push(header,f,data);offset+=30+f.length+data.length;
  }
  const tail=Buffer.alloc(22);tail.writeUInt32LE(0x06054b50);tail.writeUInt16LE(directory.length/2,8);tail.writeUInt16LE(directory.length/2,10);
  tail.writeUInt32LE(Buffer.concat(directory).length,12);tail.writeUInt32LE(offset,16);
  return Buffer.concat([...records,...directory,tail]);
}
const original=zip(),payload=original.toString('base64');
const put=(arg={})=>({gameId,name,replace:false,version:'empty',parts:1,index:0,data:payload,...arg});
const fileFor=id=>'memory/anotherlife-documents-'+createHash('sha256').update(JSON.stringify(id)).digest('hex')+'.json';
const env=async(t,opt={})=>{const e=await createHarness(opt);t.after(e.cleanup);return e;};

test('本局文档：主档逐字节不变，普通笔记、神谕、快照和导出都不附加任何引用或原件',async t=>{
  const h=await env(t);const s=h.api.defaultState();Object.assign(s,{gameId,phase:'play',_revision:6,transcript:[{role:'assistant',seq:1,body:'场记',diffs:[]}]});h.seed(gameId,s);
  await h.call('notesSave',{gameId,title:'普通笔记',body:'正常文字'});
  const exportPack=async()=>JSON.parse((await h.call('exportSession',{gameId})).json);
  const snapshot=async()=>{const r=await h.call('snapSave',{gameId,name:'快照'});return JSON.parse(h.files.get('memory/simulator-snap-'+gameId+'-'+r.id+'.json'));};
  const clean=({id,at,exportedAt,...rest})=>rest;
  const before=await exportPack(),snap=await snapshot(),files=new Map(h.files),base=h.writes.length;
  assert.equal((await h.call('docShelfList',{gameId})).version,'empty');assert.equal(h.writes.length,base);
  const r=await h.call('docShelfPut',put());assert.ok(r.ok);assert.equal(r.items.length,1);assert.equal(r.items[0].size,original.length);
  assert.deepEqual(h.writes.slice(base),[fileFor(gameId)]);
  for(const [path,raw] of files) assert.equal(h.files.get(path),raw,path);
  const view=await h.call('docShelfRead',{gameId,name,version:r.version});assert.equal(view.xml,xml('未发生的例子'));assert(!view.data);
  assert.equal((await h.call('notesList',{gameId})).items.length,1);
  const titles=await h.api.runOracleTool(s,'list_notes',{},gameId);assert.match(titles,/普通笔记/);assert.doesNotMatch(titles,/独立故事|未发生/);
  const search=await h.api.runOracleTool(s,'search_notes',{query:'未发生'},gameId);assert.match(search,/没出现/);
  const after=await exportPack(),snap2=await snapshot();assert.deepEqual(clean(after),clean(before));assert.deepEqual(clean(snap2),clean(snap));
  assert.equal(Buffer.byteLength(JSON.stringify(after)),Buffer.byteLength(JSON.stringify(before)));
  await h.call('snapRestore',{gameId,id:snap.id});assert.equal((await h.call('docShelfList',{gameId})).version,r.version);
  assert.equal(h.requests.length,0);
});

test('从侧栏首次进入只读目录：新局不创建空笔记，旧局在内存归册，导出不增大',async t=>{
  for (const legacy of [false,true]) {
    const h=await env(t),s=h.api.defaultState();Object.assign(s,{gameId,phase:'play',_revision:1,transcript:[{role:'assistant',seq:1,body:'场记',diffs:[]}]});h.seed(gameId,s);
    const path='memory/simulator-notes-'+gameId+'.json';
    if (legacy) h.files.set(path,JSON.stringify({items:[{id:'a',title:'早期笔记',body:'旧正文'}]}));
    const raw=h.files.get(path),before=await h.call('exportSession',{gameId});
    const client=loadClient((method,args)=>h.handles.get(method)(args));client.render(gameId).functions.initLoaded(s);
    const find=(node,pred)=>Array.isArray(node)?node.map(x=>find(x,pred)).find(Boolean):(!node||typeof node!=='object')?null:pred(node)?node:find(node.kids,pred);
    find(client.render(gameId).tree,n=>n.props?.title==='笔记').props.onClick();
    const view=find(client.render(gameId).tree,n=>n.type?.name==='NotesView');
    const list=await view.props.list();assert.equal(list.items.length,legacy?1:0);if(legacy)assert.equal(list.items[0].bookId,'default');
    assert((await view.props.requestDocument('docShelfPut',put())).ok);
    assert.equal(h.files.get(path),raw);const after=await h.call('exportSession',{gameId});
    assert.equal(Buffer.byteLength(before.json),Buffer.byteLength(after.json));
    assert.deepEqual(JSON.parse(before.json).extras,JSON.parse(after.json).extras);
  }
});

test('目录不传正文，跨局隔离，重建宿主仍能下载相同的 Word 原件',async t=>{
  const h=await env(t), id='甲/../乙';const res=await h.call('docShelfPut',put({gameId:id}));assert.ok(res.ok);
  const file=fileFor(id);assert(h.files.has(file));const h2=await env(t);h2.files.set(file,h.files.get(file));
  const list=await h2.call('docShelfList',{gameId:id});assert.deepEqual(clone(list),clone(res));assert.deepEqual(Object.keys(list.items[0]).sort(),['at','name','size']);
  const read={gameId:id,version:res.version,name,download:true};
  const download=await h2.call('docShelfRead',read);assert.equal(download.data,payload);assert(!download.xml);
  assert.equal((await h2.call('docShelfList',{gameId:'甲____乙'})).items.length,0);
  assert.equal((await h2.call('docShelfRead',{...read,gameId:'甲____乙'})).reason,'conflict');
  assert.equal((await h.call('docShelfList',{gameId:' '})).reason,'invalid');
});

test('同名文件必须显式替换；并行写仅成功一次，删除后旧窗口不能覆盖',async t=>{
  const h=await env(t);const first=await h.call('docShelfPut',put());const version=first.version;
  const changed=zip(xml('替换版本')).toString('base64');
  assert.equal((await h.call('docShelfPut',put({version,data:changed}))).reason,'conflict');
  const update=put({version,data:changed,replace:true});
  const race=await Promise.all([h.call('docShelfPut',update),h.call('docShelfPut',update)]);
  assert.equal(race.filter(x=>x.ok).length,1);assert.equal(race.filter(x=>x.reason==='conflict').length,1);
  const newVersion=race.find(x=>x.ok).version;
  assert.equal((await h.call('docShelfRead',{gameId,name,version:newVersion})).xml,xml('替换版本'));
  assert.equal((await h.call('docShelfRemove',{gameId,name,version})).reason,'conflict');
  const removed=await h.call('docShelfRemove',{gameId,name,version:newVersion});
  assert.equal(removed.items.length,0);assert.notEqual(removed.version,'empty');assert(!h.files.get(fileFor(gameId)).includes(changed));
  assert.equal((await h.call('docShelfPut',put())).reason,'conflict');
});

test('分片票据限制局、文件、版本、顺序和覆盖意向；未收齐或重复提交不落盘',async t=>{
  const h=await env(t);const head=await h.call('docShelfPut',put({parts:2,data:payload.slice(0,76)}));assert.ok(head.token);
  const rest=put({parts:2,index:1,token:head.token,data:payload.slice(76)});
  for(const change of [{gameId:'x'},{replace:true},{name:'新.docx'},{version:'old'},{token:'x'},{parts:3},{index:0}])assert.equal((await h.call('docShelfPut',{...rest,...change})).ok,false);
  assert(!h.files.has(fileFor(gameId)));assert.ok((await h.call('docShelfPut',rest)).ok);
  assert.equal((await h.call('docShelfPut',rest)).reason,'upload');
});

test('只读指定 XML，拒绝损坏、加密、目录穿越、外部实体、宏、超限和伪装输入',async t=>{
  const e=await env(t);const text=xml('演示');assert.equal(wordBody(zip(text,{store:true})),text);
  const damaged=zip(text,{store:true});damaged[damaged.indexOf('演示')]^=1;
  for(const file of [Buffer.from('not-zip'),damaged,zip(text,{flags:1}),zip(text,{extra:[['../x','data']]}),
    zip(text,{extra:[['word/vbaProject.bin','a']]}),zip(text,{extra:[['word/document.xml',text]]}),zip('<!DOCTYPE x>'+text),
    zip(xml('x'.repeat(4194304))),original.subarray(0,-5)]) {
    assert.throws(()=>wordBody(file));assert.equal((await e.call('docShelfPut',put({data:file.toString('base64')}))).reason,'invalid');
  }
  for(const change of [{name:'../a.docx'},{name:'a.docm'},{name:'a\n.docx'},{data:payload+'6'},{data:'a'.repeat(49153)},{parts:121}])assert.equal((await e.call('docShelfPut',put(change))).ok,false);
  assert.throws(()=>wordPages('<!DOCTYPE html>'));assert(!e.files.has(fileFor(gameId)));
});

test('坏目录或内容、错误局键及链接目标阻止写入；失败消息不泄露路径和正文',async t=>{
  const h=await env(t);const saved=await h.call('docShelfPut',put());const path=fileFor(gameId),good=h.files.get(path);
  for(const raw of ['', 'private_path', '{"__proto__":0}',good.replace('"key":"','"key":"x'),good.replace(payload,'Q0ND')]){
    assert.notEqual(raw,good);h.files.set(path,raw);const err=await h.call('docShelfRemove',{gameId,name,version:saved.version});
    assert.equal(err.reason,'damaged');assert.equal(h.files.get(path),raw);assert(!JSON.stringify(err).includes('private_path'));
  }
  const e=await env(t,{writeFailure:p=>p===path?Object.assign(Error('private_path'),{code:'ENOSPC'}):null});
  assert.deepEqual(clone(await e.call('docShelfPut',put())),{ok:false,reason:'space'});
  const fs={resolve:async p=>p,lstat:async p=>p===path?{type:'symlink'}:undefined,stat:async()=>undefined,readText:async()=>'',writeText:async()=>{}};
  assert.equal((await (await env(t,{services:{fs}})).call('docShelfPut',put())).reason,'damaged');
});

test('独立发布采用版本保护，回执前核对落盘，失败不重发',async t=>{
  let body,stale=false;const path=fileFor(gameId),calls=[];
  const fs={resolve:async p=>p,stat:async p=>p===path&&body?{type:'file',version:'disk'}:undefined,
    readText:async p=>p===path&&body?body:'',writeText:async(p,text,intent)=>{if (p===path){calls.push(clone(intent));if (!stale) body=text;}}};
  const e=await env(t,{services:{fs}}),saved=await e.call('docShelfPut',put());assert(saved.ok);stale=true;
  assert.equal((await e.call('docShelfRemove',{gameId,name,version:saved.version})).reason,'verify');
  assert.deepEqual(calls,[{kind:'createIfAbsent'},{kind:'replaceIfVersion',version:'disk'}]);
});

test('客户端旧宿主不发送文档请求，更新后预览与下载分片按局回收，不带游戏基线',async t=>{
  const old=loadClient(async n=>{assert.match(n,/\/ping$/);return {protocol:16};});
  await assert.rejects(old.api.call('docShelfList',{},gameId),/完整重启/);
  const h=await env(t),seen=[];
  const client=loadClient(async (method,args)=>{assert.equal(args.gameId,gameId);assert(!args.reader&&!args.viewBase);seen.push(method);return h.handles.get(method)(args);});
  const body=xml('很长的演示文档'.repeat(6000)),data=zip(body,{store:true}).toString('base64');
  const parts=Math.ceil(data.length/49152);let receipt;
  for(let i=0;i<parts;i++) receipt=await client.api.call('docShelfPut',put({index:i,parts,token:receipt?.token,data:data.slice(i*49152,(i+1)*49152)}),gameId);
  assert(receipt.ok);const args={version:receipt.version,name};
  assert.equal((await client.api.call('docShelfRead',args,gameId)).xml,body);
  assert.equal((await client.api.call('docShelfRead',{...args,download:true},gameId)).data,data);
  assert.equal(seen.filter(n=>n.endsWith('/release-reply')).length,2);assert(!seen.some(n=>n.endsWith('get-state')));assert.equal(h.requests.length,0);
});
