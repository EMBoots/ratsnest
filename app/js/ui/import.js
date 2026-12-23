// Import: photos, video, configs, port maps and documents in, a list to look over, then one step onto the map.
// Configs and tables are read right here (app/js/import/). Pictures and loose documents are read by Claude: through the server with the
// person's API key (reader.py), only when they press Read, or in their own Claude app, with the question and the answer carried by hand.
import { $, $$, I, KIND_ICON, download, esc, h, ic, on, plural, toast } from '../core.js';
import { CABLE_TYPES, JACKETS, KINDS, isRacked, portOf, portsOf } from '../catalog.js';
import { S, api, edit, editPages, looking, newPage, select, undo } from '../store.js';
import { view } from '../scene.js';
import { KEY_HELP, aiKey } from './account.js';
import { readConfig } from '../import/configs.js';
import { build, merge, plan } from '../import/draft.js';
import { ROLES, guess, mdTables, parseCsv, readDocx, readXlsx, tableDraft } from '../import/tables.js';
import { aiDraft, askText, readAnswer, readImport, scrub } from '../import/ai.js';
import { packed, pdfData, readPicture, readVideo } from '../import/media.js';

const CODE_HELP = 'https://github.com/EMBoots/ratsnest/blob/main/docs/IMPORT.md#with-claude-code';
const BLANK = 'data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==';
const MOST_PICTURES = 16, BIG = 200 << 20;
let st = null, box = null, n = 0, ask = null;      // ask: the questions for the Claude app
const fresh = () => ({ step: 'files', items: [], answers: [], pics: [], choice: { match: {}, name: {}, kind: {}, ports: {}, on: {}, to: {} }, rack: 'new', sheets: false, hint: '', edit: new Set(), pic: null, job: null, cost: 0, app: false });

export function openImport(files) {
  if (looking()) return;
  if (!st || st.site !== S.id) { drop(); st = { ...fresh(), site: S.id }; }
  if (!box) {
    box = h(`<div class="modal imp"><div class="modal-card" role="dialog" aria-modal="true" aria-label="Import" tabindex="-1"><div class="modal-h"><b>Import</b><button type="button" class="hbtn" data-i="close" title="Close (Esc)">${I.x}</button></div><div class="imp-b"></div><div class="modal-f"></div></div></div>`);
    document.body.append(box);
    box.addEventListener('click', click);
    box.addEventListener('change', change);
    box.addEventListener('paste', paste);
    for (const t of ['pointerover', 'focusin']) box.addEventListener(t, e => { const r = e.target.closest?.('[data-pic]'); if (r) show(JSON.parse(r.dataset.pic)); });
    for (const t of ['pointerdown', 'focusin']) box.addEventListener(t, e => { if (e.target.matches?.('select[data-lazy]')) fill(e.target); });
    box.addEventListener('dragover', e => { e.preventDefault(); box.classList.add('over'); });
    box.addEventListener('dragleave', e => { if (!box?.contains(e.relatedTarget)) box?.classList.remove('over'); });
    box.addEventListener('drop', e => { e.preventDefault(); box.classList.remove('over'); take(e.dataTransfer.files); });
    addEventListener('keydown', key, true);
  }
  $('#toast').classList.add('hidden');
  draw();
  $('.modal-card', box).focus();
  if (files) take(files);
}
const key = (e) => { if (e.key === 'Escape' && !document.querySelector('.modal:not(.imp)')) { e.preventDefault(); e.stopPropagation(); close(); } else if (e.key === 'Tab' && !document.querySelector('.modal:not(.imp)')) trap(e); };
function trap(e) {
  const f = $$('button, input, select, textarea, summary, a[href]', box).filter(x => !x.disabled && x.offsetParent), i = f.indexOf(document.activeElement);
  if (f.length && (e.shiftKey ? i <= 0 : i === f.length - 1)) { e.preventDefault(); f.at(e.shiftKey ? -1 : 0).focus(); }
}
/** closing keeps what's there: opening it again goes on from the same place */
function close() { box?.remove(); box = null; removeEventListener('keydown', key, true); if (st?.items.length) toast('Import is kept as it was until you reload the page', { label: 'Open', run: () => openImport() }); }
function drop() { if (st?.job) api('DELETE', '/api/read/' + st.job.id).catch(() => {}); st?.items.forEach(i => i.pics?.forEach(p => URL.revokeObjectURL(p.url))); st = null; }
on('open', () => { if (box && st?.site !== S.id) { box.remove(); box = null; removeEventListener('keydown', key, true); } });

// ------------------------------------------------------------ taking files in
async function take(files) {
  const mine = st;
  for (const f of [...(files || [])]) {
    const it = { id: 'i' + n++, name: f.name || 'Picture', type: 'wait', say: 'Opening it…' };
    st.items.push(it);
    draw();
    try { Object.assign(it, { say: '' }, await sort(f, it)); } catch (e) { Object.assign(it, { type: 'bad', say: `Can't use this: ${e.message}` }); }
    if (st !== mine) return;
    if (it.answer) got(st, it.answer, [it], it.pics);
    if (box) draw();
  }
}
async function sort(f, it) {
  const name = f.name || '', type = f.type || '';
  if (type.startsWith('video/') || /\.(mp4|mov|m4v|webm|mkv|avi)$/i.test(name)) {
    if (f.size > 2 ** 31) throw new Error('it\'s over 2 GB');
    let last = 0;
    return { type: 'pics', video: true, pics: await readVideo(f, p => { if (Date.now() - last < 200) return; last = Date.now(); it.say = `Picking the sharpest stills, ${Math.round(p * 100)}%`; const el = box && $(`[data-item="${it.id}"] small`, box); if (el) el.textContent = it.say; }) };
  }
  if (type.startsWith('image/') && !/svg/.test(type) || /\.(jpe?g|png|webp|gif|heic|heif)$/i.test(name)) return { type: 'pics', pics: [await readPicture(f)] };
  if (f.size > BIG) throw new Error('it\'s too big');
  const head = new Uint8Array(await f.slice(0, 8).arrayBuffer()), is = (...b) => b.every((x, i) => head[i] === x);
  if (is(0x25, 0x50, 0x44, 0x46)) { if (f.size > 15 << 20) throw new Error('PDFs can be up to 15 MB'); return { type: 'paper', pdf: f }; }
  if (is(0x50, 0x4b)) {
    const buf = await f.arrayBuffer();
    if (/\.docx$/i.test(name)) { const d = await readDocx(buf); return d.tables.length ? tables(d.tables, name) : { type: 'paper', text: d.text }; }
    if (/\.unf$/i.test(name)) throw new Error('a UniFi backup is encrypted. docs/IMPORT.md says how to get the device list instead');
    return tables(await readXlsx(buf), name);
  }
  if (is(0xd0, 0xcf, 0x11, 0xe0)) throw new Error('that\'s the old Office format. Save it as .xlsx or .docx');
  if (/\.unf$|\.exp$/i.test(name)) throw new Error('that backup is encrypted, so only its own controller can open it');
  let text = await f.text();
  if (is(0xff, 0xfe)) text = new TextDecoder('utf-16le').decode(await f.arrayBuffer());
  if (/\x00/.test(text.slice(0, 4000))) throw new Error('it isn\'t text, a picture or a document');
  const got = words(text, name);
  // a picture that won't open is left blank, so the others keep their numbers
  for (const p of got.pictures || []) {
    const name = String(p.name || 'Picture').slice(0, 120);
    try { got.pics.push(await readPicture(new File([Uint8Array.from(atob(p.data), c => c.charCodeAt(0))], name))); } catch { got.pics.push({ name, w: 4, h: 3, url: BLANK }); }
  }
  delete got.pictures;
  return got;
}
function words(text, name) {
  if (!text.trim()) throw new Error('it\'s empty');
  const a = readImport(text);
  if (a) return { type: 'answer', say: `Read by Claude: ${plural(a.answer.devices.length, 'device')}, ${plural(a.answer.cables.length, 'cable')}`, ...a, pics: [] };
  if (/^\s*\{/.test(text)) { try { const j = JSON.parse(text); if (Array.isArray(j.devices) && Array.isArray(j.cables) && Array.isArray(j.racks)) return { type: 'bad', say: 'That\'s a whole Ratsnest site. Bring it in from the site menu at the top left' }; } catch { /* not JSON */ } }
  const c = readConfig(text, name);
  if (c) return { type: 'config', ...c };
  const md = mdTables(text);
  if (md.length) return tables(md, name);
  const rows = parseCsv(text), wide = rows.filter(r => r.filter(Boolean).length > 1).length;
  if (/\.(csv|tsv)$/i.test(name) || (rows.length > 1 && wide / rows.length > 0.8 && /\t|;|(,.*){2}/.test(text.split('\n')[0]))) return tables([{ name: name.replace(/\.\w+$/, ''), rows }], name);
  if (text.length > 280_000) throw new Error('it\'s more text than can be read in one go');
  return { type: 'paper', text };
}
function tables(list, name) {
  if (!list.some(t => t.rows.length)) throw new Error('there\'s nothing in it');
  return { type: 'table', file: name, tables: list.filter(t => t.rows.length).map(t => { const g = guess(t); return { ...t, g, use: useful(g.roles) }; }) };
}
const useful = (r) => r.includes('dev1') || r.includes('port1') && (r.includes('desc') || r.includes('dev2') || r.includes('via')) || r.includes('dev2') && r.includes('dev1');
function paste(e) {
  if (e.clipboardData.files.length) { e.preventDefault(); return take(e.clipboardData.files); }
}
function choose(accept, capture, many = true) {
  const i = document.createElement('input');
  Object.assign(i, { type: 'file', multiple: many, accept });
  if (capture) i.setAttribute('capture', 'environment');
  i.onchange = () => take(i.files);
  i.click();
}

// ------------------------------------------------------------ drawing it
function draw() {
  if (!box) return;
  const b = $('.imp-b', box), top = b.scrollTop, was = document.activeElement?.closest?.('[data-k]')?.dataset.k;
  box.classList.toggle('review', st.step === 'review');
  (st.step === 'files' ? drawFiles : drawReview)(b, $('.modal-f', box));
  b.scrollTop = top;
  if (was) $(`[data-k="${CSS.escape(was)}"]`, b)?.focus({ preventScroll: true });
}
const btn = (k, text, icon = '', cls = '', more = '') => `<button type="button" class="btn ${cls}" data-i="${k}" ${more}>${icon ? ic(icon) : ''}${text}</button>`;
const toRead = () => st.items.filter(i => (i.type === 'pics' || i.type === 'paper') && !i.read);
function drawFiles(b, foot) {
  const touch = matchMedia('(pointer: coarse)').matches, ai = S.me.ai?.on, unread = toRead(), pics = unread.reduce((s, i) => s + (i.pics?.length || 0), 0);
  b.innerHTML = `<div class="imp-drop">${ic('up')}<b>Drop files here</b><p>Photos or a video of the rack. Switch, router and firewall configs. Port maps and cable lists in Excel, CSV or Word. PDFs and diagrams.</p>
      <div>${btn('choose', 'Choose files', '', 'primary')}${touch ? btn('photo', 'Take a photo', 'camera') + btn('video', 'Record a video', 'camera') : ''}${btn('text', 'Paste text', 'pencil')}</div></div>
    ${st.typing ? `<div class="imp-paste"><textarea class="field mono" rows="7" data-k="typed" spellcheck="false" placeholder="A config, the output of “show cdp neighbors detail”, or cells copied from a spreadsheet"></textarea>${btn('typed', 'Use this text')}</div>` : ''}
    ${st.items.map(item).join('')}
    ${unread.length ? reading(ai, unread, pics) : ''}`;
  const ready = st.items.some(i => i.draft || i.type === 'table' && i.tables.some(t => t.use)) || st.answers.length;
  foot.innerHTML = `${st.items.length ? btn('again', 'Start over') : ''}<span class="spacer"></span>${btn('review', 'Look it over', '', ready && !unread.length ? 'primary' : '', ready && !st.job ? '' : 'disabled')}`;
}
function item(i) {
  const icon = { pics: i.video ? 'camera' : 'image', config: 'port', table: 'table', paper: 'page', answer: 'check', bad: 'warn' }[i.type] || 'page';
  const c = i.draft, near = c?.cables.length, say = i.say && i.type !== 'config' ? i.say : i.type === 'config' ? `${i.platform} config: ${plural(c.devices.length, 'device')}, ${near ? plural(near, 'cable') : `${plural(c.hints.length, 'port description')}, no neighbours listed`}` : i.type === 'table' ? i.tables.map(t => `${t.name || 'Table'}: ${plural(t.rows.length - t.g.head - 1, 'row')}`).slice(0, 3).join('; ') : i.type === 'pics' ? (i.video ? plural(i.pics.length, 'still') + ' picked from the video' : 'Photo') : i.pdf ? 'PDF' : 'Text without a table or a config I know';
  return `<div class="imp-item ${i.type}" data-item="${i.id}">${i.pics ? `<span class="thumbs">${i.pics.slice(0, 6).map(p => `<img src="${esc(p.url)}" alt="">`).join('')}</span>` : ic(icon)}<div><b>${esc(i.name)}</b><small>${esc(say)}${i.read && !i.answer ? ', read' : ''}</small></div><button type="button" class="hbtn" data-i="remove" data-id="${i.id}" title="Take it out">${I.x}</button>
    ${i.type === 'table' ? i.tables.map((t, k) => table(i, t, k)).join('') : ''}</div>`;
}
function table(i, t, k) {
  const rows = t.rows.slice(Math.max(0, t.g.head), Math.max(0, t.g.head) + 5);
  return `<details class="imp-tab"${t.use ? '' : ' open'}><summary>${esc(t.name || 'Table')}: ${t.use ? 'what the columns are' : 'say what the columns are, or it\'s left out'}</summary><div><table><thead><tr>${t.g.roles.map((r, c) => `<th><select data-role="${c}" data-id="${i.id}" data-t="${k}" data-k="${i.id}.${k}.${c}" aria-label="Column ${c + 1}">${Object.entries(ROLES).map(([v, l]) => `<option value="${v}"${v === r ? ' selected' : ''}>${l}</option>`).join('')}</select></th>`).join('')}</tr></thead><tbody>${rows.map((r, q) => `<tr${q === 0 && t.g.head >= 0 ? ' class="hd"' : ''}>${t.g.roles.map((_, c) => `<td>${esc((r[c] || '').slice(0, 60))}</td>`).join('')}</tr>`).join('')}</tbody></table></div></details>`;
}
function reading(ai, unread, pics) {
  const pdfs = unread.filter(i => i.pdf).length, texts = unread.filter(i => i.text).length, what = [pics && plural(pics, 'picture'), pdfs && plural(pdfs, 'PDF'), texts && plural(texts, 'text')].filter(Boolean).join(' and ');
  if (st.app && !st.job) return byHand();
  if (!ai) return `<div class="imp-ai">${ic('search')}<div><b>Have ${what} read by Claude</b><p>Photos, video and loose documents are read by Claude, Anthropic's AI. Ask it in your own Claude app, which works with a free or paid personal account, or put in an <a href="${KEY_HELP}" target="_blank" rel="noopener">API key</a> and Ratsnest does the asking. Configs and tables need neither.</p><div class="imp-go">${btn('app', 'Use my Claude app', '', 'primary')}${btn('key', 'Add an API key')}</div></div></div>`;
  if (st.job) return `<div class="imp-ai">${ic('search')}<div><b class="going">${esc(st.job.say)}</b><p>This can take a few minutes. You can close this window and come back.</p></div>${btn('stop', 'Stop')}</div>`;
  return `<div class="imp-ai">${ic('search')}<div><b>Have ${what} read by Claude</b><p>${[pics && (pics > 1 ? 'The pictures' : 'The picture'), pdfs && 'the PDF', texts && 'the text, without its passwords,'].filter(Boolean).join(' and ').replace(/^t/, 'T')} and your device names go to Anthropic for this${unread.some(i => i.video) ? '; the video itself and its sound don\'t' : ''}.${pdfs ? ' Passwords in a PDF go along too, so check that there are none.' : ''} ${pics > MOST_PICTURES ? `Only ${MOST_PICTURES} pictures go in at once, so the rest is read after that.` : pics ? 'Straight, sharp and close enough to read the port numbers works best.' : ''} It's paid with your key, ending in ${esc(S.me.ai.ends)}: <button type="button" class="link" data-i="key">Change it</button>, or <button type="button" class="link" data-i="app">use your Claude app</button> instead.</p>
    <input class="field" data-k="hint" data-hint maxlength="1000" value="${esc(st.hint)}" placeholder="Anything worth knowing? “Left rack is the ISP's”"></div>${btn('read', 'Read', '', 'primary')}</div>`;
}

/** the three steps with somebody's own Claude app */
function byHand() {
  const { list, pics, pdf } = batch(), later = toRead().length > list.length, video = list.some(i => i.video), texts = list.some(i => i.text);
  return `<div class="imp-ai">${ic('search')}<div><b>Ask your own Claude app</b><p>It uses your Claude account and counts towards its limits. What you attach there goes to Anthropic, along with your device names. In Claude Code, <a href="${CODE_HELP}" target="_blank" rel="noopener">/map-rack</a> does it all in one go.${pdf ? ' Passwords in a PDF go along too, so check that there are none.' : ''}${later ? ' The rest comes after this, in a chat of its own.' : ''}</p>
    <input class="field" data-k="hint" data-hint maxlength="1000" value="${esc(st.hint)}" placeholder="Anything worth knowing? “Left rack is the ISP's”">
    <ol class="imp-app"><li><span>Copy the question${texts ? ', which has your text in it without its passwords,' : ''} and paste it into a new chat.</span><div class="imp-go">${btn('ask', 'Copy the question', '', 'primary')}<a class="btn" href="https://claude.ai/new" target="_blank" rel="noopener">Open Claude</a></div></li>
    ${pics.length ? `<li><span>Attach ${video ? `${plural(pics.length, 'picture')}${pics.length > 1 ? ', in this order' : ''}. Claude doesn't take videos, so save them here first: they ${list.length > 1 ? 'include' : 'are'} the sharpest stills from yours` : pics.length > 1 ? `your ${pics.length} photos, in this order` : 'your photo'}. Then send it.</span><div class="imp-go">${btn('save', video ? 'Save the pictures' : 'Save smaller copies')}</div></li>` : pdf ? `<li><span>Attach ${esc(pdf.name)}. Then send it.</span></li>` : '<li><span>Send it.</span></li>'}
    <li><span>Copy the code block it answers with, and paste it here.</span><textarea class="field mono" rows="4" data-k="answer" spellcheck="false" aria-label="Claude's answer"></textarea><div class="imp-go">${btn('answer', 'Use this answer', '', 'primary')}${btn('noapp', 'Back')}</div></li></ol></div></div>`;
}
async function openApp() {
  try { ask ||= { space: (await api('GET', '/api/question/space')).text, paper: (await api('GET', '/api/question/paper')).text }; } catch (e) { return toast(e.message); }
  if (st) { st.app = true; draw(); $('.imp-ai', box)?.scrollIntoView({ block: 'nearest' }); }
}
async function copyQuestion(b) {
  const { kind, list } = batch(), text = askText(ask[kind], { known: S.site.devices.map(d => d.name), hint: st.hint, texts: list.filter(i => i.text) });
  try { await navigator.clipboard.writeText(text); toast('Copied. Paste it into a new chat with Claude'); } catch {      // no clipboard over plain http
    const li = b.closest('li'), t = $('textarea', li) || h('<textarea class="field mono" rows="4" readonly aria-label="The question"></textarea>');
    t.value = text;
    li.append(t);
    t.focus();
    t.select();
    toast('It\'s selected: copy it from here');
  }
}
async function savePictures() {
  for (const [i, p] of batch().pics.entries()) {
    download(`${String(i + 1).padStart(2, '0')} ${p.name.replace(/\.\w{2,5}(?= at |$)/, '').replace(/[^\p{L}\p{N} ._-]+/gu, '-')}.jpg`, p.blob, 'image/jpeg');
    await new Promise(r => setTimeout(r, 250));      // browsers drop downloads that come all at once
  }
}
function useAnswer() {
  const { list, pics } = batch(), t = $('[data-k=answer]', box).value;
  if (!t.trim()) return toast('Paste Claude\'s answer first');
  try { got(st, readAnswer(t), list, pics); } catch (e) { return toast(e.message); }
  if (!toRead().length) st.step = 'review';
  draw();
}

// ------------------------------------------------------------ having it read
/** what goes in one go: photos and papers are asked about differently, so they go one after the other */
function batch() {
  const take = [], part = toRead();
  let room = MOST_PICTURES, pdf = null;
  for (const i of part) {
    if (i.pics) { if (i.pics.length <= room) { take.push(i); room -= i.pics.length; } } else if (!(i.pdf && pdf)) { take.push(i); if (i.pdf) pdf = i; }
  }
  const seen = take.filter(i => i.pics), list = seen.length ? seen : take;
  return { kind: seen.length ? 'space' : 'paper', list, pics: list.flatMap(i => i.pics || []), pdf: seen.length ? null : pdf };
}
function got(mine, answer, list, pics) {
  mine.answers.push(aiDraft(answer, pics, mine.pics.length));
  mine.pics.push(...pics);
  list.forEach(i => { i.read = true; });
}
async function read() {
  const mine = st, { kind, list, pics, pdf } = batch();
  st.job = { id: '', say: 'Sending it…' };
  draw();
  try {
    const { job } = await api('POST', '/api/read', { kind, pictures: await Promise.all(pics.map(packed)), pdf: pdf ? await pdfData(pdf.pdf) : undefined, text: list.filter(i => i.text).map(i => `${i.name}\n${scrub(i.text)}`).join('\n\n') || undefined, known: S.site.devices.map(d => d.name), hint: st.hint });
    mine.job.id = job;
    let lost = 0;
    for (;;) {
      await new Promise(r => setTimeout(r, 1500));
      if (st !== mine || !mine.job) return;
      let j;
      try { j = await api('GET', '/api/read/' + job); lost = 0; } catch (e) { if (e.status || ++lost > 20) throw e; continue; }
      if (j.state === 'failed') throw new Error(j.error);
      if (j.state === 'done') {
        got(mine, j.result, list, pics);
        mine.cost += j.cost || 0;
        break;
      }
      mine.job.say = j.devices || j.cables ? `Found ${plural(j.devices, 'device')} and ${plural(j.cables, 'cable')} so far` : 'Looking at it…';
      const el = box && $('.going', box);
      if (el) el.textContent = mine.job.say;
    }
    mine.job = null;
    if (!toRead().length) mine.step = 'review';
    if (!box) toast('Your pictures are read', { label: 'Look it over', run: () => openImport() });
  } catch (e) { mine.job = null; if (e.message !== 'Stopped') toast(e.message); }
  if (st === mine) draw();
}

// ------------------------------------------------------------ looking it over
const drafts = () => [...st.items.flatMap(i => (i.type === 'config' ? [i.draft] : i.type === 'table' ? i.tables.filter(t => t.use).map(t => tableDraft(t, t.g, i.file)) : [])), ...st.answers];
const now = () => plan(S.site, merge(drafts()), st.choice);
const sure = (v) => (v >= 0.9 ? '' : `<i class="sure ${v >= 0.6 ? 'mid' : 'low'}">${v >= 0.6 ? 'Likely' : 'A guess'}</i>`);
const picOf = (x) => (x.pic ? ` data-pic="${esc(JSON.stringify(x.pic))}"` : '');
const tick = (k, on, off = '') => `<input type="checkbox" data-on="${esc(k)}" data-k="on.${esc(k)}"${on ? ' checked' : ''}${off} aria-label="Take this in">`;
function drawReview(b, foot) {
  const p = st.plan = now(), fresh = p.devices.filter(d => !d.id), adds = p.devices.filter(d => d.status === 'adds'), old = p.devices.filter(d => d.status === 'same'), ask = p.cables.filter(c => !['new', 'same'].includes(c.status)), good = p.cables.filter(c => c.status === 'new'), same = p.cables.filter(c => c.status === 'same');
  const needs = new Set(p.cables.filter(c => c.on).flatMap(c => [c.a.dev, c.b.dev])), loose = fresh.some(d => isRacked(d.model) && !d.rack), inn = (d) => d.on || needs.has(d.key);
  const sec = (title, rows, note = '') => (rows.length ? `<section><h4>${title} <small>${rows.length}</small></h4>${note ? `<p class="faint">${note}</p>` : ''}${rows.join('')}</section>` : '');
  const fold = (title, rows) => (rows.length ? `<details class="imp-old"><summary>${title} <small>${rows.length}</small></summary>${rows.join('')}</details>` : '');
  b.innerHTML = `<div class="imp-list">
    ${p.notes.map(t => `<p class="imp-note">${ic('callout')}<span>${esc(t)}</span></p>`).join('')}
    ${!p.devices.length ? '<div class="empty"><b>Nothing found</b><p>There were no devices in that. Go back and try a closer photo, or check what the columns are.</p></div>' : ''}
    ${loose ? `<label class="f"><span>Rack gear goes in</span><select data-rack data-k="rack"><option value="new">A new rack</option>${S.site.racks.map(r => `<option value="${esc(r.id)}"${st.rack === r.id ? ' selected' : ''}>${esc(r.name)}</option>`).join('')}</select></label>` : ''}
    ${sec('New devices', fresh.map(d => device(d, needs)))}
    ${sec('Details for devices you have', adds.map(d => device(d, needs)))}
    ${sec('Cables that need you', ask.map(cable), 'Say where they go, or leave them out.')}
    ${sec('New cables', good.map(cable))}
    ${p.vlans.length ? `<section><h4>New VLANs <small>${p.vlans.length}</small></h4><p>${p.vlans.map(v => `${v.id}${v.name ? ' ' + esc(v.name) : ''}`).join(', ')}</p></section>` : ''}
    ${fold('Devices already here', old.map(d => device(d, needs)))}${fold('Cables already here', same.map(cable))}</div>
    ${st.pics.length ? `<div class="imp-pic"><div class="shot"><img alt=""><i></i></div><div class="strip">${st.pics.map((q, i) => `<button type="button" data-i="pic" data-n="${i}" title="${esc(q.name)}"><img src="${esc(q.url)}" alt=""></button>`).join('')}</div></div>` : ''}`;
  const nd = fresh.filter(inn).length, nc = p.cables.filter(c => c.on).length, na = adds.filter(d => d.on).length;
  foot.innerHTML = `${btn('back', 'Back to the files')}${st.cost ? `<small class="faint" title="Worked out from what was read, at Anthropic's list prices">Reading cost about $${st.cost.toFixed(2)}</small>` : ''}<span class="spacer"></span>${p.sheets.length ? `<label class="chk"><input type="checkbox" data-sheets data-k="sheets"${st.sheets ? ' checked' : ''}>Write a page with ${p.sheets.length === 1 ? `${esc(p.devices.find(d => d.key === p.sheets[0].dev)?.name || 'its')}'s ports` : 'each device\'s ports'}</label>` : ''}${btn('add', nd || nc || na ? `Add ${[nd && plural(nd, 'device'), nc && plural(nc, 'cable')].filter(Boolean).join(' and ') || 'the details'}` : 'Add', '', 'primary', nd || nc || na || p.vlans.length || st.sheets ? '' : 'disabled')}`;
  if (st.pics.length) show(st.pic || { i: 0 });
}
function device(d, needs) {
  const m = d.model, forced = needs.has(d.key) && !d.on, k = esc(d.key), shape = [m.rj && plural(m.rj, 'port'), m.sfp && `${m.sfp} SFP`].filter(Boolean).join(', ');
  const say = d.id ? [Object.entries(d.fill || {}).map(([f, v]) => `${{ ip: 'IP address', mac: 'MAC address', serial: 'Serial' }[f]} ${v}`).join(', '), d.differs].filter(Boolean).join('. ') : [m.name, m.name.includes(String(m.rj)) || !isRacked(m) ? '' : shape, d.rack && `rack ${d.rack}`, d.u && `U${d.u}`, d.room, d.ip].filter(Boolean).join(', ');
  return `<div class="imp-r"${picOf(d)} title="${esc(d.why || '')}">${tick(d.key, d.on || forced, forced ? ' disabled title="A cable below needs it"' : '')}${ic(KIND_ICON[m.kind])}
    <div class="main">${d.id ? `<b>${esc(d.site.name)}</b>` : `<input class="field" data-name="${k}" data-k="name.${k}" value="${esc(d.name)}" maxlength="80" aria-label="Name">`}<small>${esc(say)}</small></div>${sure(d.sure)}
    ${d.id ? '' : `<select data-kind="${k}" data-k="kind.${k}" aria-label="What it is">${Object.entries(KINDS).map(([v, l]) => `<option value="${v}"${v === d.kind ? ' selected' : ''}>${l}</option>`).join('')}</select>`}
    <select data-lazy="match" data-match="${k}" data-k="match.${k}" aria-label="Is it one you have?"><option value="${d.id ? esc(d.id) : 'new'}">${d.id ? `Is ${esc(d.site.name)}` : 'New'}</option></select></div>`;
}
const label = (e) => (e.d ? `${esc(e.d.id ? e.d.site.name : e.d.name)}${e.id ? ` <span class="mono">${esc(portOf(e.d.model, e.id)?.label || e.id)}</span>${e.guess ? '<small>first free</small>' : ''}` : ''}` : '?');
function cable(c) {
  const open = st.edit.has(c.id) || c.status === 'noport' || c.status === 'loose', id = esc(c.id);
  const ports = (e, s) => (e.d && (!e.id || st.edit.has(c.id)) ? `<select data-port="${id}:${s}" data-k="port.${id}.${s}" aria-label="Port on ${esc(e.d.name)}"><option value="">Port on ${esc(e.d.name)}…</option>${portsOf(e.d.model).map(p => `<option value="${esc(p.id)}"${p.id === e.id ? ' selected' : ''}>${esc(p.label)}</option>`).join('')}</select>` : '');
  const say = [c.text, c.status === 'taken' && !c.twice ? 'Tick it to swap the cable' : '', c.label && `Label ${c.label}`, CABLE_TYPES[c.type], c.vlan && `VLAN ${c.vlan}`].filter(Boolean).join('. ');
  return `<div class="imp-r cab ${c.status}"${picOf(c)} title="${esc(c.why || '')}">${tick(c.id, c.on, ['new', 'taken'].includes(c.status) ? '' : ' disabled')}<i class="sw" style="background:${JACKETS[c.color] || 'transparent'}"></i>
    <div class="main"><span>${label(c.a)} <i class="to">to</i> ${label(c.b)}</span>${say ? `<small>${esc(say)}</small>` : ''}${open && c.status !== 'same' ? `<div class="pick">${ports(c.a, 'a')}${c.status === 'loose' ? `<select data-lazy="to" data-to="${id}" data-k="to.${id}" aria-label="Where it goes"><option value="">Goes to…</option></select>` : ports(c.b, 'b')}</div>` : ''}</div>
    ${sure(c.sure)}${c.status === 'same' ? '' : `<button type="button" class="hbtn" data-i="edit" data-id="${id}" title="Change the ports">${I.pencil}</button>`}</div>`;
}
/** the long lists are only made once somebody opens them */
function fill(s) {
  if (s.dataset.full) return;
  s.dataset.full = 1;
  const opt = (v, l) => `<option value="${esc(v)}">${esc(l)}</option>`, here = [...S.site.devices].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })), was = s.value;
  if (s.dataset.lazy === 'match') s.innerHTML = opt('new', 'New') + here.map(d => opt(d.id, `Is ${d.name}`)).join('');
  else s.innerHTML = `${opt('', 'Goes to…')}<optgroup label="In this import">${st.plan.devices.filter(d => !d.id).map(d => opt(d.key, d.name)).join('')}</optgroup><optgroup label="On the map">${here.map(d => opt('site.' + d.id, d.name)).join('')}</optgroup>`;
  s.value = was;
}
function show(p) {
  const el = box && $('.shot', box), q = st.pics[p.i];
  if (!el || !q) return;
  st.pic = p;
  const img = $('img', el), mark = $('i', el);
  if (img.src !== q.url) img.src = q.url;
  el.style.aspectRatio = `${q.w} / ${q.h}`;
  mark.style.cssText = p.w ? `left:${p.x * 100}%;top:${p.y * 100}%;width:${p.w * 100}%;height:${p.h * 100}%` : 'display:none';
  $$('.strip button', box).forEach((b, i) => b.classList.toggle('on', i === p.i));
}

// ------------------------------------------------------------ what's pressed
function click(e) {
  const b = e.target.closest('[data-i]'), it = b?.dataset.id;
  if (!b) return;
  switch (b.dataset.i) {
    case 'close': return close();
    case 'choose': return choose('');
    case 'photo': return choose('image/*', true);
    case 'video': return choose('video/*', true, false);
    case 'text': st.typing = !st.typing; draw(); return $('textarea', box)?.focus();
    case 'typed': { const t = $('textarea', box).value; if (!t.trim()) return; st.typing = false; const o = { id: 'i' + n++, name: 'Pasted text' }; try { Object.assign(o, words(t, '')); } catch (x) { Object.assign(o, { type: 'bad', say: x.message }); } st.items.push(o); if (o.answer) got(st, o.answer, [o], []); return draw(); }
    case 'remove': { const i = st.items.find(x => x.id === it); if (i.read) return toast('Its answer is in the list already. Start over to leave it out'); i.pics?.forEach(p => URL.revokeObjectURL(p.url)); st.items = st.items.filter(x => x !== i); return draw(); }
    case 'again': { const site = st.site; drop(); st = { ...fresh(), site }; return draw(); }
    case 'read': return read();
    case 'app': return openApp();
    case 'noapp': st.app = false; return draw();
    case 'ask': return copyQuestion(b);
    case 'save': return savePictures();
    case 'answer': return useAnswer();
    case 'key': return aiKey(() => { if (box) draw(); });
    case 'stop': if (st.job.id) api('DELETE', '/api/read/' + st.job.id).catch(() => {}); st.job = null; return draw();
    case 'review': st.step = 'review'; $('.imp-b', box).scrollTop = 0; return draw();
    case 'back': st.step = 'files'; return draw();
    case 'pic': return show({ i: +b.dataset.n });
    case 'edit': if (!st.edit.delete(it)) st.edit.add(it); return draw();
    case 'add': return add();
  }
}
function change(e) {
  const t = e.target, d = t.dataset, c = st.choice;
  if (d.role) { const tb = st.items.find(i => i.id === d.id).tables[+d.t], r = tb.g.roles; if (t.value) r.forEach((x, i) => { if (x === t.value) r[i] = ''; }); r[+d.role] = t.value; tb.use = useful(r); } else if (d.hint !== undefined) { st.hint = t.value; return; } else if (d.on) c.on[d.on] = t.checked;
  else if (d.name) { if (t.value.trim()) c.name[d.name] = t.value.trim(); } else if (d.kind) c.kind[d.kind] = t.value; else if (d.match) { c.match[d.match] = t.value; c.on[d.match] = true; } else if (d.port) { c.ports[d.port] = t.value; c.on[d.port.replace(/:[ab]$/, '')] = true; } else if (d.to) { c.to[d.to] = t.value; c.on[d.to] = true; } else if (d.rack !== undefined) st.rack = t.value; else if (d.sheets !== undefined) st.sheets = t.checked; else return;
  draw();
}

// ------------------------------------------------------------ onto the map
function add() {
  const p = now(), write = st.sheets, rack = st.rack;
  let r = null;
  edit(s => { r = build(s, p, { rack }); });
  if (!r) return;
  const pages = write ? p.sheets.filter(s => r.devices.has(s.dev)).map(s => sheet(s, r.devices.get(s.dev))).filter(Boolean) : [];
  drop();
  box.remove(); box = null; removeEventListener('keydown', key, true);
  const said = [r.added && plural(r.added, 'device'), r.wired && plural(r.wired, 'cable'), r.vlans && plural(r.vlans, 'VLAN'), pages.length && plural(pages.length, 'page')].filter(Boolean);
  const first = p.devices.find(d => !d.id && r.devices.has(d.key)), id = first && r.devices.get(first.key), dev = id && S.ix.dev.get(id);
  if (dev) { const s = dev.rack ? { rack: dev.rack } : { dev: id }; select(s); view?.frame(s); }
  toast(said.length ? `Added ${said.join(', ')}` : 'Filled in the details', { label: 'Undo', run: () => { undo(); if (pages.length) editPages(ps => pages.forEach(id => { const i = ps.findIndex(x => x.id === id); if (i >= 0) ps.splice(i, 1); })); } });
}
/** a page with what a config says about each port */
function sheet(s, dev) {
  const name = S.ix.dev.get(dev).name.replace(/[[\]|]/g, ' '), title = `${name} ports`, cell = (x) => String(x || '').replace(/\s+/g, ' ').replace(/([\\`*_[\]<>|])/g, '\\$1');
  if (S.site.pages.some(p => p.title === title)) return null;
  return newPage({ title, body: `From the ${s.platform} config of [[dev:${dev}|${name}]], read on ${new Date().toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' })}.\n\n{{ports:${dev}|${name}}}\n\n| Port | What it says | VLAN | Address |\n| --- | --- | --- | --- |\n${s.rows.map(r => `| ${cell(r.port)} | ${cell(r.text)}${r.off ? ' (shut down)' : ''} | ${cell(r.vlan)} | ${cell(r.ip)} |`).join('\n')}\n` }).id;
}
