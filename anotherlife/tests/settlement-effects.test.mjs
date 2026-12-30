import test from 'node:test';
import assert from 'node:assert/strict';
import {createHarness} from './harness.mjs';
import {checkExpenses} from '../lib/expense-evidence.mjs';
import {recordShared,sharedRecall,settlementView} from '../lib/shared-history.mjs';
import {sceneNames} from '../lib/scene-presence.mjs';
import {storyPhoneBodyHash} from '../lib/story-phone.mjs';

import {letterLines,checkDirection,letterPair} from '../lib/letter-boundary.mjs';
import {recordFeelings,selectedFeelings} from '../lib/feeling-evidence.mjs';

const gameId='test',clone=v=>JSON.parse(JSON.stringify(v));
const cast=()=>({protagonist:{姓名:'叶舟',金钱:100.06,货币名:'人民币',物品:[{名字:'宿舍钥匙',来历:'宿管'},{名称:'茶叶',品质:'N'}]},
  npcs:[{姓名:'陆静',actorId:'a',物品:[{名字:'小剪刀'}]},{姓名:'沈霞',actorId:'b'}],relationships:[{对象:'陆静',备注:'旧约'}]});
const names=p=>p.物品.map(x=>x.名称||x.名字||x).join('、');
const receipt1='「赚啦。」叶舟去柜台把两枚书签的账结了，总共三十八块钱，摊主包好一枚。陆静自己从兜里掏了十五块钱。';
const receipt2='店员盖上「慢递」方印，收了保管与邮寄的费用——一共三十六块钱，这回叶舟抢先一步抽了钱递进去，没给陆静争的机会。';
const meal='叶舟和陆静并肩走到河边，互相约好下次一起吃早茶。';
const address='陆静转身递给叶舟一张明信片，说：「咱俩互寄！你填我家里的地址，我填你家里的地址。谁先收到就拍照，不许偷看！」';
const action='叶舟把宿舍钥匙交给陆静，陆静收下了。';
const text=[receipt1,receipt2,action,address,'叶舟用完了茶叶。','陆静扔掉了小剪刀。'].join('\n');
const rows=[38,36].map((金额,i)=>({付款人:'叶舟',金额,段号:i+1}));
const debit=to=>({path:['protagonist','金钱'],to});
const wrong='两人互寄明信片，互填地址：陆静填北城家，叶舟填南城老家；封口保密。';
const user='给陆静的填的是陆静北城家里的地址，给叶舟的则是叶舟南城家里的地址。';
const reg=/叶舟填写陆静的收件地址，陆静填写叶舟的收件地址/;
async function setup(t,reply={},body=text){
  const e=await createHarness({fetchImpl(){throw Error('offline')},stream:async function*(r){
    const value=r.system.includes('上下文筛选器')?{ids:['npc.0'],memories:[]}:r.system.includes('后台变量结算器')?reply:r.system.includes('剧情记录员')?wrong:body;
    yield {type:'text-delta',index:0,text:typeof value==='string'?value:JSON.stringify(value)};
    yield {type:'finish',reason:{kind:'stop'}};
  }});t.after(()=>e.cleanup());const s=e.api.defaultState();Object.assign(s,{gameId,phase:'play',...cast(),simulation:{enabled:false},transcript:[]});
  Object.assign(s.config,{storyTools:true,toolMode:false,scentByAI:false,retrieve:{provider:'test',model:'r'},settle:{provider:'test',model:'s'},summary:{provider:'test',model:'sum'}});
  s.world.当前日期时间='2014年9月3日 08:00';s.story.current_message_index=0;
  return {e,s};
}

test('结算：主角与角色只交新物件仍保留原表；名字别名、同名属性、原名单、反向差分俱全',async t=>{
  const {e,s}=await setup(t);const a=s.protagonist,b=s.npcs[0];a.物品.unshift(...Array.from({length:45},(_,i)=>({名字:'票根'+i})));
  const before=clone([a.物品,b.物品]);const changes=e.api.settleToDiffs(s,{protagonist:{物品:[{名称:'宿舍钥匙',简介:'装进包里'},{名称:'书签'}]},chars:[{姓名:'陆静',物品:[{名字:'挂坠'}]}]});
  e.api.applyDiffs(s,changes);assert.equal(a.物品.length,48);assert.equal(a.物品[45].来历,'宿管');assert.equal(a.物品[45].简介,'装进包里');assert.equal(names(b),'小剪刀、挂坠');
  assert.deepEqual(clone(changes.find(d=>d.path[0]==='protagonist')._prev),before[0]);e.api.rollbackDiffs(s,changes);assert.deepEqual(clone([a.物品,b.物品]),before);
});

test('清单省略不删除：兼容路径、空值、整体主角替换、下标覆盖与同名歧义',async t=>{
  const {e,s}=await setup(t);const a=s.protagonist;a.物品.push({名字:'茶叶',品质:'R'});
  for(const u of [{物品:[]},{主角:{物品:null}},{protagonist:{物品:[{}]}},{other:[{path:['protagonist'],value:{姓名:'叶舟'}}]},
    {other:[{path:['protagonist','物品',0],value:{名字:'袋子'}}]},{protagonist:{物品:[{名字:'茶叶',品质:'SR'}]}}]){
    const before=clone(a.物品);e.api.applyDiffs(s,e.api.settleToDiffs(s,u));assert.deepEqual(clone(a.物品),before);
  }
  const changes=e.api.settleToDiffs(s,{other:[{path:'主角.物品',value:[{名字:'袋子'}]},{path:['npcs',0,'物品'],value:[{名字:'邮票'}]}]});
  e.api.applyDiffs(s,changes);assert.equal(names(a),'宿舍钥匙、茶叶、茶叶、袋子');assert.equal(names(s.npcs[0]),'小剪刀、邮票');
});

const gift={名字:'宿舍钥匙',操作:'转交',接收人:'陆静',段号:3};
test('明确转交原子处理，兼容增量获得、消耗、丢弃，回退可逆；不留控制字段',async t=>{
  const {e,s}=await setup(t);const u={protagonist:{物品:[gift,{操作:'消耗',名字:'茶叶',段号:5},{操作:'获得',名字:'小葫芦'}]},chars:[{姓名:'陆静',物品:[{操作:'丢弃',名字:'小剪刀',段号:6}]}]};
  const ds=e.api.settleToDiffs(s,u,[],null,{view:settlementView(text)});e.api.applyDiffs(s,ds);
  assert.equal(names(s.protagonist),'小葫芦');assert.equal(names(s.npcs[0]),'宿舍钥匙');assert.equal(s.npcs[0].物品[0].来历,'宿管');
  assert.doesNotMatch(JSON.stringify(ds),/接收人|操作|段号/);assert.equal(ds.filter(d=>d.path.at(-1)==='物品').length,2);
  e.api.rollbackDiffs(s,ds);assert.equal(names(s.protagonist),'宿舍钥匙、茶叶');assert.equal(names(s.npcs[0]),'小剪刀');
});

test('不凭空转移：错人、同名、奖励冻结、缺证据、只在对白或残缺回复，都不删原物',async t=>{
  const {e}=await setup(t);
  for(const [row,more,body] of [[{段号:8}],[{段号:1}],[{接收人:'沈霞'}],[{接收人:'叶舟'}],[{操作:'清空'}],[{操作:'赠送',接收人:'陌生人'}],
    [{},{frozen:true}],[{},{blocked:true}],[{},null,'\n一\n二\n「'+action+'」'],[{},null,'一\n二\n陆静把宿舍钥匙交给叶舟。']]){
    const s=cast(),before=clone(s),diagnostics=[];const ds=e.api.settleToDiffs(s,{protagonist:{物品:[{...gift,...row}]}},diagnostics,null,{view:settlementView(body||text),...more});
    e.api.applyDiffs(s,ds);assert.deepEqual(clone(s),before);assert.ok(diagnostics.length);
  }
  const s=cast();s.npcs.push({姓名:'陆静'});const ds=e.api.settleToDiffs(s,{protagonist:{物品:[gift]}},[],null,{view:settlementView(text)});
  assert.equal(ds.length,0);
});

test('对账使用真实段号：同段对白、别人自付、先报总价、跨分句小额均可比对；不足以单独补扣',()=>{
  const s=cast();const same=checkExpenses(s,text,rows,[debit(26.06)]);assert.equal(same.why,undefined);assert.equal(same.next,undefined);
  const gum='走出小巷没几步，叶舟一眼瞅见路边那间杂货铺，脚尖一拐走了过去，花两块钱买了盒口香糖。';
  assert.equal(checkExpenses(s,gum,[{付款人:'叶舟',金额:2,段号:1}],[debit(98.06)]).why,undefined);
  assert.equal(checkExpenses(s,text,rows,[]).next,undefined);
  assert.equal(checkExpenses(s,'〔提示〕\n叶舟付了38元。',[rows[0]],[]).next,undefined);
  assert.equal(checkExpenses(s,':::wechat\n叶舟付了38元。\n:::\n叶舟付了38元。',[rows[0]],[]).next,62.06);
  assert.equal(checkExpenses(s,'叶舟付了38元。',[{...rows[0],原文:'叶舟付了38元'}],[]).next,62.06);
});

test('不把已扣当作错误付款人、虚构段号、对白、重复或改稿的豁免；保留余额冲突警告',()=>{
  const s=cast();
  for(const [entry,b] of [[{付款人:'陆静'}],[{段号:'1.0'}],[{原文:'杜撰原文'}],[{段号:2}],[{金额:15}],[{},'叶舟看着陆静付了38元。'],[{},'「叶舟付了38元。」'],[{},'叶舟说：「陆静付了38元。」'],[{},'如果叶舟付了38元，他就没钱了。'],[{},'叶舟付了38元5角。'],[{},'叶舟先拿出三十八块，后来没付。']]){
    const r={...rows[0],...entry};assert.match(checkExpenses(s,b||text,[r],[debit((10006-r.金额*100)/100)]).why,/未另扣/);
  }
  assert.match(checkExpenses(s,text,[rows[0],rows[0]],[debit(24.06)]).why,/重复/);
  assert.match(checkExpenses(s,text,rows,[debit(35)]).why,/资金/);
  const turn={body:text,phoneEventsBodyHash:storyPhoneBodyHash(text),simulationTurnComplete:true,textVersion:'v',diffs:[{...debit(26.06),_prev:100.06}]};
  s.transcript=[turn];s.starting=cast();s.protagonist.金钱=26.06;
  assert.equal(checkExpenses(s,text,rows,[],{turn}).why,undefined);
  turn.phoneEventsBodyHash='obsolete';assert.match(checkExpenses(s,text,rows,[],{turn}).why,/未另扣/);
});

const letter='叶舟在给陆静的明信片上写道：';const secret='「陆静，我和你一起住过的老屋已经拆了。毕业时来吃桃酥吧。」';
const closed='叶舟和陆静一起把两张明信片装进信封封好。';
const stateFor=body=>({...cast(),transcript:[{role:'assistant',seq:1,body,textVersion:'v'}]});
const old=(s,who='陆静')=>{const q=sharedRecall(s,'叶舟和'+who+'重逢。');return [q.directory(),q.sources(),...q.inspect(who).lines,...q.project([{id:who==='陆静'?'npc.0':'npc.1',tier:'现场'}])].join('\n');};
test('普通旧文、待判和新标注均隔开书信内容，保留可见的约定和封口',()=>{
  for(const inner of [letter+'\n'+secret,letter+secret,letter+'\n叶舟把桃酥递给陆静。\n署名：叶舟',letter+'\n> '+secret]){
    const body=[meal,inner,closed].join('\n'),s=stateFor(body);const q=old(s);assert.doesNotMatch(q,/桃酥/);assert.match(q,/早茶/);
    const view=settlementView(body),bad=view.rows.findIndex(x=>x.quote.includes('桃酥'))+1;
    if(bad)assert.ok(!view.rows[bad-1].share);
    const event={人物:'陆静',方式:'现场',进展:'经历'};
    recordShared(s,s.transcript[0],[{...event,原文:inner.split('\n')[1]||inner},{...event,段号:1}]);
    assert.equal(s.transcript[0].sharedAudit.accepted,1);assert.doesNotMatch(JSON.stringify(s.transcript[0].sharedHistory),/桃酥/);
    assert.ok(settlementView(body).rows.at(-1).share);
  }
  const b=letter+'\n陆静和叶舟约好吃桃酥。';assert.equal(sceneNames(cast(),b,[{姓名:'陆静',段号:2}]).size,0);
});

test('比较中的人不是赠礼人，代词动作连同前段实名送审；不能跨场景或从私下内容借人',()=>{
  const intro='站在树荫下的沈霞也拎着帆布包走了过来。',comparison='比起陆静的活泼，这位刚离开学校、比叶舟大两岁的姑娘没有多话。',pass='她从背包取了一盒龙井，递到叶舟手边。';
  const s=stateFor([meal,intro,comparison,pass,'「拿回去尝尝吧。」','叶舟笑着点点头。'].join('\n'));
  assert.doesNotMatch(old(s),/龙井/);assert.match(old(s),/早茶/);const tea=old(s,'沈霞');assert.match(tea,/沈霞也拎着.*龙井/);
  const q=sharedRecall(s,'叶舟又碰见沈霞了。'),candidate=q.directory().split('\n').find(x=>x.includes('龙井'));
  if(candidate)assert.match(q.project([{id:'npc.1',tier:'现场'}],[candidate.split(' ')[0]]).join('\n'),/沈霞也拎着.*龙井/);
  for(const barrier of ['另一边，沈霞也来了。','沈霞心里想起那盒龙井。',':::短信\n沈霞|过来\n:::'])assert.doesNotMatch(old(stateFor([barrier,comparison,pass].join('\n')),'沈霞'),/递到叶舟手边/);
});

test('首算/重算：互寄写反纠回，两方物品和余额可回退；收件、拆阅与当面承诺分开',async t=>{
  const update={world:{当前日期时间:'2014年9月3日 08:30'},paidExpenses:rows,protagonist:{物品:[gift],金钱:26.06},relationships:[{对象:'陆静',备注:wrong}],summary:wrong,sceneNpcs:[{姓名:'陆静',段号:3}],sharedEvents:[]};
  const {s,e}=await setup(t,update);await e.api.runTurn(s,user,user,{gameId});e.seed(gameId,s);
  for(let i=0;i<2;i++){
    if(i)await e.call('regenerateLatestVars',{gameId});const z=await e.api.loadState(gameId),a=z.transcript.at(-1);
    for(const v of [a.summary,z.relationships[0].备注,a.diffs.find(d=>d.path.join('.')==='relationships.0.备注').to])assert.match(v,reg);
    assert.equal(a.expenseCheck.state,'已有资金差分');assert.equal(z.protagonist.金钱,26.06);assert.equal(names(z.protagonist),'茶叶');assert.equal(names(z.npcs[0]),'小剪刀、宿舍钥匙');
    assert.equal(a.body,text);assert.equal(z.transcript.at(-2).body,user);await e.api.truncateFrom(z,a.seq);assert.equal(z.protagonist.金钱,100.06);assert.equal(names(z.protagonist),'宿舍钥匙、茶叶');
  }
  for(const r of e.requests.filter(r=>/创作立场|后台变量结算器/.test(r.system)))assert.match(r.system,/收件.*读|读.*收件/);
  assert.match(e.api.summaryRules({}),/收件.*读/);assert.ok(e.api.SETTLE_TOOL.parameters.properties.paidExpenses.items.required.includes('段号'));
});

test('拒绝把暂借、提议、另一件物品、亲属或引文算成转交；多件同名必须有唯一标识',async t=>{
  const {e}=await setup(t);
  for(const body of ['叶舟把宿舍钥匙交给陆静的母亲。','叶舟看沈霞把宿舍钥匙交给陆静。','叶舟劝沈霞把宿舍钥匙交给陆静。',
    '叶舟把宿舍钥匙递给陆静看了看又拿回来。','叶舟拿出宿舍钥匙后把书包交给陆静。','叶舟把宿舍钥匙交给陆静，后来又拿回来了。',
    '叶舟在明信片上写道：\n叶舟把宿舍钥匙交给陆静。','叶舟把宿舍钥匙交给陆静了吗？','叶舟把宿舍钥匙交给陆静，陆静又还给了叶舟。']){
    const s=cast(),view=settlementView(body);const ds=e.api.settleToDiffs(s,{protagonist:{物品:[{...gift,段号:view.rows.length}]}},[],null,{view});
    assert.equal(ds.length,0,body);
  }
  const s=cast();s.protagonist.物品[0].id='k1';s.protagonist.物品.push({名称:'宿舍钥匙',id:'k2'});
  const give=row=>e.api.settleToDiffs(s,{protagonist:{物品:[row]}},[],null,{view:settlementView(text)});
  assert.equal(give(gift).length,0);e.api.applyDiffs(s,give({...gift,id:'k2'}));assert.equal(s.npcs[0].物品[1].id,'k2');assert.equal(s.protagonist.物品[0].id,'k1');
});

test('NPC 之间和给新人物转交，方向唯一；不替别人改资料，能撤回新增者和物品',async t=>{
  const {e,s}=await setup(t);
  for(const who of ['沈霞','洪芸','叶舟']){
    const view=settlementView('陆静把小剪刀送给了'+who+'。');const more=who==='洪芸'?[{姓名:who,物品:[{名字:'花瓶'}]}]:[];
    const ds=e.api.settleToDiffs(s,{chars:[{姓名:'陆静',物品:[{操作:'赠送',名字:'小剪刀',接收人:who,段号:1}]},...more]},[],null,{view});
    e.api.applyDiffs(s,ds);assert.equal(names(s.npcs[0]),'');const target=who==='叶舟'?s.protagonist:s.npcs.at(-1);
    assert.equal(target.姓名,who);assert.equal(target.物品.at(-1).名字,'小剪刀');assert.ok(!JSON.stringify(ds).includes('段号'));
    e.api.rollbackDiffs(s,ds);assert.equal(s.npcs.length,2);assert.equal(names(s.npcs[0]),'小剪刀');
  }
});

test('付款段号不放松自动补扣：撤销、分项、假设及相同金额的别人的钱不采纳',()=>{
  for(const b of ['叶舟付了38元，实际没付。','叶舟付了38元，付后又退回。','叶舟付了38元，是我编的。','听说，叶舟付了38元。','上回，叶舟付了38元。','叶舟付了38元，又收到找零。',
    '叶舟付了38元，另交2元，总共40元。','价格如果没涨，叶舟付了38元。','叶舟写信给陆静：「叶舟付了38元。」','叶舟在明信片上写道：\n叶舟付了38元。']){
    const r={...rows[0],段号:settlementView(b).rows.length};assert.equal(checkExpenses(cast(),b,[r],[]).next,undefined,b);
  }
  const s=cast();const disagree='叶舟付了38元。叶舟付了15元。';assert.ok(checkExpenses(s,disagree,[{...rows[0],原文:'叶舟付了15元'}],[debit(62.06)]).why);
  assert.equal(checkExpenses(s,'叶舟付了38元。',rows.slice(0,1),[]).next,62.06);
});

test('方向校对限于双向依据和并列地址，不改原话、别人的信、代填、非地址或改寄',()=>{
  const pair=letterPair(cast(),address,user);assert.deepEqual(pair,['叶舟','陆静']);
  for(const body of ['她对叶舟说：「咱俩互寄！」','叶舟拿起笔，陆静念出地址。',':::wechat\n'+address+'\n:::','<think>'+address+'</think>',address.replace('咱俩','如果咱俩'),address.replace('叶舟','叶舟和沈霞')])assert.equal(letterPair(cast(),body,user),undefined);
  for(const v of ['两人互寄，陆静填了申请，叶舟填了名字回家。','两人互寄，陆静填好信息，叶舟填好了单子回家。','代填地址：'+wrong,'「'+wrong+'」','改寄以后，'+wrong,'沈霞填北城地址，叶舟填写南城地址。'])assert.equal(checkDirection(v,pair),v);
  assert.equal(checkDirection(wrong,pair,'沈霞'),wrong);assert.match(checkDirection(wrong,pair),reg);
  assert.match(checkDirection(wrong.replace('陆静填','她填'),pair,'陆静'),reg);
});

test('信内邀请不作为情感原文；明确当面读出可由读者转述。信纸和其他物品的题字不混判',()=>{
  const body=letter+'\n> '+secret+'\n'+closed,s=stateFor(body),t=s.transcript[0];
  const u={role:'user',seq:1,body:user+'\n'+secret};s.transcript.unshift(u);
  const items=['正文','玩家'].map(来源=>({来源,感受者:'叶舟',对象:'陆静',原文:'毕业时来吃桃酥吧。'}));
  recordFeelings(s,t,u,items);assert.equal(selectedFeelings(s,[{id:'npc.0'}]).length,0);
  assert.equal(letterLines('叶舟指着写着「年级第二」的成绩单，陆静在旁边收起信纸。').size,0);
  assert.equal(letterLines('陆静已经拆开信封，她当着叶舟的面念道：「一起来吧。」').size,0);
  const opened='陆静读完信对叶舟说：「毕业时来吃桃酥吧。」';const v=stateFor(opened);recordShared(v,v.transcript[0],[{方式:'现场',人物:'陆静',进展:'经历',段号:1}]);
  assert.equal(v.transcript[0].sharedAudit.accepted,1);
});

test('分段和大总结再次写反时仍校正；摘要模型看不到信文，排除轮没有纠偏权',async t=>{
  const {e,s}=await setup(t);const b=[address,letter,'> '+secret,closed].join('\n');s.config.summaryOpts={mergeAt:2,keepTail:1};
  s.transcript=[{role:'user',seq:0,body:user+secret},{role:'assistant',seq:0,body:b},...[1,2].map(seq=>({role:'assistant',seq,body:'练琴'}))];
  s.story.current_message_index=3;e.seed(gameId,s);await e.call('runSummary',{gameId,start:0,end:0});
  const z=await e.api.loadState(gameId);assert.match(z.summaries[0].content,reg);assert.equal(z.transcript[1].body,b);
  assert.match(JSON.stringify(e.requests[0].messages),reg);assert.doesNotMatch(JSON.stringify(e.requests[0].messages),/桃酥/);
  z.summaries.push(...[1,2].map(n=>({start:n,end:n,content:'练琴'})));e.seed(gameId,z);await e.call('mergeSummaries',{gameId});
  const r=await e.api.loadState(gameId);assert.equal(r.summaries[0].kind,'mega');assert.match(r.summaries[0].content,reg);
  assert.match(e.requests[1].system,/未读内容/);assert.equal(e.requests.length,2);
  r.transcript[1].excludeFromContext=true;assert.doesNotMatch(e.api.summarySource(r,0,0,12000),reg);
});

test('同一次交割两方都报只记一件；备注和小结写反时以同一物件直接交接为准',async t=>{
  const reversed='陆静把宿舍钥匙交给叶舟。两人一起出了门。',body=action;
  const update={world:{当前日期时间:'2014年9月3日 08:30'},summary:reversed,protagonist:{物品:[{...gift,段号:1}]},
    chars:[{姓名:'陆静',物品:[{操作:'获得',名字:'宿舍钥匙',状态:'在外套里'}]}],relationships:[{对象:'陆静',备注:reversed}]};
  const {s,e}=await setup(t,update,body);await e.api.runTurn(s,'交钥匙。','交钥匙。',{gameId});const turn=s.transcript.at(-1);
  assert.equal(names(s.protagonist),'茶叶');assert.equal(names(s.npcs[0]),'小剪刀、宿舍钥匙');assert.equal(s.npcs[0].物品[1].来历,'宿管');
  assert.equal(s.npcs[0].物品[1].状态,'在外套里');
  for(const v of [turn.summary,s.relationships[0].备注]){assert.match(v,/叶舟把宿舍钥匙交给陆静/);assert.doesNotMatch(v,/陆静把宿舍钥匙交给叶舟/);assert.match(v,/一起出了门/);}
});

test('旧文相邻实名与代词一起选，比较后另起主体时不借前一个人，疑义则不交',()=>{
  const intro='陆静拎着帆布包走了过来。',pass='她取出一包绿茶递到叶舟手边。';
  assert.match(old(stateFor(intro+'\n'+pass)),/陆静拎着.*一包绿茶/);
  for(const mid of ['比起陆静，沈霞显得更安静。','比起陆静，另一位客人要高些。','比起陆静，她身边的朋友正要开口。']){
    const s=stateFor([intro,mid,pass].join('\n'));assert.doesNotMatch(old(s),/一包绿茶/);
    recordShared(s,s.transcript[0],[{人物:'陆静',进展:'经历',方式:'现场',段号:3}]);assert.equal(s.transcript[0].sharedAudit.accepted,0);
  }
});

test('书信只给作者保留全文，后续选人、当前轮结算与其小结不抄密信，人物见闻由公开原话决定',async t=>{
  const body=[address,letter,'> '+secret,closed].join('\n'),input=user+'\n'+secret;
  const {s,e}=await setup(t,{summary:wrong+secret,relationships:[{对象:'陆静',备注:wrong+secret}]},body);
  await e.api.runTurn(s,input,input,{gameId});const a=s.transcript.at(-1);
  assert.equal(a.body,body);assert.equal(s.transcript.at(-2).body,input);assert.doesNotMatch(a.summary+s.relationships[0].备注,/桃酥/);
  const sys=await e.api.storySystemPrompt(s,'又见到了陆静。',{});assert.ok(sys.includes(secret));assert.match(sys,/未读内容只属写信人/);
  for(const r of [e.requests.find(x=>x.system.includes('后台变量结算器')),e.requests.at(-1)])assert.doesNotMatch(JSON.stringify(r.messages),/桃酥/);
  for(const phrase of ['叶舟给陆静写了一封信：“明早一起吃桃酥。”','叶舟的便条上写着：「桃酥在门口。」'])assert.equal(letterLines(phrase).size,1);
});
