import fs from 'node:fs';
const file=name=>new URL('../'+name,import.meta.url);
const target=file('client.js'), source=fs.readFileSync(target,'utf8');
const begin='// NOTE_DOCUMENTS_BEGIN', end='// NOTE_DOCUMENTS_END';
const a=source.indexOf(begin), b=source.indexOf(end);
if (a<0 || b<=a || a!==source.lastIndexOf(begin) || b!==source.lastIndexOf(end)) throw Error('本局文档构建标记不唯一');
const normalize=s=>s.replace(/\r\n/g,'\n');
const moduleText=normalize(fs.readFileSync(file('lib/note-documents-client.js'),'utf8')).replace(/^export /gm,'').trimEnd();
const block=begin+'\n    const NoteDocs=(()=>{\n'+moduleText+'\nreturn {Shelf:createDocumentShelf(React),css:documentCss};\n})();\n    ';
if (process.argv.includes('--check')) {
  if (normalize(source.slice(a,b))!==block) throw Error('请执行 npm run build:documents');
  console.log('本局文档界面与内嵌源码一致');
} else {
  const newline=source.startsWith(begin+'\r\n',a)?'\r\n':'\n';
  fs.writeFileSync(target,source.slice(0,a)+block.replace(/\n/g,newline)+source.slice(b));
}
