// 纸面文字和当面互动分开；原稿不动。书写、封口、交寄、签收都不是读信回执。
export const LETTER_RULE='互赠、转交、代办和互寄逐件核对谁把什么交给谁，不把购买者、保管人、最终收受者混为一人。互寄按两封分别核对写信人→收件人，收件地址属于对方，报自己的地址不等于自己填。写好、封存、寄出、送达、拆阅分开；看见写信或代收不等于读过。未读内容只属写信人，信内邀请不是当面约定，未展示的信文不要补写。';
export const LETTER_MEMORY='小结和关系只记公开的交接、去向与实际进度，不摘抄或转述尚未公开的信内内容，不记详细住址。确有拆读、朗读或转告，才按实际知悉范围记后续。';
const medium=/明信片|信笺|信纸|信上|信中|信里|信内|封信|纸条|字条|便笺|便条|卡片|信件|书信|写信/;
const writing=/(?:写信|写|印|抄|记)(?:给[^：:「“\n]{1,24})?(?:下|道|着|了|的是|的话|的内容|到|上|的是这些)*[，。\s]*[：:「“”]|(?:内容|原文|正文)(?:是|如下)?[：:]/;
const end=/^(?:写完|落笔后|搁下笔|合上信|读完|看完)|^[^，。！？；]{0,24}(?:收笔|搁下笔|扣上笔帽|放下笔|把笔帽|封口|封好|封上|封住|合上信|塞进信封|装进信封|装入信封|放回信封|寄走了|投进信箱|折起信|叠好信|看完信|读完信)/;
const notice='〔信内文字，仅写信人或有阅读依据者知情〕';
// 按行标识，保留原文行号。不把后接的一句引文当作另一个人的答话。
export function letterLines(body) {
  const privateRows=new Set();
  if(!medium.test(body))return privateRows;
  let mode='',previous='';
  for(const raw of String(body).split(/\r?\n/)){
    const v=raw.trim();if(!v)continue;
    if(mode && (end.test(v)||/^:::|^<|^【/.test(v)||mode==='markdown' && !v.startsWith('>')))mode='';
    if(v.startsWith('>') && (mode || medium.test(previous) || /^>\s*致/.test(v)))mode='markdown';
    // 同段提到的其他物品题字不是信文，须是同一句中的书写引言。
    const intro=v.split(/[。！？；]/).some(sentence=>{
      const at=sentence.search(medium);
      return at>=0 && (writing.test(sentence.slice(at)) || /写(?:了|好|下)?(?:一封信|封信|明信片|便条)[：:]/.test(sentence));
    });
    if(!mode && intro){
      privateRows.add(v);
      if(/[：:]$/.test(v))mode='prose';
      else if(/[「“][^」”]+$/.test(v))mode='quote';
    }else if(mode){
      privateRows.add(v);
      if(mode!=='markdown' && /[」”]$/.test(v))mode='';
    }
    previous=v;
  }
  return privateRows;
}
// 私信原文不是公开的情感证据。对读旧标注时同样按当前正文复核。
export function inLetter(rows,quote){
  if(!rows?.size || !quote)return false;
  for(const v of rows){
    const q=v.replace(/^>\s*/,'');
    if(q && (v.includes(quote) || quote.includes(q) || q.includes(quote.replace(/^>\s*/,''))))return true;
  }
  return false;
}
// 对摘要模型隐藏可定位的信文，也处理玩家已经逐字提供的同文。玩家历史、正文和版本号不改。
export function summaryProjection(body,rows=letterLines(body)) {
  if(!rows.size)return body;
  let v=String(body);
  for(const line of rows){
    const q=line.replace(/^>\s*/,'');
    if(v.includes(line))v=v.replaceAll(line,notice);
    if(q!==line && q.length>=6)v=v.replaceAll(q,notice);
  }
  return v.replaceAll(notice+'\n'+notice,notice);
}

const esc=s=>s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
const exchange=/互寄|互填(?:收件)?地址|对寄|相互寄|彼此寄/;
const direct=/你填我[^，。；！？\n]{0,18}地址[，、；]\s*我填你[^，。；！？\n]{0,18}地址/;
// 只修有双向证据的互寄。人物取自本轮正文中可唯一识别的两人，绝不依据地址片段猜地名或改写玩家原话。
export function letterPair(s,body,input='') {
  if(typeof body!=='string' || !exchange.test(body) || !medium.test(body))return;
  const hero=s.protagonist?.姓名;
  if(typeof hero!=='string'||!hero||!body.includes(hero))return;
  const hidden=letterLines(body);
  const lines=body.replace(/<(think|analysis|reasoning|thinking|director_notes|导演笔记)\b[^>]*>[\s\S]*?(?:<\/\1>|$)/gi,'').replace(/^\s*:::[^\r\n]+[\s\S]*?^\s*:::\s*$/gm,'').split(/\r?\n/).filter(l=>!hidden.has(l.trim()) && !/^\s*[>`#*【<]/.test(l));
  const actors=(s.npcs||[]).filter(x=>typeof x?.姓名==='string' && x.姓名 && body.includes(x.姓名));
  if(actors.some(x=>x.姓名===hero))return;
  const hasAddress=name=>new RegExp('给'+esc(name)+'的(?:信|明信片)?填(?:写)?的?是?'+esc(name)+'[^，。；！？\\n]{0,20}地址').test(input);
  const matches=actors.filter(x=>lines.some(line=>{
    const plain=line.replace(/[「“"][^」”"]*[」”"]/g,' ');
    if(!exchange.test(line) || !plain.includes(x.姓名) || !plain.includes(hero) || /听说|转述|提起|旁人|打算|假如|如果|不想互寄|不再互寄|取消互寄|改为|改寄/.test(line))return false;
    if(actors.some(y=>y!==x && line.includes(y.姓名)))return false;
    return direct.test(line) || hasAddress(hero) && hasAddress(x.姓名);
  }));
  if(matches.length===1)return [hero,matches[0].姓名];
}
const direction=([a,b])=>a+'填写'+b+'的收件地址，'+b+'填写'+a+'的收件地址';
export function letterHint(pair) {
  return pair?'\n【互寄方向核对】'+direction(pair)+'。只说明地址归属，投递、拆读另看后文。':'';
}
// 纠正并列的填址表述，不触碰其他地址、原话、单向投递、改寄或代填。两方都要在同一小句中可辨认。
export function checkDirection(value,pair,person='') {
  if(!pair || typeof value!=='string' || !exchange.test(value) || person && !pair.includes(person))return value;
  const [a,b]=pair.map(esc),npc=person===pair[1]?'(?:'+b+'|他|她)':b;
  const field='填(?:写)?(?:的?是)?[^，,、；;。！？\\n「」“”]{1,65}';
  const clause=new RegExp('(?:'+npc+field+'[，,、]\\s*'+a+field+'|'+a+field+'[，,、]\\s*'+npc+field+')','g');
  return value.replace(/[^。！？\n]+/g,line=>{
    if(!exchange.test(line) || !/地址|家|住址/.test(line) || /如果|改寄|代填|取消|不再|转寄|寄件人/.test(line))return line;
    return line.replace(clause,(part,offset)=>{
      const before=line.slice(0,offset);
      if(/[「“][^」”]*$/.test(before) || /寄件|另|改|并|又|随后|然后|约定|写信|收到|保密|不许|表格|报表|申请|姓名|名字|信息|电话|邮编|填报|填好/.test(part))return part;
      if(!part.split(/[，,、]/).every(x=>/地址|家|住址|楼|路|街|号|巷|室|公寓|宿舍/.test(x)))return part;
      return direction(pair);
    });
  });
}
