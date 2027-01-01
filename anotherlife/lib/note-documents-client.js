// 只解释 Word 正文白名单，不执行域、链接、HTML、图片或外部资源。布局按屏宽重排。
export function wordPages(xml) {
  const error=()=>{throw Error('无法预览此文档，请下载原件用 Word 打开。');};
  if (typeof xml!=='string' || !xml.length || xml.length>4194304 || /<!\s*(?:DOCTYPE|ENTITY)|<\?xml-stylesheet/i.test(xml)) error();
  const doc=new DOMParser().parseFromString(xml,'application/xml'), root=doc.documentElement, ns=root.namespaceURI;
  if (!['http://schemas.openxmlformats.org/wordprocessingml/2006/main','http://purl.oclc.org/ooxml/wordprocessingml/main'].includes(ns) ||
      root.localName!=='document' || doc.getElementsByTagName('parsererror').length || doc.getElementsByTagName('*').length>150000) error();
  const children=(el,name)=>Array.from(el?.children||[]).filter(x=>x.namespaceURI===ns && (!name || x.localName===name));
  const child=(el,name)=>children(el,name)[0];
  const attr=(el,name='val')=>el?.getAttributeNS(ns,name) || '';
  const on=el=>!!el && !/^(?:0|false|off|none)$/i.test(attr(el));
  const hex=value=>/^[0-9a-f]{6}$/i.test(value)?'#'+value:undefined;
  const pages=[];
  let page, visible=0;
  const next=()=>{if (!page || page.blocks.length) {page={blocks:[],title:'',label:''};pages.push(page);}};
  next();
  const hasBreaks=Array.from(doc.getElementsByTagNameNS(ns,'pageBreakBefore')).some(on) ||
    Array.from(doc.getElementsByTagNameNS(ns,'br')).some(el=>attr(el,'type')==='page');
  function paragraph(node,cell=false) {
    const props=child(node,'pPr'), style=attr(child(props,'pStyle'));
    const title=/^(?:title|标题|heading1|标题1)$/i.test(style), subtitle=/^(?:heading[23]|标题[23])$/i.test(style);
    const align=attr(child(props,'jc'));
    const base={title,subtitle,align:['center','right'].includes(align)?align:undefined,
      before:on(child(props,'pageBreakBefore')) || (!hasBreaks && /^(?:heading1|标题1)$/i.test(style)),runs:[]};
    const out=[base];
    function run(r) {
      const fmt=child(r,'rPr');
      if (on(child(fmt,'vanish'))) return;
      const size=Number(attr(child(fmt,'sz')));
      const props={color:hex(attr(child(fmt,'color'))),fontSize:size>0?Math.max(.86,Math.min(2.75,size/21))+'em':undefined,
        fontWeight:on(child(fmt,'b'))?700:undefined,fontStyle:on(child(fmt,'i'))?'italic':undefined,
        textDecoration:on(child(fmt,'u'))?'underline':on(child(fmt,'strike'))?'line-through':undefined};
      for (const el of children(r)) {
        if (!cell && el.localName==='br' && attr(el,'type')==='page') {out.push({...base,before:true,runs:[]});continue;}
        const text=el.localName==='t'?el.textContent:el.localName==='tab'?'\t':['br','cr'].includes(el.localName)?'\n':'';
        if (!text) continue;
        visible+=text.length;
        if (visible>750000) error();
        out.at(-1).runs.push({text,style:props});
      }
    }
    for (const el of children(node)) {
      if (el.localName==='r') run(el);
      else if (['hyperlink','ins','smartTag','fldSimple'].includes(el.localName)) for (const r of children(el,'r')) run(r);
    }
    return out;
  }
  function table(node) {
    const grid=children(child(node,'tblGrid'),'gridCol').map(col=>Math.max(1,Math.min(100000,Number(attr(col,'w'))||1)));
    const total=grid.reduce((a,b)=>a+b,0);
    const rows=children(node,'tr').map(row=>children(row,'tc').map(el=>{
      const props=child(el,'tcPr');
      return {color:hex(attr(child(props,'shd'),'fill')),span:Math.min(32,Math.max(1,parseInt(attr(child(props,'gridSpan')),10)||1)),
        parts:children(el,'p').flatMap(p=>paragraph(p,true))};
    }));
    const columns=rows.reduce((n,row)=>Math.max(n,row.reduce((sum,cell)=>sum+cell.span,0)),grid.length);
    if (columns>64 || rows.length>3000) error();
    return {rows,columns,widths:grid.map(width=>width/total*100+'%')};
  }
  function block(el) {
    if (el.localName==='p') {
      for (const part of paragraph(el)) {
        if (part.before) next();
        const text=part.runs.map(r=>r.text).join('').trim();
        if (!text) continue;
        if (part.title && !page.title) page.title=text.slice(0,60);
        if (!page.label) page.label=text.slice(0,38);
        page.blocks.push(part);
      }
    } else if (el.localName==='tbl') page.blocks.push(table(el));
  }
  for (const el of children(child(root,'body'))) {
    if (el.localName==='sdt') children(child(el,'sdtContent')).forEach(block);
    else block(el);
  }
  if (!visible || pages.length>500) error();
  return pages.filter(p=>p.blocks.length);
}

export const documentCss=`
.sim-docs{grid-column:2;grid-row:1/span 2;min-width:0;width:100%;overflow-wrap:anywhere}
.sim-doc-bar,.sim-doc-row,.sim-doc-actions,.sim-doc-nav,.sim-doc-head{display:flex;align-items:center;flex-wrap:wrap;gap:8px;min-width:0}
.sim-doc-bar{justify-content:space-between}.sim-doc-bar strong{font-size:var(--sim-fs-5)}
.sim-docs .sim-doc-info{margin:9px 0;color:var(--sim-t2);font-size:var(--sim-fs-3);line-height:1.7}
.sim-doc-empty{padding:26px 12px;border:1px dashed var(--sim-bd);text-align:center;border-radius:10px;color:var(--sim-t2);margin-top:18px}
.sim-doc-row{border-top:1px solid var(--sim-bd);padding:12px 0;justify-content:space-between}
.sim-doc-title{flex:1 1 240px;min-width:0;text-align:left;background:transparent;color:var(--sim-ac);border:0;padding:4px;overflow-wrap:anywhere;white-space:normal;font:inherit;cursor:pointer}
.sim-doc-title b{font-size:var(--sim-fs-4)}.sim-doc-title small{display:block;color:var(--sim-t2);font-size:var(--sim-fs-2);margin-top:3px}
.sim-doc-actions .sim-btn,.sim-doc-bar .sim-btn,.sim-doc-nav .sim-btn,.sim-doc-head .sim-btn{min-height:36px;white-space:normal;padding:6px 10px;min-width:0}
.sim-doc-title:hover b{text-decoration:underline}.sim-docs .sim-doc-error{color:var(--sim-err);line-height:1.65}
.sim-mask.sim-doc-mask{padding:clamp(6px,2vw,22px);z-index:80;overscroll-behavior:contain}
.sim-doc-mask .sim-modal.sim-doc-reader{max-width:980px;max-height:100%;height:100%;min-width:0;overflow:hidden;text-align:left;background:var(--sim-bg2)}
.sim-doc-head,.sim-doc-nav{flex:none;flex-wrap:nowrap;padding:8px 12px;background:var(--sim-bg);color:var(--sim-t);border-bottom:1px solid var(--sim-bd)}
.sim-doc-head b{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:var(--sim-fs-4)}
.sim-doc-nav{border:0;border-top:1px solid var(--sim-bd);padding-bottom:max(8px,env(safe-area-inset-bottom,0px))}
.sim-doc-nav select{flex:1;min-width:0;width:0;border:1px solid var(--sim-bd);border-radius:7px;padding:5px;color:inherit;background:var(--sim-bg2);font-size:var(--sim-fs-3);min-height:36px;text-overflow:ellipsis}
.sim-doc-nav .sim-btn,.sim-doc-head .sim-btn{flex:none}.sim-doc-scroll{flex:1;min-height:0;min-width:0;overflow:auto;overscroll-behavior:contain;scrollbar-gutter:stable}
.sim-doc-paper{margin:16px auto;padding:clamp(18px,4.8vw,58px);width:min(850px,96%);background:#fff;color:#203543;line-height:1.65;font:normal 400 var(--sim-fs-5)/1.65 'Microsoft YaHei','PingFang SC',sans-serif;overflow-wrap:anywhere;box-shadow:0 4px 20px #15213214;border-radius:3px;color-scheme:light;user-select:text}
.sim-doc-paper .sim-doc-line{margin:0 0 .65em;white-space:pre-wrap;tab-size:3}.sim-doc-paper .sim-doc-heading{line-height:1.32;font-weight:bold;margin-top:.25em}
.sim-doc-table{width:100%;max-width:100%;overflow:auto;margin:1em 0;overscroll-behavior-x:contain}
.sim-doc-paper table{table-layout:fixed;width:100%;border-collapse:collapse;color:inherit;font:inherit;text-align:left}
.sim-doc-paper td{padding:.58em .78em;vertical-align:middle;border:1px solid #d9e2e3;overflow-wrap:anywhere}
.sim-doc-paper td .sim-doc-line{margin:0}.sim-doc-paper td .sim-doc-line+.sim-doc-line{margin-top:.35em}
@media(max-width:630px){.sim-doc-actions .sim-btn,.sim-doc-bar .sim-btn,.sim-doc-nav .sim-btn,.sim-doc-head .sim-btn,.sim-doc-nav select{min-height:42px;padding:5px 8px}
.sim-doc-nav select{font-size:16px}.sim-doc-head,.sim-doc-nav{gap:5px;padding-inline:7px}.sim-doc-mask .sim-doc-paper{margin:0;width:100%;padding:14px;box-shadow:none}
.sim-doc-paper td{padding:.48em}.sim-doc-table.two colgroup{display:none}.sim-doc-table.two tr,.sim-doc-table.two td{display:block;width:100%}
.sim-doc-table.two td:first-child .sim-doc-line{display:inline;margin-right:.9em}.sim-doc-table.two td+td{border-top:0}.sim-doc-table.two tr+tr td{border-top:0}
.sim-doc-scroll{scrollbar-gutter:auto}.sim-doc-row .sim-doc-actions{flex:1}.sim-doc-row .sim-btn{flex:auto}}
@media(max-height:430px){.sim-doc-head,.sim-doc-nav{padding-block:3px}.sim-doc-head .sim-btn,.sim-doc-nav .sim-btn,.sim-doc-nav select{min-height:32px;padding-block:3px}}
`;

export function createDocumentShelf(React) {
  const h=React.createElement;
  const size=n=>n>=1048576?(n/1048576).toFixed(1)+' MB':Math.ceil(n/1024)+' KB';
  const button=(text,action,disabled=false,primary=false)=>h('button',{type:'button',className:'sim-btn'+(primary?' primary':''),disabled,onClick:action},text);
  const line=(p,i)=>h('div',{key:i,className:'sim-doc-line'+(p.title?' sim-doc-heading':''),style:{textAlign:p.align},
    ...(p.title||p.subtitle?{role:'heading','aria-level':p.title?2:3}:{})},p.runs.map((run,j)=>h('span',{key:j,style:run.style},run.text)));
  function renderBlock(block,i) {
    if (!block.rows) return line(block,i);
    const {columns,rows,widths}=block;
    return h('div',{key:i,className:'sim-doc-table'+(columns===2?' two':'')},
      h('table',{style:columns>3?{minWidth:Math.min(columns*116,2000)}:undefined},
        widths.length?h('colgroup',null,widths.map((width,k)=>h('col',{key:k,style:{width}}))):null,
        h('tbody',null,rows.map((row,j)=>h('tr',{key:j},row.map((c,k)=>h('td',{key:k,colSpan:c.span,style:{background:c.color}},c.parts.map(line))))))));
  }
  function Reader({name,pages,close}) {
    const [at,show]=React.useState(0), back=React.useRef(null);
    React.useEffect(()=>{const before=document.activeElement;back.current?.focus();return ()=>before?.focus?.({preventScroll:true});},[]);
    return h('div',{className:'sim-mask sim-doc-mask',onClick:close,onKeyDown:e=>{if(e.key==='Escape'){e.stopPropagation();close();}}},
      h('div',{className:'sim-modal sim-doc-reader',role:'dialog','aria-modal':true,'aria-label':name,onClick:e=>e.stopPropagation()},
        h('div',{className:'sim-doc-head'},h('b',{title:name},name),h('span',null,(at+1)+' / '+pages.length),
          h('button',{type:'button',className:'sim-btn',ref:back,onClick:close},'关闭')),
        h('div',{key:at,className:'sim-doc-scroll',tabIndex:0},h('article',{className:'sim-doc-paper'},pages[at].blocks.map(renderBlock))),
        h('div',{className:'sim-doc-nav'},button('上一页',()=>show(at-1),at===0),
          h('select',{'aria-label':'跳到章节',value:at,onChange:e=>show(Number(e.target.value))},pages.map((p,i)=>h('option',{key:i,value:i},(i+1)+' · '+(p.title||p.label||'正文')))),
          button('下一页',()=>show(at+1),at+1>=pages.length))));
  }
  const messages={conflict:'其他窗口已修改本局文档，请刷新后再操作。',unsupported:'请更新并完整重启服务端 DSH 后刷新页面。',
    invalid:'请选择有效的 .docx，文件名不要含特殊符号。暂不支持加密、宏或超大文档。',upload:'上传未完成，请刷新确认。',
    damaged:'文档库损坏或不属于本局，已停止写入。',preview:'无法预览，请下载原件。',space:'服务器空间不足，请先清理空间。',
    permission:'服务器没有读写文档的权限。',size:'最多 100 份，每份 4 MB，本局合计 16 MB。',verify:'写入结果未确认，请刷新核对。'};
  return function DocumentShelf({request,ask}) {
    const [shelf,setShelf]=React.useState(null),[reader,setReader]=React.useState(null);
    const [busy,setBusy]=React.useState(''),[error,setError]=React.useState(''),[notice,setNotice]=React.useState('');
    const picker=React.useRef(null), active=React.useRef(false), lock=React.useRef(false);
    async function rpc(method,args) {
      let r;
      try {r=await request(method,args);}
      catch(e){if (/重启|模拟器已更新/.test(String(e?.message))) throw Error(messages.unsupported);}
      if (!active.current) throw Error('文档页已关闭');
      if (r?.ok===true) return r;
      throw Error(Object.hasOwn(messages,r?.reason)?messages[r.reason]:'未收到有效回执，请检查连接并刷新文档列表核对。');
    }
    async function run(label,fn) {
      if (lock.current) return;
      lock.current=true;setBusy(label);setNotice('');setError('');
      try {await fn();} catch(e) {if (active.current) setError(e.message||'文档操作未完成，请刷新。');}
      finally {lock.current=false;if (active.current) setBusy('');}
    }
    function accept(r,text) {
      if (!r.version || !Array.isArray(r.items)) throw Error('未能核对目录，请刷新确认。');
      setShelf(r);setNotice(text);
    }
    const refresh=()=>run('读取目录…',async()=>accept(await rpc('docShelfList',{}),''));
    React.useEffect(()=>{active.current=true;refresh();return ()=>{active.current=false;};},[]);
    function upload(file) {
      if (!file) return;
      return run('准备导入…',async()=>{
        if (!/\.docx$/i.test(file.name) || !file.size) throw Error(messages.invalid);
        if (file.size>4194304) throw Error(messages.size);
        const name=file.name, replace=shelf.items.some(x=>x.name===name);
        if (replace && !(await ask('替换本局文档「'+name+'」？原来的版本将不再保留。'))) return;
        if (!active.current) return;
        const bytes=new Uint8Array(await file.arrayBuffer()), step=36864, parts=Math.ceil(bytes.length/step);
        let token;
        for (let index=0;index<parts;index++) {
          if (!active.current) return;
          setBusy('导入中 '+(index+1)+' / '+parts);
          const data=btoa(String.fromCharCode(...bytes.subarray(index*step,(index+1)*step)));
          const r=await rpc('docShelfPut',{name,version:shelf.version,replace,index,parts,data,...(token?{token}:{})});
          if (index+1===parts) {accept(r,replace?'已替换同名文档。':'已导入，点击文件名阅读。');return;}
          if (!r.token || (token && token!==r.token) || r.next!==index+1) throw Error(messages.upload);
          token=r.token;
        }
      });
    }
    const remove=name=>run('等待确认…',async()=>{
      if (!await ask('从本局文档移除「'+name+'」？所有设备都将看不到它。不会删除电脑上的原件。') || !active.current) return;
      accept(await rpc('docShelfRemove',{name,version:shelf.version}),'已从本局移除。');
    });
    const read=(name,download=false)=>run('读取文档…',async()=>{
      const r=await rpc('docShelfRead',{name,version:shelf.version,download});
      if (!download) {
        const pages=wordPages(r.xml);
        if (!pages.length) throw Error(messages.preview);
        setReader({name,pages});return;
      }
      const binary=atob(r.data), bytes=Uint8Array.from(binary,c=>c.charCodeAt(0));
      const url=URL.createObjectURL(new Blob([bytes],{type:'application/vnd.openxmlformats-officedocument.wordprocessingml.document'}));
      const link=document.createElement('a');link.download=name;link.href=url;link.click();setTimeout(()=>URL.revokeObjectURL(url),5000);
    });
    const items=shelf?.items||[];
    return h('section',{className:'sim-card sim-docs','aria-label':'本局文档'},
      h('div',{className:'sim-doc-bar'},h('strong',null,'本局文档'),h('div',{className:'sim-doc-actions'},
        h('input',{ref:picker,type:'file',accept:'.docx',hidden:true,'aria-label':'选择 Word 文档',onChange:e=>{const file=e.target.files?.[0];e.target.value='';upload(file);}}),
        button('导入 Word',()=>picker.current?.click(),!shelf||!!busy,true),button('刷新',refresh,!!busy))),
      h('div',{className:'sim-doc-info'},'原件单独保存在服务器，只有同一局能看到。不进存档、快照或模型。换局或迁移前请下载原件。'),
      h('div',{className:'sim-doc-info'},'支持 .docx，每份最多 4 MB。',shelf?'已用 '+size(items.reduce((n,x)=>n+x.size,0))+' / 16 MB · '+items.length+' / 100 份。':''),
      error?h('div',{className:'sim-doc-error',role:'alert'},error):null,
      h('div',{role:'status','aria-live':'polite'},busy||notice),
      shelf&&!items.length?h('div',{className:'sim-doc-empty'},'还没有文档。可以导入一份时间线，在这里随时翻阅。'):null,
      items.map(item=>h('div',{className:'sim-doc-row',key:item.name},
        h('button',{type:'button',className:'sim-doc-title',disabled:!!busy,onClick:()=>read(item.name)},h('b',null,item.name),
          h('small',null,size(item.size)+' · '+new Date(item.at).toLocaleDateString())),
        h('div',{className:'sim-doc-actions'},button('阅读',()=>read(item.name),!!busy,true),button('下载原件',()=>read(item.name,true),!!busy),button('移除',()=>remove(item.name),!!busy)))),
      items.length?h('div',{className:'sim-doc-info'},'阅读时按屏宽重排文字和表格，宽表可左右滑动。图片、页眉页脚及复杂排版请查看原件。'):null,
      reader?h(Reader,{...reader,close:()=>setReader(null)}):null);
  };
}
