// The right side: everything about what's selected, changed in place; and "This page" for the page that's open.
import { $, $$, I, KIND_ICON, esc, ic, on, plural, prefs, when } from '../core.js';
import { BUILTIN, CABLE_TYPES, JACKETS, KINDS, isRacked, portOf } from '../catalog.js';
import { fitsAt, key, slots, trace, traceCable, trust, weakSpots } from '../net.js';
import { S, edit, mentions, removeSel, select } from '../store.js';
import { run, startPlace, startWire, unplug, view } from '../scene.js';
import { toast } from '../core.js';
import { TRUST, cableName, connections, devChip, devName, go, hops, portKey, portLabel, portMap, rackDrawing, swatch } from './bits.js';
import { jumpTo, pageFor, pagePanel } from './pages.js';

let tab = prefs.get('right', 'sel');
export function initProps() {
  const el = $('#props');
  on('open site select look', () => { if (tab === 'sel') draw(); });
  on('pages page', () => draw());
  on('note', () => { show('sel'); $('#props [name=note]')?.focus(); });
  on('rename', () => { show('sel'); const n = $('#props [name=name]'); n?.focus(); n?.select(); });
  $('#proptabs').addEventListener('click', e => { const t = e.target.closest('[data-t]')?.dataset.t; if (t) show(t); });
  el.addEventListener('change', change);
  el.addEventListener('input', e => { if (e.target.matches('textarea')) grow(e.target); });
  el.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.matches('input')) e.target.blur(); });
  el.addEventListener('click', click);
}
const grow = (t) => { t.style.height = 'auto'; t.style.height = t.scrollHeight + 2 + 'px'; };
export function show(t) { tab = t; prefs.set('right', t); document.body.classList.remove('right-off'); draw(); }
let last = '';
function draw() {
  if (!S.site) return;
  $$('#proptabs button').forEach(b => { b.classList.toggle('on', b.dataset.t === tab); b.setAttribute('aria-pressed', b.dataset.t === tab); });
  const el = $('#props'), s = S.sel, k = tab + JSON.stringify(s), top = el.scrollTop, focus = document.activeElement, name = el.contains(focus) && focus.name;
  if (k === last && name && focus.matches('textarea, input:not([type=checkbox])') && focus.value !== focus.defaultValue) return;     // half-typed: leave it be
  el.innerHTML = tab === 'page' ? pagePanel() : !s ? site() : s.cable ? cable(s.cable) : s.port ? port(s) : s.dev ? device(s.dev) : s.rack ? rack(s.rack) : room(s.room);
  $$('textarea', el).forEach(grow);
  if (S.ro) $$('input, select, textarea', el).forEach(x => { x.disabled = true; });
  if (k === last) { el.scrollTop = top; if (name) el.querySelector(`[name="${CSS.escape(name)}"]`)?.focus(); } else el.scrollTop = 0;
  last = k;
}
const f = (label, name, v, o = '') => `<label class="f"><span>${label}</span><input name="${name}" value="${esc(v ?? '')}" ${o}></label>`;
const pick = (label, name, v, opts) => `<label class="f"><span>${label}</span><select name="${name}">${opts.map(([k, t]) => `<option value="${esc(k)}"${String(k) === String(v ?? '') ? ' selected' : ''}>${esc(t)}</option>`).join('')}</select></label>`;
const note = (v, ph) => `<label class="f wide"><span>Note</span><textarea name="note" class="postit" rows="2" placeholder="${ph}">${esc(v || '')}</textarea></label>`;
const act = (k, icon, text, title = '', cls = '') => `<button type="button" class="btn sm ${cls}" data-act="${k}" title="${esc(title)}">${ic(icon)}${text}</button>`;
const sec = (title, body, extra = '') => `<section><h4>${title}${extra}</h4>${body}</section>`;
const head = (icon, name, sub, label) => `<header class="ph">${ic(icon)}<div><input name="name" value="${esc(name)}" aria-label="${label}" maxlength="80" autocomplete="off"><small>${sub}</small></div></header>`;

function site() {
  const { site: s, ix } = S, ports = s.devices.reduce((n, d) => n + (['switch'].includes(ix.model.get(d.id).kind) ? 1 : 0), 0), weak = weakSpots(ix)[0];
  return head('home', s.name, `${plural(s.racks.length, 'rack')}, ${plural(s.devices.length, 'device')}, ${plural(s.cables.length, 'cable')}`, 'Site name')
    + (weak ? `<p class="fact">If <button type="button" class="link" ${go('unplug', weak.id)}>${esc(ix.dev.get(weak.id).name)}</button> dies, ${plural(weak.n, 'thing goes', 'things go')} down with it.</p>` : '')
    + (ports ? '' : '<p class="faint">Click something in the 3D view to see its details here.</p>')
    + sec('VLANs', `<div class="vl">${s.vlans.map((v, i) => `<div><input type="color" name="vc${i}" value="${esc(v.color)}" aria-label="Colour"><input type="number" name="vi${i}" min="1" max="4094" value="${esc(v.id)}" aria-label="VLAN number"><input name="vn${i}" value="${esc(v.name)}" aria-label="VLAN name"><button type="button" class="hbtn" data-act="vlan-" data-i="${i}" title="Remove">${I.x}</button></div>`).join('')}</div>${act('vlan+', 'plus', 'Add a VLAN')}`)
    + sec('Shortcuts', '<dl class="keys"><dt><kbd>/</kbd></dt><dd>Find anything</dd><dt><kbd>F</kbd></dt><dd>Go to what\'s selected</dd><dt><kbd>C</kbd></dt><dd>Connect the selected port</dd><dt><kbd>G</kbd></dt><dd>Move the selected thing</dd><dt><kbd>X</kbd></dt><dd>X-ray</dd><dt><kbd>P</kbd></dt><dd>Unplug and see what goes down</dd><dt><kbd>I</kbd></dt><dd>Way to the internet</dd><dt><kbd>1</kbd> <kbd>3</kbd> <kbd>7</kbd></dt><dd>Front, back, plan</dd></dl>');
}
function device(id) {
  const { ix, site: s } = S, d = ix.dev.get(id), m = ix.model.get(id), t = trust(d), pages = mentions(id), con = connections(id);
  const same = [...s.models, ...BUILTIN].filter(x => x.u === m.u && !!x.half === !!m.half && (isRacked(m) || x.kind === m.kind));
  return head(KIND_ICON[m.kind], d.name, `${esc(m.name)}${m.name.toLowerCase().includes(KINDS[m.kind].toLowerCase()) ? '' : ', ' + esc(KINDS[m.kind].toLowerCase())}`, 'Device name')
    + `<div class="trust ${t}"><i class="st ${t}"></i><span>${TRUST[t]}${d.checked ? ` ${esc(when(d.checked))}` : ''}</span>${act('checked', 'check', 'Checked today', 'I looked at it and this is right')}${act('flag', 'flag', d.flag ? 'Unflag' : 'Flag', 'Something\'s off with it')}</div>
    <div class="acts">${act('fly', 'target', 'Go to', 'F')}${act('move', 'move', 'Move', 'G')}${act('unplug', 'unplug', S.gone.has(id) ? 'Plug in' : 'Unplug', 'See what goes down with it (P)', S.gone.has(id) ? 'on' : '')}${act('path', 'globe', 'Way out', 'Its way to the internet (I)', S.path ? 'on' : '')}${act('delete', 'trash', '', 'Delete')}</div>`
    + note(d.note, 'Shows up as a post-it in the 3D view')
    + sec('Ports', portMap(id) + (isRacked(m) ? portKey : ''))
    + (con.length ? sec('Plugged in', `<div class="rows">${con.map(({ p, c, o, far }) => `<div class="cn"><button type="button" class="cn-p" ${go('dev', id, p.id)}>${swatch(c)}${esc(p.label)}</button>${devChip((far || { dev: o.d }).dev, (far || { port: o.p }).port)}</div>`).join('')}</div>`, `<small>${con.length}</small>`) : '')
    + sec('Written about in', `<div class="rows">${pages.map(p => `<button type="button" class="row" ${go('pg', p.id)}>${ic('page')}<span>${esc(p.title || 'Untitled')}</span></button>`).join('')}</div>${act('page', 'plus', 'Write a page about it')}`)
    + sec('Details', f('IP address', 'ip', d.ip, 'class="mono" spellcheck="false" autocomplete="off"') + f('MAC address', 'mac', d.mac, 'class="mono" spellcheck="false" autocomplete="off"') + f('Serial', 'serial', d.serial, 'class="mono" spellcheck="false" autocomplete="off"')
      + pick('Model', 'model', d.model, same.map(x => [x.id, x.name]))
      + (d.rack ? pick('Rack', 'rack', d.rack, s.racks.map(r => [r.id, r.name])) + f('Bottom U', 'u', d.u, `type="number" min="1" max="${ix.rack.get(d.rack)?.u}"`) : f('Height, m', 'y', d.y ?? 0, 'type="number" step="0.05" min="0" max="12"') + f('Turned, °', 'rot', d.rot || 0, 'type="number" step="15"')));
}
function port(s) {
  const { ix } = S, m = ix.model.get(s.dev), p = portOf(m, s.port), c = ix.at.get(key(s.dev, s.port));
  return `<header class="ph">${ic('port')}<div><b>${esc(p.label)}</b><small>on <button type="button" class="link" ${go('dev', s.dev)}>${esc(devName(s.dev))}</button>${p.speed ? `, ${esc(p.speed)}` : ''}${p.poe ? ', gives PoE' : ''}</small></div></header>
    ${c ? sec('Where it goes', hops(trace(ix, s.dev, s.port))) + cableForm(c) : `<p class="faint">Nothing in it.</p><div class="acts">${act('connect', 'cable', 'Connect', 'C', 'primary')}</div>`}
    ${sec('Ports next to it', portMap(s.dev, [p.face]))}`;
}
function cableForm(c) {
  const sw = Object.entries(JACKETS).map(([k, v]) => `<label title="${k}"><input type="radio" name="color" value="${k}"${c.color === k ? ' checked' : ''}><i style="background:${v}"></i></label>`).join('');
  return `<section data-cable="${esc(c.id)}"><h4>Cable</h4>${f('Label', 'label', c.label, 'class="mono" placeholder="What the sticker says" autocomplete="off"')}<div class="f"><span>Colour</span><div class="sws">${sw}</div></div>
    ${pick('Type', 'type', c.type, Object.entries(CABLE_TYPES))}${c.type === 'power' ? '' : pick('VLAN', 'vlan', c.vlan, [['', 'None'], ...S.site.vlans.map(v => [v.id, `${v.id} ${v.name}`])])}${note(c.note, 'Where it runs, what it\'s for')}
    <div class="acts">${act('unplug-c', 'unplug', S.gone.has(c.id) ? 'Plug in' : 'Unplug', 'See what this cable carries', S.gone.has(c.id) ? 'on' : '')}${act('delete-c', 'trash', 'Remove cable')}</div></section>`;
}
function cable(id) {
  const c = S.ix.cable.get(id), pages = mentions(id);
  return `<header class="ph">${ic('cable')}<div><b>${esc(cableName(c))}</b><small>${esc(CABLE_TYPES[c.type] || 'Cable')}</small></div></header><div class="acts">${act('fly', 'target', 'Go to', 'F')}</div>
    ${sec('Where it goes', hops(traceCable(S.ix, id)))}${cableForm(c)}${pages.length ? sec('Written about in', `<div class="rows">${pages.map(p => `<button type="button" class="row" ${go('pg', p.id)}>${ic('page')}<span>${esc(p.title)}</span></button>`).join('')}</div>`) : ''}`;
}
function rack(id) {
  const r = S.ix.rack.get(id), used = new Set([...slots(S.ix).keys()].filter(k => k.startsWith(id + ':')).map(k => k.split(':')[1])).size;
  return head('rack', r.name, `${{ cabinet: 'Cabinet', wall: 'Wall cabinet', open: 'Open rack' }[r.kind]}, ${r.u - used} of ${r.u}U free`, 'Rack name')
    + `<div class="bar"><i style="width:${used / r.u * 100}%"></i></div><div class="acts">${act('fly', 'target', 'Go to', 'F')}${act('front', 'front', 'Front', '1')}${act('back', 'back', 'Back', '3')}${act('move', 'move', 'Move', 'G')}${act('delete', 'trash', '', 'Delete the rack and what\'s in it')}</div>`
    + sec('What\'s in it', rackDrawing(id))
    + sec('Details', pick('Kind', 'kind', r.kind, [['cabinet', 'Cabinet'], ['wall', 'Wall cabinet'], ['open', 'Open rack']]) + f('Height, U', 'u', r.u, 'type="number" min="2" max="52"') + f('Turned, °', 'rot', r.rot || 0, 'type="number" step="15"'));
}
function room(id) {
  const r = S.site.rooms.find(x => x.id === id);
  return head('room', r.name, `${r.w.toFixed(1)} × ${r.d.toFixed(1)} m`, 'Room name') + `<div class="acts">${act('fly', 'target', 'Go to', 'F')}${act('delete', 'trash', '', 'Delete the room; what\'s in it stays')}</div>`
    + sec('Size and place, in metres', f('Width', 'w', cm(r.w), 'type="number" step="0.1" min="0.5" max="200"') + f('Depth', 'd', cm(r.d), 'type="number" step="0.1" min="0.5" max="200"') + f('Left / right', 'x', cm(r.x), 'type="number" step="0.1"') + f('Back / front', 'z', cm(r.z), 'type="number" step="0.1"'));
}

// ------------------------------------------------------------ changing things
function change(e) {
  const t = e.target, k = t.name, s = S.sel, cid = t.closest('[data-cable]')?.dataset.cable;
  if (!k) return;
  let v = t.type === 'number' ? (t.value === '' || !t.checkValidity() && t.step === '1' ? null : +t.value) : t.value.trim();
  const redo = () => { last = ''; draw(); };
  if (t.type === 'number' && (v === null || !Number.isFinite(v) || (t.min !== '' && v < +t.min) || (t.max !== '' && v > +t.max))) { toast(t.min !== '' && t.max !== '' ? `Between ${t.min} and ${t.max}` : 'That isn\'t a number'); return redo(); }
  if (cid) {
    if (k === 'vlan') v = v ? +v : null;
    edit(x => { const c = x.cables.find(q => q.id === cid); if (v === null || (v === '' && k !== 'label')) delete c[k]; else c[k] = v; });
    const c = S.ix.cable.get(cid);
    if (c && (k === 'color' || k === 'type') && c.type !== 'power') prefs.set(/^om|^os|dac/.test(c.type) ? 'fibre' : 'copper', { color: c.color, type: c.type });
    return;
  }
  if (!s) {
    if (k === 'name') return v ? edit(x => { x.name = v; }) : redo();
    const m = k.match(/^v([cin])(\d+)$/);
    if (m) edit(x => { const vl = x.vlans[m[2]], was = vl.id; if (m[1] === 'i') { if (x.vlans.some(q => q !== vl && q.id === v)) return toast(`There already is a VLAN ${v}`); vl.id = v; x.cables.forEach(c => { if (c.vlan === was) c.vlan = v; }); } else vl[m[1] === 'c' ? 'color' : 'name'] = v; });
    return redo();
  }
  if (k === 'name' && !v) { toast('It needs a name'); return redo(); }
  edit(x => {
    const o = s.dev ? x.devices.find(d => d.id === s.dev) : s.rack ? x.racks.find(r => r.id === s.rack) : x.rooms.find(r => r.id === s.room), ix = S.ix;
    if (s.dev && (k === 'u' || k === 'rack')) {
      const m = ix.model.get(s.dev), taken = slots(ix, s.dev), rk = k === 'rack' ? v : o.rack, want = k === 'u' ? v : o.u;
      let u = want;
      if (!fitsAt(ix, taken, m, rk, u, o.slot)) { u = k === 'rack' ? Array.from({ length: ix.rack.get(rk).u }, (_, i) => ix.rack.get(rk).u - i).find(n => fitsAt(ix, taken, m, rk, n, o.slot)) : null; if (!u) return toast(k === 'rack' ? 'There\'s no room for it in that rack' : `U${want} is taken`); }
      o.rack = rk; o.u = u;
      return;
    }
    if (s.rack && k === 'u') { const top = Math.max(0, ...x.devices.filter(d => d.rack === s.rack).map(d => d.u + ix.model.get(d.id).u - 1)); if (v < top) return toast(`There's something at U${top}. Move it down first`); }
    if (v === '') delete o[k]; else o[k] = v;
  });
  redo();
}
function click(e) {
  const hd = e.target.closest('[data-head]');
  if (hd) return jumpTo(+hd.dataset.head);
  const b = e.target.closest('[data-act]');
  if (!b) return;
  const s = S.sel, d = s?.dev && S.ix.dev.get(s.dev), cid = b.closest('[data-cable]')?.dataset.cable, patch = (o) => edit(x => Object.assign(x.devices.find(q => q.id === s.dev), o));
  switch (b.dataset.act) {
    case 'fly': return view?.frame(s);
    case 'move': return moveSel();
    case 'unplug': return unplug(s.dev);
    case 'unplug-c': return unplug(cid);
    case 'path': return run('path');
    case 'front': case 'back': return run(b.dataset.act);
    case 'delete': return removeSel();
    case 'delete-c': select({ cable: cid }); return removeSel();
    case 'connect': return startWire(s.dev, s.port);
    case 'checked': return patch({ checked: new Date().toISOString(), flag: false });
    case 'flag': return patch({ flag: !d.flag });
    case 'page': return pageFor(s.dev);
    case 'vlan+': return edit(x => { let id = 10; while (x.vlans.some(v => v.id === id)) id += 10; x.vlans.push({ id, name: 'New VLAN', color: ['#4a8ee6', '#a06ddb', '#d9a62e', '#3fae8f', '#d4605a', '#6db04a'][x.vlans.length % 6] }); });
    case 'vlan-': return edit(x => { const [v] = x.vlans.splice(+b.dataset.i, 1); x.cables.forEach(c => { if (c.vlan === v.id) delete c.vlan; }); });
  }
}
const cm = (v) => Math.round(v * 100) / 100;
export function moveSel() {
  const s = S.sel;
  if (s?.dev) { const d = S.ix.dev.get(s.dev); startPlace({ kind: 'device', model: S.ix.model.get(s.dev), skip: s.dev, rot: d.rot || 0 }); } else if (s?.rack) { const r = S.ix.rack.get(s.rack); startPlace({ kind: 'rack', rack: r, skip: s.rack, rot: r.rot || 0 }); } else toast('Select a device or a rack to move');
}
export function duplicateSel() {
  const d = S.sel?.dev && S.ix.dev.get(S.sel.dev);
  if (!d) return toast('Select a device to copy');
  startPlace({ kind: 'device', model: S.ix.model.get(d.id), rot: d.rot || 0 });
}
