// The "Change password" dialog, opened from the key icon next to Lock.
const CSS = `
#change-password{position:fixed;inset:0;z-index:9998;display:grid;place-items:center;padding:24px;background:rgba(11,10,16,.82);color:#F4EFE6;font:15px/1.5 Inter,system-ui,sans-serif}
#change-password form{width:100%;max-width:340px;display:grid;gap:12px;padding:20px;border-radius:14px;background:#0B0A10;border:1px solid rgba(255,255,255,.12)}
#change-password h2{font:500 22px/1.2 Fraunces,Georgia,serif;color:#F4EFE6}
#change-password label{display:grid;gap:6px;font-size:13px;color:#B9B2A6}
#change-password input{width:100%;height:44px;padding:0 12px;border-radius:8px;border:1px solid rgba(255,255,255,.16);background:#16141E;color:#F4EFE6;font:16px Inter,system-ui,sans-serif;outline:0}
#change-password small{font-size:12px;color:#9A9489}
#change-password .row{display:flex;gap:8px}
#change-password button{flex:1;height:44px;border-radius:8px;border:1px solid rgba(255,255,255,.16);background:none;color:#F4EFE6;font:500 15px Inter,system-ui,sans-serif;cursor:pointer}
#change-password button.main{background:#E8743F;border-color:#E8743F;color:#1A0F09}
#change-password button:disabled{opacity:.6}
#change-password :focus-visible{outline:2px solid #E2B55A;outline-offset:2px}
#change-password [role=alert]{color:#F09A9A;font-size:13px}
#change-password [role=alert]:empty{display:none}`;

const MESSAGES = {
  0: 'Can’t connect. Check your connection and try again',
  403: 'Current password is wrong',
  409: 'Your password was just changed on another device. Close this and try again',
  429: 'Too many tries. Wait 15 minutes'
};

export function showChangePassword({ notify, onLocked }) {
  if (document.getElementById('change-password')) return;
  const el = document.createElement('div');
  el.id = 'change-password';
  el.innerHTML = `<style>${CSS}</style><form role="dialog" aria-labelledby="change-password-title">
    <h2 id="change-password-title">Change password</h2>
    <label>Current password<input type="password" autocomplete="current-password" required></label>
    <label>New password<input type="password" autocomplete="new-password" required><small>At least 8 characters, not only numbers</small></label>
    <label>New password again<input type="password" autocomplete="new-password" required></label>
    <div role="alert"></div>
    <div class="row"><button type="button" data-cancel>Cancel</button><button class="main">Save</button></div>
  </form>`;
  const [current, next, again] = el.querySelectorAll('input');
  const save = el.querySelector('button.main'), alert = el.querySelector('[role=alert]');
  let busy = false;
  const close = () => { if (!busy) el.remove(); };

  el.querySelector('[data-cancel]').onclick = close;
  el.addEventListener('keydown', e => {
    e.stopPropagation();   // the pages behind have their own shortcuts
    if (e.key === 'Escape') close();
  });
  el.querySelector('form').addEventListener('submit', async e => {
    e.preventDefault();
    if (busy) return;
    alert.textContent = '';
    if (next.value !== again.value) { alert.textContent = 'The new passwords don’t match'; return again.focus(); }
    busy = save.disabled = true;
    let status = 0, error = '';
    try {
      const r = await fetch('/api/owner', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ current: current.value, next: next.value }) });
      status = r.status;
      if (status === 400) error = (await r.json().catch(() => ({}))).error;
    } catch {}
    busy = save.disabled = false;
    if (status === 204) { close(); return notify('Password changed'); }
    if (status === 401) { close(); return onLocked(); }
    alert.textContent = error || MESSAGES[status] || 'Couldn’t change it. Try again';
    if (status === 403) current.select();
  });
  document.body.appendChild(el);
  current.focus();
}
