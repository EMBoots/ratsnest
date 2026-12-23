// Port maps, cable lists, inventories and rack layouts: CSV, Excel, Word tables, or pasted from a spreadsheet.
// A table is { name, rows: [[text]] }. guess() works out what each column holds, the person can correct it, tableDraft() reads it.
// No page: tested in tests/import.test.mjs.
import { emptyDraft, kindOf, norm, portNums, shortPort } from './draft.js';
import { shapeOf } from './configs.js';
import { findAll, openZip, parseXml } from './files.js';

export const ROLES = { '': 'Leave out', dev1: 'From: device', port1: 'From: port', via: 'Through: patch panel', viaport: 'Through: panel port', jack: 'Through: wall jack', dev2: 'To: device', port2: 'To: port', desc: 'What\'s on the port', label: 'Cable label', color: 'Cable colour', type: 'Cable type', vlan: 'VLAN', note: 'Note', ip: 'IP address', mac: 'MAC address', serial: 'Serial', model: 'Model', kind: 'Kind of device', rack: 'Rack', u: 'U', room: 'Room' };
const MOST_ROWS = 5000;
const tidy = (s) => String(s ?? '').replace(/[\u00a0\u200b\ufeff]/g, ' ').replace(/\s+/g, ' ').trim();

// ------------------------------------------------------------ getting at the rows
export function parseCsv(text) {
  text = String(text).replace(/^\ufeff/, '').replace(/^sep=(.)\r?\n/i, '');
  const first = text.split(/\r?\n/).slice(0, 12).join('\n').replace(/"(?:[^"]|"")*"/g, ''), count = (c) => first.split(c).length, by = ['\t', ',', ';', '|'].sort((a, b) => count(b) - count(a))[0];
  const rows = [];
  let row = [], cell = '', quoted = false;
  for (let i = 0; i < text.length && rows.length < MOST_ROWS; i++) {
    const c = text[i];
    if (quoted) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false; } else cell += c; } else if (c === '"' && !cell.trim()) { quoted = true; cell = ''; } else if (c === by) { row.push(cell); cell = ''; } else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; } else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return trim(rows);
}
/** cells tidied (Ratsnest's own export puts ' before a leading = + - @), empty rows and columns gone */
function trim(rows) {
  const r = rows.map(x => x.map(c => tidy(c).replace(/^'(?=[=+\-@])/, ''))).filter(x => x.some(Boolean)), w = Math.max(0, ...r.map(x => x.length)), keep = Array.from({ length: Math.min(w, 60) }, (_, i) => i).filter(i => r.some(x => x[i]));
  return r.map(x => keep.map(i => x[i] || ''));
}
const colNo = (ref) => [...(ref.match(/^[A-Z]+/)?.[0] || 'A')].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;
const textOf = (n) => (n ? n.kids.reduce((s, k) => (k.tag === 'rPh' ? s : s + (k.tag === 't' ? k.text : k.tag === 'tab' ? ' ' : k.tag === 'br' ? '\n' : textOf(k))), '') : '');
export async function readXlsx(buf) {
  const zip = await openZip(buf), book = parseXml(await zip.get('xl/workbook.xml') || '');
  if (!book) throw new Error('that isn\'t an Excel workbook');
  const rels = new Map(findAll(parseXml(await zip.get('xl/_rels/workbook.xml.rels') || ''), 'Relationship').map(r => [r.attrs.Id, r.attrs.Target])), shared = findAll(parseXml(await zip.get('xl/sharedStrings.xml') || ''), 'si').map(textOf);
  const out = [];
  for (const s of findAll(book, 'sheet').slice(0, 60)) {
    if (/hidden/i.test(s.attrs.state || '')) continue;
    const to = rels.get(s.attrs.id) || '', x = parseXml(await zip.get(to.startsWith('/') ? to.slice(1) : 'xl/' + to) || '');
    if (!x) continue;
    const rows = [];
    for (const r of findAll(x, 'row').slice(0, MOST_ROWS)) {
      const row = [];
      r.kids.filter(c => c.tag === 'c').forEach((c, i) => {
        const at = c.attrs.r ? colNo(c.attrs.r) : i, v = c.kids.find(k => k.tag === 'v')?.text ?? '';
        if (at < 200) row[at] = c.attrs.t === 's' ? shared[+v] : c.attrs.t === 'inlineStr' ? textOf(c) : c.attrs.t === 'e' ? '' : /^-?\d+\.\d{6,}$/.test(v) ? String(+(+v).toFixed(4)) : v;
      });
      rows[(+r.attrs.r || rows.length + 1) - 1] = Array.from(row, v => v ?? '');
    }
    // a merged cell counts for all of its rows
    for (const m of findAll(x, 'mergeCell').slice(0, 2000)) { const [a, b] = (m.attrs.ref || '').split(':'), c = colNo(a || 'A'), r1 = +(a?.match(/\d+/)?.[0]), r2 = +(b?.match(/\d+/)?.[0]); if (b && colNo(b) === c && r2 - r1 < 100) for (let i = r1; i < r2; i++) if (rows[i]) rows[i][c] ||= rows[r1 - 1]?.[c] || ''; }
    const t = trim(Array.from(rows, r => r || []));
    if (t.length) out.push({ name: s.attrs.name || 'Sheet', rows: t });
  }
  return out;
}
/** a Word document → its tables, and all its words for anything that isn't in one */
export async function readDocx(buf) {
  const zip = await openZip(buf), doc = parseXml(await zip.get('word/document.xml') || ''), body = doc?.kids.find(k => k.tag === 'body');
  if (!body) throw new Error('that isn\'t a Word document');
  const tables = [], text = [];
  let last = '';
  for (const n of body.kids) {
    if (n.tag === 'p') { const t = textOf(n).trim(); if (t) { last = t; text.push(t); } } else if (n.tag === 'tbl') {
      const rows = n.kids.filter(r => r.tag === 'tr').map(r => r.kids.filter(c => c.tag === 'tc').map(c => c.kids.filter(p => p.tag === 'p').map(textOf).join(' ')));
      text.push(...rows.map(r => r.join(' | ')));
      const t = trim(rows);
      if (t.length > 1) tables.push({ name: last.length < 80 ? last : `Table ${tables.length + 1}`, rows: t });
    }
  }
  return { tables, text: text.join('\n') };
}
/** Markdown tables in a page */
export function mdTables(text) {
  const out = [], lines = String(text).split(/\r?\n/);
  let last = '';
  for (let i = 0; i < lines.length; i++) {
    if (!/^\s*\|?.*\|/.test(lines[i]) || !/^\s*\|?\s*:?-{2,}[\s|:-]*$/.test(lines[i + 1] || '')) { if (lines[i].trim()) last = lines[i].replace(/^#+\s*|\*\*/g, '').trim(); continue; }
    const rows = [], cells = (l) => l.replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, '$1').trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map(c => c.replace(/\\\|/g, '|').replace(/[*`]/g, ''));
    rows.push(cells(lines[i]));
    for (i += 2; i < lines.length && lines[i].includes('|'); i++) rows.push(cells(lines[i]));
    out.push({ name: last.slice(0, 80) || `Table ${out.length + 1}`, rows: trim(rows) });
  }
  return out;
}

// ------------------------------------------------------------ which column is what
function roleOf(head) {
  const s = head.toLowerCase().replace(/[_\-./#()]+/g, ' ').replace(/\s+/g, ' ').trim(), port = /\b(ports?|interface|int|if|intf|switchport)\b/.test(s);
  if (!s || s.length > 50) return '';
  const side = /\b(from|source|src|origin|local|near|side a|a side|a end|end a|switch|sw)\b|^a\b/.test(s) ? 1 : /\b(to|dest|destination|target|remote|far|connected|connects|connection|neighbou?r|endpoint|end device|side [bz]|[bz] side|[bz] end|end [bz]|plugged)\b|^[bz]\b/.test(s) ? 2 : 0;
  if (/vlan/.test(s)) return 'vlan';
  if (/colou?r/.test(s)) return 'color';
  if (/\bmac\b/.test(s)) return 'mac';
  if (/\bip(v4)?\b|\baddress\b/.test(s)) return 'ip';
  if (/serial|\bs ?n\b/.test(s)) return 'serial';
  if (/^(u|ru|ru ?s|rack ?u(nit)?s?|u (position|no|number)|rack position|position|(start|bottom|lowest)(ing)? u|unit)$/.test(s)) return 'u';
  if (/panel|\bpatch\b|\bpp\b/.test(s)) return port ? 'viaport' : 'via';
  if (/jack|outlet|\bwall\b|\bdrop\b|face ?plate|socket/.test(s)) return 'jack';
  if (/(cable|wire|media|connector).*(type|kind|cat)|^(medium|media|cat|category)$/.test(s)) return 'type';
  if (/\blabel\b|\btag\b|(cable|wire|run|circuit) ?(id|no|number|name)?$/.test(s)) return 'label';
  if (/^(device |equipment )?(type|kind|role|function)$/.test(s)) return 'kind';
  if (/model|\bpart\b|\bsku\b|hardware|platform|make/.test(s)) return 'model';
  if (/rack|cabinet|enclosure/.test(s) && !port) return 'rack';
  if (/note|remark|comment/.test(s)) return 'note';
  if (port) return side ? 'port' + side : 'port';
  if (/description|\bdesc\b|^(purpose|use|usage|used for|assignment|assigned to)$/.test(s)) return 'desc';
  if (/^(room|location|office|area|floor|building|site|closet|desk)( (no|number|name))?$/.test(s)) return 'room';
  if (side) return 'dev' + side;
  if (/device|\bname\b|host|system|equipment|asset|machine|appliance|\bitem\b|client|user/.test(s)) return 'dev';
  return '';
}
const portish = (s) => /^((gi|te|fa|eth?|ge|xe|po?rt|gig|ten|ether|sfp|wan|lan)[a-z]*[\s-]*)?\d+([/.:]\d+){0,3}$/i.test(s);
/** → { head: row of the headings or -1, roles: [role per column] } */
export function guess(table) {
  const { rows } = table, w = Math.max(0, ...rows.map(r => r.length));
  let head = -1, best = 1;
  rows.slice(0, 15).forEach((r, i) => { const n = new Set(r.map(roleOf).filter(Boolean)).size, full = r.filter(Boolean).length; if (n > best && n >= full / 2 - 0.5 || n === 2 && best === 1 && full === 2 || n === 1 && w === 1 && !i) { best = n; head = i; } });
  const col = (i) => rows.slice(head + 1).map(r => r[i]).filter(Boolean), distinct = (i) => new Set(col(i).map(norm)).size;
  const roles = Array.from({ length: w }, (_, i) => (head < 0 ? '' : roleOf(rows[head][i] || ''))), has = (r) => roles.includes(r), set = (i, r) => { roles[i] = has(r) ? '' : r; };
  if (head < 0) {
    const c = Array.from({ length: w }, (_, i) => { const v = col(i); return v.length && v.filter(portish).length / v.length > 0.7; });
    if (w >= 4 && !c[0] && c[1] && !c[2] && c[3]) ['dev1', 'port1', 'dev2', 'port2'].forEach((r, i) => { roles[i] = r; });
    else if (w >= 2 && c[0] && !c[1]) { roles[0] = 'port1'; roles[1] = 'desc'; } else if (w >= 3 && !c[0] && c[1]) { roles[0] = 'dev1'; roles[1] = 'port1'; roles[2] = 'desc'; } else if (w >= 2) { roles[0] = 'dev1'; roles[1] = 'dev2'; }
    return { head, roles };
  }
  // "Device, Port, Device, Port": in the order they stand
  roles.forEach((r, i) => { if (r === 'dev') { const lone = !has('dev1') && !has('dev2') && roles.filter(x => x === 'dev').length === 1 && (has('port') || has('port1')) && distinct(i) > col(i).length * 0.6 && !has('desc') && distinct(i) > 2; set(i, lone ? 'dev2' : has('dev1') ? 'dev2' : 'dev1'); } });
  roles.forEach((r, i) => { if (r === 'port') { const before = roles.slice(0, i).filter(x => /^dev/.test(x)).at(-1); set(i, before === 'dev2' && !has('port2') && has('dev1') ? 'port2' : has('port1') ? 'port2' : 'port1'); } });
  roles.forEach((r, i) => { if (r && roles.indexOf(r) < i) roles[i] = ''; });
  const cables = has('dev2') || has('desc') || has('via') || has('viaport') || has('jack') || has('port1');
  if (cables && has('kind') && !has('type') && col(roles.indexOf('kind')).some(cableType)) roles[roles.indexOf('kind')] = 'type';
  if (has('desc') && (has('dev2') || !has('port1'))) set(roles.indexOf('desc'), 'note');
  return { head, roles };
}

// ------------------------------------------------------------ what's in a cell
const COLORS = [['grey', /gr[ae]y|silver/], ['aqua', /aqua|teal|turq|cyan/], ['purple', /purple|violet|magenta/], ['blue', /blue/], ['white', /white/], ['black', /black/], ['yellow', /yellow/], ['orange', /orange/], ['red', /\bred\b|pink/], ['green', /green/]];
export const cableColor = (s) => COLORS.find(([, re]) => re.test(String(s || '').toLowerCase()))?.[0];
export function cableType(s) {
  s = String(s || '').toLowerCase();
  return [['cat6a', /6 ?a\b|cat ?-?7/], ['cat6', /cat(egory)? ?-?6|\bc6\b/], ['cat5e', /cat(egory)? ?-?5/], ['om4', /om ?4/], ['om3', /om ?3|multi ?-?mode|\bmmf?\b/], ['os2', /os ?2|single ?-?mode|\bsmf?\b/], ['dac', /\bdac\b|twin ?ax/], ['power', /power|\bc13\b|\bc14\b/], ['console', /console|serial/]].find(([, re]) => re.test(s))?.[0];
}
const EMPTY = /^(-+|n ?\/? ?a|none|nil|tbd|\?+|x|(is )?(un-?used|not (used|connected|in use)|empty|free|spare|available|open|disabled|shut ?down|reserved|blank|down|vacant)( port)?)\.?$/i;
export const nothing = (s) => !s || EMPTY.test(s);
/** "SW1 Gi1/0/3", "SW1: 3", "PP-A port 12" → [name, port] */
export function splitEnd(s, always = false) {
  const m = s.match(/^(.+?)\s*[:|>]\s*(?:port\s*)?([\w/.-]*\d[\w/]*)$/i) || s.match(/^(.+?)[\s,/-]+((?:port|p|gi|te|fa|eth|twe|hu|fo|ge|xe|gig|ten|sfp|wan|lan|gigabitethernet|tengigabitethernet|fastethernet|ethernet|ether|int)[\s-]*\d+(?:\/\d+)*)$/i) || s.match(/^(.*\S)\s+(\d+(?:\/\d+)+)$/);
  if (m) return [m[1].replace(/[\s,]+$/, ''), m[2]];
  const n = s.match(/^(.*?[^\s\d/-].*?)[\s/-]+(\d{1,3})$/) || (always && s.match(/^([A-Za-z]+)(\d{1,3})$/));
  return n && (always || ['panel', 'switch'].includes(kindOf(n[1])) && /\d|[-\s][a-z]$/i.test(n[1])) ? [n[1], n[2]] : [s, ''];
}

// ------------------------------------------------------------ a table → a draft
export function tableDraft(table, { head, roles } = guess(table), file = '') {
  const out = emptyDraft(), col = Object.fromEntries(roles.map((r, i) => [r, i]).filter(([r]) => r)), has = (r) => col[r] !== undefined, body = table.rows.slice(head + 1);
  const get = (row, r) => (has(r) ? row[col[r]] || '' : ''), devs = new Map(), ports = new Map(), base = file.replace(/\.\w+$/, '');
  const above = head > 0 ? table.rows.slice(0, head).flat().find(c => c && c.length < 60) : '';
  const sheet = /^(sheet|table|tabelle|feuil|hoja|blad)\s*\d*$/i.test(table.name || '') ? '' : table.name;
  const title = tidy(above || sheet || base).replace(/^(switch|device|host)( ?name)?\s*:\s*/i, '').replace(/[\s_-]*(port ?(map(ping)?|list|assignments?|layout)|cable ?(list|map)|patch ?(list|map)|connections)\s*$/i, '').trim();
  const lists = has('port1') || has('dev2') || has('via') || has('viaport') || has('jack') || has('desc'), says = `Row in “${tidy(sheet || base || 'the table')}”`;
  const need = (name, more = {}) => {
    const k = norm(name);
    if (!k) return null;
    if (!devs.has(k)) { const d = { key: 't' + devs.size, name: name.slice(0, 80), kind: '', sure: 1, why: says }; devs.set(k, d); out.devices.push(d); }
    const d = devs.get(k);
    for (const [f, v] of Object.entries(more)) if (v && !d[f]) d[f] = v;
    return d;
  };
  const uOf = (s) => { const n = s.match(/\d+/g)?.map(Number); return n ? { u: Math.min(...n), height: n.length > 1 && /[-–]|to/.test(s) ? Math.abs(n[1] - n[0]) + 1 : 0 } : {}; };
  const about = (r) => ({ ip: get(r, 'ip').match(/\d+(\.\d+){3}/)?.[0], mac: get(r, 'mac').match(/^[0-9a-f:.\s-]{12,17}$/i)?.[0], serial: get(r, 'serial'), model: get(r, 'model'), kind: kindOf(get(r, 'kind'), get(r, 'model')), room: get(r, 'room') });
  const wire = (a, b, more) => { if (a.d && b.d && a.d !== b.d) { out.cables.push({ a: { dev: a.d.key, port: a.p }, b: { dev: b.d.key, port: b.p }, sure: 1, why: says, ...more }); return true; } return false; };
  let from = '', skipped = 0;
  const one = new Set(['pc', 'phone', 'printer', 'camera', 'ap', 'iot', 'jack']), used = new Map();
  for (const r of body) {
    if (r.filter(Boolean).length < 2 && body.length > 3 && r.length > 2) { const c = r.find(Boolean); if (c && has('port1') && !has('dev1')) from = c.replace(/^(switch|device)\s*:\s*/i, ''); continue; }      // a heading between the rows
    if (head >= 0 && r.every((c, i) => c === table.rows[head][i])) continue;
    let n1 = get(r, 'dev1'), p1 = get(r, 'port1');
    if (!lists) {      // an inventory or a rack layout
      if (nothing(n1)) continue;
      const u = uOf(get(r, 'u'));
      need(n1, { ...about(r), rack: get(r, 'rack') || (u.u ? title || 'Rack' : ''), ...u });
      continue;
    }
    if (n1 && !p1) [n1, p1] = splitEnd(n1);
    if (n1) from = n1; else if (has('dev1') && !p1) continue; else n1 = from || title || 'Switch';
    if (!p1 && has('port1')) continue;
    const src = need(n1);
    if (!src) continue;
    if (p1) { if (!ports.has(src)) ports.set(src, new Set()); ports.get(src).add(p1); }
    const vtext = get(r, 'vlan'), vm = vtext.match(/^(?:vlan ?)?(\d{1,4})\b\s*[-:(]?\s*([^)\d,][^),]*)?\)?$/i), vlan = vm ? +vm[1] : null;
    if (vm?.[2] && !out.vlans.some(v => v.id === vlan)) out.vlans.push({ id: vlan, name: vm[2].trim() }); else if (vlan > 1 && !out.vlans.some(v => v.id === vlan)) out.vlans.push({ id: vlan, name: '' });
    const more = { label: nothing(get(r, 'label')) ? '' : get(r, 'label'), color: cableColor(get(r, 'color')), type: cableType(get(r, 'type')), vlan, note: nothing(get(r, 'note')) ? '' : get(r, 'note') };

    // From → panel front, panel back → jack back, jack → To
    let at = { d: src, p: p1 }, vn = get(r, 'via'), vp = get(r, 'viaport'), jn = get(r, 'jack'), n2 = get(r, 'dev2'), p2 = get(r, 'port2'), did = false;
    if (nothing(vn)) vn = ''; if (nothing(vp)) vp = '';
    if (vn && !vp) [vn, vp] = splitEnd(vn, true); else if (vp && !vn && !/^\d+$/.test(vp)) [vn, vp] = splitEnd(vp, true);
    if (/^\d+$/.test(vn) && !vp) { vp = vn; vn = ''; }
    if (vp) { const d = need(vn ? (/^[a-z]$|^\d+$/i.test(vn) ? `Panel ${vn}` : vn) : 'Patch panel', { kind: 'panel' }); did = wire(at, { d, p: vp }, more) || did; at = { d, p: `${vp.match(/\d+$/)?.[0] || vp}r` }; if (!ports.has(d)) ports.set(d, new Set()); ports.get(d).add(vp); }
    if (!nothing(jn)) { const d = need(/^[\d.-]+$/.test(jn) ? `Jack ${jn}` : jn, { kind: 'jack', room: get(r, 'room') }); did = wire(at, { d, p: '1r' }, { ...more, note: '' }) || did; at = { d, p: '1' }; }
    if (n2 && !p2) [n2, p2] = splitEnd(n2);
    if (!nothing(n2)) {
      const info = about(r), k = info.kind || kindOf(n2) || (/^(gi|te|fa|eth\d|ge-|xe-)/.test(shortPort(p2)) ? 'switch' : '');
      let name = n2;
      // "PC" on ten ports is ten PCs
      if (one.has(k || 'iot') && !(p2 && !used.get(norm(n2))?.has(p2))) { for (let i = 2; used.has(norm(name)); i++) name = `${n2} ${i}`; }
      if (!used.has(norm(name))) used.set(norm(name), new Set());
      used.get(norm(name)).add(p2);
      did = wire(at, { d: need(name, { ...info, kind: k }), p: p2 }, more) || did;
    } else if (has('desc') && p1 && !nothing(get(r, 'desc'))) { out.hints.push({ dev: at.d.key, port: at.p, text: get(r, 'desc'), vlan, sure: 0.8, more }); did = true; }
    if (!did && r.filter(Boolean).length > 1) skipped++;
  }
  for (const d of out.devices) {
    const l = [...(ports.get(d) || [])], high = Math.max(0, ...l.map(p => portNums(shortPort(p))?.at(-1) || 0));
    d.kind ||= kindOf(d.model, d.name) || (l.length > 7 || high > 8 && l.length > 1 || norm(d.name) === norm(title) && l.length ? 'switch' : lists ? 'iot' : 'other');
    if (d.kind === 'panel') d.ports = { rj: high > 24 ? 48 : 24, sfp: 0, rough: true };
    else if (d.kind === 'switch' && l.length > 4 && l.length >= high && !d.model) { const s = shapeOf(l.map(p => ({ name: p, s: shortPort(p) })), '', { partial: true }); d.ports = { rj: s.rj, sfp: s.sfp, rough: true }; d.map = s.map; }
  }
  if (skipped) out.notes.push(`${skipped} ${skipped === 1 ? 'row says' : 'rows say'} nothing is plugged in, so there's no cable for ${skipped === 1 ? 'it' : 'them'}.`);
  return out;
}
