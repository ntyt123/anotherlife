import {letterLines} from './letter-boundary.mjs';

// 出场是本轮元数据，不写入人物字段，不凭名单建人。缺省与明确无人不同。
export const SCENE_RULE = 'sceneNpcs 每轮必交，列本轮正文中实际行动或发言的 NPC，每人填档案姓名和本人出场的段号数字，无人写 []。含中途退场、真实分镜、实时对话；选引号外写明本人姓名或已登记称呼的动作、发话段，不选仅有代词的段。甲说起、模仿或回忆乙，只算甲；被转述、被谈论、照片、名单、未发生的约见均不算乙出场。后来乙确实出现才选乙自己的段。主角不填，不写出场轮次。';
export const SCENE_SCHEMA = {type:'array',description:SCENE_RULE,items:{type:'object',additionalProperties:false,
  properties:{姓名:{type:'string'},段号:{type:'integer',minimum:1}},required:['姓名','段号']}};

// 身份冲突、已归档人物和称呼与往事核对共用一个规则。
const list = x => Array.isArray(x) ? x : [];
const text = x => typeof x==='string' ? x.trim() : '';
const name = n => text(n?.姓名) || text(n?.名字);
const unique = (map,k,v) => { if (k && (!map.has(k) || map.get(k)!==v)) map.set(k,map.has(k)?null:v); };
export function registry(s) {
  const names=new Map(), ids=new Map(), hero=name(s.protagonist);
  const people=list(s.npcs).map((n,i)=>({key:'npc.'+i,name:name(n),id:text(n?.actorId),sex:text(n?.性别),aliases:[]}));
  unique(names,hero,null);
  for (const [i,p] of people.entries()) {
    const n=s.npcs[i]; unique(ids,p.id,p);
    p.aliases=[p.name,n?.别名,n?.曾用名,n?.昵称,n?.aliases].flat().map(text).filter(Boolean);
    for (const a of p.aliases) unique(names,a,p);
  }
  // 已归档的同名者仍会令旧文归属不明，不向新建同名人物转移。
  for (const ref of list(s.simulation?.actorRefs)) {
    const p=ids.get(text(ref?.actorId));
    for (const a of [ref?.name,...list(ref?.aliases)].map(text).filter(Boolean)) {
      if (p && !ref.archived) { unique(names,a,p); p.aliases.push(a); }
      else if (ref?.archived) unique(names,a,null);
    }
  }
  for (const p of people) p.aliases=[...new Set(p.aliases.filter(a=>names.get(a)===p))];
  const valid=people.filter(p=>p.name && names.get(p.name)===p && (!p.id || ids.get(p.id)===p));
  return {hero,people:valid};
}

// 旧回复和送出主结算前的文本召回：只排除明确的同形物名，逐处检查，不能整段屏蔽。
const objectOnly=(name,tail)=>/^[大小][圆方]$/u.test(name) && /^(?:桌|凳|椅|圈|球|镜|盘|领|脸(?!红|色|上|一|颊)|点(?!头|了点头|点头))/.test(tail);
export function nameMention(body, name) {
  if (!name) return false;
  const text = String(body || '');
  if (!/^[大小][圆方]$/u.test(name)) return text.includes(name);
  for (let i=text.indexOf(name); i>=0; i=text.indexOf(name,i+name.length)) {
    const tail = text.slice(i+name.length,i+name.length+5);
    if (!objectOnly(name,tail)) return true;
  }
  return false;
}

// 引号里的姓名不能证明出场。保留跨段引语状态，未闭合时不把后半段当叙述。
const pairs={'「':'」','『':'』','“':'”','‘':'’','"':'"'};
export function outsideSpeech(line,continuation) {
  const stack=continuation||[];let plain='';
  for(const c of line) {
    if (stack.at(-1)===c) stack.pop();
    else if (pairs[c]) { stack.push(pairs[c]);plain+=' '; }
    else if ('」』”’'.includes(c)) return null;
    else if (!stack.length) plain+=c;
  }
  return !continuation && stack.length?null:plain;
}

// 仅结算请求带编号。通讯卡、导演内容和代码块原样留在视图，不编段号、不作姓名证据。
export function sceneView(body,eligible) {
  const rows=[],stack=[],privateRows=letterLines(body);
  let end;
  const content=String(body||'').replace(/[^\r\n]+/g,raw=>{
    const quote=raw.trim();
    if (!quote) return raw;
    if (end) { if (end.test(quote)) end=null;return raw; }
    const tag=quote.match(/<(think|analysis|reasoning|thinking|director_notes|导演笔记)(?=\s|>)/i);
    if (tag) {
      const close=new RegExp('</'+tag[1]+'>','i');if(!close.test(quote))end=close;
      return raw;
    }
    if (/^:::/.test(quote)) { if(quote!==':::')end=/^:::$/;return raw; }
    if (/^\x60{3}/.test(quote)) {end=/^\x60{3}$/;return raw;}
    if (/^(?:[#*>\[【<]|[^|]{1,30}\|)/.test(quote))return raw;
    if(privateRows.has(quote)){
      rows.push({quote,main:'',share:false,letter:true});
      return eligible?'〔场'+rows.length+'〕'+raw:raw;
    }
    const continued=stack.length>0,plain=outsideSpeech(quote,stack),main=plain??'';
    const share=!continued && !stack.length && plain!==null && !!eligible?.(quote,main);
    rows.push({quote,main,share});
    return eligible?'〔'+(share?'段':'场')+rows.length+'〕'+raw:raw;
  });
  return {content,rows};
}
export function passageAt(view,n) {
  if (typeof n==='string' && /^[1-9]\d{0,8}$/.test(n)) n=Number(n);
  if (Number.isSafeInteger(n) && n>0) return view.rows[n-1];
}

// 名字检索仍用 nameMention。这里只剔除明确的被谈及位置，不设动作白名单，逐处检查后来的真实出场。
const report=/(?:提(?:到了?|起|及|过|议)|(?:谈|聊|说|问)(?:到了?|起|过)|转述(?!给)|听说|据说|传闻|听闻|听人说|回忆|回想|想起|记起|记得|模仿|学着|打听|谈论|讨论|念叨|关于|怀念|梦见|没(?:有)?见到|(?:打算|计划|准备)(?:去|约|和|与|找|见)|等着|正等|盼着|希望|猜测|说的是|名单上|照片里|照片中|回忆里|当年|曾经|那年|(?<!晚|早|路|车|船)上回(?!到|来|去|家)|上次)[^，。！？；：]{0,34}$/;
const indirect=/^(?:的(?:名字|姓名|消息|往事|旧事|故事|传闻|旧?照片|相片|画像|头像|微信头像|作品|新闻|腔调|语气|口信|父亲|母亲|家人|朋友|同事)|(?:并|还)?没(?:有|能)?(?:来|到场|出现|接通|接听|参加|回话|回应)|不在场|未到场|曾经|当年|那时候|的事|(?:发来|寄来|留下)的旧)/;
const reportedClause=/(?:[说讲](?:是|过|道)?|[问喊答]道|(?:告诉|告知|转告)[^，。！？；：]{1,8}|(?:照片|相片|回忆|录像)[里中]|心里想)[，：]?\s*(?:[^，。！？；：]{0,8}(?:要让|再让|听见))?$/;
export function activeInScene(main,name) {
  if(!name || !main)return false;
  for(let i=main.indexOf(name);i>=0;i=main.indexOf(name,i+name.length)) {
    const tail=main.slice(i+name.length),prefix=main.slice(Math.max(0,i-50),i);
    if(objectOnly(name,tail))continue;
    // 旧稿有时用一句话从提到的人切到其本人所在的分镜。
    if(/^(?:[，。；]\s*)(?:另一头|另一边|与此同时|镜头一转)[，： ]*[他她](?:正|正在|已|刚)/.test(tail)) return true;
    if(report.test(prefix)||indirect.test(tail)||reportedClause.test(prefix))continue;
    if (/(?:拨给|给|约)$/.test(prefix) && /^(?:打了?电话|拨号|[^。！？；]{1,14}，)[^。！？；]{0,12}(?:没(?:人|有|能)?接|无人接|未接|没来|没到|拒接)/.test(tail))continue;
    return true;
  }
  return false;
}

export function sceneNames(state,body,submitted,audit={},view=sceneView(body)) {
  const {people}=registry(state),aliases=new Map(people.map(p=>[p.name,p.aliases]));
  const names=new Set(), fallback=submitted===undefined,values=Array.isArray(submitted)?submitted:[];
  const anchored=values.some(v=>v && typeof v==='object' && Object.hasOwn(v,'段号'));
  audit.source=fallback?'fallback':!Array.isArray(submitted)?'invalid':!values.length?'empty':anchored?'anchors':'names';
  audit.submitted=values.length;
  for(const raw of fallback?aliases.keys():values) {
    const old=typeof raw==='string',key=old?raw:raw?.姓名,name=typeof key==='string'?key.trim():'';
    const labels=aliases.get(name);
    if(!labels||names.has(name)||fallback && name.length<2)continue;
    const rows=old?view.rows:[passageAt(view,raw.段号)];
    const named=rows.some(row=>row?.main && labels.some(n=>(n===name || !fallback && n.length>=2) && activeInScene(row.main,n)));
    // 旧模型可凭连续场景的代词点名；不能用此兼容项洗掉正文明确的仅提及。
    const pronoun=old && !fallback && values.length===1 && !labels.some(n=>String(body).includes(n)) &&
      rows.some(row=>/^[他她](?!们)/.test(row.main.trim()));
    if(named||pronoun)names.add(name);
  }
  audit.accepted=names.size;
  return names;
}

// 仅用于旧轮缺少出场游标时的重建。新轮尊重当轮实际生效的出场差分（含明确空）。
export function lastAppearance(s,name,index,before) {
  for (let i=(s.transcript||[]).length-1;i>=0;i--) {
    const t=s.transcript[i];
    if(t?.role==='user'||!(Number(t?.seq)<before))continue;
    if(t.sceneAudit) {
      if(list(t.diffs).some(d=>d?.by==='appearance' && d.path?.[0]==='npcs' && Number(d.path[1])===index &&
        d.path[2]==='最近出场' && d.to===t.seq))return Number(t.seq);
    } else if(nameMention(t.body,name) && sceneView(t.body).rows.some(x=>activeInScene(x.main,name)))return Number(t.seq);
  }
  return 0;
}
