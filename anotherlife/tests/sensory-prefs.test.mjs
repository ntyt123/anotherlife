import test from 'node:test';
import assert from 'node:assert/strict';
import {createHarness,clone} from './harness.mjs';
import {loadClient} from './client-harness.mjs';
import {createSimulation,updateSimulationSettings} from '../lib/generic-simulation.mjs';
import {ADULT_AGE} from '../lib/adulthood.mjs';
import {BUILTIN_STYLE_ID,BUILTIN_STYLE_BODY} from '../lib/builtin-writing-style.mjs';
import {sensoryPrefs,sensoryPrompt,readingPrompt,PARTS} from '../lib/sensory-prefs.mjs';

const gameId='test', note='保留雨后空气的湿意', scene='她站在浴室门口，用手试了试水温。';
const prefs={enabled:true,emotion:false,intensity:'浓厚',parts:{肩颈:'重点',足部:'偏爱',身姿:'淡化'},note};
const emotionMark='【情感表现与关系分寸·仅正文】';
const mark='【读者镜头偏好·仅正文】';
async function* answer(req) {
  const tool=req.tools?.some(x=>x.name==='game');
  if(tool) yield {type:'tool-call-delta',id:'game',index:0,name:'game',argumentsDelta:JSON.stringify({game_content:scene,options:[]})};
  else yield {type:'text-delta',index:0,text:req.tools?.length?'{}':scene};
  yield {type:'finish',reason:{kind:tool?'tool-calls':'stop'}};
}
async function rig(t) {
  const e=await createHarness({stream:answer});t.after(e.cleanup);
  const s=e.api.defaultState();s.gameId=gameId;s.phase='play';s._revision=7;
  s.world.当前日期时间='2026年5月1日';s.world.世界观类型='现代';
  Object.assign(s.protagonist,{姓名:'小林',性别:'女',年龄:28});s.npcs=[];s.simulation={enabled:false};
  s.story.current_message_index=1;s.config.settle={provider:'test',model:'settle'};
  s.transcript=[{role:'user',seq:0,body:'回家。'},{role:'assistant',seq:0,body:scene,diffs:[]}];e.seed(gameId,s);
  return {e,s};
}

test('仅接受明示开关、标准部位和档位；普通不注入，补充内容作为有界的单行数据',()=>{
  assert.equal(sensoryPrompt(), '');assert.equal(sensoryPrompt({...prefs,enabled:'true'}),'');
  const p=sensoryPrefs({enabled:true,intensity:'超强',parts:{皮肤:'普通',背部:'无效',未知:'重点',体态:'偏爱'},note:'换行\n'+('一'.repeat(500))});
  assert.equal(p.intensity,'中度');assert.equal(p.note.length,200);assert.deepEqual(p.parts,{身姿:'偏爱'});
  const prompt=sensoryPrompt(p);assert.match(prompt,/偏爱：身姿/);assert.doesNotMatch(prompt,/未知|换行\n|重点：/);
  for (const intensity of ['轻度','中度','浓厚']) assert.ok(sensoryPrompt({...prefs,intensity}).includes(intensity+'：'));
  assert.deepEqual(PARTS,'容貌 肩颈 胸部 腰腹 臀部 腿部 足部 皮肤 身姿'.split(' '));
});

const angles=text=>[...text.matchAll(/^· (.+?)：(.+)$/gm)].map(([,part,how])=>[part,how]);

test('观察角度只给选中的重点和偏爱，九项各有方法，旧标签归并后不重复',()=>{
  const expected={容貌:/眉眼/,肩颈:/肩头/,胸部:/前襟/,腰腹:/腰线/,臀部:/胯侧/,腿部:/膝弯/,足部:/脚踝/,皮肤:/纹理/,身姿:/步幅/};
  for(const rewrite of [false,true]){
    const prompt=parts=>sensoryPrompt({...prefs,parts},rewrite);
    for(const key of PARTS)for(const rank of ['普通','淡化','偏爱','重点']){
      const [daily,adult]=prompt({[key]:rank}).split('【成人审美范围】');
      assert.deepEqual(angles(daily),[]);
      const rows=angles(adult),chosen=rank==='偏爱'||rank==='重点';
      assert.equal(adult.includes('局部观察参考'),chosen,key+rank);
      assert.deepEqual(rows.map(([part])=>part),chosen?[key]:[],key+rank);
      if(chosen)assert.match(rows[0][1],expected[key]);
    }
    const legacy=prompt({脚踝:'偏爱',足部:'淡化',锁骨:'重点',颈肩:'偏爱',肩颈:'淡化',手部:'重点',身姿:'淡化'});
    assert.deepEqual(angles(legacy),angles(prompt(prefs.parts)));
    assert.equal(angles(legacy).length,2);
    assert.deepEqual(angles(prompt({})),[]);
    assert.deepEqual(angles(readingPrompt({...prefs,enabled:false,emotion:true},rewrite)),[]);
    const all=prompt(Object.fromEntries(PARTS.map(key=>[key,'重点'])));
    assert.equal(new Set(angles(all).map(([,how])=>how)).size,PARTS.length);
    assert.ok(all.length-prompt({腿部:'重点'}).length<500,'按部位短句注入，不携带整套词库');
  }
});

test('日常感官沿同一动作相互印证，局部观察服从遮挡、主观视角、原有反差与档位',()=>{
  for(const rewrite of [false,true])for(const intensity of ['轻度','中度','浓厚']){
    const [daily,adult]=sensoryPrompt({...prefs,intensity},rewrite).split('【成人审美范围】');
    assert.match(daily,/同一动作.*不必凑齐五感/);assert.match(daily,/触感.*接触.*气味.*来源/);
    assert.match(adult,/遮住.*不透视/);assert.match(adult,/衣料.*余量/);
    assert.match(adult,/反差.*不.*动机/);assert.match(adult,/不是.*动作指令/);
    const boundary=adult.indexOf('明确已满'+ADULT_AGE+'岁的女性');
    assert.ok(boundary>=0 && adult.indexOf('局部观察参考')>boundary);
    if(rewrite)assert.match(adult,/原文没有.*不补/);
    if(intensity==='轻度')assert.match(adult,/点到即止/);
    if(intensity==='中度')assert.match(adult,/形态.*变化/);
    if(intensity==='浓厚')assert.match(adult,/静止.*写深/);
  }
});

test('按局存储，不随 saveConfig 传给新局，不写角色和历史，不触发模型；重建保留，清空重置',async t=>{
  const {e,s}=await rig(t);s.phase='character';s.transcript=[];s.story.current_message_index=0;e.seed(gameId,s);
  const receipt=await e.call('saveSensoryPrefs',{gameId,sensoryPrefs:prefs,settingsReceipt:1});
  assert.equal(receipt.kind,'saveSensoryPrefs');assert.equal(receipt.previousRevision,7);assert.ok(receipt.revision>7);
  assert.deepEqual(clone(receipt.sensoryPrefs),prefs);assert.ok(!receipt.config&&!receipt.transcript);
  await e.call('saveConfig',{gameId,config:{bodyMinWords:911}});
  const stored=e.getState(gameId);assert.deepEqual(stored.sensoryPrefs,prefs);
  assert.doesNotMatch(JSON.stringify([stored.config,stored.protagonist,stored.transcript]),/雨后空气/);
  for(const [key,value] of e.files)if(key.endsWith('simulator-settings.json'))assert.ok(!value.includes(note));
  assert.equal((await e.call('getState',{gameId:'second'})).sensoryPrefs?.enabled,undefined);
  assert.deepEqual(clone((await e.call('resetCreation',{gameId})).sensoryPrefs),prefs);
  await assert.rejects(e.call('saveSensoryPrefs',{gameId,sensoryPrefs:{}}),/核对/);
  const cleared=await e.call('resetAll',{gameId});assert.equal(cleared.sensoryPrefs?.enabled,undefined);assert.equal(e.requests.length,0);
});

test('开局注入一次；旧档与关闭后提示逐字相同，成年、独立镜头、动作权限规则完整',async t=>{
  const {e,s}=await rig(t);const prompt=()=>e.api.storySystemPrompt(s,'洗澡。',{all:true});
  const original=await prompt();s.sensoryPrefs={...prefs,enabled:false};assert.equal(await prompt(),original);
  s.sensoryPrefs=prefs;const q=await prompt();assert.equal(q.split(mark).length,2);assert.equal(q.split(note).length,2);
  assert.ok(q.includes('明确已满'+ADULT_AGE+'岁'));assert.match(q,/年龄不明/);assert.match(q,/不代玩家/);assert.match(q,/不是主角或其他人物的目光/);
  assert.match(q,/重点：肩颈；偏爱：足部；淡化：身姿/);assert.equal(e.requests.length,0);
});

test('衣着与反重复共用已有穿着和可见前文，不重复传原文或恢复排除内容',async t=>{
  const {e,s}=await rig(t);s.sensoryPrefs=prefs;
  s.protagonist.穿着={上衣:{物品:'烟蓝斜纹衬衫',状态:'左袖口还潮着'}};
  s.transcript.push({role:'assistant',seq:1,body:'排除段落的特殊比喻',excludeFromContext:true,diffs:[]});
  s.story.current_message_index=2;
  const before=clone(s.protagonist.穿着);
  const q=await e.api.storySystemPrompt(s,'拿干毛巾。',{all:true});
  for(const token of ['烟蓝斜纹衬衫','左袖口还潮着',scene])assert.equal(q.split(token).length,2,token);
  assert.doesNotMatch(q,/排除段落的特殊比喻/);
  assert.match(q,/衣柜备选不等于上身/);assert.match(q,/穿着时长怎样影响触感/);
  assert.match(q,/动作顺序、比喻和收尾/);assert.match(q,/保留人物习惯/);assert.match(q,/没有新意就略过/);
  assert.deepEqual(clone(s.protagonist.穿着),before);assert.equal(e.requests.length,0);
});

for(const toolMode of [true,false])test((toolMode?'工具':'普通')+'正文：启用前后请求次数和预算相同，附加偏好不发给检索和结算或写入对话',async t=>{
  const {e,s}=await rig(t);s.config.toolMode=toolMode;const batches=[];
  for(const enabled of [false,true]){
    s.sensoryPrefs={...prefs,enabled};e.seed(gameId,s);const before=e.requests.length;
    await e.call('generateStory',{gameId,input:'去洗澡。'});
    const calls=e.requests.slice(before);batches.push(calls.map(r=>[r.model,r.maxTokens]));
    assert.ok(calls.some(r=>r.tools?.some(x=>x.name==='emit_state_update')));
    const matches=calls.filter(r=>JSON.stringify(r).includes(note));assert.equal(matches.length,enabled?1:0);
    if(enabled){assert.ok(matches[0].system.includes(mark));assert.ok(!JSON.stringify(matches[0].messages).includes(note));}
    assert.equal(JSON.stringify(calls).split('局部观察参考').length,enabled?2:1);
    if(enabled)assert.ok(matches[0].system.includes(sensoryPrompt(prefs)));
    const log=e.getState(gameId).transcript;assert.equal(log.at(-1).body,scene);assert.ok(!JSON.stringify(log).includes(note));
  }
  assert.deepEqual(batches[0],batches[1]);
});

test('预览、整轮重发、仅重写只取本局当前偏好；后台、玩家行动与对话不带观察提示',async t=>{
  const {e,s}=await rig(t);const header='局部观察参考';
  // 有前文的预览本来就会取材，比较开启前后调用，而非假定预览没有外部请求。
  const preview=async enabled=>{
    s.sensoryPrefs={...prefs,enabled};e.seed(gameId,s);
    const start=e.requests.length;
    const {ok,text}=await e.call('previewSystemPrompt',{gameId,input:'回家。'});
    assert.equal(ok,true);assert.equal(text.split(header).length,enabled?2:1);
    return e.requests.slice(start).map(r=>[r.system,r.model,r.maxTokens]);
  };
  const before=await preview(false);assert.ok(before.some(([system])=>system.includes('上下文筛选器')));
  assert.deepEqual(await preview(true),before);
  await e.call('regenFrom',{gameId,seq:0});
  const matches=e.requests.filter(r=>JSON.stringify(r).includes(header));assert.equal(matches.length,1);
  assert.ok(matches[0].system.includes(sensoryPrompt(prefs)));assert.ok(!JSON.stringify(matches[0].messages).includes(header));
  const log=e.getState(gameId).transcript;
  assert.equal(log.find(t=>t.role==='user').body,'回家。');assert.ok(!JSON.stringify(log).includes(header));
  const changed={...prefs,parts:{腰部:'重点',足部:'淡化'},emotion:true};
  await e.call('saveSensoryPrefs',{gameId,sensoryPrefs:changed});
  const n=e.requests.length;await e.call('regenFrom',{gameId,seq:0,rewrite:true});
  assert.equal(e.requests.length,n+1);const {system}=e.requests.at(-1);
  assert.ok(system.includes(readingPrompt(changed,true)));assert.equal(system.split(header).length,2);
  assert.match(system,/· 腰腹：/);assert.doesNotMatch(system,/· (肩颈|足部)：/);
});

test('仅重写只允许细化已有动作，不读取最新人物资料，不触发结算',async t=>{
  const {e,s}=await rig(t);s.sensoryPrefs=prefs;s.protagonist.里性格='后来的人物秘密';
  s.protagonist.穿着={上衣:{物品:'后来的橘色大衣'}};e.seed(gameId,s);
  await e.call('regenFrom',{gameId,seq:0,rewrite:true});assert.equal(e.requests.length,1);
  const [r]=e.requests;assert.ok(r.system.includes(note));assert.match(r.system,/不补动作/);
  assert.match(r.system,/原文当时的穿着/);assert.match(r.system,/合并段内重复特写/);
  assert.doesNotMatch(JSON.stringify(r),/后来的人物秘密|后来的橘色大衣|可见的近期叙事/);
});

test('预览标出开关；附刊到期只发一次 game，偏好不进入附刊资料或单独的新闻请求',async t=>{
  const {e,s}=await rig(t);s.sensoryPrefs=prefs;
  s.simulation=updateSimulationSettings(createSimulation(),{settings:{worldNewsEnabled:true,worldNewsInterval:1}});
  s.simulation.setupReady=true;e.seed(gameId,s);
  const preview=await e.call('previewSystemPrompt',{gameId,input:'洗澡。'});
  assert.equal(preview.steps.find(x=>x.k==='感官偏好').on,true);
  const n=e.requests.length;await e.call('generateStory',{gameId,input:'洗澡。'});
  const calls=e.requests.slice(n),requests=calls.filter(o=>o.tools?.some(x=>x.name==='game'));
  assert.equal(requests.length,1);const [main]=requests;assert.ok(main.tools[0].parameters.properties.news);
  const sections=main.system.split('【本轮附刊·世界动态】');assert.equal(sections.length,2);
  assert.ok(sections[0].includes(note));assert.ok(!sections[1].includes(note));
  assert.ok(!calls.some(o=>o.tools?.some(x=>x.name==='emit_simulation_background')));
});

const walk=n=>Array.isArray(n)?n.flatMap(walk):n&&typeof n==='object'?[n,...walk(n.kids||[])]:[];
const text=n=>Array.isArray(n)?n.map(text).join(''):n&&typeof n==='object'?text(n.kids||[]):String(n??'');
async function ui(t,intercept){
  const {e,s}=await rig(t);const saves=[];
  const c=loadClient(async (name,args)=>{
    const api=name.split('/').pop().replace(/-([a-z])/g,(_,x)=>x.toUpperCase());
    if(api==='saveSensoryPrefs')saves.push(args);
    return intercept?.(api,args)??e.call(api,args);
  });
  c.setViewport(360,740);c.render().functions.initLoaded(s);c.render().functions.openSettings();
  const panel=()=>walk(c.render().tree).find(n=>n.props?.['aria-label']==='感官偏好');
  const find=label=>walk(panel()).find(n=>n.props?.['aria-label']===label||n.props?.onClick&&text(n)===label);
  const click=label=>find(label).props.onClick();
  return {e,c,saves,panel,find,click};
}

test('窄屏设置：默认收起、九宫格、四档循环、关后保留、重置清空，无对象和场景选择',async t=>{
  const {e,c,panel,click,find,saves}=await ui(t);const toggle='感官描写增强';
  assert.equal(find(toggle).props['aria-checked'],false);assert.equal(find('描写浓度'),undefined);
  await click(toggle);assert.equal(find('中度').props['aria-pressed'],true);
  assert.deepEqual(walk(panel()).filter(n=>n.props?.['data-rank']).map(n=>n.kids[0]),PARTS);
  assert.doesNotMatch(text(panel()),/适用对象|场景选择|场景偏好/);
  assert.match(text(panel()),/各年龄都可细写/);assert.ok(text(panel()).includes('部位偏好与下方备注仅用于场景中明确年满'+ADULT_AGE+'岁'));
  for(const rank of ['普通','偏爱','重点','淡化'])await click('身姿：'+rank);
  assert.deepEqual(e.getState(gameId).sensoryPrefs.parts,{});
  await click('浓厚');await click('肩颈：普通');await click(toggle);
  assert.equal(find('部位偏好'),undefined);assert.equal(e.getState(gameId).sensoryPrefs.parts.肩颈,'偏爱');
  await click(toggle);assert.ok(find('肩颈：偏爱'));assert.ok(find('浓厚').props['aria-pressed']);
  await click('恢复默认');assert.equal(find(toggle).props['aria-checked'],false);
  assert.deepEqual(e.getState(gameId).sensoryPrefs,sensoryPrefs());assert.equal(c.render().functions.getState()._revision,e.getState(gameId)._revision);
  assert.ok(saves.every(x=>x.settingsReceipt===1&&!x.config));assert.equal(e.requests.length,0);
});

test('补充文本失焦与连点标签合并；保存失败保留选择，可重试且不多发请求',async t=>{
  let fail=false;
  const {e,find,click,saves}=await ui(t,api=>{if(api==='saveSensoryPrefs'&&fail)throw Error('测试网络失败');});
  await click('感官描写增强');find('其他阅读偏好').props.onChange({target:{value:note}});
  const writing=find('其他阅读偏好').props.onBlur();click('足部：普通');click('足部：偏爱');click('轻度');await writing;
  assert.equal(saves.length,3);assert.deepEqual(e.getState(gameId).sensoryPrefs,{enabled:true,emotion:false,intensity:'轻度',parts:{足部:'重点'},note});
  fail=true;await click('中度');assert.ok(find('重试'));assert.equal(e.getState(gameId).sensoryPrefs.intensity,'轻度');
  fail=false;await click('重试');assert.equal(e.getState(gameId).sensoryPrefs.intensity,'中度');assert.equal(find('重试'),undefined);
});

test('旧宿主和不匹配的设置回执不显示保存成功',async t=>{
  const stale=await ui(t,api=>api==='ping'?{protocol:16,settingsReceipt:1,registeredNames:'simulator/save-sensory-prefs'}:undefined);
  await stale.click('感官描写增强');assert.match(text(stale.panel()),/重启服务端 DSH/);assert.equal(stale.saves.length,0);
  const invalid=await ui(t,api=>api==='saveSensoryPrefs'?{settingsReceipt:1,gameId,kind:api,previousRevision:7,revision:8,sensoryPrefs:prefs}:undefined);
  await invalid.click('感官描写增强');assert.match(text(invalid.panel()),/保存未确认/);
  assert.equal(invalid.c.render().functions.getState()._revision,7);
});

test('旧档如截图无损读取：合并按重点、偏爱、淡化优先级，单独手部取消，重读稳定',async t=>{
  const {e,s}=await rig(t);
  const parts={头发:'淡化',嘴唇:'淡化',颈肩:'淡化',胸部:'偏爱',臀部:'偏爱',大腿:'偏爱',小腿:'偏爱',足部:'偏爱',皮肤:'偏爱',体态:'偏爱',身形:'偏爱'};
  s.sensoryPrefs={enabled:true,parts,intensity:'浓厚',note:'穿袜子时留意织纹和质感'};e.seed(gameId,s);
  const saved=e.getState(gameId);const current=clone((await e.call('getState',{gameId})).sensoryPrefs);
  assert.deepEqual(e.getState(gameId),saved);
  assert.deepEqual(current,{...s.sensoryPrefs,emotion:false,parts:{容貌:'淡化',肩颈:'淡化',胸部:'偏爱',臀部:'偏爱',腿部:'偏爱',足部:'偏爱',皮肤:'偏爱',身姿:'偏爱'}});
  assert.deepEqual(sensoryPrefs(current),current);
  assert.deepEqual(sensoryPrefs({parts:{面容:'重点',头发:'偏爱',背部:'偏爱',锁骨:'淡化',手部:'重点',脚踝:'重点',足部:'偏爱',腹部:'重点',腰部:'淡化'}}).parts,
    {容貌:'重点',肩颈:'偏爱',足部:'重点',腰腹:'重点'});
  const q=await e.api.storySystemPrompt({...s,sensoryPrefs:current},'进屋。',{all:true});
  assert.equal(q.split(current.note).length,2);assert.match(q,/偏爱影响日常选材/);assert.match(q,/不求覆盖或轮换/);assert.match(q,/换姿势不必重写身形/);
  assert.ok(!q.includes(emotionMark));
});

test('感官与情感独立保存：备注失焦和连点共用队列，重置不影响情感，两个开关都可独立关',async t=>{
  const {e,c,find,click,panel:uiPanel}=await ui(t);const em='情感与暧昧描写增强',sense='感官描写增强';
  assert.match(text(uiPanel()),/按年龄和关系细写亲情、友情/);
  assert.equal(find(em).props['aria-checked'],false);await click(em);
  assert.equal(find(sense).props['aria-checked'],false);assert.ok(find(em).props['aria-checked']);
  await click(sense);find('其他阅读偏好').props.onChange({target:{value:'穿袜子时留意织纹'}});
  const a=find('其他阅读偏好').props.onBlur();click(em);await a;
  assert.equal(e.getState(gameId).sensoryPrefs.note,'穿袜子时留意织纹');assert.equal(e.getState(gameId).sensoryPrefs.emotion,false);
  await click(em);await click('恢复默认');assert.deepEqual(e.getState(gameId).sensoryPrefs,{...sensoryPrefs(),emotion:true});
  await click(em);assert.deepEqual(e.getState(gameId).sensoryPrefs,sensoryPrefs());
  assert.equal(c.render().functions.getState()._revision,e.getState(gameId)._revision);assert.equal(e.requests.length,0);
});

test('日常情感不限成年：正常正文和仅重写保留年龄、关系分寸，不扩展成人感官偏好',()=>{
  for(const rewrite of [false,true]){
    const emotion=readingPrompt({...prefs,enabled:false,emotion:true},rewrite);
    assert.match(emotion,/各年龄都可写亲情、友情/);assert.match(emotion,/同龄人间已有的青涩好感/);
    assert.match(emotion,/成人与未成年人之间不渲染暧昧/);assert.ok(!emotion.includes(note));
    const lens=sensoryPrompt(prefs,rewrite);
    assert.ok(lens.includes('明确已满'+ADULT_AGE+'岁的女性'));assert.match(lens,/未成年、年龄不明或有疑义时不用/);
    assert.equal(readingPrompt({...prefs,emotion:true},rewrite),lens+'\n\n'+emotion);
    assert.equal(readingPrompt(prefs,rewrite),lens);
  }
});

test('感官增强：各年龄的日常细节与仅成人审美分段，重写不扩展动作，关闭不注入',()=>{
  for(const rewrite of [false,true]){
    const [daily,adult,...rest]=sensoryPrompt(prefs,rewrite).split('【成人审美范围】');
    assert.equal(rest.length,0);assert.match(daily,/日常感官适用于所有年龄/);assert.match(daily,/环境气味/);
    assert.match(daily,/不套用成人偏好/);assert.ok(!daily.includes(note));assert.doesNotMatch(daily,/重点：|偏爱：|补充审美/);
    assert.ok(adult.includes('明确已满'+ADULT_AGE+'岁的女性'));assert.ok(adult.includes(note));assert.match(adult,/重点：肩颈/);
    assert.equal(adult.includes('自我观察'),!rewrite);assert.equal(sensoryPrompt({...prefs,enabled:false},rewrite),'');
  }
});

test('偏爱无需重点：日常过渡中的局部深度独立于环境和情感，重写仍只细化原文',()=>{
  const raw={...prefs,parts:{腿部:'偏爱',身姿:'偏爱',肩颈:'淡化'},note:''};
  for(const [intensity,depth] of [['轻度','点到即止'],['中度','连写几处相关细节'],['浓厚','一小段的主体']]){
    for(const rewrite of [false,true]){
      const [daily,adult]=sensoryPrompt({...raw,intensity},rewrite).split('【成人审美范围】');
      assert.ok(daily.includes('日常感官·'+intensity+'：'));assert.doesNotMatch(daily,/局部审美|偏爱：腿部/);
      assert.equal(adult.split('局部审美·').length,2);assert.ok(adult.includes('局部审美·'+intensity+'：'));
      assert.ok(adult.includes(depth));assert.equal(adult.includes('一小段的主体'),intensity==='浓厚');
      assert.match(adult,/偏爱：腿部、身姿/);assert.match(adult,/不能替代这个人物片刻/);
      if(rewrite){assert.match(adult,/仅在原文已有的动作/);assert.doesNotMatch(adult,/等候、闲聊/);}
      else {assert.match(adult,/日常过渡/);assert.match(adult,/不要求每轮出现/);assert.match(daily,/同一部位或同一套穿着有新的变化仍可写/);}
    }
  }
  for(const parts of [{},{肩颈:'淡化'}])assert.doesNotMatch(sensoryPrompt({...raw,parts}),/局部审美·/);
  assert.match(sensoryPrompt({...raw,parts:{身姿:'重点'}}),/局部审美·浓厚/);
});

test('日常取材与成段停留分开，保留分档、优先级与重写边界',()=>{
  for(const [intensity,choice] of [['轻度','特别贴切'],['中度','寻常动作'],['浓厚','平常的取材']]){
    for(const rewrite of [false,true]){
      const q=sensoryPrompt({...prefs,intensity},rewrite);
      const [daily,adult]=q.split('【成人审美范围】');
      assert.doesNotMatch(daily,/稳定的审美兴趣|对白间停一停/);
      assert.doesNotMatch(q,/加深而不加频/);
      assert.ok(adult.includes(choice));assert.match(adult,/同样合适时优先细写重点/);
      assert.match(adult,/叙述者稳定的审美兴趣/);assert.match(adult,/独处时也成立/);
      if(rewrite)assert.doesNotMatch(adult,/日常过渡|对白间停一停|单篇中所占篇幅/);
      else {assert.match(adult,/单篇中所占篇幅，不是隔几轮才写/);assert.match(adult,/不定次数，不为凑数加动作/);assert.match(daily,/不是偏爱的事物本身/);}
    }
  }
  for(const parts of [{},{足部:'淡化'}])assert.doesNotMatch(sensoryPrompt({...prefs,parts}),/稳定的审美兴趣|单篇中所占篇幅/);
});

test('内置文风原样保留，附加审美说明只约束特写篇幅，关闭时不覆盖文风',async t=>{
  const {e,s}=await rig(t);await e.call('saveWritingSkill',{id:BUILTIN_STYLE_ID});
  const read=()=>e.api.storySystemPrompt(s,'两人见面。',{all:true});
  const before=await read();assert.ok(before.includes(BUILTIN_STYLE_BODY));
  s.sensoryPrefs={...prefs,parts:{肩颈:'淡化',足部:'偏爱',腿部:'偏爱',身姿:'偏爱'},note:'留意衣料与动作的变化。'};
  const q=await read();assert.equal(q.split(BUILTIN_STYLE_BODY).length,2);
  assert.ok(q.indexOf('不限制平时选材')>q.indexOf(BUILTIN_STYLE_BODY)+BUILTIN_STYLE_BODY.length);
  assert.equal(q.split('叙述者稳定的审美兴趣').length,2);
  assert.ok(!q.includes(emotionMark));s.sensoryPrefs.enabled=false;assert.equal(await read(),before);
  assert.equal(e.requests.length,0);
});

test('普通与联网正文组装：情感开启时也只在成年范围内注入一次局部镜头',async t=>{
  const {e,s}=await rig(t);s.config.toolMode=false;s.sensoryPrefs={...prefs,emotion:true,parts:{皮肤:'偏爱',身姿:'偏爱'}};
  for(const ggStory of [true,false]){
    const q=await e.api.storySystemPrompt(s,'两人坐下来等菜。',{all:true,ggStory});
    const pos=q.indexOf('局部审美·浓厚');assert.equal(q.split('局部审美·浓厚').length,2);
    assert.ok(q.indexOf('【成人审美范围】')>0&&q.indexOf('【成人审美范围】')<pos&&pos<q.indexOf(emotionMark));
    assert.match(q,/对白间停一停/);assert.match(q,/不为此安排偷看、迎合或反应/);
  }
  assert.equal(e.requests.length,0);
});

test('四种组合的完整预览与请求保持分离，关闭感官时不带备注，情感不分配剧情动作',async t=>{
  const {e,s}=await rig(t);
  for(const enabled of [false,true])for(const emotion of [false,true]){
    s.sensoryPrefs={...prefs,enabled,emotion};e.seed(gameId,s);
    const {text,steps}=await e.call('previewSystemPrompt',{gameId,input:'继续。'});
    assert.equal(text.includes(mark),enabled);assert.equal(text.includes(note),enabled);
    assert.equal(text.split(emotionMark).length,emotion?2:1);
    assert.equal(steps.find(x=>x.k==='情感与暧昧描写').on,emotion);
    if(emotion){assert.match(text,/单方感情不预设回应/);assert.match(text,/不代玩家决定反应/);assert.match(text,/不为此新增邀约/);}
  }
});

test('仅开情感的生成与仅重写：不传感官备注、后台无额外提示，重写不补动作或当前资料',async t=>{
  const {e,s}=await rig(t);s.sensoryPrefs={...prefs,emotion:true,enabled:false};s.protagonist.里性格='不得补写的后来性格';e.seed(gameId,s);
  await e.call('generateStory',{gameId,input:'继续。'});
  const matches=e.requests.filter(r=>JSON.stringify(r).includes(emotionMark));assert.equal(matches.length,1);
  assert.ok(matches[0].tools.some(t=>t.name==='game'));assert.ok(!JSON.stringify(e.requests).includes(note));
  const before=e.requests.length;await e.call('regenFrom',{gameId,seq:0,rewrite:true});assert.equal(e.requests.length,before+1);
  const last=e.requests.at(-1);assert.match(last.system,/只润色原文已有表达，不新增动作/);assert.ok(last.system.includes(emotionMark));
  assert.doesNotMatch(JSON.stringify(last),/不得补写的后来性格|雨后空气|补不改变结果/);
  const legacy={...prefs};delete legacy.emotion;
  await e.call('saveSensoryPrefs',{gameId,sensoryPrefs:legacy});assert.equal(e.getState(gameId).sensoryPrefs.emotion,true);
});
