// The page editor, adapted from Peeg's note editor: one page, read and written in the same place. A page is stored as Markdown, so
// mdHtml() turns Markdown into blocks and toMd() turns the edited page back; a new kind of block needs both directions.
//   [[dev:id|name]] [[port:device:port|name]] [[rack:id|name]] [[cable:id|name]] [[pg:id|title]]   chips inside a line
//   {{ports:id|name}} {{rack:id|name}} {{cables:id|name}} {{view:x,y,z,x,y,z|name}}                 live blocks on a line of their own
// What a chip or live block shows comes from `live` (ui/pages.js), so the names are always today's names.
// Undo is our own (snapshots of the page), because the conversions below change the page directly.
import { $$, I, cleanHtml, esc, h, ic, toast } from './core.js';

export const live = { chip: () => null, block: () => {}, links: () => [], blocks: () => [], templates: () => [], upload: async () => '' };

// ---------------------------------------------------------------- Markdown → HTML (editor and read-only views)
const MACRO_LINE = /^\s*\{\{(ports|rack|cables|view):([\w.,-]+)(?:\|([^{}|]*))?\}\}\s*$/;
const WIKI = /\[\[[^\]\n]+\]\]/g;
const CALLOUTS = { info: 'Note', tip: 'Tip', warn: 'Warning', danger: 'Danger' };
const CALLOUT_ALIAS = { note: 'info', important: 'info', warning: 'warn', caution: 'warn', error: 'danger', success: 'tip', hint: 'tip' };
const isImgUrl = (u) => /^https?:\/\/\S+\.(?:png|jpe?g|gif|webp|avif)(?:[?#]\S*)?$/i.test(u);

/** a [[…]] link as the chip the page shows (data-md keeps the source, so it's written back as it was) */
export function wikiLink(all) {
  all = all.replace(/\\\|/g, '|');
  const m = all.match(/^\[\[(dev|port|rack|cable|pg):([\w-]+)(?::([\w-]+))?(?:\|([^\]]+))?\]\]$/);
  if (!m) return esc(all);
  const [, kind, id, port, label] = m, now = live.chip(kind, id, port);
  return `<a class="wl ${kind}${now ? '' : ' lost'}" data-md="${esc(all)}" data-kind="${kind}" data-id="${esc(id)}"${port ? ` data-port="${esc(port)}"` : ''} href="#" title="${esc(now ? now.title || '' : 'This isn\'t on the map any more')}">${now?.state ? `<i class="st ${esc(now.state)}"></i>` : ''}${esc(now?.name || label || id)}</a>`;
}
/** [[links]] and #tags outside code; a link alone between blank lines becomes a card */
function preMd(src, tags) {
  const lines = String(src || '').replace(/\r\n?/g, '\n').split('\n'), out = [];
  let fence = null;
  lines.forEach((l) => {
    const f = l.match(/^\s*(```|~~~)/);
    if (fence) { out.push(l); if (f && f[1] === fence) fence = null; return; }
    if (f) { fence = f[1]; out.push(l); return; }
    const em = l.match(MACRO_LINE);
    if (em) { out.push('', `<div class="nb-macro" data-md="${esc(l.trim())}" data-kind="${em[1]}" data-id="${esc(em[2])}" data-label="${esc(em[3] || '')}"></div>`, ''); return; }
    out.push(l.split(/(`+[^`]*`+)/).map((seg, k) => {
      if (k % 2) return seg;
      const keep = [];
      seg = seg.replace(WIKI, (all) => { keep.push(wikiLink(all)); return `\u0000${keep.length - 1}\u0000`; });
      if (tags) seg = seg.replace(/(^|\s)#([A-Za-z][\w-]*)/g, (_, pre, tag) => `${pre}<a class="tag" data-tag="${tag}" href="#">#${tag}</a>`);
      return seg.replace(/\u0000(\d+)\u0000/g, (_, n) => keep[+n].replace(/\|/g, '&#124;'));     // a bare | would split a table cell
    }).join(''));
  });
  return out.join('\n');
}
/** Markdown → safe HTML. editor: the shapes the editor works with (to-dos as data-task, no #tag links, chips not editable) */
export function mdHtml(src, editor = false) {
  const s = preMd(src, !editor);
  const html = window.marked ? window.marked.parse(s, { gfm: true, breaks: true }) : `<p>${esc(src || '').replace(/\n/g, '<br>')}</p>`;
  const t = document.createElement('template');
  t.innerHTML = cleanHtml(html);
  decorate(t.content, editor);
  return t.innerHTML;
}
function decorate(root, editor) {
  // to-do items: marked gives <li><input type=checkbox> text
  for (const li of root.querySelectorAll('li')) {
    const box = li.querySelector(':scope > input[type=checkbox], :scope > p:first-child > input[type=checkbox]');
    if (!box) continue;
    if (!editor) { li.classList.add('task'); continue; }
    li.dataset.task = box.checked || box.hasAttribute('checked') ? 'x' : '';
    const nx = box.nextSibling;
    box.remove();
    if (nx?.nodeType === 3) nx.data = nx.data.replace(/^\s/, '');
  }
  // callouts: > [!warn] …
  for (const bq of [...root.querySelectorAll('blockquote')]) {
    const p = bq.firstElementChild, first = p?.firstChild;
    if (p?.tagName !== 'P' || first?.nodeType !== 3) continue;
    const m = first.data.match(/^\s*\[!(\w+)\][ \t]*/);
    if (!m) continue;
    let kind = m[1].toLowerCase();
    kind = CALLOUTS[kind] ? kind : CALLOUT_ALIAS[kind] || 'info';
    first.data = first.data.slice(m[0].length).replace(/^\n/, '');
    if (!first.data) { first.remove(); if (p.firstChild?.nodeName === 'BR') p.firstChild.remove(); if (!p.childNodes.length) p.remove(); }
    const div = document.createElement('div');
    div.className = 'nb-callout';
    div.dataset.kind = kind;
    while (bq.firstChild) div.append(bq.firstChild);
    bq.replaceWith(div);
  }
  // pictures on a line of their own → picture blocks
  for (const p of [...root.querySelectorAll('p')]) {
    const kids = [...p.childNodes].filter(n => !(n.nodeType === 3 && !n.data.trim()) && n.nodeName !== 'BR');
    if (!kids.length || kids.some(k => k.nodeName !== 'IMG')) continue;
    p.replaceWith(...kids.map(img => { const f = document.createElement('figure'); f.className = 'nb-img'; f.append(img); return f; }));
  }
  if (!editor) return;
  // the editor keeps quotes / callouts / list items as one block of text (lines = <br>), so Enter and Backspace stay simple
  for (const el of root.querySelectorAll('blockquote, .nb-callout, li')) {
    const ps = [...el.children].filter(c => c.tagName === 'P');
    if (!ps.length) continue;
    ps.forEach((p, i) => {
      const frag = document.createDocumentFragment();
      if (i) frag.append(document.createElement('br'), document.createElement('br'));
      frag.append(...p.childNodes);
      p.replaceWith(frag);
    });
  }
  // code blocks: a plain <pre> in the editor (the language in data-lang)
  for (const pre of root.querySelectorAll('pre')) {
    const code = pre.querySelector(':scope > code');
    if (!code) continue;
    const lang = ((code.className || '').match(/language-([\w+#-]+)/) || [])[1];
    if (lang) pre.dataset.lang = lang;
    pre.textContent = code.textContent.replace(/\n$/, '');
  }
}

// ---------------------------------------------------------------- HTML → Markdown
const BLOCKS = /^(P|DIV|H[1-6]|UL|OL|LI|BLOCKQUOTE|PRE|HR|FIGURE|TABLE|SECTION|ARTICLE|HEADER|FOOTER|MAIN|ASIDE|NAV|DETAILS|SUMMARY|DL|DT|DD|ADDRESS)$/;
const isBlock = (n) => n?.nodeType === 1 && BLOCKS.test(n.nodeName);
export function toMd(root) {
  return blocksMd(root).replace(/[​﻿]/g, '').replace(/\n{3,}/g, '\n\n').trim();
}
function blocksMd(parent) {
  const out = [];
  let run = [];
  const flush = () => { const t = inlineMd(run).replace(/^[ \t]*\n+|\s+$/g, '').replace(/^[ \t]+/, ''); if (t) out.push(para(t)); run = []; };
  for (const n of parent.childNodes) {
    if (isBlock(n)) { flush(); const s = blockMd(n); if (s) out.push(s); } else run.push(n);
  }
  flush();
  return out.join('\n\n');
}
const quote = (s) => s.split('\n').map(l => (l ? '> ' + l : '>')).join('\n');
function preText(el) {
  const c = el.cloneNode(true);
  c.querySelectorAll('br').forEach(b => b.replaceWith('\n'));
  return c.textContent.replace(/ /g, ' ').replace(/[​﻿]/g, '');
}
function stripTail(el) {
  let n;
  while ((n = el.lastChild)) {
    if (n.nodeName === 'BR' || (n.nodeType === 3 && !n.data.replace(/[\n\u200B]/g, '').length)) n.remove();
    else if (n.nodeType === 3) { n.data = n.data.replace(/\n+$/, ''); break; }
    else if (n.nodeName === 'CODE') { stripTail(n); break; }
    else break;
  }
}
function blockMd(n) {
  const tag = n.nodeName, cl = n.classList;
  if (cl.contains('nb-macro')) return MACRO_LINE.test(n.dataset.md || '') ? n.dataset.md : '';
  if (cl.contains('nb-callout')) { const inner = blocksMd(n); return quote(`[!${CALLOUTS[n.dataset.kind] ? n.dataset.kind : 'info'}]` + (inner ? '\n' + inner : '')); }
  if (cl.contains('nb-img') || tag === 'FIGURE') return [...n.querySelectorAll('img')].map(imgMd).filter(Boolean).join('\n\n');
  if (/^H[1-6]$/.test(tag)) { const t = inlineMd([...n.childNodes]).replace(/\s*\n\s*/g, ' ').trim(); return t ? '#'.repeat(Math.min(3, +tag[1])) + ' ' + t : ''; }
  if (tag === 'UL' || tag === 'OL') return listMd(n, '');
  if (tag === 'LI') return listMd({ nodeName: 'UL', children: [n], getAttribute: () => null }, '');
  if (tag === 'BLOCKQUOTE') { const inner = blocksMd(n); return inner ? quote(inner) : ''; }
  if (tag === 'PRE') {
    const code = n.querySelector('code');
    const lang = ((code?.className || '').match(/language-([\w+#-]+)/) || [])[1] || (n.dataset.lang || '').replace(/[^\w+#-]/g, '');
    const txt = preText(n).replace(/\n$/, '');
    if (!txt.trim()) return '';
    const fence = txt.includes('```') ? '~~~' : '```';
    return fence + lang + '\n' + txt + '\n' + fence;
  }
  if (tag === 'HR') return '---';
  if (tag === 'TABLE') return tableMd(n);
  return [...n.childNodes].some(isBlock) ? blocksMd(n) : (() => { const t = inlineMd([...n.childNodes]).replace(/\s+$/, '').replace(/^\s+/, ''); return t ? para(t) : ''; })();
}
/** a paragraph's text that would read as a heading / list / quote / rule is escaped */
function para(t) {
  return t.split('\n').map(l => l.replace(/^(\s*)(#{1,6}(?=\s|$)|[-+](?=\s)|>|```|~~~|(?:-\s*){3,}$|(?:_\s*){3,}$)/, '$1\\$2').replace(/^(\s*\d+)([.)])(?=\s)/, '$1\\$2')).join('\n');
}
function listMd(list, indent) {
  const ol = list.nodeName === 'OL';
  let i = parseInt(list.getAttribute?.('start') || '1', 10) || 1;
  let lastPad = indent + '  ';
  const lines = [];
  for (const li of list.children) {
    if (li.nodeName === 'UL' || li.nodeName === 'OL') { lines.push(listMd(li, lastPad)); continue; }   // Tab in Chrome nests a list directly in the list
    if (li.nodeName !== 'LI') { const t = inlineMd([li]).trim(); if (t) lines.push(indent + '- ' + t); continue; }
    const mark = ol ? `${i++}. ` : '- ';
    const task = li.dataset.task !== undefined ? `[${li.dataset.task === 'x' ? 'x' : ' '}] ` : '';
    const pad = indent + ' '.repeat(mark.length);
    lastPad = pad;
    const text = [], subs = [];
    let run = [];
    const flush = () => { const t = inlineMd(run).replace(/^\s+|\s+$/g, ''); if (t) text.push(t); run = []; };
    for (const c of li.childNodes) {
      if (c.nodeName === 'UL' || c.nodeName === 'OL') { flush(); subs.push(listMd(c, pad)); }
      else if (isBlock(c)) { flush(); const t = /^(P|DIV)$/.test(c.nodeName) ? inlineMd([...c.childNodes]).trim() : blockMd(c); if (t) text.push(t); }
      else run.push(c);
    }
    flush();
    const body = text.join('\n').split('\n').join('\n' + pad);
    if (!body && !task && !subs.length) continue;
    lines.push((body ? indent + mark + task + body.replace(/\s+$/, '') : (indent + mark + task).replace(/\s+$/, task ? ' ' : '')) + (subs.length ? '\n' + subs.join('\n') : ''));
  }
  return lines.join('\n');
}
function tableMd(t) {
  const rows = [...t.rows].map(r => [...r.cells].map(c => inlineMd([...c.childNodes]).replace(/\s*\n\s*/g, ' ').replace(/\|/g, '\\|').trim()));
  if (!rows.length) return '';
  const w = Math.max(...rows.map(r => r.length));
  rows.forEach(r => { while (r.length < w) r.push(''); });
  const line = (r) => '| ' + r.join(' | ') + ' |';
  return [line(rows[0]), '|' + ' --- |'.repeat(w), ...rows.slice(1).map(line)].join('\n');
}
const safeLink = (u) => /^(https?:\/\/\S+|\/files\/[\w.-]+)$/i.test(String(u || '').trim());
function localPath(u) { u = String(u || '').trim(); return u.startsWith(location.origin + '/') ? u.slice(location.origin.length) : u; }
const mdUrl = (u) => (/[\s()<>]/.test(u) ? `<${u.replace(/[<>]/g, encodeURIComponent)}>` : u);
function imgMd(img) {
  const src = localPath(img.getAttribute('src'));
  if (!safeLink(src)) return '';
  return `![${(img.getAttribute('alt') || '').replace(/[[\]\\]/g, '').replace(/\s+/g, ' ').trim()}](${mdUrl(src)})`;
}
function escText(t) {
  return t.replace(/[\\`*~]/g, '\\$&')
    .replace(/_/g, (m, i, s) => (/\w/.test(s[i - 1] || '') && /\w/.test(s[i + 1] || '') ? m : '\\_'))
    .replace(/<(?=[A-Za-z/!?])/g, '\\<');
}
const wrap = (m, s) => { if (!s.trim()) return s; const [, a, core, b] = s.match(/^(\s*)([\s\S]*?)(\s*)$/); return a + m + core + m + b; };
function inlineMd(nodes) { let s = ''; for (const n of nodes) s += inl(n); return s; }
function inl(n) {
  if (n.nodeType === 3) return escText(n.data.replace(/ /g, ' ').replace(/[​﻿]/g, '').replace(/\n/g, ' '));
  if (n.nodeType !== 1) return '';
  const tag = n.nodeName, kids = () => inlineMd([...n.childNodes]);
  if (n.dataset?.md) return n.dataset.md;
  if (n.classList?.contains('nb-x')) return '';
  switch (tag) {
    case 'BR': return '\n';
    case 'STRONG': case 'B': return wrap('**', kids());
    case 'EM': case 'I': return wrap('*', kids());
    case 'S': case 'DEL': case 'STRIKE': return wrap('~~', kids());
    case 'CODE': case 'KBD': case 'SAMP': {
      const t = n.textContent.replace(/ /g, ' ').replace(/[​﻿]/g, '');
      if (!t) return '';
      return t.includes('`') ? '`` ' + t + ' ``' : '`' + t + '`';
    }
    case 'A': {
      if (n.classList.contains('tag')) return n.textContent;
      const href = localPath(n.getAttribute('href') || ''), t = kids();
      if (!/^(https?:|mailto:|\/files\/)/i.test(href)) return t;
      return `[${t.trim() || href}](${mdUrl(href)})`;
    }
    case 'IMG': return imgMd(n);
    case 'INPUT': case 'BUTTON': case 'SCRIPT': case 'STYLE': case 'IFRAME': return '';
    case 'SPAN': {
      const st = n.style || {};
      let s = kids();
      if (/line-through/.test(st.textDecoration || st.textDecorationLine || '')) s = wrap('~~', s);
      if (st.fontStyle === 'italic') s = wrap('*', s);
      if (st.fontWeight === 'bold' || +st.fontWeight >= 600) s = wrap('**', s);
      return s;
    }
    default: return kids();
  }
}

// ---------------------------------------------------------------- pictures and live blocks get their contents and buttons
function hydrate(root, editor) {
  for (const el of root.querySelectorAll('.nb-macro:not([data-done])')) {
    el.dataset.done = '1';
    live.block(el, el.dataset.kind, el.dataset.id, el.dataset.label);
    if (editor) el.insertAdjacentHTML('beforeend', `<span class="nb-tools nb-x"><button class="hbtn" data-nb="remove" title="Remove this block">${I.trash}</button></span>`);
  }
  if (editor) for (const f of root.querySelectorAll('figure.nb-img:not(.up)')) if (!f.querySelector('.nb-tools')) f.insertAdjacentHTML('beforeend', `<span class="nb-tools nb-x"><button class="hbtn" data-nb="open" title="Open the full picture">${I.full}</button><button class="hbtn" data-nb="remove" title="Remove">${I.trash}</button></span>`);
}

// ---------------------------------------------------------------- the editor
const sel = () => window.getSelection();
const mk = (tag, cls) => { const e = document.createElement(tag); if (cls) e.className = cls; return e; };
const BLOCK_SEL = 'p, h1, h2, h3, h4, h5, h6, li, pre, blockquote, .nb-callout, div, td, th, figure';
let current = null;          // the editor on screen (one note page at a time)
document.addEventListener('selectionchange', () => current?.onSel());
document.addEventListener('scroll', (e) => current?.onScroll(e), true);

/** text offset of the caret inside el (chips count as their text) */
function caretOffset(el) {
  const s = sel();
  if (!s.rangeCount || !el.contains(s.anchorNode)) return 0;
  const r = document.createRange();
  r.selectNodeContents(el);
  r.setEnd(s.anchorNode, s.anchorOffset);
  return r.toString().length;
}
function setCaret(el, off) {
  const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  let n, left = off;
  const r = document.createRange();
  while ((n = w.nextNode())) {
    if (n.parentNode.closest('[contenteditable=false]') && n.parentNode.closest('[contenteditable=false]') !== el) { left -= n.data.length; if (left < 0) left = 0; continue; }
    if (left <= n.data.length) { r.setStart(n, left); r.collapse(true); sel().removeAllRanges(); sel().addRange(r); return; }
    left -= n.data.length;
  }
  r.selectNodeContents(el);
  r.collapse(false);
  sel().removeAllRanges();
  sel().addRange(r);
}
const caretAtStart = (b) => sel().isCollapsed && caretOffset(b) === 0;
function caretAtEnd(b) {
  const s = sel();
  if (!s.rangeCount || !s.isCollapsed) return false;
  const r = document.createRange();
  r.selectNodeContents(b);
  r.setStart(s.anchorNode, s.anchorOffset);
  return !r.toString().replace(/[​﻿]/g, '').length;
}
const isEmptyBlock = (b) => !b.textContent.replace(/[​﻿ \s]/g, '') && !b.querySelector('img, a.wl, iframe');

/**
 * Mount an editor in box. body = Markdown; onChange(md) is called (debounced) after edits; editable = false shows it read-only.
 * Chips and live blocks are clicked through the page around it (ui/pages.js).  → { root, flush(), focus(end) }
 */
export function pageEditor(box, { body, editable, onChange, placeholder = 'Type / for blocks, [[ to link a device, port or page' }) {
  const root = h(`<div class="nb md${editable ? '' : ' ro'}" ${editable ? 'contenteditable="true"' : ''} spellcheck="true" data-ph="${esc(placeholder)}"></div>`);
  root.innerHTML = mdHtml(body, true);
  const bar = editable ? toolbar() : null;
  if (bar) box.append(bar);
  box.append(root);
  let last = String(body || '').trim();   // nothing is written back until something is edited
  tidy();
  if (editable) try { document.execCommand('defaultParagraphSeparator', false, 'p'); } catch { /* old browser */ }

  // ---- saving + undo (snapshots)
  let saveT = 0, snapT = 0, dirty = false;
  const hist = [{ html: root.innerHTML, off: 0 }];
  let hi = 0;
  const flush = () => {
    clearTimeout(saveT); saveT = 0;
    if (!dirty) return;
    dirty = false;
    const md = toMd(root);
    if (md !== last) { last = md; onChange(md); }
  };
  const snap = () => {
    clearTimeout(snapT); snapT = 0;
    const html = root.innerHTML;
    if (hist[hi]?.html === html) return;
    hist.splice(hi + 1);
    hist.push({ html, off: caretOffset(root) });
    if (hist.length > 200) hist.shift();
    hi = hist.length - 1;
  };
  const changed = (now = false) => {
    dirty = true;
    clearTimeout(saveT);
    saveT = setTimeout(flush, now ? 0 : 450);
    clearTimeout(snapT);
    snapT = setTimeout(snap, now ? 0 : 400);
  };
  const undo = (redo) => {
    if (snapT) snap();
    const to = hi + (redo ? 1 : -1);
    if (to < 0 || to >= hist.length) return;
    hi = to;
    root.innerHTML = hist[hi].html;
    tidy();
    setCaret(root, hist[hi].off);
    dirty = true;
    clearTimeout(saveT); saveT = setTimeout(flush, 200);
  };

  // ---- structure helpers
  function blockOf() {
    const s = sel();
    if (!s.rangeCount || !root.contains(s.anchorNode)) return null;
    let n = s.anchorNode.nodeType === 3 ? s.anchorNode.parentNode : s.anchorNode;
    n = n.closest?.(BLOCK_SEL) || null;
    while (n && n !== root && n.matches('div:not(.nb-callout)') && n.parentNode !== root) n = n.parentNode.closest(BLOCK_SEL);
    return n && root.contains(n) && n !== root ? n : null;
  }
  /** the block's direct child of the page (an item's list, a cell's table) */
  const topOf = (n) => { while (n && n.parentNode !== root) n = n.parentNode; return n; };
  function tidy() {
    // stray text / inline things right in the page → a paragraph (keeps the caret)
    if ([...root.childNodes].some(n => !isBlock(n) && !(n.nodeType === 3 && !n.data.trim()))) {
      const keep = saveSel();
      let p = null;
      for (const n of [...root.childNodes]) {
        if (isBlock(n)) { p = null; continue; }
        if (n.nodeType === 3 && !n.data.trim() && !p) { n.remove(); continue; }
        if (!p) { p = mk('p'); n.before(p); }
        p.append(n);
      }
      restoreSel(keep);
    }
    // Chrome sometimes makes a list inside the paragraph it came from (<p><ul>…): split such paragraphs
    const nested = [...root.querySelectorAll('p, h1, h2, h3, h4, h5, h6')].filter(p => [...p.childNodes].some(isBlock));
    if (nested.length) {
      const keep = saveSel();
      for (const p of nested) {
        if (!p.isConnected) continue;
        const out = [];
        let run = null;
        for (const c of [...p.childNodes]) {
          if (isBlock(c)) { run = null; out.push(c); continue; }
          if (!run) { if (c.nodeType === 3 && !c.data.trim()) continue; run = mk(p.nodeName); out.push(run); }
          run.append(c);
        }
        p.replaceWith(...out.filter(x => x.nodeType !== 1 || isBlock(x) || x.textContent.trim() || x.querySelector('img, a.wl')));
      }
      restoreSel(keep);
    }
    root.querySelectorAll('[class=""]').forEach(e => e.removeAttribute('class'));
    root.querySelectorAll('a.wl, .nb-macro, figure.nb-img, .nb-x').forEach(e => { e.contentEditable = 'false'; });
    root.querySelectorAll(':not(li)[data-task]').forEach(e => e.removeAttribute('data-task'));
    root.querySelectorAll('.is-empty').forEach(e => e.classList.remove('is-empty'));
    hydrate(root, editable);
    if (!editable) return;
    const lastEl = root.lastElementChild;
    if (!lastEl || !/^(P|H[1-6]|UL|OL)$/.test(lastEl.nodeName)) root.append(h('<p><br></p>'));
    if (root.children.length === 1 && isEmptyBlock(root.firstElementChild)) root.firstElementChild.classList.add('is-empty');
  }
  function insertAfter(block, el, caretIn = null) {
    const top = block ? topOf(block) : null;
    if (top && top.nodeName === 'P' && isEmptyBlock(top)) top.replaceWith(el);
    else if (top) top.after(el);
    else root.append(el);
    let next = el.nextElementSibling;
    if (!next || !/^(P|H[1-6]|UL|OL)$/.test(next.nodeName)) { next = h('<p><br></p>'); el.after(next); }
    tidy();
    setCaret(caretIn || next, 0);
    changed(true);
  }
  /** turn the current block into p / h1-3 / quote / callout / code (again = back to text) */
  function setType(type, kind) {
    let b = blockOf();
    if (!b) return;
    if (b.nodeName === 'LI') b = unList(b);
    if (b.matches('td, th')) return toast('That can\'t go inside a table');
    if (b.closest('pre')) b = b.closest('pre');
    const cur = b.nodeName === 'PRE' ? 'code' : b.matches('.nb-callout') ? 'callout' : b.nodeName === 'BLOCKQUOTE' ? 'quote' : b.nodeName.toLowerCase();
    if (cur === type && (type !== 'callout' || b.dataset.kind === kind)) type = 'p';
    const off = caretOffset(b);
    let el;
    if (type === 'code') { el = mk('pre'); el.textContent = b.innerText.replace(/\n$/, ''); }
    else {
      el = type === 'quote' ? mk('blockquote') : type === 'callout' ? mk('div', 'nb-callout') : mk(type === 'text' ? 'p' : type);
      if (type === 'callout') el.dataset.kind = kind || 'info';
      if (b.nodeName === 'PRE') el.innerHTML = esc(b.innerText.replace(/\n$/, '')).replace(/\n/g, '<br>');
      else if (b.nodeName === 'FIGURE' || b.matches('.nb-macro')) return;
      else while (b.firstChild) el.append(b.firstChild);
    }
    if (!el.textContent && !el.querySelector('br')) el.append(mk('br'));
    b.replaceWith(el);
    tidy();
    setCaret(el, off);
    changed(true);
  }
  // ---- lists are made by hand (Chrome's list command nests lists inside paragraphs and loses the cursor)
  function saveSel() { const s = sel(); return s.rangeCount && root.contains(s.anchorNode) ? { n: s.anchorNode, o: s.anchorOffset } : null; }
  function restoreSel(x, fallback) {
    if (x?.n?.isConnected && root.contains(x.n)) {
      const r = document.createRange();
      r.setStart(x.n, Math.min(x.o, x.n.nodeType === 3 ? x.n.data.length : x.n.childNodes.length));
      r.collapse(true);
      sel().removeAllRanges();
      sel().addRange(r);
    } else if (fallback) setCaret(fallback, 0);
  }
  const isList = (n) => n?.nodeName === 'UL' || n?.nodeName === 'OL';
  function retag(list, tag) {
    if (list.nodeName === tag) return list;
    const keep = saveSel(), nl = mk(tag);
    while (list.firstChild) nl.append(list.firstChild);
    list.replaceWith(nl);
    restoreSel(keep);
    return nl;
  }
  /** a top-level block → an item of a list (joined to a list of the same kind right above / below) */
  function toList(b, tag, task) {
    const keep = saveSel(), li = mk('li');
    if (task) li.dataset.task = '';
    while (b.firstChild) li.append(b.firstChild);
    if (!li.textContent && !li.querySelector('br, img, a')) li.append(mk('br'));
    const prev = b.previousElementSibling, next = b.nextElementSibling;
    let list;
    if (prev?.nodeName === tag) { list = prev; list.append(li); b.remove(); } else { list = mk(tag); list.append(li); b.replaceWith(list); }
    if (next?.nodeName === tag && next !== list) { while (next.firstChild) list.append(next.firstChild); next.remove(); }
    restoreSel(keep, li);
    return li;
  }
  /** an item → a paragraph where it was (the list is split around it) */
  function unList(li) {
    const keep = saveSel(), list = li.parentNode, p = mk('p'), subs = [];
    for (const c of [...li.childNodes]) { if (isList(c)) subs.push(c); else p.append(c); }
    if (!p.firstChild) p.append(mk('br'));
    const after = [];
    for (let x = li.nextElementSibling; x; x = x.nextElementSibling) after.push(x);
    list.after(p);
    let at = p;
    subs.forEach(l => { at.after(l); at = l; });
    if (after.length) { const l2 = mk(list.nodeName); l2.append(...after); at.after(l2); }
    li.remove();
    if (!list.children.length) list.remove();
    restoreSel(keep, p);
    return p;
  }
  function indent(li) {
    const prev = li.previousElementSibling;
    if (prev?.nodeName !== 'LI') return;
    const keep = saveSel();
    let sub = [...prev.children].reverse().find(isList);
    if (!sub || sub !== prev.lastElementChild) { sub = mk(li.parentNode.nodeName); prev.append(sub); }
    sub.append(li);
    restoreSel(keep, li);
  }
  function outdent(li) {
    const list = li.parentNode, parentLi = list.parentNode;
    if (parentLi?.nodeName !== 'LI') return unList(li);
    const keep = saveSel(), after = [];
    for (let x = li.nextElementSibling; x; x = x.nextElementSibling) after.push(x);
    if (after.length) { const l2 = mk(list.nodeName); l2.append(...after); li.append(l2); }
    parentLi.after(li);
    if (!list.children.length) list.remove();
    restoreSel(keep, li);
  }
  function makeList(kind) {
    let b = blockOf();
    if (!b) return;
    if (b.matches('td, th')) return toast('Lists can\'t go inside a table');
    const tag = kind === 'ol' ? 'OL' : 'UL', task = kind === 'todo';
    const li = b.closest('li');
    if (li) {
      const list = li.parentNode;
      if (task) {
        if (list.nodeName !== 'UL') { retag(list, 'UL'); li.dataset.task = ''; }
        else if (li.dataset.task !== undefined) delete li.dataset.task;
        else li.dataset.task = '';
      } else if (list.nodeName === tag) {
        if (li.dataset.task !== undefined) delete li.dataset.task; else unList(li);
      } else retag(list, tag);
      tidy();
      changed(true);
      return;
    }
    if (!/^(P|DIV)$/.test(b.nodeName) || b.parentNode !== root) { setType('p'); b = blockOf(); if (!b || b.parentNode !== root) return; }
    toList(b, tag, task);
    tidy();
    changed(true);
  }
  const insertTable = () => {
    const t = h(`<table><thead><tr>${'<th><br></th>'.repeat(3)}</tr></thead><tbody>${`<tr>${'<td><br></td>'.repeat(3)}</tr>`.repeat(2)}</tbody></table>`);
    insertAfter(blockOf(), t, t.querySelector('th'));
  };
  function tableEdit(what) {
    const cell = blockOf()?.closest('td, th');
    const t = cell?.closest('table');
    if (!t) return toast('Put the cursor in a table first');
    const row = cell.parentNode, col = cell.cellIndex;
    if (what === 'row+') { const r = mk('tr'); [...row.cells].forEach(() => r.append(h('<td><br></td>'))); (row.parentNode.nodeName === 'THEAD' ? t.tBodies[0] || t.createTBody() : row.parentNode).insertBefore(r, row.parentNode.nodeName === 'THEAD' ? (t.tBodies[0]?.firstChild || null) : row.nextSibling); setCaret(r.cells[col] || r.cells[0], 0); }
    if (what === 'col+') { [...t.rows].forEach(r => { const c = h(r.parentNode.nodeName === 'THEAD' ? '<th><br></th>' : '<td><br></td>'); r.insertBefore(c, r.cells[col + 1] || null); }); setCaret(row.cells[col + 1], 0); }
    if (what === 'row-') { if (row.parentNode.nodeName === 'THEAD') return toast('The top row is the table\'s heading'); const nx = row.nextElementSibling || row.previousElementSibling; row.remove(); if (nx) setCaret(nx.cells[0], 0); }
    if (what === 'col-') { if (row.cells.length < 2) { const p = h('<p><br></p>'); t.replaceWith(p); setCaret(p, 0); } else { [...t.rows].forEach(r => r.cells[col]?.remove()); setCaret(row.cells[Math.max(0, col - 1)], 0); } }
    tidy();
    changed(true);
  }
  function insertPicture(url, block) { const f = mk('figure', 'nb-img'), im = mk('img'); im.src = url; im.alt = ''; f.append(im); insertAfter(block, f); }
  function insertMacro(md) {
    const t = document.createElement('template');
    t.innerHTML = mdHtml(md, true);
    insertAfter(blockOf(), t.content.querySelector('.nb-macro'));
  }
  const inlineCode = () => {
    const s = sel();
    const c = s.anchorNode && (s.anchorNode.nodeType === 3 ? s.anchorNode.parentNode : s.anchorNode).closest?.('code');
    if (c && root.contains(c) && !c.closest('pre')) { c.replaceWith(document.createTextNode(c.textContent)); changed(true); return; }
    const t = s.toString();
    if (!t.trim()) return toast('Select some text first, or type it between `backticks`');
    document.execCommand('insertHTML', false, `<code>${esc(t)}</code>​`);
  };

  // ---- pictures and files
  async function addFiles(files, block) {
    for (const f of files) {
      const isPdf = f.type === 'application/pdf' || /\.pdf$/i.test(f.name || '');
      const isImg = /^image\//.test(f.type);
      if (!isPdf && !isImg) { toast(`${f.name || 'That file'}: only pictures and PDFs can go in a page`); continue; }
      const ph = h(`<figure class="nb-img up" contenteditable="false"><span class="nb-up">${I.camera} Saving ${esc(f.name || 'the picture')}…</span></figure>`);
      insertAfter(block, ph);
      block = ph;
      try {
        let up = f, name = f.name || 'pasted picture.png';
        if (isImg) up = await shrink(f);
        if (up !== f) name = name.replace(/\.[a-z0-9]+$/i, '') + '.jpg';
        const url = await live.upload(up);
        if (isPdf) {
          const p = h(`<p><a href="${esc(url)}">${esc(name)}</a></p>`);
          ph.replaceWith(p);
          block = p;
        } else {
          const fig = h(`<figure class="nb-img"><img src="${esc(url)}" alt="${esc((f.name && !/^image\.\w+$/i.test(f.name) ? f.name : '').replace(/\.[a-z0-9]+$/i, ''))}"></figure>`);
          ph.replaceWith(fig);
          block = fig;
        }
        tidy();
        changed(true);
      } catch (e) {
        ph.remove();
        toast(`Couldn't save ${f.name || 'the picture'}: ${e.message || e}`);
      }
    }
  }

  // ---- menus: / blocks and [[ links
  let menu = null;
  const closeMenu = () => { menu?.el?.remove(); menu = null; };
  function caretRect() {
    const s = sel();
    if (!s.rangeCount) return root.getBoundingClientRect();
    const r = s.getRangeAt(0).cloneRange();
    let rect = r.getClientRects()[0];
    if (!rect) { const n = r.startContainer.nodeType === 1 ? r.startContainer : r.startContainer.parentNode; rect = n.getBoundingClientRect(); }
    return rect;
  }
  function showMenu(kind, items, start) {
    closeMenu();
    if (!items.length) return;
    const el = h(`<div class="ac nb-menu"></div>`);
    const r = caretRect();
    el.style.left = Math.max(6, Math.min(window.innerWidth - 310, r.left)) + 'px';
    const below = r.bottom + 6, room = window.innerHeight - below;
    if (room < 220 && r.top > room) el.style.bottom = (window.innerHeight - r.top + 6) + 'px'; else el.style.top = below + 'px';
    menu = { kind, items, i: 0, el, start };
    items.forEach((o, i) => {
      const it = h(`<div class="dd-item nb-mi${i === 0 ? ' kb' : ''}">${o.icon ? ic(o.icon) : ''}<span>${esc(o.label)}${o.hint ? `<small>${esc(o.hint)}</small>` : ''}</span></div>`);
      it.onmousedown = (e) => { e.preventDefault(); menu.i = i; pickMenu(); };
      el.append(it);
    });
    document.body.append(el);
  }
  function moveMenu(d) {
    menu.i = (menu.i + d + menu.items.length) % menu.items.length;
    $$('.dd-item', menu.el).forEach((x, i) => x.classList.toggle('kb', i === menu.i));
    $$('.dd-item', menu.el)[menu.i]?.scrollIntoView({ block: 'nearest' });
  }
  /** select from where the menu's text started (/ or [[) to the caret */
  function selectTyped() {
    const s = sel();
    if (!menu || !s.rangeCount) return false;
    const { node, off } = menu.start;
    if (!node.isConnected || s.anchorNode !== node) return false;
    const r = document.createRange();
    r.setStart(node, off);
    r.setEnd(node, s.anchorOffset);
    s.removeAllRanges();
    s.addRange(r);
    return true;
  }
  function pickMenu() {
    const o = menu.items[menu.i], kind = menu.kind;
    if (selectTyped()) document.execCommand('delete');
    closeMenu();
    if (kind === 'wiki') { document.execCommand('insertHTML', false, wikiLink(o.ins) + ' '); tidy(); changed(true); return; }
    o.run();
  }
  /** Markdown put in where the caret is: one paragraph goes into the line, blocks go after it (an empty line is replaced) */
  function insertMd(md, b = blockOf()) {
    const t = document.createElement('template');
    t.innerHTML = mdHtml(md, true);
    const kids = [...t.content.children];
    if (kids.length === 1 && kids[0].nodeName === 'P') document.execCommand('insertHTML', false, kids[0].innerHTML);
    else if (kids.length) {
      const top = b ? topOf(b) : null;
      if (top && top.nodeName === 'P' && isEmptyBlock(top)) { top.after(t.content); top.remove(); }
      else if (top) top.after(t.content);
      else root.append(t.content);
      const lastIn = kids[kids.length - 1];
      tidy();
      if (lastIn.isConnected) setCaret(lastIn, 1e9);
      changed(true);
      return;
    }
    tidy();
    changed();
  }
  const tplCmds = () => [
    ...live.blocks().map(b => ({ ...b, run: () => (b.md ? insertMacro(b.md()) : b.pick(insertMacro)) })),
    ...live.templates().map(tp => ({ label: `Template: ${tp.name}`, icon: 'notes', hint: 'Fills in the page', words: 'template', run: () => insertMd(tp.body()) })),
  ];
  const CMDS = [
    { label: 'Text', icon: 'notes', hint: 'Plain writing', words: 'paragraph plain', run: () => setType('p') },
    { label: 'Heading 1', icon: 'h1', hint: '# and a space', words: 'title big h1', run: () => setType('h1') },
    { label: 'Heading 2', icon: 'h2', hint: '## and a space', words: 'subtitle h2', run: () => setType('h2') },
    { label: 'Heading 3', icon: 'h3', hint: '### and a space', words: 'small h3', run: () => setType('h3') },
    { label: 'Bulleted list', icon: 'ul', hint: '- and a space', words: 'bullet points ul', run: () => makeList('ul') },
    { label: 'Numbered list', icon: 'ol', hint: '1. and a space', words: 'ordered steps ol', run: () => makeList('ol') },
    { label: 'To-do list', icon: 'todo', hint: '[] and a space', words: 'checkbox task check', run: () => makeList('todo') },
    { label: 'Quote', icon: 'quote', hint: '> and a space', words: 'blockquote', run: () => setType('quote') },
    { label: 'Note box', icon: 'callout', hint: 'A blue box', words: 'callout info panel', run: () => setType('callout', 'info') },
    { label: 'Tip box', icon: 'callout', hint: 'A green box', words: 'callout tip panel success', run: () => setType('callout', 'tip') },
    { label: 'Warning box', icon: 'callout', hint: 'A yellow box', words: 'callout caution warn panel', run: () => setType('callout', 'warn') },
    { label: 'Danger box', icon: 'callout', hint: 'A red box', words: 'callout danger error panel', run: () => setType('callout', 'danger') },
    { label: 'Code', icon: 'codeblk', hint: '``` and Enter', words: 'code block monospace', run: () => setType('code') },
    { label: 'Divider', icon: 'hr', hint: '--- and Enter', words: 'line rule separator hr', run: () => insertAfter(blockOf(), mk('hr')) },
    { label: 'Table', icon: 'table', words: 'grid columns rows', run: insertTable },
    { label: 'Photo or PDF', icon: 'image', hint: 'Or paste / drop one in', words: 'image picture upload file pdf screenshot', run: () => pickFiles() },
    { label: 'Link to a device, port or page', icon: 'wiki', hint: '[[', words: 'mention wiki device switch port page chip', run: () => { document.execCommand('insertText', false, '[['); wikiMenu(); } },
    { label: 'Today\'s date', icon: 'clock', words: 'date day now', run: () => document.execCommand('insertText', false, new Date().toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) + ' ') },
  ];
  function slashMenu() {
    const s = sel();
    if (!menu || menu.kind !== 'slash' || s.anchorNode !== menu.start.node) return closeMenu();
    const q = s.anchorNode.data.slice(menu.start.off + 1, s.anchorOffset).toLowerCase();
    if (/\s\s|^\s/.test(q) || q.length > 24) return closeMenu();
    const score = (c) => {
      const l = c.label.toLowerCase();
      if (!q || l.startsWith(q)) return 3;
      if (l.split(/[\s-]+/).some(w => w.startsWith(q))) return 2;
      return (c.words || '').toLowerCase().split(/\s+/).some(w => w.startsWith(q)) || l.includes(q) ? 1 : 0;
    };
    const items = [...CMDS, ...tplCmds()].map((c, i) => ({ c, i, k: score(c) })).filter(x => x.k).sort((a, b) => b.k - a.k || a.i - b.i).map(x => x.c);
    if (!items.length) return closeMenu();
    const start = menu.start;
    showMenu('slash', items, start);
  }
  function wikiMenu() {
    const s = sel();
    const n = s.anchorNode;
    if (n?.nodeType !== 3) return closeMenu();
    const before = n.data.slice(0, s.anchorOffset);
    const m = before.match(/\[\[([^\]\n]*)$/);
    if (!m) return menu?.kind === 'wiki' ? closeMenu() : undefined;
    const q = m[1].toLowerCase();
    const opts = live.links(q);
    if (!opts.length) return closeMenu();
    showMenu('wiki', opts, { node: n, off: before.length - m[0].length });
  }

  // ---- little pop-ups: a link under the caret, asking for a link
  let pop = null;
  const closePop = () => { pop?.off?.(); pop?.el.remove(); pop = null; };
  function placePop(el, rect) {
    document.body.append(el);
    el.style.left = Math.max(6, Math.min(window.innerWidth - el.offsetWidth - 6, rect.left)) + 'px';
    el.style.top = (rect.bottom + el.offsetHeight + 12 > window.innerHeight ? rect.top - el.offsetHeight - 6 : rect.bottom + 6) + 'px';
  }
  function linkPop(a) {
    if (pop?.a === a) return;
    closePop();
    const href = a.getAttribute('href') || '';
    const el = h(`<div class="nb-pop"><a class="nb-pop-u" href="${esc(href)}" target="_blank" rel="noopener noreferrer">${I.link}<span>${esc(href.replace(/^https?:\/\//, ''))}</span></a>
      <button class="hbtn" data-p="edit" title="Change the link">${I.pencil}</button><button class="hbtn" data-p="unlink" title="Remove the link (keep the text)">${I.trash}</button></div>`);
    el.addEventListener('mousedown', e => { if (e.target.closest('button')) e.preventDefault(); });
    el.addEventListener('click', e => {
      const b = e.target.closest('button');
      if (!b) return;
      if (b.dataset.p === 'unlink') { a.replaceWith(...a.childNodes); closePop(); changed(true); }
      if (b.dataset.p === 'edit') { const r = document.createRange(); r.selectNodeContents(a); sel().removeAllRanges(); sel().addRange(r); askLink(a); }
    });
    pop = { el, a };
    placePop(el, a.getBoundingClientRect());
  }
  /** the selection (or a link being changed) becomes a link */
  function askLink(a = null) {
    closePop();
    const s = sel();
    const saved = s.rangeCount && root.contains(s.anchorNode) ? s.getRangeAt(0).cloneRange() : null;
    const block = blockOf();
    const el = h(`<div class="nb-pop ask"><input class="field" placeholder="Paste or type a link" value="${esc(a?.getAttribute('href') || '')}">
      <button class="btn sm primary">OK</button></div>`);
    const inp = el.querySelector('input');
    const go = () => {
      let u = inp.value.trim();
      closePop();
      root.focus();
      if (saved) { sel().removeAllRanges(); sel().addRange(saved); }
      if (!u) return;
      if (!/^(https?:|mailto:)/i.test(u) && /^[\w-]+(\.[\w-]+)+/.test(u)) u = 'https://' + u;
      if (!/^(https?:|mailto:)/i.test(u)) return toast('That isn\'t a web link');
      if (a) { a.setAttribute('href', u); changed(true); return; }
      if (saved && !saved.collapsed) document.execCommand('createLink', false, u);
      else document.execCommand('insertHTML', false, `<a href="${esc(u)}">${esc(u)}</a> `);
      changed(true);
    };
    inp.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); go(); } if (e.key === 'Escape') { e.preventDefault(); closePop(); root.focus(); if (saved) { sel().removeAllRanges(); sel().addRange(saved); } } };
    el.querySelector('button').onclick = go;
    const outside = (ev) => { if (!el.contains(ev.target)) closePop(); };
    setTimeout(() => document.addEventListener('mousedown', outside, true), 0);
    pop = { el, ask: true, off: () => document.removeEventListener('mousedown', outside, true) };
    placePop(el, saved ? (saved.getClientRects()[0] || block?.getBoundingClientRect() || root.getBoundingClientRect()) : root.getBoundingClientRect());
    inp.focus();
  }
  function pickFiles() {
    const block = blockOf();
    const inp = h('<input type="file" accept="image/*,.heic,.heif,application/pdf" multiple hidden>');
    inp.onchange = () => { addFiles([...inp.files], block); inp.remove(); };
    document.body.append(inp);
    inp.click();
  }

  // ---- toolbar
  function toolbar() {
    const b = (k, icon, title, text) => `<button class="hbtn${text ? ' tx' : ''}" data-t="${k}" title="${esc(title)}">${text ? esc(text) : I[icon]}</button>`;
    const el = h(`<div class="nb-bar nb-x">
      ${b('p', '', 'Text (Ctrl+Alt+0)', 'Text')}${b('h1', '', 'Heading 1 (Ctrl+Alt+1)', 'H1')}${b('h2', '', 'Heading 2 (Ctrl+Alt+2)', 'H2')}${b('h3', '', 'Heading 3 (Ctrl+Alt+3)', 'H3')}<span class="sep"></span>
      ${b('bold', 'bold', 'Bold (Ctrl+B)')}${b('italic', 'italic', 'Italic (Ctrl+I)')}${b('strike', 'strike', 'Strikethrough (Ctrl+Shift+X)')}${b('icode', 'code', 'Code (Ctrl+E)')}${b('link', 'link', 'Link (Ctrl+K)')}<span class="sep"></span>
      ${b('ul', 'ul', 'Bulleted list (Ctrl+Shift+8)')}${b('ol', 'ol', 'Numbered list (Ctrl+Shift+7)')}${b('todo', 'todo', 'To-do list (Ctrl+Shift+9)')}<span class="sep"></span>
      ${b('quote', 'quote', 'Quote')}${b('callout', 'callout', 'Note box (again for tip / warning / danger)')}${b('code', 'codeblk', 'Code block')}${b('hr', 'hr', 'Divider')}${b('table', 'table', 'Table')}<span class="sep"></span>
      ${b('image', 'image', 'Photo or PDF (you can also paste or drop one in)')}${b('wiki', 'wiki', 'Link to a device, port, rack or page ([[)')}
      <span class="nb-tbl-tools"><span class="sep"></span>${b('row+', '', 'Add a row', '+ Row')}${b('col+', '', 'Add a column', '+ Column')}${b('row-', '', 'Delete this row', '− Row')}${b('col-', '', 'Delete this column', '− Column')}</span>
    </div>`);
    el.addEventListener('mousedown', e => { if (e.target.closest('button')) e.preventDefault(); });
    el.addEventListener('click', e => {
      const k = e.target.closest('button')?.dataset.t;
      if (!k) return;
      if (!root.contains(sel().anchorNode)) { root.focus(); const lastB = [...root.children].reverse().find(x => x.nodeName === 'P') || root; setCaret(lastB, 1e9); }
      run(k);
    });
    return el;
  }
  const CALLOUT_NEXT = { info: 'tip', tip: 'warn', warn: 'danger' };
  function run(k) {
    closeMenu();
    const b = blockOf();
    switch (k) {
      case 'p': case 'h1': case 'h2': case 'h3': case 'quote': return setType(k);
      case 'code': return setType('code');
      case 'callout': { const c = b?.closest('.nb-callout'); return c && CALLOUT_NEXT[c.dataset.kind] ? (c.dataset.kind = CALLOUT_NEXT[c.dataset.kind], changed(true)) : setType('callout', c ? c.dataset.kind : 'info'); }
      case 'bold': case 'italic': document.execCommand(k); return changed();
      case 'strike': document.execCommand('strikeThrough'); return changed();
      case 'icode': return inlineCode();
      case 'link': { const a = b && sel().anchorNode?.parentNode?.closest?.('a[href]'); return askLink(a && root.contains(a) ? a : null); }
      case 'ul': case 'ol': case 'todo': return makeList(k);
      case 'hr': return insertAfter(b, mk('hr'));
      case 'table': return insertTable();
      case 'image': return pickFiles();
      case 'wiki': document.execCommand('insertText', false, '[['); return wikiMenu();
      case 'row+': case 'col+': case 'row-': case 'col-': return tableEdit(k);
    }
  }
  function barState() {
    if (!bar) return;
    const b = blockOf();
    const type = !b ? '' : b.closest('pre') ? 'code' : b.closest('.nb-callout') ? 'callout' : b.closest('blockquote') ? 'quote' : b.closest('li') ? (b.closest('li').dataset.task !== undefined ? 'todo' : b.closest('li').parentNode.nodeName.toLowerCase()) : b.nodeName.toLowerCase();
    const on = { bold: document.queryCommandState('bold'), italic: document.queryCommandState('italic'), strike: document.queryCommandState('strikeThrough') };
    bar.querySelectorAll('[data-t]').forEach(x => x.classList.toggle('on', x.dataset.t === type || !!on[x.dataset.t]));
    bar.classList.toggle('in-table', !!b?.closest('td, th'));
  }

  // ---- typing rules (Markdown shortcuts)
  function blockRules() {
    const b = blockOf();
    if (!b || b.closest('pre, td, th')) return false;
    const r = document.createRange();
    r.setStart(b, 0);
    const s = sel();
    r.setEnd(s.anchorNode, s.anchorOffset);
    const before = r.toString().replace(/ /g, ' ');
    const kill = () => { sel().removeAllRanges(); sel().addRange(r); document.execCommand('delete'); };
    const inLi = b.closest('li');
    let m;
    if (!inLi && (m = before.match(/^(#{1,3}) $/))) { kill(); setType('h' + m[1].length); return true; }
    if (!inLi && /^[-*+] $/.test(before)) { kill(); makeList('ul'); return true; }
    if (!inLi && /^1[.)] $/.test(before)) { kill(); makeList('ol'); return true; }
    if ((m = before.match(/^(?:[-*+] )?\[( |x|X)?\] $/))) {
      kill();
      if (!inLi || inLi.dataset.task === undefined) makeList('todo');
      const li = blockOf()?.closest('li');
      if (li && /x/i.test(m[1] || '')) li.dataset.task = 'x';
      return true;
    }
    if (!inLi && /^> $/.test(before) && !b.closest('blockquote, .nb-callout')) { kill(); setType('quote'); return true; }
    if (!inLi && (m = before.match(/^>?\s?\[!(\w+)\] $/))) { kill(); const k = m[1].toLowerCase(); setType('callout', CALLOUTS[k] ? k : CALLOUT_ALIAS[k] || 'info'); return true; }
    return false;
  }
  function inlineRules(ch) {
    const s = sel(), n = s.anchorNode;
    if (n?.nodeType !== 3 || n.parentNode.closest('code, pre')) return;
    const before = n.data.slice(0, s.anchorOffset);
    const rules = [
      ['`', /`([^`]+)`$/, 'code'], ['*', /\*\*([^*\s](?:[^*]*[^*\s])?)\*\*$/, 'strong'], ['~', /~~([^~\s](?:[^~]*[^~\s])?)~~$/, 's'],
      ['*', /(?:^|[^*\w\\])\*([^*\s](?:[^*]*[^*\s])?)\*$/, 'em'], ['_', /(?:^|[^_\w\\])_([^_\s](?:[^_]*[^_\s])?)_$/, 'em'],
    ];
    for (const [c, re, tag] of rules) {
      if (c !== ch) continue;
      const m = before.match(re);
      if (!m) continue;
      const whole = m[0].slice(m[0].indexOf(c));
      const r = document.createRange();
      r.setStart(n, before.length - whole.length);
      r.setEnd(n, before.length);
      s.removeAllRanges();
      s.addRange(r);
      document.execCommand('insertHTML', false, `<${tag}>${esc(m[1])}</${tag}>​`);
      return;
    }
  }

  // ---- events
  if (editable) {
    root.addEventListener('beforeinput', e => {
      if (e.inputType === 'historyUndo' || e.inputType === 'historyRedo') { e.preventDefault(); undo(e.inputType === 'historyRedo'); }
    });
    // the conversions run just after the browser's own edit (edit commands can't run inside another one)
    // Phone keyboards send words and symbols in chunks ("- ", or a word through composition), so the rules look at how the typed text
    // ends rather than at single characters; nothing changes the page while a word is still being composed.
    root.addEventListener('input', e => { if (e.isComposing) return; const ev = { inputType: e.inputType, data: e.data }; queueMicrotask(() => afterInput(ev)); });
    root.addEventListener('compositionend', e => { const ev = { inputType: 'insertText', data: e.data }; queueMicrotask(() => afterInput(ev)); });
    const afterInput = (e) => {
      const typed = e.inputType === 'insertText' || e.inputType === 'insertReplacementText', d = e.data || '';
      if (typed && /[  ]$/.test(d) && blockRules()) { changed(); return; }
      if (typed && /[*`~_]$/.test(d)) inlineRules(d.slice(-1));
      if (e.inputType === 'insertParagraph') {
        const li = blockOf()?.closest('li');
        if (li && li.dataset.task !== undefined) li.dataset.task = '';
      }
      if (e.inputType === 'insertText' && e.data === '/') {
        const s = sel(), n = s.anchorNode;
        const prev = n?.nodeType === 3 ? n.data[s.anchorOffset - 2] : undefined;
        if (n?.nodeType === 3 && !n.parentNode.closest('code, pre') && (prev === undefined || /\s/.test(prev))) { menu = { kind: 'slash', start: { node: n, off: s.anchorOffset - 1 } }; slashMenu(); }
      } else if (menu?.kind === 'slash') slashMenu();
      if (/^insert|^delete/.test(e.inputType)) wikiMenu();
      if (!root.firstElementChild || [...root.childNodes].some(n => !isBlock(n) && !(n.nodeType === 3 && !n.data.trim()))) tidy();
      changed();
    };
    root.addEventListener('keydown', e => {
      const mod = e.ctrlKey || e.metaKey;
      if (menu) {
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); moveMenu(e.key === 'ArrowDown' ? 1 : -1); return; }
        if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); pickMenu(); return; }
        if (e.key === 'Escape') { e.preventDefault(); closeMenu(); return; }
      }
      if (mod && !e.altKey && e.key.toLowerCase() === 'z') { e.preventDefault(); undo(e.shiftKey); return; }
      if (mod && !e.altKey && e.key.toLowerCase() === 'y') { e.preventDefault(); undo(true); return; }
      if (mod && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'k') { e.preventDefault(); return run('link'); }
      if (mod && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'e') { e.preventDefault(); return inlineCode(); }
      if (mod && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'u') { e.preventDefault(); return; }   // no underline in Markdown
      if (mod && e.shiftKey && (e.key.toLowerCase() === 'x' || e.key.toLowerCase() === 's')) { e.preventDefault(); return run('strike'); }
      if (mod && e.shiftKey && ['7', '8', '9', '&', '*', '('].includes(e.key)) { e.preventDefault(); return run({ 7: 'ol', '&': 'ol', 8: 'ul', '*': 'ul', 9: 'todo', '(': 'todo' }[e.key]); }
      if (mod && e.altKey && /^Digit[0-3]$/.test(e.code)) { e.preventDefault(); return run(['p', 'h1', 'h2', 'h3'][+e.code.slice(5)]); }
      const b = blockOf();
      if (!b) return;
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
        const pre = b.closest('pre'), q = b.closest('blockquote, .nb-callout');
        const txt = b.textContent.replace(/ /g, ' ').trim();
        if (!pre && !b.closest('li, td, th') && /^(```|~~~)[\w+#-]*$/.test(txt)) { e.preventDefault(); b.textContent = ''; setType('code'); return; }
        if (!pre && !b.closest('li, td, th') && /^(-{3,}|\*{3,}|_{3,})$/.test(txt)) { e.preventDefault(); const hr = mk('hr'); b.replaceWith(hr); const p = h('<p><br></p>'); hr.after(p); setCaret(p, 0); tidy(); changed(true); return; }
        if (b.closest('td, th')) { e.preventDefault(); document.execCommand('insertLineBreak'); return; }
        const eli = b.closest('li');
        if (eli && isEmptyBlock(eli) && ![...eli.children].some(isList)) { e.preventDefault(); outdent(eli); tidy(); changed(true); return; }
        if (pre || q) {
          e.preventDefault();
          const box = pre || q, t = preText(box);
          if (caretAtEnd(box) && (!t.replace(/\n/g, '').trim() || /\n\n$/.test(t))) {
            // Enter on an empty last line leaves the box
            stripTail(box);
            const p = h('<p><br></p>');
            if (box.textContent.replace(/[\u200B\s]/g, '')) box.after(p); else box.replaceWith(p);
            setCaret(p, 0);
            tidy();
            changed(true);
            return;
          }
          document.execCommand('insertLineBreak');
          changed();
          return;
        }
      }
      if (e.key === 'Backspace' && sel().isCollapsed) {
        const top = topOf(b);
        if (caretAtStart(b)) {
          if (/^H[1-6]$/.test(b.nodeName) || b.closest('pre, blockquote, .nb-callout')) { e.preventDefault(); return setType('p'); }
          const li = b.closest('li');
          if (li && li.dataset.task !== undefined) { e.preventDefault(); delete li.dataset.task; changed(true); return; }
          if (li) { e.preventDefault(); outdent(li); tidy(); changed(true); return; }
          const prev = top?.previousElementSibling;
          if (!li && top === b && prev && (prev.matches('.nb-macro, figure, hr, table, pre'))) {
            e.preventDefault();
            if (isEmptyBlock(b)) { b.remove(); if (prev.matches('pre, table')) setCaret(prev, 1e9); tidy(); changed(true); }
            else if (prev.matches('hr')) { prev.remove(); changed(true); }
            return;
          }
        }
      }
      if (e.key === 'Tab') {
        if (b.closest('td, th')) {
          e.preventDefault();
          const cells = [...b.closest('table').querySelectorAll('th, td')], i = cells.indexOf(b.closest('td, th'));
          if (!e.shiftKey && i === cells.length - 1) return tableEdit('row+');
          const to = cells[i + (e.shiftKey ? -1 : 1)];
          if (to) { const r = document.createRange(); r.selectNodeContents(to); sel().removeAllRanges(); sel().addRange(r); }
          return;
        }
        if (b.closest('li')) { e.preventDefault(); if (e.shiftKey) outdent(b.closest('li')); else indent(b.closest('li')); tidy(); changed(true); return; }
        if (b.closest('pre')) { e.preventDefault(); document.execCommand('insertText', false, '  '); return; }
      }
    });
    root.addEventListener('paste', e => {
      const cd = e.clipboardData;
      if (!cd) return;
      const b = blockOf();
      const inCode = b?.closest('pre, code');
      const files = [...(cd.files || [])].filter(f => /^image\//.test(f.type) || f.type === 'application/pdf');
      const text = cd.getData('text/plain') || '', htmlIn = cd.getData('text/html') || '';
      e.preventDefault();
      if (inCode) { document.execCommand('insertText', false, text); return; }
      if (files.length && !/<(p|li|h\d|table)\b/i.test(htmlIn)) { addFiles(files, b); return; }
      const url = text.trim();
      if (/^https?:\/\/\S+$/i.test(url)) {
        if (!sel().isCollapsed && sel().toString().trim()) { document.execCommand('createLink', false, url); changed(); return; }
        const top = b && topOf(b);
        if (top && top.nodeName === 'P' && isEmptyBlock(top) && isImgUrl(url)) { insertPicture(url, top); return; }
        document.execCommand('insertHTML', false, `<a href="${esc(url)}">${esc(url)}</a> `);
        return;
      }
      let md = null;
      if (htmlIn && !/^\s*$/.test(htmlIn)) {
        const t = document.createElement('template');
        t.innerHTML = cleanHtml(htmlIn.replace(/<!--[\s\S]*?-->/g, ''));
        t.content.querySelectorAll('img').forEach(im => { if (!safeLink(localPath(im.getAttribute('src')))) im.remove(); });
        t.content.querySelectorAll('style, script, meta, title, link').forEach(x => x.remove());
        md = toMd(t.content);
      } else if (/(^|\n)\s*(#{1,3}\s|[-*+]\s|\d+[.)]\s|>\s|```|[-*] \[[ xX]\])|\*\*[^*\n]+\*\*|\[[^\]\n]+\]\([^)\s]+\)|<https?:\/\/[^>\s]+>/.test(text)) md = text;
      if (md === null) { document.execCommand('insertText', false, text); return; }
      insertMd(md, b);
    });
    root.addEventListener('dragover', e => { if ([...(e.dataTransfer?.types || [])].includes('Files')) { e.preventDefault(); root.classList.add('drop'); } });
    root.addEventListener('dragleave', () => root.classList.remove('drop'));
    root.addEventListener('drop', e => {
      root.classList.remove('drop');
      const files = [...(e.dataTransfer?.files || [])];
      if (!files.length) return;
      e.preventDefault();
      const r = document.caretRangeFromPoint?.(e.clientX, e.clientY);
      if (r && root.contains(r.startContainer)) { sel().removeAllRanges(); sel().addRange(r); }
      addFiles(files, blockOf());
    });
    root.addEventListener('focusout', () => { setTimeout(() => { if (!root.contains(document.activeElement) && !pop?.ask) { closeMenu(); flush(); } }, 120); });
  }
  root.addEventListener('click', e => {
    const t = e.target;
    const tool = t.closest('[data-nb]');
    if (tool) {
      e.preventDefault();
      const blk = tool.closest('.nb-macro, figure');
      if (tool.dataset.nb === 'remove') { const nx = blk.nextElementSibling; blk.remove(); tidy(); if (nx) setCaret(nx, 0); changed(true); }
      if (tool.dataset.nb === 'open') window.open(blk.querySelector('img')?.src, '_blank', 'noopener');
      return;
    }
    const img = t.closest('figure.nb-img img');
    if (img) { window.open(img.src, '_blank', 'noopener'); return; }
    const a = t.closest('a');
    if (a?.classList.contains('wl')) { e.preventDefault(); return; }
    if (a?.getAttribute('href') && (!editable || e.ctrlKey || e.metaKey)) { e.preventDefault(); window.open(a.href, '_blank', 'noopener,noreferrer'); return; }
    const li = t.closest('li[data-task]');
    if (li && t === li && e.clientX - li.getBoundingClientRect().left < 24) {
      if (!editable) return;
      e.preventDefault();
      li.dataset.task = li.dataset.task === 'x' ? '' : 'x';
      changed(true);
    }
  });

  const api = {
    root, flush,
    focus(end = true) { root.focus(); const target = end ? [...root.children].reverse().find(x => !x.matches('.nb-macro, figure, hr')) || root : root.firstElementChild || root; setCaret(target, end ? 1e9 : 0); },
    onScroll(e) { if (!e.target?.closest?.('.nb-menu, .nb-pop')) { closeMenu(); if (!pop?.ask) closePop(); } },
    onSel() {
      if (!root.isConnected) { if (current === api) current = null; closeMenu(); closePop(); return; }
      if (!editable) return;
      const s = sel();
      const inside = s.rangeCount && root.contains(s.anchorNode);
      if (!inside) { if (!pop?.ask) closePop(); return; }
      barState();
      root.querySelectorAll('.is-empty').forEach(x => x.classList.remove('is-empty'));
      const b = blockOf();
      if (b && s.isCollapsed && /^(P|H[1-3])$/.test(b.nodeName) && b.parentNode === root && isEmptyBlock(b)) b.classList.add('is-empty');
      const a = (s.anchorNode.nodeType === 3 ? s.anchorNode.parentNode : s.anchorNode).closest?.('a[href]');
      if (a && root.contains(a) && !a.classList.contains('wl') && s.isCollapsed) linkPop(a); else if (!pop?.ask) closePop();
      if (menu?.kind === 'wiki' && !(s.anchorNode === menu.start.node)) closeMenu();
    },
  };
  current = api;
  return api;
}

/** pasted screenshots / phone photos are made smaller before they're saved (long side ≤ 2560 px) */
async function shrink(f) {
  try {
    if (f.type === 'image/gif' || f.size < 900 * 1024) return f;
    const bmp = await createImageBitmap(f);
    const k = Math.min(1, 2560 / Math.max(bmp.width, bmp.height));
    if (k === 1 && f.size < 3 * 1024 * 1024) { bmp.close?.(); return f; }
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * k);
    c.height = Math.round(bmp.height * k);
    const g = c.getContext('2d');
    g.fillStyle = '#fff';
    g.fillRect(0, 0, c.width, c.height);
    g.drawImage(bmp, 0, 0, c.width, c.height);
    bmp.close?.();
    const out = await new Promise(res => c.toBlob(res, 'image/jpeg', 0.88));
    return out && out.size < f.size ? out : f;
  } catch { return f; }
}
