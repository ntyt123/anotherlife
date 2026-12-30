import {passageAt,sceneView} from './scene-presence.mjs';

export const ITEM_RULE='主角交 protagonist.物品，NPC 交 chars 中本人的物品。都是增量数组，空或省略不删。每件用原名字，新增或补充只交变化的字段。部分消耗写剩余数量或状态。整件确已用完、丢弃、赠送或转交，才在原持有人物品中交 {名字,操作:消耗/丢弃/赠送/转交,段号,接收人}，段号选有姓名、物件和动作的叙述，接收人仅交接时填档案姓名；转交只报一次。刚买就送出的新礼物只给最后收下者新增，打算送的仍在原主处。禁止按下标写物品。';
const text=x=>typeof x==='string'?x.trim():'';
const object=x=>x && typeof x==='object' && !Array.isArray(x);
const name=x=>text(x?.名字)||text(x?.名称)||text(x);
const id=x=>text(x?.itemId)||text(x?.id);
const copy=x=>JSON.parse(JSON.stringify(x));
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
const move=op=>op==='转交'||op==='赠送';
const verbs={消耗:/用完|用光|吃完|喝完|耗尽|耗光|消耗掉|花光|烧光|服完/,丢弃:/丢掉|扔掉|扔了|丢了|扔进|丢进|抛弃|舍弃|销毁/};
// 操作是模型的判断；只对不可逆的整件移除再核原文，不能拿对话、他人的动作或打算当交割。
const escape=s=>s.replace(/[.*+?^$()|[\]{}\\]/g,'\\$&');
function witnessed(main,owner,key,op,to) {
  if(!main || !owner || !key || /如果|打算|假如|准备|上次|想起|回忆|计划|想要|别把|说起|听说|曾经|[？?]|拿回|收回|退回|还给了?原主|又拿|还没交|没送|没给|没扔|抢回|转述|据说/.test(main))return false;
  if(move(op) && (main.includes('还给'+owner) || main.includes('还给了'+owner)))return false;
  const stem=key.split(/[（(]/)[0].trim();
  if(!stem)return false;
  const noun=escape(stem)+'(?:[（(][^）)]{1,25}[）)])?';
  const first='^(?:终于|当场|随后|这才|亲手|顺手|直接|已经|便|就|也|又){0,3}';
  const item='(?:把|将)?(?:那|这|自己|手里的|自己的|一支|一把|那把|那支|那张|那本|那盒|那份){0,3}'+noun;
  const verb=move(op)?'(?:转交|递|交|送|赠|还|塞|转送)(?:了)?给(?:了)?'+escape(to):verbs[op].source;
  const ending=move(op)?'(?:手里|手中|保管|收下|了)?$':'(?:了)?$';
  const pattern=new RegExp(first+'(?:'+item+'(?:'+verb+')|(?:'+verb+')了?'+item+')'+ending);
  return main.split(/[，。；！]/).some(v=>{
    v=v.trim();return v.startsWith(owner) && pattern.test(v.slice(owner.length));
  });
}

// 只处理结算差分，不改变载入、奖励、手工编辑和回退的整表语义。先建立唯一持有人表，
// 再一次性生成每人的最终数组。旧、空、同名或被截断的清单都不能用缺席推断删除。
export function settleItems(s,diffs,diagnostics,{view,blocked,frozen,transfers}={}) {
  if(!diffs.some(d=>d.path[0]==='protagonist' && (d.path.length===1 || d.path[1]==='物品') ||
    d.path[0]==='npcs' && (d.path[2]==='物品' || d.path.length===2 && d.to?.物品!==undefined)))return diffs;
  const out=[],owners=new Map(),byName=new Map(),pending=[];
  const warn=(path,why)=>diagnostics.push({kind:'invalid-update',path,why:'物品：'+why+'，保留原件'});
  function owner(person,path,append) {
    if(!person)return;
    const who=text(person.姓名)||text(person.名字),bag=person.物品;
    const o={who,path,append,bag,list:Array.isArray(bag)?bag.slice():[],invalid:bag!=null && bag!=='' && !Array.isArray(bag)};
    owners.set(path.join('.'),o);
    if(who)byName.set(who,byName.has(who)?null:o);
    return o;
  }
  const hero=owner(s.protagonist,['protagonist','物品']);
  (s.npcs||[]).forEach((p,i)=>owner(p,['npcs',i,'物品']));
  for(const d of diffs){
    const p=d.path,[root,i,k]=p;
    if(root==='protagonist' && p.length===1 && (hero?.invalid || hero?.list.length || d.to?.物品!==undefined)){
      warn(p,'不能通过整个人物覆盖清单');continue;
    }
    if(root==='npcs' && p.length===2 && !s.npcs?.[i] && object(d.to)){
      const add={...d,to:{...d.to}},o=owner(add.to,[...p,'物品'],add);
      if(o.bag!==undefined){pending.push([o,o.bag]);o.bag=undefined;o.list=[];delete add.to.物品;}
      out.push(add);continue;
    }
    if(!(root==='protagonist' && i==='物品' || root==='npcs' && k==='物品')){out.push(d);continue;}
    const o=owners.get(p.join('.'));
    if(!o || o.invalid || frozen && o===hero || !Array.isArray(d.to))warn(p,'不支持下标、无效持有人或整表覆盖');
    else pending.push([o,d.to]);
  }
  // 即使接收人另交了自己的新物品，转交也只落一次；同名物件有歧义不覆盖。
  const removals=[];
  for(const [o,rows] of pending){
    if(!Array.isArray(rows)){warn(o.path,'不是清单');continue;}
    for(const row of rows){
      const key=name(row),op=text(row?.操作),uid=id(row);
      const reject=why=>warn(o.path,why);
      if(!key || key.length>180 || text(row?.名字) && text(row?.名称) && row.名字!==row.名称 || row?.操作!=null && !op){reject('无法识别物件');continue;}
      const indexes=o.list.flatMap((x,j)=>(uid && id(x)?uid===id(x):key===name(x))?[j]:[]);
      if(indexes.length>1){reject('同名物件不唯一');continue;}
      const j=indexes[0],prev=o.list[j];
      if(move(op)||Object.hasOwn(verbs,op)){
        const target=text(row.接收人),dest=byName.get(target);
        const main=view && passageAt(view,row.段号)?.main;
        const partial=Number(prev?.数量)>1 && (move(op) || op==='丢弃' || !/用完|吃完|喝完|耗尽|用光|喝光|吃光/.test(main));
        if(blocked || partial || !view || o.append || j===undefined || !o.bag?.includes(prev) || key!==name(prev) || byName.get(o.who)!==o ||
          (move(op)?!dest || dest===o || dest.invalid || frozen && dest===hero:!!target) ||
          !witnessed(main,o.who,key,op,target))reject('移除或交接依据不足');
        else removals.push({o,dest,prev,key,main});
        continue;
      }
      if(op && !['更新','获得','新增'].includes(op) || row?.接收人 || op==='更新' && j===undefined){reject('变动不明确');continue;}
      const patch=object(row)?{...row}:row;
      if(object(patch))for(const k of ['段号','操作','接收人'])delete patch[k];
      if(j===undefined)o.list.push(patch);
      else if(object(patch)){
        if(object(prev)){
          if(!Object.hasOwn(prev,'名称') && patch.名称){patch.名字=key;delete patch.名称;}
          if(!Object.hasOwn(prev,'名字') && patch.名字){patch.名称=key;delete patch.名字;}
        }
        const merged={...(object(prev)?prev:{}),...patch};
        if(!same(prev,merged))o.list[j]=merged;
      }
    }
  }
  for(const {o,dest,prev,key,main} of removals){
    const j=o.list.indexOf(prev);
    // 两端同报时，只合并本轮新增的同一件。接收人原有同名物品、多个来源或标识冲突都不挪用。
    const match=x=>name(x)===key || id(prev) && id(x)===id(prev);
    const target=dest?.list.findIndex(match)??-1,added=dest?.list[target];
    if(j<0 || removals.filter(x=>x.o===o && x.prev===prev).length>1 ||
      dest && ((Array.isArray(dest.bag) && dest.bag.some(match)) || removals.some(x=>x.dest===dest && x.key===key && x.o!==o) ||
        target>=0 && (dest.list.filter(match).length!==1 || id(prev) && id(added) && id(prev)!==id(added) || name(added)!==key))){
      warn(o.path,'物件归属冲突');continue;
    }
    o.list.splice(j,1);
    if(!dest)continue;
    if(target<0)dest.list.push(prev);
    else if(object(prev))dest.list[target]={...prev,...(object(added)?added:{})};
    if(transfers)transfers.push({from:o.who,to:dest.who,key,main});
  }
  for(const o of owners.values())if(!o.invalid && !same(o.list,o.bag||[])){
    if(o.append)o.append.to.物品=copy(o.list);
    else out.push({path:o.path,to:copy(o.list)});
  }
  return out;
}

// 从已有轮次的前后表找同一件东西的唯一流向，再回正文核实。没有相应证据不猜、不迁移。
export function priorTransfers(s,t){
  const incoming=[],outgoing=[];
  for(const d of Array.isArray(t.diffs)?t.diffs:[]){
    const p=d?.path;
    if(!Array.isArray(p)||p.at(-1)!=='物品'||!Array.isArray(d.to)||d._prev!=null && !Array.isArray(d._prev))continue;
    const who=p.length===2 && p[0]==='protagonist'?s.protagonist?.姓名:p.length===3 && p[0]==='npcs'?s.npcs?.[p[1]]?.姓名:null;
    if(typeof who!=='string' || !who)continue;
    const old=(d._prev||[]).map(name),now=d.to.map(name);
    for(const key of old)if(key && !now.includes(key))outgoing.push({who,key});
    for(const key of now)if(key && !old.includes(key))incoming.push({who,key});
  }
  if(!incoming.length || !outgoing.length)return [];
  const rows=sceneView(t.body).rows,ok=[];
  for(const {who:from,key} of outgoing){
    const target=incoming.filter(x=>x.key===key);
    if(target.length!==1 || outgoing.filter(x=>x.key===key).length!==1 || target[0].who===from)continue;
    const to=target[0].who;
    const proof=rows.find(x=>witnessed(x.main,from,key,'转交',to));
    if(proof)ok.push({from,to,key,main:proof.main});
  }
  return ok;
}
export function checkTransfers(value,transfers=[],person=''){
  if(!transfers.length || typeof value!=='string')return value;
  for(const {from,to,key,main} of transfers){
    if(person && person!==from && person!==to || transfers.filter(x=>x.key===key).length!==1)continue;
    const forward=main.split(/[，。；！]/).map(x=>x.trim()).find(x=>witnessed(x,from,key,'转交',to));
    if(!forward)continue;
    value=value.replace(/[^，。！？；\n]+/g,part=>{
      if(!part.startsWith(to) || !witnessed(part,to,key,'转交',from) || /还给/.test(part))return part;
      return forward;
    });
  }
  return value;
}
