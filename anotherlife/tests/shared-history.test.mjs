import test from 'node:test';
import assert from 'node:assert/strict';
import {createHarness} from './harness.mjs';
import {loadClient} from './client-harness.mjs';
import {createHistoryStorage} from '../lib/history-storage.mjs';
import {sharedRecall,recordShared} from '../lib/shared-history.mjs';
import {buildPhoneStoryBridge} from '../lib/phone-story.mjs';
import {planStoryPhone,applyStoryPhoneDiff,storyPhoneBodyHash} from '../lib/story-phone.mjs';
import {normalizeSettlementUpdate} from '../lib/settlement-compat.mjs';

const gameId='test',input='两年后，叶舟和陆静又见面了。';
const meal='两碗甜汤见了底，叶舟端着小碗，陆静笑着把最后一块桂花糕分给他。';
const people=()=>({protagonist:{姓名:'叶舟'},npcs:[{姓名:'陆静',actorId:'a',曾用名:'陆文',昵称:'小静'},{姓名:'李想',actorId:'b'}],relationships:[]});
const turn=(seq,body,date='2012年9月3日')=>({role:'assistant',seq,body,textVersion:'v'+seq,diffs:[{path:['world','当前日期时间'],to:date}]});
const one=(body=meal)=>({...people(),transcript:[turn(8,body)]});
const item=(原文,进展='经历',方式='现场')=>({人物:'陆静',原文,方式,进展});
const npc=(i=0,tier='现场')=>({id:'npc.'+i,tier});
const recall=(s,q=input)=>sharedRecall(s,q).project([npc()]).join('\n');
const hits=(v,k)=>v.split(k).length-1;

test('只收唯一可定位的原句，保留条件和否定；新证据不变成角色字段或未知差分',()=>{
  const body='2012年9月3日，叶舟和陆静约好：如果天气晴朗，再一起去渡口。',s=one(body),t=s.transcript[0];
  const row={...item('再一起去渡口。','约定'),时间:'2012年9月3日',结论:'永远有效'};
  const payload={sharedEvents:[row]},errors=[];
  assert.deepEqual(normalizeSettlementUpdate(s,payload,errors).update,payload);assert.deepEqual(errors,[]);
  recordShared(s,t,[row,row,{...row,进展:'已完成'},item('捏造经历'),{...row,人物:'未登记'}],['陆静']);
  assert.equal(t.sharedHistory.rows.length,1);assert.equal(t.sharedHistory.rows[0].quote,body);
  assert.doesNotMatch(JSON.stringify(t.sharedHistory),/永远有效|捏造经历/);
  assert.match(recall(s),/2012年9月3日·当轮标注·现场·约定.*如果天气晴朗/);
  const old=structuredClone(t.sharedHistory);recordShared(s,t,[item('重复的对白。')]);assert.deepEqual(t.sharedHistory,old);
  recordShared(s,t,[]);assert.equal(recall(s),'');assert.deepEqual(s.npcs,people().npcs);
});

test('版本、身份和排除逐次校验，不按旧数组位置认人；同名、旧别名或归档冲突不串人',()=>{
  const s=one(),t=s.transcript[0];recordShared(s,t,[item(meal)]);
  s.npcs.reverse();assert.equal(recall(s),'');assert.match(sharedRecall(s,'小静').project([npc(1)]).join(''),/桂花糕/);
  s.npcs.reverse();for(const patch of [{excludeFromContext:true},{body:meal+'改过了。'},{textVersion:'v9'},{simulationTurnComplete:false}]){
    assert.equal(recall({...s,transcript:[{...t,...patch}]}),'');
  }
  for(const row of [{姓名:'陆静'},{姓名:'另一个人',actorId:'a'},{姓名:'他人',别名:['陆静']}])assert.equal(recall({...s,npcs:[...s.npcs,row]}),'');
  s.npcs[0].actorId='new';assert.equal(recall(s),'');delete t.sharedHistory;
  s.simulation={actorRefs:[{actorId:'a',name:'陆静',archived:true}]};assert.equal(recall(s),'');
  assert.throws(()=>sharedRecall(s,'陆静').inspect('陆静'),/同名/);
});

test('旧档不依赖角色ID、出场差分、关系备注和小结；玩家消息、导演内容与未发送草稿不作见证',()=>{
  const s=one();delete s.npcs[0].actorId;s.transcript[0].body=meal.replace('陆静','陆文');
  Object.assign(s.transcript[0],{summary:'陆静和叶舟一起见过虚构人物。',think:'私有思考',ctx:{text:'绝不读旧快照'}});
  s.transcript[0].diffs.push({path:['relationships',0,'备注'],to:'被错误记入的未来承诺'});
  s.transcript.push({role:'user',seq:9,body:'叶舟和陆静一起去月球。',sent:'单独的隐含附注'});
  const before=structuredClone(s);assert.match(recall(s),/原文线索.*陆文/);assert.doesNotMatch(recall(s),/虚构人物|私有思考|旧快照|月球|未来承诺|隐含附注/);
  assert.deepEqual(s,before);assert.equal(sharedRecall(s,input,{originals:[s.transcript[0]]}).directory(),'');
  for(const body of ['叶舟拿出笔。\n另一边，陆静坐在家里。','陆静和母亲聊起叶舟。','陆静背着叶舟和人见面。','陆静在心里答应了叶舟。',
    '陆静的草稿里写着叶舟和她一起散步。','陆静笑着问母亲：「叶舟会来吗？」','叶舟坐在船上，陆静却在家里。',
    '叶舟和陆静一起交换号码：13800000000。','<think>\n'+meal+'\n</think>',':::lyrics\n'+meal+'\n:::', '陆静和叶舟约好去打球的消息没有发送。']) {
    const old=one(body),h=old.transcript[0];h.summary=meal;
    assert.equal(recall(old),'',body);recordShared(old,h,[item(body)]);assert.equal(h.sharedHistory,undefined,body);
  }
});

test('跨日收尾按轮内范围标出，不用结算日冒充发生日；连续引语可凭说话前动作定位',()=>{
  const s=one('五月六号傍晚那顿小吃，阿梅学着陆静喝甜汤，把糖浆蹭在鼻尖上。\n那天晚上回到街口，陆静回家，叶舟也回了学校。');
  Object.assign(s.transcript[0].diffs[0],{_prev:'2011年5月6日',to:'2011年5月7日'});
  s.transcript.unshift(turn(2,'陆静在灯下停住脚步。\n她抬头看着叶舟，围巾在风里扬起来。\n「走到这儿就行。」\n姑娘挥手：「今天这顿算拜师礼！」\n叶舟笑出声，伸手递回纸袋。','2010年5月5日'));
  assert.match(recall(s,'阿梅 喝甜汤'),/2011年5月6日至2011年5月7日.*鼻尖/);
  assert.match(sharedRecall(s,'拜师').inspect('陆静').lines[0],/^第2轮.*拜师礼/);
});

test('新标注区分约定、改期、兑现和取消；独立分镜、通讯卡和重复原话不记录',()=>{
  const s=one();s.transcript=[];
  for(const [i,stage]of ['约定','改期','兑现','取消'].entries()){
    const t=turn(i,'陆静与叶舟通过电话商量，第'+i+'件事的进展是'+stage+'。');
    recordShared(s,t,[item(t.body,stage,'远程')]);s.transcript.push(t);
  }
  const v=recall(s);for(const k of ['约定','改期','兑现','取消'])assert.ok(v.includes('远程·'+k));
  const t=turn(4,meal);recordShared(s,t,[item(meal)],[]);assert.equal(t.sharedHistory,undefined);
  for(const body of [meal+'\n'+meal,':::wechat\n'+meal+'\n:::']) {const row=turn(5,body);recordShared(s,row,[item(meal)]);assert.equal(row.sharedHistory,undefined);}
});

test('长档预算与候选 ID 独立，跨年里程碑、精确线索和模型点选可找回；提及或未选不能靠事件号越权',()=>{
  const s=one();s.transcript=[];
  for(let i=0;i<300;i++)s.transcript.push(turn(i,'叶舟和陆静一起乘第'+i+'号船，'+(i===37?'蓝花伞':'素伞')+'。'+'沿途有风。'.repeat(25)+'尾证'+i+'。',(2000+Math.floor(i/15))+'年1月1日'));
  const r=sharedRecall(s,input),dir=r.directory();assert.ok(dir.length<=4800 && dir.split('\n').length<=48);
  const lines=dir.split('\n');const id=lines.at(-1).split(' ')[0],seq=lines.at(-1).match(/第(\d+)轮/)[1];
  assert.equal(r.project([npc(0,'提及')],[id]).length,0);assert.equal(r.project([npc(1)],[id]).length,0);
  const plain=r.project([npc()]).join('\n');assert.ok(!plain.includes('尾证'+seq+'。'));
  const v=r.project([npc()],[{},'npc.0','m.invalid',id,id]).join('\n');assert.equal(hits(v,'尾证'+seq+'。'),1);assert.ok(v.length<=2700);
  assert.match(plain,/2019年1月1日/);assert.match(v,/2018年1月1日/);assert.doesNotMatch(v,/2019年1月1日/);assert.match(recall(s,'陆静 蓝花伞'),/尾证37。/);
});

test('同地多次不串场，保留后来的改约；重读剔除原轮、重写和截断不使用缓存结果',()=>{
  const s=one();s.transcript.push(turn(11,'叶舟和陆静一起喝第二次甜汤。','2013年10月8日'));
  const r=()=>sharedRecall(s,'陆静 甜汤').inspect('陆静').lines;
  assert.equal(r().length,2);assert.match(r().join(''),/2012年9月3日/);assert.match(r().join(''),/2013年10月8日/);
  s.transcript[0].excludeFromContext=true;assert.equal(r().length,1);s.transcript[0].excludeFromContext=false;
  s.transcript[0].body='只有一张桌子。';assert.equal(r().length,1);s.transcript.length=1;assert.deepEqual(r(),[]);
});

for(const platform of ['wechat','qq','sms'])test(platform+'：仅收台账、原文和收发方向吻合的旧私聊，近期已附不复读',()=>{
  const s={...people(),手机:{线程:{}},story:{current_message_index:10},transcript:[]};
  const time='2012-08-31 18:23',content='那就说好，下周见。',sender='陆静',recipient='叶舟';
  const body=(platform==='sms'?[':::sms','发件人|'+sender,'收件人|'+recipient,'时间|'+time,'内容|'+content,':::']:
    [':::'+platform,'联系人|陆静','时间|'+time,'陆静|'+content,':::']).join('\n');
  const row={...turn(1,body),phoneEventsBodyHash:storyPhoneBodyHash(body)};s.transcript.push(row);
  const plan=planStoryPhone(s,{seq:1,body,events:platform==='sms'?[]:[{platform,sender,recipient,content,time}]});
  for(const d of plan.diffs)applyStoryPhoneDiff(s,d);
  const view=opts=>sharedRecall(s,'陆静',{},buildPhoneStoryBridge(s,opts)).project([npc()]).join('\n');
  assert.equal(view(), '');const old=()=>view({oldLimit:0});assert.match(old(),/2012-08-31·私聊原文·远程.*陆静：那就说好/);
  const thread=Object.values(s.手机.线程)[0],initial=thread[0];
  for(const patch of [{sender:'叶舟'},{方向:'out'},{可见成员:['陆静']},{内容:'改了'},{来源轮次:6}]){thread[0]={...initial,...patch};assert.equal(old(),'');}
  thread[0]=initial;row.body+='\n改文';assert.equal(old(),'');row.body=body;row.excludeFromContext=true;assert.equal(old(),'');row.excludeFromContext=false;
  thread.length=0;assert.equal(old(),'');
});

const story=r=>String(r.system).includes('【创作立场】');
const settle=r=>String(r.system).includes('后台变量结算器');
const pick=r=>String(r.system).includes('上下文筛选器');
async function host(t,opts={}) {
  const e=await createHarness({fetchImpl(){throw Error('offline')},stream:async function*(r){
    const reply=story(r)?opts.body||'码头上有行人经过。':settle(r)?opts.update||{summary:'有人经过。'}:typeof opts.answer==='function'?opts.answer(r):opts.answer||{ids:['npc.0'],tiers:{'npc.0':'现场'}};
    if (story(r)&&opts.tool) yield {type:'block-end',index:0,block:{type:'tool-call',id:'g',name:'game',arguments:{game_content:reply,options:[]}}};
    else yield {type:'text-delta',index:0,text:typeof reply==='string'?reply:JSON.stringify(reply)};
    yield {type:'finish',reason:{kind:'stop'}};
  }});t.after(()=>e.cleanup());
  // 插件启动会异步写一次版本日志。先等它完成，再快照整个 MapFS 验证只读。
  await new Promise(resolve=>setImmediate(resolve));
  const s=e.api.defaultState();Object.assign(s,{gameId,phase:'play',simulation:{enabled:false},...people(),transcript:[]});
  Object.assign(s.config,{storyTools:true,toolMode:!!opts.tool,baseline:'姓名',retrieveMax:1,bodyMinWords:0,bodyMaxWords:0,
    recentRounds:3,storyOpts:{分层回看:10,保留段:20},retrieve:{provider:'test',model:'r'},settle:{provider:'test',model:'s'}});
  s.world.当前日期时间='2014年9月3日 08:00';s.story.current_message_index=0;
  return {e,s};
}
function extended(s,n) {
  s.transcript=[{seq:0,role:'user',body:'到了。'},turn(0,'天亮了。'.repeat(1400)+'\n'+meal)];
  for(let seq=1;seq<=n;seq++){
    const remote=seq%19===0;
    const row=turn(seq,remote?'陆静给叶舟打电话，约好了第'+seq+'号班车上再聊。':'窗外有风。','2014年8月1日');
    if(remote)recordShared(s,row,[item(row.body,'经历','远程')]);
    row.summary='· 时间：早晨\n· 地点：门外\n· 发生的事：一日小结。';
    s.transcript.push({seq,role:'user',body:'过一天。',sent:'未公开的附注'},row);
  }
  s.summaries=Array.from({length:Math.floor(n/10)},(_,i)=>({start:i*10,end:i*10+9,name:'段'+i,content:'早上起了风。'}));
  s.story.current_message_index=n+1;
}
for(const n of [200,400])test('无提示重逢：'+n+'轮后、冷归档与连续远程交流，实际预览、生成、整轮重发共用一次选人',async t=>{
  const opts={tool:n===400,answer:n===400?'["npc.0"]':{ids:['npc.0'],tiers:{'npc.0':'现场'},memories:['m.9999']}};
  const {e,s}=await host(t,opts);extended(s,n);
  const store=()=>createHistoryStorage({read:async k=>JSON.parse(e.files.get(k)),write:async(k,v)=>e.files.set(k,JSON.stringify(v)),directory:'memory/'});
  const packed=await store().prepare(s,gameId);assert.ok(packed._historyArchive.count>0);
  assert.equal((await store().hydrate(packed)).transcript[1].body.endsWith(meal),true);e.seed(gameId,packed);
  const original=[...e.files],read=await e.call('inspectSharedHistory',{gameId,actor:'陆静'});
  assert.ok(read.count>10);assert.match(read.lines[0],/桂花糕/);assert.deepEqual([...e.files],original);assert.equal(e.requests.length,0);
  const v=await e.call('previewSystemPrompt',{gameId,input});assert.equal(v.ok,true);assert.ok(v.steps.find(x=>x.k==='人物往事')?.on);
  const preview=await e.call('previewContext',{gameId,input});assert.equal(preview.ids.filter(x=>x.startsWith('npc.')).length,1);assert.match(preview.text,/桂花糕/);
  await e.call('generateStory',{gameId,input});await e.call('regenFrom',{gameId,seq:n+1});
  const rr=e.requests.filter(pick),ss=e.requests.filter(story),cc=e.requests.filter(settle);
  assert.deepEqual([rr.length,ss.length,cc.length],[4,2,2]);
  for (const r of rr){assert.match(JSON.stringify(r),/人物往事目录.*桂花糕/);assert.doesNotMatch(JSON.stringify(r),/未公开的附注/);}
  for (const sys of [v.text,...ss.map(x=>x.system)]){
    assert.equal(hits(sys,meal),1);assert.match(sys,/第0轮·陆静·轮内参考 2012年9月3日/);assert.doesNotMatch(sys,/天亮了。天亮了。/);
  }
  for (const r of cc) {assert.doesNotMatch(JSON.stringify(r),/桂花糕/);assert.ok(r.tools.some(t=>t.parameters.properties.sharedEvents));}
  const latest=(await e.api.loadState(gameId)).transcript.at(-2);assert.match(latest.ctx.text,/人物往事.*\n.*\n.*桂花糕/);
});

test('新结算与重算用同一原文版本，不新增请求；改写、明确空和失效标注不被旧档路径复活',async t=>{
  const opts={body:meal,update:{summary:'吃过了。',sceneNpcs:['陆静'],sharedEvents:[item(meal)]}};
  const {e,s}=await host(t,opts);await e.api.runTurn(s,input,input,{gameId});
  const latest=s.transcript.at(-1);assert.equal(latest.sharedHistory?.rows.length,1,JSON.stringify(latest.issues));
  assert.equal(latest.sharedHistory.version,latest.textVersion);assert.equal(e.requests.filter(settle).length,1);
  assert.ok(!latest.issues.some(x=>x.why?.includes('sharedEvents')));e.seed(gameId,s);
  const inspect=()=>e.call('inspectSharedHistory',{gameId,actor:'陆静'});
  assert.equal((await inspect()).count,1);
  opts.update.sharedEvents=[item('假的新原话')];await e.call('regenerateLatestVars',{gameId});assert.equal((await inspect()).count,1);
  opts.update.sharedEvents=[];await e.call('regenerateLatestVars',{gameId});assert.equal((await inspect()).count,0);
  opts.update.sharedEvents=[item(meal)];await e.call('regenerateLatestVars',{gameId});assert.equal((await inspect()).count,1);
  await e.call('editTurnBody',{gameId,role:'assistant',seq:latest.seq,body:meal+'不同版本。'});assert.equal((await inspect()).count,0);
});

test('同一次 AI 检索可选更早的细节，不占人物配额；关闭开关、提及与错选不附旧文，关键词降级可用',async t=>{
  const opts={answer:{ids:['npc.0']}};const {e,s}=await host(t,opts);extended(s,60);
  s.transcript[1].body='陆静和叶舟一起看戏。'+'幕间休息。'.repeat(22)+'压轴尾证。';s.transcript[3].body=meal;e.seed(gameId,s);
  const preview=()=>e.call('previewContext',{gameId,input});const first=await preview();assert.doesNotMatch(first.text,/压轴尾证/);
  const cat=JSON.stringify(e.requests[0].messages),id=cat.match(/(m\.\d+) npc\.0 第0轮/)?.[1];assert.ok(id);
  opts.answer={ids:['npc.0','npc.1'],memories:[id,id]};const selected=await preview();assert.match(selected.text,/压轴尾证/);assert.equal(hits(selected.text,'压轴尾证'),1);
  assert.ok(!selected.ids.includes('npc.1'));opts.answer.tiers={'npc.0':'提及'};assert.doesNotMatch((await preview()).text,/人物往事/);
  opts.answer={ids:['npc.1'],memories:[id]};assert.doesNotMatch((await preview()).text,/桂花糕|压轴尾证/);
  opts.answer='not json';const fallback=await preview();assert.equal(fallback.via,'keyword');assert.match(fallback.text,/桂花糕/);
  s.config.storyTools=false;e.seed(gameId,s);assert.doesNotMatch((await preview()).text,/人物往事|桂花糕/);assert.doesNotMatch(JSON.stringify(e.requests.at(-1)),/人物往事目录|桂花糕/);
  const before=[...e.files],count=e.requests.length;const view=await e.call('inspectSharedHistory',{gameId,actor:'小静',query:'甜汤'});
  assert.equal(view.enabled,false);assert.match(view.lines[0],/桂花糕/);assert.equal(e.requests.length,count);assert.deepEqual([...e.files],before);
});

test('存档页只读重建：窄屏不自动扫描，切换对象清结果，单项开启不修改轮数及未保存的草稿',async t=>{
  const {e,s}=await host(t);extended(s,25);s.config.storyTools=false;s._revision=8;e.seed(gameId,s);const calls=[];
  const c=loadClient(async(name,args)=>{const k=name.split('/').pop().replace(/-([a-z])/g,(_,x)=>x.toUpperCase());calls.push([k,args]);return e.call(k,args);});
  c.setViewport(360,740);c.render().functions.initLoaded(s);c.render().functions.openSettings();
  const walk=n=>Array.isArray(n)?n.flatMap(walk):n&&typeof n==='object'?[n,...walk(n.kids||[])]:[];
  const nodes=()=>walk(c.render().tree),button=label=>nodes().find(n=>n.props?.onClick && n.kids?.[0]===label),field=label=>nodes().find(n=>n.props?.['aria-label']===label);
  const result=()=>nodes().find(n=>typeof n.kids?.[0]==='string' && n.kids[0].includes('桂花糕'));
  button('存档').props.onClick();assert.equal(button('重建并核对往事').props.disabled,true);assert.equal(calls.length,0);
  field('人物档案姓名').props.onChange({target:{value:'陆静'}});field('关键词或日期（可选）').props.onChange({target:{value:'甜汤'}});
  const before=[...e.files];await button('重建并核对往事').props.onClick();assert.equal(result().props.style.overflowWrap,'anywhere');assert.deepEqual([...e.files],before);
  field('人物档案姓名').props.onChange({target:{value:'李想'}});assert.equal(result(),undefined);
  button('记忆').props.onClick();await field('正文生成可查过往原文').props.onChange({target:{checked:true}});
  assert.equal(e.getState(gameId).config.storyTools,true);assert.equal(e.getState(gameId).config.recentRounds,3);assert.deepEqual(e.getState(gameId).config.storyOpts,{分层回看:10,保留段:20});
  assert.deepEqual(calls.map(([k])=>k),['ping','inspectSharedHistory','saveConfig']);assert.deepEqual(Object.keys(calls[2][1].config),['storyTools']);assert.equal(e.requests.length,0);
});

test('完整档来回导入：无索引老正文与结算标注一起保留，重新勾选恢复，回退不留下幽灵记录',async t=>{
  const {e,s}=await host(t);extended(s,70);
  const old=s.transcript[1];delete old.textVersion;delete old.simulationTurnComplete;
  const current=s.transcript.at(-1);current.body='叶舟和陆静一起买下两张老邮票。';recordShared(s,current,[item(current.body)]);
  e.seed(gameId,s);const {json}=await e.call('exportSession',{gameId});assert.ok(json.includes('sharedHistory'));
  const target='reopened';await e.call('importSession',{gameId:target,json});
  const inspect=async query=>(await e.call('inspectSharedHistory',{gameId:target,actor:'陆静',query})).lines.join('');
  assert.match(await inspect('桂花糕'),/桂花糕/);assert.match(await inspect('邮票'),/当轮标注.*老邮票/);
  await e.call('setTurnContext',{gameId:target,seq:0,includeInContext:false});assert.doesNotMatch(await inspect('桂花糕'),/桂花糕/);
  await e.call('setTurnContext',{gameId:target,seq:0,includeInContext:true});assert.match(await inspect('桂花糕'),/桂花糕/);
  const loaded=await e.api.loadState(target);await e.api.truncateFrom(loaded,70);assert.doesNotMatch(recall(loaded),/老邮票/);
  assert.equal(e.requests.length,0);assert.equal(e.getState(gameId).transcript.at(-1).sharedHistory.rows[0].quote,current.body);
});

test('无旧开关仍可免费查，未明确开启不擅自把往事发给检索；原档缺失或残缺不能新建、写回或调用模型',async t=>{
  const {e,s}=await host(t);extended(s,12);delete s.config.storyTools;e.seed(gameId,s);
  const before=[...e.files];const get=gameId=>e.call('inspectSharedHistory',{gameId,actor:'陆静'});
  const r=await get(gameId);assert.match(r.lines[0],/桂花糕/);assert.equal(r.enabled,false);await assert.rejects(get('not-found'));
  assert.deepEqual([...e.files],before);assert.equal(e.requests.length,0);
  const p=await e.call('previewContext',{gameId,input});assert.doesNotMatch(p.text,/桂花糕/);assert.doesNotMatch(JSON.stringify(e.requests),/往事目录|桂花糕/);
});

test('已导入的标注也须复查身份证据，不可转给别人或指向幕后片段、敏感号码',()=>{
  const s=one(meal+'\n<导演笔记>\n叶舟和陆静一起离开现场。\n</导演笔记>');const t=s.transcript[0];recordShared(s,t,[item(meal)]);
  const bad=t.sharedHistory.rows[0];bad.quote='叶舟和陆静一起离开现场。';assert.equal(recall(s),'');
  bad.quote=meal;bad.id='b';bad.name='李想';assert.equal(sharedRecall(s,'李想').project([npc(1)]).length,0);
  assert.equal(recall(one('陆静、甲乙、丙丁和上周叶舟陪着吃饭的同学都在那儿。')),'');
  assert.equal(recall(one('叶舟送走陆静之后，端着冷水独自坐下来。')),'');
});

test('四人同时出场仍可点选早期原文，旧事不影响人物限额，正文不填满目录',()=>{
  const s=one();s.transcript=[];const names=['陆静','李想','老程','木林'];s.npcs=names.map(姓名=>({姓名}));
  for(let i=0;i<30;i++)for(const [j,name]of names.entries())s.transcript.push(turn(i*4+j,'叶舟和'+name+'一起打羽毛球，'+'天很高。'.repeat(32)+'记号'+i+'。','2012年8月'+(i+1)+'日'));
  const r=sharedRecall(s,names.join('、')+'和叶舟重逢');const id=r.directory().split('\n').find(x=>x.includes('npc.3 第111轮'))?.split(' ')[0];
  assert.ok(id);const v=r.project(names.map((_,i)=>npc(i)),[id]);assert.ok(v.some(x=>x.includes('记号27。')));assert.ok(v.length<=9);
  const single=sharedRecall(s,'陆静').project([npc()]);assert.ok(single.length<=4);
});

const pairNote='陆静和李想一起修好了那只蓝色风筝。';
const pairItem=(v=pairNote,extra={})=>({...item(v),对方:'李想',...extra});
const pairView=(s,q='陆静和李想又见面了。',picked=[npc(),npc(1)])=>sharedRecall(s,q).project(picked).join('\n');
const choice='陆静决定推掉演出，哪怕要退掉已经到手的定金。';
const choiceItem={人物:'陆静',方式:'个人',进展:'决定',原文:choice};

const question='叶舟抬头问她：「那两家约稿呢？」';
const report='「书店的那家我已经回信拒绝了，另一家等暑假再看。」陆静点点头。';
const response='「回信推得挺快。」叶舟笑着点头。';
const exchangeBody=[question,report,response].join('\n');
const partial=(extra=[])=>{
  const s=one([meal,exchangeBody,...extra].join('\n')),t=s.transcript[0];
  recordShared(s,t,[item(meal,'兑现'),item('原文里根本没有的承诺'),item(report,'取消','远程')]);
  assert.equal(t.sharedAudit.state,'部分采纳');assert.equal(t.sharedAudit.accepted,1);
  return {s,t};
};

test('部分采纳：保留已验原句，补取独立答复，不靠玩家点题，不把被拒标签或原句重复塞回',()=>{
  const {s,t}=partial(),before=structuredClone(t);
  const r=sharedRecall(s,input),d=r.directory(),v=recall(s);
  for(const x of [r.inspect('陆静').lines.join('\n'),v,recall(s,'陆静 书店')]){
    assert.match(x,/当轮标注.*兑现.*桂花糕/);assert.match(x,/原文线索.*另一家等暑假再看/);
    assert.equal(hits(x,meal),1);assert.equal(hits(x,report),1);assert.doesNotMatch(x,/没有的承诺|取消|远程/);
  }
  assert.match(r.inspect('陆静').audit,/部分采纳.*另列独立原文线索.*不计入采纳数/);
  assert.equal(hits(d,meal),1);assert.match(d,/书店/);assert.equal(hits(r.project([npc()],['m.0','m.1']).join(''),report),1);
  assert.deepEqual(t,before);assert.equal(sharedRecall(s,input,{originals:[t]}).directory(),'');
  assert.deepEqual(r.project([npc(0,'提及')],['m.0','m.1']),[]);
});

test('部分采纳仍不能推测草稿、旁人、传闻、未发生的交集或越过已采纳段接话',()=>{
  const list=['叶舟没见到陆静，两人没能一起去码头。','陆静的父亲和叶舟一起去码头。',
    '陆静听说叶舟和她一起上了报纸。','叶舟和陆静的朋友在码头握手。',
    '陆静对叶舟的照片笑着说：「去码头」。','陆静看着叶舟的草稿，提到码头。',
    '叶舟和陆静约好去码头的消息只是传闻。','叶舟和陆静在码头没有碰头。',
    '叶舟和陆静会一起去码头。','前些天叶舟和陆静一起去码头。','叶舟和陆静也许会一起去码头。','陆静在心里对叶舟说：「去码头」。',
    '<导演笔记>\n陆静和叶舟在码头见面。\n</导演笔记>',':::wechat\n陆静和叶舟一起划船。\n:::',
    '「我在码头。」叶舟抬头问道。\n'+meal+'\n「码头。」陆静朝窗外点头。'];
  for(const line of list){
    const {s,t}=partial();t.body=line.includes(meal)?line:meal+'\n'+line;
    recordShared(s,t,[item(meal),item('假的承诺')]);
    const r=sharedRecall(s,'陆静 码头');assert.equal(r.inspect('陆静').count,1,line);assert.doesNotMatch(r.directory(),/码头|划船/);
  }
});

test('不把有效空、全采纳、坏版本、坏归属、丢标注、排除或未完成当作可补查的旧轮',()=>{
  for (const change of [({s,t})=>recordShared(s,t,[]),({s,t})=>recordShared(s,t,[item(meal)]),
    ({t})=>t.sharedHistory.rows=[],({t})=>delete t.sharedHistory,({t})=>t.sharedHistory.rows[0].id='mismatch',
    ({t})=>t.sharedHistory.rows[0].quote='被替换',({s})=>s.npcs[0].actorId='changed',({t})=>t.textVersion='edited',
    ({t})=>t.body+='另一天。',({t})=>t.simulationTurnComplete=false,({t})=>t.excludeFromContext=true,
    ({t})=>t.sharedAudit.identity=1,({t})=>t.sharedAudit.location=80,({t})=>t.sharedAudit.accepted=2,({t})=>t.sharedAudit.state='格式错误',({s})=>s.npcs.push({姓名:'陆静'})]) {
    const x=partial();change(x);assert.doesNotMatch(recall(x.s),/书店/);assert.doesNotMatch(sharedRecall(x.s,input).directory(),/书店/);
  }
});

test('同轮独立决定不公开，双人补查仍需直接互动和双人入选，已标注段不跨关系复用',()=>{
  const {s,t}=partial([choice,pairNote]);
  assert.match(recall(s),/仅本人视角.*定金/);assert.doesNotMatch(recall(s),/风筝/);
  assert.match(pairView(s),/双方有互动依据.*蓝色风筝/);assert.doesNotMatch(sharedRecall(s,'').inspect('陆静','李想').lines.join(''),/定金|桂花糕/);
  for (const pick of [[npc()],[npc(1),npc(0,'提及')]]) assert.doesNotMatch(pairView(s,'陆静与李想',pick),/风筝/);
  recordShared(s,t,[pairItem(),item('无对应段落')]);assert.equal(hits(pairView(s),pairNote),1);assert.doesNotMatch(recall(s),/蓝色风筝/);
  s.npcs[1].actorId='被替换';assert.equal(pairView(s),'');assert.doesNotMatch(recall(s),/桂花糕|书店|定金/);
});

test('重算遗漏或坏答复不丢上次补查资格；新有效结果取代它，明确空不再推测',()=>{
  const {s,t}=partial();
  for (const items of [undefined,{},[item('没有对应原句')]]) {
    recordShared(s,t,items);assert.match(recall(s),/书店/);assert.equal(t.sharedHistory.rows.length,1);
  }
  recordShared(s,t,[item(meal)]);recordShared(s,t);assert.doesNotMatch(recall(s),/书店/);
  recordShared(s,t,[]);recordShared(s,t);assert.equal(recall(s),'');
});

test('同轮逐项交代优先于笼统说法，关键词仍可选择其他场景的原文，不擅自改稿',()=>{
  const joke='「我两个都回绝了。」陆静笑着向他晃了晃手里的风铃。';
  const {s,t}=partial(['次日清晨。',question,joke,response]);t.summary=joke;
  const v=recall(s);assert.match(v,/另一家等暑假再看/);assert.match(v,/桂花糕/);assert.doesNotMatch(v,/两个都回绝/);
  const asked=recall(s,'陆静 风铃');assert.match(asked,/两个都回绝/);assert.match(asked,/另一家等暑假再看/);
  assert.match(t.body,/两个都回绝/);
});

test('部分标注进入冷档，240 轮后选人、正文和核对一致，不新增调用',async t=>{
  const {s,e}=await host(t);extended(s,240);const a=s.transcript[1];
  a.body=meal+'\n'+exchangeBody;recordShared(s,a,[item(meal,'兑现'),item('未能定位')]);
  const storage=createHistoryStorage({read:async k=>JSON.parse(e.files.get(k)),write:async(k,v)=>e.files.set(k,JSON.stringify(v)),directory:'memory/'});
  const packed=await storage.prepare(s,gameId);e.seed(gameId,packed);assert.ok(packed._historyArchive.count>400);
  const chk=await e.call('inspectSharedHistory',{gameId,actor:'陆静',query:'书店'});assert.match(chk.lines[0],/书店/);
  const z=await e.api.loadState(gameId);await e.api.runTurn(z,input,input,{gameId});assert.equal(e.requests.length,3);
  assert.match(JSON.stringify(e.requests.find(pick)),/书店/);const sys=e.requests.find(story).system;
  assert.equal(hits(sys,report),1);assert.equal(hits(sys,meal),1);assert.match(z.transcript.at(-2).ctx.text,/另一家等暑假再看/);
});

const blockingA='叶舟选了个靠窗的座位。\n陆静把遮阳帽摘下来，和叶舟一起坐下。\n桌底下，陆静的鞋跟晃了两下。';
const blockingB='陆静挑了最里头的一桌。\n陆静摘下棒球帽，递给叶舟一份新菜单。\n桌子底下，她把脚尖往后挪了一寸。';
const nearPhone=s=>{
  const time='2014-09-02 19:23',content='周五再一起去看海。';
  const body='李想和叶舟在楼下用新锁链拴住了单车。\n:::wechat\n联系人|陆静\n时间|'+time+'\n陆静|'+content+'\n:::';
  const t={...turn(25,body),phoneEventsBodyHash:storyPhoneBodyHash(body)};
  s.手机={线程:{}};s.transcript.at(-1).body=body;Object.assign(s.transcript.at(-1),t);
  const plan=planStoryPhone(s,{seq:25,body,events:[{sender:'陆静',recipient:'叶舟',time,content,platform:'wechat'}]});
  for (const d of plan.diffs)applyStoryPhoneDiff(s,d);return content;
};
for (const tool of [false,true]) test('同一次请求给私聊知情边界和重复取景提示；不增写原文和档案，工具模式='+tool,async t=>{
  const {s,e}=await host(t,{tool,update:{summary:'临时改道。'}});extended(s,25);
  s.transcript[1].body=blockingA;s.transcript[9].body=blockingB;
  const msg=nearPhone(s);const prev=JSON.stringify(s.transcript.map(x=>x.body));
  await e.api.runTurn(s,input,input,{gameId});const sys=e.requests.find(story).system;
  const ctx=s.transcript.at(-2).ctx.text,cues=JSON.parse(ctx.slice(ctx.lastIndexOf('{\n  "主角"'))).承接校对;
  assert.match(cues.join(''),/第25轮.*陆静.*私聊.*另有来源/);
  assert.match(cues.join(''),/取景参考.*陆静.*反应.*感官偏好/);
  assert.doesNotMatch(cues.join(''),/选座|整理衣帽|桌下近景|→/);
  assert.ok(cues.join('').length<=160);assert.doesNotMatch(cues.join(''),/锁链|看海|菜单/);
  for (const line of cues)assert.equal(hits(sys,line),1);
  assert.equal(hits(sys,msg),1);assert.equal(hits(sys,'锁链'),1);
  assert.deepEqual([pick,story,settle].map(k=>e.requests.filter(k).length),[1,1,1]);
  assert.equal(JSON.stringify(s.transcript.slice(0,-2).map(x=>x.body)),prev);
  assert.match(sys,/最近原文.*知情/);assert.match(sys,/一件已定.*另一件/);assert.match(sys,/称呼.*谁的/);
  assert.match(sys,/说到一半.*对方/);assert.match(sys,/已经做完.*选项|选项.*已经做完/);
  assert.match(e.requests.find(settle).system,/逐项.*待定/);
  assert.match(e.requests.find(settle).system,/跨月固定收支由程序另算.*其他已知交易/);
});

test('动态校对服从查原文开关、开局、人物权限和实际出场层级；不借另一个人送入',async t=>{
  const opts={answer:{ids:['npc.0'],tiers:{'npc.0':'现场'}}};
  const {s,e}=await host(t,opts);extended(s,25);s.transcript[1].body=blockingA;s.transcript[7].body=blockingB;nearPhone(s);
  const view=all=>e.api.storySystemPrompt(s,input,{all});
  assert.match(await view(false),/承接校对/);assert.doesNotMatch(await view(true),/承接校对/);
  opts.answer.tiers['npc.0']='远程';const remote=await view(false);assert.match(remote,/承接校对/);assert.doesNotMatch(remote,/取景参考/);
  opts.answer.tiers['npc.0']='提及';assert.doesNotMatch(await view(false),/承接校对/);
  opts.answer={ids:[]};assert.doesNotMatch(await view(false),/承接校对/);
  opts.answer={ids:['npc.0'],tiers:{'npc.0':'现场'}};s.config.storyTools=false;
  assert.doesNotMatch(await view(false),/承接校对|取景参考/);
});

test('普通动作和异物近邻不凭空制造递饮料，真正的重复次序才提醒，不限地点和题材',()=>{
  const s=one(blockingA.replace('桌底下，陆静的鞋跟晃了两下。','叶舟把茶杯往她手边一推。'));
  const t=turn(12,blockingB.replace('桌子底下，她把脚尖往后挪了一寸。','他用热水壶里的热水把餐具烫了烫，递给了她。'));
  s.transcript.push(t);const cue=()=>sharedRecall(s,input).cues([npc()]).join('');assert.equal(cue(),'');
  t.body+='\n叶舟把一杯咖啡递给她。';assert.match(cue(),/取景参考/);assert.doesNotMatch(cue(),/递饮料/);
  s.transcript=[turn(11,'叶舟推开教室门。\n陆静放下书本。\n叶舟拿起手机。'),turn(19,'叶舟推开办公室的门。\n陆静把行李搁在地上。\n她低头看手机。')];
  assert.match(cue(),/取景参考/);assert.doesNotMatch(cue(),/进门|放随身物|看手机/);
});

test('跨轮取景只看同一个已选现场人物的有效正文，不从私聊、旧版本、名单、引语、导演笔记或相隔场景拼画面',()=>{
  const view=(t,chosen=npc(),history={})=>{
    const s=one(blockingA);s.transcript.push(t);
    return sharedRecall(s,input,history).cues([chosen]).join('');
  };
  const valid=turn(10,blockingB);
  assert.match(view(valid),/取景/);assert.match(view(valid,npc(),{recent:[valid]}),/取景/);
  for(const tier of ['提及','远程','']) assert.equal(view(valid,npc(0,tier)),'');
  assert.equal(view(valid,npc(1)),'');
  for (const x of [{excludeFromContext:true},{simulationTurnComplete:false},{seq:8},{role:'user'},
    {body:blockingB.replaceAll('陆静','李想')},{body:'「'+blockingB.replaceAll('\n','')+'」'},
    {body:'<导演笔记>\n'+blockingB+'\n</导演笔记>'},{body:':::sms\n'+blockingB+'\n:::'},
    {body:blockingB.replace('桌子底下','另一边。\n桌子底下')},{body:blockingB.replace('桌子底下','清晨。\n'.repeat(18)+'桌子底下')},
    {body:'陆静、叶舟、李想都在名单上。\n有人选了靠窗的座位。有人摘下帽子，桌底下有个鞋印。'}])
    assert.equal(view({...valid,...x}),'',JSON.stringify(x));
  const s=one(blockingB),t=s.transcript[0];t.seq=10;recordShared(s,t,[]);assert.equal(view(t),'');
  recordShared(s,t,[item('递给叶舟一份新菜单')]);assert.match(view(t),/取景/);t.textVersion='新稿';assert.equal(view(t),'');
});

test('近期私聊提示只来自本次实际附带的合规消息，不复述内容且不越过已删、已改、排除和提及',async t=>{
  const {e,s}=await host(t);extended(s,25);nearPhone(s);const a=s.transcript.at(-1);
  const cue=(picked=[npc()],recent=[a])=>sharedRecall(s,input,{recent},buildPhoneStoryBridge(s)).cues(picked).join('');
  assert.match(cue(),/第25轮/);assert.equal(cue([]),'');assert.equal(cue([npc(0,'提及')]),'');assert.equal(cue([npc()],[]),'');
  a.excludeFromContext=true;assert.equal(cue(),'');delete a.excludeFromContext;
  const old=a.body;a.body+='有了变化。';assert.equal(cue(),'');a.body=old;assert.match(cue(),/第25轮/);
  const rows=Object.values(s.手机.线程)[0];rows[0].内容='修订后的消息';assert.equal(cue(),'');rows.length=0;assert.equal(cue(),'');
  assert.equal(e.requests.length,0);
});

test('同轮多个事件：无关键词重逢也能看见交接和回应；早期互动有独立选材编号',()=>{
  const first='「手凉吧？」叶舟笑着把那副红手套递给她。\n陆静笑着接过红手套：「我就戴一会儿。」';
  const more='叶舟站在桥上，笑着把雨伞递给陆静，两人商量起下月的旅行。';
  const last='叶舟和陆静约好次日再去认领行李。';
  const s=one([first,more,last].join('\n第二天清晨。\n次日一早。\n'));
  s.transcript[0].summary=more+last;
  for(let i=9;i<250;i++)s.transcript.push(turn(i,'一节寻常的练习课。'));
  const r=sharedRecall(s,input),d=r.directory().split('\n');assert.equal(d.length,3);
  assert.match(r.project([npc()]).join(''),/红手套.*戴一会儿/);
  assert.match(r.project([npc()],[d.find(l=>l.includes('行李')).split(' ')[0]]).join(''),/认领行李/);
  const v=sharedRecall(s,'陆静 伞').inspect('陆静');assert.match(v.lines[0],/雨伞/);assert.doesNotMatch(v.lines[0],/手套|行李/);
});

test('新旧私人决定保留代价，不从引语、猜测、草稿、隐藏内容或角色想法倒推',()=>{
  const s=one(choice),t=s.transcript[0];
  assert.match(recall(s),/个人·决定·仅本人视角.*退掉.*定金/);
  recordShared(s,t,[choiceItem],['陆静']);assert.equal(t.sharedHistory.rows.length,1);
  assert.match(recall(s),/当轮标注·个人·决定/);assert.equal(pairView(s,'李想',[npc(1)]),'');
  assert.equal(sharedRecall(s,input).inspect('陆静','李想').count,0);
  for(const body of ['有人说：「'+choice+'」','李想猜测'+choice,'李想猜'+choice,'李想知道'+choice,'陆静跟朋友提到了李想的母亲。\n她决定辞去工作。','如果'+choice,'<导演笔记>\n'+choice+'\n</导演笔记>',
    ':::wechat\n'+choice+'\n:::','陆静的草稿上写着：'+choice,'李想决定拒绝演出，陆静在旁边等候。',
    '陆静的经纪人替陆静决定拒绝演出。','陆静没决定是否放弃。','陆静走进屋里。\n另一边，她决定辞去工作。']) {
    const x=one(body);x.npcs[0].当前想法=choice;assert.equal(recall(x),'',body);
    recordShared(x,x.transcript[0],[{...choiceItem,原文:body.includes(choice)?choice:body}]);assert.equal(x.transcript[0].sharedHistory,undefined,body);
  }
});

test('代词决定只在同一主体短窗口内回接，不跨场景、性别或他人动作',()=>{
  const decision='她最终决定辞去职务，哪怕从头再来。';
  const view=(intro,sex='女')=>{const s=one('陆静推开车窗。\n'+intro+'\n'+decision);s.npcs[0].性别=sex;return recall(s);};
  assert.match(view('风从窗外吹进来。'),/仅本人视角.*辞去职务/);
  for (const line of ['李想也上了车。','叶舟已经离开。','次日清晨。','另一边。',':::wechat\n时间|夜里\n:::','下雨了。\n'.repeat(7)])assert.doesNotMatch(view(line),/辞去职务/);
  assert.equal(view('风从窗外吹进来。','男'),'');
});

for(const tagged of [false,true])test('双人往事仅给已选双方，姓名次序无关，回退、改文和改名生效：'+tagged,()=>{
  const s=one(pairNote),t=s.transcript[0];if(tagged)recordShared(s,t,[pairItem()],['李想','陆静']);
  const r=sharedRecall(s,'陆静与李想重逢');const line=r.directory();assert.match(line,/npc\.0\+npc\.1 .*陆静↔李想.*蓝色风筝/);
  const id=line.split(' ')[0];for(const selected of [[],[npc()],[npc(1)],[npc(),npc(1,'提及')]])assert.deepEqual(r.project(selected,[id]),[]);
  assert.equal(hits(r.project([npc(1),npc()],[id,id]).join(''),pairNote),1);
  assert.equal(r.inspect('陆静').count,0);assert.match(r.inspect('李想','陆静').lines[0],/蓝色风筝/);
  assert.throws(()=>r.inspect('陆静','陆文'),/同一人/);assert.throws(()=>r.inspect('陆静','不在档案'),/另一位/);
  assert.equal(sharedRecall(s,'李想和陆静',{originals:[t]}).directory(),'');
  s.npcs.reverse();assert.match(pairView(s),/蓝色风筝/);t.excludeFromContext=true;assert.equal(pairView(s),'');delete t.excludeFromContext;
  if(tagged){s.npcs[0].actorId='other';assert.equal(pairView(s),'');s.npcs[0].actorId='b';t.textVersion='edited';assert.equal(pairView(s),'');}
  t.body='陆静独自回家。';assert.equal(pairView(s),'');s.transcript.length=0;assert.equal(pairView(s),'');
});

test('第三人同场不等于加入互动；拒绝异地、回忆、未发、同名单与仅提及',()=>{
  for(const v of ['陆静坐在桌子旁边，李想也坐在桌子旁边。','叶舟问陆静：「李想在哪儿？」','陆静没能和李想一起修风筝。',
    '陆静、李想和同学一起在名单上。','陆静和李想分别在两座城市。','陆静想起和李想一起游泳。','有人说：「'+pairNote+'」',
    '陆静在门口等人。\n另一边，李想在看书。','草稿：'+pairNote,':::sms\n'+pairNote+'\n:::','<think>\n'+pairNote+'\n</think>',
    '陆静在打电话，想让李想交给她一封信。','陆静和叶舟一起交给李想一把伞。','陆静在等李想的朋友一起出门。','陆静没和李想一起出门。','陆静不愿跟李想一起出门。',
    '陆静和李想的父亲商量用车。','陆静的母亲和李想一起吃饭。','陆静想和李想一起吃饭。','陆静试图把礼物递给李想。',':::wechat\n'+pairNote,'   :::sms\n'+pairNote+'\n:::']) {
    const s=one(v);assert.equal(sharedRecall(s,'').inspect('陆静','李想').count,0,v);
    recordShared(s,s.transcript[0],[pairItem(v.includes(pairNote)?pairNote:v)]);assert.equal(s.transcript[0].sharedHistory,undefined,v);
  }
});

test('亲见须有原句；告知、转述只到收听方，不能把见证者套成主角的共同经历',()=>{
  const witness='陆静和李想一起搭起帐篷，叶舟亲眼见到了这一幕。';
  const disclosure='陆静亲口告诉李想：「我昨天放弃了名额。」';
  const report='李想向陆静转述了班主任传来的口信。';
  const s=one([witness,disclosure,report].join('\n')),t=s.transcript[0];
  recordShared(s,t,[pairItem(witness,{见证者:'叶舟'}),pairItem(disclosure,{知情:'本人告知'}),pairItem(report,{人物:'李想',对方:'陆静',知情:'转述'})],['陆静','李想']);
  assert.equal(t.sharedHistory.rows.length,3);const v=sharedRecall(s,'').inspect('李想','陆静').lines.join('\n');
  assert.match(v,/见证：叶舟/);assert.match(v,/陆静向对方本人告知/);assert.match(v,/李想向对方转述/);
  assert.equal(recall(s),'');assert.equal(sharedRecall(s,'').inspect('李想').count,0);
  for(const row of [pairItem('陆静和李想一起修好帐篷，叶舟亲眼看见了另一件事。',{见证者:'叶舟'}),pairItem(disclosure,{见证者:'叶舟'}),pairItem(report,{知情:'本人告知'}),pairItem(disclosure,{知情:'本人告知',人物:'李想',对方:'陆静'}),pairItem(report,{知情:'猜测'})]) {
    const x=one(row.原文);recordShared(x,x.transcript[0],[row]);assert.equal(x.transcript[0].sharedHistory,undefined);
  }
  t.sharedHistory.rows[0].witness={name:'李想',id:'b'};assert.doesNotMatch(sharedRecall(s,'').inspect('陆静','李想').lines.join(''),/帐篷/);
});

test('核对状态区别未提交、坏定位、部分通过、有效空和原文失效，原始失败内容不外发',()=>{
  const s=one(meal),t=s.transcript[0],audit=()=>sharedRecall(s,'').inspect('陆静').audit;
  assert.match(audit(),/未存标注/);recordShared(s,t);assert.match(audit(),/未提交/);
  recordShared(s,t,{});assert.match(audit(),/格式错误/);
  recordShared(s,t,[item('未出现过的原文'),item(meal),item(meal),pairItem(meal)]);assert.match(audit(),/部分采纳.*提交 4，采纳 1.*未定位.*证据不足.*重复/);
  recordShared(s,t,[item('拒绝内容不能写回')]);assert.match(audit(),/未采纳.*保留标注 1/);assert.doesNotMatch(JSON.stringify(t),/拒绝内容不能写回/);
  recordShared(s,t,[]);assert.match(audit(),/明确为空/);assert.equal(recall(s),'');
  t.body+='换了新稿。';assert.match(audit(),/版本或身份变化/);
});

test('实际生成请求要求检查新标注，但兼容遗漏；双人筛选和决定均不额外请求模型',async t=>{
  const opts={answer:{ids:['npc.0','npc.1'],tiers:{'npc.0':'现场','npc.1':'远程'}},body:'日头偏西了。',update:{summary:'日头偏西了。'}};
  const {e,s}=await host(t,opts);extended(s,240);s.config.retrieveMax=2;
  s.transcript[1].body=pairNote+'\n'+choice;recordShared(s,s.transcript[1],[pairItem(),choiceItem]);
  const action='陆静和李想接通电话。';await e.api.runTurn(s,action,action,{gameId});
  assert.deepEqual([pick,story,settle].map(k=>e.requests.filter(k).length),[1,1,1]);
  const sys=e.requests.find(story).system,update=e.requests.find(settle);assert.match(sys,/陆静↔李想.*蓝色风筝/);assert.match(sys,/仅本人视角.*定金/);assert.match(sys,/承接与取景/);
  assert.ok(update.tools.find(x=>x.parameters.properties.sharedEvents).parameters.required.includes('sharedEvents'));
  assert.match(update.system,/别把支持者当决策者/);assert.equal(s.transcript.at(-1).sharedAudit.state,'未提交');
  assert.equal(s.transcript.at(-1).summary,'日头偏西了。');
});

test('窄屏核对两名 NPC：保留两姓名与查询，切换任一姓名清结果，不写存档、不启动模型',async t=>{
  const {e,s}=await host(t);s.transcript=[turn(1,pairNote)];recordShared(s,s.transcript[0],[pairItem()]);s._revision=3;e.seed(gameId,s);
  const calls=[],c=loadClient(async(name,args)=>{const k=name.split('/').pop().replace(/-([a-z])/g,(_,x)=>x.toUpperCase());calls.push([k,args]);return e.call(k,args)});
  c.setViewport(360,740);c.render().functions.initLoaded(s);c.render().functions.openSettings();
  const walk=n=>Array.isArray(n)?n.flatMap(walk):n&&typeof n==='object'?[n,...walk(n.kids||[])]:[];
  const nodes=()=>walk(c.render().tree),button=label=>nodes().find(n=>n.props?.onClick && n.kids?.[0]===label),field=label=>nodes().find(n=>n.props?.['aria-label']===label);
  button('存档').props.onClick();const before=[...e.files];
  for(const [k,value]of [['人物档案姓名','陆静'],['另一位 NPC（可选）','李想'],['关键词或日期（可选）','风筝']])field(k).props.onChange({target:{value}});
  await button('重建并核对往事').props.onClick();assert.equal(calls.at(-1)[1].other,'李想');
  const result=()=>nodes().some(n=>typeof n.kids?.[0]==='string'&&n.kids[0].includes('蓝色风筝'));
  assert.ok(result());assert.ok(nodes().some(n=>n.props?.role==='status'&&n.kids[0].includes('已采纳')));
  field('另一位 NPC（可选）').props.onChange({target:{value:''}});assert.equal(result(),false);
  assert.deepEqual([...e.files],before);assert.equal(e.requests.length,0);
});


test('双人远程只认已联系，不推断来电接通，不按旁人的账号恢复私聊',()=>{
  for(const end of ['没接通。','无人接听。','聊了半小时，约好了一起看戏。']) {
    const body='陆静给李想打电话，'+end,s=one(body),t=s.transcript[0];
    assert.equal(pairView(s),'');recordShared(s,t,[pairItem(body,{方式:'远程',进展:'约定'})]);
    if (end.includes('约好'))assert.match(pairView(s),/远程·约定.*一起看戏/);else assert.equal(pairView(s),'');
  }
});

test('同一轮多个标注按原文先后排列，后来的改期优先保留，双向同一证据不重复',()=>{
  const a='陆静和李想约好次日去学校捐书。',b='陆静和李想约好改到下周一再去。',s=one(a+'\n'+b),t=s.transcript[0];
  recordShared(s,t,[pairItem(b,{进展:'改期'}),pairItem(a,{进展:'约定'}),pairItem(a,{人物:'李想',对方:'陆静',进展:'约定'})]);
  const v=pairView(s);assert.equal(t.sharedHistory.rows.length,2);assert.equal(hits(v,a),1);assert.ok(v.indexOf(a)<v.indexOf(b));
  assert.equal(pairView(s,'陆静和李想',[npc(0,'提及'),npc(1)]),'');
});

// 不带历史词的重逢。检索模型模拟按说话人判别；这不是要求算法从字面猜出答案。
const dialogueCase=[
  '叶舟问陆静：「那边怎么说？」','她捏着杯子。','屋外下雨了。',
  '「两份都回了。」她说，「早场我请哥哥婉拒，晚场自己回的电话。」',
  '叶舟把冰块推到一边。','陆静隔空点了点他：「那你心里真想接这个活？」',
  '他脑子里又响起老师的「你肯定得去」。',
  '「先别急。」叶舟没再拿课业搪塞，「他们真找不到人才有得谈。」',
  '陆静心里觉得他已经松口了。','「我就当你肯了啊。」她笑了。',
  '叶舟起身付了两杯茶的钱，陆静没跟他抢。',
];
const choices=[[3,'npc.0','自述'],[5,'npc.0','对话'],[7,'hero','条件'],[10,'scene','动作']];
const reviewChoice=(directory,index,from,kind)=>{
  const v=directory.split('\n').find(l=>l.endsWith('｜'+dialogueCase[index]));
  assert.ok(v,'待判原文缺段：'+index);return {id:v.split(' ')[0],from,kind};
};
const rejectedTurn=()=>{
  const s=one(dialogueCase.join('\n')),t=s.transcript[0];
  recordShared(s,t,[item('不存在的旧事'),item('错误定位甲'),item('错误定位乙'),{人物:'不在档案'}]);
  assert.equal(t.sharedAudit.state,'未采纳');assert.equal(t.sharedAudit.identity,1);return s;
};
test('全拒后检索独立阅读无姓名接话、否定和条件，保留整段与出处，不回填未选内容',()=>{
  const s=rejectedTurn(),before=structuredClone(s),r=sharedRecall(s,input),d=r.sources();
  assert.doesNotMatch(d,/老师的|已经松口|错误定位/);assert.match(d,/npc\.0\+hero 第8轮.*#4｜/);
  const selected=choices.map(a=>reviewChoice(d,...a)),v=r.project([npc()],selected).join('\n');
  for(const [n] of choices)assert.equal(hits(v,dialogueCase[n]),1);
  assert.match(v,/陆静·本人自述/);assert.match(v,/叶舟·条件回应，未作承诺/);assert.match(v,/原文非空段11/);
  assert.doesNotMatch(v,/我就当你肯|冰块|已经松口|肯定得去/);assert.deepEqual(s,before);
  assert.deepEqual(r.project([npc()],[]),[]);assert.deepEqual(r.project([npc(0,'提及')],selected),[]);
  const wrong={...selected[0],from:'npc.1',text:'捏造关系'};
  for(const [payload,source] of [[undefined,'fallback'],[['m.99999'],'fallback'],[[wrong],'rejected'],[[],'empty'],[selected,'model']]){
    const check={};const v=r.project([npc()],payload,check);assert.equal(check.source,source);
    assert.equal(check.projected,Math.max(0,v.length-1));assert.doesNotMatch(JSON.stringify(check),/捏造关系|两份都回了|npc\./);
  }
  for(const m of [wrong,selected[0].id,{id:'r.97',from:'npc.0',kind:'自述'},{...selected[0],kind:'承诺'},null])assert.deepEqual(r.project([npc()],[m]),[]);
  assert.deepEqual(r.project([npc(1)],selected),[]);assert.deepEqual(r.project([],selected),[]);
  const note=r.project([npc()],[{...selected[0],text:'捏造关系'},{...selected[0]}]).join('');
  assert.equal(hits(note,dialogueCase[3]),1);assert.doesNotMatch(note,/捏造关系/);
});
test('选材服从空选、有效版本、身份、双人和硬分界；只查原文无待判全文落盘',()=>{
  const cases=[s=>recordShared(s,s.transcript[0],[]),s=>s.npcs.push({姓名:'陆静'}),s=>s.transcript[0].simulationTurnComplete=false,
    s=>s.transcript[0].excludeFromContext=true,s=>s.transcript[0].phoneEventsBodyHash='stale',s=>s.transcript[0].sharedAudit.accepted=1];
  for(const mutate of cases){const s=rejectedTurn();mutate(s);assert.equal(sharedRecall(s,input).sources(),'');}
  const {s,t}=partial();assert.doesNotMatch(sharedRecall(s,input).sources(),/桂花糕/);
  assert.match(sharedRecall(s,input).sources(),/书店/);t.textVersion='other';assert.equal(sharedRecall(s,input).sources(),'');
  for(const barrier of ['另一边。',':::wechat\n联系人|陆静\n陆静|等我\n:::','<think>等我</think>','李想推门。','叶舟在草稿里写道：','13800000000']){
    const v=one('陆静在河岸。\n'+barrier+'\n「没问题。」\n叶舟点了点头。');assert.equal(sharedRecall(v,input).sources(),'',barrier);
  }
  const v=one('陆静睁开眼睛。\n「可以明天再来。」\n李想停住手。'),r=sharedRecall(v,'陆静与李想');
  const row=r.sources().split('\n').find(x=>x.includes('可以明天'));assert.match(row,/npc\.0\+npc\.1/);
  const ids=[{id:row.split(' ')[0],kind:'对话',from:'npc.1'}];
  for (const only of [[npc(1)],[npc()],[npc(),npc(1,'提及')]])assert.deepEqual(r.project(only,ids),[]);
  assert.match(r.project([npc(),npc(1)],ids).join(''),/陆静↔李想.*李想·对话/);
  assert.deepEqual(r.project([npc(),npc(1)],[{...ids[0],from:'hero'}]),[]);
});
test('近文条件提示不复写台词，不收私语、模型评语、伪造出处、无权角色或已排除原文',()=>{
  const s=rejectedTurn(),a=s.transcript[0],source={npc:'npc.0',kind:'条件',seq:8,quote:'真找不到人才有得谈',note:'已决定'};
  const view=(payload,cast=[npc()])=>sharedRecall(s,input,{recent:[a]}).cues(cast,{...source,...payload}).join('');
  assert.match(view({}),/第8轮.*第8段.*前提.*玩家作主/);assert.doesNotMatch(view({}),/真找不到|已决定/);
  assert.equal(sharedRecall(s,input,{originals:[a]}).sources(),'');
  for(const change of [{npc:'npc.1'},{kind:'兑现'},{seq:7},{quote:'不存在的对白'},{quote:'你肯定得去'}])assert.equal(view(change),'');
  assert.equal(view({},[npc(0,'提及')]),'');a.excludeFromContext=true;assert.equal(view({}),'');
});
test('240 轮冷归档实际生成和整轮重发：一次检索选原文，明确空不降级，模型槽不额外调用',async t=>{
  const seen=[];let empty=false;
  const {s,e}=await host(t,{answer:r=>{
    const msg=r.messages.find(m=>m.role==='user').content.map(c=>c.text).join('');
    const d=msg.split('【待判原文').at(-1);seen.push(d);
    return {ids:['npc.0'],tiers:{'npc.0':'现场'},memories:empty?[]:choices.map(a=>reviewChoice(d,...a))};
  }});
  extended(s,240);Object.assign(s.transcript[1],rejectedTurn().transcript[0],{seq:0});
  const store=createHistoryStorage({read:async k=>JSON.parse(e.files.get(k)),write:async(k,v)=>e.files.set(k,JSON.stringify(v)),directory:'memory/'});
  const packed=await store.prepare(s,gameId);assert.ok(packed._historyArchive.count>400);e.seed(gameId,packed);
  await e.call('generateStory',{gameId,input});
  const first=(await e.api.loadState(gameId)).transcript.at(-2).ctx.check.recall;
  assert.equal(first.source,'model');assert.equal(first.projected,4);assert.ok(first.review>=4 && first.directory>0);
  assert.deepEqual(Object.keys(first).sort(),['directory','projected','review','source']);
  empty=true;await e.call('regenFrom',{gameId,seq:241});
  const next=(await e.api.loadState(gameId)).transcript.at(-2).ctx.check.recall;
  assert.equal(next.source,'empty');assert.equal(next.projected,0);assert.equal(next.review,first.review);
  assert.deepEqual([pick,story,settle].map(f=>e.requests.filter(f).length),[2,2,2]);assert.equal(seen.length,2);
  for(const d of seen){assert.ok(d.length<5900);assert.match(d,/两份都回了/);assert.doesNotMatch(d,/肯定得去|松口了|未公开/);}
  const [a,b]=e.requests.filter(story);for(const [n] of choices)assert.equal(hits(a.system,dialogueCase[n]),1);
  assert.doesNotMatch(b.system,/两份都回了|真找不到人才有得谈|待判原文/);assert.match(a.system,/旁白也不替他在心里选定/);
  assert.match(a.system,/各从自己的亲历/);assert.match(a.system,/转发者、原作者/);assert.match(a.system,/不同次不能互借/);
  assert.match(e.requests.find(pick).system,/提问当自白/);assert.match(e.requests.find(settle).system,/小结、当前状态和关系备注.*玩家确认/);
  assert.match(e.api.summaryRules({}),/转告发生在今天/);
  const audit=(await e.api.loadState(gameId)).transcript[1].sharedAudit;assert.equal(audit.state,'未采纳');assert.equal(audit.accepted,0);
});

test('同场重现双方也不能把另起一段的内心、短信、未发草稿倒挂给他们；待判和目录均不泄露',()=>{
  for (const entry of ['她给李想发了一条私信。','她在心里说：','她写在草稿里：','她打开短信：']) {
    const s=one(meal+'\n'+entry+'\n「蓝色袋子放在老地方。」\n叶舟和陆静又叫了一壶茶。');
    const r=sharedRecall(s,input);assert.doesNotMatch(r.sources()+r.directory(),/蓝色袋子/);
  }
  const s=one('叶舟和陆静打了个招呼。');s.transcript=[];
  for(let i=0;i<240;i++)s.transcript.push(turn(i,dialogueCase.join('\n')));
  const r=sharedRecall(s,input),v=r.sources();assert.ok(v.length<=5600 && v.split('\n').length<=44);
  assert.ok(v.includes(dialogueCase[7]));assert.equal(v,r.sources());
});

test('只有刚见面的近文，检索也能标出条件；不向用户输入、结算请求或正文注入模型写的自由文本',async t=>{
  const opts={answer:{ids:['npc.0'],tiers:{'npc.0':'现场'},memories:[],boundary:{npc:'npc.0',seq:0,kind:'条件',quote:'真找不到人才有得谈',note:'不应复制的检索推断'}}};
  const {s,e}=await host(t,opts);extended(s,0);s.transcript[1].body=dialogueCase.join('\n');
  const go='先走两步。';await e.api.runTurn(s,go,go,{gameId});
  const request=e.requests.find(pick);assert.match(request.system,/boundary/);assert.match(JSON.stringify(request.messages),/第0轮·叙事/);
  const sys=e.requests.find(story).system;assert.match(sys,/第0轮.*第8段.*前提/);assert.equal(hits(sys,dialogueCase[7]),1);
  assert.doesNotMatch(sys,/不应复制的检索推断/);assert.doesNotMatch(JSON.stringify(e.requests.find(settle)),/检索提示·第0轮/);
  const sent=s.transcript.at(-2);assert.equal(sent.body,go);assert.equal(sent.sent??sent.body,go);
  assert.ok(sent.ctx.text.includes('未定的重大选择'));
});

const indexed=(段号,extra={})=>({人物:'陆静',方式:'现场',进展:'经历',段号,...extra});
test('段号不需要模型复写引文，长段、条件和否定存回真正原句，重读保留同一出处',()=>{
  const long='叶舟和陆静一起读完了信。'+('窗外落雨。'.repeat(52))+'如果天气好才出发，并没有定下日子。';
  const s=one([meal,long,choice,pairNote].join('\r\n\r\n')),t=s.transcript[0];
  recordShared(s,t,[indexed(1),indexed(2),indexed(3,{方式:'个人',进展:'决定'}),indexed(4,{对方:'李想'})],['陆静','李想']);
  assert.equal(t.sharedAudit.accepted,4);assert.equal(t.sharedAudit.numbered,4);
  assert.deepEqual(t.sharedHistory.rows.map(x=>x.quote),[meal,long,choice,pairNote]);
  assert.match(recall(s),/才出发，并没有定下日子/);assert.match(pairView(s),/蓝色风筝/);
  assert.doesNotMatch(JSON.stringify(t.sharedHistory),/段号|〔段/);
  t.body=t.body.replace('一起读完','又读完');assert.equal(recall(s),'');
});

test('不拿错号、私下段落、错引或重复段凑数，拒收细分只存计数；仍收旧摘句',()=>{
  const secret='叶舟和陆静坐下，叶舟心里想的是不方便说出的私事。';
  const duplicate='叶舟和陆静一起吃饭。';const s=one([meal,secret,duplicate,duplicate,':::qq','陆静|礼物',':::'].join('\n')),t=s.transcript[0];
  recordShared(s,t,[indexed(8),indexed(2),indexed(3),indexed(1,{原文:'叶舟递给陆静未知的礼物。'}),item('查无此句'),item('多\n行'),item('最后一块桂花糕')]);
  const a=t.sharedAudit;assert.equal(a.accepted,1);assert.equal(a.location,6);assert.equal(a.badRef,1);assert.equal(a.unsafe,1);
  assert.equal(a.ambiguous,1);assert.equal(a.conflict,1);assert.equal(a.notFound,1);assert.equal(a.badQuote,1);
  assert.equal(t.sharedHistory.rows[0].quote,meal);assert.doesNotMatch(JSON.stringify(a),/叶舟|私事|未知的礼物|查无此句/);
  assert.match(sharedRecall(s,'').inspect('陆静').audit,/段号无效.*不安全|不安全.*段号无效/);
  const old=structuredClone(t.sharedHistory);for(const v of [-1,0,0.5,{},'2.1',false,null,Infinity]){
    recordShared(s,t,[indexed(v,{原文:meal})]);assert.deepEqual(t.sharedHistory,old);assert.equal(t.sharedAudit.accepted,0);
  }
  recordShared(s,t,[]);assert.equal(recall(s),'');
});

test('普通结算和重算只在结算视图标段，卡片按原样保留，检查清单与工具和文本示例一致',async t=>{
  const card=':::wechat\n联系人|陆静\n时间|11:50\n陆静|你好\n:::';
  const body=[card,meal,'陆静坐在桌边，心里想起了那封信。',question,report,response].join('\n\n');
  const opts={body,update:{summary:'一起吃甜汤。',sceneNpcs:[{姓名:'陆静',段号:1}],sharedEvents:[indexed(1),indexed(4,{知情:'本人告知'})]}};
  const {e,s}=await host(t,opts);await e.api.runTurn(s,input,input,{gameId});e.seed(gameId,s);
  for(let i=0;i<2;i++){
    if(i)await e.call('regenerateLatestVars',{gameId});
    const z=await e.api.loadState(gameId),latest=z.transcript.at(-1),r=e.requests.filter(settle)[i],view=JSON.stringify(r.messages);
    assert.equal(latest.body,body);assert.equal(latest.sharedAudit.accepted,2,JSON.stringify(latest.sharedAudit));
    assert.equal(latest.sharedHistory.rows[1].quote,report);assert.equal(latest.sharedHistory.rows[1].how,'本人告知');
    assert.match(sharedRecall(z,'').inspect('陆静').audit,/按段号提交 2。按段号采纳 2。出场（段号，提交 1 人）1 人/);
    assert.equal(latest.sceneAudit.source,'anchors');assert.ok(view.includes('〔段1〕'+meal));assert.ok(view.includes('〔场2〕陆静'));
    assert.ok(view.includes('〔段4〕'+report));assert.ok(view.includes(JSON.stringify(card).slice(1,-1)));
    assert.doesNotMatch(JSON.stringify(z.transcript),/〔段\d+〕|〔场\d+〕/);
    const tool=r.tools.find(x=>x.parameters?.properties?.sharedEvents).parameters;
    assert.ok(tool.required.includes('sceneNpcs'));assert.ok(tool.properties.sharedEvents.items.required.includes('段号'));
    assert.doesNotMatch(r.system,/含只被提到、没露面的/);assert.match(r.system,/"sceneNpcs":\[.*"sharedEvents":\[/);
  }
  assert.equal(e.requests.filter(settle).length,2);assert.equal(e.requests.filter(story).length,1);
});

test('已在别段出场不能把本段的转述、独白或错认答复登记成与主角的亲历',()=>{
  const line='「过几天再说吧。」陆静放下杯子。';
  for(const [body,段号,知情] of [[meal+'\n叶舟提起陆静昨天在海边见过一只白鹭。',2,'参与'],
    [meal+'\n叶舟查看陆静的旧照片。',2,'参与'],[meal+'\n叶舟模仿陆静的口气说：「要开饭了。」',2,'参与'],
    [meal+'\n叶舟转述了陆静的经历。',2,'参与'],[meal+'\n叶舟站在门前。\n她在心里想：\n「陆静和叶舟一起走就好了。」',4,'参与'],
    ['叶舟问李想：「拍完了吗？」\n'+line,2,'本人告知'],[question+'\n「是么？」陆静扭过头。',2,'本人告知'],[question+'\n「好。」陆静学着母亲的口气。',2,'本人告知'],
    ['叶舟问母亲：「拍完了吗？」\n'+line,2,'本人告知'],[question+'\n陆静对母亲说：「好了。」',2,'本人告知'],[question+'\n陆静低头看着旧照片：「那就好。」',2,'本人告知']]){
    const s=one(body),t=s.transcript[0];recordShared(s,t,[indexed(段号,{知情})],['陆静','李想']);assert.equal(t.sharedAudit.accepted,0,body);
  }
});
