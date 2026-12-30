import {storyPhoneBodyHash} from './story-phone.mjs';

// 结算模型判定交易，程序只核实它提交的支付凭据。不从关键词、摘要、角色状态或历史自动推算开支。
export const EXPENSE_RULE='paidExpenses：逐笔检查主角本轮以本局货币实际付清的日常消费（包括小额和请客），无则 []。每笔填 {付款人:主角姓名,金额:实付正数,原文:从主角姓名起摘到实付金额和付款完成动作为止的连续原句，不附分项}。同一笔只列总额，不列分项、标价、计划、以前的付款、他人付款、退款、经营、系统奖励、资产或固定收支。金额或付款人不确定就不报。正常首算仍在金钱新值里计入一次；凭据供程序对账，不是再扣一次的指令。';
export const EXPENSE_SCHEMA={type:'array',maxItems:8,description:EXPENSE_RULE,items:{type:'object',additionalProperties:false,
  required:['付款人','金额','原文'],properties:{付款人:{type:'string'},金额:{type:'number'},原文:{type:'string',maxLength:240}}}};
const cash=d=>d?.path?.[0]==='protagonist' && (d.path.length===1 || d.path[1]==='金钱');
const cents=n=>typeof n==='number' && Number.isSafeInteger(Math.round(n*100)) && Math.round(n*100)/100===n?Math.round(n*100):null;
// 数值须与同一分句的原文一致。支持十进制及常用中文整数；不猜大额、省略单位或汇率。
function amountOf(raw) {
  if (/^(?:\d+|\d{1,3}(?:[,，]\d{3})+)(?:\.\d{1,2})?$/.test(raw))return cents(Number(raw.replace(/[,，]/g,'')));
  if (!/^(?:[一二两三四五六七八九]千)?(?:零?[一二两三四五六七八九]百)?(?:零?[一二三四五六七八九]?十)?(?:零?[一二三四五六七八九])?$/.test(raw) || /[百千][一二三四五六七八九]$/.test(raw))return null;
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
  const frame=v.replace(tokens[0][0],'#');
  if (!/^(?:起身|走|去|到|在|柜台|收银台|窗口|前台|当场|直接|一共|总共|实际|顺手|扫码|用现金|现金|用手机|掏钱|又|已经|了|就|共|总计|则){0,9}(?:(?:付了|实付|支付了|结了|花了|付清了|付掉了|付款成功|结账|买单|付清)(?:共计|合计|一共|人民币|现金)?#(?:的)?(?:钱|账|车费|餐费|饭钱|票钱|门票|费用)?|(?:把|将)?#(?:的)?(?:钱|账|车费|餐费|饭钱|费用)(?:结了|结清了|付了|付清了))$/.test(frame))return;
  return {at,end:at+q.length,amount};
}
// 模拟局重算的资金已提交。只有本轮没有普通资金差分、上笔余额到现值的链完整，才可补缺项。
function intact(s,turn,before) {
  if (turn.simulationTurnComplete!==true || !turn.textVersion || turn.summaryStale || turn.expenseCheck?.sourceChanged ||
      turn.phoneEventsBodyHash!==storyPhoneBodyHash(turn.body) || (turn.expenseCheck?.version && turn.expenseCheck.version!==turn.textVersion))return false;
  let anchor=s.starting?.protagonist?.金钱;
  for(const t of s.transcript) {
    if (t===turn)break;
    if(t?.role!=='assistant' || !Array.isArray(t.diffs))continue;
    const prior=t.diffs.findLast(cash);if(prior)anchor=prior.to;
  }
  if(cents(anchor)==null)return false;
  for(const d of (turn.diffs||[]).filter(cash)) {
    if(d.by!=='monthly' || d._prev!==anchor || cents(d.to)==null)return false;
    anchor=d.to;
  }
  return before===anchor;
}
export function checkExpenses(s,body,rows,diffs,{turn,blocked=false}={}) {
  if(rows===undefined || Array.isArray(rows) && !rows.length)return {};
  const fail=why=>({why:'日常实付：'+why+'，未另扣，请核对。'});
  if(blocked || !Array.isArray(rows) || rows.length>8 || typeof body!=='string')return fail('回包不完整或有冲突');
  const p=s.protagonist,hero=p?.姓名;
  if(typeof hero!=='string' || (s.npcs||[]).some(n=>n?.姓名===hero))return fail('付款人不唯一');
  if(!/^(?:人民币|元|人民币元|RMB|CNY|￥)$/i.test(p?.货币名||''))return fail('无法核实本币');
  const visible=body.replace(/<(think|analysis|reasoning|thinking|director_notes|导演笔记)(?=\s|>)[^>]*>[\s\S]*?(?:<\/\1>|$)/gi,'\n')
    .replace(/^[ \t]*:::[^\r\n]*\r?\n[\s\S]*?(?:^[ \t]*:::[^\S\r\n]*$|(?![\s\S]))/gm,'\n');
  // 同额多笔或引文重叠无法排除重复叙述，只提示核对，不动原有余额差分。
  const verified=[];
  for(const row of rows) {
    const item=receipt(row,visible,hero);
    if (!item || verified.some(x=>x.amount===item.amount || x.at<item.end && item.at<x.end))return fail('付款人、金额、原句或重复项未能核实');
    verified.push(item);
  }
  const total=verified.reduce((n,x)=>n+x.amount,0),before=cents(p?.金钱);
  if (before==null || !Number.isSafeInteger(total))return fail('金额或余额无效');
  const existing=[...(turn?.diffs||[]),...diffs].filter(d=>cash(d) && d.by!=='monthly');
  if(existing.length){
    const d=existing[0],from=turn?cents(d._prev):before;
    if(existing.length===1 && from!=null && cents(d.to)===from-total)return {};
    return fail('已有其他资金变化');
  }
  if(turn && !intact(s,turn,p.金钱))return fail('原文或历史余额无法核对');
  if(before<total)return fail('可用余额不足');
  return {next:(before-total)/100};
}
