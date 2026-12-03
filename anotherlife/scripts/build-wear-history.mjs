import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const target = path.join(root, 'client.js');
const normalize = text => text.replace(/\r\n/g, '\n');
const begin = '// WEAR_HISTORY_BEGIN', end = '// WEAR_HISTORY_END';
const moduleText = normalize(fs.readFileSync(path.join(root, 'lib/wear-history.mjs'), 'utf8')).replace(/^export /gm, '');
const block = begin + '\n' + moduleText + '\nconst wearHistoryStore = createWearHistoryStore();\nconst WearHistoryPanel = createWearHistoryPanel(React, { foldProps: viewFoldProps, historyStore: wearHistoryStore });\n      ';
let source = fs.readFileSync(target, 'utf8');
let a = source.indexOf(begin), b = source.indexOf(end, a);
if (a < 0) {
  const anchor = 'function tagRow(items) {';
  const at = source.indexOf(anchor);
  if (at < 0) throw Error('缺少穿着历史插入点');
  source = source.slice(0, at) + begin + '\n' + end + '\n' + source.slice(at);
  a = source.indexOf(begin); b = source.indexOf(end, a);
}
if (b < 0) throw Error('穿着历史构建标记不完整');
if (process.argv.includes('--check')) {
  if (normalize(source.slice(a, b)) !== block) throw Error('穿着历史与库源码不一致，请运行 node scripts/build-wear-history.mjs');
  console.log('穿着历史与内嵌源码一致');
} else {
  fs.writeFileSync(target, source.slice(0, a) + block + source.slice(b));
  console.log('穿着历史已同步到客户端');
}
