// Who's signed in, their password, and for admins: people and invite links. Nothing of this shows when it runs on your own computer.
import { $, dialog, esc, ic, menu, on, toast, when } from '../core.js';
import { S, api, flush } from '../store.js';
import { flushPage } from './pages.js';

const ROLES = { admin: 'Admin', editor: 'Can edit', viewer: 'Can look' };
export const KEY_HELP = 'https://github.com/EMBoots/ratsnest/blob/main/docs/IMPORT.md#your-api-key';
const roles = (now) => Object.entries(ROLES).map(([k, n]) => `<option value="${k}"${k === now ? ' selected' : ''}>${n}</option>`).join('');

export async function whoAmI() {
  S.me = await api('GET', '/api/me');
  S.ro = S.me.role === 'viewer';
  const b = $('#me');
  b.classList.toggle('hidden', !S.me.auth);
  $('span', b).textContent = S.me.display || '';
}
export function meMenu(at) {
  menu(at, [{ head: `${S.me.user}, ${ROLES[S.me.role].toLowerCase()}` },
    S.me.role === 'admin' && { label: 'People…', icon: 'plus', run: people },
    (!S.ro || S.me.ai?.on) && { label: 'Anthropic API key…', icon: 'search', run: () => aiKey() },
    { label: 'Change password…', icon: 'pencil', run: password }, '-',
    { label: 'Sign out', icon: 'x', run: signOut }]);
}
async function signOut() {
  flushPage();
  await flush();
  if (S.save !== 'saved') return toast('Your last change isn\'t saved yet. Try again in a moment');
  try { await api('POST', '/api/auth/logout', {}); location.replace('/login.html'); } catch (e) { toast(e.message); }
}
/** the sign-in ran out (or was ended) while they were working: this tab keeps the changes and saves them once they're back */
let out = null;
export function signedOut() {
  out = dialog('You\'re signed out', '<p>Your last changes aren\'t saved yet. Leave this tab open, sign in again in a new one, and they save by themselves.</p>', [{ label: 'Sign in again', primary: true, run: () => { window.open('/login.html', '_blank', 'noopener'); } }]);
}
on('save', () => { if (out && S.save === 'saved') { out.close(); out = null; toast('Signed in again, and your changes are saved'); } });
const pw = (name, label, auto) => `<label class="f wide"><span>${label}</span><input name="${name}" type="password" required maxlength="200" autocomplete="${auto}"></label>`;
function password() {
  dialog('Change password', `${pw('old', 'Current password', 'current-password')}${pw('password', 'New password, at least 10 characters', 'new-password')}${pw('again', 'New password again', 'new-password')}<p class="faint">You stay signed in here and are signed out everywhere else.</p>`, [{ label: 'Cancel' }, { label: 'Change it', primary: true, run: async (f) => {
    const v = Object.fromEntries(new FormData(f));
    if (v.password !== v.again) { toast('The two new passwords aren\'t the same'); return false; }
    try { await api('POST', '/api/me/password', v); toast('Password changed'); } catch (e) { toast(e.message); return false; }
  } }]);
}

/** everybody has photos and documents read with their own key; `done` runs after it changed */
export function aiKey(done) {
  const has = S.me.ai?.on, put = async (method, body, say) => { S.me.ai = await api(method, '/api/me/key', body); toast(say); done?.(); };
  dialog('Your Anthropic API key', `<p>${has ? `Your key ends in <b class="mono">${esc(S.me.ai.ends)}</b>. Put in another one to replace it.` : 'Import has photos, video and documents read by Claude with your key, and your Anthropic account pays for it.'}</p>
    ${S.ro ? '' : `<label class="f wide"><span>${has ? 'New key' : 'Key'}</span><input name="key" type="password" required maxlength="400" autocomplete="off" spellcheck="false" placeholder="sk-ant-…"></label>`}
    <p class="faint">${S.me.auth ? 'Only you can use it, and nobody sees it in Ratsnest. It\'s kept on the server, so whoever runs that could get at it. A spending limit at Anthropic is a good idea.' : 'It\'s kept in the data folder on this computer.'} <a href="${KEY_HELP}" target="_blank" rel="noopener">How to get one</a></p>`,
  [{ label: 'Cancel' }, has && { label: 'Remove it', danger: true, run: () => { put('DELETE', undefined, 'Your key is gone from here').catch(e => toast(e.message)); } }, !S.ro && { label: 'Save', primary: true, run: async (f) => {
    const b = $('[type=submit]', f);
    if (b.disabled) return false;
    b.disabled = true;
    b.textContent = 'Checking it…';
    try { await put('PUT', { key: f.elements.key.value }, 'Your key is saved'); } catch (e) { toast(e.message); b.disabled = false; b.textContent = 'Save'; return false; }
  } }].filter(Boolean));
}

async function people() {
  const { el } = dialog('People', '<div class="ppl"><p class="faint">Loading…</p></div>', [{ label: 'Done', primary: true }]), box = $('.ppl', el);
  let link = '';
  const draw = async () => {
    const { people: list, invites } = await api('GET', '/api/people');
    box.innerHTML = `<h4>Accounts</h4>${list.map(p => `<div class="pr" data-user="${esc(p.user)}"><div><b>${esc(p.display)}</b><small>${esc(p.user)}, ${p.seen ? `last here ${esc(when(p.seen * 1000))}` : 'not been here yet'}</small></div><select class="field" data-role aria-label="What ${esc(p.user)} may do">${roles(p.role)}</select><button type="button" class="btn sm" data-reset>Set password</button><button type="button" class="hbtn" data-remove title="Remove this account">${ic('trash')}</button></div>`).join('')}
      <h4>Invite links</h4>${link ? `<p>Send them this link. It works once, for 7 days, and isn't shown again.</p><div class="newlink"><input class="field" readonly value="${esc(link)}" aria-label="Invite link"><button type="button" class="btn sm" data-copy>Copy</button></div>` : ''}
      ${invites.map(i => `<div class="pr" data-invite="${esc(i.id)}"><div><b>${esc(i.note || 'Unused link')}</b><small>${ROLES[i.role]}, runs out ${esc(new Date(i.expires * 1000).toLocaleDateString())}</small></div><button type="button" class="btn sm" data-withdraw>Withdraw</button></div>`).join('')}
      <div class="pr"><div><input class="field" data-note maxlength="80" placeholder="Who is it for?" aria-label="Who is it for?"></div><select class="field" data-newrole aria-label="What they may do">${roles('editor')}</select><button type="button" class="btn sm" data-invite-new>Make invite link</button></div>`;
  };
  const go = (fn) => async (e) => { try { await fn(e); await draw(); } catch (x) { toast(x.message); await draw().catch(() => {}); } };
  box.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.matches('[data-note]')) { e.preventDefault(); $('[data-invite-new]', box).click(); } });
  box.addEventListener('change', go(async (e) => { if (!e.target.matches('[data-role]')) return; const user = e.target.closest('[data-user]').dataset.user; await api('PUT', '/api/people/' + encodeURIComponent(user), { role: e.target.value }); if (user === S.me.user) location.reload(); }));
  box.addEventListener('click', async (e) => {
    const b = e.target.closest('button'), user = b?.closest('[data-user]')?.dataset.user;
    if (!b) return;
    if ('copy' in b.dataset) { try { await navigator.clipboard.writeText(link); toast('Copied'); } catch { $('.newlink input', box).select(); toast('Press Ctrl+C to copy it'); } return; }
    if ('reset' in b.dataset) return dialog(`New password for ${user}`, `${pw('password', 'At least 10 characters', 'new-password')}<p class="faint">Tell them what it is; they can change it under their name. It signs them out everywhere${user === S.me.user ? '' : ' and takes out their Anthropic API key'}.</p>`, [{ label: 'Cancel' }, { label: 'Set it', primary: true, run: async (f) => { try { await api('PUT', '/api/people/' + encodeURIComponent(user), { password: f.elements.password.value }); toast('Password set'); if (user === S.me.user) location.replace('/login.html'); } catch (x) { toast(x.message); return false; } } }]);
    if ('remove' in b.dataset) return dialog(`Remove ${user}?`, '<p>They can\'t sign in any more. Everything they made stays.</p>', [{ label: 'Keep them' }, { label: 'Remove', danger: true, run: go(async () => { await api('DELETE', '/api/people/' + encodeURIComponent(user)); if (user === S.me.user) location.replace('/login.html'); }) }]);
    if ('withdraw' in b.dataset) return go(() => api('DELETE', '/api/invites/' + b.closest('[data-invite]').dataset.invite))();
    if ('inviteNew' in b.dataset) return go(async () => { const { token } = await api('POST', '/api/invites', { role: $('[data-newrole]', box).value, note: $('[data-note]', box).value }); link = `${location.origin}/login.html#invite=${token}`; })();
  });
  draw().catch(e => { box.innerHTML = `<p class="t-red">${esc(e.message)}</p>`; });
}
