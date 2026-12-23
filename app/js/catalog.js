// Equipment models. A model is a handful of numbers (ports, SFPs, power inlets…); portsOf() works out where every port sits, so the
// 3D view, the port maps on pages and the outage simulator all agree. People's own models (site.models) are the same handful.
//
// Units here are millimetres, measured from the middle of the device's front: +x right, +y up, +z out of the front.
export const U = 44.45, RACK_W = 482.6, BODY_W = 440, HALF_W = 206;

export const KINDS = {
  switch: 'Switch', router: 'Router', firewall: 'Firewall', isp: 'Internet hand-off', panel: 'Patch panel', server: 'Server', nas: 'Storage',
  nvr: 'Camera recorder', ups: 'UPS', pdu: 'Power strip', other: 'Other rack gear', ap: 'Access point', camera: 'Camera', jack: 'Wall jack',
  phone: 'Phone', pc: 'Computer', printer: 'Printer', iot: 'Small device',
};
export const FORWARDS = new Set(['switch', 'router', 'firewall', 'isp', 'phone']);     // passes other people's traffic on
export const PASSIVE = new Set(['panel', 'jack']);                                     // just a joint in the cable
export const INFRA = new Set(['switch', 'router', 'firewall', 'isp', 'ups', 'pdu', 'server', 'nas', 'nvr']);

export const CABLE_TYPES = { cat5e: 'Cat 5e', cat6: 'Cat 6', cat6a: 'Cat 6A', om3: 'Fibre OM3', om4: 'Fibre OM4', os2: 'Fibre OS2', dac: 'DAC', power: 'Power', console: 'Console', other: 'Other' };
export const JACKETS = { blue: '#3f7fd9', grey: '#a5a8ae', white: '#e9e9e4', black: '#34363b', yellow: '#e8c22e', orange: '#ea7a2b', red: '#d5413c', green: '#4aa356', purple: '#8a5cc9', aqua: '#2fb8b0' };

const rack = (id, name, kind, o) => ({ id, name, kind, u: 1, depth: 260, color: '#2a2c31', ...o });
const loose = (id, name, kind, o) => ({ id, name, kind, u: 0, ...o });
export const BUILTIN = [
  rack('sw8p', '8-port PoE switch', 'switch', { half: true, rj: 8, rows: 1, poe: 8, speed: '1G', psu: 1, depth: 160 }),
  rack('sw16p', '16-port PoE switch', 'switch', { rj: 16, rows: 2, poe: 16, speed: '1G', sfp: 2, sfpSpeed: '1G', psu: 1, depth: 220 }),
  rack('sw24', '24-port switch', 'switch', { rj: 24, rows: 2, speed: '1G', sfp: 4, sfpSpeed: '10G', psu: 1, con: 1 }),
  rack('sw24p', '24-port PoE switch', 'switch', { rj: 24, rows: 2, poe: 24, speed: '1G', sfp: 4, sfpSpeed: '10G', psu: 1, con: 1, color: '#d7d9dc', depth: 320 }),
  rack('sw48', '48-port switch', 'switch', { rj: 48, rows: 2, speed: '1G', sfp: 4, sfpSpeed: '10G', psu: 1 }),
  rack('sw48p', '48-port PoE switch', 'switch', { rj: 48, rows: 2, poe: 48, speed: '1G', sfp: 4, sfpSpeed: '10G', psu: 1, color: '#d7d9dc', depth: 400 }),
  rack('agg', 'Fibre core switch', 'switch', { rj: 4, rows: 2, speed: '1G', sfp: 16, sfpSpeed: '10G', psu: 2, con: 1, depth: 360 }),
  rack('fw', 'Rack firewall', 'firewall', { named: ['wan1:WAN 1', 'wan2:WAN 2'], rj: 8, rows: 2, speed: '1G', sfp: 2, sfpSpeed: '10G', psu: 1, con: 1, color: '#3a3f49', depth: 280 }),
  rack('router', 'Desktop router', 'router', { half: true, named: ['wan1:WAN'], rj: 4, rows: 1, speed: '1G', psu: 1, depth: 130 }),
  rack('modem', 'Internet modem / ONT', 'isp', { half: true, rj: 2, rows: 1, speed: '1G', psu: 1, depth: 140, color: '#e4e4e0' }),
  rack('lte', 'LTE backup modem', 'isp', { half: true, rj: 1, rows: 1, speed: '1G', psu: 1, depth: 120, color: '#43474f' }),
  rack('pp24', '24-port patch panel', 'panel', { rj: 24, rows: 1, pass: true, depth: 60, color: '#1d1e22' }),
  rack('pp48', '48-port patch panel', 'panel', { rj: 48, rows: 2, num: 'row', pass: true, depth: 60, color: '#1d1e22', u: 2 }),
  rack('fp12', '12-port fibre panel', 'panel', { sfp: 12, sfpName: 'LC', sfpRows: 1, pass: true, depth: 180, color: '#1d1e22' }),
  rack('srv1', '1U server', 'server', { back: { rj: 2, sfp: 2 }, speed: '1G', sfpSpeed: '10G', psu: 2, bays: 8, depth: 640 }),
  rack('srv2', '2U server', 'server', { u: 2, back: { rj: 4, sfp: 2 }, speed: '1G', sfpSpeed: '10G', psu: 2, bays: 12, depth: 680 }),
  rack('nas2', '2U storage', 'nas', { u: 2, back: { rj: 2, sfp: 2 }, speed: '1G', sfpSpeed: '10G', psu: 2, bays: 12, depth: 520, color: '#383b41' }),
  rack('nvr', 'Camera recorder', 'nvr', { u: 2, back: { rj: 2 }, speed: '1G', psu: 1, bays: 4, depth: 420 }),
  rack('kvm', 'Console / KVM', 'other', { back: { rj: 1 }, speed: '1G', psu: 1, depth: 300 }),
  rack('ups2', '2U UPS', 'ups', { u: 2, outlets: 8, input: 1, back: { rj: 1 }, speed: '100M', depth: 560, color: '#202226' }),
  rack('pdu8', '8-outlet power strip', 'pdu', { outlets: 8, input: 1, outletFace: 'back', depth: 90, color: '#1b1c20' }),
  rack('blank', 'Blank panel', 'other', { depth: 12, color: '#212226' }),
  rack('shelf', 'Shelf', 'other', { depth: 380, color: '#212226', shelf: true }),

  loose('ap', 'Wi-Fi access point', 'ap', { y: 2.55, needsPoe: true, ports: [['eth', 'Ethernet', 'rj45', 0, 14, 0, 0, 1, 0]] }),
  loose('cam', 'IP camera', 'camera', { y: 2.4, needsPoe: true, ports: [['eth', 'Ethernet', 'rj45', 0, 0, -45, 0, 1, 0]] }),
  loose('jack1', 'Wall jack, single', 'jack', { y: 0.3, pass: true, ports: [['1', 'Jack 1', 'rj45', 0, 0, 6, 0, 0, 1]] }),
  loose('jack2', 'Wall jack, double', 'jack', { y: 0.3, pass: true, ports: [['1', 'Jack 1', 'rj45', -14, 0, 6, 0, 0, 1], ['2', 'Jack 2', 'rj45', 14, 0, 6, 0, 0, 1]] }),
  loose('phone', 'Desk phone', 'phone', { y: 0.75, needsPoe: true, ports: [['lan', 'LAN', 'rj45', -20, 25, -80, 0, 0, -1], ['pc', 'PC', 'rj45', 20, 25, -80, 0, 0, -1]] }),
  loose('pc', 'Computer and desk', 'pc', { y: 0, ports: [['eth', 'Ethernet', 'rj45', 480, 260, -190, 0, 0, -1]] }),
  loose('printer', 'Printer', 'printer', { y: 0, ports: [['eth', 'Ethernet', 'rj45', -180, 300, -290, 0, 0, -1]] }),
  loose('iot', 'Small network device', 'iot', { y: 1.2, ports: [['eth', 'Ethernet', 'rj45', 0, -40, 10, 0, -1, 0]] }),
];
const BY_ID = Object.fromEntries(BUILTIN.map(m => [m.id, m]));
const UNKNOWN = rack('unknown', 'Unknown model', 'other', {});

/** the model of a device: the site's own ones first */
export function modelOf(site, d) { return site.models?.find(m => m.id === d.model) || BY_ID[d.model] || UNKNOWN; }
export const isRacked = (m) => m.u > 0;
export const unitWidth = (m) => (m.half ? HALF_W : BODY_W);

// ------------------------------------------------------------ where the ports are
const CELL = { rj45: [13.8, 14.5], sfp: [15.6, 13], c13: [33, 26], c14: [36, 26], con: [16, 14.5] };
const memo = new WeakMap();
/** → [{ id, label, kind, face: front|back, x, y, z, n: [x,y,z], poe, speed, row, col }] */
export function portsOf(m) {
  if (memo.has(m)) return memo.get(m);
  const out = m.u ? rackPorts(m) : loosePorts(m);
  memo.set(m, out);
  return out;
}
function loosePorts(m) {
  const out = [];
  for (const [id, label, kind, x, y, z, nx, ny, nz] of m.ports || []) {
    out.push({ id, label, kind, face: 'front', x, y, z, n: [nx, ny, nz], speed: m.speed || '1G', row: 0, col: out.length });
    if (m.pass) out.push({ id: id + 'r', label: 'Wall ' + label.replace('Jack ', ''), kind, face: 'back', x, y, z: -4, n: [0, 1, 0], row: 0, col: out.length });
  }
  return out;
}
function block(kind, n, rows, num, make) {
  const cols = Math.ceil(n / rows), [cw, ch] = CELL[kind], every = kind === 'rj45' && cols > 6 ? 6 : 0;
  const cells = [];
  for (let i = 0; i < n; i++) {
    const row = num === 'row' ? Math.floor(i / cols) : i % rows, col = num === 'row' ? i % cols : Math.floor(i / rows);
    cells.push({ ...make(i + 1), kind, dx: col * cw + (every ? Math.floor(col / every) * 4 : 0) + cw / 2, y: ((rows - 1) / 2 - row) * ch, row, col });
  }
  return { w: cols * cw + (every ? Math.floor((cols - 1) / every) * 4 : 0), cells };
}
function rackPorts(m) {
  const W = unitWidth(m), num = m.num || 'zig', out = [];
  const zF = 0, zB = -m.depth;
  const front = [], back = [];
  const rj = (n, rows) => block('rj45', n, rows, num, i => ({ id: String(i), label: 'Port ' + i, poe: i <= (m.poe || 0), speed: m.speed }));
  const sfp = (n, rows) => block('sfp', n, rows, m.sfpRows === 1 ? 'row' : 'zig', i => ({ id: 'sfp' + i, label: `${m.sfpName || 'SFP'} ${i}`, speed: m.sfpSpeed || '' }));
  if (m.con) front.push(block('con', 1, 1, 'zig', () => ({ id: 'con', label: 'Console' })));
  if (m.named?.length) front.push(block('rj45', m.named.length, Math.min(2, m.named.length), 'zig', i => { const [id, label] = m.named[i - 1].split(':'); return { id, label: label || id, speed: m.speed }; }));
  if (m.rj) front.push(rj(m.rj, Math.min(m.rows || 1, m.rj)));
  if (m.sfp) front.push(sfp(m.sfp, m.sfpRows || (m.sfp > 2 ? 2 : 1)));
  if (m.back?.rj) back.push(rj(m.back.rj, m.back.rj > 2 ? 2 : 1));
  if (m.back?.sfp) back.push(sfp(m.back.sfp, 1));
  if (m.psu) back.push(block('c14', m.psu, 1, 'zig', i => ({ id: 'psu' + i, label: 'Power ' + i, power: 'in' })));
  if (m.input) back.push(block('c14', 1, 1, 'zig', () => ({ id: 'in', label: 'Power', power: 'in' })));
  if (m.outlets) (m.outletFace === 'front' ? front : back).push(block('c13', m.outlets, m.u > 1 ? 2 : 1, 'zig', i => ({ id: 'out' + i, label: 'Outlet ' + i, power: 'out' })));
  const place = (blocks, face) => {
    const total = blocks.reduce((s, b) => s + b.w, 0) + Math.max(0, blocks.length - 1) * 9;
    let x = W / 2 - 6 - total;
    for (const b of blocks) {
      for (const c of b.cells) {
        const { dx, ...p } = c;
        out.push({ ...p, face, x: (face === 'front' ? 1 : -1) * (x + dx), z: face === 'front' ? zF : zB, n: [0, 0, face === 'front' ? 1 : -1] });
      }
      x += b.w + 9;
    }
  };
  place(front, 'front');
  place(back, 'back');
  if (m.pass) for (const p of out.filter(p => p.face === 'front')) out.push({ ...p, id: p.id + 'r', label: p.label.replace('Port', 'Rear'), face: 'back', z: zB, n: [0, 0, -1] });
  return out;
}
const portMemo = new WeakMap();
export function portOf(m, id) {
  if (!portMemo.has(m)) portMemo.set(m, new Map(portsOf(m).map(p => [p.id, p])));
  return portMemo.get(m).get(id);
}
/** the other side of a patch panel / wall jack port */
export const flip = (id) => (id.endsWith('r') ? id.slice(0, -1) : id + 'r');
/** can a cable go between these two kinds of port? */
export function fits(a, b) {
  if (!!a.power !== !!b.power) return 'One of those is a power socket';
  if (a.power && a.power === b.power) return a.power === 'in' ? 'Both ends are power inlets' : 'Both ends are power outlets';
  return '';
}
