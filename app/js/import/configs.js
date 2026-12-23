// Reading switch, router and firewall configs, and the neighbour lists they print. Everything happens in the browser: a config is full
// of passwords, so it's never sent anywhere, and only names, ports, VLANs and addresses are taken out of it.
//   Cisco IOS / IOS-XE / NX-OS / ASA, Arista EOS, Dell OS10 and others that look like them; Aruba AOS-CX and AOS-S (ProCurve); Juniper Junos;
//   MikroTik RouterOS; FortiGate; Palo Alto; pfSense / OPNsense; EdgeOS / VyOS; UniFi (device list as JSON)
// No page: tested in tests/import.test.mjs.
import { POE, emptyDraft, kindOf, portNums, shortName, shortPort, splitPorts } from './draft.js';
import { parseXml } from './files.js';

const clean = (s) => String(s ?? '').trim().replace(/^"(.*)"$/s, '$1').replace(/\\"/g, '"').trim();
const isMask = (s) => /^\d+\.\d+\.\d+\.\d+$/.test(s || '');
const ipOnly = (s) => String(s || '').match(/\b\d{1,3}(?:\.\d{1,3}){3}\b/)?.[0] || '';
const roundUp = (n) => [0, 1, 2, 4, 5, 8, 10, 12, 16, 24, 28, 32, 48, 52].find(x => x >= n) ?? n;
/** "10,20-22" → [10, 20, 21, 22] */
export const range = (s) => String(s || '').split(',').flatMap(p => { const m = p.trim().match(/^(\d+)(?:-(\d+))?$/); if (!m) return []; const a = +m[1], b = +(m[2] || a); return b - a > 4096 || b < a ? [] : Array.from({ length: b - a + 1 }, (_, i) => a + i); });

/** text → { platform, draft } or null when it isn't a config we know */
export function readConfig(text, file = '') {
  text = String(text).replace(/^\ufeff/, '').replace(/\r\n?/g, '\n').replace(/ ?--+ ?more ?--+ ?[\b ]*/gi, '').replace(/\x1b\[[\d;?]*[A-Za-z]/g, '');
  const base = file.replace(/\.[a-z0-9]{1,5}$/i, '').replace(/[-_ ]?(running|startup|config|cfg|confg|backup|show|tech|run)\b.*$/i, '').trim();
  const head = text.trimStart().slice(0, 1);
  let r = null;
  if (head === '{' || head === '[') r = unifi(text);
  if (!r && head === '<') r = xml(text);
  if (!r && /^\s*config system (global|interface)|^#config-version=F/m.test(text)) r = fortigate(text);
  if (!r && (/by RouterOS/.test(text) || /^\/(interface|ip address|system identity)\b/m.test(text))) r = mikrotik(text);
  if (!r && /^set deviceconfig |^set network interface ethernet /m.test(text)) r = paloSet(text);
  if (!r && (/^set (system|interfaces|vlans|version|groups|chassis) /m.test(text) || /^\s*(system|interfaces|chassis) \{/m.test(text))) r = junos(text);
  if (!r && (/^; ?\S+ Configuration Editor/m.test(text) || /^ +(untagged|tagged) [A-Za-z]?\d/m.test(text))) r = procurve(text);
  if (!r && (/^interface \S+/im.test(text) || /^(hostname|switchname) \S+/m.test(text))) r = ios(text);
  const prompt = text.match(/^([A-Za-z][\w.-]{1,62})(?:\([\w-]+\))?[#>] ?(?:sh|show|display|terminal)\b/m)?.[1] || text.match(/^\S+@([\w.-]+)[>#]/m)?.[1];
  const near = neighbours(text), more = shows(text);
  if (!r && !near.length) return null;
  r ||= { platform: 'Neighbour list', kind: '', ifaces: [], vlans: [] };
  r.name ||= prompt || base || 'Unnamed switch';
  Object.assign(r, Object.fromEntries(Object.entries(more).filter(([k, v]) => v && !(k !== 'vlans' && r[k]))), { vlans: [...(r.vlans || []), ...more.vlans] });
  return { platform: r.platform, draft: toDraft(r, near) };
}

// ------------------------------------------------------------ what a parser found → a draft
// r: { name, platform, kind, model, serial, ip, vlans: [{ id, name }], ifaces: [{ name, desc, ip, vlan, trunk, native, off, speed }], models: { member: model }, ports?, extra?: devices, cables }
const NOT_PORTS = /^(vlan|vl\d|lo|loop|po\d|port-?ch|bundle|ae\d|lag|trk|tu|tunnel|null|nve|bvi|bdi|bridge|br\d|irb|mgmt|ma\d|management|oob|app|vme|me\d|fxp|ucse|virtual|dialer|cell|wlan|wg|ovpn|enc|gif|gre|pppoe|ssl|fortilink|npu|modem|bond|pfsync|service-|async|embedded|control|in-?band|st0|jsrv|hvi|wlc)/i;
const member = (s) => { const m = s.match(/(\d+)\/(\d+)\/(\d+)$/); return m && !/^(ge|xe|et|mge)-/.test(s) ? +m[1] : /^(ge|xe|et|mge)-/.test(s) ? +s.match(/-(\d+)/)[1] : null; };
function toDraft(r, near) {
  const out = emptyDraft(), ports = (r.ifaces || []).filter(i => !NOT_PORTS.test(i.name) && !/\.\d+$/.test(i.name)).map(i => ({ ...i, s: shortPort(i.name) }));
  for (const n of near) if (n.local && !NOT_PORTS.test(n.local) && !ports.some(p => p.s === shortPort(n.local))) ports.push({ name: n.local, s: shortPort(n.local), partial: true });
  const members = new Map();
  for (const p of ports) { const m = member(p.s) ?? -1; if (!members.has(m)) members.set(m, []); members.get(m).push(p); }
  // 1/0/x and 2/0/x are two boxes in a stack; a stray 0/0 management port isn't a box of its own
  let boxes = [...members].sort((a, b) => a[0] - b[0]);
  const stack = boxes.filter(([m, list]) => m >= 0 && list.length > 2);
  if (stack.length) boxes = stack.length > 1 || boxes.length > 1 ? stack : boxes;
  if (!boxes.length) boxes = [[-1, []]];
  const of = new Map(), name = shortName(clean(r.name)), kind = r.kind || kindOf(r.model, name) || 'switch';
  boxes.forEach(([m, list], i) => {
    const model = clean(r.models?.[m] || r.model || ''), shape = r.ports ? { ...r.ports } : shapeOf(list, model, r), key = 'd' + i;
    out.devices.push({ key, name: i ? `${name} (${m})` : name, kind, model: model.slice(0, 60), serial: i ? '' : clean(r.serial), ip: i ? '' : ipOnly(r.ip) || pickIp(r.ifaces || []), mac: i ? '' : r.mac || '', ports: { rj: shape.rj, sfp: shape.sfp, named: shape.named, poe: shape.poe ?? (POE.test(model) ? shape.rj : r.poe ? shape.rj : 0) }, map: shape.map, member: m > 0 ? m : undefined, sure: 1, why: `From its ${r.platform} config` });
    for (const p of list) of.set(p.s, key);
  });
  const by = new Map(ports.map(p => [p.s, p])), at = (s) => ({ dev: of.get(s) || 'd0', port: s }), seen = new Map();
  for (const n of near) {
    const s = shortPort(n.local), nm = shortName(clean(n.name)) || n.mac || n.ip;
    if (!s || !nm || NOT_PORTS.test(s)) continue;
    const id = nm.toLowerCase();
    if (!seen.has(id)) { seen.set(id, 'n' + seen.size); out.devices.push({ key: seen.get(id), name: nm, kind: neighbourKind(n, nm), model: modelName(n.platform), ip: ipOnly(n.ip), mac: n.mac || '', sure: 0.95, why: `${name} sees it on ${n.local}` }); }
    const dst = seen.get(id), k = out.devices.find(d => d.key === dst).kind, theirs = clean(n.port), mac = /^([0-9a-f]{2}[:.-]?){6}$/i.test(theirs.replace(/\./g, ''));
    const v = by.get(s)?.vlan;
    // a phone or camera gives its MAC address or "Port 1" as the port it's on
    out.cables.push({ a: at(s), b: { dev: dst, port: mac || ['phone', 'ap', 'camera'].includes(k) ? (k === 'phone' ? 'LAN' : '') : theirs }, vlan: by.get(s)?.trunk ? null : v || null, sure: 0.95, why: `${name} sees it as a neighbour on ${n.local}` });
  }
  if (r.extra) { out.devices.push(...r.extra.devices); out.cables.push(...r.extra.cables); }
  for (const p of ports) if (p.desc && !p.off) out.hints.push({ ...at(p.s), text: clean(p.desc), vlan: p.trunk ? null : p.vlan || null });
  for (const v of r.vlans || []) if (v.id > 1 && !(v.id >= 1002 && v.id <= 1005)) { const o = out.vlans.find(x => x.id === v.id); if (!o) out.vlans.push({ id: v.id, name: clean(v.name) }); else o.name ||= clean(v.name); }
  for (const p of ports) for (const v of [p.vlan, p.voice]) if (v > 1 && !out.vlans.some(x => x.id === v)) out.vlans.push({ id: v, name: '' });
  const told = ports.filter(p => p.desc || p.vlan || p.trunk || p.ip);
  if (told.length) for (const d of out.devices.filter(x => /^d\d/.test(x.key))) { const rows = told.filter(p => of.get(p.s) === d.key).map(p => ({ port: p.name, text: clean(p.desc), vlan: p.trunk ? `Trunk${p.trunk !== true ? ` ${p.trunk}` : ''}` : [p.vlan, p.voice && `voice ${p.voice}`].filter(Boolean).join(', '), ip: p.ip || '', off: !!p.off })); if (rows.length) out.sheets.push({ dev: d.key, platform: r.platform, rows }); }
  if (/^ge-|^xe-/.test(ports[0]?.s || '')) out.notes.push('Juniper counts ports from 0 and Ratsnest from 1, so ge-0/0/0 is Port 1 here.');
  const how = { 'Juniper Junos': 'show lldp neighbors', 'MikroTik RouterOS': '/ip neighbor print detail', 'Aruba AOS-CX': 'show lldp neighbor-info', 'Aruba AOS-S (ProCurve)': 'show lldp info remote-device' }[r.platform] || (/Cisco (IOS|NX)|Arista/.test(r.platform) ? 'show lldp neighbors detail' : '');
  if (!near.length && ports.length > 1 && !r.extra) out.notes.push(`${name}'s config doesn't say what's plugged in where.${how ? ` Add the output of “${how}” to get its cables.` : ''}`);
  return out;
}
function modelName(p) { return clean(p).replace(/^cisco\s+/i, '').replace(/,.*$/, '').split('\n')[0].slice(0, 40); }
function neighbourKind(n, nm) {
  const caps = String(n.caps || ''), text = `${n.platform || ''} ${n.descr || ''}`;
  if (/phone|telephone|\bT\b/i.test(caps) && !/trans/i.test(caps) || /^sep[0-9a-f]{12}$/i.test(nm)) return 'phone';
  if (/wlan|access ?point|\bW\b/i.test(caps) || /\bair-|\bc91\d\d|aironet|access point|\buap|\bu6|\bu7/i.test(text)) return 'ap';
  const said = kindOf(text) || kindOf(nm);
  if (said) return said;
  if (/switch|bridge|\bS\b|\bB\b/i.test(caps)) return 'switch';
  if (/router|\bR\b/i.test(caps)) return 'router';
  if (/^((gi|te|fa|twe|fo|hu|ge-|xe-|et-)\S*\d|ethernet ?\d|\d+\/\d+)/i.test(n.port || '')) return 'switch';
  return /linux|windows|vmware|esx/i.test(text) ? 'server' : 'iot';
}
function pickIp(ifaces) {
  const l = ifaces.filter(i => ipOnly(i.ip)), v = l.filter(i => /^vl|irb|vlan/i.test(i.name));
  const p = l.find(i => /mgmt|manage/i.test(i.desc || '')) || v.find(i => !/vlan ?1$/i.test(i.name)) && v.length <= 2 && v.at(-1) || l.find(i => /^(mgmt|ma|management|me|fxp|lo)/i.test(i.name)) || v[0] || l.find(i => !/wan/i.test(i.name + (i.desc || ''))) || l[0];
  return ipOnly(p?.ip);
}
/** which interface is which hole: { rj, sfp, named, map: { gi1/0/1: '1', te1/1/1: 'sfp1' } } */
export function shapeOf(list, model, r) {
  const map = {}, up = [], main = [], named = [], copper = /\d+(x|t)[tpu]|-\d+[tpu]|\dTX/i.test(model);
  const zero = /^(ge|xe|et|mge)-/, fast = (s) => /^(te|twe|fo|hu|sfp|qsfp|xe|et-)/.test(s);
  for (const p of list) {
    const nums = portNums(p.s) || [];
    if (!nums.length || r.named) { named.push(p); continue; }
    (/^[a-z]/.test(p.s) && nums.length >= 3 && nums.at(-2) > 0 ? up : main).push({ ...p, n: nums.at(-1) + (zero.test(p.s) ? 1 : 0) });
  }
  // Fa0/1-24 with Gi0/1-2, or Gi1/0/1-24 with Te1/0/25: the faster few are the uplinks
  const kinds = new Map();
  for (const p of main) { const k = p.s.match(/^[a-z-]*/)[0]; if (!kinds.has(k)) kinds.set(k, []); kinds.get(k).push(p); }
  if (kinds.size > 1) {
    const [big] = [...kinds].sort((a, b) => b[1].length - a[1].length)[0];
    for (const [k, l] of kinds) if (k !== big && (l.length < kinds.get(big).length || fast(l[0].s))) for (const p of l) { main.splice(main.indexOf(p), 1); up.push(p); }
  }
  if (up.some(p => main.some(q => q.n === p.n)) || !up.length) { /* numbered on their own */ } else { const low = Math.min(...up.map(p => p.n)); if (low > 8) for (const p of up) p.n -= low - 1; }
  const count = Math.max(0, ...main.map(p => p.n)), slots = new Set(main.map(p => (portNums(p.s) || []).slice(0, -1).join('/')));
  let rj = 0, sfp = 0;
  if (slots.size > 1 || main.some(p => p.n < 1)) {      // line cards, or a router that counts from 0: in the order they're listed
    main.forEach((p, i) => { map[p.s] = String(i + 1); });
    rj = main.length;
  } else if (main.length) {
    const total = r.partial || main.some(p => p.partial) ? roundUp(count) : count, allFast = main.every(p => fast(p.s) || p.fast) && !copper;
    if (allFast) { sfp = total; for (const p of main) map[p.s] = 'sfp' + p.n; } else {
      [rj, sfp] = up.length ? [total, 0] : splitPorts(total);
      for (const p of main) map[p.s] = p.n > rj ? 'sfp' + (p.n - rj) : String(p.n);
    }
  }
  const from = sfp;
  for (const p of up) { map[p.s] = 'sfp' + (from + Math.max(1, p.n)); sfp = Math.max(sfp, from + Math.max(1, p.n)); }
  // wan1, dmz, igb0: ports with names of their own (letters and digits only, so the id is safe everywhere)
  const names = named.map(p => { const id = p.s.replace(/[^a-z0-9]/g, '') || 'port'; map[p.s] = id; return `${/^\d+$/.test(id) ? 'p' + id : id}:${(p.label || p.name).replace(/:/g, ' ')}`; });
  return { rj, sfp, named: names.length ? names.slice(0, 48) : undefined, map };
}

// ------------------------------------------------------------ Cisco and the many that look like it
function ios(text) {
  const cx = /ArubaOS-CX|^\s+vlan (access|trunk (native|allowed)) /m.test(text), nx = /^switchname |^feature |^vdc /m.test(text), eos = /Arista|\(.*EOS-|^spanning-tree mode mstp[\s\S]*^interface Ethernet1$/m.test(text) && !nx, asa = /^ASA Version|^\s+nameif /m.test(text);
  const r = { platform: cx ? 'Aruba AOS-CX' : nx ? 'Cisco NX-OS' : eos ? 'Arista EOS' : asa ? 'Cisco ASA' : 'Cisco IOS', ifaces: [], vlans: [], models: {} };
  r.name = text.match(/^(?:hostname|switchname) (\S+)/m)?.[1];
  let at = null, vl = null, brief = false;
  for (const line of text.split('\n')) {
    let m;
    if (/^\S/.test(line)) {
      at = vl = null;
      if (/^VLAN\s+Name\s+Status/i.test(line)) { brief = true; continue; }
      if (brief && (m = line.match(/^(\d{1,4})\s+(\S.*?)\s+(active|act\/\S+|suspended|sus\/\S+)\b/))) { r.vlans.push({ id: +m[1], name: m[2] }); continue; }
      if (/[#>]/.test(line)) brief = false;
      if ((m = line.match(/^interface (?!range)(\S.*?)\s*$/i))) {
        const s = shortPort(m[1]);
        at = r.ifaces.find(i => shortPort(i.name) === s);
        if (!at) { at = { name: m[1], vlan: null }; r.ifaces.push(at); }
      } else if ((m = line.match(/^vlan ([\d,-]+)\s*$/i))) { const ids = range(m[1]); vl = ids.length === 1 ? { id: ids[0], name: '' } : null; r.vlans.push(...(vl ? [vl] : ids.map(id => ({ id, name: '' })))); }
      else if ((m = line.match(/^switch (\d+) provision (\S+)/))) r.models[m[1]] = m[2].toUpperCase();
      else if ((m = line.match(/^license udi pid (\S+) sn (\S+)/))) { r.model ||= m[1]; r.serial ||= m[2]; }
      else if ((m = line.match(/^! device: \S+ \((\S+?),/))) r.model ||= m[1];
      continue;
    }
    const s = line.trim();
    if (vl && (m = s.match(/^name (.+)$/))) vl.name = clean(m[1]);
    if (!at) continue;
    if ((m = s.match(/^description (.+)$/i))) at.desc = clean(m[1]);
    else if ((m = s.match(/^nameif (\S+)/))) at.desc ||= m[1];
    else if ((m = s.match(/^ip address (\d\S+)/))) at.ip ||= m[1];
    else if (s === 'shutdown') at.off = true;
    else if ((m = s.match(/^switchport access vlan (\d+)|^vlan access (\d+)/))) at.vlan = +(m[1] || m[2]);
    else if ((m = s.match(/^switchport voice vlan (\d+)/))) at.voice = +m[1];
    else if (/^switchport mode trunk|^vlan trunk native/.test(s)) at.trunk ||= true;
    else if ((m = s.match(/^(?:switchport trunk allowed vlan|vlan trunk allowed) (?:add )?([\d,-]+|all)/))) at.trunk = typeof at.trunk === 'string' ? `${at.trunk},${m[1]}` : m[1];
    else if (/^switchport mode access/.test(s)) { at.trunk = null; at.access = true; }
  }
  for (const i of r.ifaces) if (i.access) i.trunk = null;
  const sw = cx || nx || eos || /^\s+switchport|^spanning-tree|^vtp /m.test(text);
  r.kind = asa ? 'firewall' : sw ? 'switch' : r.ifaces.some(i => i.ip && !NOT_PORTS.test(i.name)) ? 'router' : '';
  if (/^\s+power inline (?!never)/m.test(text)) r.poe = true;
  return r;
}

// ------------------------------------------------------------ what "show version", "show inventory" and friends add
function shows(text) {
  const g = (re) => clean(text.match(re)?.[1]);
  const model = g(/^Model [Nn]umber\s*:\s*(\S+)/m) || g(/^\s*cisco (?:Nexus\d* )?((?:WS-|C|N\dK-|ISR|ASR|CISCO)[\w/+-]+)[^\n]*(?:processor|Chassis)/im) || g(/^Hardware:\s+([\w-]+)/m) || g(/^PID:\s*([\w/+-]+)/m) || g(/^Model:\s*(\S+)/m) || g(/^Arista (DCS-\S+)/m);
  const serial = g(/^System [Ss]erial [Nn]umber\s*:\s*(\S+)/m) || g(/^PID:[^\n]*SN:\s*(\S+)/m) || g(/^Serial [Nn]umber\s*:\s*(\S+)/m) || g(/^Processor board ID (\S+)/m);
  return { model, serial, vlans: [] };
}
const FIELD = [
  ['local', /^(local (intf|interface|port id|port)|interface|port)$/], ['name', /^(device id|system ?name|sysname|neighbor system-name|identity|neighbor chassis-name)$/],
  ['port', /^(port id( \(outgoing port\))?|portid|neighbor port-id|interface-name|port-id)$/], ['platform', /^(platform|board)$/], ['caps', /^(capabilities|system capabilities( supported)?|enabled capabilities|neighbor chassis-capabilities (available|enabled)|system-caps-enabled)$/],
  ['descr', /^(system ?desc(ription|r)|sysdescr|neighbor chassis-description|version)$/], ['ip', /^(ip(v4)? address|ip|management address(es)?|address4?|neighbor management-address)$/], ['chassis', /^(chassis ?id|neighbor chassis-id|mac-address)$/],
];
/** show cdp / lldp neighbors, in detail or as a table → [{ local, name, port, platform, caps, ip, mac }] */
export function neighbours(text) {
  const out = [], lines = text.split('\n');
  let cur = null, last = '', armed = false;
  const push = () => { if (cur?.local && (cur.name || cur.chassis)) out.push({ ...cur, mac: /^([0-9a-f]{2}[:.-]?){5}[0-9a-f]{2}$/i.test((cur.chassis || '').replace(/\./g, '')) ? cur.chassis : '' }); cur = null; };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i], s = line.trim();
    let m;
    if (/(cdp|lldp)[\w -]*(neigh|remote)|^Device ID ?:|^Local (Intf|Interface|Port|Port id) *:|LLDP neighbors?:|\/ip neighbor/i.test(s)) armed = true;
    else if (/^\S+[#>] ?\S/.test(s)) { push(); armed = false; }
    if (!armed) continue;
    if ((m = s.match(/^Interface (\S+) detected \d+ LLDP neighbor/))) { push(); cur = { local: m[1], fixed: true }; continue; }
    if (/^\d+\s.*\binterface=/.test(s) || /^interface=.*\bidentity=/.test(s)) {      // MikroTik: key=value, wrapped over lines
      let t = s;
      while (lines[i + 1] && !/^\s*\d+\s.*interface=|^\s*$/.test(lines[i + 1])) t += ' ' + lines[++i].trim();
      const v = (k) => clean(t.match(new RegExp(`(?:^|\\s)${k}=("[^"]*"|\\S+)`))?.[1]);
      push(); cur = { local: v('interface').split(',')[0], name: v('identity'), port: v('interface-name'), platform: [v('platform'), v('board')].filter(Boolean).join(' '), ip: v('address4') || v('address'), chassis: v('mac-address'), caps: v('system-caps-enabled') };
      push(); continue;
    }
    // "Interface: Gi1/0/1,  Port ID (outgoing port): Gi0/1" is two on one line
    const parts = /^Interface: ?\S+, +Port ID/.test(s) ? s.split(/, +(?=Port ID)/) : /^Platform: /.test(s) ? s.split(/, +(?=Capabilities)/) : [s];
    let any = false;
    for (const p of parts) {
      m = p.match(/^-? ?([A-Za-z][\w ()-]{0,40}?)\s*:\s*(.*)$/);
      const f = m && FIELD.find(([, re]) => re.test(m[1].toLowerCase().trim()))?.[0];
      if (!f) { if (m) last = ''; continue; }
      any = true;
      const v = clean(m[2]).replace(/^not advertised$/i, '');
      if ((f === 'local' && cur?.local && !cur.fixed) || (f === 'name' && cur?.name && /^device id$/i.test(m[1].trim()))) push();
      cur ||= {};
      if (!cur[f] && !(f === 'local' && cur.fixed)) cur[f] = v;
      last = v ? '' : f;
    }
    if (any) continue;
    if (last && s && cur && !cur[last]) { cur[last] = (last === 'ip' ? ipOnly(s) : s); last = ''; continue; }
    // the short tables; a long device name sits on a line of its own
    let t = s;
    if (/^\S+$/.test(s) && /^\s+\S/.test(lines[i + 1] || '') && /^\s+[A-Za-z]+ ?\d/.test(lines[i + 1])) t = `${s} ${lines[++i].trim()}`;
    if ((m = t.match(/^(\S+)\s+([A-Z][a-z]{1,2} ?\d[\d/]*)\s+(\d+)\s+((?:[A-Za-z] )*[A-Za-z])\s+(\S.*?)\s+([A-Z][A-Za-z]{1,2} ?\d[\d/]*|[Pp]ort ?\d+|eth\d)$/))) out.push({ name: m[1], local: m[2], caps: m[4], platform: m[5], port: m[6] });
    else if ((m = t.match(/^(\S+)\s+([A-Z][a-z]{1,2} ?\d[\d/]*)\s+(\d+)\s+([A-Z](?:,[A-Z])*)?\s*(\S+)$/)) && !/^\d+$/.test(m[1])) out.push({ name: m[1], local: m[2], caps: m[4], port: m[5] });
    else if ((m = t.match(/^((?:Et|Eth|Ma)\d[\d/]*)\s+(\S+)\s+(\S+)\s+\d+$/))) out.push({ local: m[1], name: m[2], port: m[3] });
    else if ((m = t.match(/^((?:ge|xe|et|mge)-\d\S*)\s+(\S+)\s+([0-9a-f:]{17})\s+(\S+)\s+(\S+)$/))) out.push({ local: m[1], mac: m[3], port: m[4], name: m[5] });
    else if ((m = t.match(/^(\d+\/\d+\/\d+)\s+([0-9a-f:]{17})\s+(\S+)\s+(.*?)\s*\d+\s+(\S+)$/))) out.push({ local: m[1], mac: m[2], port: m[3], name: m[5] });      // AOS-CX
    else if ((m = t.match(/^([A-Za-z]?\d+)\s*\|\s*([0-9a-f][0-9a-f :-]{10,}?)\s{2,}(\S+)\s+(?:(\S+)\s+)?(\S+)$/i))) out.push({ local: m[1], mac: m[2].replace(/\s/g, ''), port: m[3], name: m[5] });      // ProCurve
  }
  push();
  return out;
}

// ------------------------------------------------------------ HP / Aruba ProCurve (AOS-S)
function procurve(text) {
  const r = { platform: 'Aruba AOS-S (ProCurve)', kind: 'switch', ifaces: [], vlans: [], partial: true };
  r.name = clean(text.match(/^hostname (.+)$/m)?.[1]);
  r.model = text.match(/^; ?(\S+) Configuration Editor/m)?.[1];
  const get = (n) => { let i = r.ifaces.find(x => x.name === n); if (!i) r.ifaces.push(i = { name: n, tags: [] }); return i; };
  const list = (s) => s.split(',').flatMap(p => { const m = p.trim().match(/^((?:\d+\/)?[A-Za-z]?)(\d+)(?:-(?:(?:\d+\/)?[A-Za-z]?)(\d+))?$/); return m && !/^Trk/i.test(p) ? Array.from({ length: Math.min(99, Math.max(1, (m[3] || m[2]) - m[2] + 1)) }, (_, i) => m[1] + (+m[2] + i)) : []; });
  let vl = null, at = null, m;
  for (const line of text.split('\n')) {
    const s = line.trim();
    if (/^\S/.test(line)) { vl = at = null; if ((m = s.match(/^vlan (\d+)$/))) r.vlans.push(vl = { id: +m[1], name: '' }); else if ((m = s.match(/^interface (\S+)$/)) && /\d$/.test(m[1])) at = get(m[1]); continue; }
    if (vl) {
      if ((m = s.match(/^name (.+)$/))) vl.name = clean(m[1]);
      else if ((m = s.match(/^untagged (.+)$/))) for (const p of list(m[1])) get(p).vlan = vl.id;
      else if ((m = s.match(/^tagged (.+)$/))) for (const p of list(m[1])) get(p).tags.push(vl.id);
      else if ((m = s.match(/^ip address (\d\S+)/))) r.ip ||= m[1];
    } else if (at) { if ((m = s.match(/^name (.+)$/))) at.desc = clean(m[1]); else if (s === 'disable') at.off = true; }
  }
  for (const i of r.ifaces) if (i.tags.length > 1) i.trunk = i.tags.join(',');
  return r;
}

// ------------------------------------------------------------ Junos, EdgeOS and VyOS: braces are turned into "set" lines first
function braces(text) {
  const out = [], path = [];
  for (const raw of text.split('\n')) {
    const s = raw.replace(/\/\*.*?\*\//g, '').replace(/^\s*#.*$/, '').replace(/;\s*##.*$/, ';').trim();
    if (!s) continue;
    if (s.endsWith('{')) path.push(s.slice(0, -1).trim());
    else if (/^\}/.test(s)) path.pop();
    else { const v = s.replace(/;$/, ''), l = v.match(/^(.*?)\s*\[\s*(.*?)\s*\]$/); for (const x of l ? l[2].split(/\s+/).map(q => `${l[1]} ${q}`) : [v]) out.push(['set', ...path, x].join(' ')); }
  }
  return out;
}
function junos(text) {
  const lines = /^set \S/m.test(text) ? text.split('\n').map(s => s.trim()).filter(s => s.startsWith('set ')) : braces(text), vy = lines.some(l => /^set interfaces (ethernet|switch|bonding) /.test(l));
  const r = { platform: vy ? 'EdgeOS / VyOS' : 'Juniper Junos', ifaces: [], vlans: [], partial: true, kind: vy ? 'router' : 'switch' }, names = new Map(), members = [];
  const get = (n) => { let i = r.ifaces.find(x => x.name === n); if (!i) r.ifaces.push(i = { name: n }); return i; };
  for (const l of lines) {
    let m;
    if ((m = l.match(/^set (?:groups \S+ )?system host-name (.+)$/))) r.name ||= clean(m[1]);
    else if ((m = l.match(/^set vlans (\S+) vlan-id (\d+)/))) { names.set(m[1], +m[2]); r.vlans.push({ id: +m[2], name: m[1] }); }
    else if (/^set security (zones|policies)/.test(l)) r.kind = 'firewall';
    else if ((m = l.match(/^set interfaces (?:ethernet|switch|bonding) (\S+) (.*)$/)) && vy) {
      const [, n, rest] = m, v = rest.match(/^vif (\d+) ?(.*)$/);
      if (v) { if (!r.vlans.some(x => x.id === +v[1])) r.vlans.push({ id: +v[1], name: '' }); const d = v[2].match(/^description (.+)$/); if (d) r.vlans.find(x => x.id === +v[1]).name = clean(d[1]); get(n).trunk = true; } else if ((m = rest.match(/^description (.+)$/))) get(n).desc = clean(m[1]); else if ((m = rest.match(/^address (.+)$/))) get(n).ip ||= clean(m[1]); else get(n);
    } else if ((m = l.match(/^set interfaces (\S+) (.*)$/))) {
      const [, n, rest] = m;
      if (n === 'interface-range') continue;
      const i = get(n);
      if ((m = rest.match(/^(?:unit \d+ )?description (.+)$/))) i.desc ||= clean(m[1]);
      else if ((m = rest.match(/^unit (\d+) family inet address (\S+)/))) { if (/^irb|^vlan|^me|^vme|^lo|^fxp/.test(n)) r.ifaces.push({ name: `${n}.${m[1]}`, ip: m[2] }); else i.ip ||= m[2]; }
      else if (/(port-mode|interface-mode) trunk/.test(rest)) i.trunk ||= true;
      else if ((m = rest.match(/vlan members (.+)$/))) members.push([i, clean(m[1])]);
      else if (/^disable$/.test(rest)) i.off = true;
    }
  }
  for (const [i, v] of members) { const id = names.get(v) || (+v || null); if (i.trunk) i.trunk = i.trunk === true ? v : `${i.trunk}, ${v}`; else i.vlan = id; }
  if (vy) { r.named = false; const l = r.ifaces.filter(i => /^eth\d/.test(i.name)), n = Math.max(-1, ...l.map(i => +i.name.slice(3))) + 1; r.ports = { rj: Math.max(n, l.length), sfp: 0, poe: 0, map: Object.fromEntries(l.map(i => [i.name, String(+i.name.slice(3) + 1)])) }; }
  return r;
}

// ------------------------------------------------------------ MikroTik
function mikrotik(text) {
  const r = { platform: 'MikroTik RouterOS', ifaces: [], vlans: [], partial: true };
  r.model = clean(text.match(/^# model = (.+)$/m)?.[1]); r.serial = clean(text.match(/^# serial number = (\S+)/m)?.[1]);
  const lines = text.replace(/\\\n\s*/g, '').split('\n'), real = new Map();
  const v = (s, k) => clean(s.match(new RegExp(`(?:^|[\\s\\[])${k}=("(?:[^"\\\\]|\\\\.)*"|\\S+?)(?=[\\s\\]]|$)`))?.[1]);
  const get = (n) => { n = real.get(n) || n; let i = r.ifaces.find(x => x.name === n); if (!i) r.ifaces.push(i = { name: n }); return i; };
  let sec = '';
  for (const line of lines) {
    if (line.startsWith('/')) { const m = line.match(/^(\/[a-z0-9 -]+?)(?: (add|set) (.*))?$/); sec = (m?.[1] || line).trim(); if (!m?.[2]) continue; }
    const s = line;
    if (sec === '/system identity') r.name = v(s, 'name') || r.name;
    else if (sec === '/interface ethernet' && v(s, 'default-name')) { const n = v(s, 'default-name'); if (v(s, 'name')) real.set(v(s, 'name'), n); const i = get(n); i.desc = v(s, 'comment') || (v(s, 'name') && v(s, 'name') !== n ? v(s, 'name').replace(new RegExp(`^${n}[-_ ]?`), '') : ''); if (v(s, 'disabled') === 'yes') i.off = true; }
    else if (sec === '/interface vlan' && v(s, 'vlan-id')) { r.vlans.push({ id: +v(s, 'vlan-id'), name: v(s, 'name') }); }
    else if (sec === '/interface bridge vlan') for (const id of range(v(s, 'vlan-ids'))) r.vlans.push({ id, name: v(s, 'comment') });
    else if (sec === '/interface bridge port' && v(s, 'interface')) { const n = real.get(v(s, 'interface')) || v(s, 'interface'); if (/^(ether|sfp|qsfp|combo)/.test(n)) { const i = get(n); if (+v(s, 'pvid')) i.vlan = +v(s, 'pvid'); i.desc ||= v(s, 'comment'); } }
    else if (sec === '/ip address' && v(s, 'address')) { const n = real.get(v(s, 'interface')) || v(s, 'interface'); if (/^(ether|sfp|combo)/.test(n)) get(n).ip = v(s, 'address'); else r.ifaces.push({ name: 'vlan' + n, ip: v(s, 'address') }); }
  }
  r.kind = /^(CRS|CSS)/i.test(r.model) ? 'switch' : 'router';
  const m = r.model.match(/-?(\d+)[GPCT]\w*(?:-(\d+)[SXQ])?/i), l = r.ifaces.filter(i => /^(ether|sfp|qsfp|combo)/.test(i.name)), max = (re) => Math.max(0, ...l.filter(i => re.test(i.name)).map(i => +(i.name.match(/(\d+)$/)?.[1] || 0)));
  const rj = Math.max(+(m?.[1] || 0), roundUp(max(/^(ether|combo)/))), sfp = Math.max(+(m?.[2] || 0), max(/sfp/));
  r.ports = { rj, sfp, poe: /\dP|poe/i.test(r.model) ? rj : 0, map: Object.fromEntries(l.map(i => [shortPort(i.name), (/sfp/.test(i.name) ? 'sfp' : '') + (i.name.match(/(\d+)$/)?.[1] || 1)])) };
  return r;
}

// ------------------------------------------------------------ firewalls
function fortigate(text) {
  const r = { platform: 'FortiGate', kind: 'firewall', ifaces: [], vlans: [] };
  r.model = text.match(/^#config-version=F(?:GT|WF|G|W)-?(\w+?)-/m)?.[1]?.replace(/^/, 'FortiGate ') || '';
  r.name = clean(text.match(/^\s*set hostname (.+)$/m)?.[1]);
  let depth = [], at = null, m;
  for (const line of text.split('\n')) {
    const s = line.trim();
    if ((m = s.match(/^config (.+)$/))) { depth.push(m[1]); continue; }
    if (s === 'end') { depth.pop(); at = null; continue; }
    if (depth.length !== 1 || depth[0] !== 'system interface') continue;
    if ((m = s.match(/^edit (.+)$/))) at = { name: clean(m[1]) };
    else if (s === 'next') { if (at.vid) r.vlans.push({ id: at.vid, name: at.alias || at.name }); r.ifaces.push(at.vid ? { ...at, name: 'vlan' + at.name } : at.type && at.type !== 'physical' ? { ...at, name: 'virtual' + at.name } : at); at = null; }
    else if (at && (m = s.match(/^set (\S+) (.+)$/))) { const v = clean(m[2]); if (m[1] === 'alias') at.alias = v; if (m[1] === 'alias' || m[1] === 'description') at.desc = [at.desc, v].filter(Boolean).join(', '); if (m[1] === 'ip' && !/^0\.0/.test(v)) at.ip = v.split(' ')[0]; if (m[1] === 'type') at.type = v; if (m[1] === 'vlanid') at.vid = +v; if (m[1] === 'status' && v === 'down') at.off = true; }
  }
  // port1, internal1 and lan1 are the numbered block; wan1, dmz, ha and a have their names printed on the box
  const l = r.ifaces.filter(i => !NOT_PORTS.test(i.name) && !/^(virtual|l2t|naf)/.test(i.name)), map = {}, named = [];
  let rj = 0, sfp = 0;
  for (const i of l) { const s = shortPort(i.name), n = s.match(/^(?:port|internal|lan)(\d+)$/), x = s.match(/^x(\d+)$/); if (n) { map[s] = n[1]; rj = Math.max(rj, +n[1]); } else if (x) { map[s] = 'sfp' + x[1]; sfp = Math.max(sfp, +x[1]); } else { const id = s.replace(/[^a-z0-9]/g, ''); map[s] = id; named.push(`${id}:${i.name.toUpperCase().replace(/(\D)(\d)/, '$1 $2').replace(/:/g, ' ')}`); } }
  if (rj > 24 && !named.length) { [rj, sfp] = splitPorts(rj); for (const k of Object.keys(map)) if (+map[k] > rj) map[k] = 'sfp' + (map[k] - rj); }
  r.ports = { rj, sfp, poe: /poe/i.test(r.model) ? rj : 0, named: named.length ? named : undefined, map };
  return r;
}
function palo(name, model, list, vlans) { return { platform: 'Palo Alto', kind: 'firewall', name, model, ifaces: list, vlans }; }
function paloSet(text) {
  const l = new Map(), vlans = [], get = (n) => { if (!l.has(n)) l.set(n, { name: n }); return l.get(n); };
  let m, name = '', ip = '';
  for (const raw of text.split('\n')) {
    const s = raw.trim();
    if ((m = s.match(/^set deviceconfig system hostname (.+)$/))) name = clean(m[1]);
    else if ((m = s.match(/^set deviceconfig system ip-address (\S+)/))) ip = m[1];
    else if ((m = s.match(/^set network interface ethernet (\S+) (.*)$/))) { const i = get(m[1]), c = m[2].match(/^comment (.+)$/), a = m[2].match(/^layer3 ip (\d\S+)/), t = m[2].match(/ tag (\d+)/); if (c) i.desc = clean(c[1]); if (a) i.ip = a[1]; if (t) vlans.push({ id: +t[1], name: '' }); }
  }
  return { ...palo(name, '', [...l.values()], vlans), ip };
}
function xml(text) {
  const root = parseXml(text);
  if (!root) return null;
  const at = (n, ...path) => path.reduce((x, t) => x?.kids.find(k => k.tag === t), n), txt = (n, ...path) => at(n, ...path)?.text.trim() || '', all = (n, tag) => (n ? n.kids.flatMap(k => [...(k.tag === tag ? [k] : []), ...all(k, tag)]) : []);
  if (root.tag === 'pfsense' || root.tag === 'opnsense') {
    const r = { platform: root.tag === 'pfsense' ? 'pfSense' : 'OPNsense', kind: 'firewall', name: txt(root, 'system', 'hostname'), ifaces: [], vlans: [], named: true };
    const ifs = new Map();
    for (const v of all(at(root, 'vlans'), 'vlan')) if (+txt(v, 'tag')) { r.vlans.push({ id: +txt(v, 'tag'), name: txt(v, 'descr') }); if (!ifs.has(txt(v, 'if'))) ifs.set(txt(v, 'if'), { name: txt(v, 'if'), trunk: true }); }
    for (const i of at(root, 'interfaces')?.kids || []) { const n = txt(i, 'if'), what = txt(i, 'descr') || i.tag.toUpperCase(); if (!n) continue; if (/[._]\d+$|^vlan/.test(n)) { r.ifaces.push({ name: 'vlan' + n, ip: txt(i, 'ipaddr') }); continue; } const o = ifs.get(n) || { name: n }; Object.assign(o, { label: `${n} (${what})`, desc: /^(wan|lan|opt\d+)$/i.test(what) ? '' : what, ip: isMask(txt(i, 'ipaddr')) ? txt(i, 'ipaddr') : '', tagName: i.tag }); ifs.set(n, o); }
    r.ifaces.push(...ifs.values());
    r.ip = [...ifs.values()].find(i => i.tagName === 'lan')?.ip;
    return r;
  }
  const dc = all(root, 'deviceconfig')[0], net = all(root, 'network')[0];
  if (!dc && !net) return null;
  const eth = all(net, 'ethernet')[0], vlans = all(eth, 'tag').map(t => ({ id: +t.text, name: '' })).filter(v => v.id);
  return { ...palo(txt(dc, 'system', 'hostname'), '', (eth?.kids || []).filter(k => k.tag === 'entry').map(e => ({ name: e.attrs.name, desc: txt(e, 'comment'), ip: all(at(e, 'layer3', 'ip'), 'entry')[0]?.attrs.name || '' })), vlans), ip: txt(dc, 'system', 'ip-address') };
}

// ------------------------------------------------------------ UniFi: the controller's list of devices (…/stat/device) as JSON
function unifi(text) {
  let j;
  try { j = JSON.parse(text); } catch { return null; }
  const list = (Array.isArray(j) ? j : j.data || j.devices || []).filter(d => d && typeof d === 'object' && d.mac && (d.port_table || d.type));
  if (!list.length) return null;
  const kind = (d) => ({ usw: 'switch', uap: 'ap', ugw: 'firewall', udm: 'firewall', uxg: 'firewall', ubb: 'ap' }[d.type] || kindOf(d.model) || 'switch'), key = (mac) => 'u' + String(mac).toLowerCase().replace(/[^0-9a-f]/g, ''), all = new Set(list.map(d => key(d.mac))), cables = [];
  const devs = list.map(d => {
    const p = (d.port_table || []).filter(x => x.port_idx), fibre = (x) => /sfp/i.test(`${x.media} ${x.name}`), cu = p.filter(x => !fibre(x)).sort((a, b) => a.port_idx - b.port_idx), fi = p.filter(fibre).sort((a, b) => a.port_idx - b.port_idx), map = {};
    cu.forEach((x, i) => { map[String(x.port_idx)] = map['port' + x.port_idx] = String(i + 1); }); fi.forEach((x, i) => { map[String(x.port_idx)] = map['port' + x.port_idx] = 'sfp' + (i + 1); });
    return { key: key(d.mac), name: d.name || d.hostname || d.model || d.mac, kind: kind(d), model: d.model || '', ip: ipOnly(d.ip), mac: d.mac, serial: d.serial || '', ports: kind(d) === 'ap' ? {} : { rj: cu.length, sfp: fi.length, poe: cu.filter(x => x.port_poe || x.poe_caps).length }, map, sure: 1, why: 'From the UniFi device list' };
  });
  for (const d of list) {
    const u = d.uplink || {}, up = key(u.uplink_mac || '');
    if (u.type !== 'wireless' && all.has(up) && up !== key(d.mac)) cables.push({ a: { dev: up, port: String(u.uplink_remote_port || '') }, b: { dev: key(d.mac), port: String(u.port_idx || u.num_port || '') }, sure: 1, why: 'UniFi says this is its uplink' });
  }
  const first = devs.shift();
  return { platform: 'UniFi', kind: first.kind, name: first.name, model: first.model, ip: first.ip, mac: first.mac, serial: first.serial, ports: { ...first.ports, map: first.map }, ifaces: [], vlans: [], extra: { devices: devs, cables: cables.map(c => ({ ...c, a: { ...c.a, dev: c.a.dev === first.key ? 'd0' : c.a.dev }, b: { ...c.b, dev: c.b.dev === first.key ? 'd0' : c.b.dev } })) } };
}
