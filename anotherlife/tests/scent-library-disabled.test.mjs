import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const source = fs.readFileSync(new URL('../index.mjs', import.meta.url), 'utf8');
const syncSource = fs.readFileSync(new URL('../lib/scent-text-sync.mjs', import.meta.url), 'utf8');

test('固定气味句库保留但模拟器不读取、不调用、不使用兜底', () => {
  assert.match(source, /const SCENT_LIBRARY_ENABLED = false/);
  assert.match(source, /按四档强度写/);
  assert.match(source, /恋足癖观察者/);
  assert.match(source, /if \(!SCENT_LIBRARY_ENABLED\) return ''/);
  assert.doesNotMatch(source, /await loadScentLines\(\);/);
  assert.doesNotMatch(source, /await loadScentUnder\(\);/);
  assert.match(syncSource, /四档强度/);
  assert.match(syncSource, /恋足癖观察者/);
  assert.match(syncSource, /不连续复用相同比喻/);
});
