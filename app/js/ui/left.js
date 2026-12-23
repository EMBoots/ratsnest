// The left side: Map (rooms, racks, devices), Pages, Add (equipment to place) and Checks (what's wrong, and the weak spots).
import { $, $$, I, KIND_ICON, dialog, esc, ic, menu, on, plural, prefs, toast, uid } from '../core.js';
import { BUILTIN, KINDS, isRacked, modelOf } from '../catalog.js';
import { checks, trust, weakSpots } from '../net.js';
import { S, edit, kids, movePage, pageOf } from '../store.js';
import { startPlace } from '../scene.js';
import { go } from './bits.js';
import { openImport } from './import.js';
import { createPage, pageMenu } from './pages.js';
import { T } from './tabs.js';

const TABS = [['map', 'Map'], ['pages', 'Pages'], ['add', 'Add'], ['checks', 'Checks']];
let tab = prefs.get('left', 'map'), filter = '';
const shut = new Set(prefs.get('shut', []));
const fold = (k) => { if (!shut.delete(k)) shut.add(k); prefs.set('shut', [...shut]); };

export function initLeft() {
  $('#lefttabs').innerHTML = TABS.map(([k, name]) => `<button type="button" data-t="${k}"><span>${name}</span><i class="n hidden"></i></button>`).join('');
  $('#lefttabs').addEventListener('click', e => { const t = e.target.closest('[data-t]')?.dataset.t; if (t) showLeft(t); });
  on('open site', draw);
  if (S.ro) { document.body.classList.add('ro'); if (tab === 'add') tab = 'map'; }
  on('select', () => { if (tab === 'map') draw(); });
  on('pages tabs', () => { if (tab === 'pages') draw(); });
  const el = $('#leftpanel');
  el.addEventListener('click', click);
  el.addEventListener('input', e => { if (e.target.matches('[data-filter]')) { filter = e.target.value; list(); } });
  dragPages(el);
}
export function showLeft(t) { tab = t; filter = ''; prefs.set('left', t); document.body.classList.remove('left-off'); draw(); }
function draw() {
  if (!S.site) return;
  $$('#lefttabs button').forEach(b => b.classList.toggle('on', b.dataset.t === tab));
  const n = $('#lefttabs [data-t=checks] .n'), bad = checks(S.ix).filter(c => c.level !== 'info').length;
  n.textContent = bad; n.classList.toggle('hidden', !bad);
  const el = $('#leftpanel'), top = $('.lp-body', el)?.scrollTop || 0, same = el.dataset.t === tab, typing = $('[data-filter]', el) === document.activeElement;
  if (!same || !typing) {
    const box = (ph) => `<input class="field" type="search" data-filter placeholder="${ph}" aria-label="${ph}" value="${esc(filter)}">`;
    el.innerHTML = { map: `<div class="lp-head">${box('Filter devices')}</div>`, pages: `<div class="lp-head"><button type="button" class="btn" data-do="newpage">${ic('plus')}New page</button></div>`, add: `<div class="lp-head">${box('Filter equipment')}</div>`, checks: '' }[tab] + '<div class="lp-body"></div>';
    el.dataset.t = tab;
  }
  list();
  if (same) $('.lp-body', el).scrollTop = top;
}
function list() { $('#leftpanel .lp-body').innerHTML = { map, pages, add, checks: checkList }[tab](); }

// ------------------------------------------------------------ map
const inRoom = (r, x, z) => Math.abs(x - r.x) <= r.w / 2 + 0.02 && Math.abs(z - r.z) <= r.d / 2 + 0.02;
function map() {
  const { ix, site, sel } = S, q = filter.trim().toLowerCase();
  const ok = (d) => !q || [d.name, d.ip, d.mac, d.serial, ix.model.get(d.id).name].some(x => (x || '').toLowerCase().includes(q));
  const dev = (d, depth) => { const m = ix.model.get(d.id), t = trust(d); return `<button type="button" class="ol${sel?.dev === d.id ? ' sel' : ''}" style="--d:${depth}" ${go('dev', d.id)}><span class="tw"></span>${ic(KIND_ICON[m.kind])}<span class="nm">${esc(d.name)}</span>${t !== 'checked' ? `<i class="st ${t}"></i>` : ''}${d.rack ? `<small>U${d.u}</small>` : ''}</button>`; };
  const branch = (key, depth, icon, name, attrs, inside, extra = '') => { const closed = shut.has(key) && !q; return `<div class="ol-g"><button type="button" class="ol g${attrs.sel ? ' sel' : ''}" style="--d:${depth}" ${attrs.go}><span class="tw${closed ? ' shut' : ''}" data-fold="${esc(key)}">${inside ? I.chev : ''}</span>${ic(icon)}<span class="nm">${esc(name)}</span>${extra}</button>${closed ? '' : inside}</div>`; };
  const rack = (r, depth) => { const ds = site.devices.filter(d => d.rack === r.id && ok(d)).sort((a, b) => b.u - a.u || (a.slot || 0) - (b.slot || 0)); return q && !ds.length ? '' : branch('r' + r.id, depth, 'rack', r.name, { go: go('rack', r.id), sel: sel?.rack === r.id }, ds.map(d => dev(d, depth + 1)).join(''), `<small>${r.u}U</small>`); };
  const loose = site.devices.filter(d => !d.rack && ok(d)).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })), done = new Set();
  let out = site.rooms.map(r => {
    const racks = site.racks.filter(k => !done.has(k.id) && inRoom(r, k.x, k.z)), ds = loose.filter(d => !done.has(d.id) && inRoom(r, d.x, d.z));
    [...racks, ...ds].forEach(x => done.add(x.id));
    const inside = racks.map(k => rack(k, 1)).join('') + ds.map(d => dev(d, 1)).join('');
    return q && !inside ? '' : branch('m' + r.id, 0, 'room', r.name, { go: go('room', r.id), sel: sel?.room === r.id }, inside);
  }).join('');
  out += site.racks.filter(k => !done.has(k.id)).map(k => rack(k, 0)).join('') + loose.filter(d => !done.has(d.id)).map(d => dev(d, 0)).join('');
  if (out) return out;
  return q ? '<div class="empty">Nothing by that name.</div>' : `<div class="empty"><b>An empty floor</b><p>Draw a room, stand a rack in it, then fill the rack.</p><button type="button" class="btn primary" data-do="room">Draw a room</button><button type="button" class="btn" data-do="tab-add">Add equipment</button><p>Or start from what you have: photos of the rack, switch configs or a port map.</p><button type="button" class="btn" data-do="import">${ic('up')}Import</button></div>`;
}

// ------------------------------------------------------------ pages
function pages() {
  const cur = T.mode === '3d' ? null : T.active;
  const tree = (parent, depth) => kids(parent).map(p => {
    const sub = kids(p.id).length, closed = shut.has('p' + p.id);
    return `<div class="ol-g"><div class="ol pg${cur === p.id ? ' sel' : ''}" style="--d:${depth}" draggable="true" data-page="${esc(p.id)}"><button type="button" class="tw${closed ? ' shut' : ''}" data-fold="p${esc(p.id)}" aria-label="Fold">${sub ? I.chev : ''}</button><button type="button" class="nm" ${go('pg', p.id)}>${esc(p.title || 'Untitled')}</button><button type="button" class="hbtn" data-do="pagemenu" title="More">${I.dots}</button><button type="button" class="hbtn" data-do="subpage" title="New page under this">${I.plus}</button></div>${closed ? '' : tree(p.id, depth + 1)}</div>`;
  }).join('');
  return tree(null, 0) || '<div class="empty"><b>No pages yet</b><p>Write down what the map can\'t show: why it\'s like this, and what to do when it breaks.</p></div>';
}
function dragPages(el) {
  let from = null;
  const clear = () => $$('.d-in, .d-up', el).forEach(x => x.classList.remove('d-in', 'd-up'));
  el.addEventListener('dragstart', e => { from = e.target.closest?.('[data-page]')?.dataset.page || null; if (from) e.dataTransfer.setData('text/plain', pageOf(from).title); });
  el.addEventListener('dragover', e => {
    const r = from && e.target.closest('[data-page]');
    if (!from || (!r && !e.target.closest('.lp-body'))) return;
    e.preventDefault();
    clear();
    if (r && r.dataset.page !== from) r.classList.add(e.offsetY < 8 && e.target.closest('[data-page]') === r ? 'd-up' : 'd-in');
  });
  el.addEventListener('drop', e => {
    if (!from) return;
    e.preventDefault();
    const r = e.target.closest('[data-page]'), up = r?.classList.contains('d-up'), id = r?.dataset.page;
    clear();
    if (!r) movePage(from, null); else if (id !== from) { if (up) movePage(from, pageOf(id).parent, id); else movePage(from, id); }
    from = null;
  });
  el.addEventListener('dragend', () => { from = null; clear(); });
}

// ------------------------------------------------------------ add
export const RACK_SIZES = [{ name: 'Rack cabinet', kind: 'cabinet', u: 42 }, { name: 'Short cabinet', kind: 'cabinet', u: 24 }, { name: 'Wall cabinet', kind: 'wall', u: 9 }, { name: 'Open rack', kind: 'open', u: 42 }];
function add() {
  const q = filter.trim().toLowerCase(), ok = (...t) => !q || t.join(' ').toLowerCase().includes(q);
  const row = (attr, icon, name, sub, more = '') => `<div class="ad"><button type="button" class="row" ${attr}>${ic(icon)}<span>${esc(name)}</span><small>${esc(sub)}</small></button>${more}</div>`;
  const what = (m) => [m.half ? 'half width' : m.u ? m.u + 'U' : ''].filter(Boolean).join(', ');
  const group = (t, rows) => (rows.length ? `<div class="grp-h">${t}</div>${rows.join('')}` : '');
  const model = (m) => row(`data-model="${esc(m.id)}"`, KIND_ICON[m.kind], m.name, what(m));
  const places = [ok('room') && row('data-do="room"', 'room', 'Room', 'draw it'), ...RACK_SIZES.map((r, i) => ok(r.name, 'rack') && row(`data-rack="${i}"`, 'rack', r.name, r.u + 'U'))].filter(Boolean);
  const own = S.site.models.filter(m => ok(m.name, KINDS[m.kind])).map(m => row(`data-model="${esc(m.id)}"`, KIND_ICON[m.kind], m.name, what(m), `<button type="button" class="hbtn" data-do="model" data-m="${esc(m.id)}" title="Change this model">${I.pencil}</button>`));
  return `${q ? '' : `<div class="ad-new"><button type="button" class="btn" data-do="import" title="From photos, video, configs, port maps or documents">${ic('up')}Import from photos or files</button></div>`}${group('Places', places)}${group('Your models', own)}${group('In a rack', BUILTIN.filter(m => isRacked(m) && ok(m.name, KINDS[m.kind])).map(model))}${group('Around the building', BUILTIN.filter(m => !isRacked(m) && ok(m.name, KINDS[m.kind])).map(model))}
    <div class="ad-new"><button type="button" class="btn" data-do="model">${ic('plus')}Make your own model</button></div>`;
}
export function modelDialog(id) {
  const m = id ? S.site.models.find(x => x.id === id) : { kind: 'switch', u: 1, rj: 24, rows: 2, poe: 0, sfp: 4, psu: 1, depth: 260, color: '#2a2c31' };
  const num = (k, label, min, max, v = m[k] || 0) => `<label class="f">${label}<input type="number" name="${k}" min="${min}" max="${max}" value="${v}"></label>`;
  const used = id && S.site.devices.filter(d => d.model === id).length;
  dialog(id ? 'Change model' : 'Your own model', `<label class="f">Name<input name="name" required maxlength="60" value="${esc(m.name || '')}" placeholder="What it says on the box"></label>
    <div class="f2"><label class="f">What it is<select name="kind">${Object.entries(KINDS).filter(([k]) => !['ap', 'camera', 'jack', 'phone', 'pc', 'printer', 'iot'].includes(k)).map(([k, n]) => `<option value="${k}"${k === m.kind ? ' selected' : ''}>${n}</option>`).join('')}</select></label>${num('u', 'Height in U', 1, 12)}</div>
    <div class="f2">${num('rj', 'Network ports', 0, 52)}${num('poe', 'How many give PoE', 0, 52)}</div>
    <div class="f2">${num('sfp', 'SFP / fibre ports', 0, 24)}<label class="f">Rows of ports<select name="rows"><option value="1">One</option><option value="2"${m.rows === 2 ? ' selected' : ''}>Two</option></select></label></div>
    <div class="f2">${num('psu', 'Power inlets', 0, 4)}${num('outlets', 'Power outlets', 0, 12)}</div>
    <div class="f2">${num('depth', 'Depth in mm', 40, 900)}<label class="f">Colour<input type="color" name="color" value="${esc(m.color)}"></label></div>${used ? `<p class="faint">${plural(used, 'device uses', 'devices use')} this model. Cables in ports you remove will show up under Checks.</p>` : ''}`,
  [{ label: 'Cancel' }, id && !used ? { label: 'Delete', danger: true, run: () => edit(s => { s.models = s.models.filter(x => x.id !== id); }) } : null, { label: id ? 'Save' : 'Make it', primary: true, run: (f) => {
    const g = (k) => f.elements[k].value, n = (k) => Math.max(+f.elements[k].min, Math.min(+f.elements[k].max, Math.round(+g(k)) || 0)), name = g('name').trim();
    if (!name) return false;
    const rows = +g('rows');
    if (n('rj') / rows > 26 || Math.ceil(n('rj') / rows) * 14.5 + Math.ceil(n('sfp') / 2) * 15.6 > 415) { toast('That many ports don\'t fit across a rack. Try two rows or fewer ports'); return false; }
    const kind = g('kind'), made = { ...m, id: id || uid('m'), name, kind, u: n('u'), rj: n('rj'), rows, poe: Math.min(n('poe'), n('rj')), sfp: n('sfp'), sfpSpeed: '10G', speed: '1G', psu: n('psu'), outlets: n('outlets'), input: 0, depth: n('depth'), color: g('color'), pass: kind === 'panel' };
    edit(s => { if (id) s.models = s.models.map(x => (x.id === id ? made : x)); else s.models.push(made); });
    if (!id) { showLeft('add'); toast(`${name} is under Your models`, { label: 'Place one', run: () => startPlace({ kind: 'device', model: made }) }); }
  } }].filter(Boolean));
}

// ------------------------------------------------------------ checks
function checkList() {
  const found = checks(S.ix), weak = weakSpots(S.ix).slice(0, 8), top = weak[0]?.n || 1;
  const icon = { bad: 'x', warn: 'warn', info: 'clock' };
  return `<div class="grp-h">To fix</div>${found.length ? found.map(c => `<button type="button" class="ck ${c.level}" ${c.cable ? go('cable', c.cable) : go('dev', c.dev)}>${ic(icon[c.level])}<span>${esc(c.text)}</span></button>`).join('') : '<div class="empty">Nothing to fix.</div>'}
    ${weak.length ? `<div class="grp-h">Weak spots</div><p class="lead">How much goes down with each one.</p>${weak.map(w => `<button type="button" class="wk" ${go('unplug', w.id)} title="${w.dark.length} lose power, ${w.cut.length} lose the network"><span>${esc(S.ix.dev.get(w.id).name)}</span><b>${w.n}</b><i style="width:${(w.n / top * 100).toFixed(0)}%"></i></button>`).join('')}` : ''}`;
}

function click(e) {
  const f = e.target.closest('[data-fold]');
  if (f && f.firstChild) { e.stopPropagation(); fold(f.dataset.fold); return list(); }
  const model = e.target.closest('[data-model]')?.dataset.model;
  if (model) { const m = modelOf(S.site, { model }); if (isRacked(m) && !S.site.racks.length) return toast('Add a rack first'); return startPlace({ kind: 'device', model: m }); }
  const rack = e.target.closest('[data-rack]')?.dataset.rack;
  if (rack) return startPlace({ kind: 'rack', rack: { ...RACK_SIZES[rack] } });
  const b = e.target.closest('[data-do]'), page = b?.closest('[data-page]')?.dataset.page;
  switch (b?.dataset.do) {
    case 'room': return startPlace({ kind: 'room' });
    case 'tab-add': return showLeft('add');
    case 'import': return openImport();
    case 'model': return modelDialog(b.dataset.m);
    case 'newpage': return void createPage();
    case 'subpage': shut.delete('p' + page); return void createPage({ parent: page });
    case 'pagemenu': return menu(b, pageMenu(page));
  }
}
