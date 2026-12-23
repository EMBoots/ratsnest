// What's connected to what. Pure functions over a site's data (no page, no 3D), so they're tested in tests/net.test.mjs.
import { FORWARDS, INFRA, PASSIVE, flip, isRacked, modelOf, portOf, portsOf } from './catalog.js';

export const key = (dev, port) => dev + ':' + port;
export const STALE_DAYS = 180;

/** lookups for one version of a site: devices, and the cable in every port */
export function indexOf(site) {
  const dev = new Map(site.devices.map(d => [d.id, d])), at = new Map(), cable = new Map();
  for (const c of site.cables) {
    cable.set(c.id, c);
    at.set(key(c.a.d, c.a.p), c);
    at.set(key(c.b.d, c.b.p), c);
  }
  const model = new Map(site.devices.map(d => [d.id, modelOf(site, d)]));
  return { site, dev, at, cable, model, rack: new Map(site.racks.map(r => [r.id, r])) };
}
export const otherEnd = (c, dev, port) => (c.a.d === dev && c.a.p === port ? c.b : c.a);
const passive = (ix, id) => PASSIVE.has(ix.model.get(id)?.kind);

/** follow the wire out of a port, through patch panels and wall jacks → [{ dev, port } | { cable }] (starting with the port) */
function walk(ix, dev, port) {
  const out = [{ dev, port }], seen = new Set();
  for (;;) {
    const c = ix.at.get(key(dev, port));
    if (!c || seen.has(c.id)) return out;
    seen.add(c.id);
    const o = otherEnd(c, dev, port);
    if (!ix.dev.has(o.d)) return out;
    out.push({ cable: c.id }, { dev: o.d, port: o.p });
    if (!passive(ix, o.d)) return out;
    dev = o.d;
    port = flip(o.p);
    if (!ix.at.has(key(dev, port))) return out;
    out.push({ dev, port });
  }
}
export const walkOrder = walk;
/** the whole run a port is part of, end to end */
export function trace(ix, dev, port) {
  const ahead = walk(ix, dev, port);
  if (!passive(ix, dev)) return ahead;
  const behind = walk(ix, dev, flip(port));
  if (behind.length > 1 && ahead.length > 1 && behind.some(s => s.cable && ahead.some(t => t.cable === s.cable))) return ahead;   // a loop
  return behind.length > 1 ? [...behind.reverse(), ...ahead] : ahead;
}
export function traceCable(ix, id) {
  const c = ix.cable.get(id);
  if (!c) return [];
  const back = passive(ix, c.a.d) ? walk(ix, c.a.d, flip(c.a.p)).reverse() : [];
  return [...back, ...walk(ix, c.a.d, c.a.p)];
}
/** the active device at the far end of a port, or null */
export function farEnd(ix, dev, port) {
  const w = walk(ix, dev, port), last = w[w.length - 1];
  return w.length > 1 ? last : null;
}

/** links between active devices: [{ a, b: { dev, port }, cables: [id], via: [device id] }] */
export function links(ix) {
  const out = [], done = new Set();
  for (const c of ix.site.cables) {
    for (const e of [c.a, c.b]) {
      if (!ix.dev.has(e.d) || passive(ix, e.d) || done.has(key(e.d, e.p))) continue;
      const w = walk(ix, e.d, e.p), end = w[w.length - 1];
      done.add(key(e.d, e.p));
      if (w.length < 2 || passive(ix, end.dev)) continue;
      done.add(key(end.dev, end.port));
      out.push({ a: { dev: e.d, port: e.p }, b: end, cables: w.filter(s => s.cable).map(s => s.cable), via: [...new Set(w.slice(1, -1).filter(s => s.dev).map(s => s.dev))] });
    }
  }
  return out;
}

/**
 * What works when some devices / cables are pulled (gone = Set of ids).
 * → { powered: Set, online: Set, parent: Map(dev → { dev, link }) }   (parent: the way back to the internet)
 * Power that nobody documented counts as fine: the simulator only blames what the map knows about.
 */
export function simulate(ix, gone = new Set(), all = links(ix)) {
  const live = all.filter(l => !l.cables.some(c => gone.has(c)) && !l.via.some(d => gone.has(d)));
  const port = (e) => portOf(ix.model.get(e.dev), e.port) || {};
  const feeds = new Map(), documented = new Set(), data = [];     // feeds: device → [{ from, poe }]
  const feed = (to, from) => { if (!feeds.has(to)) feeds.set(to, []); feeds.get(to).push(from); };
  for (const l of all) {
    const pa = port(l.a), pb = port(l.b);
    if (pa.power || pb.power) { const to = pa.power === 'in' ? l.a.dev : l.b.dev; documented.add(to); if (live.includes(l)) feed(to, pa.power === 'in' ? l.b.dev : l.a.dev); continue; }
    if (live.includes(l)) data.push(l);
    for (const [src, dst, p] of [[l.a, l.b, pa], [l.b, l.a, pb]]) {
      if (!ix.model.get(dst.dev).needsPoe) continue;
      documented.add(dst.dev);
      if (p.poe && live.includes(l)) feed(dst.dev, src.dev);
    }
  }
  const memo = new Map();
  const powered = (id) => {
    if (gone.has(id)) return false;
    if (memo.has(id)) return memo.get(id);
    memo.set(id, false);      // a power loop feeds nobody
    const m = ix.model.get(id);
    // a UPS keeps going on its battery whatever feeds it
    const ok = m.kind === 'ups' || !documented.has(id) || !!feeds.get(id)?.some(powered);
    memo.set(id, ok);
    return ok;
  };
  const up = new Set([...ix.dev.keys()].filter(powered));
  const next = new Map();
  for (const l of data) for (const [x, y] of [[l.a, l.b], [l.b, l.a]]) { if (!next.has(x.dev)) next.set(x.dev, []); next.get(x.dev).push({ dev: y.dev, link: l }); }
  const kindIs = (k) => [...ix.dev.keys()].filter(id => ix.model.get(id).kind === k);
  let roots = kindIs('isp');
  if (!roots.length) roots = kindIs('firewall').concat(kindIs('router'));
  const online = new Set(), parent = new Map(), queue = roots.filter(id => up.has(id));
  queue.forEach(id => online.add(id));
  while (queue.length) {
    const id = queue.shift();
    if (!FORWARDS.has(ix.model.get(id).kind)) continue;
    for (const n of next.get(id) || []) if (up.has(n.dev) && !online.has(n.dev)) { online.add(n.dev); parent.set(n.dev, { dev: id, link: n.link }); queue.push(n.dev); }
  }
  return { powered: up, online, parent, hasRoot: roots.length > 0 };
}
/** what pulling these would cost, next to how things are now → { dark: [ids without power], cut: [ids powered but offline] } */
export function outage(ix, gone, base = null, all = links(ix)) {
  base ||= simulate(ix, new Set(), all);
  const now = simulate(ix, gone, all), dark = [], cut = [];
  for (const id of ix.dev.keys()) {
    if (gone.has(id)) continue;
    if (base.powered.has(id) && !now.powered.has(id)) dark.push(id);
    else if (base.online.has(id) && !now.online.has(id)) cut.push(id);
  }
  return { dark, cut };
}
/** the way from a device back to the internet → { devs: Set, cables: [ids, device end first], ok } */
export function pathOut(ix, id, all = links(ix)) {
  const s = simulate(ix, new Set(), all), devs = [id], cables = [];
  let at = id;
  while (s.parent.has(at)) {
    const { dev, link } = s.parent.get(at);
    cables.push(...(link.a.dev === at ? link.cables : [...link.cables].reverse()));
    devs.push(...link.via, dev);
    at = dev;
  }
  return { devs, cables, ok: s.online.has(id) };
}
/** devices ranked by how much goes down with them */
export function weakSpots(ix) {
  const all = links(ix), base = simulate(ix, new Set(), all);
  return ix.site.devices.filter(d => INFRA.has(ix.model.get(d.id).kind))
    .map(d => { const o = outage(ix, new Set([d.id]), base, all); return { id: d.id, n: o.dark.length + o.cut.length, ...o }; })
    .filter(x => x.n > 0).sort((a, b) => b.n - a.n);
}

/** rack units taken: → Map(`${rack}:${u}:${slot}` → [device ids]) */
export function slots(ix, skip = null) {
  const m = new Map();
  for (const d of ix.site.devices) {
    const md = ix.model.get(d.id);
    if (!d.rack || !isRacked(md) || d.id === skip) continue;
    for (let i = 0; i < md.u; i++) for (const s of md.half ? [d.slot || 0] : [0, 1]) { const k = `${d.rack}:${d.u + i}:${s}`; m.set(k, [...(m.get(k) || []), d.id]); }
  }
  return m;
}
export function fitsAt(ix, taken, model, rack, u, slot = 0) {
  const r = ix.rack.get(rack);
  if (!r || u < 1 || u + model.u - 1 > r.u) return false;
  for (let i = 0; i < model.u; i++) for (const s of model.half ? [slot] : [0, 1]) if (taken.has(`${rack}:${u + i}:${s}`)) return false;
  return true;
}
export const daysSince = (iso, now = Date.now()) => Math.floor((now - Date.parse(iso)) / 864e5);
/** checked | stale | never | flagged */
export function trust(d, now = Date.now()) {
  if (d.flag) return 'flagged';
  if (!d.checked) return 'never';
  return daysSince(d.checked, now) > STALE_DAYS ? 'stale' : 'checked';
}

/** things worth fixing: [{ level: bad|warn|info, text, dev?, cable? }] */
export function checks(ix, now = Date.now()) {
  const out = [], { site } = ix, name = (id) => ix.dev.get(id)?.name || 'a deleted device';
  const all = links(ix), base = simulate(ix, new Set(), all);
  for (const c of site.cables) for (const e of [c.a, c.b]) {
    const m = ix.model.get(e.d);
    if (!m || !portOf(m, e.p)) out.push({ level: 'bad', cable: c.id, text: `Cable ${c.label || ''} goes to a port that isn't there on ${name(e.d)}` });
  }
  const seen = new Set();
  for (const ids of slots(ix).values()) if (ids.length > 1 && !seen.has(ids.join())) { seen.add(ids.join()); out.push({ level: 'bad', dev: ids[1], text: `${ids.map(name).join(' and ')} are in the same rack space` }); }
  const ips = new Map();
  for (const d of site.devices) if (d.ip?.trim()) ips.set(d.ip.trim(), [...(ips.get(d.ip.trim()) || []), d.id]);
  for (const [ip, ids] of ips) if (ids.length > 1) out.push({ level: 'bad', dev: ids[0], text: `${ids.map(name).join(' and ')} both have ${ip}` });
  for (const d of site.devices) {
    const m = ix.model.get(d.id);
    if (d.flag) out.push({ level: 'warn', dev: d.id, text: `${d.name} is flagged${d.note ? ': ' + d.note.split('\n')[0] : ''}` });
    if (m.needsPoe) {
      const p = portsOf(m)[0], far = farEnd(ix, d.id, p.id);
      const fp = far && portOf(ix.model.get(far.dev), far.port);
      if (far && !passive(ix, far.dev) && !fp?.poe) out.push({ level: 'bad', dev: d.id, text: `${d.name} needs PoE, but ${name(far.dev)} ${fp?.label || ''} doesn't give any` });
      else if (!far) out.push({ level: 'warn', dev: d.id, text: `${d.name} isn't plugged in to anything` });
    } else if (base.hasRoot && !base.online.has(d.id) && !PASSIVE.has(m.kind) && !['pdu', 'ups', 'other'].includes(m.kind)) out.push({ level: 'warn', dev: d.id, text: `${d.name} has no documented way to the internet` });
    if (INFRA.has(m.kind) && m.psu && !portsOf(m).some(p => p.power === 'in' && ix.at.has(key(d.id, p.id)))) out.push({ level: 'info', dev: d.id, text: `Nobody wrote down what powers ${d.name}` });
    if (trust(d, now) === 'stale') out.push({ level: 'info', dev: d.id, text: `${d.name} was last checked ${daysSince(d.checked, now)} days ago` });
  }
  const rank = { bad: 0, warn: 1, info: 2 };
  return out.sort((a, b) => rank[a.level] - rank[b.level]);
}
