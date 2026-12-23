// Pages: the editor with its title and breadcrumbs, live blocks and chips, history, templates, and the "This page" panel.
import { $, $$, I, KIND_ICON, dialog, emit, esc, h, ic, menu, on, toast, when } from '../core.js';
import { INFRA, portsOf } from '../catalog.js';
import { trust } from '../net.js';
import { S, api, kids, looking, newPage, pageOf, removePage, writePage } from '../store.js';
import { live, mdHtml, pageEditor } from '../editor.js';
import { view } from '../scene.js';
import { TRUST, cableName, connectionTable, devName, go, portKey, portLabel, portMap, rackDrawing } from './bits.js';
import { T, openTab } from './tabs.js';
import { cablesTab } from './table.js';

let ed = null, shown = null, reading = null;      // reading: the history entry on screen instead of the page

// ------------------------------------------------------------ what chips and live blocks show
live.chip = (kind, id, port) => {
  const ix = S.ix;
  if (kind === 'dev' || kind === 'port') { const d = ix.dev.get(id); if (!d) return null; const t = trust(d); return { name: d.name + (kind === 'port' ? ' ' + portLabel({ dev: id, port }) : ''), state: t === 'checked' ? '' : t, title: `${ix.model.get(id).name}. ${TRUST[t]}` }; }
  if (kind === 'rack') { const r = ix.rack.get(id); return r && { name: r.name, title: `${r.u}U rack` }; }
  if (kind === 'cable') { const c = ix.cable.get(id); return c && { name: cableName(c) }; }
  const p = pageOf(id);
  return p && { name: p.title || 'Untitled' };
};
live.block = (el, kind, id, label) => {
  const title = (k, t, name) => `<div class="nb-mh">${ic(k)}<button type="button" class="link" ${t}>${esc(name)}</button></div>`;
  const lost = `<p class="faint">${esc(label || 'This')} isn't on the map any more.</p>`;
  let html;
  if (kind === 'view') html = `<button type="button" class="btn" data-view="${esc(id)}">${ic('camera')}${esc(label || 'Show in 3D')}</button>`;
  else if (kind === 'rack') { const r = S.ix.rack.get(id); html = r ? title('rack', go('rack', id), r.name) + rackDrawing(id) : lost; }
  else { const d = S.ix.dev.get(id); html = !d ? lost : title(KIND_ICON[S.ix.model.get(id).kind], go('dev', id), d.name) + (kind === 'ports' ? portMap(id) + portKey : connectionTable(id)); }
  el.innerHTML = `<div class="nb-mb">${html}</div>`;
};
live.portsOf = (id) => portsOf(S.ix.model.get(id));
const clean = (s) => String(s).replace(/[[\]{}|]/g, '');
live.links = (q) => {
  const has = (s) => (s || '').toLowerCase().includes(q), out = [];
  const m = q.match(/^(.*\S)\s+(\S+)$/);
  for (const p of S.site.pages) if (has(p.title) && p.id !== shown) out.push({ icon: 'page', label: p.title || 'Untitled', hint: 'Page', ins: `[[pg:${p.id}|${clean(p.title)}]]` });
  const devs = S.site.devices.filter(d => has(d.name)).sort((a, b) => INFRA.has(S.ix.model.get(b.id).kind) - INFRA.has(S.ix.model.get(a.id).kind));
  for (const d of devs.slice(0, 8)) out.push({ icon: KIND_ICON[S.ix.model.get(d.id).kind], label: d.name, hint: S.ix.model.get(d.id).name, ins: `[[dev:${d.id}|${clean(d.name)}]]` });
  // "sw-core 3": a port of it
  if (m) for (const d of S.site.devices) if (d.name.toLowerCase().includes(m[1])) for (const c of live.portsOf(d.id).filter(p => p.id.startsWith(m[2]) || p.label.toLowerCase().includes(m[2])).slice(0, 4)) out.push({ icon: 'port', label: `${d.name} ${c.label}`, hint: 'Port', ins: `[[port:${d.id}:${c.id}|${clean(d.name + ' ' + c.label)}]]` });
  for (const r of S.site.racks) if (has(r.name)) out.push({ icon: 'rack', label: r.name, hint: 'Rack', ins: `[[rack:${r.id}|${clean(r.name)}]]` });
  for (const c of S.site.cables) if (q.length > 1 && has(c.label)) out.push({ icon: 'cable', label: c.label, hint: cableName({ ...c, label: '' }), ins: `[[cable:${c.id}|${clean(c.label)}]]` });
  if (q.trim() && !S.site.pages.some(p => p.title.toLowerCase() === q.trim())) out.push({ icon: 'plus', label: `New page “${q.trim()}”`, hint: 'Goes under this one', get ins() { const p = newPage({ title: q.trim()[0].toUpperCase() + q.trim().slice(1), parent: shown }); return `[[pg:${p.id}|${clean(p.title)}]]`; } });
  return out.slice(0, 14);
};
const choose = (title, list, make) => (insert) => {
  if (!list().length) return toast('There\'s nothing to pick from yet');
  const s = S.sel?.dev || S.sel?.rack;
  dialog(title, `<label class="f">Which one<select name="id">${list().map(d => `<option value="${esc(d.id)}"${d.id === s ? ' selected' : ''}>${esc(d.name)}</option>`).join('')}</select></label>`, [{ label: 'Cancel' }, { label: 'Put it in', primary: true, run: (f) => { const d = list().find(x => x.id === f.elements.id.value); ed.root.focus(); setTimeout(() => insert(`{{${make}:${d.id}|${clean(d.name)}}}`), 0); } }]);
};
const isInfra = (d) => INFRA.has(S.ix.model.get(d.id)?.kind);
const byName = (l) => [...l].sort((a, b) => isInfra(b) - isInfra(a) || a.name.localeCompare(b.name, undefined, { numeric: true }));
live.blocks = () => [
  { label: 'Port map', icon: 'port', hint: 'Live: every port of a device', words: 'ports switch live device faceplate', pick: choose('Port map', () => byName(S.site.devices), 'ports') },
  { label: 'Rack drawing', icon: 'rack', hint: 'Live: what\'s in a rack', words: 'rack elevation live', pick: choose('Rack drawing', () => byName(S.site.racks), 'rack') },
  { label: 'Connections', icon: 'cable', hint: 'Live: a device\'s cables', words: 'cables connections table live', pick: choose('Connections', () => byName(S.site.devices), 'cables') },
  { label: '3D view', icon: 'camera', hint: 'A button back to what you see in 3D now', words: 'camera bookmark view 3d', pick: (insert) => { if (view) insert(`{{view:${view.view().join(',')}|Show in 3D}}`); else toast('The 3D view isn\'t running'); } },
];
live.upload = async (file) => (await api('POST', '/api/files', file instanceof Blob ? file : new Blob([file]))).url;
const today = () => new Date().toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' });
export const TEMPLATES = [
  { name: 'Runbook', body: () => '> [!info]\n> Use this when: \n\n## Before you start\n- [ ] Tell people it\'s happening\n- [ ] Check who is on site\n\n## Steps\n1. \n\n## How you know it worked\n\n\n## If it goes wrong\n' },
  { name: 'Site visit', body: () => `**Date:** ${today()}\n**Who:** \n\n## Why\n\n## What was done\n- [ ] \n\n## Still to do\n- [ ] \n` },
  { name: 'Outage write-up', body: () => `**Started:** ${today()}, \n**Over:** \n**Who noticed:** \n\n## What people saw\n\n## What it was\n\n## What fixed it\n\n## So it doesn't happen again\n- [ ] \n` },
  { name: 'Change plan', body: () => '## What changes\n\n## What goes down, and for how long\nSelect the device in 3D and press P to see.\n\n## Steps\n1. \n\n## Way back\n1. \n' },
];
live.templates = () => TEMPLATES;

// ------------------------------------------------------------ the page on screen
export function initPages() {
  on('tabs', draw);
  on('site look', () => refreshBlocks());
  on('pages', () => { crumbs(); stamp(); });
  on('newpage', () => createPage());
  $('#doc').addEventListener('click', e => { const v = e.target.closest('[data-view]')?.dataset.view; if (v) { emit('show3d'); view?.setView(v.split(',').map(Number)); } });
}
export function createPage(o = {}) {
  if (looking()) return null;
  const p = newPage(o);
  openTab(p.id);
  $('.nb-title')?.focus();
  return p;
}
/** a page about a device, with its port map already in it */
export function pageFor(dev) {
  if (looking()) return;
  const d = S.ix.dev.get(dev);
  createPage({ title: d.name, body: `[[dev:${dev}|${clean(d.name)}]] is \n\n{{ports:${dev}|${clean(d.name)}}}\n\n## Good to know\n` });
  ed?.focus(false);
}
function draw() {
  const box = $('#doc'), t = T.mode === '3d' ? null : T.active;
  if (t === shown && t && t !== 'cables') return;
  ed?.flush();
  ed = null;
  reading = null;
  shown = t;
  box.innerHTML = '';
  box.scrollTop = 0;
  if (!t) return emit('page');
  if (t === 'cables') { cablesTab(box); return emit('page'); }
  drawPage();
  emit('page');
}
function drawPage() {
  const box = $('#doc'), p = pageOf(shown), old = reading && p.history.find(x => x.at === reading);
  box.innerHTML = '';
  const el = h(`<article class="nb-page"><div class="nb-top"><nav class="crumbs" aria-label="Where this page is"></nav><span class="spacer"></span><span class="nb-when"></span>
    <button type="button" class="hbtn" data-a="history" title="Earlier versions">${I.history}</button><button type="button" class="hbtn" data-a="more" title="More">${I.dots}</button></div>
    ${old ? `<div class="old-bar"><span>How it was ${esc(new Date(old.was || old.at).toLocaleString(undefined, { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }))}</span><span class="spacer"></span><button type="button" class="btn sm" data-a="now">Back to now</button>${S.ro ? '' : '<button type="button" class="btn sm primary" data-a="restore">Restore this version</button>'}</div>` : ''}
    <textarea class="nb-title" rows="1" placeholder="Untitled" aria-label="Page title"${old || S.ro ? ' readonly' : ''}></textarea></article>`);
  const title = $('.nb-title', el), id = p.id, fit = () => { title.style.height = 'auto'; title.style.height = title.scrollHeight + 'px'; };
  title.value = old ? old.title : p.title;
  title.oninput = () => { title.value = title.value.replace(/\n/g, ' '); fit(); writePage(id, { title: title.value.trim() }); };
  title.onkeydown = (e) => { if (e.key === 'Enter' || e.key === 'ArrowDown') { e.preventDefault(); ed?.focus(false); } };
  el.addEventListener('click', e => act(e.target.closest('[data-a]')?.dataset.a, e));
  box.append(el);
  fit();
  ed = pageEditor(el, { body: old ? old.body : p.body, editable: !old && !S.ro, onChange: (md) => writePage(id, { body: md }) });
  const sub = kids(id);
  if (!old && sub.length) el.append(h(`<section class="subpages"><h2>Pages under this one</h2>${sub.map(k => `<button type="button" ${go('pg', k.id)}>${ic('page')}<span>${esc(k.title || 'Untitled')}</span><small>${esc(when(k.updated))}</small></button>`).join('')}</section>`));
  if (!old && !p.body && !S.ro) el.append(templatePicker(id));
  crumbs();
  stamp();
}
function templatePicker(id) {
  const el = h(`<div class="tpl"><span>Start from</span>${TEMPLATES.map((t, i) => `<button type="button" class="btn sm" data-i="${i}">${esc(t.name)}</button>`).join('')}</div>`);
  el.onclick = (e) => { const b = e.target.closest('[data-i]'); if (!b) return; writePage(id, { body: TEMPLATES[b.dataset.i].body().trim() }); drawPage(); ed.focus(false); };
  return el;
}
function crumbs() {
  const el = $('.crumbs'), p = pageOf(shown);
  if (!el || !p) return;
  const up = [];
  for (let q = pageOf(p.parent); q && up.length < 8; q = pageOf(q.parent)) up.unshift(q);
  el.innerHTML = [`<span>${esc(S.site.name)}</span>`, ...up.map(q => `<button type="button" class="link" ${go('pg', q.id)}>${esc(q.title || 'Untitled')}</button>`)].join('<i>/</i>');
}
function stamp() { const el = $('.nb-when'), p = pageOf(shown); if (el && p) el.textContent = `Changed ${when(p.updated)}`; if (p?.body) $('.tpl')?.remove(); }
/** live blocks follow the map: redraw them (not the text round them) when the hardware changes */
function refreshBlocks() {
  if (shown === 'cables') return cablesTab($('#doc'));
  $$('#doc .nb-macro').forEach(el => { const b = $('.nb-mb', el); if (!b) return; const t = document.createElement('div'); live.block(t, el.dataset.kind, el.dataset.id, el.dataset.label); if (t.firstChild.innerHTML !== b.innerHTML) b.replaceWith(t.firstChild); });
  $$('#doc a.wl').forEach(a => { const n = live.chip(a.dataset.kind, a.dataset.id, a.dataset.port); a.classList.toggle('lost', !n); if (n) { const st = n.state ? `<i class="st ${n.state}"></i>` : ''; const want = st + esc(n.name); if (a.innerHTML !== want) a.innerHTML = want; } });
}
function act(a, e) {
  const p = pageOf(shown);
  if (!a || !p) return;
  if (a === 'now') { reading = null; return drawPage(); }
  if (a === 'restore') { const o = p.history.find(x => x.at === reading); reading = null; const now = new Date().toISOString(); p.history.unshift({ at: now, was: p.updated, title: p.title, body: p.body }); p.body = ''; writePage(p.id, { title: o.title, body: o.body }); drawPage(); return toast('Restored. What it replaced is in the history'); }
  const at = e.target.closest('button');
  if (a === 'history') {
    ed?.flush();
    if (!p.history?.length) return toast('No earlier versions yet');
    return menu(at, [{ head: 'Earlier versions' }, ...p.history.slice(0, 20).map(x => ({ label: new Date(x.was || x.at).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }), icon: 'clock', run: () => { reading = x.at; drawPage(); } }))]);
  }
  menu(at, pageMenu(p.id));
}
export function pageMenu(id) {
  const p = pageOf(id);
  return [
    { label: 'New page under this', icon: 'plus', run: () => createPage({ parent: id }) },
    { label: 'Duplicate', icon: 'copy', run: () => createPage({ title: p.title + ' (copy)', body: p.body, parent: p.parent }) },
    { label: 'Copy as Markdown', icon: 'md', run: async () => { ed?.flush(); try { await navigator.clipboard.writeText(`# ${p.title}\n\n${p.body}\n`); toast('Copied'); } catch { toast('The browser didn\'t allow copying'); } } },
    '-',
    { label: 'Delete', icon: 'trash', danger: true, run: () => removePage(id) },
  ];
}

// ------------------------------------------------------------ "This page" in the panel on the right
export function pagePanel() {
  const p = pageOf(shown);
  if (!p) return '<div class="empty">Open a page to see what it links to.</div>';
  const ids = new Map();
  for (const m of p.body.matchAll(/(?:\[\[|\{\{)(dev|port|rack|cable|ports|cables):([\w-]+)/g)) ids.set(m[2], m[1] === 'rack' ? 'rack' : m[1] === 'cable' ? 'cable' : 'dev');
  const things = [...ids].filter(([id, k]) => (k === 'rack' ? S.ix.rack : k === 'cable' ? S.ix.cable : S.ix.dev).has(id));
  const t = h(`<div>${mdHtml(p.body)}</div>`), heads = $$('h1, h2, h3', t).map(x => ({ t: x.textContent, l: +x.tagName[1] }));
  const boxes = $$('li.task, li:has(> input)', t), done = boxes.filter(x => $('input', x)?.checked).length;
  const back = S.site.pages.filter(q => q.body.includes(`[[pg:${p.id}|`) || q.body.includes(`[[pg:${p.id}]]`));
  return `<div class="pp"><h3>${esc(p.title || 'Untitled')}</h3><p class="faint">Changed ${esc(when(p.updated))}${boxes.length ? `. ${done} of ${boxes.length} to-dos done` : ''}</p>
    ${heads.length ? `<h4>On this page</h4><div class="toc">${heads.map((x, i) => `<button type="button" class="link" style="padding-left:${(x.l - 1) * 10}px" data-head="${i}">${esc(x.t)}</button>`).join('')}</div>` : ''}
    <h4>On the map</h4>${things.length ? `<div class="rows">${things.map(([id, k]) => `<button type="button" class="row" ${go(k, id)}>${ic(k === 'rack' ? 'rack' : k === 'cable' ? 'cable' : KIND_ICON[S.ix.model.get(id).kind])}<span>${esc(k === 'rack' ? S.ix.rack.get(id).name : k === 'cable' ? cableName(S.ix.cable.get(id)) : devName(id))}</span>${k === 'dev' && trust(S.ix.dev.get(id)) !== 'checked' ? `<i class="st ${trust(S.ix.dev.get(id))}"></i>` : ''}</button>`).join('')}</div>` : '<p class="faint">Type [[ in the page to link a device, port, rack or cable.</p>'}
    ${back.length ? `<h4>Linked from</h4><div class="rows">${back.map(q => `<button type="button" class="row" ${go('pg', q.id)}>${ic('page')}<span>${esc(q.title || 'Untitled')}</span></button>`).join('')}</div>` : ''}</div>`;
}
export const jumpTo = (i) => $$('#doc .nb h1, #doc .nb h2, #doc .nb h3')[i]?.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
export const currentPage = () => (shown && shown !== 'cables' ? shown : null);
export const flushPage = () => ed?.flush();
