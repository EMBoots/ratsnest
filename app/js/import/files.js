// Opening files without any library: XML, and the zip that .xlsx and .docx really are. No page: tested in tests/import.test.mjs.
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: '\'' };
const unent = (s) => s.replace(/&(?:#(\d+)|#x([0-9a-f]+)|(\w+));/gi, (all, d, x, n) => (d || x ? String.fromCodePoint(Math.min(0x10ffff, parseInt(d || x, d ? 10 : 16))) : ENT[n] ?? all));
/** XML → { tag, attrs, kids, text } without namespaces, or null. Entities somebody declares themselves are left alone. */
export function parseXml(src) {
  const root = { tag: '', attrs: {}, kids: [], text: '' }, stack = [root];
  for (const m of String(src).matchAll(/<!--[\s\S]*?-->|<!\[CDATA\[([\s\S]*?)\]\]>|<[?!][^>]*>|<(\/?)([^\s/>]+)((?:"[^"]*"|'[^']*'|[^"'>])*?)(\/?)>|([^<]+)/g)) {
    const top = stack.at(-1);
    if (m[1] !== undefined) top.text += m[1];
    else if (m[6] !== undefined) top.text += unent(m[6]);
    else if (m[3]) {
      if (m[2]) { if (stack.length > 1) stack.pop(); continue; }
      const n = { tag: m[3].replace(/^.*:/, ''), attrs: {}, kids: [], text: '' };
      for (const a of m[4].matchAll(/([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) n.attrs[a[1].replace(/^.*:/, '')] = unent(a[2] ?? a[3]);
      top.kids.push(n);
      if (!m[5] && stack.length < 200) stack.push(n);
    }
  }
  return root.kids[0] || null;
}
export const findAll = (n, tag) => (n ? n.kids.flatMap(k => (k.tag === tag ? [k, ...findAll(k, tag)] : findAll(k, tag))) : []);

const MOST = 60 << 20;
/** a zip's files: get(name) → text or null */
export async function openZip(buf) {
  const b = new Uint8Array(buf), v = new DataView(b.buffer, b.byteOffset, b.byteLength), files = new Map();
  let e = b.length - 22;
  while (e >= 0 && v.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) throw new Error('that isn\'t a file I can open');
  let p = v.getUint32(e + 16, true);
  for (let i = v.getUint16(e + 10, true); i > 0 && p + 46 <= b.length && v.getUint32(p, true) === 0x02014b50; i--) {
    const n = v.getUint16(p + 28, true), name = new TextDecoder().decode(b.subarray(p + 46, p + 46 + n));
    files.set(name, { how: v.getUint16(p + 10, true), size: v.getUint32(p + 20, true), at: v.getUint32(p + 42, true) });
    p += 46 + n + v.getUint16(p + 30, true) + v.getUint16(p + 32, true);
  }
  let total = 0;
  return {
    names: [...files.keys()],
    async get(name) {
      const f = files.get(name);
      if (!f) return null;
      const from = f.at + 30 + v.getUint16(f.at + 26, true) + v.getUint16(f.at + 28, true), raw = b.subarray(from, from + f.size);
      if (f.how === 0) return new TextDecoder().decode(raw);
      if (f.how !== 8) throw new Error('that file is packed in a way I can\'t open');
      const parts = [], rd = new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
      for (;;) { const { done, value } = await rd.read(); if (done) break; total += value.length; if (total > MOST) { rd.cancel(); throw new Error('that file is too big once it\'s unpacked'); } parts.push(value); }
      return new Blob(parts).text();
    },
  };
}
