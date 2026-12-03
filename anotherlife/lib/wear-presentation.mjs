import { buildWearHistory, createWearHistoryStore } from './wear-history.mjs';

const wpText = value => String(value == null ? '' : value).trim();
const wpObject = value => value != null && typeof value === 'object' && !Array.isArray(value);

export function createWearPresentation(React, { buildHistory = buildWearHistory, historyStore = null } = {}) {
  const h = React.createElement, tabChoices = new Map(), comparisonCache = new Map(), sharedHistory = historyStore || createWearHistoryStore({ buildHistory });
  const css = '.sim-wear-slot-grid{display:grid;grid-template-columns:1fr 1fr;gap:7px 12px}.sim-wear-slot{display:grid;grid-template-columns:42px minmax(0,1fr);gap:7px;align-items:center;min-width:0}.sim-wear-slot-name{font-size:var(--sim-fs-1);color:var(--sim-t2);text-align:right}.sim-wear-slot-item{min-width:0}.sim-wear-slot-item>.sim-chip{display:flex;box-sizing:border-box;width:100%;min-width:0;margin:0;font-weight:550;border-left-width:4px}.sim-wear-slot-item .sim-chip-t{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.sim-wear-slot-item>.r-N{border-left-color:#a6adb3}.sim-wear-slot-item>.r-R{border-left-color:#5fa77a}.sim-wear-slot-item>.r-SR{border-left-color:#9b75c5}.sim-wear-slot-item>.r-SSR{border-left-color:#c49a45}.sim-wear-slot-item>.r-UR{border-left-color:#c477a9}.sim-wear-slot-empty>.sim-chip{border-style:dashed;background:transparent;box-shadow:none;color:var(--sim-t3)}.sim-intimate-wear{margin-top:14px;padding-top:11px;border-top:1px solid rgba(163,105,116,.18)}.sim-intimate-heading{display:flex;align-items:center;gap:8px;color:#9a626e;font-weight:700;margin-bottom:8px}.sim-intimate-tabs{display:flex;gap:5px;margin-left:auto}.sim-intimate-tab{border:1px solid rgba(163,105,116,.18);background:transparent;color:#8d6970;border-radius:99px;padding:3px 10px;cursor:pointer}.sim-intimate-tab.active{background:rgba(163,105,116,.11);border-color:rgba(163,105,116,.38);color:#874d5b}.sim-intimate-card{padding:11px 12px;border:1px solid rgba(163,105,116,.16);border-radius:10px;background:linear-gradient(145deg,rgba(163,105,116,.055),rgba(255,255,255,.02))}.sim-intimate-title{display:flex;align-items:center;justify-content:space-between;gap:8px;font-weight:650;color:#754b56}.sim-intimate-duration{font-size:var(--sim-fs-1);font-weight:400;color:var(--sim-t2)}.sim-intimate-scent{margin:8px 0;line-height:1.8;color:#704d56;white-space:pre-wrap}.sim-intimate-meter{display:grid;grid-template-columns:40px minmax(80px,1fr) 42px;gap:7px;align-items:center;margin:7px 0;font-size:var(--sim-fs-1);color:#94616c}.sim-intimate-track{height:5px;border-radius:99px;background:rgba(163,105,116,.12);overflow:hidden}.sim-intimate-fill{height:100%;border-radius:99px;background:linear-gradient(90deg,#d7a4ad,#a96e7c)}.sim-intimate-stains{display:flex;flex-direction:column;gap:6px;margin-top:8px}.sim-intimate-stain{padding-top:6px;border-top:1px dashed rgba(163,105,116,.16)}.sim-intimate-stain-head{display:flex;justify-content:space-between;gap:8px;font-size:var(--sim-fs-1);color:#8a5964}.sim-intimate-stain-desc{margin-top:3px;line-height:1.65;color:var(--sim-t2);font-size:var(--sim-fs-2)}.sim-intimate-linked{margin-top:10px;padding-top:8px;border-top:1px solid rgba(163,105,116,.18)}.sim-intimate-linked-title{margin-bottom:5px;color:#93616c;font-size:var(--sim-fs-1);font-weight:700}.sim-intimate-body-row{padding:6px 0;border-bottom:1px dashed rgba(163,105,116,.1)}.sim-intimate-body-row:last-child{border-bottom:0}.sim-intimate-body-head{display:flex;justify-content:space-between;gap:8px;color:#875966;font-size:var(--sim-fs-1);font-weight:650}.sim-intimate-body-text{margin-top:3px;line-height:1.7;color:var(--sim-t2);white-space:pre-wrap}.sim-intimate-history-toggle{margin-top:9px;padding:4px 0;border:0;background:transparent;color:#91616d;font-size:var(--sim-fs-1);cursor:pointer}.sim-intimate-history-toggle::before{content:"▸";margin-right:5px}.sim-intimate-history-toggle[aria-expanded=true]::before{content:"▾"}.sim-intimate-compare{margin-top:6px;padding:9px 10px;border-radius:8px;background:rgba(163,105,116,.045);border:1px dashed rgba(163,105,116,.18)}.sim-intimate-compare-head{display:flex;justify-content:space-between;gap:8px;margin-bottom:6px;color:#7d515c;font-weight:650}.sim-intimate-compare-head>span:first-child{padding:1px 6px;border-radius:99px;background:rgba(163,105,116,.1);font-size:10px}.sim-intimate-compare-row{display:grid;grid-template-columns:42px 1fr;gap:7px;margin:4px 0;line-height:1.65;color:var(--sim-t2)}.sim-intimate-compare-row b{color:#93616c}.sim-intimate-compare-scents{display:grid;grid-template-columns:1fr 1fr;gap:7px;margin-top:8px}.sim-intimate-compare-scents>div{padding:7px 8px;border-radius:7px;background:rgba(255,255,255,.28);line-height:1.7}.sim-intimate-compare-scents b{display:block;margin-bottom:3px;color:#93616c}.sim-intimate-compare-scents span{white-space:pre-wrap;color:var(--sim-t2)}.sim-intimate-compare-empty{color:var(--sim-t2);font-size:var(--sim-fs-2)}@media(max-width:640px){.sim-wear-slot-grid{grid-template-columns:1fr}.sim-wear-slot{grid-template-columns:38px minmax(0,1fr)}.sim-intimate-heading{flex-wrap:wrap}.sim-intimate-tabs{margin-left:0}.sim-intimate-tab{min-height:40px;min-width:56px}.sim-intimate-compare-scents{grid-template-columns:1fr}}';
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
  const LINK_PARTS = {
    内衣: ['胸', '乳'],
    内裤: ['腿根', '下腹', '私', '阴', '耻', '臀', '小穴'],
    袜子: ['脚', '足']
  };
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
  const wpNumber = value => value == null || value === '' || !Number.isFinite(Number(value)) ? null : Number(value);
  const compareText = (before, current) => {
    const oldText = wpText(before), newText = wpText(current);
    if (oldText === newText) return newText;
    return (oldText || '未记录') + ' → ' + (newText || '未记录');
  };
  function IntimatePanel({ actor, adult, gameId, profile, state }) {
    if (!adult) return null;
    const available = ['内衣', '内裤', '袜子'].filter(k => {
      const slot = actor?.穿着?.[k];
      return wpText(slot?.物品) || wpText(slot?.气味) || wpText(slot?.穿着时长) || wpText(slot?.状态) || stainsOf(slot).length;
    });
    const [picked, setPicked] = React.useState(null);
    const [compareOpen, setCompareOpen] = React.useState('');
    const [comparison, setComparison] = React.useState(null);
    if (!available.length) return null;
    const key = String(gameId || '') + ':' + String(actor?.actorId || actor?.姓名 || ''), saved = tabChoices.get(key);
    const active = picked && picked.serial === saved?.serial && available.includes(picked.slot) ? picked.slot : available.includes(saved?.slot) ? saved.slot : available[0];
    const slot = actor?.穿着?.[active] || {}, strength = Number(slot.气味强度), stains = stainsOf(slot), linked = linkedBody(actor, profile, active);
    const choose = value => { const choice = { slot: value, serial: (saved?.serial || 0) + 1 }; tabChoices.set(key, choice); setPicked(choice); };
    const revision = Number(state?._revision) || 0, compareKey = key + ':' + active + ':' + revision;
    const toggleComparison = () => {
      if (compareOpen === compareKey) { setCompareOpen(''); return; }
      setCompareOpen(compareKey);
      if (comparison?.key === compareKey) return;
      let event;
      if (comparisonCache.has(compareKey)) event = comparisonCache.get(compareKey);
      else {
        event = sharedHistory.get(state || {}, actor).events.find(item => item.slot === active) || null;
        comparisonCache.set(compareKey, event);
      }
      setComparison({ key: compareKey, event });
    };
    const historyEvent = compareOpen === compareKey && comparison?.key === compareKey ? comparison.event : undefined;
    const before = historyEvent?.before || {}, beforeStrength = wpNumber(before.气味强度), currentStrength = wpNumber(slot.气味强度);
    const beforeStains = wpObject(before.沾染) ? before.沾染 : {}, currentStains = wpObject(slot.沾染) ? slot.沾染 : {};
    const stainComparisons = historyEvent ? [...new Set([...Object.keys(beforeStains), ...Object.keys(currentStains)])].flatMap(kind => {
      const oldItem = beforeStains[kind] || {}, newItem = currentStains[kind] || {}, oldValue = wpNumber(oldItem.强度), newValue = wpNumber(newItem.强度);
      if (oldValue === newValue && wpText(oldItem.描述) === wpText(newItem.描述)) return [];
      return [{ kind, oldValue, newValue, oldText: wpText(oldItem.描述), newText: wpText(newItem.描述) }];
    }) : [];
    return h('section', { className: 'sim-intimate-wear', 'aria-label': '贴身气息' },
      h('div', { className: 'sim-intimate-heading' }, '♡ 贴身气息', h('div', { className: 'sim-intimate-tabs', role: 'tablist' }, available.map(k => h('button', { type: 'button', className: 'sim-intimate-tab' + (k === active ? ' active' : ''), role: 'tab', 'aria-selected': k === active, key: k, onClick: () => choose(k) }, k)))),
      h('div', { className: 'sim-intimate-card', role: 'tabpanel' },
        h('div', { className: 'sim-intimate-title' }, h('span', null, active + ' · ' + (wpText(slot.物品) || '未命名')), wpText(slot.穿着时长) ? h('span', { className: 'sim-intimate-duration' }, '已穿 ' + wpText(slot.穿着时长)) : null),
        wpText(slot.状态) && !/^(整洁|正常|干净|普通)$/.test(wpText(slot.状态)) ? h('div', { className: 'sim-intimate-duration' }, '状态：' + wpText(slot.状态)) : null,
        wpText(slot.气味) ? h('div', { className: 'sim-intimate-scent' }, wpText(slot.气味)) : null,
        Number.isFinite(strength) ? h('div', { className: 'sim-intimate-meter' }, h('span', null, '气味'), h('div', { className: 'sim-intimate-track' }, h('div', { className: 'sim-intimate-fill', style: { width: Math.max(0, Math.min(100, strength)) + '%' } })), h('span', null, Math.round(strength) + '/100')) : null,
        stains.length ? h('div', { className: 'sim-intimate-stains' }, stains.map(item => h('div', { className: 'sim-intimate-stain', key: item.kind },
          h('div', { className: 'sim-intimate-stain-head' }, h('span', null, item.kind), item.strength != null ? h('span', null, Math.round(item.strength) + '/100') : null),
          item.description ? h('div', { className: 'sim-intimate-stain-desc' }, item.description) : null,
          item.strength != null ? h('div', { className: 'sim-intimate-meter' }, h('span', null, '沾染'), h('div', { className: 'sim-intimate-track' }, h('div', { className: 'sim-intimate-fill', style: { width: item.strength + '%' } })), h('span', null, Math.round(item.strength) + '/100')) : null))) : null,
        h('button', { type: 'button', className: 'sim-intimate-history-toggle', 'aria-expanded': compareOpen === compareKey, onClick: toggleComparison }, '与上次相比'),
        compareOpen === compareKey ? h('div', { className: 'sim-intimate-compare' }, historyEvent ? h(React.Fragment, null,
          h('div', { className: 'sim-intimate-compare-head' }, h('span', null, historyEvent.kind === '变化' ? '同一件' : '已更换'), h('span', null, compareText(before.物品, slot.物品))),
          wpText(before.状态) !== wpText(slot.状态) ? h('div', { className: 'sim-intimate-compare-row' }, h('b', null, '状态'), h('span', null, compareText(before.状态, slot.状态))) : null,
          wpText(before.穿着时长) !== wpText(slot.穿着时长) ? h('div', { className: 'sim-intimate-compare-row' }, h('b', null, '穿着'), h('span', null, compareText(before.穿着时长, slot.穿着时长))) : null,
          beforeStrength !== currentStrength && (beforeStrength != null || currentStrength != null) ? h('div', { className: 'sim-intimate-compare-row' }, h('b', null, '气味'), h('span', null, (beforeStrength == null ? '未记录' : Math.round(beforeStrength)) + ' → ' + (currentStrength == null ? '未记录' : Math.round(currentStrength)))) : null,
          stainComparisons.map(item => h('div', { className: 'sim-intimate-compare-row', key: item.kind }, h('b', null, item.kind), h('span', null, (item.oldValue == null ? '未记录' : Math.round(item.oldValue)) + ' → ' + (item.newValue == null ? '未记录' : Math.round(item.newValue)), item.newText ? ' · ' + item.newText : item.oldText ? ' · ' + item.oldText : ''))),
          wpText(before.气味) !== wpText(slot.气味) ? h('div', { className: 'sim-intimate-compare-scents' },
            h('div', null, h('b', null, '之前'), h('span', null, wpText(before.气味) || '未记录')),
            h('div', null, h('b', null, '现在'), h('span', null, wpText(slot.气味) || '未记录'))) : null)
          : h('div', { className: 'sim-intimate-compare-empty' }, '还没有可对比的穿着记录。')) : null,
        linked.length ? h('div', { className: 'sim-intimate-linked' }, h('div', { className: 'sim-intimate-linked-title' }, '身体'), linked.map((item, index) => h('div', { className: 'sim-intimate-body-row', key: item.kind + ':' + item.part + ':' + index },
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
