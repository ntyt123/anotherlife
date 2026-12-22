// 纯文本投影，行号指向原文；不写回标记，不调用模型。
export const lyricCredits=['作词','作曲','编曲','演唱'];
export const lyricHeading=/^(?:\[|【|（|\()?(?:主歌|副歌|预副歌|桥段|尾声|前奏|间奏|间唱|尾奏|verse|pre[- ]?chorus|chorus|bridge|intro|outro|hook|refrain|rap)\s*(?:[一二三四五六]|\d+|[AB])?(?:\]|】|）|\))?[:：]?$/i;
// 只认专用行首标记；说明和简谱留在原文与完整收藏，不参与首句取名和词行计数。
export const lyricGuide=/^〔(拍感|配器|旋律|哼唱|乐谱)〕/;
// 只在已识别的歌词内接受自由段名，不扩展旧文自动识别的触发条件。
export const lyricSection=x=>lyricHeading.test(x)||/^\[[^\[\]\r\n]{1,48}\]$/.test(x);
const sungLine=x=>x.trim()&&!lyricSection(clean(x))&&!lyricGuide.test(x.trim());
export const lyricLineCount=body=>body.split('\n').filter(sungLine).length;
export function lyricPlain(body){
 const lines=body.split('\n');
 const out=[];
 for(const [i,line] of lines.entries()){
  if(lyricGuide.test(line.trim()))continue;
  out.push(/^〔(?:哼唱|乐谱)〕/.test(lines[i+1]?.trim()||'')?line.replaceAll('／',''):line);
 }
 return out.join('\n');
}
const fence=/^[:：]{3}\s*([a-z_]*)\s*$/i;
const clean=x=>x.trim().replace(/^#{1,5}\s+|^>\s*|^[♪♫]+\s*|\s*[♪♫]+$/g,'').replace(/^\*\*(.+)\*\*$/,'$1').trim();
const credit=/^(歌名|曲名|作词|作曲|编曲|演唱|原唱|歌手|词|曲)\s*[:：]\s*(.+)$/;
const bookTitle=/^《([^》\n]{1,100})》$/;
const cue=/唱(?:起|道|了|出|着|[：:]?$)|歌声|歌词|哼(?:起|唱)|奏响|singing|sang\b/i;
const music=/^(?:>\s*)?[♪♫]/;
const lineOK=x=>x.length<=96&&!/^(?:[「『“”"—•#*]|[-+]\s|\d+[.、)]|\[\d|[:：]{3}|```|[\u4e00-\u9fff\w]{1,12}[:：])|[。！？][」』”"]?$|[「」『』“”]|\|/.test(x);
export function lyricFields(lines){
 const meta={},rest=[];let title='',started=false;
 for(const line of lines){
  const t=clean(line),m=t.match(credit),book=t.match(bookTitle);
  if(!started&&(m||book)){
   if(book||/^(歌名|曲名)$/.test(m[1]))title=book?book[1]:m[2].replace(/^《(.+)》$/,'$1');
   else meta[({词:'作词',曲:'作曲',歌手:'演唱',原唱:'原唱'})[m[1]]||m[1]]=m[2];
   continue;
  }
  if(t)started=true;
  rest.push(line.replace(/^\s*(?:>\s*)?[♪♫]+\s*|\s*[♪♫]+\s*$/g,'').replace(/^\s*>\s?/,''));
 }
 return {title,meta,body:rest.join('\n').trim()};
}
export function lyricSpans(text){
 const lines=String(text||'').split(/\r?\n/),out=[];
 const add=(start,end,content,strong)=>{
  const song=lyricFields(content);
  if(song.body&&song.body.split('\n').some(sungLine))out.push({...song,start,end,strong});
 };
 for(let i=0;i<lines.length;){
  const raw=lines[i].trim(),mark=raw.match(fence);
  if(mark||/^```/.test(raw)){
   let kind=mark?.[1]?.toLowerCase(),from=i+1,j=from;
   if(mark&&!kind&&/^[a-z_]+$/i.test((lines[from]||'').trim())){kind=lines[from].trim().toLowerCase();j=++from;}
   while(j<lines.length&&!(mark?/^[:：]{3}\s*$/:/^```/).test(lines[j].trim())){
    if(kind==='lyrics'&&fence.test(lines[j].trim()))break;
    j++;
   }
   // 未闭合歌词后若紧跟另一张卡，保留原文并继续从新卡解析。
   if(kind==='lyrics'&&j<lines.length&&lines[j].trim().match(fence)?.[1]){i=j;continue;}
   if(kind==='lyrics'&&j<lines.length)add(i,j+1,lines.slice(from,j),true);
   i=j+1;continue;
  }
  if(/^(?:她|他|你|我).{0,20}(?:唱起来|开口|唱道|唱了起来|唱起|低声唱|开始唱|说|唱|哼道|说道)[：:]?$/.test(raw)){i++;continue;}
  const t=clean(raw),header=bookTitle.test(t)||credit.test(t)||lyricHeading.test(t),musical=music.test(raw);
  if(!t||(!header&&!musical&&!lineOK(t))){i++;continue;}
  let j=i,n=0,notes=0,credits=0,heading=false,quoted=0,prior=i-1;
  while(prior>=0&&!lines[prior].trim())prior--;
  const guided=cue.test(lines[prior]||'');
  for(;j<lines.length;j++){
   const v=lines[j].trim(),q=clean(v);
   if(!q){
    const next=clean(lines[j+1]||'');
    if(!n&&header&&next||lyricHeading.test(next)||music.test((lines[j+1]||'').trim()))continue;
    break;
   }
   if(n&&!heading&&!header&&!guided&&!notes&&(lyricHeading.test(q)||music.test(v)))break;
   if(lyricHeading.test(q)){heading=true;continue;}
   if(!n&&(credit.test(q)||bookTitle.test(q))){if(credit.test(q))credits++;continue;}
   if(credit.test(q)||bookTitle.test(q)||fence.test(v)||/^```/.test(v))break;
   if(music.test(v))notes++;else if(!lineOK(q)||notes>0)break;
   if(v.startsWith('>'))quoted++;
   n++;
  }
  const strong=notes>=2||heading&&n>=2||credits>=1&&n>=3||guided&&n>=3;
  const repeated=n>=4&&new Set(lines.slice(i,j).map(clean).filter(Boolean)).size<n;
  if(strong||notes||repeated||n>=4&&(header||quoted===n||n>=6)||guided&&n>=2)add(i,j,lines.slice(i,j),strong);
  i=Math.max(i+1,j);
 }
 return out;
}
export function lyricGroups(parts){
 const groups=[];
 for(const x of parts){
  const prior=x.title&&groups.find(y=>y.title===x.title&&y.strong===x.strong&&lyricCredits.every(k=>!x.meta[k]||!y.meta[k]||x.meta[k]===y.meta[k]));
  if(prior){prior.parts.push(x);Object.assign(prior.meta,x.meta);prior.body+='\n\n'+x.body;}
  else groups.push({...x,meta:{...x.meta},parts:[x]});
 }
 return groups;
}
export function lyricSource(t){
 const clock=(t.diffs||[]).filter(d=>d?.path?.[0]==='world'&&d.path[1]==='当前日期时间').at(-1);
 return {seq:Number(t.seq),version:String(t.textVersion||''),date:String(clock?.to||'')};
}
export function lyricKey(body){return String(body||'').normalize('NFC').replace(/\r\n?/g,'\n').trim().replace(/[ \t]+$/gm,'');}
// 列表使用短标识提示可能的重复；提交时必须比较全文。
export function lyricMark(body){
 const s=lyricKey(body);let hash=0;
 for(let i=0;i<s.length;i++)hash=(Math.imul(hash,31)+s.charCodeAt(i))|0;
 return s.length+':'+hash;
}
export function lyricTitle(song){return song.title.trim()||lyricPlain(song.body).split('\n').map(clean).find(sungLine)?.slice(0,50)||'未命名歌曲';}
export function lyricInfo(it){
 if(!it.lyric)return null;
 const text=String(it.body||''),source=it.lyric.source;
 return {id:it.id,title:String(it.title||''),bookId:it.bookId,category:it.category,updatedAt:it.updatedAt,mark:lyricMark(text),lines:lyricLineCount(text),
  source:source&&Number.isSafeInteger(source.seq)?{seq:source.seq,version:String(source.version||''),date:String(source.date||'')}:null,
  meta:Object.fromEntries([...lyricCredits,'原唱'].filter(k=>typeof it.lyric.meta?.[k]==='string').map(k=>[k,it.lyric.meta[k]]))};
}
