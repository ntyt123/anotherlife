import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ADULT_AGE, isAdult } from '../lib/adulthood.mjs';
import { intimacyAdult } from '../lib/intimacy-core.mjs';
import { privateAdult } from '../lib/private-profile.mjs';
import { SECRETS_RULES, SECRETS_REFRESH_RULES } from '../lib/prompt-defaults.mjs';
import { derivedInitialFriends, seedGamePhoneNumbers } from '../lib/phone-core.mjs';

test('成年判定共用同一函数，按事件日而非当前年判断，明确年龄与生日冲突从严',()=>{
  assert.equal(intimacyAdult,isAdult);assert.equal(privateAdult,isAdult);
  assert.ok(Number.isInteger(ADULT_AGE) && ADULT_AGE>=18);
  const actor={生日:(2026-ADULT_AGE)+'-05-16'};
  assert.equal(isAdult(actor,'2026-05-15','2026-05-16'),false);
  assert.equal(isAdult(actor,'2026-05-16'),true);
  assert.equal(isAdult({...actor,年龄:ADULT_AGE-1},'2026-05-16'),false);
  assert.equal(isAdult({},'2026-05-16'),false);
});

test('内置提示沿用统一成年阈值，守住正文、结算和客户端文案不再写死岁数',()=>{
  for(const rules of [SECRETS_RULES,SECRETS_REFRESH_RULES])assert.ok(rules.includes('未满 '+ADULT_AGE+' 岁'));
  for(const file of ['index.mjs','client.js','lib/prompt-defaults.mjs','lib/sensory-prefs.mjs']){
    const src=readFileSync(new URL('../'+file,import.meta.url),'utf8');
    assert.equal(/(?:未满|已满|年满)\s*18\s*岁/.test(src),false,file);
  }
});

test('自动补号码与开局好友共用通讯年龄，保留八岁临界、仅有生日及缺省逻辑',()=>{
  const npcs=[{姓名:'甲',年龄:7},{姓名:'乙',年龄:8},{姓名:'丙',生日:'2019年1月1日'},
    {姓名:'丁',生日:'2018年1月1日'},{姓名:'戊'}].map(n=>({...n,与主角关系:'家人'}));
  const s={world:{当前日期时间:'2026年5月16日'},npcs,protagonist:{姓名:'玩家'}};
  const expected=['乙','丁','戊'];
  for(const p of ['wechat','qq'])assert.deepEqual(derivedInitialFriends(s,p,true),expected);
  assert.deepEqual(seedGamePhoneNumbers(s).map(x=>x.name),expected);
});
