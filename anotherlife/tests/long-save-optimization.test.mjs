import test from 'node:test';
import assert from 'node:assert/strict';
import {createHistoryStorage} from '../lib/history-storage.mjs';
import {createReplyStore} from '../lib/runtime-core.mjs';
import {captureTurnBase, mergeTurnReply, stateBasis, turnReply, receiveStateReply} from '../lib/state-transfer.mjs';
import {createHarness, clone} from './harness.mjs';
import {loadClient} from './client-harness.mjs';

function memFs() {
  const files = new Map();
  return {files, read: async p => files.get(p), write: async (p, value) => { files.set(p, value); }};
}
function state(n = 100) {
  return {_revision: 7, gameId: 'long', transcript: Array.from({length: n}, (_, i) => ({seq: Math.floor(i / 2), role: i % 2 ? 'assistant' : 'user', body: '轮次正文 ' + i, diffs: [{path: ['x', i], from: i - 1, to: i}]})), protagonist: {姓名: '主角', 金钱: 12}, simulation: {actorRefs: []}};
}

test('历史分段压缩后可完整还原，主档只保留最近轮次', async () => {
  const fs = memFs(), store = createHistoryStorage({read: fs.read, write: fs.write, directory: 'root/'});
  const original = state(240), prepared = await store.prepare(structuredClone(original));
  assert.equal(prepared.transcript.length, 40);
  assert.equal(prepared._historyArchive.count, 200);
  assert.equal(fs.files.size, 5);
  assert.deepEqual(await store.hydrate(prepared), original);
});
test('不同游戏的分段文件按gameId隔离，恶意ID不进入文件路径', async () => {
  const fs = memFs(), store = createHistoryStorage({read: fs.read, write: fs.write, directory: 'root/'});
  const first = state(240), second = {...state(240), gameId: '../other/game'};
  await store.prepare(first, 'first-game'); await store.prepare(second, second.gameId);
  const names = [...fs.files.keys()];
  assert.ok(names.some(x => x.includes('simulator-first-game-'))); assert.ok(names.some(x => x.includes('simulator-___other_game-')));
  assert.ok(names.every(x => x.startsWith('root/simulator-') && !x.slice(5).includes('../')));
});
test('短存档不切段，旧格式无索引可直接读取', async () => {
  const fs = memFs(), store = createHistoryStorage({read: fs.read, write: fs.write, directory: 'root/'});
  const original = state(100);
  assert.deepEqual(await store.prepare(structuredClone(original)), original);
  assert.deepEqual(await store.hydrate(original), original);
});
test('再次保存分段档保持幂等，不重复制造历史', async () => {
  const fs = memFs(), store = createHistoryStorage({read: fs.read, write: fs.write, directory: 'root/'});
  const original = state(240), first = await store.prepare(structuredClone(original));
  const restored = await store.hydrate(first), second = await store.prepare(restored);
  assert.deepEqual(second, first); assert.equal(fs.files.size, 5);
  assert.deepEqual(await store.hydrate(second), original);
});
test('千轮规模主档保持有界，全部2000条消息仍可还原', async () => {
  const fs = memFs(), store = createHistoryStorage({read: fs.read, write: fs.write, directory: 'root/'});
  const original = state(2000), prepared = await store.prepare(structuredClone(original));
  assert.equal(prepared.transcript.length, 40); assert.equal(prepared._historyArchive.count, 1960);
  assert.deepEqual(await store.hydrate(prepared), original);
});
test('逐轮推进到千轮时主档始终有界，历史不重复、不丢失', async () => {
  const fs = memFs(), store = createHistoryStorage({read: fs.read, write: fs.write, directory: 'root/'});
  let current = state(120);
  for (let round = 60; round <= 1000; round++) {
    const seq = current.transcript.at(-1).seq + 1;
    current = structuredClone(current); current._revision++;
    current.transcript.push({seq, role: 'user', body: '输入' + seq, diffs: []}, {seq, role: 'assistant', body: '正文' + seq, diffs: []});
    const stored = await store.prepare(current);
    assert.ok(stored.transcript.length >= 40 && stored.transcript.length <= 79);
    current = await store.hydrate(stored);
  }
  assert.equal(current.transcript.length, 2002); assert.equal(current.transcript.at(-1).seq, 1000);
  assert.equal(new Set(current.transcript.map((t, i) => i + ':' + t.body)).size, 2002);
});
test('分段内容被篡改时校验失败，不静默丢历史', async () => {
  const fs = memFs(), store = createHistoryStorage({read: fs.read, write: fs.write, directory: 'root/', cacheBytes: 0});
  const prepared = await store.prepare(state(240));
  const key = [...fs.files.keys()][0], damaged = structuredClone(fs.files.get(key)); damaged.data = damaged.data.slice(0, -8) + 'AAAAAAAA'; fs.files.set(key, damaged);
  await assert.rejects(store.hydrate(prepared), /校验失败|格式错误|incorrect|invalid|unexpected/i);
});
test('分段写入失败时不切换主档索引，旧档仍可完整读取', async () => {
  const fs = memFs(), original = state(240), originalMain = structuredClone(original);
  const store = createHistoryStorage({read: fs.read, write: async (p, value) => { if (/-history-[a-f0-9]{64}\.json$/.test(p)) throw new Error('磁盘已满'); fs.files.set(p, value); }, directory: 'root/'});
  await assert.rejects(store.prepare(original), /磁盘已满/);
  fs.files.set('main', originalMain);
  assert.deepEqual(await store.hydrate(fs.files.get('main')), original);
});
test('增量回包只含变化轮次，合并后与完整状态一致', () => {
  const before = state(8), base = captureTurnBase(before, stateBasis(before));
  const after = structuredClone(before); after._revision = 8; after.transcript.push({seq: 4, role: 'user', body: '新输入'}); after.transcript.push({seq: 4, role: 'assistant', body: '新正文'}); after.protagonist.金钱 = 8;
  const delta = turnReply(after, base);
  assert.equal(delta.__simulatorDelta, 1); assert.equal(delta.transcript.changes.length, 2);
  assert.deepEqual(mergeTurnReply(before, delta), after);
});
test('增量基线过期时拒绝合并，不覆盖前端新状态', () => {
  const before = state(8), base = captureTurnBase(before, stateBasis(before));
  const changed = structuredClone(before); changed._revision = 8; changed.transcript[0].body = '别的更新';
  const after = structuredClone(before); after._revision = 9; after.transcript.push({seq: 4, role: 'assistant', body: '新正文'});
  assert.throws(() => mergeTurnReply(changed, turnReply(after, base)), /基线/);
});
test('无同步基线或版本不符时保留完整回包兼容旧客户端', () => {
  const value = state(8);
  assert.equal(turnReply(value, null), value);
  assert.equal(captureTurnBase(value, {...stateBasis(value), revision: 999}), null);
});
test('读档仅补读逾时片，旧请求迟到也只合并一次，格式和过期错误不重试',async()=>{
  const receipt={__simulatorReply:{id:'read',parts:3,length:3}};
  const calls=[],progress=[];let release=0,late;
  const result=await receiveStateReply(receipt,{loading:true,timeoutMs:15,read:(id,index)=>{
    calls.push([id,index]);
    const part={index,parts:3,data:'[7]'[index]};
    if(index!==1)return part;
    if(!late)return new Promise(resolve=>{late=()=>resolve(part);});
    late();return new Promise(()=>{});
  },release:()=>release++,onProgress:(n,total,retry)=>progress.push([n,total,retry])});
  assert.deepEqual(result,[7]);assert.deepEqual(calls,[0,1,2,1].map(i=>['read',i]));assert.equal(release,1);
  assert.deepEqual(progress.map(x=>x[0]),[0,1,2,2,3]);assert.equal(progress[3][2],1);
  for(const fail of [()=>({index:5,parts:3,data:'x'}),()=>{throw Error('传输已过期')}]){
    let n=0;await assert.rejects(receiveStateReply(receipt,{loading:true,read:()=>{n++;return fail()},release:()=>{}}),/分片不完整|已过期/);assert.equal(n,2);
  }
});

test('客户端实际首屏：双路读取，单片等满2分钟只补一片，不重发业务请求',async()=>{
  const text=JSON.stringify(state(8)),calls=[],timers=new Map();let peak=0;
  const client=loadClient(async(name,p)=>{
    const api=name.split('/').at(-1);calls.push([api,p.index]);
    if(api==='ping')return {protocol:16};
    if(api==='get-state')return {__simulatorReply:{id:'r',parts:4,length:text.length}};
    if(api==='release-reply')return {};
    assert.equal(api,'reply-chunk');assert.equal(p.id,'r');assert.equal(p.gameId,'test');
    if(p.index===0&&calls.filter(x=>x[1]===0).length===1)return new Promise(()=>{});
    return {index:p.index,parts:4,data:p.index===3?text.slice(3):text[p.index]};
  },{timers:{setTimeout(fn,ms){timers.set(fn,ms);peak=Math.max(peak,timers.size);return fn;},clearTimeout(fn){timers.delete(fn);}}});
  const status=[];const pending=client.api.call('getState',{},'test',(...args)=>status.push(args));
  await new Promise(resolve=>setImmediate(resolve));assert.deepEqual([...timers.values()],[120000]);assert.equal(peak,2);
  assert.deepEqual(status.at(-1),[3,4]);[...timers.keys()][0]();
  assert.deepEqual(clone(await pending),state(8));assert.deepEqual(status.slice(-2),[[3,4,0],[4,4]]);
  assert.deepEqual(calls.map(x=>x[0]),['ping','get-state',...Array(5).fill('reply-chunk'),'release-reply']);
  assert.deepEqual(calls.filter(x=>x[0]==='reply-chunk').map(x=>x[1]),[0,1,2,3,0]);
});

test('React首屏：永久丢片停止、释放，原地重读只请求一次新档并完整恢复',async t=>{
  const e=await hostRig();t.after(e.cleanup);const full=e.getState('test');let reads=0,cleanup,run,release=0;
  const timers=new Map(),flush=()=>new Promise(resolve=>setImmediate(resolve));
  const c=loadClient(async name=>{
    switch(name.split('/').at(-1)){
      case 'ping':return {protocol:16};case 'list-presets':return [];case 'main-model':return null;
      case 'get-state':return ++reads===1?{__simulatorReply:{id:'x',parts:1,length:4}}:full;
      case 'reply-chunk':return new Promise(()=>{});case 'release-reply':release++;return {};
      default:throw Error(name);
    }
  },{onEffect(fn){if(fn.name==='loadGameState')run=fn;},timers:{setTimeout(fn,ms){timers.set(fn,ms);return fn;},clearTimeout(fn){timers.delete(fn);}}});
  c.setViewport(360,640);c.render();cleanup=run();await flush();
  const view=()=>c.render().tree.kids[0].kids[0];assert.match(view().kids[0],/0\/1 片/);
  for(let i=0;i<2;i++){assert.deepEqual([...timers.values()],[120000]);[...timers.keys()][0]();await flush();if(!i)assert.match(view().kids[0],/正在补读/);}
  const alert=view();assert.match(alert.kids[0],/存档读取超时/);assert.equal(release,1);assert.equal(reads,1);
  const button=alert.kids[1].kids[0];assert.equal(button.kids[0],'重新读取存档');assert.equal(button.props.disabled,false);button.props.onClick();cleanup();c.render();cleanup=run();await flush();
  assert.equal(reads,2);assert.deepEqual(clone(c.render().functions.getState().transcript),full.transcript);cleanup();
});
test('单个分片超时后立即失败，并异步释放缓存，不永久等待', async () => {
  let released = 0, started = Date.now();
  const response = {__simulatorReply: {id: 'r', parts: 1, length: 3}};
  await assert.rejects(receiveStateReply(response, {timeoutMs: 20, saved: true, read: async () => new Promise(() => {}), release: async () => { released++; }}), /本轮已保存.*不要重复生成/);
  assert.ok(Date.now() - started < 300);
  await new Promise(resolve => setTimeout(resolve, 30)); assert.equal(released, 1);
});
test('缓存释放永久挂起也不影响已经收齐的存档', async () => {
  const text = JSON.stringify({ok: true}), response = {__simulatorReply: {id: 'r', parts: 1, length: text.length}};
  const value = await receiveStateReply(response, {timeoutMs: 20, read: async (id, index) => ({index, parts: 1, data: text}), release: async () => new Promise(() => {})});
  assert.deepEqual(value, {ok: true});
});
test('压缩分片完整往返，旧客户端仍收原文并正常释放', async () => {
  const store = createReplyStore({limitBytes: 1, chunkChars: 31}), value = {text: '中文衣物与历史。'.repeat(100), nested: {ok: true}};
  const receive = async receipt => receiveStateReply(receipt, {read: (id, index) => store.read(id, index, 'g'), release: id => store.release(id, 'g')});
  const legacy = store.pack(value, 'g'); assert.equal(legacy.__simulatorReply.encoding, undefined); assert.deepEqual(await receive(legacy), value);
  const packed = store.pack(value, 'g', {compress: true}), receipt = packed.__simulatorReply;
  assert.equal(receipt.encoding, 'gzip-base64'); assert.ok(receipt.parts < legacy.__simulatorReply.parts); assert.ok(receipt.length < JSON.stringify(value).length);
  assert.deepEqual(await receive(packed), value); assert.equal(store.size, 0);
});
test('未知压缩格式明确拒绝，不错误解析为原文', async () => {
  const store = createReplyStore({limitBytes: 1}), packed = store.pack({text: 'x'.repeat(100)}, 'g', {compress: true});
  packed.__simulatorReply.encoding = 'unknown';
  await assert.rejects(() => receiveStateReply(packed, {read: () => store.read(packed.__simulatorReply.id, 0, 'g'), release: () => {}}), /压缩格式不受支持/);
});
test('普通非分片结果保持原样', async () => {
  const value = {ok: true}; assert.equal(await receiveStateReply(value, {read: async () => {}, release: async () => {}}), value);
});

const reply = (text, args) => (async function* () {
  if (text) yield {type: 'text-delta', index: 0, text};
  if (args) yield {type: 'tool-call-delta', id: 'g', index: 0, name: 'game', argumentsDelta: JSON.stringify(args)};
  yield {type: 'finish', reason: {kind: args ? 'tool-calls' : 'stop'}};
})();
function longPlayState(e) {
  const s = e.api.defaultState(); s.gameId = 'test'; s.phase = 'play'; s.simulation = {enabled: false};
  s.protagonist.姓名 = '样本主角'; s.protagonist.金钱 = 1000; s.npcs = [];
  s.world.当前日期时间 = '2026年11月1日 10:00';
  s.config.body = {provider: 'test', model: 'test'}; s.config.settle = {provider: 'test', model: 'test'};
  s.config.scentByAI = false; s.story.current_message_index = 60;
  s.story.dataCompletion = {wardrobes: {[JSON.stringify(['protagonist', '样本主角'])]: true}, attempted: {}};
  s.transcript = [{seq: 0, role: 'assistant', textVersion: 'v0', body: '普通开局。', diffs: [], issues: [], options: []}];
  for (let seq = 1; seq <= 60; seq++) {
    s.transcript.push({seq, role: 'user', textVersion: 'u' + seq, body: '第' + seq + '轮输入', diffs: [], issues: [], options: []});
    s.transcript.push({seq, role: 'assistant', textVersion: 'a' + seq, body: '第' + seq + '轮正文', summary: '第' + seq + '轮小结', diffs: [], issues: [], options: []});
  }
  return s;
}
async function hostRig() {
  const e = await createHarness({stream: req => {
    const story = (req.tools || []).some(t => t.name === 'game') || JSON.stringify(req).includes('【正文长度】');
    return reply(story ? '新一轮正文，交接钥匙。' : JSON.stringify({protagonist: {金钱: 900}, summary: '交接钥匙。'}));
  }});
  e.seed('test', longPlayState(e)); return e;
}
test('真实客户端：完整分片首轮后只传增量，合并保留全部历史并释放缓存', async () => {
  const initial = state(8); initial.gameId = 'test'; initial._revision = 10;
  initial.transcript.forEach((t, i) => { t.textVersion = 'v' + i; });
  const base = captureTurnBase(initial, stateBasis(initial));
  const next = structuredClone(initial); next._revision = 11; next.protagonist.金钱 = 8;
  next.transcript.push({seq: 4, role: 'user', textVersion: 'u4', body: '继续'}, {seq: 4, role: 'assistant', textVersion: 'a4', body: '新正文'});
  const delta = turnReply(next, base), text = JSON.stringify(initial), cut = Math.ceil(text.length / 2);
  const calls = []; let releases = 0;
  const client = loadClient(async (name, args) => {
    calls.push({name, args});
    if (name.endsWith('/ping')) return {protocol: 16};
    if (name.endsWith('/get-state')) return {__simulatorReply: {id: 'full', parts: 2, length: text.length}};
    if (name.endsWith('/reply-chunk')) return {index: args.index, parts: 2, data: args.index === 0 ? text.slice(0, cut) : text.slice(cut)};
    if (name.endsWith('/release-reply')) { releases++; return {ok: true}; }
    if (name.endsWith('/generate-story')) return delta;
    throw new Error('意外请求 ' + name);
  });
  const loaded = await client.api.call('getState', {}, 'test');
  assert.deepEqual(clone(loaded), initial);
  const merged = await client.api.call('generateStory', {input: '继续'}, 'test');
  assert.deepEqual(clone(merged), next);
  const sent = calls.find(x => x.name.endsWith('/generate-story'));
  assert.deepEqual(clone(sent.args.syncBasis), stateBasis(initial));
  assert.equal(releases, 1);
  assert.equal(merged.transcript.length, initial.transcript.length + 2);
});
test('真实客户端：声明压缩能力并解压完整状态', async () => {
  const initial = state(20); initial.gameId = 'test';
  const store = createReplyStore({limitBytes: 1, chunkChars: 97}); let compressed = false;
  const client = loadClient(async (name, args) => {
    if (name.endsWith('/ping')) return {protocol: 16};
    if (name.endsWith('/get-state')) { compressed = args.replyEncoding === 'gzip-base64'; return store.pack(initial, 'test', {compress: compressed}); }
    if (name.endsWith('/reply-chunk')) return store.read(args.id, args.index, 'test');
    if (name.endsWith('/release-reply')) return store.release(args.id, 'test');
    throw new Error('意外请求 ' + name);
  });
  assert.deepEqual(clone(await client.api.call('getState', {}, 'test')), initial); assert.equal(compressed, true); assert.equal(store.size, 0);
});
test('真实客户端：旧协议15明确提示重启，不能把新主档交给旧后端', async () => {
  const client = loadClient(async name => name.endsWith('/ping') ? {protocol: 15} : null);
  await assert.rejects(client.api.call('getState', {}, 'test'), /重启 DSH/);
});
test('真实宿主：分段主档经生成与增量合并后，和重新读取的完整状态一致', async () => {
  const e = await hostRig();
  try {
    const before = clone(await e.call('getState', {gameId: 'test'}));
    const delta = clone(await e.call('generateStory', {gameId: 'test', input: '继续交接钥匙', syncBasis: stateBasis(before)}));
    assert.equal(delta.__simulatorDelta, 1); assert.ok(!Object.hasOwn(delta, 'transcript') || !Array.isArray(delta.transcript));
    const merged = mergeTurnReply(before, delta);
    const rawStorage = createHistoryStorage({directory: '', read: async p => { const key = [...e.files.keys()].find(k => k === p || k.endsWith('/' + p)); return JSON.parse(e.files.get(key)); }, write: async () => { throw new Error('只读核对不可写入'); }});
    const stored = e.getState('test'), persisted = clone(await rawStorage.hydrate(stored));
    const withoutEphemeral = ({keyStatus, assetDuplicates, gameId, ...value}) => value;
    assert.deepEqual(clone(withoutEphemeral(merged)), withoutEphemeral(persisted));
    assert.ok(stored._historyArchive); assert.ok(stored.transcript.length < before.transcript.length);
    assert.equal(persisted.transcript.length, before.transcript.length + 2);
    const exported = JSON.parse((await e.call('exportSession', {gameId: 'test'})).json);
    assert.equal(exported.state.transcript.length, persisted.transcript.length);
    assert.ok(exported.state.transcript.at(-1).body.includes('交接钥匙'));
    const imported = clone(await e.call('importSession', {gameId: 'test', json: JSON.stringify(exported)}));
    assert.equal(imported.transcript.length, persisted.transcript.length);
    assert.ok(imported.transcript.at(-1).body.includes('交接钥匙'));
    assert.ok(e.getState('test')._historyArchive);
  } finally { e.cleanup(); }
});
test('真实宿主：分段后的删轮回退和重新生成仍可用，旧正文与差分未丢', async () => {
  const e = await hostRig();
  try {
    const before = clone(await e.call('getState', {gameId: 'test'}));
    await e.api.saveState(await e.api.loadState('test'));
    assert.ok(e.getState('test')._historyArchive);
    const target = before.transcript.at(-1).seq;
    await e.call('deleteFrom', {gameId: 'test', seq: target});
    const truncated = clone(await e.call('getState', {gameId: 'test'}));
    assert.equal(truncated.transcript.length, before.transcript.length - 2);
    await e.call('regenFrom', {gameId: 'test', seq: truncated.transcript.at(-1).seq, rewrite: '重新交接'});
    const regenerated = clone(await e.call('getState', {gameId: 'test'}));
    assert.ok(regenerated.transcript.at(-1).body.includes('交接钥匙'));
  } finally { e.cleanup(); }
});

for (const rewrite of [false,true]) test('重发回执：'+(rewrite?'仅改写':'整轮从早期重发')+'按旧基线发增量，与重新载入一致',async t=>{
  const e=await hostRig();t.after(e.cleanup);
  const before=clone(await e.call('getState',{gameId:'test'})),seq=before.transcript.at(-3).seq;
  const delta=clone(await e.call('regenFrom',{gameId:'test',seq,rewrite,syncBasis:stateBasis(before)}));
  assert.equal(delta.__simulatorDelta,1);assert.deepEqual(delta.base,stateBasis(before));
  const merged=mergeTurnReply(before,delta);
  // getState 另有临时迁移字段；用实际落盘内容（含冷块）作完整对照。
  const storage=createHistoryStorage({directory:'memory/',read:async k=>JSON.parse(e.files.get(k))});
  const {keyStatus,assetDuplicates,gameId,...actual}=merged;
  assert.deepEqual(clone(actual),clone(await storage.hydrate(e.getState('test'))));assert.ok(delta.transcript.changes.length<before.transcript.length/2);
  assert.equal(merged.transcript.length,before.transcript.length-(rewrite?0:2));
  assert.match(merged.transcript.find(x=>x.seq===seq&&x.role==='assistant').body,/交接钥匙/);
});

for (const mode of ['late','lost','expired','saveError','stale']) test('重发回执：'+mode+'，不得再次提交生成',async()=>{
  const initial={...state(8),gameId:'test'},updated={...initial,_revision:10};
  const json=JSON.stringify(updated),calls=[],timers=new Map();let peak=0,read=0;
  const c=loadClient(async(name,p)=>{
    const api=name.split('/').at(-1);calls.push(api);
    if(api==='ping')return {protocol:16};
    if(api==='get-state')return calls.includes('regen-from')?updated:initial;
    if(api==='regen-from'){
      assert.deepEqual(clone(p.syncBasis),stateBasis(initial));
      if(mode==='saveError')throw Error('写入失败');
      if(mode==='stale')return {__simulatorDelta:1,gameId:'test',base:{revision:1}};
      return {__simulatorReply:{id:'one',parts:4,length:json.length}};
    }
    assert.equal(p.id,'one');if(api==='release-reply')return {};
    assert.equal(api,'reply-chunk');
    if(p.index===0){read++;if(mode==='expired')throw Error('传输已过期');if(mode==='lost'||read===1)return new Promise(()=>{});}
    return {index:p.index,parts:4,data:p.index===3?json.slice(3):json[p.index]};
  },{timers:{setTimeout(fn,ms){timers.set(fn,ms);peak=Math.max(peak,timers.size);return fn;},clearTimeout(fn){timers.delete(fn);}}});
  await c.api.call('getState',{},'test');const flush=()=>new Promise(r=>setImmediate(r));
  const pending=c.api.call('regenFrom',{seq:3,rewrite:false},'test').then(clone,e=>e.message);
  await flush();for(let i=0;i<(mode==='lost'?2:mode==='late'?1:0);i++){
    assert.equal(peak,2);assert.deepEqual([...timers.values()],[120000]);[...timers.keys()][0]();await flush();
  }
  const result=await pending;await flush();
  if(mode==='late'||mode==='stale')assert.deepEqual(result,updated);
  else if(mode==='saveError')assert.equal(result,'写入失败');
  else assert.match(result,/本轮已保存.*不要重复生成/);
  assert.equal(calls.filter(x=>x==='regen-from').length,1);assert.equal(calls.filter(x=>x==='get-state').length,mode==='stale'?2:1);
  assert.equal(calls.filter(x=>x==='release-reply').length,read?1:0);assert.equal(read,['lost','late'].includes(mode)?2:mode==='expired'?1:0);
});


test('React重发：收到回执后显示已保存、分片进度和补读；迟到轮询不覆盖，不可重复点击',async t=>{
  const e=await hostRig();t.after(e.cleanup);const full=e.getState('test');
  let late,finish,submits=0,reads=0;const timers=new Map(),text=JSON.stringify(full);
  const c=loadClient(async name=>{
    switch(name.split('/').at(-1)){
      case 'ping':return {protocol:16};
      case 'turn-progress':return new Promise(r=>{late=r});
      case 'regen-from':submits++;return {__simulatorReply:{id:'test',parts:1,length:text.length}};
      case 'reply-chunk':reads++;return new Promise(r=>{finish=r});
      case 'release-reply':return {};
      default:throw Error(name);
    }
  },{timers:{setTimeout(fn,ms){timers.set(fn,ms);return fn;},clearTimeout(fn){timers.delete(fn);}}});
  c.setViewport(360,740);c.render().functions.initLoaded(full);
  const walk=n=>Array.isArray(n)?n.flatMap(walk):n&&typeof n==='object'?[n,...walk(n.kids||[])]:[];
  const nodes=()=>walk(c.render().tree),flush=()=>new Promise(r=>setImmediate(r));
  const resend=()=>nodes().findLast(n=>n.props?.title?.startsWith('重发：'));
  const stage=()=>nodes().find(n=>n.props?.className==='sim-stage-txt')?.kids[0];
  const p=resend().props.onClick();nodes().findLast(n=>n.kids?.[0]==='确定'&&n.props?.onClick).props.onClick();await flush();
  assert.equal(resend().props.disabled,true);assert.match(stage(),/本轮已保存.*同步界面.*0\/1 片/);
  late({stage:'save',text:'写回存档'});await flush();assert.match(stage(),/本轮已保存/);
  [...timers.keys()].find(f=>timers.get(f)===120000)();await flush();assert.match(stage(),/正在补读第 1 片/);
  finish({index:0,parts:1,data:text});await p;assert.equal(submits,1);assert.equal(reads,2);assert.equal(resend().props.disabled,false);
});
