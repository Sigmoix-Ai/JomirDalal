import { html, get, post, formData, showError } from '../ui.js';
import { state, HOME } from '../app.js';

export async function render(el, { mode }, { query }) {
  const isLogin = mode === 'login';
  el.innerHTML = String(html`
  <div class="auth-card card">
    <div class="kicker">${isLogin ? 'Welcome back' : 'Create an account'}</div>
    <h2>${isLogin ? 'Log in to JomirDalal' : 'Join JomirDalal'}</h2>
    <form id="f">
      ${isLogin ? '' : html`
        <div class="field"><label>Full name</label><input name="name" required maxlength="100"></div>
        <div class="field"><label>I want to…</label>
          <select name="role">
            <option value="buyer">Buy a flat (Buyer / ক্রেতা)</option>
            <option value="seller">List a flat (Seller or developer / বিক্রেতা)</option>
            <option value="realtor">Work as a realtor (দালাল / এজেন্ট)</option>
          </select></div>
        <div class="field"><label>Phone <span class="hint">(optional, never shown publicly)</span></label><input name="phone" maxlength="30"></div>`}
      <div class="field"><label>Email</label><input name="email" type="email" required autocomplete="email"></div>
      <div class="field"><label>Password</label><input name="password" type="password" required minlength="${isLogin ? 1 : 6}" autocomplete="${isLogin ? 'current-password' : 'new-password'}"></div>
      <button class="btn primary" style="width:100%">${isLogin ? 'Log in' : 'Create account'}</button>
    </form>
    <p class="small muted mt">${isLogin ? html`No account? <a href="#/register">Sign up</a>` : html`Already registered? <a href="#/login">Log in</a>`}</p>
    <div id="demo"></div>
  </div>`);
  // Demo logins are listed only when the server runs with SEED_DEMO=1 (development).
  if (isLogin) get('/api/auth/options').then((o) => {
    const box = el.querySelector('#demo');
    if (o.demo && box) box.innerHTML = String(html`<details class="small muted mt"><summary>Demo accounts</summary>
      <p class="mt">admin@jomirdalal.test / admin123<br>seller@, advocate@, transcriber@, buyer@, realtor@, realtor2@jomirdalal.test / password123</p></details>`);
  }).catch(() => {});
  el.querySelector('#f').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = e.target.querySelector('button');
    btn.disabled = true;
    try {
      const { user } = await post(`/api/auth/${isLogin ? 'login' : 'register'}`, formData(e.target));
      state.user = user;
      const next = query.get('next');
      location.hash = next && next.startsWith('#/') ? next : HOME[user.role];
    } catch (err) { showError(err); btn.disabled = false; }
  });
}
