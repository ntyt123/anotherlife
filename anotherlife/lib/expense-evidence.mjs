import {sceneView,passageAt} from './scene-presence.mjs';
import {storyPhoneBodyHash} from './story-phone.mjs';

// 结算模型判定交易，程序只核实它提交的支付凭据。不从关键词、摘要、角色状态或历史自动推算开支。
export const EXPENSE_RULE='paidExpenses：逐笔检查主角本轮以本局货币实际付清的日常消费（包括小额和请客），无则 []。每笔填 {付款人:主角姓名,金额:实付正数,段号:本轮〔段N〕或〔场N〕写明付款人与实际金额的段号数字N，不抄原文}。同一笔只列总额，不列分项、标价、计划、以前的付款、他人付款、退款、经营、系统奖励、资产或固定收支。金额或付款人不确定就不报。正常首算仍在金钱新值里计入一次；凭据供程序对账，不是再扣一次的指令。';
export const EXPENSE_SCHEMA={type:'array',maxItems:8,description:EXPENSE_RULE,items:{type:'object',additionalProperties:false,
  required:['付款人','金额','段号'],properties:{付款人:{type:'string'},金额:{type:'number'},段号:{type:'integer',minimum:1}}}};
const cash=d=>d?.path?.[0]==='protagonist' && (d.path.length===1 || d.path[1]==='金钱');
const cents=n=>typeof n==='number' && Number.isSafeInteger(Math.round(n*100)) && Math.round(n*100)/100===n?Math.round(n*100):null;
// 数值须与同一分句的原文一致。支持十进制及常用中文整数；不猜大额、省略单位或汇率。
function amountOf(raw) {
  if (/^(?:\d+|\d{1,3}(?:[,，]\d{3})+)(?:\.\d{1,2})?$/.test(raw))return cents(Number(raw.replace(/[,，]/g,'')));
  if (!/^(?:[一二两三四五六七八九]千)?(?:零?[一二两三四五六七八九]百)?(?:零?[一二三四五六七八九]?十)?(?:零?[一二两三四五六七八九])?$/.test(raw) || /[百千][一二三四五六七八九]$/.test(raw))return null;
  let total=0,n=0;
  for (const c of raw) {
    const unit=({十:10,百:100,千:1000})[c];
    if (unit) {total+=(n||1)*unit;n=0;}
    else n='零一二三四五六七八九'.indexOf(c==='两'?'二':c);
  }
  return cents(total+n);
}
function receipt(row,body,hero) {
  const q=row?.原文, amount=cents(row?.金额);
  if (!hero || row?.付款人!==hero || !(amount>0) || typeof q!=='string' || q.length>240 || !q.startsWith(hero) || /[\n\r]/.test(q))return;
  const at=body.indexOf(q);
  if (at<0 || body.indexOf(q,at+1)>=0)return;
  const end=at+q.length,eol=body.indexOf('\n',at);
  const line=body.slice(body.lastIndexOf('\n',at)+1,eol<0?body.length:eol);
  if ((at && !/[。！？；，\s]/.test(body[at-1])) ||
      (end<body.length && !/[，。！；—\r\n]/.test(body[end]) && !/[。！；，]$/.test(q)))return;
  if (/[「『“”」』"|<>?？]/.test(line) || /如果|假如|打算|计划|准备|将要|想要|本来|回忆|想起|上次|昨天|昨日|去年|此前|曾经|之前|退款|退回|代付|报销|报价|标价|预付|押金|房款|工资|奖励|月租|月供|转账|外币/.test(line))return;
  // 仅接受主语、完成动作和本币数额相连的短句。不能用局部引文截掉否定、转述或金额小数。
  const v=q.slice(hero.length).replace(/[。！；，、]$/,'');
  const tokens=[...v.matchAll(/([\d零一二两三四五六七八九十百千万亿]+(?:[,，]\d{3})*(?:\.\d+)?)\s*(?:元|块钱|块)/g)];
  if (tokens.length!==1 || amountOf(tokens[0][1])!==amount)return;
  // 有尾部加收、合计或多笔时，不能从第一段数字截出一笔来补扣。仍兼容已明确结清总账后破折号所列明细。
  const rest=body.slice(end,eol<0?body.length:eol);
  if(/另[付交收]|(?:再|还|又|多)(?:交|付|花|收)|合计|总共|总计|一共/.test(rest) ||
    !rest.startsWith('——') && /[\d零一二两三四五六七八九十百千万亿]+\s*(?:元|块)/.test(rest))return;
  const frame=v.replace(tokens[0][0],'#');
  if (!/^(?:起身|走|去|到|在|柜台|收银台|窗口|前台|当场|直接|一共|总共|实际|顺手|扫码|用现金|现金|用手机|掏钱|又|已经|了|就|共|总计|则){0,9}(?:(?:付了|实付|支付了|结了|花了|付清了|付掉了|付款成功|结账|买单|付清)(?:共计|合计|一共|人民币|现金)?#(?:的)?(?:钱|账|车费|餐费|饭钱|票钱|门票|费用)?|(?:把|将)?#(?:的)?(?:钱|账|车费|餐费|饭钱|费用)(?:结了|结清了|付了|付清了))$/.test(frame))return;
  return {at,end:at+q.length,amount};
}
// 段号只决定查哪一段。自动补差仍须命中唯一短句；已扣金额完整匹配时才允许
// 在同一叙述句里对照总价、先金额后动作等写法。宽松核对绝不能产生 next。
function accounted(main,hero,amount) {
  const hits=[];
  for(const line of main.split(/[。；！？]/)) {
    if(!line.includes(hero) || /让人|转述|如果|假如|本来|以前|上次|上回|去年|之前|曾经|昨天|昨日|回忆|想起|听说|打算|准备|本想|计划|报价|标价|押金|退回|退款|转账|定金|预付|报销|月租|奖励|代付|说过|工资|外币|没有付|没付|未付|[?]/.test(line))continue;
    const tokens=[...line.matchAll(/([\d零一二两三四五六七八九十百千万亿]+(?:[,，]\d{3})*(?:\.\d+)?)\s*(?:元|块钱|块)/g)];
    if(tokens.length!==1 || amountOf(tokens[0][1])!==amount || !/^(?:[，\s]|$|买了|的账)/.test(line.slice(tokens[0].index+tokens[0][0].length)))continue;
    const v=line.replace(tokens[0][0],'#').trim(),i=v.indexOf(hero);
    if(v.indexOf(hero,i+hero.length)>=0)continue;
    const before=v.slice(0,i).trim(),after=v.slice(i+hero.length);
    if(!before || before.endsWith('，')) {
      const paid=/^(?:去柜台|起身|到柜台|在前台|当场|直接|已经|扫码|又|顺手|用现金|先){0,5}(?:(?:把|将)[^，#]{1,18}的账结(?:清)?了[，—]*(?:总共|一共|共计|合计|总计)#|(?:付了|支付了|花了|结清了|实付)#)/;
      // 途中拐进店里，花钱买下。只接同一主语的短过渡，不跨另一个人或转述。
      const shopping=/^(?:(?:一眼)?(?:瞅见|看见|发现|路过|经过)[^，#]{1,35}，)?(?:脚尖一拐|径直|直接|顺路|顺手|就)?(?:拐进|走进|走到|跑到|走了?过去|进了)[^，#]{0,12}，花了?#买了/;
      if(paid.test(after) || shopping.test(after))hits.push(v);
    }
    if(/(?:一共|总共|共计|合计|总计)#，(?:这回|这次)?$/.test(before) &&
      /^(?:抢先一步|当场|直接|抢先|已经|马上|就){0,3}(?:(?:抽|掏|拿)(?:了|出)钱递(?:了)?(?:进去|过去|给)|付了|付清了|结清了|付款了|买了单)/.test(after))hits.push(v);
  }
  return hits.length===1;
}
function payment(row,view,body,hero,existing) {
  const amount=cents(row?.金额);
  if(row?.付款人!==hero || !(amount>0))return;
  const numbered=Object.hasOwn(row,'段号'),q=row.原文;
  const quote=typeof q==='string' && q.trim() && q.length<=240 && !/[\r\n]/.test(q);
  if((!numbered || Object.hasOwn(row,'原文')) && !quote)return;
  const refs=numbered?[passageAt(view,row.段号)]:view.rows.filter(r=>r.quote.includes(q));
  const r=refs[0];
  if(refs.length!==1 || !r?.main || !r.main.includes(hero) || quote && !r.quote.includes(q))return;
  if(/没(?:有)?(?:真|能|实际)?(?:付|给钱|买单|结账)|未(?:付|结账)|并非|不曾|撤销|撤回|取消付款|失败|虚构|编的|假装|听说|传闻|转述|梦见|做梦|设想|上回|前天|那天|去年|找回|找零|退了|退钱|原价|优惠后|定金|预付|代垫|事后退|更正|口误/.test(r.main))return;
  const at=body.indexOf(r.quote);
  if(at<0 || body.indexOf(r.quote,at+1)>=0)return;
  if(quote){
    const matched=receipt(row,body,hero);
    if(matched)return matched;
    if(!q.includes(hero) || !r.main.includes(q) || !accounted(q,hero,amount))return;
  }else{
    // 只从指定段找可能的旧协议短句；不能截断同笔的小数、尾数、问句或分项。
    const start=r.quote.indexOf(hero);
    if(start>=0 && r.quote.indexOf(hero,start+hero.length)<0){
      const part=r.quote.slice(start).split(/[，。；！—]/,1)[0];
      const matched=receipt({...row,原文:part},body,hero);
      if(matched)return matched;
    }
  }
  if(existing && !/[？?]/.test(r.main) && accounted(r.main,hero,amount))return {at,end:at+r.quote.length,amount};
}
// 模拟局重算先验正文版本、上一笔余额、本轮整链和当前余额，再对账或补缺项。
function intact(s,turn,before) {
  if (!Array.isArray(s.transcript) || !s.transcript.includes(turn) || turn.simulationTurnComplete!==true || !turn.textVersion || turn.summaryStale || turn.expenseCheck?.sourceChanged ||
      turn.phoneEventsBodyHash!==storyPhoneBodyHash(turn.body) || (turn.expenseCheck?.version && turn.expenseCheck.version!==turn.textVersion))return false;
  let anchor=s.starting?.protagonist?.金钱;
  for(const t of s.transcript||[]) {
    if (t===turn)break;
    if(t?.role!=='assistant' || !Array.isArray(t.diffs))continue;
    const prior=t.diffs.findLast(cash);if(prior)anchor=prior.to;
  }
  if(cents(anchor)==null)return false;
  for(const d of (turn.diffs||[]).filter(cash)) {
    if(d.path.length!==2 || d._prev!==anchor || cents(d.to)==null)return false;
    anchor=d.to;
  }
  return before===anchor;
}
export function checkExpenses(s,body,rows,diffs,{turn,blocked=false}={}) {
  if(rows===undefined || Array.isArray(rows) && !rows.length)return {};
  const fail=why=>({why:'日常实付：'+why+'，未另扣，请核对。'});
  if(blocked || !Array.isArray(rows) || rows.length>8 || typeof body!=='string')return fail('回包不完整或有冲突');
  const p=s.protagonist,hero=p?.姓名;
  if(typeof hero!=='string' || !hero.trim() || (s.npcs||[]).some(n=>n?.姓名===hero))return fail('付款人不唯一');
  if(!/^(?:人民币|元|人民币元|RMB|CNY|￥)$/i.test(p?.货币名||''))return fail('无法核实本币');
  const existing=[...(turn?.diffs||[]),...diffs].filter(d=>cash(d) && d.by!=='monthly');
  const before=cents(p.金钱);
  if(turn && (turn.body!==body || !intact(s,turn,p.金钱)))return fail('原文或历史余额无法核对');
  if(before==null)return fail('金额或余额无效');
  const view=sceneView(body);
  const visible=body.replace(/<(think|analysis|reasoning|thinking|director_notes|导演笔记)(?=\s|>)[^>]*>[\s\S]*?(?:<\/\1>|$)/gi,'\n')
    .replace(/^[ \t]*:::[^\r\n]*\r?\n[\s\S]*?(?:^[ \t]*:::[^\S\r\n]*$|(?![\s\S]))/gm,'\n');
  // 同额多笔或引文重叠无法排除重复叙述，只提示核对，不动原有余额差分。
  const verified=[];
  for(const row of rows) {
    const item=payment(row,view,visible,hero,existing.length===1);
    if (!item || verified.some(x=>x.amount===item.amount || x.at<item.end && item.at<x.end))return fail('付款人、金额、原句或重复项未能核实');
    verified.push(item);
  }
  const total=verified.reduce((n,x)=>n+x.amount,0);
  if (!Number.isSafeInteger(total))return fail('金额或余额无效');
  if(existing.length){
    const d=existing[0],from=turn?cents(d._prev):before;
    if(existing.length===1 && d.path.length===2 && from!=null && cents(d.to)===from-total)return {};
    return fail('已有其他资金变化');
  }
  if(before<total)return fail('可用余额不足');
  return {next:(before-total)/100};
}
