// Find anything: devices (also by IP, MAC or serial), pages by their text, cables by label, racks, rooms and commands.
import { $, $$, KIND_ICON, esc, h, ic } from '../core.js';
import { CABLE_TYPES } from '../catalog.js';
import { S } from '../store.js';
import { cableName, go } from './bits.js';

let commands = () => [], box = null;
export const setCommands = (fn) => { commands = fn; };
export function openSearch() {
  if (box) return;
  box = h('<div class="find"><div class="find-c" role="dialog" aria-label="Search"><input type="text" placeholder="A device, IP address, cable label, page or command" aria-label="Search" spellcheck="false" autocomplete="off"><div class="find-r"></div></div></div>');
  document.body.append(box);
  const inp = $('input', box), out = $('.find-r', box);
  let i = 0;
  const draw = () => { i = 0; out.innerHTML = results(inp.value); mark(); };
  const mark = () => $$('.fr', out).forEach((x, k) => { x.classList.toggle('kb', k === i); if (k === i) x.scrollIntoView({ block: 'nearest' }); });
  inp.oninput = draw;
  box.addEventListener('keydown', e => {
    const n = $$('.fr', out).length;
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeSearch(); }
    if (n && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) { e.preventDefault(); i = (i + (e.key === 'ArrowDown' ? 1 : -1) + n) % n; mark(); }
    if (e.key === 'Enter') { e.preventDefault(); $$('.fr', out)[i]?.click(); }
  });
  box.addEventListener('pointerdown', e => { if (e.target === box) closeSearch(); });
  // runs before the page-wide click handler (which follows data-go), so the panel is out of the way
  box.addEventListener('click', e => { const r = e.target.closest('.fr'); if (!r) return; const c = r.dataset.cmd; setTimeout(closeSearch, 0); if (c) setTimeout(commands()[c].run, 0); });
  draw();
  inp.focus();
}
export function closeSearch() { box?.remove(); box = null; }

function results(text) {
  const q = text.trim().toLowerCase(), words = q.split(/\s+/).filter(Boolean), ix = S.ix, found = [];
  const score = (name, more = '') => {
    const n = (name || '').toLowerCase(), all = n + ' ' + more.toLowerCase();
    if (!words.every(w => all.includes(w))) return 0;
    return n === q ? 100 : n.startsWith(q) ? 80 : n.split(/[\s-]+/).some(w => w.startsWith(words[0])) ? 60 : n.includes(q) ? 50 : 20;
  };
  const add = (group, s, icon, name, sub, attrs) => { if (s) found.push({ group, s, icon, name, sub, attrs }); };
  if (q) {
    for (const d of S.site.devices) { const m = ix.model.get(d.id); add('Devices', score(d.name, [d.ip, d.mac, d.serial, m.name, d.note].join(' ')), KIND_ICON[m.kind], d.name, [m.name, d.ip, d.rack ? `${ix.rack.get(d.rack)?.name} U${d.u}` : ''].filter(Boolean).join(', '), go('dev', d.id)); }
    for (const p of S.site.pages) {
      const plain = p.body.replace(/\[\[[^\]|]*\|([^\]]*)\]\]|\{\{[^}|]*\|([^}]*)\}\}/g, '$1$2').replace(/[#>*`|_~]|\[[ x!\w]*\]/g, ' ').replace(/\s+/g, ' '), at = plain.toLowerCase().indexOf(words[0]);
      add('Pages', score(p.title, plain), 'page', p.title || 'Untitled', at < 0 ? '' : (at > 30 ? '…' : '') + plain.slice(Math.max(0, at - 30), at + 70), go('pg', p.id));
    }
    for (const c of S.site.cables) if (c.label) add('Cables', score(c.label, [c.note, c.color].join(' ')), 'cable', c.label, `${cableName({ ...c, label: '' })}, ${CABLE_TYPES[c.type]}`, go('cable', c.id));
    for (const r of S.site.racks) add('Racks and rooms', score(r.name), 'rack', r.name, `${r.u}U`, go('rack', r.id));
    for (const r of S.site.rooms) add('Racks and rooms', score(r.name), 'room', r.name, '', go('room', r.id));
  } else for (const p of [...S.site.pages].sort((a, b) => b.updated.localeCompare(a.updated)).slice(0, 5)) add('Changed lately', 1, 'page', p.title || 'Untitled', '', go('pg', p.id));
  commands().forEach((c, i) => add('Commands', q ? score(c.label, c.words || '') : 1, c.icon || 'box', c.label, c.sc || '', `data-cmd="${i}"`));
  if (!found.length) return `<div class="empty">Nothing matches “${esc(text.trim())}”.</div>`;
  const groups = {};
  for (const x of found.sort((a, b) => b.s - a.s)) (groups[x.group] ||= []).push(x);
  return Object.entries(groups).sort((a, b) => b[1][0].s - a[1][0].s).map(([g, xs]) => `<div class="grp-h">${g}</div>${xs.slice(0, q ? 7 : 20).map(x => `<button type="button" tabindex="-1" class="fr" ${x.attrs}>${ic(x.icon)}<span>${esc(x.name)}</span><small>${esc(x.sub)}</small></button>`).join('')}`).join('');
}
