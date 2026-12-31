import test from 'node:test';
import assert from 'node:assert/strict';
import {createHarness} from './harness.mjs';

const reply = (text) => (async function* () { yield {type: 'text-delta', index: 0, text}; yield {type: 'finish', reason: {kind: 'stop'}}; })();
const ANSWER = JSON.stringify({
  性癖: ['怕痒', '恋足', '洁癖'],
  敏感点: ['耳', '后颈'],
  敏感度: {耳: 40, 后颈: 30},
  底线: ['不拿别人的答案充自己的，也不在别人面前提我家里的事'],
  经验: ['足：熟悉', '手：生涩', '耳: 未涉足'],
});

async function rig(npc) {
  const e = await createHarness({stream: () => reply(ANSWER)});
  const s = e.api.defaultState();
  s.gameId = 'test'; s.phase = 'play';
  s.world.当前日期时间 = '2010年11月1日 12:00:00 晴';
  s.config.settle = {provider: 'test', model: 'test'};
  s.npcs = [npc];
  e.seed('test', s);
  return e;
}

test('单项身份不再重置六个部位；性格词不进性癖，底线裁到 16 字', async () => {
  const e = await rig({姓名: '苏清越', 性别: '女', 年龄: 19, 是否处女: '是'});
  try {
    const r = await e.call('refreshSecrets', {gameId: 'test', name: '苏清越'});
    const n = e.getState('test').npcs[0];
    assert.deepEqual(n.经验, JSON.parse(ANSWER).经验);
    assert.deepEqual(n.性癖, ['恋足']);
    assert.equal(n.底线.length, 1);
    assert.ok(n.底线[0].length <= 16, '底线不超过 16 字：' + n.底线[0]);
    assert.equal(r.ok, true);
  } finally {
    e.cleanup();
  }
});

test('非处女照模型给的经验走，但性癖仍过滤性格词', async () => {
  const e = await rig({姓名: '苏清越', 性别: '女', 年龄: 25, 是否处女: '否'});
  try {
    await e.call('refreshSecrets', {gameId: 'test', name: '苏清越'});
    const n = e.getState('test').npcs[0];
    assert.deepEqual(n.经验, ['足：熟悉', '手：生涩', '耳: 未涉足']);
    assert.deepEqual(n.性癖, ['恋足']);
  } finally {
    e.cleanup();
  }
});

test('请求里带上是否处女与现有字段，让模型知道底细', async () => {
  const e = await rig({姓名: '苏清越', 性别: '女', 年龄: 19, 是否处女: '是', 经验: ['足：熟悉']});
  try {
    await e.call('refreshSecrets', {gameId: 'test', name: '苏清越'});
    const user = e.requests.map((r) => JSON.stringify(r.messages || '')).join('\n');
    assert.match(user, /是否处女：是/);
    assert.match(user, /现有经验：足：熟悉/);
    assert.doesNotMatch(user, /六个部位未涉足/);
    assert.ok(e.getState('test').npcs[0].经验.includes('足：熟悉'));
  } finally {
    e.cleanup();
  }
});

test('补录只补空缺，旧档对象型经历和原有界限不清空、不截断，旧占位允许补录', async t=>{
  const 经验={手:'熟悉'},底线=['常在朋友面前说的那句很长的话，别因为今天早退就改掉它'];
  for(const [prior,expected] of [[{经验,底线},{经验,底线}],[{经验:'未知',底线:[]},null]]){
    const e=await rig({姓名:'苏清越',年龄:23,...prior});t.after(e.cleanup);
    const r=await e.call('refreshSecrets',{gameId:'test',name:'苏清越'});
    const saved=e.getState('test').npcs[0];
    if(expected){
      assert.deepEqual(saved.经验,经验);assert.deepEqual(saved.底线,底线);
      assert.doesNotMatch(JSON.stringify(e.requests[0].messages),/\[object Object\]/);
      assert.equal(r.got.经验,undefined);assert.equal(r.got.底线,undefined);
    }else{
      assert.deepEqual(saved.经验,JSON.parse(ANSWER).经验);assert.ok(saved.底线.length);
    }
  }
});

test('同名档案不猜身份，不发起补录',async t=>{
  const e=await rig({姓名:'同名',年龄:23});t.after(e.cleanup);
  const s=e.getState('test');s.npcs.push({姓名:'同名',年龄:24});e.seed('test',s);
  await assert.rejects(e.call('refreshSecrets',{gameId:'test',name:'同名'}),/同名角色/);
  assert.equal(e.requests.length,0);
});
