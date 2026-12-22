import test from 'node:test';
import assert from 'node:assert/strict';
import {createHarness,clone} from './harness.mjs';
import {loadClient} from './client-harness.mjs';
import {lyricSpans,lyricGroups,lyricSource,lyricMark,lyricPlain,lyricTitle,lyricLineCount} from '../lib/lyrics.mjs';
import {lyricRows,lyricMatches,createLyricViews,LYRIC_CSS} from '../lib/lyrics-client.js';
import {splitStory} from '../lib/story-parser.mjs';
const stanza=n=>':::lyrics\n歌名：纸飞机\n作词：乔芒\n演唱：叶扬\n\n[主歌]\n'+Array.from({length:n},(_,i)=>'窗外的风把页码翻到第'+(i+1)+'行').join('\n')+'\n\n[副歌]\nCome home, my little kite\n渡过第七座桥\n:::';
const turn=(seq=0,body=stanza(44))=>({role:'assistant',seq,textVersion:'v'+seq,body,options:[],issues:[],diffs:[{path:['world','当前日期时间'],to:'2027年2月3日'}]});
const draft=(t=turn())=>{const {title,body,meta}=lyricRows(t,t.body)[0];return {title,body,meta,source:lyricSource(t)};};
const walk=x=>Array.isArray(x)?x.flatMap(walk):x&&typeof x==='object'?[x,...walk(x.kids)]:[];
const text=x=>Array.isArray(x)?x.map(text).join(''):x&&typeof x==='object'?text(x.kids):String(x??'');
const by=(tree,word)=>walk(tree).find(n=>n.type==='button'&&text(n)===word);
function mount(name,props){
 const hooks=[];let i=0;
 const React={createElement:(type,props,...kids)=>({type,props:props||{},kids}),useState(init){const j=i++;if(!(j in hooks))hooks[j]=typeof init==='function'?init():init;return[hooks[j],v=>{hooks[j]=typeof v==='function'?v(hooks[j]):v}];},useRef(v){const j=i++;return hooks[j]??={current:v}}};
 const View=createLyricViews(React)[name];return ()=>{i=0;return View(props)};
}
async function rig(t){
 const e=await createHarness();t.after(e.cleanup);const s=e.api.defaultState();
 Object.assign(s,{phase:'play',gameId:'test',transcript:[turn()],npcs:[]});s.protagonist.姓名='测试主角';s.story.current_message_index=1;e.seed('test',s);
 const call=(name,args={})=>e.call(name,{gameId:'test',...args});return {e,s,call,save:(...songs)=>call('lyricCollect',{songs})};
}
test('长歌词在正文与阅读页默认完整展开，用户可主动收起、再展开',()=>{
 const song=draft(),render=mount('Card',{song});const tree=render();assert.ok(text(tree).includes('第44行'));assert.match(text(tree),/渡过第七座桥/);
 assert.ok(by(tree,'♡ 收藏歌词'));by(tree,'收起').props.onClick();assert.doesNotMatch(text(render()),/第44行/);
 walk(render()).find(n=>n.type==='button'&&text(n).startsWith('展开全部')).props.onClick();assert.match(text(render()),/第44行/);
 by(render(),'阅读模式').props.onClick();assert.match(text(walk(render()).find(n=>n.props.role==='dialog')),/第44行/);
 assert.match(LYRIC_CSS,/overflow-wrap:anywhere/);assert.match(LYRIC_CSS,/max-width:650px/);
});
test('保留原分行、双语和副歌，剧情打断同歌只合并采集结果，不串另一首或旁白',()=>{
 const raw=[stanza(4),'她把窗边的话筒挪开。',stanza(2),stanza(3).replace('纸飞机','海岸')].join('\n');
 const parts=lyricSpans(raw.replaceAll('\n','\r\n')),groups=lyricGroups(parts);assert.equal(parts.length,3);assert.equal(groups.length,2);assert.equal(groups[0].parts.length,2);
 assert.match(groups[0].body,/\n\n\[副歌\]\nCome home/);assert.doesNotMatch(groups[0].body,/话筒|歌名|海岸|:::/);assert.equal(groups[0].meta.演唱,'叶扬');assert.equal(parts[0].body.includes('话筒'),false);
 assert.match(splitStory(raw+'\n[行动选项]\n[稳健路线] 回家').body,/\[副歌\]/);
});
test('旧文识别排除普通对白、聊天、列表、破损标记与代码；弱候选不强制改排版',()=>{
 for(const raw of ['她说：\n“晚安。”\n“明天见。”',':::sms\n[副歌]\n一\n二\n三\n:::','1. 列表\n2. 歌曲\n3. 歌曲',':::lyrics\n[副歌]\n晚风\n安静','```\n[副歌]\n晚风\n安静\n```'])assert.deepEqual(lyricSpans(raw),[]);
 const damaged=':::lyrics\n[主歌]\n第一句\n:::sms\n小华|来了\n:::\n'+stanza(5);
 assert.equal(lyricSpans(damaged).length,1);assert.equal(lyricSpans(damaged)[0].title,'纸飞机');
 const [weak]=lyricSpans('第一\n第二\n第三\n第四\n第五\n第六');assert.equal(weak.strong,false);
 const [legacy]=lyricSpans('她唱起了那首歌：\n《北城》\n作曲：苏安\n[Verse 1]\nAbc\nDef\n\n[Chorus]\n风啊\n向北吹\n她回过头。');assert.equal(legacy.title,'北城');assert.equal(legacy.strong,true);assert.doesNotMatch(legacy.body,/唱起|回过头/);
 const [music]=lyricSpans('她说\n♪ 流萤\n♪ 向北\n她坐下了。');assert.equal(music.body,'流萤\n向北');
});
test('真实宿主首次收藏创建歌词本，复制全文不重复，搜索与改词曲信息不改主档',async t=>{
 const {e,s,call,save}=await rig(t);const song=draft(),before=clone(e.getState('test'));
 assert.equal((await call('lyricIndex')).songs.length,0);assert.deepEqual(e.writes.filter(file=>!file.endsWith('simulator-turn.log')),[]);
 const first=(await save(song)).results[0].item,other=await save({...song,title:'换了名字',body:song.body.replaceAll('\n','\r\n')});
 assert.equal(other.results[0].duplicate,true);assert.equal(other.results[0].item.id,first.id);
 const list=await call('notesList');assert.equal(list.items.length,1);assert.equal(list.books.find(x=>x.id===first.bookId).name,'🎵 歌词本');
 assert.equal(first.source.seq,0);assert.equal(first.source.date,'2027年2月3日');assert.equal(first.mark,lyricMark(song.body));
 for(const query of ['叶扬','第44行','纸飞机'])assert.equal((await call('lyricIndex',{query})).songs.length,1);
 await call('notesSave',{id:first.id,body:song.body,title:'改过的标题',lyricMetaEdit:{作曲:'新署名'}});
 const note=await call('notesGet',{id:first.id});assert.equal(note.lyric.meta.作曲,'新署名');assert.equal(note.body,song.body);assert.equal(note.lyric.source.version,'v0');
 assert.deepEqual(clone(e.getState('test')),before);assert.equal(e.requests.length,0);assert.equal((await call('lyricIndex',{gameId:'other'})).songs.length,0);
});
test('同名不同稿可另存或明确更新；过期更新、混入无效来源的批次均不部分写入',async t=>{
 const {call,save}=await rig(t),a=draft(),b={...a,body:'新一版歌词'},c={...a,body:'第三版歌词'};
 const {results}=await save(a,b);assert.equal(results.length,2);assert.notEqual(results[0].item.id,results[1].item.id);
 const first=results[0].item,replace={...c,replaceId:first.id,expectedAt:first.updatedAt};
 await save(replace);assert.equal((await call('notesGet',{id:first.id})).body,c.body);
 await assert.rejects(save({...replace,body:'不要覆盖'}),/已变更/);
 await assert.rejects(save(a,{...a,source:{seq:1,version:'bad'}}),/重写或回退/);assert.equal((await call('notesList')).items.length,2);
 await assert.rejects(save({...a,bookId:'missing'}),/不存在/);
});
test('重写、回退不删除笔记，也不能把旧收藏跳转到同轮新正文',async t=>{
 const {e,s,call,save}=await rig(t);const note=(await save(draft())).results[0].item;assert.ok(lyricMatches(note,s.transcript));
 for(const transcript of [[{...turn(),textVersion:'new'}],[]]){
  e.seed('test',{...s,transcript});assert.equal(lyricMatches(note,transcript),false);await assert.rejects(save(draft()),/已重写或回退/);assert.equal((await call('notesGet',{id:note.id})).body,draft().body);
 }
});
test('扫描候选允许逐条核对，弱候选和重复稿默认不勾，确认只写所选',async()=>{
 const rows=lyricRows(turn(),turn().body),weak={...rows[0],body:'模糊候选',strong:false};let saved=[];
 const render=mount('Collect',{draft:{rows:[...rows,weak,...rows],scan:true},index:{songs:[],books:[]},save:songs=>{saved=songs}});
 assert.deepEqual(walk(render()).filter(x=>x.props.type==='checkbox').map(x=>x.props.checked),[true,false,false]);assert.equal(saved.length,0);
 await by(render(),'确认收藏（1）').props.onClick();assert.equal(saved.length,1);assert.match(saved[0].body,/第44行/);
});
test('真实 App 仅处理叙事，选区可手动提取，扫描覆盖未加载显示的历史轮，普通渲染不写盘',async t=>{
 const {e,s}=await rig(t);s.transcript=[turn(),...Array.from({length:19},(_,i)=>turn(i+1,'他翻了一页。')),{...turn(20),role:'user'},turn(20)];
 const calls=[];const c=loadClient(async(name,args)=>{calls.push(name);return name.endsWith('ping')?{protocol:16}:{books:[],songs:[]}});
 c.setViewport(360,740);c.render().functions.initLoaded(s);const view=c.render(),nodes=walk(view.tree);
 const cards=nodes.filter(n=>n.type?.name==='Card'&&n.props?.song);assert.equal(cards.length,1);assert.match(cards[0].props.song.body,/第44行/);
 assert.equal(calls.length,0);await cards[0].props.collect();let dialog=walk(c.render().tree).find(n=>n.type?.name==='Collect');assert.equal(dialog.props.draft.rows[0].source.seq,20);dialog.props.close();
 const manual=nodes.find(x=>x.props?.['aria-label']==='提取歌词');manual.props.onClick({currentTarget:{},type:'click'});await new Promise(resolve=>setImmediate(resolve));
 dialog=walk(c.render().tree).find(n=>n.type?.name==='Collect');assert.equal(dialog.props.draft.rows[0].body,'他翻了一页。');dialog.props.close();
 view.functions.openGenericTab('notes');const notes=walk(c.render().tree).find(n=>n.type?.name==='NotesView');await notes.props.scan();
 dialog=walk(c.render().tree).find(n=>n.type?.name==='Collect');assert.deepEqual(clone(dialog.props.draft.rows.map(x=>x.source.seq)),[0,20]);assert.equal(e.requests.length,0);assert.ok(calls.every(x=>/ping|lyric-index/.test(x)));
});
test('普通正文和工具正文都要求歌词格式、禁止强加歌曲',async t=>{
 const {e,s,call}=await rig(t);
 for(const override of [false,true]){
  if(override)await call('promptSave',{key:'output',text:'【输出格式】自定义输出样本'});
  for(const toolMode of [false,true]){
   s.config.toolMode=toolMode;const prompt=await e.api.storySystemPrompt(s,'去上班',{all:true});
   if(override)assert.match(prompt,/自定义输出样本/);
   for(const part of [':::lyrics','不为格式添加歌曲','〔拍感〕','〔配器〕','〔旋律〕','〔哼唱〕','重音','换气','清唱','断句','音节','每小节拍数','不照搬','试唱示意'])assert.ok(prompt.includes(part),part);
   assert.equal(prompt.split('【歌曲呈现 · 跟唱谱】').length,2);
   const pairs=[...prompt.matchAll(/^(.+?／.+)\n〔哼唱〕([0-7 —／｜]+)$/gm)];assert.equal(pairs.length,2);
   for(const [,line,notes] of pairs){
    assert.deepEqual(line.split('／').map(x=>x.length),notes.split('／').map(x=>x.replace(/[^1-7]/g,'').length));
    assert.deepEqual(notes.split('｜').map(x=>x.replace(/[ ／]/g,'').length),[4,4]);
   }
  }
 }
});

import {createHistoryStorage} from '../lib/history-storage.mjs';
test('分块旧档首轮也可收藏，笔记随插件整局导出，并保留默认 Markdown 笔记',async t=>{
 const {e,s,call,save}=await rig(t);
 const prefix=e.api.statePath('test').replace(/[^/]+$/,'');
 const store=createHistoryStorage({directory:prefix,write:async(path,data)=>e.files.set(path,JSON.stringify(data)),read:async path=>JSON.parse(e.files.get(path))});
 const turns=[turn(),...Array.from({length:121},(_,i)=>turn(i+1,'普通叙事。'))];
 const split=await store.prepare({...clone(s),transcript:turns});assert.ok(split._historyArchive);assert.ok(split.transcript[0].seq>0);e.seed('test',split);
 const n=await call('notesSave',{title:'测试',body:'**保留 Markdown**'});const item=(await save(draft())).results[0].item;
 const old=await call('notesGet',{id:n.id});assert.ok(!old.lyric);assert.equal(old.body,'**保留 Markdown**');
 const exported=JSON.parse((await call('exportSession')).json);assert.ok(exported.extras.notes.items.some(x=>x.id===item.id&&x.lyric.source.seq===0));
 assert.ok(e.getState('test')._historyArchive);
});
test('指针按下缓存本轮选区，点击时焦点移走也仅提取选中文字',async()=>{
 const {useLyrics}=await import('../lib/lyrics-client.js');const slots=[];let cursor=0;
 const React={useEffect(){},useMemo:fn=>fn(),useRef(v){const j=cursor++;return slots[j]??={current:v}},useState(v){const j=cursor++;if(!(j in slots))slots[j]=v;return [slots[j],x=>{slots[j]=x}]}};
 const gameId='test',opts={gameId,activeGameRef:{current:gameId},call:async()=>({songs:[],books:[]}),stripStorySources:v=>v};
 const t=turn(),node={},currentTarget={closest:()=>({querySelector:()=>({contains:x=>x===node})})};
 const old=globalThis.window;
 try{
  globalThis.window={getSelection:()=>({anchorNode:node,focusNode:node,toString:()=> '只收这两行\n远山外'})};
  const view=useLyrics(React,opts);view.pick(t,{type:'pointerdown',currentTarget});globalThis.window.getSelection=()=>null;
  view.pick(t,{type:'click',currentTarget});await new Promise(resolve=>setImmediate(resolve));cursor=0;
  assert.equal(useLyrics(React,opts).dialog.draft.rows[0].body,'只收这两行\n远山外');
 }finally{if(old===undefined)delete globalThis.window;else globalThis.window=old;}
});
test('同名稿明确选更新后还需确认，默认不覆盖玩家笔记',async()=>{
 const rows=lyricRows(turn(),turn().body);let saved=[];
 const render=mount('Collect',{draft:{rows,scan:false},index:{songs:[{title:'纸飞机',id:'prior',lines:2,updatedAt:93,meta:{编曲:'保留'}}],books:[]},save:songs=>{saved=songs}});
 assert.match(text(render()),/可能是完整版/);const select=walk(render()).find(x=>x.type==='select');select.props.onChange({target:{value:'prior'}});
 await by(render(),'确认收藏（1）').props.onClick();assert.equal(saved.length,0);assert.match(text(render()),/勾选确认更新/);
 walk(render()).filter(x=>x.props.type==='checkbox').at(-1).props.onChange({target:{checked:true}});await by(render(),'确认收藏（1）').props.onClick();assert.equal(saved[0].expectedAt,93);assert.equal(saved[0].meta.编曲,'保留');
});
test('并发确认同一首歌词只留一篇；指定其他笔记本不会创建默认歌词本',async t=>{
 const {save,call}=await rig(t);const song={...draft(),bookId:'default'};await Promise.all([save(song),save(song)]);
 const list=await call('notesList');assert.equal(list.items.length,1);assert.equal(list.books.length,1);assert.equal(list.items[0].bookId,'default');
});

const guidedSong=`:::lyrics
演唱：叶扬
〔拍感〕1=C，4/4，76 BPM
[主歌]
〔配器〕第一拍只有毡槌敲出的琴音。
〔旋律〕从中音往上抬，尾字拖两拍，留一拍换气。
雨声／落进杯底
〔哼唱〕3 5 ／ 6 5 ｜ 3 2 — 0
[副歌]
〔配器〕唱到“天”时鼓刷才扫过来。
〔旋律〕跳到高音，再一级一级走下来。
天亮／就要出发
〔哼唱〕5 1′ ／ 7 6 ｜ 5 3 — 0
:::`;
test('跟唱谱：分段听感与谱行默认展开，纯词去提示，原有标点保留，不把导语当歌名',()=>{
 const raw='她戴好耳机。\n'+guidedSong+'\n她按下暂停。',part=lyricSpans(raw)[0];
 assert.equal(lyricTitle(part),'雨声落进杯底');assert.equal(lyricLineCount(part.body),2);
 assert.equal(lyricPlain(part.body),'[主歌]\n雨声落进杯底\n[副歌]\n天亮就要出发');
 assert.equal(lyricPlain('旧词／原样\n配器：唱出这一句'),'旧词／原样\n配器：唱出这一句');
 assert.equal(lyricSpans(':::lyrics\n[前奏]\n〔配器〕一声钢琴。\n〔旋律〕上行。\n:::').length,0);
 assert.equal(splitStory(raw+'\n[行动选项]\n[稳健路线] 继续播放').body,raw);
 for(const note of [false,true]){
  const view=mount('Card',{song:part,note}),tree=view(),cls=key=>walk(tree).filter(n=>n.props.className===key);
  assert.equal(cls('sim-song-tune').length,2);assert.equal(cls('sim-song-guide').length,5);
  assert.match(text(tree),/do re mi/);assert.match(text(tree),/雨声／落进杯底/);assert.equal(text(cls('sim-song-chorus')),'天亮／就要出发');
  if(!note){by(tree,'阅读模式').props.onClick();assert.match(text(walk(view()).find(n=>n.props.role==='dialog')),/5 1′ ／ 7 6/);}
 }
 assert.doesNotMatch(text(mount('Card',{song:draft()})()),/do re mi/);
});
test('跟唱谱随收藏全文保存，索引只计唱词，重读和去重不改正式剧情',async t=>{
 const {s,e,call,save}=await rig(t);s.transcript=[turn(0,guidedSong)];e.seed('test',s);const before=e.getState('test');
 const row=draft(s.transcript[0]),saved=(await save(row)).results[0].item;
 assert.equal(saved.lines,2);assert.equal(saved.title,'雨声落进杯底');assert.equal(saved.meta.演唱,'叶扬');
 assert.equal((await call('notesGet',{id:saved.id})).body,row.body);assert.equal((await save(row)).results[0].duplicate,true);
 assert.deepEqual(e.getState('test'),before);assert.equal(e.requests.length,0);
});
test('只重写也收到跟唱格式，模型桩返回的配器、简谱及断句原样落档',async t=>{
 const body='她轻轻数了四拍。\n'+guidedSong+'\n尾音散尽，她把手从琴键上挪开。';
 const e=await createHarness({stream:()=> (async function*(){yield{type:'text-delta',index:0,text:body};yield{type:'finish',reason:{kind:'stop'}};})()});t.after(e.cleanup);
 const s=e.api.defaultState();s.phase='play';s.config.toolMode=false;s.transcript=[turn(0,body)];s.story.current_message_index=1;e.seed('test',s);
 await e.call('regenFrom',{gameId:'test',seq:0,rewrite:true});assert.equal(e.requests.length,1);
 assert.match(e.requests[0].system,/跟唱谱/);assert.match(e.requests[0].system,/〔配器〕/);assert.equal(e.getState('test').transcript[0].body,body);
});
