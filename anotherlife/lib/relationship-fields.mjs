// 只认关系字段和旧版生成的档位前缀；不搜索、重写台词或玩家自由文本。
const retiredMetrics = new Set(['好感度','好感','好感值','好感度数值','亲密度','好感度(%)','信任度','信任','信任值','信任度数值','信赖度','欲望','欲望度','欲望值','欲望数值','情欲','关系数值']);
export const retiredMetric = key => retiredMetrics.has(key);
const tier = /^\s*好感度?\s*[:：]?\s*(?:[强中弱无]|\d{1,3}%?)[ \t·•,，、|/]+信任度?\s*[:：]?\s*(?:[强中弱无]|\d{1,3}%?)(?:[ \t·•,，、|/]+欲望度?\s*[:：]?\s*(?:[强中弱无]|\d{1,3}%?))?[ \t]*(?:$|[—–]{1,2}|--|[;；。\n])\s*/u;
const oneTier = /^\s*(?:好感|信任|欲望)度?\s*[:：]?\s*(?:[强中弱无]|\d{1,3}%?)\s*$/u;
export const relationDetail = value => typeof value !== 'string' ? value : oneTier.test(value) ? '' : value.replace(tier,'');
export const relationshipLists = ['relationships','人物关系','私人关系','chars','npcs','角色'];
export const gradeFields = ['当前状况','当前关系','当前状态','关系','与主角关系'];
export function withoutMetrics(row) {
  if (!row || typeof row !== 'object' || Array.isArray(row)) return row;
  const out = {...row};
  for (const k of retiredMetrics) {
    if (!Object.hasOwn(out,k)) continue;
    const v = out[k];
    // 少量旧档把“中 · 信任 强 · 欲望 无”整体存在好感键里。只剥量表，保留实质文字。
    if (typeof v==='string' && k!=='关系数值') {
      const line = k==='好感' || k==='好感度' ? '好感 '+v : '';
      const detail = line && tier.test(line) ? relationDetail(line) : relationDetail(v);
      if (detail.trim() && !/^(?:[强中弱无高低]|极高|极低|一般|轻微|很强|很弱|很高|很低|[-+]?[\d.]+(?:\s*\/\s*100|[%％])?)$/.test(detail.trim())) {
        out[k] = detail;
        continue;
      }
    }
    delete out[k];
  }
  for (const key of gradeFields) if (typeof out[key] === 'string' && out[key]) {
    const detail = relationDetail(out[key]);
    if (detail) out[key] = detail;
    else delete out[key];
  }
  for (const key of relationshipLists) if (Array.isArray(out[key])) out[key] = out[key].map(withoutMetrics);
  return out;
}
