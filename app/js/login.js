// The sign-in page: signing in, first-time setup (with the code from the server's log), and joining from an invite link.
const form = document.getElementById('form'), box = document.getElementById('fields');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
async function api(path, body) {
  const r = await fetch('/api/auth/' + path, body ? { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Ratsnest': '1' }, body: JSON.stringify(body) } : {});
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `The server answered ${r.status}`);
  return j;
}
const field = (name, label, attrs) => `<label>${label}<input class="field" name="${name}" ${attrs}></label>`;
const user = field('user', 'User name', 'required maxlength="32" autocomplete="username" autocapitalize="none" spellcheck="false"');
const fresh = user + field('password', 'Password, at least 10 characters', 'type="password" required minlength="10" maxlength="200" autocomplete="new-password"') + field('again', 'Password again', 'type="password" required autocomplete="new-password"');

/** draw a form; send(values) signs them in or throws what went wrong */
function show(title, text, fields, button, send) {
  box.innerHTML = `<h1>${title}</h1>${text ? `<p>${text}</p>` : ''}${fields}<div class="err" role="alert"></div>${button ? `<button class="btn primary">${button}</button>` : ''}`;
  const err = box.querySelector('.err'), b = box.querySelector('button');
  form.onsubmit = async (e) => {
    e.preventDefault();
    const v = Object.fromEntries(new FormData(form));
    if ('again' in v && v.again !== v.password) { err.textContent = 'The two passwords aren\'t the same'; return; }
    b.disabled = true;
    err.textContent = '';
    try { await send(v); location.replace('/'); } catch (x) { err.textContent = x.message; b.disabled = false; }
  };
  box.querySelector('input')?.focus();
}
const signIn = () => show('Sign in', '', user + field('password', 'Password', 'type="password" required autocomplete="current-password"'), 'Sign in', v => api('login', v));

async function start() {
  // the link's token sits after the #, so it never reaches a server log; take it out of the address bar and history too
  const token = new URLSearchParams(location.hash.slice(1)).get('invite');
  if (location.hash) history.replaceState(null, '', '/login.html');
  try {
    const st = await api('status');
    if (!st.auth) return location.replace('/');
    if (st.setup) return show('First-time setup', 'You\'ll be the admin. The setup code is in the server\'s log (in Portainer: the ratsnest container, Logs).', field('code', 'Setup code', 'required autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="ABCD-EF23"') + fresh, 'Make my account', v => api('setup', v));
    if (!token) return signIn();
    try {
      const inv = await api('invite', { token });
      show('Join Ratsnest', `${inv.by ? `${esc(inv.by)} invited you. ` : ''}Pick a user name and a password.`, fresh, 'Make my account', v => api('join', { ...v, token }));
    } catch (x) { show('Invite link', esc(x.message), '', '', () => {}); box.insertAdjacentHTML('beforeend', '<a class="btn" href="/login.html">Sign in</a>'); }
  } catch { show('Can\'t reach the server', 'Check that Ratsnest is running, then load this page again.', '', '', () => {}); }
}
start();
