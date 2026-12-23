import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import * as disk from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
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
  return {fs,first,second,main,saved,close,dir};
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

// 与 Node 的 cwd 不同，虚拟目录只能由宿主定位。targetKey 不是路径。
function mappedFixture(t, directory) {
  const data=fixture(t), {fs,dir}=data, resolve=fs.resolve;
  fs.resolve=async p=>{
    if (p===directory || path.normalize(p)===dir) return {targetKey:'opaque:store',file:dir};
    const file=p.startsWith(directory) ? path.join(dir,p.slice(directory.length)) : p;
    return resolve(file);
  };
  const api={};registerPlanning({fs,directory,reg:(key,fn)=>{api[key]=fn;}});
  return {...data,close:()=>api.planningClose({gameId:'first',action:'cancel'})};
}

test('宿主解析相对目录：以其工作区为准，反向映射为空仍核验同一目标',async t=>{
  const {fs,first,second,main,saved,close}=mappedFixture(t,'store/');
  fs.processPath=target=>target.file;
  fs.processPathFromHostPath=()=>undefined;
  await close();assert.equal(disk.existsSync(first),false);
  assert.equal(disk.readFileSync(second,'utf8'),saved);assert.equal(disk.readFileSync(main,'utf8'),'主档');
});

test('旧服务只提供 fileUrl 时能定位宿主目录，路径包含空格且目标键不透明',async t=>{
  const {fs,first,close}=mappedFixture(t,'旧工作区 模拟/');
  fs.fileUrl=target=>pathToFileURL(target.file).href;
  await close();assert.equal(disk.existsSync(first),false);
});

test('反向映射方法存在但无值：相同绝对目标不再误报需要升级',async t=>{
  const {fs,first,close}=fixture(t);fs.processPathFromHostPath=()=>undefined;
  fs.processPath=target=>target.file;
  await close();assert.equal(disk.existsSync(first),false);
});

test('拒绝相对路径猜测、父目录不符及目标身份变化，提示具体原因',async t=>{
  const {fs,first,second,main,saved,dir,close}=mappedFixture(t,'store/');
  await assert.rejects(close(),/相对目录/);
  fs.processPath=target=>target.file===dir?path.dirname(dir):target.file;
  await assert.rejects(close(),/目录不匹配/);
  fs.processPath=target=>target.file;
  const resolve=fs.resolve;
  fs.resolve=async p=>p===first ? resolve(second) : resolve(p);
  await assert.rejects(close(),/目标不匹配/);
  for(const file of [first,second]) assert.equal(disk.readFileSync(file,'utf8'),saved);
  assert.equal(disk.readFileSync(main,'utf8'),'主档');
});

test('旧宿主无目标键：映射绝对目录后核对两次解析结果，版本对象按值比较',async t=>{
  const alias=path.join(os.tmpdir(),'anotherlife-virtual-alias')+path.sep;
  const {fs,first,second,saved,close}=mappedFixture(t,alias);
  const resolve=fs.resolve;
  fs.resolve=async p=>({file:(await resolve(p)).file});
  fs.processPath=target=>target.file;
  fs.stat=async ({file})=>disk.existsSync(file)?{version:{rev:1}}:undefined;
  await close();assert.equal(disk.existsSync(first),false);
  assert.equal(disk.readFileSync(second,'utf8'),saved);
});

test('旧宿主无目标键也无可核对路径时保留记录',async t=>{
  const {fs,first,saved,close}=fixture(t);const resolve=fs.resolve;
  fs.resolve=async p=>({file:(await resolve(p)).file});
  await assert.rejects(close(),/未能确认同一文件路径/);
  assert.equal(disk.readFileSync(first,'utf8'),saved);
});
