import { loadClient } from './client-harness.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness, planningStream } from './harness.mjs';



test('备选项逐条按内容增高，标题不压缩，超出的部分由列表滚动', () => {
  const css = String(loadClient().api.getCSS());
  const rules = [...css.matchAll(/\.sim-opt\{([^}]+)\}/g)].map(m => m[1]);
  assert.ok(rules.some(rule => rule.includes('flex:none') && rule.includes('height:auto')));
  for (const rule of rules) {
    assert.doesNotMatch(rule, /(?:^|;)(?:height:(?!auto)|max-height:(?!none)|flex:(?!none)|flex-shrink:(?!0))/);
  }
  assert.match(css, /\.sim-optbar-list\{[^}]*min-height:0[^}]*overflow:auto/);
  assert.match(css, /\.sim-optbar-h\{[^}]*flex:none/);
  assert.match(css, /\.sim-opt-tag\{[^}]*max-width:\d+%[^}]*overflow-wrap:anywhere/);
});
test('手机备选项长文本允许收缩换行且不固定行高', () => {
  const css = String(loadClient().api.getCSS());
  assert.match(css, /\.sim-opt \.sim-body-text\{[^}]*flex:1 1 auto/);
  assert.match(css, /\.sim-opt \.sim-body-text\{[^}]*min-width:0/);
  assert.match(css, /\.sim-opt \.sim-body-text\{[^}]*overflow-wrap:anywhere/);
  assert.match(css, /\.sim-opt \.sim-body-text\{[^}]*line-height:1\.55/);
});
test('新剧情策划界面使用讨论、弧线和手动评估接口', () => {
  const client = loadClient();
  assert.match(client.source, /className: 'sim-plan-btn'/);
  assert.match(client.source, /onClick: openPlanning/);
  assert.match(client.source, /planCall\('planningChat'/);
  assert.match(client.source, /planCall\('planningFinalize'/);
  assert.match(client.source, /planCall\('planningEvaluate'/);
  assert.match(client.source, /完成并删除/);
  assert.match(client.source, /取消并删除/);
  assert.doesNotMatch(client.source, /call\('planNextScene'/);
});
test('前端实际 factory/apply 可以加载并完成注册', () => {
  const client = loadClient(); assert.ok(client.registered.includes('registerComposerAction')); assert.ok(client.registered.includes('registerPanel'));
});
test('多个回复按动作ID落在各自父评论，不全挂第一条', () => {
  const client = loadClient(); const post = { id: 'p', 作者: '作者', 正文: '正文', 评论列表: [{ id: 'c1', 谁: '甲', 内容: '甲原文' }, { id: 'c2', 谁: '乙', 内容: '乙原文' }, { id: 'r1', 谁: '同一人', 内容: '回答甲', 回复: true, 回谁: '玩家', replyToActionId: 'a1' }, { id: 'r2', 谁: '同一人', 内容: '回答乙', 回复: true, 回谁: '玩家', replyToActionId: 'a2' }] };
  const mine = [{ id: 'a1', postId: 'p', parentCommentId: 'c1', 评论: '我的甲' }, { id: 'a2', postId: 'p', parentCommentId: 'c2', 评论: '我的乙' }];
  const groups = client.api.groupWeiboThreads(post, mine); assert.equal(groups.groups[0].mine[0].replies[0].内容, '回答甲'); assert.equal(groups.groups[1].mine[0].replies[0].内容, '回答乙'); assert.equal(groups.orphanReplies.length, 0);
});
test('无可靠ID的旧回复单独保留，不猜测归属', () => {
  const client = loadClient(); const result = client.api.groupWeiboThreads({ 作者: '作者', 正文: '正文', 评论列表: [{ 谁: '甲', 内容: '评论' }, { 谁: '乙', 内容: '旧回复', 回复: true, 回谁: '玩家' }] }, [{ 作者: '作者', 正文: '正文', 回谁: '甲', 评论: '我的评论' }]);
  assert.equal(result.groups[0].mine[0].replies.length, 0); assert.equal(result.orphanReplies[0].内容, '旧回复');
});
test('实际前端 call 无损接收超过接口上限的真实宿主状态', async () => {
  const host = await createHarness(); const state = host.api.defaultState(); state.gameId = 'test'; state.transcript = [{ seq: 0, role: 'assistant', body: '中文😀'.repeat(500000) }]; host.seed('test', state);
  const client = loadClient((name, args) => host.handles.get(name)(args)); const response = await client.api.call('getState', {}, 'test'); assert.equal(response.transcript[0].body, state.transcript[0].body); host.cleanup();
});
test('App 主模型思考强度处理函数可在同级控件调用', async () => {
  const requests = []; const client = loadClient(async (name, args) => { requests.push([name, args]); if (name.endsWith('/ping')) return { protocol: 16 }; return { gameId: 'test', config: { reasoning: args.reasoning || {} }, transcript: [] }; });
  const host = await createHarness(); const state = host.api.defaultState(); state.gameId = 'test'; state.phase = 'play';
  client.render().functions.initLoaded(state);
  const { functions } = client.render(); await functions.pickBodyReason('high'); assert.ok(requests.some(([name, args]) => name.endsWith('save-reasoning') && args.reasoning.body === 'high')); host.cleanup();
});
test('旧宿主只收到版本探测，不执行保存或生成请求', async () => {
  const requests = []; const client = loadClient(async (name) => { requests.push(name); return { protocol: 1 }; });
  await assert.rejects(client.api.call('queueWeiboComment', { 评论: '测试' }, 'test'), /重启 DSH/); assert.equal(requests.length, 1); assert.ok(requests[0].endsWith('/ping'));
});
test('仓库设置组件外提后仍能独立渲染', () => { const client = loadClient(); assert.equal(client.api.GitCfg({ ask: async () => true }).type, 'div'); });
test('等长内部编辑会更新实际服务端正文版本与前端指纹', async () => {
  const host = await createHarness(); const state = host.api.defaultState(); state.story.current_message_index = 2; state.transcript = [{ seq: 1, role: 'assistant', body: '甲'.repeat(500), diffs: [] }]; host.seed('test', state);
  const client = loadClient((name, args) => host.handles.get(name)(args)); const before = await client.api.call('getState', {}, 'test');
  const after = await client.api.call('editTurnBody', { seq: 1, role: 'assistant', body: '甲'.repeat(47) + '乙' + '甲'.repeat(452) }, 'test');
  assert.notEqual(client.api.txFingerprint(before), client.api.txFingerprint(after)); host.cleanup();
});
test('App 拒绝陈旧状态与已离开的世界线回包', () => {
  const client = loadClient(); let current = client.render('test'); current.functions.commit({ gameId: 'test', _revision: 20, extraInfo: '新' }); current = client.render('test'); current.functions.commit({ gameId: 'test', _revision: 10, extraInfo: '旧' }); current = client.render('test'); assert.equal(current.functions.getState().extraInfo, '新');
  current = client.render('other'); current.functions.commit({ gameId: 'test', _revision: 30, extraInfo: '错误世界线' }); current = client.render('other'); assert.notEqual(current.functions.getState().extraInfo, '错误世界线');
});

test('世界页隐藏补充展示但保留原始备注数据',async()=>{const {createHarness}=await import('./harness.mjs'),host=await createHarness(),state=host.api.defaultState();host.cleanup();state.gameId='test';state.phase='play';state.extraInfo='原始补充信息保持完整';const client=loadClient();client.render().functions.initLoaded(state);client.render().functions.openGenericTab('world');const view=client.render(),texts=[];function visit(n){if(Array.isArray(n))n.forEach(visit);else if(n&&typeof n==='object')visit(n.kids||[]);else if(typeof n==='string')texts.push(n);}visit(view.tree);assert.equal(texts.includes('补充'),false);assert.equal(texts.some(x=>x.includes('原始补充信息保持完整')),false);assert.equal(view.functions.getState().extraInfo,state.extraInfo);assert.equal(view.functions.getOpeningDraft().extraInfo,state.extraInfo);assert.equal(client.source.includes("block('补充', h(KVView"),false);});

test('剧情策划支持拖动、关闭恢复、手动评估、确认删除且从不填入玩家草稿', async () => {
  const host = await createHarness({stream:planningStream});
  try {
    const state = host.api.defaultState(); state.gameId = 'test'; state.phase = 'play';
    state.transcript=[{seq:0,role:'assistant',body:'开场'}];host.seed('test',state);
    const client = loadClient((name,args)=>host.handles.get(name)(args));
    client.setViewport(390, 740);
    client.render().functions.initLoaded(state);
    const nodes = tree => Array.isArray(tree) ? tree.flatMap(nodes) : tree?.kids ? [tree, ...nodes(tree.kids)] : [];
    const byClass = (cls, tree = client.render().tree) => nodes(tree).find(n => n.props?.className === cls);
    byClass('sim-plan-btn').props.onClick();
    const head = byClass('sim-modal-h', byClass('sim-plan-float')).props;
    const coords = {}, captured = [];
    const panel = { getBoundingClientRect: () => ({ left: 10, top: 100 }), style: { setProperty: (k,v) => { coords[k] = v; } } };
    const event = { pointerId: 7, button: 0, clientX: 40, clientY: 125, preventDefault() {},
      currentTarget: { closest: () => panel, setPointerCapture: id => captured.push(id) }, target: { closest: () => null } };
    head.onPointerDown({ ...event, target: { closest: () => ({}) } });
    assert.deepEqual(captured, []);
    head.onPointerDown(event); assert.deepEqual(captured, [7]);
    head.onPointerMove({ ...event, pointerId: 8 }); assert.deepEqual(coords, {});
    head.onPointerMove({ ...event, clientX: 130, clientY: 225 });
    assert.deepEqual(coords, { '--plan-x': '100px', '--plan-y': '200px' });
    for (const finish of [head.onPointerUp, head.onPointerCancel, head.onLostPointerCapture]) {
      head.onPointerDown(event); finish(event); head.onPointerMove(event);
      assert.equal(coords['--plan-y'], '200px');
    }
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(host.requests.length,0);
    const button = title => nodes(byClass('sim-plan-float')).find(n=>n.kids.flat().includes(title));
    const click = async title => {
      const b=button(title); assert.ok(b,title);assert.ok(!b.props.disabled,title);
      await b.props.onClick(); await new Promise(resolve=>setImmediate(resolve));
    };
    client.render().functions.setInput('原有玩家草稿');
    byClass('sim-plan-prompt').props.onChange({target:{value:'去旅行'}});
    await click('发送讨论'); await click('确定为剧情弧线');
    assert.equal(host.requests.length,2);
    const [header,body,actions]=byClass('sim-modal sim-plan-panel').kids;
    assert.equal(header.props.className,'sim-modal-h');assert.equal(body.props.tabIndex,0);
    assert.equal(actions.props.className,'sim-plan-actions');assert.ok(button('路线说明20'));
    await click('关闭');assert.equal(byClass('sim-plan-float'),undefined);
    state.transcript.push({seq:1,role:'assistant',body:'坐火车出发'});host.seed('test',state);
    byClass('sim-plan-btn').props.onClick();await new Promise(resolve=>setImmediate(resolve));
    assert.equal(host.requests.length,2);await click('评估当前进度');
    for(const item of ['已出发','改乘火车','终点可变','考虑转车','4. 节点4 · 已失效']) assert.ok(button(item),item);
    await click('完成并删除');await click('保留策划');await click('取消并删除');await click('确认取消');
    assert.equal(byClass('sim-plan-float'),undefined);assert.equal(host.requests.length,3);
    assert.equal(client.render().functions.getInput(),'原有玩家草稿');
    assert.equal((await host.call('planningGet',{gameId:'test'})).discussion.length,0);
    const css = String(client.api.getCSS());
    assert.match(css, /\.sim-plan-float\{[^}]*transform:translate\(clamp/);
    assert.match(css, /\.sim-modal\.sim-plan-panel\{[^}]*max-height:[^}]*--plan-vh/);
    assert.match(css, /\.sim-plan-body\{[^}]*min-height:0[^}]*overflow-y:auto[^}]*overscroll-behavior:contain/);
    assert.doesNotMatch(css, /\.sim-plan-list\{[^}]*overflow-y:auto/);
    assert.match(css, /\.sim-plan-float\{width:calc\(100vw - 20px\)/);
  } finally { host.cleanup(); }
});


test('策划长回复定位开头，输入框在滚动区外，双方分色并安全渲染 Markdown', async t => {
  const input = '**我的想法**\n- 不去海边';
  const reply = ['## **“起点”**', '> 约定', '1. 出发', '2. 进站', '---', '|地点|人物|', '|---|---|', '|车站|小叶|',
    '```text', '<img src=x>', '```', '*尾声*\n'.repeat(100)].join('\n');
  const host = await createHarness({stream:()=> (async function*(){
    yield {type:'text-delta',index:0,text:reply}; yield {type:'finish',reason:{kind:'stop'}};
  })()});
  t.after(()=>host.cleanup());
  const state = host.api.defaultState(); state.gameId='test'; state.phase='play'; host.seed('test',state);
  await host.call('planningChat',{gameId:'test',text:'先讨论'});
  const client = loadClient((name,args)=>host.handles.get(name)(args));
  client.setViewport(320, 568);
  client.render().functions.initLoaded(state);
  const nodes = t => Array.isArray(t) ? t.flatMap(nodes) : t?.kids ? [t, ...nodes(t.kids)] : [];
  const find = (cls, t = client.render().tree) => nodes(t).find(n => n.props?.className?.split(' ').includes(cls));
  find('sim-plan-btn').props.onClick();
  await new Promise(resolve => setImmediate(resolve));
  const before = find('sim-plan-body').props.ref;
  find('sim-plan-prompt').props.onChange({target:{value:input}});
  assert.equal(before, find('sim-plan-body').props.ref);
  const send = () => nodes(find('sim-plan-actions')).find(n => n.kids[0] === '发送讨论');
  assert.equal(send().props.disabled, false);
  send().props.onClick();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(host.requests.length,2);
  const saved = await host.call('planningGet',{gameId:'test'});
  assert.equal(saved.discussion[2].content,input); assert.equal(saved.discussion[3].content,reply.trim());
  const panel = find('sim-plan-panel'), body = find('sim-plan-body',panel), actions = find('sim-plan-actions',panel);
  assert.ok(!find('sim-plan-prompt',body)); assert.equal(find('sim-plan-prompt',actions).props.value,'');
  const cards = nodes(body).filter(n => n.type === 'article');
  assert.equal(cards.length,4);
  const me = cards[2], ai = cards[3];
  assert.ok(find('sim-plan-me',me)); assert.ok(find('sim-plan-ai',ai));
  assert.ok(nodes(me).some(n=>n.type==='ul')); assert.ok(find('sim-md-h',ai));
  assert.ok(nodes(ai).some(n=>n.type==='strong' && n.kids[0]==='“起点”'));
  for (const tag of ['ol','hr','table','em','pre','code']) assert.ok(nodes(ai).some(n=>n.type===tag), tag);
  assert.ok(find('sim-md-q',ai)); assert.ok(!nodes(ai).some(n=>n.type==='img'||n.props?.dangerouslySetInnerHTML));
  const scroll = {scrollTop:35, scrollHeight:6500, getBoundingClientRect:()=>({top:100}),
    querySelector(sel){assert.equal(sel,'.sim-plan-ai:last-child');return {getBoundingClientRect:()=>({top:510})};}};
  assert.notEqual(before, body.props.ref); body.props.ref(scroll); assert.equal(scroll.scrollTop,435);
  find('sim-plan-prompt').props.onChange({target:{value:'还没发送'}});
  assert.equal(find('sim-plan-body').props.ref,body.props.ref);
  const css = client.api.getCSS();
  assert.match(css,/\.sim-plan-actions \.sim-plan-prompt\{[^}]*flex:0 0 100%/);
  assert.match(css,/\.sim-plan-me\{[^}]*align-self:flex-end/);
  assert.match(css,/\.sim-plan-ai\{[^}]*align-self:flex-start/);
});
