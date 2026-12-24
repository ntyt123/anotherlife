import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const target = path.join(root, 'client.js');
const normalize = text => text.replace(/\r\n/g, '\n');
const begin = '// ROSTER_TOOLS_BEGIN', end = '// ROSTER_TOOLS_END';
// relationship-fields 已由 build-relations-client 在外层嵌入，所有面板共享。
const moduleText = (normalize(fs.readFileSync(path.join(root, 'lib/roster-tools.mjs'), 'utf8')).replace("import {relationDetail, retiredMetric} from './relationship-fields.mjs';\n", '')).replace(/^export /gm, '');
const block = begin + '\n' + moduleText + '\n      ';
let source = fs.readFileSync(target, 'utf8');
let a = source.indexOf(begin), b = source.indexOf(end, a);
if (a < 0) {
  const anchor = 'function tagRow(items) {';
  const at = source.indexOf(anchor);
  if (at < 0) throw Error('缺少角色工具插入点');
  source = source.slice(0, at) + begin + '\n' + end + '\n' + source.slice(at);
  a = source.indexOf(begin); b = source.indexOf(end, a);
}
if (b < 0) throw Error('角色工具构建标记不完整');
if (process.argv.includes('--check')) {
  if (normalize(source.slice(a, b)) !== block) throw Error('角色工具与库源码不一致，请运行 node scripts/build-roster-tools.mjs');
  console.log('角色工具与内嵌源码一致');
} else {
  fs.writeFileSync(target, source.slice(0, a) + block + source.slice(b));
  console.log('角色工具已同步到客户端');
}
