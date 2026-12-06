import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const source = fs.readFileSync(new URL('../index.mjs', import.meta.url), 'utf8');

test('固定气味句库保留但模拟器不读取、不调用、不使用兜底', () => {
  assert.match(source, /const SCENT_LIBRARY_ENABLED = false/);
  assert.match(source, /if \(!SCENT_LIBRARY_ENABLED\) return ''/);
  assert.doesNotMatch(source, /await loadScentLines\(\);/);
  assert.doesNotMatch(source, /await loadScentUnder\(\);/);
});
