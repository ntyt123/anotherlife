// 只投影歌词正文。新谱以四分音符为时值单位，旧版以拍号分母为单位。
// 单句不确定时交还原文，既不猜缺失的音，也不截断其余段落。
import {lyricGuide,lyricSection} from './lyrics.mjs';
const scaleSteps=[0,2,4,5,7,9,11];
const scoreSign=x=>x==='#'||x==='♯'?1:x==='b'||x==='♭'?-1:0;
// 只在读谱副本上折叠全角 ASCII。逗号表示低八度，不能当作音符分隔符删除。
const scoreASCII=s=>s.replace(/[！-～]/g,c=>String.fromCharCode(c.charCodeAt(0)-0xfee0));
export function scoreKey(info){
 const text=scoreASCII(info).replaceAll('降','♭').replaceAll('升','♯');
 // 优先旧写法，保留 b（B 自然音）、Bb、b4 等已有调名；前后不能同时带变音号。
 const key=text.match(/(?:^|[^0-9])1\s*=\s*(?:([A-Ga-g])([#b♯♭]?)|([#b♯♭])\s*([A-Ga-g]))([2-6]?)(?![A-Za-z0-9#♯♭])/);
 const meter=text.match(/(?:^|[^\d])(\d{1,2})\s*[/⁄∕]\s*(2|4|8|16)(?!\d)/);
 if(!key||!meter||!+meter[1])return null;
 const root='CDEFGAB'.indexOf((key[1]||key[4]).toUpperCase());
 return {root,octave:+(key[5]||4),alter:scoreSign(key[2]||key[3]),top:+meter[1],bottom:+meter[2]};
}
function scoreWords(line){
 // 汉字逐字、外语按词及连字符分组；标点附着原字，不占音符。
 const words=[];let prefix='';
 for(const token of line.trim().match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]|[a-zA-ZÀ-ɏ]+(?:['’][a-zA-ZÀ-ɏ]+)*|\S/gu)||[]){
  if(/[\p{L}\p{N}]/u.test(token)){words.push(prefix+token);prefix='';}
  else if(!words.length||token==='／'||/[“‘「『（(]/.test(token))prefix+=token;
  else words[words.length-1]+=token;
 }
 if(words.length)words[words.length-1]+=prefix;
 return words;
}
// 时值：四分音符为 1；小于一拍的尾数只接受可表示的常用附点音值。
function scoreValue(d){
 for(const base of [4,2,1,.5,.25])if(d===base||d===base*1.5)return {base,dot:d!==base};
 return null;
}
function scorePitch(token,key){
 const m=token.match(/^([#b♯♭]?)([0-7])([′'’,，]{0,2})(?::(\d(?:\.\d{1,3})?|\.\d{1,3}))?$/);
 if(!m)return null;
 const degree=+m[2],shift=scoreSign(m[1]),oct=m[3].replace(/[’,，]/g,c=>c==='’'?'′':',');
 if((!degree&&(oct||shift))||(oct.includes(',')&&oct.replaceAll(',','')))return null;
 const up=oct.includes(',')?-oct.length:oct.length;
 const index=key.root+degree-1,step=(key.octave-4+up)*7+index;
 const acc=degree?scaleSteps[key.root]+key.alter+scaleSteps[degree-1]+shift-scaleSteps[index%7]-(index>=7?12:0):0;
 if(degree&&(step< -7||step>21||Math.abs(acc)>1))return null;
 return {degree,up,shift,step,acc,units:m[4]===undefined?null:Number(m[4])};
}
export function scorePhrase(line,raw,key,legacy=false){
 const result=readScorePhrase(line,raw,key,legacy);
 return Array.isArray(result)?result:null;
}
// 返回小节或失败原因，供视图就地解释；对外 scorePhrase 仍只返回小节或 null。
function readScorePhrase(line,raw,key,legacy){
 if(!key)return '未识别调号或拍号';
 if(!raw)return '谱行为空';
 if(raw.length>1800||line.length>600)return '乐句过长';
 const words=scoreWords(line),bars=[];let used=0,canExtend=false;
 const unit=4/key.bottom,span=key.top*unit;
 // 两端显式省略号表示不完整小节；缺拍而未标记的整小节不擅自补休止。
 const source=scoreASCII(raw.trim()).replace(/[│∣ǀ]/g,'|').replaceAll('″','′′').replaceAll('‘','′')
  .replace(/\s*:\s*/g,':').replaceAll('...','…');
 const pickup=source.startsWith('…'),tail=source.endsWith('…');
 const parts=source.replace(/^…|…$/g,'').trim().replace(/^\||\|$/g,'').split('|');
 for(const [j,part] of parts.entries()){
  const bar=[];let beats=0;
  const rhythm='本句第'+(j+1)+'小节拍数与 '+key.top+'/'+key.bottom+' 不符';
  const tokens=part.replace(/[（(]/g,' ( ').replace(/[）)]/g,' ) ').replace(/[／/]/g,' ').trim().split(/\s+/);
  let group=0;
  for(const [i,t] of tokens.entries()){
   if(t==='('){
    const end=tokens.indexOf(')',i);if(group||end!==i+3)return '分拍括号格式不符';
    group=2;continue;
   }
   if(t===')'){if(!group)return '分拍括号格式不符';group=0;continue;}
   if(/^[-—–]+$/.test(t)){
    const prev=bar.at(-1);if(!prev||group)return '延音线位置不符';
    prev.d+=t.length*unit;beats+=t.length*unit;continue;
   }
   const extend=t[0]==='~'||t[0]==='～';
   const pitch=scorePitch(extend?t.slice(1):t,key);
   if(!pitch)return '音符或时值写法暂不支持';
   if(group&&pitch.units!==null)return '分拍组内含独立时值';
   if(extend&&(!canExtend||!pitch.degree))return '续音缺少可接续的音节';
   const d=(pitch.units??1)*(legacy?unit:1)/(group||1);
   if(!d)return '音符时值不能为零';
   if(beats+d>span)return rhythm;
   const word=pitch.degree&&!extend?words[used++]:'';
   canExtend=!!pitch.degree;
   if(word===undefined)return '歌词音节少于需配词的音符';
   if(word.length>18)return '单个音节过长';
   bar.push({...pitch,d,word,extend});beats+=d;
  }
  if(group)return '分拍括号未闭合';
  if(beats>span||beats<span&&!(pickup&&j===0||tail&&j===parts.length-1))return rhythm;
  const alterations=new Map();
  for(const n of bar){
   const value=scoreValue(n.d);if(!value)return '暂不支持此音符时值';
   Object.assign(n,value);
   // 使用临时变音记号，不依赖调号；同小节同音位自动还原。
   if(n.degree){if((alterations.get(n.step)||0)!==n.acc)n.sign=['♭','♮','♯'][n.acc+1];alterations.set(n.step,n.acc);}
  }
  bars.push(bar);
 }
 return used&&used===words.length?bars:'歌词音节与需配词的音符数量不符';
}
export function scoreRows(lines){
 const out=[];let key=null,lastMeter=null;
 for(let i=0;i<lines.length;i++){
  const line=lines[i],s=line.trim(),kind=s.match(lyricGuide)?.[1],heading=lyricSection(s);
  if(kind==='拍感')key=scoreKey(s);
  const m=!kind&&!heading&&s&&lines[i+1]?.trim().match(/^〔(乐谱|哼唱)〕\s*(.*)$/);
  if(m){
   const result=readScorePhrase(line,m[2],key,m[1]==='哼唱');
   if(Array.isArray(result)){
    const meter=key.top+'/'+key.bottom;
    out.push({line,bars:result,key,showMeter:meter!==lastMeter});lastMeter=meter;
   }
   else out.push({line,heading},{line:lines[i+1],kind:m[1],reason:result});
   i++;continue;
  }
  if(kind==='配器'){
   const fields=s.slice(4).trim().split(/[|｜]/).map(x=>x.trim());
   const prev=out.at(-1);if(prev?.arr)prev.arr.push(fields);else out.push({arr:[fields]});
  }else if(kind==='乐谱'||kind==='哼唱')out.push({line,kind,reason:'未找到紧邻的歌词行'});
  else out.push({line,kind,heading});
 }
 return out;
}

export const SCORE_CSS=`
.sim-score-reason{display:block;color:var(--sim-ac);font-size:max(.85em,13px);line-height:1.55;white-space:normal;overflow-wrap:anywhere;margin-bottom:.6em}
.sim-score{min-width:0;white-space:normal;letter-spacing:normal;text-indent:0;overflow-wrap:anywhere}
.sim-score-tabs{display:flex;flex-wrap:wrap;gap:4px;margin:0 0 .75em}.sim-score-tabs button{background:transparent;color:inherit;border:1px solid var(--sim-bd);border-radius:9px;padding:5px 13px;font:inherit;font-size:.86em;cursor:pointer;min-height:36px}.sim-score-tabs button[aria-pressed=true]{background:var(--sim-bg2);color:var(--sim-ac);border-color:currentColor;font-weight:700}
.sim-score-arr{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,13em),1fr));gap:6px;margin:.5em 0 1em;line-height:1.65;font-size:.88em}.sim-score-arr>div{padding:.6em .9em;background:color-mix(in srgb,var(--sim-ac) 8%,transparent);border-radius:9px;border-left:2px solid var(--sim-bd)}.sim-score-arr b{color:var(--sim-ac);margin-right:.7em}.sim-score-arr small{font-size:.95em;margin-right:.7em;font-variant-numeric:tabular-nums}
.sim-score .sim-song-section{font-size:1.04em;display:block;padding:.6em 0 .2em}.sim-score-caption{font-size:.88em;opacity:.86}.sim-score-phrase{display:flex;flex-direction:column;gap:6px;margin:.4em auto .8em;min-width:0;max-width:1024px}.sim-score-bar{width:100%;max-width:100%;min-width:0;overflow-x:auto;overflow-y:hidden}.sim-score-bar>svg{display:block;width:100%;max-width:none;color:inherit;letter-spacing:0;font-family:Georgia,'Microsoft YaHei',sans-serif;margin:auto}.sim-score-text{white-space:pre-wrap;min-height:1em}.sim-score-raw{font:inherit;font-size:.85em;opacity:.85;white-space:pre-wrap;overflow-wrap:anywhere}
.sim-score-bar{overscroll-behavior-x:contain}.sim-score-bar>svg{height:auto;flex:none}.sim-score-more{display:block;font-size:13px;color:var(--sim-ac);line-height:1.6;text-align:center;letter-spacing:.1em}
.sim-score-tabs button{min-width:0;max-width:100%;white-space:normal;overflow-wrap:anywhere}
@media(max-width:650px),(pointer:coarse){.sim-score-tabs button{flex:1;min-height:44px;padding:4px 5px;font-size:max(.87em,14px)}.sim-score-arr{grid-template-columns:minmax(0,1fr);font-size:max(.88em,14px)}.sim-score-arr>div{padding:.4em .65em}.sim-score-phrase{row-gap:4px}.sim-score-tabs{gap:6px}}
`;
// 排版不改谱。以容器内容宽度为准，不按设备名猜宽度；单个超长词仍可在局部滚动。
const scoreScale=.86;
const scoreWord=n=>n.word.replace(/[／/]/g,'');
const scoreLeft=(numeric,meter)=>numeric?9:meter?76:48;
function noteWidth(n){
 const text=Array.from(scoreWord(n)).reduce((w,c)=>w+(/[\x00-\x7F]/.test(c)?11:19),0);
 return Math.max(42,Math.min(n.d,4)*43,20+text);
}
export function scoreWrap(bar,key,numeric,available,showMeter=true){
 if(!available||bar.length<2)return [bar];
 const groups=[];let start=0,at=0;
 const beat=key.bottom===8&&key.top>=6&&key.top%3===0?1.5:4/key.bottom;
 while(start<bar.length){
  const budget=Math.floor((available-1)/scoreScale)-scoreLeft(numeric,showMeter&&start===0)-10;
  let end=start,used=0,lastBeat=start,total=at;
  while(end<bar.length){
   const w=noteWidth(bar[end]);
   if(end>start&&used+w>budget)break;
   used+=w;total+=bar[end++].d;
   if(total%beat===0)lastBeat=end;
  }
  if(end<bar.length&&lastBeat>start)end=lastBeat;
  const part=bar.slice(start,end);groups.push(part);
  for(const n of part)at+=n.d;
  start=end;
 }
 return groups;
}
// 一句按完整小节装行。仅当一个小节单独成行仍放不下时，才按拍点续行。
export function scoreSystems(h,bars,key,numeric,available,showMeter=true){
 const room=Math.min(available||900,1024),limit=Math.floor((room-1)/scoreScale);
 const systems=[];let line=[],used=0,part=0,count=1;
 function flush(){
  if(!line.length)return;
  systems.push(drawSystem(h,line,key,numeric,room,showMeter,systems.length,part,count));
  line=[];used=0;showMeter=false;part=0;count=1;
 }
 for(const bar of bars){
  const width=bar.reduce((sum,n)=>sum+noteWidth(n),0);
  if(line.length&&scoreLeft(numeric,showMeter)+used+width+10>limit)flush();
  if(scoreLeft(numeric,showMeter)+width+10<=limit){line.push(bar);used+=width;continue;}
  const groups=scoreWrap(bar,key,numeric,room,showMeter);
  // 末段可与后续整小节同排，保留续行标记，小节线只画在真实分界。
  groups.forEach((group,i)=>{
   line=[group];used=group.reduce((sum,n)=>sum+noteWidth(n),0);part=i;count=groups.length;
   if(i<count-1)flush();
  });
 }
 flush();return systems;
}
function drawSystem(h,bars,key,numeric,room,showMeter,index,part,count){
 const bar=bars.flat(),left=scoreLeft(numeric,showMeter);
 const top=numeric?0:Math.max(0,...bar.map(n=>n.degree?(n.step-14)*5:0));
 const bottom=numeric?0:Math.max(0,...bar.map(n=>n.degree?-n.step*5:0));
 const lyricY=numeric?78:112+top+bottom;
 const weights=bar.map(noteWidth),natural=weights.reduce((a,b)=>a+b,0);
 // 多余空间分给音符，限制疏排幅度，不拉伸字形、谱号或线距。
 const spread=Math.max(1,Math.min(1.48,(room/1.12-left-10)/natural));
 const width=left+10+natural*spread;
 const breaks=new Set();let boundary=0;
 for(const measure of bars){boundary+=measure.length;breaks.add(boundary);}
 const shapes=[];
 function add(tag,props,child){shapes.push(h(tag,{key:shapes.length,...props},child));}
 function stroke(x,y,u,v,w=1){add('path',{d:`M${x} ${y}L${u} ${v}`,stroke:'currentColor',strokeWidth:w,fill:'none'});}
 function label(x,y,t,size=19){add('text',{x,y,fontSize:size,textAnchor:'middle'},t);}
 function dot(x,y){add('circle',{cx:x,cy:y,r:1.95});}
 if(!numeric){
  for(let j=0;j<5;j++)stroke(4,top+24+j*10,width-5,top+24+j*10,.85);
  add('path',{transform:`translate(10 ${top+1}) scale(.91)`,fillRule:'evenodd',d:'M17 1C6 13 14 29 18 43L23 76Q25 90 15 90Q8 90 8 83C8 76 17 76 17 82Q17 86 12 86Q23 91 21 76L16 44C11 23 5 9 17 1ZM17 1Q30 14 13 34Q-4 52 8 63Q19 73 27 60Q33 46 21 43Q10 41 11 53Q11 57 15 59Q4 55 9 44Q18 32 29 42Q40 56 24 66Q9 74 1 58Q-5 46 9 32Q26 14 15 9Z'});
  if(showMeter){label(56,top+43,key.top,23);label(56,top+63,key.bottom,23);}
 }
 // 续行两端不造小节线。
 if(!part)stroke(left,numeric?13:top+24,left,numeric?43:top+64,1.3);
 if(part===count-1)stroke(width-5,numeric?13:top+24,width-5,numeric?43:top+64,1.3);
 let offset=left;
 bar.forEach((n,j)=>{
  if(breaks.has(j))stroke(offset,numeric?13:top+24,offset,numeric?43:top+64,1.3);
  const len=weights[j]*spread,x=offset+len/2;offset+=len;
  const {base,dot:dotted,word,step,degree}=n;
  if(numeric){
   const count=base>=2?n.d:1,cx=x-(count-1)*15;
   label(cx,36,(n.shift>0?'♯':n.shift<0?'♭':'')+degree,23);
   for(let k=1;k<count;k++)stroke(cx+30*k-7,29,cx+30*k+7,29,1.7);
   for(let k=0;k<Math.abs(n.up);k++)dot(cx,n.up>0?13-k*6:48+k*6);
   if(base<1)stroke(cx-8,40,cx+8,40,1.7);
   if(base<.5)stroke(cx-8,44,cx+8,44,1.7);
   if(dotted&&base<2)dot(cx+12,30);
  }else if(!degree){
   if(base>=2)add('rect',{x:x-6,y:top+(base===4?34:39),width:12,height:5});
   else if(base===1)add('path',{transform:`translate(${x} ${top})`,d:'M-4 25L5 38L0 46L6 54Q-3 49 -1 61Q-11 47 2 50L-5 42L1 36Z'});
   else{stroke(x+5,top+35,x-3,top+57,1.7);for(let k=0;k<(base===.5?1:2);k++){dot(x-3,top+36+8*k);stroke(x-3,top+38+8*k,x+5-3*k,top+35+8*k,1.8);}}
   if(dotted)dot(x+11,top+39);
  }else{
   const y=top+74-step*5,dir=step>=6?-1:1,sx=x+dir*6,sy=y-dir*31;
   for(let k=0;k>=step;k-=2)stroke(x-10,top+74-k*5,x+10,top+74-k*5);
   for(let k=12;k<=step;k+=2)stroke(x-10,top+74-k*5,x+10,top+74-k*5);
   if(n.sign)label(x-14,y+6,n.sign,19);
   add('ellipse',{cx:x,cy:y,rx:6.1,ry:3.9,transform:`rotate(-18 ${x} ${y})`,stroke:'currentColor',strokeWidth:2,fill:base>=2?'none':'currentColor'});
   if(base<4)stroke(sx,y,sx,sy,1.5);
   for(let k=0;k<(base===.25?2:base===.5?1:0);k++)add('path',{transform:`translate(${sx} ${sy+dir*k*6}) scale(1 ${dir})`,d:'M0 0Q14 9 7 19Q10 10 0 6Z'});
   if(dotted)dot(x+13,y-(step%2?0:5));
  }
  if(n.extend)stroke(x-12,lyricY+1,x+12,lyricY+1,1.3);
  else if(word)label(x,lyricY,scoreWord(n),18);
 });
 const desc=bar.map(n=>(scoreWord(n)||(n.extend?'延唱':'休止'))+' '+(n.shift>0?'♯':n.shift<0?'♭':'')+n.degree+(n.up>0?'′':',').repeat(Math.abs(n.up))+':'+n.d).join(' ');
 return h('div',{key:index,className:'sim-score-bar'},
  part?h('span',{className:'sim-score-more'},'↳ 续上小节 · '+(part+1)+'/'+count):null,
  h('svg',{viewBox:`0 0 ${width} ${lyricY+9}`,role:'img','aria-label':desc,fill:'currentColor',style:{minWidth:width*scoreScale+'px',maxWidth:width*1.2+'px'}},...shapes));
}
