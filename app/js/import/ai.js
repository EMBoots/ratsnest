// The browser's side of reader.py's answers: what's taken out before anything is sent, and an answer turned into a draft.
// No page: tested in tests/import.test.mjs.
import { KINDS } from '../catalog.js';
import { emptyDraft, norm } from './draft.js';

const EDGE = 2576, PATCHES = 4784;
/** the biggest a picture can be without being shrunk again on the way, so the places in the answer fit the picture we have */
export function fitSize(w, h) {
  let k = Math.min(1, EDGE / Math.max(w, h));
  const size = () => [Math.max(1, Math.floor(w * k)), Math.max(1, Math.floor(h * k))], patches = ([a, b]) => Math.ceil(a / 28) * Math.ceil(b / 28);
  while (patches(size()) > PATCHES) k *= 0.995;
  return size();
}

/** passwords, keys and communities out of a text before it leaves the browser */
export function scrub(text) {
  return String(text)
    .replace(/-----BEGIN [\s\S]*?-----END [^-]*-----/g, '<removed>')
    .replace(/<([\w-]*(?:pass|secret|key|hash|psk|community|token|cert|crt|prv)[\w-]*)>[^<]*<\/\1>/gi, '<$1>removed</$1>')
    .replace(/("[\w-]*(?:pass|secret|key|hash|psk|community|token|cert)[\w-]*"\s*:\s*)("(?:[^"\\]|\\.)*"|[^\s,}]+)/gi, '$1"removed"')
    .replace(/^(.*?(?:pass(?:word|wd|phrase|code)?s?|secret|community|psk|pre-?shared[- ]key|key-string|\bkey|\bpin|token|credentials?|md5|sha\d*|auth(?:entication)?-key|ENC)\b["']?)([\s:=|]+)\S.*$/gim, (all, a, b) => (/"removed"|>removed</.test(all) ? all : `${a}${b}<removed>`));
}

const r4 = (n) => Math.round(n * 1e4) / 1e4;
const clamp = (n, d) => (Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : d);
const text = (s, n = 80) => (typeof s === 'string' ? s.trim().slice(0, n) : '');
const count = (n, most) => (Number.isInteger(n) && n > 0 ? Math.min(most, n) : 0);
/** answer: see SCHEMA in reader.py. pictures: [{ w, h }] as they were sent; first: the number of the first one in the review */
export function aiDraft(answer, pictures = [], first = 0) {
  const out = emptyDraft(), ids = new Map(), names = new Map(), list = (x) => (Array.isArray(x) ? x : []);
  const spot = (b) => {
    const p = b && pictures[b.image - 1];
    if (!p) return null;
    const [x1, x2] = [clamp(b.x1 / p.w, 0), clamp(b.x2 / p.w, 1)].sort((a, c) => a - c), [y1, y2] = [clamp(b.y1 / p.h, 0), clamp(b.y2 / p.h, 1)].sort((a, c) => a - c);
    return x2 - x1 > 0.002 && y2 - y1 > 0.002 ? { i: first + b.image - 1, x: r4(x1), y: r4(y1), w: r4(x2 - x1), h: r4(y2 - y1) } : { i: first + b.image - 1 };
  };
  for (const d of list(answer?.devices)) {
    if (!d?.id || ids.has(d.id) || !KINDS[d.kind]) continue;
    const said = text(d.name), base = said || text(d.maker_and_model, 40) || KINDS[d.kind], n = (names.get(norm(base)) || 0) + 1, key = 'a' + ids.size;
    names.set(norm(base), n);
    ids.set(d.id, key);
    out.devices.push({
      key, name: n > 1 ? `${base} ${n}` : base, unnamed: !said, kind: d.kind, model: text(d.maker_and_model, 60), ip: text(d.ip, 45), mac: text(d.mac, 20), serial: text(d.serial), rack: text(d.rack), room: text(d.room),
      u: count(d.u, 60) || undefined, height: count(d.height_u, 12) || undefined, order: count(d.order_from_top, 60) || undefined,
      ports: { rj: count(d.rj45_ports, 96), sfp: count(d.sfp_ports, 64), rough: true }, sure: clamp(d.confidence, 0.5), why: text(d.evidence, 240), pic: spot(d.box),
    });
  }
  for (const c of list(answer?.cables)) {
    const a = ids.get(c?.from_device), b = ids.get(c?.to_device);
    if (!a || a === b) continue;
    out.cables.push({
      a: { dev: a, port: text(c.from_port, 40) }, b: { dev: b || null, port: b ? text(c.to_port, 40) : '' }, color: text(c.color, 10), type: text(c.type, 10), label: text(c.label, 60),
      vlan: Number.isInteger(c.vlan) && c.vlan > 1 ? c.vlan : null, sure: clamp(c.confidence, 0.5), why: text(c.evidence, 240), pic: spot(c.box),
    });
  }
  for (const v of list(answer?.vlans)) if (Number.isInteger(v?.id) && v.id > 0 && v.id < 4095) out.vlans.push({ id: v.id, name: text(v.name, 60) });
  out.notes.push(...list(answer?.not_readable).map(s => text(s, 300)).filter(Boolean).slice(0, 20));
  return out;
}
