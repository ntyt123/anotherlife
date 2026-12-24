// 作为结算元数据，不写入人物字段，也不凭出场名单建人。缺省与明确无人不同。
export const SCENE_RULE = 'sceneNpcs：本轮正文实际参与当下场景的全部NPC档案姓名数组（含真实分镜、实时对话，不含主角；无人写[]）。回忆、转述、仅被提起、物名与姓名碰巧重合都不算出场。不要填写最近出场轮次。';
export const SCENE_SCHEMA = {type:'array',items:{type:'string'},description:SCENE_RULE};

// 旧回复和送出主结算前的文本召回：只排除明确的同形物名，逐处检查，不能整段屏蔽。
export function nameMention(body, name) {
  if (!name) return false;
  const text = String(body || '');
  if (!/^[大小][圆方]$/u.test(name)) return text.includes(name);
  for (let i=text.indexOf(name); i>=0; i=text.indexOf(name,i+name.length)) {
    const tail = text.slice(i+name.length,i+name.length+5);
    if (!/^(?:桌|凳|椅|圈|球|镜|盘|领|脸(?!红|色|上|一|颊)|点(?!头|了点头|点头))/.test(tail)) return true;
  }
  return false;
}

export function sceneNames(state, body, submitted) {
  const counts = new Map();
  for (const actor of state.npcs || []) {
    const name = String(actor?.姓名 || actor?.名字 || '').trim();
    if (name) counts.set(name, (counts.get(name) || 0) + 1);
  }
  const names = new Set();
  const valid = Array.isArray(submitted) && submitted.every(x=>typeof x==='string' && x.trim());
  if (valid) {
    for (const raw of submitted) {
      const name = raw.trim();
      if (counts.get(name) === 1 && (!String(body || '').includes(name) || nameMention(body,name))) names.add(name);
    }
    if (!submitted.length || names.size) return names;
  }
  for (const [name,count] of counts) if (count===1 && name.length>=2 && nameMention(body,name)) names.add(name);
  return names;
}
