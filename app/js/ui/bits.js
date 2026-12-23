// Pieces shown in more than one place: port maps, rack drawings, the list of hops along a cable, connection tables.
// Anything with data-go (a kind and an id) is clickable everywhere; main.js handles the click and the hover.
import { I, KIND_ICON, esc, ic } from '../core.js';
import { CABLE_TYPES, JACKETS, KINDS, PASSIVE, RACK_W, U, isRacked, portOf, portsOf, unitWidth } from '../catalog.js';
import { farEnd, key, otherEnd, trust, walkOrder } from '../net.js';
import { S } from '../store.js';

export const TRUST = { checked: 'Checked', stale: 'Check is old', never: 'Never checked', flagged: 'Flagged' };
export const devName = (id) => S.ix.dev.get(id)?.name || 'Deleted device';
export const portLabel = (e) => portOf(S.ix.model.get(e.d ?? e.dev) || {}, e.p ?? e.port)?.label || (e.p ?? e.port);
export const go = (kind, id, port) => `data-go="${kind}" data-id="${esc(id)}"${port ? ` data-port="${esc(port)}"` : ''}`;
export const devChip = (id, port) => { const d = S.ix.dev.get(id); return d ? `<button type="button" class="chip" ${go('dev', id, port)}>${ic(KIND_ICON[S.ix.model.get(id).kind])}<span>${esc(d.name)}</span>${port ? `<small>${esc(portLabel({ dev: id, port }))}</small>` : ''}</button>` : '<span class="faint">Deleted device</span>'; };
export const swatch = (c) => `<i class="sw" style="background:${JACKETS[c.color] || JACKETS.grey}"></i>`;
export const cableName = (c) => c.label || `${devName(c.a.d)} to ${devName(c.b.d)}`;

/** up | poe | off | free: what a port's light shows, with whatever is unplugged right now */
export function portState(dev, port) {
  const ix = S.ix, c = ix.at.get(key(dev, port));
  if (!c) return 'free';
  const now = S.outage || ix.now, dead = (id) => S.gone.has(id) || !now.powered.has(id);
  if (S.gone.has(c.id)) return 'off';
  const far = farEnd(ix, dev, port), m = ix.model.get(dev), fm = far && ix.model.get(far.dev);
  if (PASSIVE.has(m.kind)) return S.gone.has(dev) ? 'off' : 'up';
  if (!far || PASSIVE.has(fm.kind)) return 'free';        // patched, but nothing at the other end
  const p = portOf(m, port), w = walkOrder(ix, dev, port);
  if (dead(dev) || w.some(s => (s.cable && S.gone.has(s.cable)) || (s.dev && S.gone.has(s.dev))) || dead(far.dev)) return 'off';
  return p?.poe && fm.needsPoe ? 'poe' : 'up';
}
/** the face of a device with every port on it, to scale */
export function portMap(id, faces = ['front', 'back']) {
  const m = S.ix.model.get(id), d = S.ix.dev.get(id);
  if (!m || !d) return '';
  if (!isRacked(m)) return `<div class="pm-loose">${portsOf(m).map(p => `<button type="button" class="pm-b ${portState(id, p.id)}" ${go('dev', id, p.id)}><i></i>${esc(p.label)}</button>`).join('')}</div>`;
  return faces.map(face => {
    const ps = portsOf(m).filter(p => p.face === face);
    if (!ps.length) return '';
    // only the part of the face with ports on it, or the ports get too small to click
    const sx = face === 'front' ? 1 : -1, xs = ps.map(p => p.x * sx), full = unitWidth(m), x0 = Math.min(...xs) - 16, x1 = Math.max(...xs) + 16, w = Math.max(x1 - x0, full * 0.5), left = Math.min(x0, full / 2 - w), H = Math.max(...ps.map(p => Math.abs(p.y))) * 2 + 24;
    const cells = ps.map(p => {
      const c = S.ix.at.get(key(id, p.id)), st = portState(id, p.id), pw = p.power ? 26 : p.kind === 'sfp' ? 13.6 : 12, ph = p.power ? 20 : 11.6, x = p.x * sx - left - pw / 2, y = H / 2 - p.y - ph / 2, far = c && otherEnd(c, id, p.id);
      const n = p.id.replace(/r$/, '').replace(/^(sfp|psu|out)(?=\d)/, '');
      return `<g class="pm-p ${st}${S.sel?.dev === id && S.sel.port === p.id ? ' sel' : ''}" ${go('dev', id, p.id)} tabindex="0" role="button" aria-label="${esc(p.label)}"><title>${esc(p.label)}${c ? ` → ${esc(devName(far.d))}, ${esc(portLabel(far))}` : ', free'}</title>
        <rect x="${x}" y="${y}" width="${pw}" height="${ph}" rx="1.4"/>${c ? `<rect class="jk" x="${x + 1.6}" y="${y + ph - 3.4}" width="${pw - 3.2}" height="2" rx=".8" style="fill:${JACKETS[c.color] || JACKETS.grey}"/>` : ''}<text x="${x + pw / 2}" y="${y + ph / 2 - (c ? 0.6 : 0)}">${esc(n)}</text></g>`;
    }).join('');
    return `<figure class="pm"><figcaption>${face === 'front' ? 'Front' : 'Back'}</figcaption><svg viewBox="0 0 ${w.toFixed(1)} ${H.toFixed(1)}" style="max-width:${Math.round(w * 2.1)}px">${cells}</svg></figure>`;
  }).join('');
}
export const portKey = '<div class="pm-key"><span class="up">In use</span><span class="poe">Powering a device</span><span class="off">Down</span><span class="free">Free</span></div>';

/** a rack drawn from the front, with what's in each space */
export function rackDrawing(id) {
  const r = S.ix.rack.get(id);
  if (!r) return '';
  const inside = S.site.devices.filter(d => d.rack === id && isRacked(S.ix.model.get(d.id)));
  return `<div class="rk" style="--u:${r.u}"><div class="rk-u">${Array.from({ length: r.u }, (_, i) => `<i>${r.u - i}</i>`).join('')}</div><div class="rk-b">${inside.map(d => {
    const m = S.ix.model.get(d.id);
    return `<button type="button" class="rk-d ${m.kind}${S.sel?.dev === d.id ? ' sel' : ''}" style="grid-row:${r.u - d.u - m.u + 2} / span ${m.u};grid-column:${m.half ? (d.slot ? '2' : '1') : '1 / span 2'}" ${go('dev', d.id)}><i class="st ${trust(d)}"></i><b>${esc(d.name)}</b><small>${esc(m.name)}</small></button>`;
  }).join('')}</div></div>`;
}
/** every stop along a run: [{ dev, port } | { cable }] → a list */
export function hops(steps) {
  const rows = [];
  for (let i = 0; i < steps.length; i++) {
    const s = steps[i];
    if (s.cable) { const c = S.ix.cable.get(s.cable); rows.push(`<li class="hop-c"><button type="button" class="hop-w" style="--c:${JACKETS[c.color] || JACKETS.grey}" ${go('cable', c.id)}>${esc(c.label || CABLE_TYPES[c.type] || 'Cable')}${c.label ? `<small>${esc(CABLE_TYPES[c.type] || '')}</small>` : ''}</button></li>`); continue; }
    const nx = steps[i + 1], through = nx?.dev === s.dev;
    rows.push(`<li class="hop-d${S.sel?.dev === s.dev ? ' here' : ''}">${devChip(s.dev, s.port.replace(/r$/, PASSIVE.has(S.ix.model.get(s.dev).kind) ? '' : '$&'))}</li>`);
    if (through) i++;
  }
  return `<ol class="hops">${rows.join('')}</ol>`;
}
export function connections(id) {
  const m = S.ix.model.get(id);
  if (!m) return [];
  return portsOf(m).map(p => ({ p, c: S.ix.at.get(key(id, p.id)) })).filter(x => x.c).map(({ p, c }) => { const o = otherEnd(c, id, p.id), f = farEnd(S.ix, id, p.id); return { p, c, o, far: f && f.dev !== o.d && !PASSIVE.has(S.ix.model.get(f.dev).kind) ? f : null }; });
}
export function connectionTable(id) {
  const rows = connections(id);
  if (!rows.length) return '<p class="faint">Nothing plugged in yet.</p>';
  return `<div class="tblw"><table class="tb"><thead><tr><th>Port</th><th>Cable</th><th>Goes to</th><th>Ends at</th></tr></thead><tbody>${rows.map(({ p, c, o, far }) => `<tr><td class="mono">${esc(p.label)}</td><td><button type="button" class="chip" ${go('cable', c.id)}>${swatch(c)}<span>${esc(c.label || CABLE_TYPES[c.type] || 'Cable')}</span></button></td><td>${devChip(o.d, o.p)}</td><td>${far ? devChip(far.dev, far.port) : ''}</td></tr>`).join('')}</tbody></table></div>`;
}
export { I, KINDS, RACK_W, U };
