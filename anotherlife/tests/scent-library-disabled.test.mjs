import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const source = fs.readFileSync(new URL('../index.mjs', import.meta.url), 'utf8');
const syncSource = fs.readFileSync(new URL('../lib/scent-text-sync.mjs', import.meta.url), 'utf8');

test('固定气味句库保留但模拟器不读取、不调用、不使用兜底', () => {
  assert.match(source, /const SCENT_LIBRARY_ENABLED = false/);
  assert.match(source, /四档强度只是参考/);
  assert.match(source, /恋足癖与恋袜癖观察者/);
  assert.match(source, /if \(!SCENT_LIBRARY_ENABLED\) return ''/);
  assert.doesNotMatch(source, /await loadScentLines\(\);/);
  assert.doesNotMatch(source, /await loadScentUnder\(\);/);
  assert.match(syncSource, /强度数值只作参考/);
  assert.match(syncSource, /恋足癖、恋袜癖/);
  assert.match(syncSource, /外观与气味/);
  assert.match(syncSource, /允许改变长度/);
});
