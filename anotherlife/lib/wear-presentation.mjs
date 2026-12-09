const wpText = value => String(value == null ? '' : value).trim();
const wpObject = value => value != null && typeof value === 'object' && !Array.isArray(value);

export function createWearPresentation(React) {
  const h = React.createElement, tabChoices = new Map();
  const css = '.sim-wear-slot-grid{display:grid;grid-template-columns:1fr 1fr;gap:7px 12px}.sim-wear-slot{display:grid;grid-template-columns:42px minmax(0,1fr);gap:7px;align-items:center;min-width:0}.sim-wear-slot-name{font-size:var(--sim-fs-1);color:var(--sim-t2);text-align:right}.sim-wear-slot-item{min-width:0}.sim-wear-slot-item>.sim-chip{display:flex;box-sizing:border-box;width:100%;min-width:0;margin:0;font-weight:550;border-left-width:4px}.sim-wear-slot-item .sim-chip-t{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.sim-wear-slot-item>.r-N{border-left-color:#a6adb3}.sim-wear-slot-item>.r-R{border-left-color:#5fa77a}.sim-wear-slot-item>.r-SR{border-left-color:#9b75c5}.sim-wear-slot-item>.r-SSR{border-left-color:#c49a45}.sim-wear-slot-item>.r-UR{border-left-color:#c477a9}.sim-wear-slot-empty>.sim-chip{border-style:dashed;background:transparent;box-shadow:none;color:var(--sim-t3)}.sim-intimate-wear{margin-top:16px}.sim-intimate-heading{display:flex;align-items:center;gap:8px;color:var(--sim-t);font-weight:700;margin-bottom:9px}.sim-intimate-heading-mark{width:3px;height:16px;border-radius:99px;background:linear-gradient(#c99da7,#a97683)}.sim-intimate-tabs{display:flex;gap:5px;margin-left:auto}.sim-intimate-tab{border:1px solid var(--sim-bd);background:transparent;color:var(--sim-t2);border-radius:99px;padding:4px 12px;cursor:pointer}.sim-intimate-tab.active{background:rgba(163,105,116,.1);border-color:rgba(163,105,116,.42);color:#874d5b}.sim-intimate-card{overflow:hidden;border:1px solid rgba(163,105,116,.2);border-radius:13px;background:linear-gradient(145deg,rgba(163,105,116,.065),rgba(255,255,255,.025));box-shadow:0 5px 18px rgba(85,55,60,.035)}.sim-intimate-title{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:12px 14px;font-weight:650;color:#754b56;border-bottom:1px solid rgba(163,105,116,.12)}.sim-intimate-rarity{font-size:10px;font-weight:700;padding:2px 7px;border:1px solid rgba(163,105,116,.2);border-radius:99px;color:#8e5d69}.sim-intimate-meta{display:flex;flex-wrap:wrap;gap:6px 14px;padding:9px 14px;color:var(--sim-t2);font-size:var(--sim-fs-1);background:rgba(255,255,255,.12)}.sim-intimate-detail-grid{display:grid;grid-template-columns:1fr 1fr;gap:10px;padding:12px 14px}.sim-intimate-detail{min-width:0;padding:10px 11px;border-radius:10px;background:rgba(255,255,255,.2);border:1px solid rgba(163,105,116,.09)}.sim-intimate-detail-label{display:block;margin-bottom:5px;color:#93616c;font-size:var(--sim-fs-1);font-weight:700}.sim-intimate-detail-text{color:var(--sim-t2);line-height:1.85;white-space:pre-wrap;overflow-wrap:anywhere}.sim-intimate-scent{color:#704d56}.sim-intimate-intro{margin:0 14px 11px;color:var(--sim-t2);font-size:var(--sim-fs-2);line-height:1.7}.sim-intimate-meter{display:grid;grid-template-columns:40px minmax(80px,1fr) 42px;gap:7px;align-items:center;margin:0 14px 12px;font-size:var(--sim-fs-1);color:#94616c}.sim-intimate-track{height:5px;border-radius:99px;background:rgba(163,105,116,.12);overflow:hidden}.sim-intimate-fill{height:100%;border-radius:99px;background:linear-gradient(90deg,#d7a4ad,#a96e7c)}.sim-intimate-stains{display:flex;flex-direction:column;gap:6px;margin:0 14px 12px}.sim-intimate-stain{padding:8px 10px;border-radius:9px;background:rgba(163,105,116,.05)}.sim-intimate-stain-head{display:flex;justify-content:space-between;gap:8px;font-size:var(--sim-fs-1);color:#8a5964}.sim-intimate-stain-desc{margin-top:3px;line-height:1.65;color:var(--sim-t2);font-size:var(--sim-fs-2)}.sim-intimate-linked{margin:0 14px 12px;padding-top:9px;border-top:1px solid rgba(163,105,116,.14)}.sim-intimate-linked-title{margin-bottom:5px;color:#93616c;font-size:var(--sim-fs-1);font-weight:700}.sim-intimate-body-row{padding:6px 0;border-bottom:1px dashed rgba(163,105,116,.1)}.sim-intimate-body-row:last-child{border-bottom:0}.sim-intimate-body-head{display:flex;justify-content:space-between;gap:8px;color:#875966;font-size:var(--sim-fs-1);font-weight:650}.sim-intimate-body-text{margin-top:3px;line-height:1.7;color:var(--sim-t2);white-space:pre-wrap}@media(max-width:640px){.sim-wear-slot-grid{grid-template-columns:1fr}.sim-wear-slot{grid-template-columns:38px minmax(0,1fr)}.sim-intimate-heading{flex-wrap:wrap}.sim-intimate-tabs{margin-left:0}.sim-intimate-tab{min-height:40px;min-width:56px}.sim-intimate-detail-grid{grid-template-columns:1fr}}';

  function Style() { return h('style', null, css); }
  function SlotGrid({ slots, wear, renderChip }) {
    return h(React.Fragment, null, h(Style), h('div', { className: 'sim-wear-slot-grid' }, slots.map(k => {
      const slot = typeof wear?.[k] === 'string' ? { 物品: wear[k] } : wear?.[k] || {}, empty = !wpText(slot.物品);
      return h('div', { className: 'sim-wear-slot' + (empty ? ' sim-wear-slot-empty' : ''), key: k },
        h('span', { className: 'sim-wear-slot-name' }, k),
        h('div', { className: 'sim-wear-slot-item' }, empty ? h('span', { className: 'sim-chip sim-chip-empty' }, h('span', { className: 'sim-chip-b' }, '未穿')) : renderChip(slot, k)));
    })));
  }
  const stainsOf = slot => Object.entries(wpObject(slot?.沾染) ? slot.沾染 : {}).flatMap(([kind, value]) => {
    const strength = Number(value?.强度), description = wpText(value?.描述);
    if (!description && !(strength > 0)) return [];
    return [{ kind, strength: Number.isFinite(strength) ? Math.max(0, Math.min(100, strength)) : null, description }];
  });
  const LINK_PARTS = { 内衣: ['胸', '乳'], 内裤: ['腿根', '下腹', '私', '阴', '耻', '臀', '小穴'], 袜子: ['脚', '足'] };
  const bodyText = value => {
    if (!wpObject(value)) return wpText(value);
    return ['描述', '状态', '气味', '痕迹', '余韵', '感觉', '反应'].flatMap(key => wpText(value[key]) ? [key + '：' + wpText(value[key])] : []).join('；');
  };
  const linkedBody = (actor, profile, active) => {
    const keywords = LINK_PARTS[active] || [], matches = part => keywords.some(keyword => wpText(part).includes(keyword)), rows = [], seen = new Set();
    const add = (kind, part, text, strength) => {
      const body = wpText(text), label = wpText(part); if (!label || (!body && !Number.isFinite(strength))) return;
      const key = kind + '|' + label + '|' + body; if (seen.has(key)) return; seen.add(key);
      rows.push({ kind, part: label, text: body, strength: Number.isFinite(strength) ? Math.max(0, Math.min(100, strength)) : null });
    };
    if (matches.length) {
      for (const [part, value] of Object.entries(wpObject(actor?.身体) ? actor.身体 : {})) if (matches(part)) add('身体', part, bodyText(value), null);
      for (const item of Array.isArray(profile?.sensitive) ? profile.sensitive : []) if (matches(item?.part)) add('敏感', item.part, item.reaction || item.known, item?.level == null || item?.level === '' ? NaN : Number(item.level));
      for (const item of Array.isArray(profile?.traces) ? profile.traces : []) if (matches(item?.part)) add('痕迹', item.part, item.text, item?.strength == null || item?.strength === '' ? NaN : Number(item.strength));
    }
    return rows;
  };
  function IntimatePanel({ actor, adult, gameId, profile }) {
    if (!adult) return null;
    const available = ['内衣', '内裤', '袜子'].filter(k => {
      const slot = actor?.穿着?.[k];
      return wpText(slot?.物品) || wpText(slot?.气味) || wpText(slot?.穿着时长) || wpText(slot?.状态) || stainsOf(slot).length;
    });
    const [picked, setPicked] = React.useState(null);
    if (!available.length) return null;
    const key = String(gameId || '') + ':' + String(actor?.actorId || actor?.姓名 || ''), saved = tabChoices.get(key);
    const active = picked && picked.serial === saved?.serial && available.includes(picked.slot) ? picked.slot : available.includes(saved?.slot) ? saved.slot : available[0];
    const slot = actor?.穿着?.[active] || {}, strength = Number(slot.气味强度), stains = stainsOf(slot), linked = linkedBody(actor, profile, active);
    const choose = value => { const choice = { slot: value, serial: (saved?.serial || 0) + 1 }; tabChoices.set(key, choice); setPicked(choice); };
    return h('section', { className: 'sim-intimate-wear', 'aria-label': '贴身状态与气息' },
      h('div', { className: 'sim-intimate-heading' }, h('span', { className: 'sim-intimate-heading-mark', 'aria-hidden': true }), '状态与气息', h('div', { className: 'sim-intimate-tabs', role: 'tablist' }, available.map(k => h('button', { type: 'button', className: 'sim-intimate-tab' + (k === active ? ' active' : ''), role: 'tab', 'aria-selected': k === active, key: k, onClick: () => choose(k) }, k)))),
      h('div', { className: 'sim-intimate-card', role: 'tabpanel' },
        h('div', { className: 'sim-intimate-title' }, h('span', null, active + ' · ' + (wpText(slot.物品) || '未命名')), wpText(slot.稀有度) ? h('span', { className: 'sim-intimate-rarity' }, wpText(slot.稀有度)) : null),
        h('div', { className: 'sim-intimate-meta' }, wpText(slot.材质) ? h('span', null, '材质 · ' + wpText(slot.材质)) : null, wpText(slot.穿着时长) ? h('span', null, '已穿 ' + wpText(slot.穿着时长)) : null),
        h('div', { className: 'sim-intimate-detail-grid' },
          h('section', { className: 'sim-intimate-detail' }, h('span', { className: 'sim-intimate-detail-label' }, '当前外观'), h('div', { className: 'sim-intimate-detail-text' }, wpText(slot.状态) || '当前没有外观记录。')),
          h('section', { className: 'sim-intimate-detail' }, h('span', { className: 'sim-intimate-detail-label' }, '气味'), h('div', { className: 'sim-intimate-detail-text sim-intimate-scent' }, wpText(slot.气味) || '当前没有气味记录。'))),
        wpText(slot.简介) ? h('div', { className: 'sim-intimate-intro' }, wpText(slot.简介)) : null,
        Number.isFinite(strength) ? h('div', { className: 'sim-intimate-meter' }, h('span', null, '气味'), h('div', { className: 'sim-intimate-track' }, h('div', { className: 'sim-intimate-fill', style: { width: Math.max(0, Math.min(100, strength)) + '%' } })), h('span', null, Math.round(strength) + '/100')) : null,
        stains.length ? h('div', { className: 'sim-intimate-stains' }, stains.map(item => h('div', { className: 'sim-intimate-stain', key: item.kind },
          h('div', { className: 'sim-intimate-stain-head' }, h('span', null, item.kind), item.strength != null ? h('span', null, Math.round(item.strength) + '/100') : null),
          item.description ? h('div', { className: 'sim-intimate-stain-desc' }, item.description) : null,
          item.strength != null ? h('div', { className: 'sim-intimate-meter' }, h('span', null, '沾染'), h('div', { className: 'sim-intimate-track' }, h('div', { className: 'sim-intimate-fill', style: { width: item.strength + '%' } })), h('span', null, Math.round(item.strength) + '/100')) : null))) : null,
        linked.length ? h('div', { className: 'sim-intimate-linked' }, h('div', { className: 'sim-intimate-linked-title' }, '当前身体'), linked.map((item, index) => h('div', { className: 'sim-intimate-body-row', key: item.kind + ':' + item.part + ':' + index },
          h('div', { className: 'sim-intimate-body-head' }, h('span', null, item.part + ' · ' + item.kind), item.strength != null ? h('span', null, Math.round(item.strength) + '/100') : null),
          item.text ? h('div', { className: 'sim-intimate-body-text' }, item.text) : null))) : null));
  }
  function selectIntimate(gameId, actor, slot) {
    if (!['内衣', '内裤', '袜子'].includes(slot)) return false;
    const key = String(gameId || '') + ':' + String(actor?.actorId || actor?.姓名 || ''), previous = tabChoices.get(key);
    tabChoices.set(key, { slot, serial: (previous?.serial || 0) + 1 }); return true;
  }
  return { SlotGrid, IntimatePanel, selectIntimate };
}
