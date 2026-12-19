// Hash router + session state. Each view is a module exporting `render(el, params, ctx)` which may
// return a cleanup function (used to stop polling when navigating away).
import { html, get, post, showError } from './ui.js';

export const state = { user: null };

const routes = [
  ['/', () => import('./views/browse.js')],
  ['/login', () => import('./views/auth.js'), { mode: 'login' }],
  ['/register', () => import('./views/auth.js'), { mode: 'register' }],
  ['/property/:id', () => import('./views/property.js')],
  ['/report/:id', () => import('./views/report.js')],
  ['/buyer', () => import('./views/buyer.js'), { roles: ['buyer'] }],
  ['/seller', () => import('./views/seller.js'), { roles: ['seller'] }],
  ['/seller/new', () => import('./views/sellerEdit.js'), { roles: ['seller'] }],
  ['/seller/property/:id', () => import('./views/sellerEdit.js'), { roles: ['seller'] }],
  ['/trust', () => import('./views/trust.js'), { roles: ['trust', 'admin'] }],
  ['/trust/property/:id', () => import('./views/trustProperty.js'), { roles: ['trust', 'admin'] }],
  ['/trust/document/:id', () => import('./views/trustDocument.js'), { roles: ['trust', 'admin'] }],
  ['/realtor', () => import('./views/realtor.js'), { roles: ['realtor'] }],
  ['/admin', () => import('./views/admin.js'), { roles: ['admin'] }],
  ['/admin/:tab', () => import('./views/admin.js'), { roles: ['admin'] }],
];

const NAV = {
  guest: [['#/', 'Verified flats']],
  buyer: [['#/', 'Verified flats'], ['#/buyer', 'My reports & visits']],
  seller: [['#/seller', 'My listings'], ['#/seller/new', 'New listing'], ['#/', 'Marketplace']],
  trust: [['#/trust', 'Verification queue'], ['#/', 'Marketplace']],
  realtor: [['#/realtor', 'My leads'], ['#/', 'Marketplace']],
  admin: [['#/admin', 'Dashboard'], ['#/admin/documents', 'Document setup'], ['#/trust', 'Verification'], ['#/', 'Marketplace']],
};
export const HOME = { buyer: '#/', seller: '#/seller', trust: '#/trust', realtor: '#/realtor', admin: '#/admin' };

function match(path) {
  for (const [pattern, loader, opts = {}] of routes) {
    const keys = [];
    const re = new RegExp(`^${pattern.replace(/:(\w+)/g, (_, k) => { keys.push(k); return '([^/]+)'; })}$`);
    const m = path.match(re);
    if (m) return { loader, opts, params: Object.fromEntries(keys.map((k, i) => [k, decodeURIComponent(m[i + 1])])) };
  }
  return null;
}

function renderChrome() {
  const role = state.user ? state.user.role : 'guest';
  const here = location.hash || '#/';
  document.getElementById('nav').innerHTML = String(html`${NAV[role].map(([href, text]) => html`<a href="${href}" class="${here === href ? 'active' : ''}">${text}</a>`)}`);
  document.getElementById('userbox').innerHTML = String(state.user
    ? html`<span class="muted">${state.user.name} · <b>${state.user.role === 'trust' ? 'Trust team' : state.user.role}</b></span><button class="btn ghost sm" id="logout">Log out</button>`
    : html`<a class="btn ghost sm" href="#/login">Log in</a><a class="btn primary sm" href="#/register">Sign up</a>`);
  const lo = document.getElementById('logout');
  if (lo) lo.onclick = async () => { await post('/api/auth/logout'); state.user = null; location.hash = '#/login'; };
}

let cleanup = null;
let renderSeq = 0;
let lastPath = null;
export async function router() {
  const seq = ++renderSeq;
  if (typeof cleanup === 'function') cleanup();
  cleanup = null;
  const path = (location.hash.replace(/^#/, '') || '/').split('?')[0];
  const query = new URLSearchParams(location.hash.split('?')[1] || '');
  const el = document.getElementById('app');
  renderChrome();
  const m = match(path);
  if (!m) { el.innerHTML = '<div class="empty">Page not found. <a href="#/">Go home</a></div>'; return; }
  if (m.opts.roles) {
    if (!state.user) { location.hash = `#/login?next=${encodeURIComponent(location.hash)}`; return; }
    if (!m.opts.roles.includes(state.user.role)) { el.innerHTML = '<div class="empty">This page is not available for your account type.</div>'; return; }
  }
  el.innerHTML = '<div class="loading">Loading…</div>';
  try {
    const mod = await m.loader();
    if (seq !== renderSeq) return;
    const c = await mod.render(el, { ...m.params, ...m.opts }, { query, state, refresh: router });
    if (seq === renderSeq) cleanup = c; else if (typeof c === 'function') c();
  } catch (e) {
    if (seq !== renderSeq) return;
    if (e.status === 401) { state.user = null; location.hash = `#/login?next=${encodeURIComponent(location.hash)}`; return; }
    el.innerHTML = String(html`<div class="empty">${e.message || 'Something went wrong'}</div>`);
    if (e.status !== 404 && e.status !== 403) showError(e);
  }
  if (path !== lastPath) window.scrollTo(0, 0);
  lastPath = path;
}

export async function refreshUser() {
  try { state.user = (await get('/api/auth/me')).user; } catch { state.user = null; }
}

window.addEventListener('hashchange', router);
refreshUser().then(router);
