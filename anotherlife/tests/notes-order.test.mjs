import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createHarness} from './harness.mjs';

test('笔记可以上移下移并持久保存顺序，越界移动不写入', async () => {
  const e = await createHarness();
  try {
    const seed = {items: [
      {id: 'a', title: '甲', body: '甲文', updatedAt: 1},
      {id: 'b', title: '乙', body: '乙文', updatedAt: 2},
      {id: 'c', title: '丙', body: '丙文', updatedAt: 3},
    ]};
    e.files.set('memory/simulator-notes-test.json', JSON.stringify(seed));
    let list = await e.call('notesList', {gameId: 'test'});
    assert.deepEqual(JSON.parse(JSON.stringify(list.items.map(x => x.id))), ['c', 'b', 'a']);
    await e.call('notesMove', {gameId: 'test', id: 'a', direction: 'up'});
    list = await e.call('notesList', {gameId: 'test'});
    assert.deepEqual(JSON.parse(JSON.stringify(list.items.map(x => x.id))), ['c', 'a', 'b']);
    await e.call('notesMove', {gameId: 'test', id: 'c', direction: 'up'});
    list = await e.call('notesList', {gameId: 'test'});
    assert.deepEqual(JSON.parse(JSON.stringify(list.items.map(x => x.id))), ['c', 'a', 'b']);
    const saved = JSON.parse(e.files.get('memory/simulator-notes-test.json'));
    assert.deepEqual(saved.items.map(x => x.id), ['c', 'a', 'b']);
    await e.call('notesSave', {gameId: 'test', id: 'a', title: '甲改名', body: '甲文改'});
    list = await e.call('notesList', {gameId: 'test'});
    assert.deepEqual(JSON.parse(JSON.stringify(list.items.map(x => x.id))), ['c', 'a', 'b']);
  } finally { e.cleanup(); }
});

test('新笔记插入首位，旧格式列表仍可读取', async () => {
  const e = await createHarness();
  try {
    e.files.set('memory/simulator-notes-test.json', JSON.stringify({items: [{id: 'old', title: '旧', body: '旧文', updatedAt: 1}]}));
    const made = await e.call('notesSave', {gameId: 'test', title: '新', body: '新文'});
    const list = await e.call('notesList', {gameId: 'test'});
    assert.equal(list.items[0].id, made.id);
    assert.equal(list.items[1].id, 'old');
  } finally { e.cleanup(); }
});

test('客户端已有笔记默认预览，新建笔记默认编辑', () => {
  const source = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8');
  assert.match(source, /setPreview\(!!it\)/);
  assert.match(source, /readOnly: preview/);
  assert.match(source, /preview \? '关闭' : '保存'/);
  assert.match(source, /notesMove/);
  assert.match(source, /上移/);
  assert.match(source, /下移/);
});
