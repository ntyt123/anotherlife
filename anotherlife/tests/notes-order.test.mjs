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

test('新笔记追加末尾，旧格式列表仍可读取', async () => {
  const e = await createHarness();
  try {
    e.files.set('memory/simulator-notes-test.json', JSON.stringify({items: [{id: 'old', title: '旧', body: '旧文', updatedAt: 1}]}));
    const made = await e.call('notesSave', {gameId: 'test', title: '新', body: '新文'});
    const list = await e.call('notesList', {gameId: 'test'});
    assert.equal(list.items[0].id, 'old');
    assert.equal(list.items[1].id, made.id);
  } finally { e.cleanup(); }
});

test('笔记置顶与分类持久化，移动不跨置顶边界', async () => {
  const e = await createHarness();
  try {
    e.files.set('memory/simulator-notes-test.json', JSON.stringify({items: [
      {id: 'a', title: '甲', body: '甲文', order: 0, updatedAt: 1, category: '线索'},
      {id: 'b', title: '乙', body: '乙文', order: 1, updatedAt: 2, category: '待办'}
    ]}));
    const made = await e.call('notesSave', {gameId: 'test', title: '新', body: '新文', category: '计划'});
    let list = await e.call('notesList', {gameId: 'test'});
    assert.deepEqual(JSON.parse(JSON.stringify(list.items.map(x => x.id))), ['a', 'b', made.id]);
    await e.call('notesPin', {gameId: 'test', id: 'b', pinned: true});
    list = await e.call('notesList', {gameId: 'test'});
    assert.equal(list.items[0].id, 'b'); assert.equal(list.items[0].pinned, true);
    assert.equal(list.items[0].category, '待办');
    const moved = await e.call('notesMove', {gameId: 'test', id: 'a', direction: 'up'});
    assert.equal(moved.moved, false);
    await e.call('notesSave', {gameId: 'test', id: 'b', title: '乙改', body: '乙文', category: '长期'});
    const got = await e.call('notesGet', {gameId: 'test', id: 'b'});
    assert.equal(got.category, '长期'); assert.equal(got.pinned, true);
    const saved = JSON.parse(e.files.get('memory/simulator-notes-test.json'));
    assert.equal(saved.items.find(x => x.id === 'b').category, '长期');
    await e.call('notesPin', {gameId: 'test', id: 'b', pinned: false});
    list = await e.call('notesList', {gameId: 'test'});
    assert.equal(list.items[0].pinned, false);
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
  assert.match(source, /notesPin/);
  assert.match(source, /按分类筛选笔记/);
  assert.match(source, /sim-note-category-badge/);
  assert.match(source, /categoryFilter === 'all' \|\| categoryFilter === 'uncategorized' \? '' : categoryFilter/);
});

test('手机笔记删除常显且输入与按钮适合触屏', () => {
  const source = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8');
  assert.match(source, /\.sim-note-del\{opacity:\.72;top:6px;right:6px;width:34px;height:34px/);
  assert.match(source, /\.sim-note-order button\{min-width:44px;min-height:42px\}/);
  assert.match(source, /\.sim-note-filters \.sim-select\{min-height:44px;font-size:16px\}/);
  assert.match(source, /\.sim-note-body\{font-size:16px\}/);
  assert.match(source, /'aria-label': '删除笔记'/);
  assert.match(source, /'aria-label': '关闭笔记编辑器'/);
});
