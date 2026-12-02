import { createViewFolds } from './view-folds.js';

export function createIntimacyPanel(React, { intimacyEnabled, intimacySummary, foldProps = createViewFolds() }) {
  const h = React.createElement;
  const css = [
    '.sim-intimacy-panel{margin:16px 0;border:1px solid rgba(154,91,74,.3);border-radius:16px;overflow:hidden;background:linear-gradient(145deg,rgba(154,91,74,.08),rgba(255,255,255,.03))}',
    '.sim-intimacy-panel>summary,.sim-intimacy-card>summary,.sim-intimacy-event>summary{display:flex;align-items:center;gap:10px;cursor:pointer;list-style:none}',
    '.sim-intimacy-panel>summary::-webkit-details-marker,.sim-intimacy-card>summary::-webkit-details-marker,.sim-intimacy-event>summary::-webkit-details-marker{display:none}',
    '.sim-intimacy-panel>summary:before,.sim-intimacy-card>summary:before,.sim-intimacy-event>summary:before{content:"▸";opacity:.55}',
    '.sim-intimacy-panel[open]>summary:before,.sim-intimacy-card[open]>summary:before,.sim-intimacy-event[open]>summary:before{transform:rotate(90deg)}',
    '.sim-intimacy-head{padding:16px 18px;font-weight:800;font-size:var(--sim-fs-4,17px);background:linear-gradient(90deg,rgba(139,76,60,.16),transparent)}',
    '.sim-intimacy-content{padding:14px 18px 18px}',
    '.sim-intimacy-stats{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px;margin-bottom:14px}',
    '.sim-intimacy-stat{padding:10px 12px;border:1px solid rgba(154,91,74,.25);border-radius:10px;background:rgba(255,255,255,.3)}',
    '.sim-intimacy-stat b{display:block;font-size:20px;color:#8b4c3c}.sim-intimacy-stat span{font-size:12px;opacity:.68}',
    '.sim-intimacy-heat{padding:12px;border-radius:10px;background:rgba(139,76,60,.07);margin-bottom:14px}',
    '.sim-intimacy-bar{display:grid;grid-template-columns:minmax(5em,12em) 1fr 3em;gap:8px;align-items:center;margin:6px 0;font-size:12px}',
    '.sim-intimacy-matrix{width:100%;border-spacing:4px;font-size:12px}.sim-intimacy-matrix th{font-weight:600;opacity:.7;text-align:left;padding:5px 7px;white-space:nowrap}.sim-intimacy-matrix td{min-width:48px;height:30px;padding:5px 7px;border-radius:6px;text-align:center;transition:transform .12s}.sim-intimacy-matrix td:hover{transform:scale(1.04)}.sim-intimacy-matrix-name{max-width:12em;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;text-align:left!important;background:transparent!important}',
    '.sim-intimacy-bar-track{height:7px;border-radius:8px;background:rgba(139,76,60,.12);overflow:hidden}.sim-intimacy-bar-fill{height:100%;border-radius:8px;background:linear-gradient(90deg,#a66a58,#7b3048)}',
    '.sim-intimacy-card{border:1px solid rgba(154,91,74,.25);border-radius:12px;overflow:hidden;margin:0 0 12px;background:rgba(255,255,255,.18)}.sim-intimacy-card>summary{padding:14px 16px}',
    '.sim-intimacy-name{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:16px;font-weight:800}.sim-intimacy-count{margin-left:auto;color:#8b4c3c;white-space:nowrap;font-size:12px}',
    '.sim-intimacy-profile{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;padding:0 14px 12px}.sim-intimacy-mini{padding:9px 10px;border-radius:9px;background:rgba(139,76,60,.07);font-size:12px;line-height:1.7}.sim-intimacy-mini strong{display:block;font-size:11px;opacity:.62}',
    '.sim-intimacy-chips{display:flex;flex-wrap:wrap;gap:5px;margin-top:4px}.sim-intimacy-chip{display:inline-block;border:1px solid rgba(154,91,74,.3);border-radius:999px;padding:2px 8px;font-size:12px}',
    '.sim-intimacy-current{margin:0 14px 12px;padding:10px;border-left:3px solid #9a5b4a;background:rgba(154,91,74,.08);font-size:12px;line-height:1.75}.sim-intimacy-current-title{font-weight:700;color:#8b4c3c}',
    '.sim-intimacy-event{margin:0 12px 10px;border-top:1px solid rgba(154,91,74,.18)}.sim-intimacy-event>summary{padding:10px 4px;font-size:12px}.sim-intimacy-event-title{flex:1;min-width:0}.sim-intimacy-event-place{opacity:.68;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:45%}',
    '.sim-intimacy-event-body{padding:0 4px 12px;font-size:13px;line-height:1.8}.sim-intimacy-line{display:flex;gap:8px;margin:3px 0}.sim-intimacy-line b{min-width:5em;color:#8b4c3c}.sim-intimacy-empty{opacity:.62;margin:6px 0;text-indent:0}',
    '.sim-intimacy-intimates{margin:12px 0 4px;padding:12px;border:1px solid rgba(123,48,72,.2);border-radius:12px;background:linear-gradient(135deg,rgba(123,48,72,.09),rgba(255,255,255,.14))}.sim-intimacy-intimates-title{font-weight:800;color:#7b3048;margin-bottom:9px}.sim-intimacy-intimates-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:9px}.sim-intimacy-intimate{padding:10px 12px;border-radius:9px;background:rgba(255,255,255,.42);border:1px solid rgba(154,91,74,.16)}.sim-intimacy-intimate-head{font-weight:700;color:#713e36;margin-bottom:5px}.sim-intimacy-intimate-kind{font-size:11px;border:1px solid rgba(123,48,72,.24);border-radius:999px;padding:1px 7px;margin-left:7px;font-weight:500}.sim-intimacy-intimate-line{margin:4px 0;line-height:1.7}.sim-intimacy-intimate-line b{font-weight:600;color:#8b4c3c;margin-right:7px}@media(max-width:640px){.sim-intimacy-intimates-grid{grid-template-columns:1fr}}',
    '@media(max-width:640px){.sim-intimacy-content{padding:10px}.sim-intimacy-stats{grid-template-columns:repeat(2,minmax(0,1fr))}.sim-intimacy-profile{grid-template-columns:1fr}.sim-intimacy-bar{grid-template-columns:6em 1fr 2em}.sim-intimacy-event-place{max-width:42%}}'
  ].join('');
  const text = v => typeof v === 'string' ? v.trim() : v == null ? '' : String(v);
  const list = v => Array.isArray(v) ? v : [];
  const acts = partner => list(partner?.acts).map(a => text(a?.type) + (a?.countKnown ? ' ' + a.count + '次' : ' · 次数未明确'));
  const eventMeta = (event,key,label) => { const value = text(event?.[key] || event?.snapshot?.[key]); return value ? h('div',{className:'sim-intimacy-line',key:key},h('b',null,label),h('span',null,value)) : null; };
  const intimateLine = (label,value) => text(value) ? h('div',{className:'sim-intimacy-intimate-line'},h('b',null,label),text(value)) : null;
  const intimateArchive = event => {
    const garments = list(event?.snapshot?.garments), fluids = list(event?.snapshot?.fluids);
    if (!garments.length && !fluids.length) return null;
    return h('section',{className:'sim-intimacy-intimates','aria-label':'贴身衣物与体液档案'},
      h('div',{className:'sim-intimacy-intimates-title'},'贴身衣物与体液'),
      h('div',{className:'sim-intimacy-intimates-grid'},
        garments.map((item,index) => h('article',{className:'sim-intimacy-intimate',key:'garment:'+index},
          h('div',{className:'sim-intimacy-intimate-head'},[text(item.actor),text(item.item) || text(item.slot)].filter(Boolean).join(' · '),text(item.slot) ? h('span',{className:'sim-intimacy-intimate-kind'},text(item.slot)) : null),
          intimateLine('穿着',item.wearTime), intimateLine('状态',item.condition), intimateLine('气味',item.scent),
          intimateLine('沾染',item.stains), intimateLine('处置',item.handling), intimateLine('收存',item.keptBy))),
        fluids.map((item,index) => h('article',{className:'sim-intimacy-intimate',key:'fluid:'+index},
          h('div',{className:'sim-intimacy-intimate-head'},[text(item.actor),text(item.type)].filter(Boolean).join(' · '),h('span',{className:'sim-intimacy-intimate-kind'},'体液')),
          intimateLine('位置',item.location), intimateLine('状态',item.state)))
      ));
  };
  return function IntimacyPanel({ state, gameId }) {
    if (state?.phase !== 'play' || !intimacyEnabled(state)) return null;
    const data = intimacySummary(state), scope = state.gameId || gameId || '';
    const events = list(state?.protagonist?.intimacyHistory?.events).slice().sort((a,b) => Number(b?.lastSeq || b?.sourceSeq || 0) - Number(a?.lastSeq || a?.sourceSeq || 0));
    const totalActs = data.partners.reduce((n,p) => n + Object.values(p.acts || {}).reduce((x,v) => x + Number(v || 0), 0), 0);
    const places = new Set(events.map(e => text(e.location)).filter(Boolean));
    const actTotals = {};
    data.partners.forEach(p => Object.entries(p.acts || {}).forEach(([k,v]) => { actTotals[k] = (actTotals[k] || 0) + Number(v || 0); }));
    const heat = Object.entries(actTotals).sort((a,b) => b[1] - a[1]).slice(0,8), maxHeat = heat[0]?.[1] || 1;
    const matrixActs = Object.keys(actTotals).sort((a,b) => (actTotals[b] || 0) - (actTotals[a] || 0)), matrixMax = Math.max(1, ...data.partners.flatMap(p => Object.values(p.acts || {}).map(Number)));
    return h('details',{className:'sim-intimacy-panel','aria-label':'成人亲密档案',key:'intimacy:'+scope,...foldProps(scope,'intimacy',true)},
      h('summary',{className:'sim-intimacy-head'},'私密亲密档案'),h('style',null,css),h('div',{className:'sim-intimacy-content'},
        h('div',{className:'sim-intimacy-stats'},
          h('div',{className:'sim-intimacy-stat'},h('b',null,String(data.sessions)),h('span',null,'已记录场次')),
          h('div',{className:'sim-intimacy-stat'},h('b',null,String(data.partnerCount)),h('span',null,'亲密对象')),
          h('div',{className:'sim-intimacy-stat'},h('b',null,String(totalActs)),h('span',null,'明确行为次数')),
          h('div',{className:'sim-intimacy-stat'},h('b',null,String(places.size)),h('span',null,'记录地点'))),
        matrixActs.length ? h('div',{className:'sim-intimacy-heat'},
          h('div',{className:'sim-intimacy-bar-title'},'行为热力图 · 对象 × 行为 · 颜色越深次数越多'),
          h('div',{style:{overflowX:'auto'}},
            h('table',{className:'sim-intimacy-matrix'},
              h('thead',null,
                h('tr',null,h('th',null,'对象'),matrixActs.map(type => h('th',{key:type},type)))
              ),
              h('tbody',null,data.partners.map(partner =>
                h('tr',{key:partner.id},
                  h('th',{className:'sim-intimacy-matrix-name',title:partner.name},partner.name || '未命名对象'),
                  matrixActs.map(type => {
                    const count=Number(partner.acts?.[type] || 0), ratio=count/matrixMax;
                    return h('td',{key:type,title:partner.name+' · '+type+'：'+count+'次',style:{background:'rgba(123,48,72,'+(count ? .14 + ratio*.82 : .04)+')',color:ratio>.45?'#fff':'inherit'}},String(count));
                  })
                )
              ))
            )
          )
        ) : null,
        data.partners.length ? data.partners.map((partner,index) => {
          const records = list(partner.records).slice().sort((a,b) => Number(b?.lastSeq || b?.sourceSeq || 0) - Number(a?.lastSeq || a?.sourceSeq || 0));
          return h('details',{className:'sim-intimacy-card',key:partner.id,...foldProps(scope,'intimacy:partner:'+partner.id,index===0)},
            h('summary',null,h('span',{className:'sim-intimacy-name',title:partner.name},partner.name || '未命名对象'),h('span',{className:'sim-intimacy-count'},'共'+partner.sessions+'次')),
            h('div',{className:'sim-intimacy-profile'},
              h('div',{className:'sim-intimacy-mini'},h('strong',null,'关系记录'),h('div',null,'首次：'+(partner.first || '未记录')),h('div',null,'最近：'+(partner.last || '未记录'))),
              h('div',{className:'sim-intimacy-mini'},h('strong',null,'已确认行为'),h('div',{className:'sim-intimacy-chips'},Object.entries(partner.acts || {}).map(([type,count]) => h('span',{className:'sim-intimacy-chip',key:type},type+' '+count+'次'))))),
            records.map(event => {
              const when = text(event.time) && text(event.lastTime) && event.time !== event.lastTime ? text(event.time) + ' 至 ' + text(event.lastTime) : text(event.time || event.lastTime) || '时间未记录';
              const own = list(event.partners).find(p => p.id === partner.id);
              return h('details', {className:'sim-intimacy-event', key:event.id},
                h('summary', null, h('span', {className:'sim-intimacy-event-title'}, when), h('span', {className:'sim-intimacy-event-place'}, text(event.location) || '地点未记录')),
                h('div', {className:'sim-intimacy-event-body'},
                  h('div', {className:'sim-intimacy-line'}, h('b', null, '已确认'), h('span', null, acts(own).join('、') || '行为次数未明确')),
                  eventMeta(event, 'initiative', '主动方'), eventMeta(event, 'aftercare', '事后状态'),
                  eventMeta(event, 'trace', '痕迹'), eventMeta(event, 'clothing', '当时衣着'),
                  eventMeta(event, 'scent', '气味'), eventMeta(event, 'detail', '私密记录'),
                  intimateArchive(event),
                  (!event.initiative && !event.aftercare && !event.trace && !event.clothing && !event.scent && !event.detail && !event.snapshot)
                    ? h('div', {className:'sim-intimacy-empty'}, '旧存档未保存这些快照，不补写历史。') : null
                )
              );
            })
          );
        }) : h('p',{className:'sim-intimacy-empty'},'还没有已确认的亲密记录。')));
  };
}
