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
const recall=(s,q=input)=>sharedRecall(s,q).project([npc()],[]).join('\n');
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
  s.npcs.reverse();assert.equal(recall(s),'');assert.match(sharedRecall(s,'小静').project([npc(1)],[]).join(''),/桂花糕/);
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
  const plain=r.project([npc()],[]).join('\n');assert.ok(!plain.includes('尾证'+seq+'。'));
  const v=r.project([npc()],[{},'npc.0','m.invalid',id,id]).join('\n');assert.equal(hits(v,'尾证'+seq+'。'),1);assert.ok(v.length<=2700);
  assert.match(v,/2019年1月1日/);assert.match(v,/2018年1月1日/);assert.match(recall(s,'陆静 蓝花伞'),/尾证37。/);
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
  const view=opts=>sharedRecall(s,'陆静',{},buildPhoneStoryBridge(s,opts)).project([npc()],[]).join('\n');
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
    const reply=story(r)?opts.body||'码头上有行人经过。':settle(r)?opts.update||{summary:'有人经过。'}:opts.answer||{ids:['npc.0'],tiers:{'npc.0':'现场'}};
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
  bad.quote=meal;bad.id='b';bad.name='李想';assert.equal(sharedRecall(s,'李想').project([npc(1)],[]).length,0);
  assert.equal(recall(one('陆静、甲乙、丙丁和上周叶舟陪着吃饭的同学都在那儿。')),'');
  assert.equal(recall(one('叶舟送走陆静之后，端着冷水独自坐下来。')),'');
});

test('四人同时出场仍可点选早期原文，旧事不影响人物限额，正文不填满目录',()=>{
  const s=one();s.transcript=[];const names=['陆静','李想','老程','木林'];s.npcs=names.map(姓名=>({姓名}));
  for(let i=0;i<30;i++)for(const [j,name]of names.entries())s.transcript.push(turn(i*4+j,'叶舟和'+name+'一起打羽毛球，'+'天很高。'.repeat(32)+'记号'+i+'。','2012年8月'+(i+1)+'日'));
  const r=sharedRecall(s,names.join('、')+'和叶舟重逢');const id=r.directory().split('\n').find(x=>x.includes('npc.3 第111轮'))?.split(' ')[0];
  assert.ok(id);const v=r.project(names.map((_,i)=>npc(i)),[id]);assert.ok(v.some(x=>x.includes('记号27。')));assert.ok(v.length<=9);
  const single=sharedRecall(s,'陆静').project([npc()],[]);assert.ok(single.length<=4);
});

const pairNote='陆静和李想一起修好了那只蓝色风筝。';
const pairItem=(v=pairNote,extra={})=>({...item(v),对方:'李想',...extra});
const pairView=(s,q='陆静和李想又见面了。',picked=[npc(),npc(1)])=>sharedRecall(s,q).project(picked,[]).join('\n');
const choice='陆静决定推掉演出，哪怕要退掉已经到手的定金。';
const choiceItem={人物:'陆静',方式:'个人',进展:'决定',原文:choice};

test('同轮多个事件：无关键词重逢也能看见交接和回应；早期互动有独立选材编号',()=>{
  const first='「手凉吧？」叶舟笑着把那副红手套递给她。\n陆静笑着接过红手套：「我就戴一会儿。」';
  const more='叶舟站在桥上，笑着把雨伞递给陆静，两人商量起下月的旅行。';
  const last='叶舟和陆静约好次日再去认领行李。';
  const s=one([first,more,last].join('\n第二天清晨。\n次日一早。\n'));
  s.transcript[0].summary=more+last;
  for(let i=9;i<250;i++)s.transcript.push(turn(i,'一节寻常的练习课。'));
  const r=sharedRecall(s,input),d=r.directory().split('\n');assert.equal(d.length,3);
  assert.match(r.project([npc()],[]).join(''),/红手套.*戴一会儿/);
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
