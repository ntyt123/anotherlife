import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import * as disk from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { registerPlanning } from '../lib/planning.mjs';

// 只在本测试新建的空目录中创建固定夹具，不使用工作区、环境变量或真实存档路径。
function fixture(t) {
  const root = disk.realpathSync(os.tmpdir());
  const dir = disk.mkdtempSync(path.join(root,'anotherlife-delete-test-'));
  const file = id => path.join(dir, 'anotherlife-planning-'+createHash('sha256').update(id).digest('hex')+'.json');
  const first=file('first'), second=file('second'), main=path.join(dir,'simulator-first.json');
  const allowed = [first,second,main];
  const check = p => {
    assert.equal(path.dirname(dir),root); assert.equal(disk.realpathSync(dir),dir);
    assert.equal(path.dirname(p),dir); assert.ok(allowed.includes(p));
    if(disk.existsSync(p)) assert.equal(disk.realpathSync(p),p);
  };
  t.after(()=>{
    for(const p of allowed) { check(p); if(disk.existsSync(p)) disk.unlinkSync(p); }
    assert.equal(path.dirname(dir),root);assert.equal(disk.realpathSync(dir),dir);disk.rmdirSync(dir);
  });
  const saved=JSON.stringify({discussion:[{role:'user',content:'一个想法'},{role:'assistant',content:'建议'}],arc:null});
  for(const p of allowed){check(p);disk.writeFileSync(p,p===main?'主档':saved,{flag:'wx'});}
  const fs={
    resolve:async p=>{check(p);return {targetKey:'opaque:'+path.basename(p),file:p};},
    stat:async ({file})=>disk.existsSync(file)?{version:'v1',type:'file'}:undefined,
    readText:async({file})=>disk.readFileSync(file,'utf8'),
  };
  const api={};registerPlanning({fs,directory:dir+path.sep,reg:(name,fn)=>{api[name]=fn;}});
  const close=(action='cancel',gameId='first')=>api.planningClose({gameId,action});
  return {fs,first,second,main,saved,close};
}

test('旧宿主没有 deleteFile：取消和完成实际移除对应文件，再次关闭幂等，主档及另一局不变',async t=>{
  const {fs,first,second,main,saved,close}=fixture(t);
  assert.equal(fs.deleteFile,undefined);
  assert.equal((await close()).deleted,true);assert.equal(disk.existsSync(first),false);
  assert.equal(disk.readFileSync(second,'utf8'),saved);assert.equal((await close()).deleted,true);
  fs.processPathFromHostPath=p=>p;
  assert.equal((await close('complete','second')).deleted,true);assert.equal(disk.existsSync(second),false);
  assert.equal(disk.readFileSync(main,'utf8'),'主档');
});

test('旧宿主映射不一致、链接、版本变化或读后内容变化均拒绝删除',async t=>{
  const {fs,first,second,saved,close}=fixture(t);
  fs.processPathFromHostPath=()=>second;await assert.rejects(close(),/无法安全删除/);
  delete fs.processPathFromHostPath;fs.processPath=()=>second;await assert.rejects(close(),/无法安全删除/);
  delete fs.processPath;fs.lstat=async()=>({type:'symlink'});await assert.rejects(close(),/链接/);delete fs.lstat;
  const read=fs.readText;let version='v1';fs.stat=async()=>({type:'file',version});
  fs.readText=async target=>{version='v2';return read(target);};await assert.rejects(close(),/已变化/);
  fs.readText=async()=>saved.replace('一个想法','较旧想法');await assert.rejects(close(),/已变化/);
  for(const p of [first,second])assert.equal(disk.readFileSync(p,'utf8'),saved);
});

test('宿主拥有删除能力：版本保护、权限错误不降级，文件未消失不能报告成功',async t=>{
  const {fs,first,saved,close}=fixture(t);let count=0;
  fs.deleteFile=async(target,guard)=>{count++;assert.equal(target.file,first);assert.equal(guard.version,'v1');throw Error('权限不足');};
  await assert.rejects(close(),/权限不足/);assert.equal(count,1);
  fs.deleteFile=async()=>{};await assert.rejects(close(),/仍存在/);
  assert.equal(disk.readFileSync(first,'utf8'),saved);
});
