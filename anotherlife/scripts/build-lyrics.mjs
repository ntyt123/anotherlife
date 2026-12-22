import fs from 'node:fs';
const file=name=>new URL('../'+name,import.meta.url);
const read=name=>fs.readFileSync(file(name),'utf8');
const begin='// LYRIC_VIEWS_BEGIN',end='// LYRIC_VIEWS_END';
const s=read('client.js'),a=s.indexOf(begin),b=s.indexOf(end,a);
if(a<0||b<0||a!==s.lastIndexOf(begin)||b!==s.lastIndexOf(end))throw Error('歌词构建标记缺失或重复');
const moduleText=['lib/lyrics.mjs','lib/lyrics-score.js','lib/lyrics-client.js'].map(name=>read(name).replace(/\r\n/g,'\n').replace(/^import .*?;\n/gm,'').replace(/^export /gm,'')).join('\n');
const block=begin+'\n    const LyricUI=(()=>{\n'+moduleText+'\nreturn {...createLyricViews(React),css:LYRIC_CSS,useLyrics,mark:lyricMark};\n})();\n    ';
if(process.argv.includes('--check')){
 if(s.slice(a,b).replace(/\r\n/g,'\n')!==block)throw Error('请执行 npm run build:lyrics');
 console.log('歌词界面与内嵌源码一致');
}else fs.writeFileSync(file('client.js'),s.slice(0,a)+block+s.slice(b));
