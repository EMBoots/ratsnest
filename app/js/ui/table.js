// The cable list: every cable in one table, filterable, with the labels typed right in it, and a CSV for the label printer.
import { $, $$, download, esc, h } from '../core.js';
import { CABLE_TYPES } from '../catalog.js';
import { S, edit } from '../store.js';
import { devChip, devName, go, portLabel, swatch } from './bits.js';

let q = '', sort = 'label', only = '';
const row = (c) => ({ c, label: c.label || '', from: `${devName(c.a.d)} ${portLabel(c.a)}`, to: `${devName(c.b.d)} ${portLabel(c.b)}`, type: CABLE_TYPES[c.type] || '', vlan: c.vlan || '', note: c.note || '' });
function rows() {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  return S.site.cables.map(row)
    .filter(r => (only === 'nolabel' ? !r.label && r.c.type !== 'power' : only === 'power' ? r.c.type === 'power' : only === 'data' ? r.c.type !== 'power' : true))
    .filter(r => { const t = [r.label, r.from, r.to, r.type, r.vlan && 'vlan ' + r.vlan, r.note, r.c.color].join(' ').toLowerCase(); return words.every(w => t.includes(w)); })
    .sort((a, b) => (a[sort] === '') - (b[sort] === '') || String(a[sort]).localeCompare(String(b[sort]), undefined, { numeric: true }));
}
export function cablesTab(box) {
  if (!$('.ct', box)) {
    box.innerHTML = '';
    box.append(h(`<div class="ct"><h1>Cable list</h1><div class="ct-bar"><input class="field" type="search" placeholder="Filter: a label, device, VLAN…" aria-label="Filter cables"><select class="field" aria-label="Which cables"><option value="">All cables</option><option value="data">Data</option><option value="power">Power</option><option value="nolabel">Without a label</option></select><span class="faint" data-n></span><span class="spacer"></span><button type="button" class="btn">Download CSV</button></div><div class="tblw"></div></div>`));
    const inp = $('input', box), selEl = $('select', box);
    inp.value = q; selEl.value = only;
    inp.oninput = () => { q = inp.value; fill(box); };
    selEl.onchange = () => { only = selEl.value; fill(box); };
    $('.btn', box).onclick = () => {
      const cell = (v) => { v = String(v ?? ''); if (/^[=+\-@\t]/.test(v)) v = "'" + v; return /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v; };
      const all = rows();
      download(`${S.id}-cables.csv`, '\ufeff' + [['Label', 'From', 'From port', 'To', 'To port', 'Type', 'Colour', 'VLAN', 'Note'], ...all.map(({ c }) => [c.label, devName(c.a.d), portLabel(c.a), devName(c.b.d), portLabel(c.b), CABLE_TYPES[c.type], c.color, c.vlan, c.note])].map(r => r.map(cell).join(',')).join('\r\n'), 'text/csv');
    };
    const tw = $('.tblw', box);
    tw.addEventListener('click', e => { const k = e.target.closest('th button')?.dataset.s; if (k) { sort = k; fill(box); } });
    tw.addEventListener('change', e => { const id = e.target.dataset.label; if (id) edit(s => { s.cables.find(c => c.id === id).label = e.target.value.trim(); }); });
    tw.addEventListener('keydown', e => { if (e.key !== 'Enter' || !e.target.dataset.label) return; e.preventDefault(); const l = $$('[data-label]', tw), n = l[l.indexOf(e.target) + 1]?.dataset.label; e.target.blur(); if (n) $(`[data-label="${CSS.escape(n)}"]`, tw)?.focus(); });
  }
  fill(box);
}
function fill(box) {
  const tw = $('.tblw', box), list = rows(), at = document.activeElement?.dataset?.label;
  if (at && tw.contains(document.activeElement)) return;      // someone is typing in it; it redraws when they're done
  $('[data-n]', box).textContent = `${list.length} of ${S.site.cables.length}`;
  const th = (k, t) => `<th${sort === k ? ' aria-sort="ascending"' : ''}><button type="button" data-s="${k}">${t}</button></th>`;
  tw.innerHTML = !list.length ? `<div class="empty">${S.site.cables.length ? 'No cable matches that.' : 'No cables yet. Click a port in the 3D view and press C to connect it.'}</div>`
    : `<table class="tb wide"><thead><tr>${th('label', 'Label')}${th('from', 'From')}${th('to', 'To')}${th('type', 'Type')}${th('vlan', 'VLAN')}${th('note', 'Note')}</tr></thead><tbody>${list.map(({ c, type, vlan, note }) => `<tr${S.sel?.cable === c.id ? ' class="sel"' : ''}><td><span class="lbl"><button type="button" class="swb" ${go('cable', c.id)} title="Show this cable">${swatch(c)}</button><input data-label="${esc(c.id)}" value="${esc(c.label)}" placeholder="No label" aria-label="Label"${S.ro ? ' readonly' : ''}></span></td><td>${devChip(c.a.d, c.a.p)}</td><td>${devChip(c.b.d, c.b.p)}</td><td>${esc(type)}</td><td class="mono">${esc(vlan)}</td><td class="note">${esc(note)}</td></tr>`).join('')}</tbody></table>`;
}
