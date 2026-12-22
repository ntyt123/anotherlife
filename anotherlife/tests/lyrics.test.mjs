import test from 'node:test';
import assert from 'node:assert/strict';
import {createHarness,clone} from './harness.mjs';
import {loadClient} from './client-harness.mjs';
import {lyricSpans,lyricGroups,lyricSource,lyricMark,lyricPlain,lyricTitle,lyricLineCount} from '../lib/lyrics.mjs';
import {lyricRows,lyricMatches,createLyricViews,LYRIC_CSS} from '../lib/lyrics-client.js';
import {scoreKey,scorePhrase,scoreRows,scoreWrap,scoreSystems} from '../lib/lyrics-score.js';
import {splitStory} from '../lib/story-parser.mjs';
const stanza=n=>':::lyrics\n歌名：纸飞机\n作词：乔芒\n演唱：叶扬\n\n[主歌]\n'+Array.from({length:n},(_,i)=>'窗外的风把页码翻到第'+(i+1)+'行').join('\n')+'\n\n[副歌]\nCome home, my little kite\n渡过第七座桥\n:::';
const turn=(seq=0,body=stanza(44))=>({role:'assistant',seq,textVersion:'v'+seq,body,options:[],issues:[],diffs:[{path:['world','当前日期时间'],to:'2027年2月3日'}]});
const draft=(t=turn())=>{const {title,body,meta}=lyricRows(t,t.body)[0];return {title,body,meta,source:lyricSource(t)};};
const walk=x=>Array.isArray(x)?x.flatMap(walk):x&&typeof x==='object'?[x,...walk(x.kids)]:[];
const text=x=>Array.isArray(x)?x.map(text).join(''):x&&typeof x==='object'?text(x.kids):String(x??'');
const by=(tree,word)=>walk(tree).find(n=>n.type==='button'&&text(n)===word);
function mount(name,props){
 const hooks=[];let i=0;
 const React={createElement:(type,props,...kids)=>({type,props:props||{},kids}),useState(init){const j=i++;if(!(j in hooks))hooks[j]=typeof init==='function'?init():init;return[hooks[j],v=>{hooks[j]=typeof v==='function'?v(hooks[j]):v}];},useEffect(){i++;},useRef(v){const j=i++;return hooks[j]??={current:v}}};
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
   for(const part of [':::lyrics','不为格式添加歌曲','〔拍感〕','〔配器〕','〔乐谱〕','清唱','断句','音节','由作品与情境决定','不照搬','不硬凑'])assert.ok(prompt.includes(part),part);
   const pieces=prompt.split('【歌曲呈现 · 词谱】');assert.equal(pieces.length,2);
   const rules=pieces[1].split('\n【')[0];assert.doesNotMatch(rules,/〔哼唱〕|〔旋律〕|换气|每段都要|〔唱法〕/);
   const example=scoreRows(rules.split('\n')).find(x=>x.bars);
   assert.ok(example);assert.equal(example.bars.length,2);assert.equal(example.bars.flat().map(n=>n.word).join(''),example.line);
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
  assert.equal(cls('sim-score-phrase').length,2);assert.equal(cls('sim-score-arr').length,2);
  assert.match(text(tree),/第一拍只有毡槌/);assert.match(text(tree),/跳到高音/);assert.doesNotMatch(text(tree),/do re mi/);
  assert.deepEqual(cls('sim-score-phrase').map(n=>n.props['aria-label']),['雨声／落进杯底','天亮／就要出发']);
  if(!note){by(tree,'阅读模式').props.onClick();assert.equal(walk(walk(view()).find(n=>n.props.role==='dialog')).filter(n=>n.type==='svg').length,2);}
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
test('只重写也收到词谱格式，模型桩返回的配器、简谱及断句原样落档',async t=>{
 const body='她轻轻数了四拍。\n'+guidedSong+'\n尾音散尽，她把手从琴键上挪开。';
 const e=await createHarness({stream:()=> (async function*(){yield{type:'text-delta',index:0,text:body};yield{type:'finish',reason:{kind:'stop'}};})()});t.after(e.cleanup);
 const s=e.api.defaultState();s.phase='play';s.config.toolMode=false;s.transcript=[turn(0,body)];s.story.current_message_index=1;e.seed('test',s);
 await e.call('regenFrom',{gameId:'test',seq:0,rewrite:true});assert.equal(e.requests.length,1);
 assert.match(e.requests[0].system,/歌曲呈现 · 词谱/);assert.match(e.requests[0].system,/〔配器〕/);assert.equal(e.getState('test').transcript[0].body,body);
});

const scoreSong=`:::lyrics
歌名：夜渡
作曲：白杏
〔拍感〕1=G，3/4，88 BPM · 民谣
[引子]
〔配器〕1–2｜中提琴｜拨弦
〔配器〕第2小节｜木吉他｜低音切入
[主歌 A]
风吹／过岸
〔乐谱〕3 5:2 ｜ 6 5:2
〔拍感〕1=Eb · 6/8
[尾奏]
〔配器〕只留木吉他
Hey, you!
〔乐谱〕1′:1.5 7:1 0:0.5
:::`;
test('同份词谱用于正文、阅读模式、收藏，配器随段变化，纯词和收起不改源文',async t=>{
 const {e,s,call,save}=await rig(t);s.transcript=[turn(0,scoreSong)];e.seed('test',s);
 const song=draft(s.transcript[0]);assert.equal(lyricLineCount(song.body),2);
 assert.equal(lyricPlain(song.body),'[引子]\n[主歌 A]\n风吹过岸\n[尾奏]\nHey, you!');
 const row=(await save(song)).results[0].item;assert.equal(row.lines,2);
 const item=await call('notesGet',{id:row.id});assert.equal(item.body,song.body);assert.equal(item.lyric.meta.作曲,'白杏');
 for(const note of [false,true]){
  const view=mount('Card',{song:note?{...item.lyric,title:item.title,body:item.body}:song,note});
  const start=view();assert.equal(by(start,'五线谱').props['aria-pressed'],true);assert.match(text(start),/中提琴/);assert.match(text(start),/只留木吉他/);
  assert.doesNotMatch(text(start),/播放|试听|怎么唱|〔乐谱〕|〔配器〕/);
  assert.equal(walk(start).filter(n=>n.type==='svg').length,2);assert.ok(walk(start).some(n=>n.type==='ellipse'));
  assert.equal(walk(start).filter(n=>n.type==='audio'||n.props.dangerouslySetInnerHTML).length,0);
  by(start,'简谱').props.onClick();assert.ok(by(view(),'简谱').props['aria-pressed']);assert.ok(!walk(view()).some(n=>n.type==='ellipse'));
  by(view(),'纯歌词').props.onClick();assert.match(text(view()),/风吹过岸/);assert.doesNotMatch(text(view()),/木吉他|民谣|88 BPM/);assert.ok(!walk(view()).some(n=>n.type==='svg'));
  by(view(),'五线谱').props.onClick();assert.equal(walk(view()).filter(n=>n.type==='svg').length,2);
  if(!note){by(view(),'收起').props.onClick();assert.equal(walk(view()).filter(n=>n.type==='svg').length,0);}
 }
 assert.equal(e.requests.length,0);assert.equal(e.getState('test').transcript[0].body,scoreSong);
});
test('调性、还原号、升降八度、附点、旧谱分拍延音和非四拍子',()=>{
 const k=scoreKey('1=D 4/4'),p=scorePhrase('山河／无尽','3 b3 3 1′',k)[0];
 assert.deepEqual(p.map(n=>[n.step,n.sign]),[[3,'♯'],[3,'♮'],[3,'♯'],[8,undefined]]);
 assert.equal(p[2].word,'／无');assert.equal(scorePhrase('山','1,:4',k)[0][0].step,-6);
 const flat=scorePhrase('山河','1:1.5 2:1 0:0.5',scoreKey('1=B♭ · 6/8'))[0];assert.equal(flat[0].sign,'♭');assert.equal(flat[0].dot,true);assert.equal(flat[2].word,'');
 const old=scorePhrase('山河远','(3 5) 6 —',scoreKey('1=C，3/8'),true);assert.deepEqual(old[0].map(n=>n.d),[.25,.25,1]);
 assert.equal(scorePhrase('花开','1 2',scoreKey('1=C 2/4'))[0].length,2);
 const pickup=scorePhrase('雨声','… 1 ｜ 3 ~5:2 …',k);
 assert.deepEqual(pickup.flat().map(n=>n.word),['雨','声','']);assert.equal(pickup[1][1].extend,true);
 for(const notes of ['~1 3 4 0','1 0 ~5 3','1 | 3 ~5:2','… 1 | 3 | ~5 …'])assert.equal(scorePhrase('雨声',notes,k),null);
});
test('散板、未谱、节拍错误、未知调、漏词、非法谱行逐句原文回退，不误吞后一段',()=>{
 const k=scoreKey('1=C 4/4');for(const raw of ['','1','1 2','1:2 2:2 |','1 2 3 4 5','1:0 2 3 4','1 2 3 4 | | 1 2','8 2 3 4','1 2 (3 4','1 2 3 0','<img src=x>','x'.repeat(5000)])assert.equal(scorePhrase('一二三四',raw,k),null,raw);
 const raw='〔拍感〕散板\n无人声的街\n〔乐谱〕1 2 3 4\n〔拍感〕1=C 4/4\n不等风来\n〔乐谱〕1 2\n等雨归来\n〔乐谱〕1 2 3 4';
 const view=mount('Card',{song:{body:raw,title:''}}),tree=view();assert.equal(walk(tree).filter(n=>n.type==='svg').length,1);
 assert.match(text(tree),/无人声的街〔乐谱〕1 2 3 4/);assert.match(text(tree),/不等风来〔乐谱〕1 2/);
 const noScore=mount('Card',{song:{body:'〔配器〕清唱\n半句词',title:''}})();assert.ok(by(noScore,'原文'));assert.ok(!by(noScore,'五线谱'));assert.match(text(noScore),/半句词/);
});

test('手机密集小节按拍续行，不复制音符、不打断单音词，横屏宽度足够时还原',()=>{
 const key=scoreKey('1=C 4/4'),words='让灯火再停留一晚';
 const bar=scorePhrase(words,'1:0.5 2:0.5 3:0.5 4:0.5 5:0.5 6:0.5 7:0.5 1′:0.5',key)[0];
 const snapshot=structuredClone(bar),h=(type,props,...kids)=>({type,props,kids});
 for(const numeric of [false,true]){
  for(const width of [200,232,268,310,360,600]){
   const parts=scoreWrap(bar,key,numeric,width);assert.deepEqual(parts.flat(),snapshot);
   assert.equal(parts.flat().map(n=>n.word).join(''),words);
   assert.ok(parts.every(p=>p.length>0&&p.length%2===0));
   const tree=scoreSystems(h,[bar],key,numeric,width),svg=walk(tree).filter(n=>n.type==='svg');
   assert.equal(svg.length,parts.length);assert.ok(svg.every(x=>parseFloat(x.props.style.minWidth)<=width));
   assert.equal(walk(tree).filter(n=>n.props?.className==='sim-score-more').length,parts.length-1);
  }
 }
 assert.deepEqual(scoreWrap(bar,key,false,232).map(g=>g.length),[4,4]);
 assert.equal(scoreWrap(bar,key,false,600).length,1);assert.deepEqual(bar,snapshot);
 const compound=scoreKey('1=D 6/8'),six=scorePhrase('灯火依旧微凉','3:0.5 3:0.5 3:0.5 2:0.5 2:0.5 1:0.5',compound)[0];
 assert.deepEqual(scoreWrap(six,compound,false,238).map(g=>g.length),[3,3]);
 assert.deepEqual(scoreWrap(six,compound,false,50).flat(),six);
});
test('窄屏正文与阅读弹层分别测宽，旋转重排，关闭断开监听，不影响正文模式',t=>{
 const live=new Map(),old=globalThis.ResizeObserver;
 globalThis.ResizeObserver=class{constructor(fn){this.fn=fn}observe(el){this.el=el;live.set(el,this.fn)}disconnect(){live.delete(this.el)}};
 t.after(()=>{if(old===undefined)delete globalThis.ResizeObserver;else globalThis.ResizeObserver=old});
 const state=[],pending=[];let cursor=0;
 const React={createElement:(type,props,...kids)=>({type,props:props||{},kids}),useState(init){const i=cursor++;return[state[i]??=init,v=>{state[i]=v}]},useRef(v){const i=cursor++;return state[i]??={current:v}},useEffect(fn,[active]){const i=cursor++;if(state[i]?.active!==active)pending.push(()=>{state[i]?.clean?.();state[i]={active,clean:fn()}})}};
 const {Card}=createLyricViews(React),song={body:'〔拍感〕1=C 4/4\n让灯火再停留一晚\n〔乐谱〕1:0.5 2:0.5 3:0.5 4:0.5 5:0.5 6:0.5 7:0.5 1′:0.5'};
 const inline={clientWidth:232},reader={clientWidth:390};
 const render=()=>{cursor=0;const tree=Card({song});walk(tree).filter(x=>x.props?.ref).forEach((node,i)=>node.props.ref.current=i?reader:inline);pending.splice(0).forEach(run=>run());return tree};
 const fragments=()=>walk(render()).filter(x=>x.props?.className==='sim-song-lines sim-score').map(x=>walk(x).filter(y=>y.type==='svg').length);
 render();assert.deepEqual(fragments(),[2]);assert.equal(live.size,1);by(render(),'阅读模式').props.onClick();render();assert.deepEqual(fragments(),[2,1]);assert.equal(live.size,2);
 inline.clientWidth=650;live.get(inline)();assert.deepEqual(fragments(),[1,1]);reader.clientWidth=260;live.get(reader)();assert.deepEqual(fragments(),[1,2]);
 by(render(),'关闭').props.onClick();render();assert.equal(live.size,1);assert.ok(by(render(),'五线谱').props['aria-pressed']);
 by(render(),'收起').props.onClick();render();assert.equal(live.size,0);
 assert.match(LYRIC_CSS,/safe-area-inset-bottom/);assert.match(LYRIC_CSS,/min-height:44px/);assert.match(LYRIC_CSS,/overscroll-behavior:contain/);
});

const afterShow=`〔拍感〕1=bE · 4/4 · 78 BPM
〔配器〕前奏4小节｜Fender Rhodes电钢、磁带底噪｜复古电子管饱和，微拖拍和弦铺底
[主歌一]
〔配器〕第1小节｜原声鼓组（鼓边轻叩与细踩镲）、电贝斯｜低频收紧，留出人声气口
掌声退在／遮阳帘／外头
〔乐谱〕0:0.5 3,:0.5 5,:0.5 6,:0.5 1:0.5 6,:0.5 5,:0.5 3,:0.5 ｜ 5, 3, 0:2
脚跟悄悄／松开／鞋后帮
〔乐谱〕0:0.5 3,:0.5 5,:0.5 6,:0.5 2:0.5 1:0.5 6,:0.5 5,:0.5 ｜ 6,:1.5 5,:0.5 0:2
〔配器〕第5小节｜清音Fender电吉他｜乐句空当处轻扫蓝调滑音过门
亮片卸掉／眼尾还／发涩
〔乐谱〕0:0.5 6,:0.5 1:0.5 2:0.5 3:0.5 2:0.5 1:0.5 6,:0.5 ｜ 5, 6, 0:2`;
test('降 E 旧稿可直接绘制三句六小节，词谱、配器与收藏正文不变',()=>{
 const rows=scoreRows(afterShow.split('\n')).filter(r=>r.bars);assert.equal(rows.length,3);
 for(const {line,key,bars} of rows){
  assert.deepEqual(key,{root:2,octave:4,alter:-1,top:4,bottom:4});
  assert.deepEqual(bars.map(bar=>bar.reduce((v,n)=>v+n.d,0)),[4,4]);
  assert.equal(bars.flat().filter(n=>n.word).length,9);
  assert.equal(bars.flatMap(bar=>scoreWrap(bar,key,false,230)).flat().map(n=>n.word).join(''),line);
 }
 assert.equal(rows[0].bars[0][4].sign,'♭');assert.equal(rows[0].bars[0][1].up,-1);
 for(const note of [false,true]){
  const song=Object.freeze({body:afterShow}),view=mount('Card',{song,note});const tree=view();
  assert.ok(by(tree,'五线谱').props['aria-pressed']);assert.equal(walk(tree).filter(n=>n.type==='svg').length,3);
  assert.match(text(tree),/Fender Rhodes/);assert.doesNotMatch(text(tree),/〔乐谱〕|已保留原谱/);
  by(tree,'简谱').props.onClick();assert.equal(walk(view()).filter(n=>n.type==='svg').length,3);
  if(!note){by(view(),'阅读模式').props.onClick();assert.equal(walk(view()).filter(n=>n.type==='svg').length,6);by(view(),'关闭').props.onClick();}
  by(view(),'纯歌词').props.onClick();assert.match(text(view()),/掌声退在遮阳帘外头/);assert.equal(song.body,afterShow);
 }
});
test('前后置升降号、中文调名、全角谱号和时值仅在读谱时等价，保留旧 B 音和低八度逗号',()=>{
 for(const [expected,names] of [['Eb',['bE','♭E','E♭','降E','Ｅｂ']],['F#',['#F','♯F','F♯','升F','＃Ｆ']],['Bb',['bB','♭B','降B']],['B',['b','B']]]){
  for(const name of names)assert.deepEqual(scoreKey('１＝'+name+'３ · ４／４'),scoreKey('1='+expected+'3 4/4'),name);
 }
 for(const name of ['bE#','♭E♭','C##','H','bH','降降E','F#7','bEm'])assert.equal(scoreKey('1='+name+' 4/4'),null,name);
 const k=scoreKey('1=bE 4⁄4');assert.ok(k);
 const plain=scorePhrase('明日再见','3,:0.5 5,:0.5 6,:3 | 1:4',k);
 assert.ok(plain);assert.deepEqual(scorePhrase('明日再见','３，：０．５ ５， ： ．５ ６，：３ │ １：４',k),plain);
});
test('逐句显示回退原因，原谱仍可读；恢复拍感后正常出谱，纯歌词和未谱稿不显示诊断',()=>{
 const body='〔拍感〕散板\n月光\n〔乐谱〕1 2\n〔拍感〕1=♭E 4/4\n灯火\n〔乐谱〕1 2\n岸边\n〔乐谱〕1:4\n回声\n〔乐谱〕x 2\n风起\n〔乐谱〕1:2 2:2';
 const view=mount('Card',{song:{body}}),tree=view();assert.equal(walk(tree).filter(n=>n.type==='svg').length,1);
 for(const term of ['未识别调号或拍号','第1小节拍数','歌词音节','音符或时值','〔乐谱〕x 2'])assert.ok(text(tree).includes(term),term);
 by(tree,'纯歌词').props.onClick();assert.doesNotMatch(text(view()),/已保留原谱|〔乐谱〕/);
 const unsung=mount('Card',{song:{body:'〔拍感〕散板\n还没谱曲'}})();assert.doesNotMatch(text(unsung),/已保留原谱/);
});

const scoreNodes=(tree,type)=>walk(tree).filter(n=>n.type===type);
const scoreText=(tree,size)=>scoreNodes(tree,'text').filter(n=>n.props.fontSize===size);
const scoreLines=(tree,weight)=>scoreNodes(tree,'path').filter(n=>n.props.strokeWidth===weight);
const scoreH=(type,props,...kids)=>({type,props,kids});
test('超宽屏两个小节合绘，五线贯通，谱号唯一，歌词同高无斜线，原断句保留',()=>{
 const rows=scoreRows(afterShow.split('\n')).filter(row=>row.bars);
 for(const [i,row] of rows.entries()){
  const {line,bars,key,showMeter}=row,copy=structuredClone(bars);
  const tree=scoreSystems(scoreH,bars,key,false,2307,showMeter),svg=scoreNodes(tree,'svg');
  assert.equal(svg.length,1);assert.equal(scoreNodes(tree,'ellipse').length,9);
  assert.equal(scoreNodes(tree,'path').filter(n=>n.props.fillRule==='evenodd').length,1);
  assert.deepEqual(scoreText(tree,23).map(text),i?[]:['4','4']);
  const staff=scoreLines(tree,.85),width=Number(svg[0].props.viewBox.split(' ')[2]);assert.equal(staff.length,5);
  for(const rule of staff)assert.ok(rule.props.d.startsWith('M4 ')&&rule.props.d.includes('L'+(width-5)+' '));
  assert.equal(scoreLines(tree,1.3).length,3); // 首、两小节间、尾
  const lyrics=scoreText(tree,18);assert.equal(new Set(lyrics.map(n=>n.props.y)).size,1);
  assert.equal(text(lyrics),line.replaceAll('／',''));assert.deepEqual(bars,copy);
  const numeric=scoreSystems(scoreH,bars,key,true,2307,showMeter);assert.equal(scoreNodes(numeric,'svg').length,1);
  assert.equal(text(scoreText(numeric,18)),text(lyrics));assert.equal(scoreLines(numeric,1.3).length,3);
 }
});
test('只在初始及转拍时标拍号；换调、重复拍感与未谱词行不重复或吞掉拍号',()=>{
 const song={body:'〔拍感〕1=C 4/4\n山／河\n〔乐谱〕1:2 2:2\n〔拍感〕1=bE 4/4\n风/雨\n〔乐谱〕3:2 5:2\n〔拍感〕1=D 3/4\n没有谱的过门\n天晴\n〔乐谱〕3 2:2'};
 const tree=mount('Card',{song})();assert.deepEqual(scoreText(tree,23).map(text),['4','4','3','4']);
 assert.equal(text(scoreText(tree,18)),'山河风雨天晴');assert.match(song.body,/风\/雨/);
});
test('按整小节换行，过密时续上小节并利用剩余空间，不丢拍也不添小节线',()=>{
 const {bars,key}=scoreRows(afterShow.split('\n')).find(row=>row.bars);
 const narrow=scoreSystems(scoreH,bars,key,false,300),wide=scoreSystems(scoreH,bars,key,false,400);
 for(const tree of [narrow,wide]){
  assert.equal(tree.length,2);assert.equal(text(scoreText(tree,18)),'掌声退在遮阳帘外头');
  assert.equal(scoreText(tree,23).length,2);assert.equal(scoreNodes(tree,'ellipse').length,9);
  assert.equal(scoreLines(tree,.85).length,10);
 }
 assert.deepEqual(narrow.map(x=>scoreLines(x,1.3).length),[1,2]);assert.match(text(narrow[1]),/续上小节/);
 assert.deepEqual(wide.map(x=>scoreLines(x,1.3).length),[2,2]);assert.doesNotMatch(text(wide),/续上小节/);
});
