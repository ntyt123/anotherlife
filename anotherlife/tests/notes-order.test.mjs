import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createHarness} from './harness.mjs';
import {loadClient} from './client-harness.mjs';

test('从侧栏点击笔记并首次渲染 NotesView，列表在歌词搜索依赖前初始化',async t=>{
  const host=await createHarness();t.after(()=>host.cleanup());
  const state=host.api.defaultState();state.gameId='test';state.phase='play';
  const client=loadClient((name,args)=>host.handles.get(name)(args));
  client.render().functions.initLoaded(state);
  function find(node,predicate){
    if(Array.isArray(node)){
      for(const child of node){const hit=find(child,predicate);if(hit)return hit;}
    }else if(node&&typeof node==='object')return predicate(node)?node:find(node.kids,predicate);
  }
  const button=find(client.render().tree,n=>n.props?.title==='笔记');
  assert.ok(button);button.props.onClick();
  const notes=find(client.render().tree,n=>n.type?.name==='NotesView');assert.ok(notes);
  // 测试桩的 createElement 不会自动执行子组件，需真正求值首屏的依赖数组。
  const page=notes.type(notes.props);
  assert.equal(page.props.className,'sim-note-layout');
  assert.ok(find(page,n=>n.props?.['aria-label']==='笔记本列表'));
  assert.ok(find(page,n=>n.props?.['aria-label']==='按分类筛选笔记'));
  assert.equal((await notes.props.list()).items.length,0);
  assert.equal(host.requests.length,0);
});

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

test('旧笔记自动归入默认笔记本，笔记本可管理且非空不可删除', async () => {
  const e = await createHarness();
  try {
    e.files.set('memory/simulator-notes-test.json', JSON.stringify({items: [{id: 'old', title: '旧', body: '旧正文', category: '线索', pinned: true, order: 0, updatedAt: 1}]}));
    let list = await e.call('notesList', {gameId: 'test'});
    assert.equal(list.books[0].id, 'default'); assert.equal(list.books[0].name, '默认'); assert.equal(list.books[0].count, 1);
    assert.equal(list.items[0].bookId, 'default'); assert.equal(list.items[0].category, '线索'); assert.equal(list.items[0].pinned, true);
    const migrated = JSON.parse(e.files.get('memory/simulator-notes-test.json'));
    assert.equal(migrated.schema, 2); assert.equal(migrated.items[0].body, '旧正文'); assert.equal(migrated.items[0].bookId, 'default');
    await e.call('notesBookSave', {gameId: 'test', name: '工作'});
    list = await e.call('notesList', {gameId: 'test'}); const work = list.books.find(x => x.name === '工作');
    const made = await e.call('notesSave', {gameId: 'test', title: '工作笔记', body: '内容', bookId: work.id});
    list = await e.call('notesList', {gameId: 'test'});
    assert.equal(list.items.find(x => x.id === made.id).bookId, work.id);
    await assert.rejects(e.call('notesBookRemove', {gameId: 'test', id: work.id}), /请先移走/);
    await e.call('notesSave', {gameId: 'test', id: made.id, title: '工作笔记', body: '内容', bookId: 'default'});
    await e.call('notesBookRemove', {gameId: 'test', id: work.id});
    assert.ok(!(await e.call('notesList', {gameId: 'test'})).books.some(x => x.id === work.id));
    await assert.rejects(e.call('notesBookSave', {gameId: 'test', id: 'default', name: '改名'}), /不能改名/);
    await assert.rejects(e.call('notesBookRemove', {gameId: 'test', id: 'default'}), /不能删除/);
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
  assert.match(source, /sim-note-books/);
  assert.match(source, /所属笔记本/);
  assert.match(source, /notesBookSave/);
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
