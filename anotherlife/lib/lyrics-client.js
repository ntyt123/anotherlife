import {lyricGuide,lyricPlain,lyricLineCount,lyricSection,lyricCredits,lyricMark,lyricTitle,lyricFields,lyricGroups,lyricSpans,lyricSource} from './lyrics.mjs';

import {scoreRows,scoreSystems,SCORE_CSS} from './lyrics-score.js';
export const LYRIC_CSS=SCORE_CSS+`
.sim-acts-inline{max-width:100%;flex-wrap:wrap;justify-content:flex-end}.sim-role:has(.sim-song-extract){flex-wrap:wrap}
.sim-song{position:relative;min-width:0;margin:1.2em 0;padding:1.25em 1.4em;border:1px solid var(--sim-bd);border-radius:16px;background:linear-gradient(140deg,#c1935517,transparent 55%,#859dd015),var(--sim-bg2);color:var(--sim-t);overflow-wrap:anywhere;white-space:normal;text-indent:0;line-height:1.9}
.sim-song:before{content:'';position:absolute;right:1em;top:1em;width:4.2em;height:4.2em;border-radius:50%;background:radial-gradient(circle,transparent 5%,var(--sim-ac) 6% 24%,transparent 25%),repeating-radial-gradient(circle,currentColor 0 1px,transparent 2px 4px);opacity:.14;pointer-events:none}
.sim-song-head{padding-right:4em;line-height:1.55;margin-bottom:.7em}.sim-song-title{font-family:Georgia,'Noto Serif SC','Songti SC',serif;font-weight:700;font-size:1.28em;letter-spacing:.04em}
.sim-song-meta{font-size:.83em;opacity:.8;white-space:pre-wrap}.sim-song-lines{white-space:pre-wrap;line-height:1.95;letter-spacing:.03em;padding:.7em 0;text-indent:0;border-top:1px solid var(--sim-bd);user-select:text}
.sim-song-section{display:inline-block;letter-spacing:.08em;font-size:.82em;font-weight:bold;color:var(--sim-ac);padding-top:.45em}.sim-song-chorus{font-weight:600}.sim-song.compact{padding:.6em 1em;border-left:3px solid var(--sim-ac);border-radius:4px}.sim-song.compact:before{display:none}.sim-song.compact .sim-song-lines{border:0}
.sim-song-tools{display:flex;flex-wrap:wrap;align-items:center;gap:8px;white-space:normal}.sim-song-tools button,.sim-song-pick button{font:inherit;font-size:var(--sim-fs-2);color:inherit;padding:6px 11px;min-height:34px;border:1px solid var(--sim-bd);background:var(--sim-bg);border-radius:10px;cursor:pointer;overflow-wrap:anywhere}.sim-song-tools button:first-child{color:var(--sim-ac);font-weight:700}
.sim-song-fields{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,155px),1fr));gap:8px;margin:8px 0}.sim-song-fields label,.sim-song-pick{font-size:var(--sim-fs-2);display:grid;gap:4px;min-width:0;overflow-wrap:anywhere}.sim-song-fields input,.sim-song-fields select,.sim-song-draft{display:block;width:100%;min-width:0;box-sizing:border-box;background:var(--sim-bg);border:1px solid var(--sim-bd);color:var(--sim-t);padding:8px;border-radius:8px;font:inherit}
.sim-song-pick{padding:10px 0;border-bottom:1px solid var(--sim-bd)}.sim-song-draft{resize:vertical;min-height:12em;line-height:1.7;font-size:var(--sim-fs-3)}.sim-song-status{font-size:var(--sim-fs-2);color:var(--sim-ac)}.sim-song-dialog .sim-modal-b{min-height:0;overflow:auto;overscroll-behavior:contain}.sim-song-dialog footer{padding:12px 16px;flex:none}.sim-song-dialog button:disabled{opacity:.5;cursor:default}.sim-song-note .sim-note-b{overflow:auto}.sim-song-note .sim-song{margin:0}.sim-song-note .sim-note-prev{padding:0}.sim-song-note .sim-note-body,.sim-song-note .sim-note-prev{flex:1 0 38vh;min-height:38vh;max-height:none}.sim-song-note .sim-note-foot{flex-wrap:wrap}.sim-note-filters{flex-wrap:wrap}.sim-note-filters input[type=search]{flex:1;min-width:min(100%,155px)}.sim-song-dialog .sim-song-pick{flex:none}.sim-song-note .sim-note-b>*{flex-shrink:0}
.sim-song,.sim-song-lines,.sim-song-tools,.sim-song-note .sim-note-prev,.sim-song-reading .sim-modal,.sim-song-reading .sim-modal-b{box-sizing:border-box;min-width:0;max-width:100%}
.sim-song-reading .sim-modal{max-width:860px}.sim-song-reading .sim-modal-b{display:block;overscroll-behavior:contain}.sim-song-reading .sim-song-head{padding-right:0}
.sim-song-tools>*{min-width:0;max-width:100%;overflow-wrap:anywhere}.sim-song-tools button,.sim-song-pick button{white-space:normal}
@media(max-width:650px){.sim-song{padding:10px 8px}.sim-song-head{padding-right:2.4em}.sim-song:before{width:2.5em;height:2.5em;right:.5em}.sim-song-fields input,.sim-song-fields select,.sim-song-draft{font-size:16px}.sim-song-dialog .sim-modal-b{padding:10px}}
@media(max-width:650px),(pointer:coarse),(max-height:480px){
 .sim-song-reading.sim-mask,.sim-song-collect.sim-mask{padding:max(6px,env(safe-area-inset-top,0px)) max(6px,env(safe-area-inset-right,0px)) max(6px,env(safe-area-inset-bottom,0px)) max(6px,env(safe-area-inset-left,0px))}
 .sim-song-reading .sim-modal,.sim-song-collect .sim-modal{min-width:0;max-height:100%;box-sizing:border-box}.sim-song-reading .sim-modal{height:100%}
 .sim-song-reading .sim-modal-b{padding:10px}.sim-song-reading .sim-modal-h,.sim-song-dialog .sim-modal-h{padding:5px 10px}
 .sim-song-reading .sim-modal-h button,.sim-song-dialog .sim-modal-h button{min-width:52px;min-height:44px;background:#ffffff24;border:1px solid #ffffff77;border-radius:10px;color:inherit;font:inherit;flex:none}
 .sim-song-tools button,.sim-song-pick button,.sim-song-note .sim-modal-x{min-height:44px;min-width:44px;touch-action:manipulation}
 .sim-song>.sim-song-tools{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,105px),1fr));gap:6px}.sim-song>.sim-song-tools button{font-size:max(14px,var(--sim-fs-2));line-height:1.4;padding:6px}.sim-song>.sim-song-tools span{grid-column:1/-1}.sim-song>.sim-song-tools span:empty{display:none}
 .sim-song-note .sim-note-b{min-width:0;overscroll-behavior:contain}.sim-song-note .sim-note-prev{flex:0 0 auto;min-height:0;overflow:visible}.sim-song-note .sim-note-foot{min-width:0}
 .sim-song-dialog footer{padding:8px;max-height:30vh;max-height:30dvh;overflow:auto}
}
`;
export function lyricRows(t,text,scan=false){
 const parts=lyricSpans(text),source=lyricSource(t);
 const groups=lyricGroups(parts).map(x=>({...x,source}));
 if(!scan&&!groups.length&&text.trim())groups.push({...lyricFields(text.split(/\r?\n/)),source,parts:[],strong:false});
 return groups;
}
export function lyricMatches(it,turns){return !!it?.source?.version&&turns.some(t=>t.role==='assistant'&&t.seq===it.source.seq&&t.textVersion===it.source.version);}
export function createLyricViews(React){
 const h=React.createElement;
 const btn=(text,onClick,disabled=false)=>h('button',{type:'button',onClick,disabled},text);
 const info=song=>Object.entries(song.meta||{}).filter(([,v])=>v).map(([k,v])=>k+'：'+v).join('\n');
 const sourceText=s=>s?'第'+s.seq+'轮'+(s.date?' · '+s.date:''):'';
 function Fields({song,change,books}){
  const input=(name,value,fn,max=120)=>h('label',{key:name},name,h('input',{'aria-label':name,value:value||'',maxLength:max,onChange:e=>fn(e.target.value)}));
  return h('div',{className:'sim-song-fields'},books?input('歌名',song.title,title=>change({title}),200):null,
   [...lyricCredits,...(song.meta?.原唱?['原唱']:[])].map(name=>input(name,song.meta?.[name],value=>change({meta:{...song.meta,[name]:value}}))),
   books?input('分类',song.category,category=>change({category}),40):null,
   books?h('label',null,'笔记本',h('select',{'aria-label':'收藏到笔记本',value:song.bookId||'',onChange:e=>change({bookId:e.target.value})},h('option',{value:''},'🎵 歌词本（默认）'),books.filter(x=>x.name!=='🎵 歌词本'||song.bookId===x.id).map(x=>h('option',{key:x.id,value:x.id},x.name)))):null);
 }
 // 阅读弹窗和嵌入卡片的实际宽度不同，独立监听，关闭时释放。
 function useScoreWidth(active){
  const ref=React.useRef(null),[width,setWidth]=React.useState(0);
  React.useEffect(()=>{
   const el=ref.current;if(!active||!el)return;
   const measure=()=>{if(el.clientWidth>0)setWidth(el.clientWidth);};
   measure();
   if(typeof ResizeObserver==='function'){
    const observer=new ResizeObserver(measure);observer.observe(el);return ()=>observer.disconnect();
   }
   window.addEventListener('resize',measure);return ()=>window.removeEventListener('resize',measure);
  },[active]);
  return {ref,width};
 }
 function Card({song,collect,saved,view,back,note=false,fullBody}){
  const [status,setStatus]=React.useState(''),[closed,setClosed]=React.useState(false),[reading,setReading]=React.useState(false);
  const lines=song.body.split('\n'),compact=lines.length<=4&&!note;
  const copy=async(full=false)=>{try{await navigator.clipboard.writeText(full?[song.title&&'歌名：'+song.title,info(song),fullBody||song.body].filter(Boolean).join('\n'):lyricPlain(fullBody||song.body));setStatus('已复制');}catch{setStatus('复制失败，请选中文字复制');}};
  const [mode,setMode]=React.useState('五线谱');
  const formatted=lines.some(x=>lyricGuide.test(x.trim()));
  const rows=formatted&&(!closed||reading)?scoreRows(lines):[],canScore=rows.some(x=>x.bars);
  const tabs=formatted?h('div',{className:'sim-score-tabs'},(canScore?['五线谱','简谱','纯歌词']:['原文','纯歌词']).map(label=>
   h('button',{type:'button',key:label,'aria-pressed':label===(mode==='纯歌词'?mode:canScore?(mode==='简谱'?mode:'五线谱'):'原文'),onClick:()=>setMode(label)},label))):null;
  const plain=mode==='纯歌词';
  const inline=useScoreWidth(canScore&&!closed),reader=useScoreWidth(canScore&&reading);
  function words({ref,width}){
  let chorus=false;
  const content=!formatted||plain?(plain?lyricPlain(song.body).split('\n'):lines).map((line,i,all)=>{
   const heading=lyricSection(line.trim());if(heading)chorus=/副歌|chorus/i.test(line);
   return h('span',{key:i},h('span',{className:heading?'sim-song-section':chorus?'sim-song-chorus':''},line),i<all.length-1?'\n':'');
  }):rows.map(({line,bars,key,kind,heading,arr,reason,showMeter},i)=>{
   if(arr)return h('div',{key:i,className:'sim-score-arr'},arr.map((fields,j)=>{
    const [range,instrument,...detail]=fields;
    return h('div',{key:j},fields.length>=3?h('span',null,h('small',null,range),h('b',null,instrument)):null,fields.length>=3?detail.join(' · '):fields.join(' · '));
   }));
   if(bars)return h('div',{key:i,className:'sim-score-phrase','aria-label':line},scoreSystems(h,bars,key,mode==='简谱',width,showMeter));
   if(heading)chorus=/副歌|chorus/i.test(line);
   if(kind==='拍感')return h('div',{key:i,className:'sim-score-caption'},line.trim().slice(4).trim());
   if(kind)return h('div',{key:i,className:'sim-score-raw'},line,reason?h('small',{className:'sim-score-reason'},reason+'，已保留原谱。'):null);
   return h('div',{key:i,className:heading?'sim-song-section':chorus?'sim-score-text sim-song-chorus':'sim-score-text'},line);
  });
  return h('div',{ref,className:'sim-song-lines'+(formatted?' sim-score':'')},tabs,content);
  }
  const heading=h('div',{className:'sim-song-head'},h('div',{className:'sim-song-title'},'♫ '+(song.title||'歌词')),info(song)?h('div',{className:'sim-song-meta'},info(song)):null);
  return h('section',{className:'sim-song'+(compact&&!formatted?' compact':'')},heading,closed?null:words(inline),
   h('div',{className:'sim-song-tools'},note?null:saved?btn('♥ 已收藏 · 查看笔记',()=>view(saved)):btn('♡ 收藏歌词',collect),
    btn('复制纯歌词',()=>copy()),note?btn('复制完整资料',()=>copy(true)):btn('阅读模式',()=>setReading(true)),
    note?back?btn('返回原文',back):h('span',null,'来源已变更或失效'):btn(closed?'展开全部 '+lines.length+' 行':'收起',()=>setClosed(!closed)),
    note?h('span',{className:'sim-song-meta'},sourceText(song.source)):null,h('span',{role:'status'},status)),
   reading?h('div',{className:'sim-mask sim-song-reading',style:{position:'fixed',zIndex:94},onClick:()=>setReading(false)},h('div',{className:'sim-modal',role:'dialog','aria-label':'歌词阅读','aria-modal':true,onClick:e=>e.stopPropagation()},h('div',{className:'sim-modal-h'},h('b',{className:'who'},'歌词阅读'),btn('关闭',()=>setReading(false))),h('div',{className:'sim-modal-b',style:{overflowY:'auto'}},heading,words(reader)))):null);
 }
 function Collect({draft,index,save,close,view}){
  const [rows,setRows]=React.useState(()=>{
   const seen=new Set(index.songs.map(x=>x.mark));
   return draft.rows.map((x,i)=>{
    const mark=lyricMark(x.body),same=index.songs.some(y=>y.title===lyricTitle(x));
    const checked=!draft.scan||x.strong&&!same&&!seen.has(mark);seen.add(mark);
    return {...x,title:x.title||lyricTitle(x),category:'歌词',bookId:'',checked,more:!draft.scan,order:i};
   });
  });
  const [error,setError]=React.useState(''),[busy,setBusy]=React.useState(false),lock=React.useRef(false);
  const patch=(i,v)=>setRows(old=>old.map((x,j)=>i===j?{...x,...v}:x));
  const chosen=rows.filter(x=>x.checked),selectedMarks=new Set();
  const submit=async()=>{
   if(lock.current)return;lock.current=true;setBusy(true);setError('');
   try{
    if(chosen.some(x=>x.replaceId&&!x.approved))throw Error('请先在对应歌曲下勾选确认更新，或改为另存新版本');
    const songs=chosen.map(({title,body,meta,category,bookId,source,replaceId})=>{
     if(!body.trim())throw Error('歌词不能为空');
     if(title.length>200||Object.values(meta).some(value=>value.length>120))throw Error('歌名限200字、单项署名限120字，请核对后再收藏');
     const prior=index.songs.find(x=>x.id===replaceId&&x.title===title);
     if(replaceId&&!prior)throw Error('请重新核对需要更新的版本');
     return {title,body,meta,category,bookId,source,replaceId,expectedAt:prior?.updatedAt};
    });
    if(encodeURIComponent(JSON.stringify(songs)).replace(/%[0-9A-F]{2}/g,'x').length>240000)throw Error('选中内容过长，请分批收藏');
    await save(songs);
   }catch(e){setError(e.message||String(e));}finally{lock.current=false;setBusy(false);}
  };
  const merge=()=>{
   const first=chosen[0];setRows(rows.map(x=>x===first?{...x,more:true,body:chosen.map(y=>y.body).join('\n\n'),meta:Object.assign({},...chosen.map(y=>y.meta))}:x.checked?{...x,checked:false}:x));
  };
  return h('div',{className:'sim-mask sim-song-collect',style:{zIndex:96}},h('div',{className:'sim-modal sim-song-dialog',role:'dialog','aria-modal':true,'aria-label':'收藏歌词'},
   h('div',{className:'sim-modal-h'},h('strong',{className:'who'},draft.scan?'历史歌词 · '+rows.length+' 个候选':'♫ 收藏歌词'),btn('取消',close,busy)),
   h('div',{className:'sim-modal-b'},!rows.length?'未识别到歌词。可以在单轮叙事上点击 ♫ 手动提取。':h('div',{className:'sim-hint'},'请核对分行和旁白。相同歌词不会重复保存，同名不同稿默认另存。'),
    rows.map((x,i)=>{
     const mark=lyricMark(x.body),match=index.songs.find(y=>y.mark===mark),same=index.songs.filter(y=>y.title===lyricTitle(x));
     const longer=same.some(y=>y.lines>0&&y.lines<lyricLineCount(x.body));
     const repeated=selectedMarks.has(mark);if(x.checked)selectedMarks.add(mark);
     return h('div',{className:'sim-song-pick',key:i},h('div',{className:'sim-song-tools'},h('label',null,h('input',{type:'checkbox',checked:x.checked,disabled:busy,onChange:e=>patch(i,{checked:e.target.checked})}),' '+(x.title||'未命名')+' · '+lyricLineCount(x.body)+' 行'),btn(x.more?'收起预览':'查看 / 编辑',()=>patch(i,{more:!x.more})),match?btn('查看笔记',()=>view(match),busy):null),
      h('span',{className:'sim-song-status'},sourceText(x.source)+' · '+(match||repeated?'可能重复':longer?'同名 · 可能是完整版，可更新原笔记或另存':same.length?'同名 · 核对版本':x.strong?'待收藏':'疑似歌词 · 待确认')+(x.parts?.length>1?' · 已合并 '+x.parts.length+' 段':'')),
      x.more?h('div',null,h(Fields,{song:x,books:index.books,change:v=>patch(i,{...v,...('title'in v?{replaceId:''}:{})})}),
       h('textarea',{className:'sim-song-draft','aria-label':'歌词正文',value:x.body,onChange:e=>patch(i,{body:e.target.value})}),
       !match&&same.length?h('label',null,'同名版本 ',h('select',{className:'sim-select',value:x.replaceId||'',onChange:e=>{const id=e.target.value,old=same.find(y=>y.id===id);patch(i,{approved:false,replaceId:id,bookId:old?.bookId||'',category:old?.category??'歌词',meta:old?{...old.meta,...x.meta}:x.meta});}},h('option',{value:''},'另存为新版本'),same.map(y=>h('option',{key:y.id,value:y.id},'更新原笔记 · '+sourceText(y.source)+' · '+y.lines+'行')))):null,
       x.replaceId&&!match?h('label',null,h('input',{type:'checkbox',checked:!!x.approved,onChange:e=>patch(i,{approved:e.target.checked})}),'确认更新原笔记的歌词与署名（会覆盖手动编辑内容）'):null):null);
    })),
   h('footer',{className:'sim-song-tools'},btn('确认收藏（'+chosen.length+'）',submit,busy||!chosen.length),chosen.length>1&&chosen.every(y=>y.source.seq===chosen[0].source.seq)?btn('合并勾选片段',merge,busy):null,
    draft.scan?btn('取消全选',()=>setRows(rows.map(x=>({...x,checked:false}))),busy):null,error?h('span',{role:'alert'},error):null)));
 }
 return {Fields,Card,Collect};
}
export function useLyrics(React,{gameId,activeGameRef,call,tab,state,goTab,setShown,setErr,stripStorySources,bodyRef,versions,readSongs,jumpSource}){
 const [sheet,setSheet]=React.useState(null),[index,setIndex]=React.useState(null);
 const [target,setTarget]=React.useState(null),[notice,setNotice]=React.useState('');
 const selection=React.useRef(null),jump=React.useRef(null),request=React.useRef(0),cache=React.useRef(new WeakMap());
 const saved=React.useMemo(()=>new Map((index&&index.gid===gameId?index.songs:[]).map(x=>[x.mark,x])),[index,gameId]);
 const turns=state?.transcript||[];
 const sourceTurns=versions?versions.map(([seq,textVersion])=>({role:'assistant',seq,textVersion})):turns;
 function rows(t){
  const old=cache.current.get(t);
  if(old&&old.body===t.body&&old.version===t.textVersion)return old.rows;
  const rows=lyricRows(t,stripStorySources(t.body),true);
  cache.current.set(t,{body:t.body,version:t.textVersion,rows});return rows;
 }
 async function load(){
  const id=++request.current,data=await call('lyricIndex',{},gameId);
  if(gameId!==activeGameRef.current||id!==request.current)return null;
  if(!Array.isArray(data?.songs))throw Error('请完整重启 DSH 以启用歌词收藏');
  const result={...data,gid:gameId};setIndex(result);return result;
 }
 React.useEffect(()=>{
  setSheet(null);setIndex(null);setTarget(null);setNotice('');selection.current=null;jump.current=null;
 },[gameId]);
 React.useEffect(()=>{if(tab==='play'&&state?.phase==='play')load().catch(()=>{});},[gameId,tab,state?.phase]);
 React.useEffect(()=>{
  if(!notice)return;
  const timer=window.setTimeout(()=>setNotice(''),3500);return ()=>window.clearTimeout(timer);
 },[notice]);
 React.useEffect(()=>{
  if(tab!=='play'||jump.current==null)return;
  const seq=jump.current;
  const timer=window.setTimeout(()=>{
   jump.current=null;
   bodyRef.current?.querySelector('.sim-msg.assistant[data-seq="'+seq+'"]')?.scrollIntoView?.({block:'start'});
  },80);
  return ()=>window.clearTimeout(timer);
 },[tab,gameId]);
 async function collect(rows,scan=false){
  try{const index=await load();if(index)setSheet({gid:gameId,rows,scan,index});}
  catch(e){if(gameId===activeGameRef.current)setErr(e.message||String(e));}
 }
 function pick(t,event){
  const root=event.currentTarget.closest?.('.sim-msg')?.querySelector?.('.sim-body-text'),sel=window.getSelection?.();
  const selected=root&&sel&&root.contains(sel.anchorNode)&&root.contains(sel.focusNode)?String(sel).trim():'';
  if(event.type==='pointerdown'){selection.current={t,selected};return;}
  const fragment=selected||(selection.current?.t===t?selection.current.selected:'');selection.current=null;
  const parts=rows(t);
  collect(!fragment&&parts.length?parts:[{...lyricFields((fragment||stripStorySources(t.body)).split(/\r?\n/)),source:lyricSource(t),strong:false}]);
 }
 function view(item){setSheet(null);setTarget({gid:gameId,item});goTab('notes');}
 async function save(songs){
  const {results}=await call('lyricCollect',{songs},gameId);
  if(gameId!==activeGameRef.current)return;
  setSheet(null);const repeats=results.filter(x=>x.duplicate).length;
  setNotice('已收藏 '+(results.length-repeats)+' 首'+(repeats?' · 已存在 '+repeats+' 首':''));
  setIndex(prev=>({gid:gameId,songs:[...(prev&&prev.gid===gameId?prev.songs:[]).filter(x=>!results.some(r=>r.item.id===x.id)),...results.map(x=>x.item)]}));
  if(results.length===1&&repeats)view(results[0].item);
  else if(tab==='notes')setTarget({gid:gameId,bookId:results[0].item.bookId});
 }
 function back(item){
  if(!lyricMatches(item,sourceTurns)){setErr('原文已变更，不能定位');return;}
  if(jumpSource){setTarget(null);jumpSource(versions.find(([seq,v])=>seq===item.source.seq&&v===item.source.version)[2],item.source.seq);return;}
  const seq=item.source.seq;setTarget(null);setShown(v=>Math.max(v,turns.length-turns.findIndex(t=>t.role==='assistant'&&t.seq===seq)));
  jump.current=seq;goTab('play');
 }
 return {pick,notice,dialog:sheet&&sheet.gid===gameId?{draft:sheet,index:sheet.index,close:()=>setSheet(null),view,save}:null,
  story:t=>t.role==='assistant'?{rows:rows(t),version:t.textVersion,saved,view,collect}:null,
  notes:{target:target&&target.gid===gameId?target:null,clearTarget:()=>setTarget(null),scan:()=>readSongs?readSongs().then(rows=>{if(gameId===activeGameRef.current)return collect(rows,true);}).catch(e=>setErr(e.message||String(e))):collect(turns.filter(t=>t.role==='assistant').flatMap(rows),true),search:query=>call('lyricIndex',{query},gameId),canJump:item=>lyricMatches(item,sourceTurns),jump:back}};
}
