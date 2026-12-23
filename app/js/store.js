// The open site, what's selected in it, undo and saving. Everything that changes a site goes through here.
import { $, emit, on, prefs, toast, uid } from './core.js';
import { indexOf, links, simulate } from './net.js';

export const S = { id: null, rev: 0, site: null, ix: null, sel: null, gone: new Set(), path: false, save: 'saved', me: { role: 'admin' }, ro: false };      // me: who's signed in; ro: they may only look
const HARDWARE = ['name', 'rooms', 'racks', 'devices', 'cables', 'models', 'vlans'];

export async function api(method, path, body) {
  const r = await fetch(path, { method, headers: { 'X-Ratsnest': '1', ...(body instanceof Blob ? {} : { 'Content-Type': 'application/json' }) }, body: body === undefined ? undefined : body instanceof Blob ? body : JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j.error || `The server answered ${r.status}`), { status: r.status, rev: j.rev });
  return j;
}

// ------------------------------------------------------------ opening
export async function openSite(id) {
  await flush();
  const { rev, data } = await api('GET', '/api/sites/' + encodeURIComponent(id));
  Object.assign(S, { id, rev, site: data, sel: null, path: false, gone: new Set() });
  undoStack.length = redoStack.length = 0;
  stuck = dirty = false;      // a clash belongs to the site it was in
  prefs.set('site', id);
  reindex();
  emit('open');
}
/** worked out once per version of the site */
function reindex() {
  S.ix = indexOf(S.site);
  S.ix.links = links(S.ix);
  S.ix.now = simulate(S.ix, new Set(), S.ix.links);
  if (S.sel && !exists(S.sel)) S.sel = null;
  for (const id of S.gone) if (!S.ix.dev.has(id) && !S.ix.cable.has(id)) S.gone.delete(id);
}
export function exists(s) {
  if (s.dev) return S.ix.dev.has(s.dev);
  if (s.cable) return S.ix.cable.has(s.cable);
  if (s.rack) return S.ix.rack.has(s.rack);
  return S.site.rooms.some(r => r.id === s.room);
}

// ------------------------------------------------------------ changing it
/** true, and says so, for somebody who may only look */
export function looking() { if (S.ro) toast('You can look at this but not change it'); return S.ro; }
const undoStack = [], redoStack = [];
const shot = () => JSON.stringify(Object.fromEntries(HARDWARE.map(k => [k, S.site[k]])));
let lastTag = '', lastAt = 0;
/** change the hardware: fn(site). Edits with the same tag in a row (typing in one box) undo as one. */
export function edit(fn, tag = '') {
  if (looking()) return emit('site');      // puts back whatever a field shows
  const before = shot();
  fn(S.site);
  if (shot() === before) return;
  const now = Date.now();
  if (!tag || tag !== lastTag || now - lastAt > 4000) { undoStack.push(before); if (undoStack.length > 100) undoStack.shift(); }
  lastTag = tag; lastAt = now;
  redoStack.length = 0;
  changed();
}
function changed() {
  if ($('#toast .btn')) $('#toast').classList.add('hidden');     // its Undo was for the change before this one
  reindex(); saveSoon(); emit('site');
}
export function undo(redo = false) {
  if (looking()) return;
  const [from, to] = redo ? [redoStack, undoStack] : [undoStack, redoStack];
  if (!from.length) return toast(redo ? 'Nothing to redo' : 'Nothing to undo');
  to.push(shot());
  Object.assign(S.site, JSON.parse(from.pop()));
  lastTag = '';
  changed();
}
/** change pages; they have their own undo (the editor's, and each page's history) */
export function editPages(fn) { if (looking()) return; fn(S.site.pages); saveSoon(); emit('pages'); }

export function select(sel, how = {}) {
  S.sel = sel && exists(sel) ? sel : null;
  if (!how.keepPath) S.path = false;
  emit('select', how);
}
export function removeSel() {
  const s = S.sel;
  if (!s || looking()) return;
  const undoIt = (text) => toast(text, { label: 'Undo', run: () => undo() });
  if (s.cable) { edit(x => { x.cables = x.cables.filter(c => c.id !== s.cable); }); return undoIt('Cable removed'); }
  if (s.dev) { const n = S.ix.dev.get(s.dev).name, wired = S.site.cables.some(c => c.a.d === s.dev || c.b.d === s.dev); edit(x => dropDevices(x, new Set([s.dev]))); return undoIt(`${n}${wired ? ' and its cables' : ''} removed`); }
  if (s.rack) { const r = S.ix.rack.get(s.rack); edit(x => { dropDevices(x, new Set(x.devices.filter(d => d.rack === s.rack).map(d => d.id))); x.racks = x.racks.filter(q => q.id !== s.rack); }); return undoIt(`${r.name} and everything in it removed`); }
  if (s.room) { edit(x => { x.rooms = x.rooms.filter(r => r.id !== s.room); }); undoIt('Room removed; what was in it stays'); }
}
function dropDevices(x, ids) {
  x.devices = x.devices.filter(d => !ids.has(d.id));
  x.cables = x.cables.filter(c => !ids.has(c.a.d) && !ids.has(c.b.d));
}
/** a name nobody has yet: "AP 3" after "AP 2" */
export function freeName(base) {
  const taken = new Set(S.site.devices.map(d => d.name.toLowerCase()));
  if (!taken.has(base.toLowerCase())) return base;
  for (let i = 2; ; i++) if (!taken.has(`${base} ${i}`.toLowerCase())) return `${base} ${i}`;
}

// ------------------------------------------------------------ pages
export const pageOf = (id) => S.site.pages.find(p => p.id === id);
export const kids = (parent) => S.site.pages.filter(p => (p.parent || null) === (parent || null)).sort((a, b) => a.order - b.order);
export function newPage({ title = '', body = '', parent = null } = {}) {
  const now = new Date().toISOString(), p = { id: uid('p'), parent, title, body, order: Math.max(-1, ...S.site.pages.map(x => x.order)) + 1, created: now, updated: now, history: [] };
  editPages(ps => ps.push(p));
  return p;
}
/** save a page's text; what it was before goes in its history (edits within ten minutes count as one) */
export function writePage(id, patch) {
  const p = pageOf(id);
  if (!p || S.ro || Object.entries(patch).every(([k, v]) => p[k] === v)) return;
  const now = new Date(), last = p.history?.[0];
  if (p.body && (!last || now - new Date(last.at) > 6e5) && patch.body !== undefined) p.history = [{ at: now.toISOString(), was: p.updated, title: p.title, body: p.body }, ...(p.history || [])].slice(0, 40);
  editPages(() => Object.assign(p, patch, { updated: now.toISOString() }));
}
export function removePage(id) {
  if (looking()) return;
  const all = [...S.site.pages], gone = new Set([id]);
  for (let n = 0; n !== gone.size;) { n = gone.size; for (const p of all) if (gone.has(p.parent)) gone.add(p.id); }
  const title = pageOf(id).title || 'Untitled', lost = all.filter(p => gone.has(p.id));
  editPages(ps => ps.splice(0, ps.length, ...ps.filter(p => !gone.has(p.id))));
  toast(gone.size > 1 ? `“${title}” and ${gone.size - 1} under it deleted` : `“${title}” deleted`, { label: 'Undo', run: () => editPages(ps => ps.push(...lost)) });
}
export function movePage(id, parent, before = null) {
  for (let p = parent; p; p = pageOf(p)?.parent) if (p === id) return toast('A page can\'t go inside itself');
  editPages(() => {
    const row = kids(parent).filter(p => p.id !== id), i = before ? row.findIndex(p => p.id === before) : row.length;
    row.splice(i < 0 ? row.length : i, 0, pageOf(id));
    pageOf(id).parent = parent || null;
    row.forEach((p, k) => { p.order = k; });
  });
}
/** pages that link to a device, rack or cable */
export function mentions(id) {
  const re = new RegExp(`(?:\\[\\[|\\{\\{)(?:dev|port|rack|cable|ports|cables):${id.replace(/[^\w-]/g, '')}(?=[:|\\]}])`);
  return S.site.pages.filter(p => re.test(p.body));
}

// ------------------------------------------------------------ saving
let timer = 0, busy = null, dirty = false, stuck = false;
const say = (s) => { S.save = s; emit('save'); };
function saveSoon() { dirty = true; if (stuck) return; say('unsaved'); clearTimeout(timer); timer = setTimeout(flush, 700); }
export async function flush() {
  clearTimeout(timer);
  while (busy) await busy;
  if (!dirty || stuck) return;
  dirty = false;
  const id = S.id;
  if (S.save !== 'signedout') say('saving');
  busy = api('PUT', '/api/sites/' + encodeURIComponent(id), { rev: S.rev, data: S.site })
    .then(({ rev }) => { if (S.id === id) S.rev = rev; say(dirty ? 'unsaved' : 'saved'); })
    .catch(e => {
      dirty = true;
      if (e.status === 409) { stuck = true; say('conflict'); emit('conflict', e.rev); }
      else if (e.status === 401) { if (S.save !== 'signedout') emit('signedout'); say('signedout'); timer = setTimeout(flush, 5000); }      // keeps trying: they sign in again in another tab
      else if (e.status === 403) { stuck = true; say('refused'); } else { say('offline'); timer = setTimeout(flush, 5000); }
    }).finally(() => { busy = null; });
  await busy;
}
export function resolveConflict(rev, mine) {
  stuck = false;
  if (mine) { S.rev = rev; dirty = true; return flush(); }
  dirty = false;
  return openSite(S.id).then(() => say('saved'));
}
addEventListener('beforeunload', e => { if (dirty || busy) { flush(); e.preventDefault(); } });
addEventListener('focus', async () => {
  if (!S.id || dirty || busy || stuck) return;
  try { const { rev } = await api('GET', '/api/sites/' + encodeURIComponent(S.id)); if (rev !== S.rev && !dirty && !busy) { await openSite(S.id); toast('Updated with changes from another window'); } } catch { /* the server is off; saving will say so */ }
});
export { on };
