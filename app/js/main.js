// Starts everything and holds it together: the top bar, menus, keyboard, panel sizes, and following links to things.
import { $, $$, I, dialog, download, emit, esc, menu, on, prefs, toast } from './core.js';
import { S, api, openSite, removeSel, resolveConflict, select, undo } from './store.js';
import { blankSite, demoSite } from './demo.js';
import { initScene, look, modes, run, startPlace, startWire, stopModes, unplug, view } from './scene.js';
import { initLeft, modelDialog, showLeft } from './ui/left.js';
import { duplicateSel, initProps, moveSel, show } from './ui/props.js';
import { createPage, flushPage, initPages } from './ui/pages.js';
import { initTabs, openTab, setMode, show3d } from './ui/tabs.js';
import { closeSearch, openSearch, setCommands } from './ui/search.js';
import { openImport } from './ui/import.js';
import { meMenu, signedOut, whoAmI } from './ui/account.js';

const body = document.body;

// ------------------------------------------------------------ sites
async function newSite(data) {
  const { id } = await api('POST', '/api/sites', { data });
  await openSite(id);
}
const askName = () => dialog('New site', '<label class="f">What\'s it called?<input name="name" required maxlength="80" placeholder="Main office"></label>', [{ label: 'Cancel' }, { label: 'Make it', primary: true, run: async (f) => { const n = f.elements.name.value.trim(); if (!n) return false; try { await newSite(blankSite(n)); showLeft('map'); } catch (e) { toast(e.message); return false; } } }]);
async function siteMenu(at) {
  const can = !S.ro, admin = S.me.role === 'admin';
  let list = [];
  try { list = await api('GET', '/api/sites'); } catch (e) { toast(`Can't list the sites: ${e.message}`); }
  menu(at, [{ head: 'Sites' }, ...list.map(s => ({ label: s.name, on: s.id === S.id, sc: `${s.devices}`, run: () => s.id !== S.id && openSite(s.id).catch(e => toast(e.message)) })), '-',
    can && { label: 'New site…', icon: 'plus', run: askName },
    can && { label: 'New copy of the demo', icon: 'home', run: () => newSite(demoSite()).catch(e => toast(e.message)) },
    can && { label: 'Import into this site…', icon: 'camera', run: () => openImport() },
    can && { label: 'Bring in a site file…', icon: 'up', run: importSite },
    { label: 'Save this site as a file', icon: 'down', run: () => { flushPage(); download(`${S.id}.ratsnest.json`, JSON.stringify(S.site, null, 1)); } }, admin && '-',
    admin && { label: 'Delete this site…', icon: 'trash', danger: true, run: () => dialog(`Delete ${S.site.name}?`, '<p>It goes to the trash folder next to the app\'s data, so it can be put back by hand.</p>', [{ label: 'Keep it' }, { label: 'Delete', danger: true, run: async () => { try { await api('DELETE', '/api/sites/' + S.id); await boot(true); } catch (e) { toast(e.message); } } }]) }]);
}
function importSite() {
  const inp = document.createElement('input');
  inp.type = 'file';
  inp.accept = '.json,application/json';
  inp.onchange = async () => {
    try {
      const d = JSON.parse(await inp.files[0].text());
      if (!Array.isArray(d.devices) || !Array.isArray(d.cables)) throw new Error('that isn\'t a Ratsnest site');
      const ids = [...d.devices, ...d.cables, ...(d.racks || []), ...(d.rooms || []), ...(d.pages || [])].map(x => x?.id);
      if (!ids.every(x => typeof x === 'string' && /^[\w-]+$/.test(x)) || d.cables.some(c => !c.a?.d || !c.b?.d)) throw new Error('something in it is damaged');
      await newSite({ ...blankSite(String(d.name || 'Imported site')), ...d });
    } catch (e) { toast(`Can't bring that in: ${e.message}`); }
  };
  inp.click();
}
async function boot(fresh) {
  try {
    const list = await api('GET', '/api/sites');
    const id = !fresh && list.find(s => s.id === prefs.get('site'))?.id || list[0]?.id;
    if (!id && S.ro) throw new Error('There\'s no site here yet. Somebody who can edit has to make one.');
    if (id) await openSite(id); else await newSite(demoSite());
    body.classList.remove('loading');
  } catch (e) {
    console.error(e);
    $('#viewport').innerHTML = `<div class="empty big"><b>Can't open the site</b><p>${esc(e.message)}</p><button class="btn primary" type="button">Try again</button></div>`;
    $('#viewport button').onclick = () => location.reload();
  }
}

// ------------------------------------------------------------ commands: the menus, the search box and the keyboard share these
const panel = (side) => { body.classList.toggle(side + '-off'); prefs.set(side + 'Off', body.classList.contains(side + '-off')); };
const theme = () => { const t = document.documentElement.dataset.theme === 'light' ? 'dark' : 'light'; document.documentElement.dataset.theme = t; prefs.set('theme', t); emit('theme'); look(); };
const connect = () => (S.sel?.port ? startWire(S.sel.dev, S.sel.port) : toast('Select a free port first, then connect it'));
const COMMANDS = [
  { label: 'New page', icon: 'plus', words: 'write document', run: () => createPage() },
  { label: 'Cable list', icon: 'table', words: 'table schedule csv labels', run: () => openTab('cables', 'doc') },
  { label: 'Add equipment', icon: 'box', words: 'device rack switch place', run: () => showLeft('add') },
  { label: 'Import photos, video, configs or a port map', icon: 'up', words: 'camera picture cisco excel csv pdf upload scan document', run: () => openImport() },
  { label: 'Draw a room', icon: 'room', run: () => startPlace({ kind: 'room' }) },
  { label: 'Make your own model', icon: 'pencil', words: 'custom switch', run: () => modelDialog() },
  { label: 'Unplug and see what goes down', icon: 'unplug', sc: 'P', words: 'outage simulate failure', run: () => { show3d(); run('unplug'); } },
  { label: 'X-ray', icon: 'xray', sc: 'X', run: () => { show3d(); run('xray'); } },
  { label: 'Show the whole site', icon: 'full', sc: 'Home', run: () => { show3d(); run('home'); } },
  { label: 'Checks', icon: 'checklists', words: 'problems weak spots', run: () => showLeft('checks') },
  { label: 'Light or dark', icon: 'sun', words: 'theme', run: theme },
];
const MENUS = {
  edit: () => [{ label: 'Undo', icon: 'undo', sc: 'Ctrl+Z', run: () => undo() }, { label: 'Redo', sc: 'Ctrl+Y', run: () => undo(true) }, '-', { label: 'Connect port', icon: 'cable', sc: 'C', run: connect }, { label: 'Move', icon: 'move', sc: 'G', run: moveSel }, { label: 'Another like it', icon: 'copy', sc: 'Shift+D', run: duplicateSel }, { label: 'Delete', icon: 'trash', sc: 'Del', danger: true, run: removeSel }],
  view: () => [{ label: 'Left panel', on: !body.classList.contains('left-off'), sc: 'T', run: () => panel('left') }, { label: 'Right panel', on: !body.classList.contains('right-off'), sc: 'N', run: () => panel('right') }, '-', { label: 'Cable list', icon: 'table', run: () => openTab('cables', 'doc') }, { label: 'Whole site', icon: 'full', sc: 'Home', run: () => run('home') }, { label: 'Rack front', icon: 'front', sc: '1', run: () => run('front') }, { label: 'Rack back', icon: 'back', sc: '3', run: () => run('back') }, { label: 'Plan', icon: 'top', sc: '7', run: () => run('top') }, '-', { label: 'Light theme', on: document.documentElement.dataset.theme === 'light', run: theme }],
};

/** follow a link to a thing: select it and fly there, or open the page */
function follow(el) {
  const { go: kind, id, port } = el.dataset;
  if (kind === 'pg') return openTab(id);
  if (kind === 'unplug') { show3d(); select({ dev: id }); return unplug(id); }
  if (modes.unplug && el.closest('#labels')) return unplug(id);
  const s = kind === 'dev' || kind === 'port' ? { dev: id, ...(port ? { port } : {}) } : { [kind]: id };
  const again = JSON.stringify(s) === JSON.stringify(S.sel);
  // a name in the 3D view, or a port of the device already shown on the right: only select it. A second click goes there.
  const stay = el.closest('#labels') || (el.closest('#props') && port && S.sel?.dev === id);
  if (!el.closest('#right')) show('sel');
  if (el.closest('#doc, .find')) show3d();
  select(s, { fly: again || !stay });
}

function keys(e) {
  const t = e.target, typing = t.matches?.('input, textarea, select, [contenteditable=true]') || t.isContentEditable, mod = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
  if (mod && k === 'k' && !t.isContentEditable) { e.preventDefault(); return openSearch(); }
  if (e.key === 'Escape' && !typing) { if (stopModes()) return look(); if (S.path) { S.path = false; return look(); } if (S.sel) return select(null); return; }
  if (typing) { if (e.key === 'Escape') t.blur(); return; }
  if (mod && k === 'z') { e.preventDefault(); return undo(e.shiftKey); }
  if (mod && k === 'y') { e.preventDefault(); return undo(true); }
  if (mod || e.altKey) return;
  const go = { '/': openSearch, f: () => view?.frame(S.sel), c: connect, g: moveSel, x: () => run('xray'), p: () => run('unplug'), i: () => run('path'), t: () => panel('left'), n: () => panel('right'), 1: () => run('front'), 3: () => run('back'), 7: () => run('top'), home: () => run('home'), delete: removeSel, r: () => view?.turn(), d: () => e.shiftKey && duplicateSel() }[k];
  if (go) { e.preventDefault(); go(); }
}

// ------------------------------------------------------------ panels you can drag wider
function splits() {
  for (const [v, d] of [['lw', 264], ['rw', 360], ['dw', 46]]) document.documentElement.style.setProperty('--' + v, prefs.get(v, d) + (v === 'dw' ? '%' : 'px'));
  $$('.split').forEach(s => s.addEventListener('pointerdown', e => {
    e.preventDefault();
    s.setPointerCapture(e.pointerId);
    s.classList.add('drag');
    const v = s.dataset.v, c = $('#center').getBoundingClientRect();
    let val = null;
    s.onpointermove = (m) => { val = v === 'lw' ? Math.max(200, Math.min(520, m.clientX - 4)) : v === 'rw' ? Math.max(260, Math.min(560, innerWidth - m.clientX - 4)) : Math.max(25, Math.min(75, (c.right - m.clientX) / c.width * 100)); document.documentElement.style.setProperty('--' + v, val + (v === 'dw' ? '%' : 'px')); };
    s.onpointerup = s.onpointercancel = () => { s.classList.remove('drag'); s.onpointermove = s.onpointerup = s.onpointercancel = null; if (val !== null) prefs.set(v, val); };
  }));
  for (const side of ['left', 'right']) body.classList.toggle(side + '-off', prefs.get(side + 'Off', false));
}

// ------------------------------------------------------------ go
$('#modes').innerHTML = `<button type="button" data-mode="3d" title="Only the 3D view">${I.mesh}3D</button><button type="button" data-mode="split" title="3D and page side by side">${I.split}Both</button><button type="button" data-mode="doc" title="Only the page">${I.page}Page</button>`;
splits();
await whoAmI().catch(() => {});      // before the panels: somebody who may only look gets fewer buttons
initTabs();
initScene();
initLeft();
initPages();
initProps();
setCommands(() => COMMANDS);
document.addEventListener('click', e => {
  const m = e.target.closest('[data-menu]');
  if (m) return m.dataset.menu === 'site' ? siteMenu(m) : m.dataset.menu === 'me' ? meMenu(m) : menu(m, MENUS[m.dataset.menu]());
  const pane = e.target.closest('[data-show]')?.dataset.show;
  if (pane) { body.dataset.pane = pane; return; }
  const g = e.target.closest('[data-go]');
  if (g && !e.defaultPrevented) return follow(g);
  // chips in a page carry their target themselves
  const a = e.target.closest('a.wl');
  if (a) { e.preventDefault(); follow({ dataset: { go: a.dataset.kind, id: a.dataset.id, port: a.dataset.port }, closest: (s) => a.closest(s) }); }
});
document.addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ') && e.target.matches?.('g[data-go]')) { e.preventDefault(); follow(e.target); } });
addEventListener('keydown', keys);
$('#find').onclick = openSearch;
$('#theme').onclick = theme;
on('show3d', show3d);
on('pane3d', () => { show3d(); body.dataset.pane = 'center'; });
on('open site', () => { $('#sitename').textContent = S.site.name; document.title = `${S.site.name} · Ratsnest`; });
on('open', () => { closeSearch(); });
on('save', () => { const el = $('#save'), s = S.save; el.dataset.s = s; el.textContent = { saved: 'Saved', saving: 'Saving', unsaved: 'Saving', offline: 'Not saved: is the server running?', conflict: 'Changed in another window', signedout: 'Signed out: not saved', refused: 'You may only look: not saved' }[s]; });
on('signedout', signedOut);
on('conflict', (rev) => dialog('Changed in another window', '<p>This site was saved from somewhere else since you opened it. Only one version can stay.</p>', [{ label: 'Take the other version', run: () => { resolveConflict(rev, false); } }, { label: 'Keep mine', primary: true, run: () => { resolveConflict(rev, true); } }]));
document.fonts.ready.then(() => Promise.all(["600 12px 'Atkinson Hyperlegible Mono'", "600 12px 'Atkinson Hyperlegible Next'"].map(f => document.fonts.load(f)))).catch(() => {}).then(() => boot());
Object.assign(window, { ratsnest: { S, get view() { return view; }, setMode } });      // for poking at it from the console
