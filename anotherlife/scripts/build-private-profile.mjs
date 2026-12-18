import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const target = path.join(root, 'client.js');
const normalize = text => text.replace(/\r\n/g, '\n');
const begin = '// PRIVATE_PROFILE_BEGIN', end = '// PRIVATE_PROFILE_END';
const moduleText = normalize(fs.readFileSync(path.join(root, 'lib/private-profile.mjs'), 'utf8')).replace("import { isAdult } from './adulthood.mjs';\n", '').replace(/^export /gm, '');
const block = begin + '\n' + moduleText + '\nconst PrivateProfilePanel = createPrivateProfilePanel(React);\n      ';
let source = fs.readFileSync(target, 'utf8');
let a = source.indexOf(begin), b = source.indexOf(end, a);
if (a < 0) {
  const anchor = '          function knowField(label, value, sens) {';
  const at = source.indexOf(anchor);
  if (at < 0) throw Error('缺少私密档案插入点');
  source = source.slice(0, at) + begin + '\n' + end + '\n' + source.slice(at);
  a = source.indexOf(begin); b = source.indexOf(end, a);
}
if (b < 0) throw Error('私密档案构建标记不完整');
if (process.argv.includes('--check')) {
  if (normalize(source.slice(a, b)) !== block) throw Error('私密档案界面与库源码不一致，请运行 node scripts/build-private-profile.mjs');
  console.log('私密档案界面与内嵌源码一致');
} else {
  fs.writeFileSync(target, source.slice(0, a) + block + source.slice(b));
  console.log('私密档案界面已同步到客户端');
}
