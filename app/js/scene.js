// The 3D pane: the viewer, its toolbar, and the modes that work in it (connect, place, unplug), plus labels and post-its on top.
import { $, $$, I, emit, esc, h, ic, on, prefs, toast, uid } from './core.js';
import { CABLE_TYPES, JACKETS, fits, isRacked, portOf } from './catalog.js';
import { key, outage, pathOut, simulate, trace, traceCable, trust } from './net.js';
import { S, edit, freeName, looking, mentions, select } from './store.js';
import { Viewer } from './viewer.js';
import { cableName, devName, go, portLabel, portState } from './ui/bits.js';

export let view = null;
export const modes = { unplug: false, wire: null };
const show = prefs.get('show', { cables: true, runs: true, labels: true, notes: true });
let xray = false, colorBy = prefs.get('colorBy', 'jacket');
const TYPE_COLOR = { cat5e: '#8fa3b8', cat6: '#4a8ee6', cat6a: '#6c6be0', om3: '#2fb8b0', om4: '#c4508f', os2: '#e8c22e', dac: '#5a5d66', power: '#d5564c', console: '#69b7dd', other: '#a5a8ae' };
export const colorOf = (c) => (colorBy === 'vlan' ? S.site.vlans.find(v => v.id === c.vlan)?.color || '#6d6b73' : colorBy === 'type' ? TYPE_COLOR[c.type] || TYPE_COLOR.other : JACKETS[c.color] || JACKETS.grey);

export function initScene() {
  try { view = new Viewer($('#viewport'), { pick, hover, place: placed, frame: overlay }); }
  catch (e) { console.error(e); $('#viewport').innerHTML = '<div class="empty big"><b>This browser can\'t draw 3D</b><p>Ratsnest needs WebGL. Check that hardware acceleration is on. Pages, tables and lists still work.</p></div>'; }
  toolbar();
  on('open', () => { modes.unplug = false; stopModes(); view?.setSite(S.ix); if (view) { view.moved = false; view.frameAll(); } look(); });
  on('site', () => { view?.setSite(S.ix); look(); });
  on('select', (how) => { look(); if (S.sel && how?.fly) view?.frame(S.sel); });
  on('pages', () => overlay());
  on('theme', () => view?.theme());
}
/** work out what should stand out, and tell the viewer */
export function look() {
  const ix = S.ix, s = S.sel;
  let hot = null;
  if (s?.port) hot = steps(trace(ix, s.dev, s.port));
  else if (s?.cable) hot = steps(traceCable(ix, s.cable));
  else if (s?.dev && S.path) { const p = pathOut(ix, s.dev, ix.links); hot = { cables: p.cables, devs: new Set(p.devs) }; }
  if (hot && !hot.cables.length) hot = null;
  S.outage = S.gone.size ? simulate(ix, S.gone, ix.links) : null;
  S.lost = S.gone.size ? outage(ix, S.gone, ix.now, ix.links) : { dark: [], cut: [] };
  view?.setLook({ sel: s, hot, xray, gone: S.gone, dark: new Set(S.lost.dark), cut: new Set(S.lost.cut), ports: portState, colorOf, cables: show.cables, runs: show.runs });
  for (const [k, v] of Object.entries({ xray, unplug: modes.unplug, path: S.path, ...show })) $$(`[data-vp="${k}"]`).forEach(b => { b.classList.toggle('on', !!v); b.setAttribute('aria-pressed', !!v); });
  $('#colorby').value = colorBy;
  $('[data-vp=path]').disabled = !s?.dev;
  bar();
  overlay();
  emit('look');
}
const steps = (t) => ({ cables: t.filter(x => x.cable).map(x => x.cable), devs: new Set(t.filter(x => x.dev).map(x => x.dev)) });

// ------------------------------------------------------------ toolbar
function toolbar() {
  const b = (k, icon, text, title) => `<button type="button" data-vp="${k}" title="${esc(title)}">${I[icon] || ''}${text ? `<span>${text}</span>` : ''}</button>`;
  $('#vp-bar').innerHTML = `<div class="grp">${b('home', 'full', 'Whole site', 'Show the whole site (Home)')}${b('front', 'front', 'Front', 'Rack from the front (1)')}${b('back', 'back', 'Back', 'Rack from the back (3)')}${b('top', 'top', 'Plan', 'From above (7)')}</div>
    <div class="grp">${b('xray', 'xray', 'X-ray', 'See through the equipment (X)')}${b('path', 'globe', 'Way out', 'Show the selected device\'s way to the internet (I)')}${b('unplug', 'unplug', 'Unplug', 'Unplug things and see what goes down (P)')}</div>
    <span class="spacer"></span>
    <label class="colorby">Colour by <select id="colorby"><option value="jacket">jacket</option><option value="vlan">VLAN</option><option value="type">cable type</option></select></label>
    <div class="grp">${b('cables', '', 'Cables', 'Show cables')}${b('runs', '', 'Runs', 'Show the runs through the building')}${b('labels', '', 'Labels', 'Show names')}${b('notes', '', 'Post-its', 'Show the selected device\'s notes')}</div>`;
  $('#vp-bar').addEventListener('click', e => { const k = e.target.closest('[data-vp]')?.dataset.vp; if (k) run(k); });
  $('#colorby').onchange = (e) => { colorBy = e.target.value; prefs.set('colorBy', colorBy); look(); };
}
/** the rack the camera buttons are about: the selected one, or the nearest */
function rackInMind() {
  const s = S.sel, id = s?.rack || (s?.dev && S.ix.dev.get(s.dev).rack);
  if (id) return id;
  const t = view.controls.target;
  return [...S.site.racks].sort((a, b) => Math.hypot(a.x - t.x, a.z - t.z) - Math.hypot(b.x - t.x, b.z - t.z))[0]?.id;
}
export function run(k) {
  if (!view) return;
  if (k === 'home') view.frameAll();
  else if (k === 'top') view.frameAll(true);
  else if (k === 'front' || k === 'back') { const r = rackInMind(); if (r) view.frameRack(r, k); else toast('There\'s no rack yet. Add one from the Add tab'); }
  else if (k === 'xray') { xray = !xray; look(); }
  else if (k === 'path') { if (!S.sel?.dev) return toast('Select a device first'); S.path = !S.path; if (S.path && S.sel.port) S.sel = { dev: S.sel.dev }; look(); if (S.path && !S.ix.now.online.has(S.sel.dev)) toast(`${devName(S.sel.dev)} has no documented way to the internet`); emit('select', {}); }
  else if (k === 'unplug') { stopModes(modes.unplug); modes.unplug = !modes.unplug; if (modes.unplug && S.sel && (S.sel.cable || (S.sel.dev && !S.sel.port))) S.gone.add(S.sel.cable || S.sel.dev); if (!modes.unplug) S.gone.clear(); look(); }
  else if (k in show) { show[k] = !show[k]; prefs.set('show', show); look(); }
}
export function unplug(id) {
  if (!modes.unplug) { stopModes(); modes.unplug = true; S.gone.clear(); }
  if (!S.gone.delete(id)) S.gone.add(id);
  look();
}

// ------------------------------------------------------------ pointing and clicking
function pick(hit) {
  hover(null);
  if (modes.wire) return hit?.port ? finishWire(hit) : toast(hit?.dev ? 'Zoom in and click one of its ports' : 'Click the port the other end goes in');
  if (modes.unplug) { const id = hit?.dev || hit?.cable; if (id) unplug(id); return; }
  select(hit);
}
function hover(hit, e, placing) {
  const tip = $('#hovertip');
  if (!hit || !e || placing) { tip.classList.add('hidden'); return; }
  tip.innerHTML = tipFor(hit);
  tip.classList.remove('hidden');
  const r = $('#pane-3d').getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
  tip.style.left = Math.min(x + 14, r.width - tip.offsetWidth - 6) + 'px';
  tip.style.top = (y + tip.offsetHeight + 24 > r.height ? y - tip.offsetHeight - 10 : y + 16) + 'px';
}
function tipFor(t) {
  const ix = S.ix;
  if (t.cable) { const c = ix.cable.get(t.cable), v = S.site.vlans.find(x => x.id === c.vlan); return `<b><i class="sw" style="background:${colorOf(c)}"></i>${esc(cableName(c))}</b><span>${esc(devName(c.a.d))} ${esc(portLabel(c.a))}</span><span>${esc(devName(c.b.d))} ${esc(portLabel(c.b))}</span><small>${esc(CABLE_TYPES[c.type] || '')}${v ? `, VLAN ${v.id} ${esc(v.name)}` : ''}</small>`; }
  if (t.dev) {
    const d = ix.dev.get(t.dev), m = ix.model.get(t.dev);
    if (!t.port) return `<b>${esc(d.name)}</b><small>${esc(m.name)}${d.ip ? `, ${esc(d.ip)}` : ''}</small>`;
    const path = trace(ix, t.dev, t.port), ends = [path[0], path[path.length - 1]], st = portState(t.dev, t.port);
    const far = path.length > 1 ? (ends[0].dev === t.dev ? [ends[1]] : ends[1].dev === t.dev ? [ends[0]] : ends) : [];
    return `<b>${esc(d.name)}, ${esc(portLabel(t))}</b>${far.length ? far.map(f => `<span>${esc(devName(f.dev))}, ${esc(portLabel(f))}</span>`).join('') : '<span>Free</span>'}<small>${{ poe: 'Powering the device', off: 'Down', up: 'In use', free: far.length ? 'Nothing at the far end' : esc(portOf(m, t.port)?.speed || '') }[st]}</small>`;
  }
  if (t.rack) { const r = ix.rack.get(t.rack); return `<b>${esc(r.name)}</b><small>${r.u}U</small>`; }
  return `<b>${esc(S.site.rooms.find(r => r.id === t.room)?.name)}</b>`;
}

// ------------------------------------------------------------ connecting
export function startWire(dev, port) {
  if (looking()) return;
  if (S.ix.at.has(key(dev, port))) return toast('That port already has a cable');
  stopModes();
  modes.wire = { dev, port };
  view?.startWire(dev, port, JACKETS[lastJacket(dev, port).color]);
  look();
}
/** a new cable looks like the last one of its kind */
function lastJacket(dev, port) {
  const p = portOf(S.ix.model.get(dev), port);
  if (p.power) return { color: 'black', type: 'power' };
  if (p.kind === 'sfp') return prefs.get('fibre', { color: 'aqua', type: 'om3' });
  if (p.kind === 'con') return { color: 'aqua', type: 'console' };
  return prefs.get('copper', { color: 'blue', type: 'cat6' });
}
export function finishWire(to) {
  const a = modes.wire, pa = portOf(S.ix.model.get(a.dev), a.port), pb = portOf(S.ix.model.get(to.dev), to.port);
  if (a.dev === to.dev && a.port === to.port) return stopModes();
  if (S.ix.at.has(key(to.dev, to.port))) return toast(`${devName(to.dev)} ${pb.label} already has a cable`);
  const no = fits(pa, pb);
  if (no) return toast(no);
  const id = uid('c'), like = lastJacket(a.dev, a.port);
  modes.wire = null;
  view?.endWire();
  S.sel = null;
  edit(x => x.cables.push({ id, a: { d: a.dev, p: a.port }, b: { d: to.dev, p: to.port }, label: '', ...like }));
  select({ cable: id });
}

// ------------------------------------------------------------ placing
export function startPlace(what) { if (looking()) return; stopModes(); view?.place(what); emit('pane3d'); look(); }
function placed(spot, what) {
  if (!spot) return toast(what.kind === 'room' ? 'A bit bigger: click the opposite corner' : isRacked(what.model || { u: 1 }) ? 'It doesn\'t fit there. Point at an empty space in a rack' : 'Click somewhere on the floor');
  view.cancel();
  if (what.skip) {
    edit(x => { const list = what.kind === 'rack' ? x.racks : x.devices, d = list.find(q => q.id === what.skip); for (const k of ['rack', 'u', 'slot', 'x', 'z', 'rot']) delete d[k]; Object.assign(d, clean(spot, what)); });
    return look();
  }
  const id = uid(what.kind[0]);
  if (what.kind === 'room') edit(x => x.rooms.push({ id, name: 'New room', ...spot }));
  else if (what.kind === 'rack') edit(x => x.racks.push({ id, ...what.rack, ...clean(spot, what) }));
  else edit(x => x.devices.push({ id, name: freeName(what.model.name), model: what.model.id, checked: new Date().toISOString(), ...clean(spot, what), ...(isRacked(what.model) ? {} : { y: what.model.y }) }));
  select(what.kind === 'device' ? { dev: id } : { [what.kind]: id });
  emit('rename');
}
const clean = ({ rack, u, slot, x, z, rot }, what) => (rack ? { rack, u, ...(what.model.half ? { slot } : {}) } : { x, z, rot });
export function stopModes(keepUnplug = false) {
  const busy = modes.wire || view?.placing;
  modes.wire = null;
  view?.endWire();
  view?.cancel();
  if (modes.unplug && !keepUnplug) { modes.unplug = false; S.gone.clear(); return true; }
  return !!busy;
}

// ------------------------------------------------------------ the strip along the bottom, and what's down
function bar() {
  const el = $('#vp-mode'), P = view?.placing;
  let html = '';
  if (modes.wire) html = `<b>New cable</b><span>From ${esc(devName(modes.wire.dev))} ${esc(portLabel(modes.wire))}. Click the port at the other end.</span><button type="button" class="btn sm" data-stop>Cancel <kbd>Esc</kbd></button>`;
  else if (P) html = `<b>${P.skip ? 'Moving' : 'Placing'} ${esc(P.model?.name || P.rack?.name || 'a room')}</b><span>${P.kind === 'room' ? 'Click one corner, then the opposite one.' : P.kind === 'device' && isRacked(P.model) ? 'Click a free space in a rack.' : 'Click where it goes. <kbd>R</kbd> turns it.'}</span><button type="button" class="btn sm" data-stop>Cancel <kbd>Esc</kbd></button>`;
  else if (modes.unplug) {
    const { dark, cut } = S.lost, names = [...S.gone].map(id => (S.ix.dev.has(id) ? devName(id) : cableName(S.ix.cable.get(id))));
    const list = (ids, cls) => ids.slice(0, 60).map(id => `<button type="button" class="chip ${cls}" ${go('dev', id)}><span>${esc(devName(id))}</span></button>`).join('');
    html = !names.length ? '<b>Unplug</b><span>Click a device or a cable to pull it. Nothing really changes.</span><button type="button" class="btn sm" data-stop>Done <kbd>Esc</kbd></button>'
      : `<div class="down"><div class="down-h"><b>Without ${esc(names.join(' and '))}</b><button type="button" class="btn sm" data-stop>Plug back in <kbd>Esc</kbd></button></div>
        ${dark.length + cut.length ? `${dark.length ? `<p><strong class="t-red">${dark.length} lose power</strong></p><div class="chips">${list(dark, 'dark')}</div>` : ''}${cut.length ? `<p><strong class="t-amber">${cut.length} lose the network</strong></p><div class="chips">${list(cut, 'cut')}</div>` : ''}` : '<p>Everything else keeps working.</p>'}</div>`;
  }
  el.innerHTML = html;
  el.classList.toggle('hidden', !html);
  const stop = $('[data-stop]', el);
  if (stop) stop.onclick = () => { stopModes(); look(); };
}

// ------------------------------------------------------------ names and post-its over the 3D view
let labelKey = '';
export function overlay() {
  if (!view?.ix || !S.site) return;
  const box = $('#labels');
  const items = show.labels ? [...S.site.racks.map(r => ({ k: 'rack', id: r.id, name: r.name })), ...S.site.devices.filter(d => !d.rack).map(d => ({ k: 'dev', id: d.id, name: d.name, st: trust(d), low: S.ix.model.get(d.id).kind === 'jack' }))] : [];
  const kk = JSON.stringify(items) + (S.outage ? [...S.lost.dark, '|', ...S.lost.cut] : '');
  if (kk !== labelKey) {
    labelKey = kk;
    const down = new Set([...S.lost?.dark || [], ...S.gone]), cut = new Set(S.lost?.cut);
    box.innerHTML = items.map(i => `<button type="button" tabindex="-1" class="lb ${i.k}${down.has(i.id) ? ' dark' : cut.has(i.id) ? ' cut' : ''}" ${go(i.k, i.id)}>${i.st && i.st !== 'checked' ? `<i class="st ${i.st}"></i>` : ''}${esc(i.name)}</button>`).join('');
    items.forEach((it, i) => { it.el = box.children[i]; it.hurt = down.has(it.id) || cut.has(it.id); });
    box._items = items;
  }
  const reach = Math.max(4, view.camera.position.distanceTo(view.controls.target) * 1.7);     // up close, names from the next room only get in the way
  const taken = [], W = $('#viewport').clientWidth, H = $('#viewport').clientHeight, sel = S.sel;
  const spots = (box._items || []).map(it => {
    const c = it.k === 'rack' ? view.rackTop(it.id) : view.centerOf(it.id);
    return { it, s: c && view.toScreen(c) };
  });
  // nearest first; a name that would sit on another one waits until you zoom in
  spots.sort((a, b) => rank(a) - rank(b));
  function rank({ it, s }) { return (sel && (sel.dev === it.id || sel.rack === it.id) ? -1e3 : it.hurt ? -200 : it.k === 'rack' ? -100 : it.low ? 100 : 0) + (s?.d || 1e4); }
  for (const { it, s } of spots) {
    const el = it.el, w = it.name.length * 6.4 + 14;
    const mine = sel && (sel.dev === it.id || sel.rack === it.id), ok = s && s.x > 0 && s.x < W && s.y > 0 && s.y < H && (mine || it.hurt || (it.k === 'rack' && s.d < reach * 1.5) || s.d < (it.low ? 6 : 70) && s.d < reach) && !(it.k === 'rack' && s.d < 2.2);
    const y = s && (it.k === 'rack' ? s.y - 14 : s.y - 18), b = s && [s.x - w / 2, y - 9, s.x + w / 2, y + 9];
    const free = ok && !taken.some(t => t[0] < b[2] && t[2] > b[0] && t[1] < b[3] && t[3] > b[1]);
    el.style.display = free ? '' : 'none';
    el.classList.toggle('sel', !!mine);
    if (free) { taken.push(b); el.style.transform = `translate(-50%, -50%) translate(${s.x.toFixed(1)}px, ${y.toFixed(1)}px)`; }
  }
  postits(W, H);
}
let noteKey = '';
function postits(W, H) {
  const box = $('#stickies'), id = S.sel?.dev, d = id && S.ix.dev.get(id), svg = $('#leaders');
  const on = show.notes && d && W > 620 && !modes.unplug && !modes.wire && !view.placing;
  const pages = on ? mentions(id) : [], k = on ? JSON.stringify([id, d.name, d.note, d.flag, pages.map(p => [p.id, p.title])]) : '';
  if (k !== noteKey) {
    noteKey = k;
    box.innerHTML = !on ? '' : `${d.note ? `<button type="button" class="sticky" data-note><span class="kind">${d.flag ? 'Flagged' : 'Note'}</span><h4>${esc(d.name)}</h4><p>${esc(d.note)}</p></button>` : '<button type="button" class="sticky add" data-note>Add a note</button>'}
      ${pages.length ? `<div class="sticky pages"><span class="kind">Pages</span><h4>Written about in</h4>${pages.slice(0, 4).map(p => `<button type="button" ${go('pg', p.id)}>${ic('page')}${esc(p.title || 'Untitled')}</button>`).join('')}${pages.length > 4 ? `<small>and ${pages.length - 4} more</small>` : ''}</div>` : ''}`;
    $$('[data-note]', box).forEach(b => { b.onclick = () => emit('note'); });
  }
  const s = on && view.toScreen(view.centerOf(id));
  svg.innerHTML = !s ? '' : $$('.sticky:not(.add)', box).map(el => {
    const x = box.offsetLeft + el.offsetLeft, y = box.offsetTop + el.offsetTop + 22, tx = Math.min(s.x, x - 24), ty = Math.max(0, Math.min(H, s.y));
    return `<path d="M${x} ${y} C ${(x + tx) / 2} ${y}, ${(x + tx) / 2} ${ty}, ${tx} ${ty}"/><circle cx="${tx}" cy="${ty}" r="3"/>`;
  }).join('');
}
export { h };
