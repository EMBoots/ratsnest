// Bringing things in, the part every source shares. A config, a port map or a photo each become a draft:
//   { devices: [{ key, name, kind, model, ip, mac, serial, rack, u, order, height, room, ports: { rj, sfp, poe, named, rough: only counted, not known }, map, sure, why, pic }],
//     cables: [{ a: { dev, port }, b, color, type, label, vlan, sure, why, pic }], hints: [{ dev, port, text, vlan }], racks: [{ name, u }],
//     vlans: [{ id, name }], notes: [text], sheets: [{ dev, rows }] }
// plan() lays a draft next to the site (what's new, what's already there, what clashes) and build() puts the ticked part in.
// No page, no 3D: tested in tests/import.test.mjs.
import { BUILTIN, JACKETS, PASSIVE, fits, isRacked, modelOf, portOf, portsOf } from '../catalog.js';
import { farEnd, fitsAt, indexOf, key, otherEnd, slots } from '../net.js';

export const SURE = 0.6;      // below this a row starts unticked
export const emptyDraft = () => ({ devices: [], cables: [], hints: [], racks: [], vlans: [], notes: [], sheets: [] });
export const norm = (s) => String(s ?? '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
/** "sw1.corp.example" is sw1; an address stays whole */
export const shortName = (s) => { s = String(s ?? '').trim(); return /^[\d.:a-f]+$/i.test(s) && /\d[.:]/.test(s) ? s : s.replace(/\([A-Z0-9]{8,}\)$/, '').replace(/^([^.\s]+)\.[\w.-]+$/, '$1'); };
const bare = (s) => norm(shortName(s));
const hex = (s) => { const h = String(s ?? '').toLowerCase().replace(/[^0-9a-f]/g, ''); return h.length === 12 ? h : ''; };

// ------------------------------------------------------------ guessing what something is
const KIND_WORDS = [
  ['panel', /patch\s*panel|\bpp[-_ ]?[a-z0-9]{1,3}\b|\bpanel\b|\bodf\b|keystone panel/i],
  ['jack', /\bjack\b|wall ?(plate|port|outlet|socket)|\bdrop\b|\bfaceplate\b/i],
  ['phone', /\bsep[0-9a-f]{12}\b|\bphones?\b|\bvoip\b|\bcp-\d{4}|polycom|yealink|\bvvx\b|snom\b/i],
  ['camera', /\bcam(era)?s?[-_ \d]*\b|\bcctv\b|\baxis\b|hikvision|dahua|\bipcam/i],
  ['ap', /\bw?aps?[-_ ]?\w{0,3}\d*\b|access ?point|\bair-|\bwifi\b|wi-fi|wireless|\bu(ap|6|7)\b|\baironet\b|\bc91\d\d/i],
  ['printer', /print|\bmfp\b|copier|laserjet/i],
  ['nvr', /\b[nd]vr\b|recorder/i],
  ['ups', /\bups\b|smart-?ups/i],
  ['pdu', /\bpdu\b|power strip/i],
  ['nas', /\bnas\b|\bsan\b|synology|qnap|\bstorage\b|netapp/i],
  ['firewall', /fire ?wall|\bfw\b|forti|\bfgt|\basa\b|pa-\d|palo ?alto|pfsense|opnsense|sonicwall|\bsrx/i],
  ['isp', /\bisp\b|\bmodem\b|\bont\b|\bwan circuit|\binternet\b|fibre hand|carrier|\bcomcast\b|\bverizon\b/i],
  ['switch', /switch|\bsw[-_ ]?\w*\b|\w*[-_]?sw\d*\b|catalyst|\bws-c|\bc9[2-6]\d\d|nexus|\bn9k|\bcore\b|\bex\d{4}|procurve|\busw\b|\bcrs\d/i],
  ['router', /router|\brtr\b|\bgw\b|gateway|\bisr\d|\basr\d/i],
  ['server', /server|\bsrv\b|srv[-_]?\w*|\besxi?\b|\bvm(ware|host)?\b|hyper-?v|\bhost\b|proxmox|\bdc\d+\b|poweredge|proliant|idrac|\bilo\b/i],
  ['pc', /\bpcs?\b|desktop|workstation|\bdesk\b|laptop|computer|reception/i],
  ['iot', /door|badge|sensor|\bhvac\b|thermostat|\btv\b|screen|display|controller|intercom|\bpos\b|\bclock\b/i],
];
export function kindOf(...texts) {
  for (const t of texts) if (t) for (const [k, re] of KIND_WORDS) if (re.test(String(t).replace(/_/g, ' '))) return k;
  return '';
}
const NOBODY = /^(-+|trunk|uplink|access( port)?|unused|not used|free|spare|empty|available|disabled|shut ?down|reserved|vlan ?\d*|users?|data|voice)$/i;
const BOXES = new Set(['switch', 'router', 'firewall', 'panel']);      // where the port number matters

// ------------------------------------------------------------ port names
const PREFIX = [[/^hundredgig(abit)?e(thernet)?/, 'hu'], [/^fortygig(abit)?e(thernet)?/, 'fo'], [/^twentyfivegig(abit)?e(thernet)?/, 'twe'], [/^tengig(abit)?e(thernet)?/, 'te'], [/^fivegig(abit)?e(thernet)?/, 'fi'],
  [/^twogig(abit)?e(thernet)?/, 'tw'], [/^gig(abit)?\s?e?(thernet)?/, 'gi'], [/^fast\s?e?(thernet)?/, 'fa'], [/^ethernet/, 'eth'], [/^et(?=\d)/, 'eth'], [/^management/, 'mgmt'], [/^port-channel/, 'po'], [/^port[\s-]*(?=\d)/, 'port'], [/^interface\s+/, '']];
/** GigabitEthernet1/0/24, "Gig 1/0/24" and gi1/0/24 are one port */
export function shortPort(name) {
  let s = String(name ?? '').trim().toLowerCase().replace(/^"|"$/g, '');
  for (const [re, to] of PREFIX) if (re.test(s)) { s = s.replace(re, to); break; }
  return s.replace(/\s+/g, '');
}
/** the numbers in a port name; the lane of a broken-out port (Ethernet49/1, Ethernet1/49/1) isn't one of them */
export function portNums(s) {
  const n = s.match(/\d+/g)?.map(Number);
  if (!n || !/^eth/.test(s)) return n;
  return n.length === 2 && n[0] > 16 && n[1] <= 4 || n.length === 3 && n[0] < 100 && n[1] > 8 && n[2] <= 4 ? n.slice(0, -1) : n;
}
/** 28 ports on one box are 24 and 4 uplinks */
export const splitPorts = (total) => { if ([8, 16, 24, 48].includes(total)) return [total, 0]; const rj = [48, 24, 16, 8].find(x => total > x && total - x <= 8) || total; return [rj, total - rj]; };
const FAST = /^(te|twe|fo|hu|xe|et-|sfp|qsfp|xgig|x\d|ten)/;
const data = (m) => portsOf(m).filter(p => !p.power && p.kind !== 'con' && !p.id.endsWith('r'));
/** which port of a model a name means → its id, or null when that isn't clear */
export function portId(m, name, map = null) {
  const s = shortPort(name), has = (id) => (id && portOf(m, id) ? id : null);
  if (map?.[s] && has(map[s])) return map[s];
  const all = data(m);
  if (!s) return all.length === 1 ? all[0].id : null;
  const said = String(name).trim().toLowerCase(), rear = /^(rear|back|r)\s*\d|\d\s*(r|rear|back)$/.test(said) && m.pass;
  const label = portsOf(m).find(p => p.id.toLowerCase() === s || norm(p.label) === norm(said));
  if (label) return label.id;
  const nums = portNums(s);
  if (s === 'wan' && has('wan1')) return 'wan1';
  if (!nums) return all.length === 1 ? all[0].id : null;
  const zero = /^(ge|xe|et|mge)-\d+\/\d+\/\d+/.test(s), n = nums.at(-1) + (zero ? 1 : 0), rj = all.filter(p => /^\d+$/.test(p.id)).length;
  if (rear) return has(n + 'r');
  // the middle number of 1/1/4 is the uplink module on Cisco and Juniper; elsewhere uplinks just count on past the copper ports
  if (/^[a-z]/.test(s) && (nums.length >= 3 && nums.at(-2) > 0 || FAST.test(s) && !(n > rj && has('sfp' + (n - rj))))) { const id = has('sfp' + n) || has('sfp' + (n - rj)); if (id) return id; }
  if (/^wan/.test(s)) return has('wan' + n);
  return has(String(n)) || has('sfp' + (n - rj)) || (all.length === 1 ? all[0].id : null);
}

// ------------------------------------------------------------ picking or making a model
export const POE = /poe|\d+(f|l|u|m)?ps?\b|\d+ux?\b(?=-|$)|\d+pd\b|\d[fl]?p-|720xp/i;
const inFront = (m) => portsOf(m).every(p => Math.abs(p.x) < (m.half ? 206 : 440) / 2 - 3 && Math.abs(p.y) < m.u * 44.45 / 2 - 5);
const SIZES = [2, 4, 5, 8, 16, 24, 48];
const LOOSE = { ap: 'ap', camera: 'cam', phone: 'phone', pc: 'pc', printer: 'printer', iot: 'iot' };
const DEFAULT = { router: 'router', isp: 'modem', nas: 'nas2', nvr: 'nvr', ups: 'ups2', pdu: 'pdu8' };
const byId = (id) => BUILTIN.find(m => m.id === id);
/** WS-C2960X-48TS-L has 48 ports, and its uplinks count on from there */
function sizeIn(name, high) {
  const n = +(name.match(/(?:^|[-_ ]|[A-Z])(8|10|12|16|24|48)(?=[A-Z-]|$)(?!-?U\b)/i)?.[1] || 0), rj = n === 10 ? 8 : n;
  return rj && high - rj <= 8 ? [rj, Math.max(4, high - rj)] : !rj && high > 24 ? splitPorts(high) : null;
}
/** a model for a new device: a built-in one if it's the same shape, else one with exactly its ports. high = highest port number the cables use, wan = how many WAN ports they do */
export function modelFor(d, high = 0, wan = 0) {
  const kind = d.kind || 'other', p = d.ports || {}, name = (d.model || '').trim();
  if (LOOSE[kind]) return byId(LOOSE[kind]);
  if (kind === 'jack') return byId((p.rj || high) > 1 ? 'jack2' : 'jack1');
  const named = p.named || [], rough = !named.length && (p.rough || !p.rj && !p.sfp), size = kind === 'switch' && rough && (sizeIn(name, high) || (p.rough && high > (p.rj || 0) + (p.sfp || 0) ? splitPorts(Math.max(high, 8)) : null)), wans = rough && ['router', 'firewall', 'isp'].includes(kind) ? wan : 0, all = size ? size[0] : p.rj || 0, rj = wans && !SIZES.includes(all) && SIZES.includes(all - wans) ? all - wans : all, sfp = size ? size[1] : p.sfp || 0, known = rj + sfp + named.length > 0;
  const has = (id) => wans <= (byId(id).named?.length || 0);
  if (kind === 'panel' && rj <= 48 && sfp <= 12) return byId(sfp && !rj ? 'fp12' : Math.max(rj, high) > 24 ? 'pp48' : 'pp24');
  if (kind === 'server' && !known) return byId((d.height || 1) > 1 ? 'srv2' : 'srv1');
  if (DEFAULT[kind] && !known && high <= data(byId(DEFAULT[kind])).length && has(DEFAULT[kind])) return byId(DEFAULT[kind]);
  if (kind === 'firewall' && !known && high <= 8 && has('fw')) return byId('fw');
  const poe = p.poe ?? (POE.test(name) ? rj : 0);
  const like = BUILTIN.filter(m => m.kind === kind && m.u === 1 && !named.length && (m.named?.length || 0) === wans && (known ? m.rj === rj && (m.sfp || 0) === sfp : (m.rj || 0) >= Math.max(high, 24) && m.rj <= 48) && (!known || !!m.poe === !!poe))[0];
  if (like && !name) return like;
  const n = known ? rj : like ? like.rj : Math.max(high, ['switch', 'panel'].includes(kind) ? 24 : 2), sf = known ? sfp : like?.sfp || 0;
  const rows = n > 1 ? Math.max(n > 12 ? 2 : 1, Math.ceil(n / 26)) : 1, sfpRows = sf > 2 ? Math.max(2, Math.ceil(sf / 26)) : 1;
  const m = { ...(like || { kind, depth: kind === 'switch' ? 300 : 260, color: kind === 'firewall' ? '#3a3f49' : '#2a2c31', psu: 1 }), name: name || (n + sf ? `${n || sf}-port ${kind === 'other' ? 'device' : kind}` : 'Rack device'), rj: n, rows, poe: Math.min(poe, n), speed: p.speed || '1G', sfp: sf, sfpRows, sfpSpeed: '10G' };
  if (named.length || wans) m.named = named.length ? named : Array.from({ length: wans }, (_, i) => `wan${i + 1}:WAN${wans > 1 ? ` ${i + 1}` : ''}`);
  if (kind === 'panel') Object.assign(m, { pass: true, psu: 0, num: 'row' });
  m.u = Math.max(1, Math.min(12, d.height || 1), Math.ceil((Math.max(rows, sfpRows) * 14.5 + 12) / 44.45));
  while (!inFront({ ...m }) && m.u < 13)      /* a copy: port positions are remembered per model object */ { m.rows++; if (m.sfp > 2) m.sfpRows++; if (m.rows * 14.5 + 12 > m.u * 44.45) m.u++; }
  delete m.id;
  return m;
}
/** a small box as half a rack unit's width, or null if its ports don't fit on that */
const halved = (m) => { if (m.half) return m; const { id, ...x } = m, o = { ...x, half: true }; return m.u === 1 && data(m).length <= 10 && inFront({ ...o }) ? o : null; };
const sameModel = (a, b) => ['half', 'name', 'kind', 'u', 'rj', 'sfp', 'poe'].every(k => (a[k] || 0) === (b[k] || 0)) && String(a.named || '') === String(b.named || '');

// ------------------------------------------------------------ several sources into one draft
const FIELDS = ['kind', 'model', 'ip', 'mac', 'serial', 'rack', 'u', 'order', 'height', 'room', 'member', 'pic'];
export function merge(drafts) {
  const out = emptyDraft(), names = new Map(), macs = new Map(), serials = new Map();
  const note = (o) => { for (const [m, k] of [[names, o.unnamed ? '' : bare(o.name)], [macs, hex(o.mac)], [serials, o.serial]]) if (k && !m.has(k)) m.set(k, o); };
  drafts.forEach((d, i) => {
    const to = new Map();
    for (const x of d.devices || []) {
      const same = (!x.unnamed && names.get(bare(x.name))) || macs.get(hex(x.mac)) || serials.get(x.serial);
      if (same) { for (const f of FIELDS) if (x[f] && !same[f]) same[f] = x[f]; if (x.ports && (!same.ports || same.ports.rough && !x.ports.rough)) { same.ports = x.ports; same.map = x.map; } if (!x.unnamed && same.unnamed) { same.name = x.name; same.unnamed = false; } if (x.sure > same.sure) { same.sure = x.sure; same.why = x.why; } note(same); to.set(x.key, same.key); continue; }
      const k = `${i}.${x.key}`;
      to.set(x.key, k);
      const o = { sure: 1, ...x, key: k };
      note(o);
      out.devices.push(o);
    }
    const end = (e) => ({ ...e, dev: to.get(e.dev) });
    for (const c of d.cables || []) if (to.has(c.a.dev) && (to.has(c.b.dev) || !c.b.dev)) out.cables.push({ sure: 1, ...c, a: end(c.a), b: end(c.b) });
    for (const h of d.hints || []) if (to.has(h.dev)) out.hints.push(end(h));
    for (const s of d.sheets || []) if (to.has(s.dev)) out.sheets.push(end(s));
    for (const v of d.vlans || []) { const o = out.vlans.find(q => q.id === v.id); if (!o) out.vlans.push({ ...v }); else if (!o.name) o.name = v.name; }
    for (const r of d.racks || []) if (r.name && !out.racks.some(q => norm(q.name) === norm(r.name))) out.racks.push(r);
    out.notes.push(...(d.notes || []));
  });
  stacks(out);
  readHints(out);
  return out;
}
/** Gi1/0/5 and Gi2/0/5 on one name are two boxes of a stack */
export const memberOf = (port) => { const m = shortPort(port).match(/^(?:gi|te|fa|twe|tw|fi|fo|hu)(\d)\/\d+\/\d+$/); return m ? +m[1] : null; };
function stacks(out) {
  const ends = [...out.cables.flatMap(c => [c.a, c.b]), ...out.hints], by = new Map();
  for (const e of ends) { const m = e.dev && memberOf(e.port); if (m) { if (!by.has(e.dev)) by.set(e.dev, new Set()); by.get(e.dev).add(m); } }
  for (const [k, set] of by) {
    const root = out.devices.find(d => d.key === k), name = shortName(root.name);
    if (/ \(\d\)$/.test(root.name) || root.kind && !['switch', 'router'].includes(root.kind)) continue;
    root.member ??= Math.min(...set);
    for (const m of set) if (m !== root.member) {
      let d = out.devices.find(x => norm(x.name) === norm(`${name} (${m})`));
      if (!d) out.devices.push(d = { key: `${k}.m${m}`, name: `${name} (${m})`, kind: root.kind, model: root.model, rack: root.rack, member: m, sure: root.sure, why: root.why });
      for (const e of ends) if (e.dev === k && memberOf(e.port) === m) e.dev = d.key;
    }
  }
}
/** port descriptions ("Uplink to SW-CORE gi1/0/1", "Lobby camera") for ports nothing else explained */
function readHints(out) {
  const taken = new Set(out.cables.flatMap(c => [c.a, c.b]).map(e => e.dev + ' ' + shortPort(e.port)));
  out.told = out.hints.filter(h => !taken.has(h.dev + ' ' + shortPort(h.port)));
}

// ------------------------------------------------------------ next to the site
/**
 * choice: { match: { key: site id | 'new' }, name: { key: text }, kind: { key: kind }, on: { id: yes or no }, to: { cable: device key, or site.<id> }, ports: { 'cable:a': port id } }
 * → { devices: [{ ...draft device, id, status: new|same|adds, fill, model, on }], cables: [{ status: new|same|taken|noport, text, on, … }], vlans, notes }
 */
export function plan(site, draft, choice = {}) {
  const ix = indexOf(site), byName = new Map(site.devices.map(d => [bare(d.name), d])), byMac = new Map(site.devices.filter(d => hex(d.mac)).map(d => [hex(d.mac), d])), bySerial = new Map(site.devices.filter(d => d.serial).map(d => [norm(d.serial), d]));
  const find = (d) => ix.dev.get(d.at) || ((!d.unnamed || choice.name?.[d.key]) && byName.get(bare(choice.name?.[d.key] ?? d.name))) || (d.serial && bySerial.get(norm(d.serial))) || byMac.get(hex(d.mac));
  const devices = [], used = new Set(), cables = draft.cables.map((c, i) => ({ ...c, id: 'c' + i }));
  const known = draft.devices.map(d => ({ ...d, kind: choice.kind?.[d.key] || d.kind }));

  // descriptions: name a device we know, or probably something nobody else told us about
  const mine = new Set(known.map(d => bare(d.name)));
  const names = [...known.map(d => ({ key: d.key, n: bare(d.name) })), ...site.devices.filter(s => !mine.has(bare(s.name))).map(s => ({ site: s, n: bare(s.name) }))].filter(x => x.n.length > 2).sort((a, b) => b.n.length - a.n.length);
  const told = new Map();
  for (const h of draft.told || []) {
    // whole words only: "sw1 port 3" isn't sw13, but "sw core" is SW-CORE
    const words = h.text.split(/[\s,;:()<>=]+/).map(bare).filter(Boolean), said = new Set(words.flatMap((w, i) => [w, w + (words[i + 1] || ''), w + (words[i + 1] || '') + (words[i + 2] || '')]));
    const hit = names.find(x => x.key !== h.dev && said.has(x.n));
    const end = { dev: h.dev, port: h.port };
    if (hit) {
      if (hit.site) { hit.key = 'site.' + hit.site.id; known.push({ key: hit.key, name: hit.site.name, kind: modelOf(site, hit.site).kind, at: hit.site.id, sure: 1, why: '' }); hit.site = null; }
      const port = h.text.match(/\b((?:gi|te|fa|eth?|twe|hu|fo|ge|xe|port|gigabitethernet|tengigabitethernet|ethernet)[\s-]*\d+(?:\/\d+)*)\b/i)?.[1];
      cables.push({ ...h.more, id: `h.${h.dev}.${h.port}`, a: end, b: { dev: hit.key, port }, vlan: h.vlan, sure: h.sure || 0.6, why: `The port's description says “${h.text}”` });
    } else {
      // a port map says it on purpose, a switch's port description may be years old
      const kind = kindOf(h.text) || (h.sure ? 'iot' : ''), text = h.text.slice(0, 60), one = LOOSE[kind] || kind === 'jack';
      if (!kind || kind === 'panel' || NOBODY.test(h.text)) continue;
      const nth = one ? (told.set(bare(text), (told.get(bare(text)) || 0) + 1), told.get(bare(text))) : 1, k = `hint.${bare(text)}.${nth}`;
      if (!known.some(d => d.key === k)) known.push({ key: k, name: nth > 1 ? `${text} ${nth}` : text, kind, sure: h.sure || 0.4, why: h.sure ? 'From the list' : 'Only a port description mentions it' });
      cables.push({ ...h.more, id: `h.${h.dev}.${h.port}`, a: end, b: { dev: k, port: '' }, vlan: h.vlan, sure: h.sure || 0.4, why: h.sure ? `The list says “${h.text}”` : `The port's description says “${h.text}”` });
    }
  }

  // a cable that went out of the picture, and the person said where to
  for (const c of cables) {
    const k = c.b.dev ? null : choice.to?.[c.id];
    if (!k) continue;
    if (k.startsWith('site.') && !known.some(d => d.key === k)) { const o = ix.dev.get(k.slice(5)); if (!o) continue; const twin = known.find(d => (choice.match?.[d.key] || find(d)?.id) === o.id); if (twin) { c.b = { dev: twin.key, port: '' }; continue; } known.push({ key: k, name: o.name, kind: ix.model.get(o.id).kind, at: o.id, sure: 1, why: '' }); }
    if (known.some(d => d.key === k)) { c.b = { dev: k, port: '' }; c.sure = 1; }
  }
  for (const d of known) if (choice.kind?.[d.key]) d.kind = choice.kind[d.key];
  // a firewall with no label, on the port where the map has a firewall: that's the one
  const end = (x) => x.dev && known.find(d => d.key === x.dev);
  for (const d of known) if (d.unnamed && !d.at && !choice.match?.[d.key] && !choice.name?.[d.key]) for (const c of cables) {
    const e = c.a.dev === d.key ? c.b : c.b.dev === d.key ? c.a : null, k = e && end(e), o = k && k.key !== d.key && (choice.match?.[k.key] ? ix.dev.get(choice.match[k.key]) : find(k)), id = o && portId(ix.model.get(o.id), e.port, k.map);
    if (!id) continue;
    const q = ix.at.get(key(o.id, id)), near = q && ix.dev.get(otherEnd(q, o.id, id).d), hit = [near, ix.dev.get(farEnd(ix, o.id, id)?.dev)].find(x => x && ix.model.get(x.id).kind === d.kind);
    if (hit && !known.some(x => x.at === hit.id)) { d.at = hit.id; break; }
  }
  // how high the port numbers go, for devices whose own ports nobody listed
  const high = new Map();
  for (const c of cables) for (const e of [c.a, c.b]) { const n = +(shortPort(e.port).match(/(\d+)(?:r|rear|back)?$/)?.[1] || 0); if (n > (high.get(e.dev) || 0) && n <= 96) high.set(e.dev, n); }
  const wan = new Map();
  for (const c of cables) for (const e of [c.a, c.b]) { const m = shortPort(e.port).match(/^wan(\d?)$/); if (m) wan.set(e.dev, Math.max(wan.get(e.dev) || 0, Math.min(4, +m[1] || 1))); }
  for (const d of known) {
    const want = choice.match?.[d.key], o = want === 'new' ? null : want ? ix.dev.get(want) : find(d), taken = o && used.has(o.id);
    const name = choice.name?.[d.key] ?? d.name, row = { ...d, name };
    if (o && !taken) {
      used.add(o.id);
      const fill = Object.fromEntries(['ip', 'mac', 'serial'].filter(k => d[k] && !o[k]).map(k => [k, d[k]]));
      const differs = [d.ip && o.ip && d.ip !== o.ip && `the map says ${o.ip}, this says ${d.ip}`].filter(Boolean).join('; ');
      Object.assign(row, { id: o.id, site: o, model: ix.model.get(o.id), says: d.model, fill, differs, status: Object.keys(fill).length ? 'adds' : 'same', on: true });
    } else Object.assign(row, { id: null, model: modelFor(d, high.get(d.key), wan.get(d.key)), says: d.model, status: 'new', on: d.sure >= SURE });
    row.on = choice.on?.[d.key] ?? row.on;
    devices.push(row);
  }

  // two small boxes said to be in the same rack unit sit side by side
  const units = new Map();
  for (const d of devices) if (!d.id && d.u && isRacked(d.model)) { const k = `${norm(d.rack || '')}:${d.u}`; units.set(k, [...(units.get(k) || []), d]); }
  for (const pair of units.values()) if (pair.length === 2 && pair.every(d => halved(d.model))) for (const d of pair) d.model = halved(d.model);

  // cables: work out both ports, then see what's in them already
  const dev = new Map(devices.map(d => [d.key, d])), busy = new Map(), rows = [];
  const free = (d, id) => !busy.has(key(d.key, id)) && !(d.id && ix.at.has(key(d.id, id)));
  const settle = (e, pick) => { const d = dev.get(e.dev); return { d, id: pick && portOf(d.model, pick) ? pick : portId(d.model, e.port, d.map) }; };
  const where = (d, id) => `${d.name} ${portOf(d.model, id)?.label || id}`;
  const order = cables.map((c, i) => [c, i]).sort((x, y) => (y[0].sure - x[0].sure) || x[1] - y[1]);
  for (const [c, i] of order) {
    if (!c.b.dev) { const a = settle(c.a, choice.ports?.[`${c.id}:a`]), q = a.d.id && a.id && ix.at.get(key(a.d.id, a.id)); rows.push({ ...c, i, a: { ...c.a, ...a }, b: { ...c.b, d: null, id: null }, status: q ? 'same' : 'loose', text: q ? 'The map has a cable in that port already' : 'Its other end isn\'t in sight', on: false }); continue; }
    const a = settle(c.a, choice.ports?.[`${c.id}:a`]), b = settle(c.b, choice.ports?.[`${c.id}:b`]);
    if (a.d === b.d) continue;
    // the same link told from the other end, or once more with less detail
    // (a photo's answer has one row per lead, so there several without port numbers are several leads)
    if (!(c.each && !a.id && !b.id) && rows.some(r => r.b.d && [[r.a, r.b], [r.b, r.a]].some(([p, q]) => p.d === a.d && q.d === b.d && (p.id === a.id || !a.id || !p.id) && (q.id === b.id || !b.id || !q.id) && (a.id && p.id === a.id || b.id && q.id === b.id || !a.id && !b.id)))) continue;
    const row = { ...c, i, a: { ...c.a, ...a }, b: { ...c.b, ...b }, status: 'new', text: '' };
    const run = (x, y) => x.d.id && y.d.id && x.id && (() => { const f = farEnd(ix, x.d.id, x.id); return f && f.dev === y.d.id && (!y.id || PASSIVE.has(y.d.model.kind) || f.port === y.id) && f; })();
    const direct = (x, y) => { const q = x.d.id && y.d.id && x.id && ix.at.get(key(x.d.id, x.id)), o = q && otherEnd(q, x.d.id, x.id); return o && o.d === y.d.id && (!y.id || o.p === y.id) ? q : null; };
    const there = direct(a, b) || direct(b, a), via = there ? null : run(a, b) || run(b, a);
    if (there || via) Object.assign(row, { status: 'same', text: via ? 'Already on the map, through a panel or jack' : 'Already on the map', cable: there?.id });
    else {
      // a server or a camera: any free port will do. On a switch the number matters, so that's left open.
      for (const e of [row.a, row.b]) if (!e.id && !BOXES.has(e.d.model.kind)) { e.id = data(e.d.model).find(p => free(e.d, p.id))?.id || null; if (e.id && data(e.d.model).length > 1) e.guess = true; }
      const lost = [row.a, row.b].filter(e => !e.id);
      if (lost.length) Object.assign(row, { status: 'noport', text: lost.map(e => (e.port ? `${e.d.name} has no port “${e.port}”` : `Which port on ${e.d.name}?`)).join('. ') });
      else {
        const pa = portOf(row.a.d.model, row.a.id), pb = portOf(row.b.d.model, row.b.id), bad = fits(pa, pb);
        const clash = [row.a, row.b].map(e => { const q = e.d.id && ix.at.get(key(e.d.id, e.id)); if (q) { const o = otherEnd(q, e.d.id, e.id); return { cable: q.id, text: `${where(e.d, e.id)} already goes to ${ix.dev.get(o.d)?.name || 'something deleted'}` }; } return busy.has(key(e.d.key, e.id)) ? { text: `${where(e.d, e.id)} is used twice in this` } : null; }).filter(Boolean);
        if (bad) Object.assign(row, { status: 'noport', text: bad });
        else if (clash.length) Object.assign(row, { status: 'taken', text: clash.map(x => x.text).join('. '), instead: clash.map(x => x.cable).filter(Boolean), twice: clash.some(x => !x.cable) });
      }
    }
    if (row.status === 'new') for (const e of [row.a, row.b]) busy.set(key(e.d.key, e.id), row);
    row.on = ['new', 'taken'].includes(row.status) && (choice.on?.[c.id] ?? (row.status === 'new' && c.sure >= SURE));
    rows.push(row);
  }
  rows.sort((x, y) => x.i - y.i);
  const vlans = draft.vlans.filter(v => v.id > 1 && v.id < 4095 && !site.vlans.some(o => o.id === v.id));
  return { devices, cables: rows, vlans, racks: draft.racks, notes: [...new Set(draft.notes)], sheets: draft.sheets };
}

// ------------------------------------------------------------ into the site
const VLAN_COLORS = ['#4a8ee6', '#a06ddb', '#d9a62e', '#3fae8f', '#d4605a', '#6db04a', '#e07fb0', '#5fb7d4'];
let count = 0;
const newId = (p) => `${p}${Date.now().toString(36)}${(count++).toString(36)}${Math.random().toString(36).slice(2, 5)}`;
/** put the ticked rows of a plan in. opts: { rack: id | 'new' }. → { devices: Map(key → id), added, wired, vlans } */
export function build(site, p, opts = {}) {
  const ids = new Map(), needs = new Set(p.cables.filter(c => c.on).flatMap(c => [c.a.dev, c.b.dev]));
  const take = p.devices.filter(d => d.id ? d.on || needs.has(d.key) : d.on || needs.has(d.key)), fresh = take.filter(d => !d.id);
  for (const v of p.vlans) site.vlans.push({ id: v.id, name: v.name || `VLAN ${v.id}`, color: VLAN_COLORS[site.vlans.length % VLAN_COLORS.length] });
  for (const d of take) if (d.id) { ids.set(d.key, d.id); if (d.on) Object.assign(site.devices.find(o => o.id === d.id), d.fill); }

  const taken = new Set(site.devices.map(d => d.name.toLowerCase()));
  const free = (name) => { let n = name || 'Unnamed device'; for (let i = 2; taken.has(n.toLowerCase()); i++) n = `${name || 'Unnamed device'} ${i}`; taken.add(n.toLowerCase()); return n; };
  const make = (d) => {
    let id = d.model.id;
    if (!id) { const m = site.models.find(x => sameModel(x, d.model)); id = m?.id || newId('m'); if (!m) site.models.push({ ...d.model, id }); }
    const o = { id: newId('d'), name: free(d.name.trim().slice(0, 80)), model: id };
    for (const k of ['ip', 'mac', 'serial']) if (d[k]) o[k] = String(d[k]).slice(0, 80);
    ids.set(d.key, o.id);
    return o;
  };
  place(site, fresh, make, p.racks, opts);

  let wired = 0;
  const drop = new Set(p.cables.filter(c => c.on && c.status === 'taken').flatMap(c => c.instead));
  site.cables = site.cables.filter(c => !drop.has(c.id));
  const full = new Set(site.cables.flatMap(c => [key(c.a.d, c.a.p), key(c.b.d, c.b.p)]));
  for (const c of p.cables) {
    if (!c.on || !['new', 'taken'].includes(c.status)) continue;
    const a = { d: ids.get(c.a.dev), p: c.a.id }, b = { d: ids.get(c.b.dev), p: c.b.id };
    if (!a.d || !b.d || full.has(key(a.d, a.p)) || full.has(key(b.d, b.p))) continue;
    full.add(key(a.d, a.p)); full.add(key(b.d, b.p));
    const pa = portOf(c.a.d.model, a.p), fibre = pa.kind === 'sfp' && portOf(c.b.d.model, b.p).kind === 'sfp', type = c.type || (pa.power ? 'power' : fibre ? 'other' : 'cat6');
    const o = { id: newId('c'), a, b, color: JACKETS[c.color] ? c.color : pa.power ? 'black' : fibre ? 'aqua' : 'grey', type, label: String(c.label || '').slice(0, 60) };
    if (c.vlan && site.vlans.some(v => v.id === +c.vlan)) o.vlan = +c.vlan;
    if (c.note) o.note = String(c.note).slice(0, 400);
    site.cables.push(o);
    wired++;
  }
  return { devices: ids, added: fresh.length, wired, vlans: p.vlans.length };
}

/** where new things go: racks by name, rooms by name, and the rest on clear floor to the right of everything */
function place(site, fresh, make, racks, opts) {
  const right = () => Math.max(-0.5, ...site.rooms.map(r => r.x + r.w / 2), ...site.racks.map(r => r.x + 0.5), ...site.devices.filter(d => !d.rack).map(d => (d.x || 0) + 0.7));
  const z0 = site.racks[0]?.z ?? 0, inRack = fresh.filter(d => isRacked(d.model)), loose = fresh.filter(d => !isRacked(d.model));
  const groups = new Map();
  for (const d of inRack) { const k = d.rack ? norm(d.rack) : ''; if (!groups.has(k)) groups.set(k, { name: d.rack, list: [] }); groups.get(k).list.push(d); }
  for (const [k, g] of groups) {
    const list = g.list.sort((a, b) => (b.u || 0) - (a.u || 0) || (a.order ?? 99) - (b.order ?? 99)), base = g.name || 'Imported rack';
    let r = k ? site.racks.find(x => norm(x.name) === k) : site.racks.find(x => x.id === opts.rack);
    const stand = (name, least) => {
      const said = racks.find(x => norm(x.name) === k)?.u, high = Math.max(0, ...list.map(d => (d.u || 0) + d.model.u - 1)), all = list.reduce((s, d) => s + d.model.u, 0), need = Math.max(least, said || 0, high, all);
      r = { id: newId('r'), name, kind: 'cabinet', u: said && said >= high ? Math.min(52, said) : [12, 24, 42, 52].find(u => u >= need) || 52, x: Math.round((right() + 0.9) * 100) / 100, z: z0, rot: 0 };
      site.racks.push(r);
    };
    if (!r) stand(base, 0);
    const put = (d) => {
      const ix = indexOf(site), t = slots(ix), m = d.model, tryAt = (u) => (m.half ? [0, 1] : [0]).find(s => fitsAt(ix, t, m, r.id, u, s));
      let u = d.u && tryAt(d.u) !== undefined ? d.u : 0;
      for (let n = r.u - m.u + 1; !u && n > 0; n--) if (tryAt(n) !== undefined) u = n;
      if (!u) return false;
      const slot = tryAt(u);
      site.devices.push({ ...make(d), rack: r.id, u, ...(m.half ? { slot } : {}) });
      return true;
    };
    let n = 2;
    for (const d of list) if (!put(d)) { stand(`${base} ${n++}`, d.model.u); put(d); }
  }

  const rooms = new Map();
  for (const d of loose) { const k = norm(d.room); if (!rooms.has(k)) rooms.set(k, []); rooms.get(k).push(d); }
  for (const [k, list] of [...rooms].sort((a, b) => !a[0] - !b[0])) {
    let r = k && site.rooms.find(x => norm(x.name) === k);
    const old = !!r, step = list.some(d => d.model.kind === 'pc') ? 1.7 : 1.1, cols = Math.ceil(Math.sqrt(list.length * 1.6));
    if (!r) {
      const w = Math.max(k ? 3 : 0, cols * step + 0.6), dd = Math.max(k ? 3 : 0, Math.ceil(list.length / cols) * step + 0.6), x = right() + (k ? 0 : 0.8);
      r = { id: newId('o'), name: String(list[0].room || '').slice(0, 60), x: x + w / 2, z: z0 + dd / 2 - 0.6, w, d: dd };
      if (k) site.rooms.push(r);
    }
    const nx = old ? Math.max(1, Math.floor((r.w - 0.4) / step)) : cols, nz = Math.ceil(list.length / nx), sz = old ? Math.min(step, (r.d - 0.4) / nz) : step;
    list.forEach((d, i) => {
      const px = r.x + ((i % nx) - (Math.min(nx, list.length) - 1) / 2) * Math.min(step, r.w / nx), pz = r.z + (Math.floor(i / nx) - (nz - 1) / 2) * sz;
      site.devices.push({ ...make(d), x: Math.round(px * 100) / 100, y: d.model.y || 0, z: Math.round(pz * 100) / 100, rot: 0 });
    });
  }
}
