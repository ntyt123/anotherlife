import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHarness,clone} from './harness.mjs';

const fmt='anotherlife.director.v1';
const pack=(id='p')=>({id,name:'名',stories:[{id:'s',date:'2032-02-29',title:'节点',sample:'范文',plot:'剧情'}]});
const raw=(id)=>JSON.stringify({format:fmt,packs:[pack(id)]});
const upload=(gameId,version='empty',data=raw())=>({gameId,version,index:0,parts:1,data});
function store(atomic=true) {
  const db={value:{other:'keep'},reads:0,writes:0};
  const save=data=>{db.value=clone(data);db.writes++;};
  db.tavern={async readPluginData(){db.reads++;return clone(db.value)},async savePluginData({data}){save(data)}};
  if(atomic)db.tavern.updatePluginData=async fn=>save(fn(clone(db.value)));
  return db;
}
async function env(t,db){const e=await createHarness({tavern:db.tavern,fetchImpl:async()=>{throw Error('offline')}});t.after(e.cleanup);return e;}

test('客户端/宿主按同一导入协议校验，更新逻辑不接入加载主档或模型函数',()=>{
  const read=f=>readFileSync(new URL('../'+f,import.meta.url),'utf8').replace(/\r\n/g,'\n');
  const client=read('client.js'),host=read('lib/director-notebook.mjs');
  const check=client.slice(client.indexOf('      const notebookFormat ='),client.indexOf('      function noteTimeline(')).replace(/^      /gm,'');
  assert.ok(check.length>2000);assert.ok(host.includes(check));
  assert.doesNotMatch(host,/\b(?:loadState|saveGameData|readGameData|writeJson|turnLog|llm|ask|fetch|console)\b/);
});

for(const atomic of [true,false])test('跨局并发不丢失，每局只接受一个同版本写入，无上次浏览器依赖，重启仍在 · '+(atomic?'原子':'兼容'),async t=>{
  const db=store(atomic),e=await env(t,db);
  assert.equal((await e.call('ping',{gameId:'A'})).directorSync,1);assert.equal(db.reads+db.writes,0);
  const [a,b]=await Promise.all([e.call('directorPut',upload('A')),e.call('directorPut',upload('B','empty',raw('pb')))]);
  assert.ok(a.ok&&b.ok);assert.equal(db.value.other,'keep');assert.equal(db.writes,2);
  const edit={gameId:'A',version:a.version,packId:'p',storyId:'s',value:true};
  const results=await Promise.all([e.call('directorPatch',{...edit,field:'done'}),e.call('directorPatch',{...edit,field:'enabled',value:false})]);
  assert.equal(results.filter(r=>r.ok).length,1);assert.equal(results.filter(r=>r.reason==='conflict').length,1);assert.equal(db.writes,3);
  const again=await env(t,db);assert.equal((await again.call('directorGet',{gameId:'A'})).packs[0].stories[0].done,true);
  assert.equal((await again.call('directorGet',{gameId:'B'})).packs[0].id,'pb');
  const light=await again.call('directorGet',{gameId:'B',version:b.version});assert.equal(light.unchanged,true);assert.equal(light.packs,undefined);
  const remove=await again.call('directorPatch',{gameId:'B',version:b.version,packId:'pb',field:'remove',value:true});
  assert.ok(remove.ok);assert.doesNotMatch(JSON.stringify(db.value),/"pb"/);
  assert.equal((await again.call('directorPut',upload('B'))).reason,'conflict');
  assert.equal((await again.call('directorGet',{gameId:'B'})).packs.length,0);assert.equal(e.requests.length,0);
});

test('上传索引和票据绑定本局，未收齐、跨局冒领、重放和过时提交均不能写入',async t=>{
  const db=store(),e=await env(t,db);const part={...upload('A','empty',raw().slice(0,65)),parts:2};
  const first=await e.call('directorPut',part);assert.ok(first.ok&&first.token);assert.equal(db.writes,0);
  const second={...part,token:first.token,index:1,data:raw().slice(65)};
  for(const invalid of [{gameId:'B'},{index:2},{parts:3},{version:'diff'},{token:'x'}])assert.equal((await e.call('directorPut',{...second,...invalid})).reason,'upload');
  assert.equal(db.writes,0);assert.equal((await e.call('directorGet',{gameId:'A'})).packs.length,0);
  assert.ok((await e.call('directorPut',upload('A','empty',raw('other')))).ok);
  assert.equal((await e.call('directorPut',second)).reason,'conflict');assert.equal((await e.call('directorPut',second)).reason,'upload');
  assert.equal(db.writes,1);assert.equal((await e.call('directorGet',{gameId:'A'})).packs[0].id,'other');
});

test('畸形日期、空包、重复 ID、不安全字段、越界修改和坏库均拒绝，不回显剧情或覆盖',async t=>{
  const db=store(),e=await env(t,db);const a=await e.call('directorPut',upload('A'));
  const before=JSON.stringify(db.value);
  for(const data of [raw().replace('2032','2031'),'{"secret":"private_marker",',raw().replace('"title"','"__proto__"'),JSON.stringify({format:fmt,packs:[]}),JSON.stringify({format:fmt,packs:[pack(),pack()]})]){
    const r=await e.call('directorPut',upload('A',a.version,data));assert.equal(r.reason,'invalid');assert.doesNotMatch(JSON.stringify(r),/private_marker/);
  }
  const base={gameId:'A',version:a.version,packId:'p',storyId:'s',field:'done',value:true};
  for(const invalid of [{field:'__proto__'},{value:1},{packId:'z'},{storyId:undefined},{storyId:'z'},{field:'remove'}])assert.equal((await e.call('directorPatch',{...base,...invalid})).reason,'invalid');
  for(const gameId of [null,'',' ',1,{},' x '])assert.equal((await e.call('directorGet',{gameId})).reason,'invalid');
  assert.equal(JSON.stringify(db.value),before);assert.equal(db.writes,1);
  db.value.directorNotebooksV1=[];assert.equal((await e.call('directorGet',{gameId:'A'})).reason,'storage');
  assert.equal((await e.call('directorPut',upload('A'))).reason,'storage');assert.equal(db.writes,1);
});

test('宿主缺少插件数据接口时停止，不退回本机或官方存档',async t=>{
  const e=await env(t,{});await new Promise(r=>setImmediate(r));const before=[...e.files];
  for(const method of ['directorGet','directorPut','directorPatch'])assert.equal((await e.call(method,upload('A'))).reason,'unsupported');
  assert.deepEqual([...e.files],before);assert.equal(e.requests.length,0);
});

test('宿主拒绝写入时只传安全的分类，不写入本局、泄露错误片段或换存储重试',async t=>{
  const db=store(false);let issue,calls=0;
  db.tavern.savePluginData=async()=>{calls++;throw issue};const e=await env(t,db);
  for(const [code,reason] of [['ENOSPC','space'],['EACCES','permission'],['EPERM','permission'],['UNKNOWN','storage']]){
    issue=Object.assign(Error('private_payload'),{code});const r=await e.call('directorPut',upload('A'));
    assert.deepEqual(clone(r),{ok:false,reason});
  }
  issue=RangeError('插件全局数据超过 256 MiB（按 JSON UTF-8 字节计算）');assert.equal((await e.call('directorPut',upload('A'))).reason,'quota');
  assert.equal(calls,5);assert.equal((await e.call('directorGet',{gameId:'A'})).version,'empty');assert.equal(db.writes,0);
});

test('手记提交等待存储时不阻塞游戏队列，另一笔手记仍经版本校验',async t=>{
  const db=store(false);let release,started;const pause=new Promise(r=>{release=r}),ready=new Promise(r=>{started=r});
  const storeData=db.tavern.savePluginData;db.tavern.savePluginData=async arg=>{started();await pause;return storeData(arg)};
  const e=await env(t,db);const save=e.call('directorPut',upload('A'));await ready;
  let gameDone=false;const game=e.call('importBegin',{gameId:'A'}).then(()=>{gameDone=true});const stale=e.call('directorPut',upload('A'));
  await new Promise(r=>setImmediate(r));const independent=gameDone;
  const reading=await e.call('directorGet',{gameId:'A'});const other=await e.call('directorGet',{gameId:'B'});
  release();await game;assert.equal(reading.reason,'saving');assert.equal(reading.packs,undefined);assert.equal(other.version,'empty');
  assert.ok((await save).ok);assert.equal((await stale).reason,'conflict');assert.equal(db.writes,1);assert.ok(independent);
});
