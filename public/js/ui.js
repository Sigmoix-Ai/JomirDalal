// UI helpers. `html` is a tagged template that HTML-escapes every interpolated value unless it was
// produced by `html`/`raw` itself, so user data can never inject markup.
class Safe { constructor(s) { this.s = s; } toString() { return this.s; } }
export const raw = (s) => new Safe(String(s));
export const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const part = (v) => (v instanceof Safe ? v.s : Array.isArray(v) ? v.map(part).join('') : v === false || v == null ? '' : esc(v));
export function html(strings, ...vals) {
  return new Safe(strings.reduce((out, s, i) => out + s + (i < vals.length ? part(vals[i]) : ''), ''));
}

// ---------- API ----------
export async function api(method, url, body) {
  const opts = { method, headers: { 'X-Requested-With': 'JomirDalal' }, credentials: 'same-origin' };
  if (body instanceof FormData) opts.body = body;
  else if (body !== undefined) { opts.headers['Content-Type'] = 'application/json'; opts.body = JSON.stringify(body); }
  let res;
  try { res = await fetch(url, opts); } catch { throw Object.assign(new Error('Network error: is the server running?'), { status: 0 }); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `Request failed (${res.status})`);
    err.status = res.status; err.data = data;
    throw err;
  }
  return data;
}
export const get = (u) => api('GET', u);
export const post = (u, b) => api('POST', u, b ?? {});
export const put = (u, b) => api('PUT', u, b);
export const del = (u) => api('DELETE', u);

// ---------- feedback ----------
export function toast(msg, type = 'info') {
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = msg;
  document.getElementById('toasts').appendChild(el);
  setTimeout(() => el.remove(), type === 'error' ? 6000 : 3500);
}
export function showError(e) {
  const extra = e.data && Array.isArray(e.data.missing) && e.data.missing.length ? `: ${e.data.missing.join('; ')}` : '';
  toast(e.message + extra, 'error');
}

// Runs an async action with the button disabled; shows errors as toasts.
export async function busy(btn, fn) {
  const label = btn && btn.innerHTML;
  if (btn) { btn.disabled = true; btn.innerHTML = 'Working…'; }
  try { return await fn(); } catch (e) { showError(e); return undefined; } finally { if (btn && btn.isConnected) { btn.disabled = false; btn.innerHTML = label; } }
}

// Modal with a form. Resolves with the FormData-as-object on submit (onSubmit may throw to keep it open).
export function modal({ title, body, submitLabel = 'Save', danger = false, onSubmit, wide = false }) {
  return new Promise((resolve) => {
    const root = document.getElementById('modal-root');
    const bg = document.createElement('div');
    bg.className = 'modal-bg';
    bg.innerHTML = String(html`<form class="modal" style="${wide ? 'width:min(860px,100%)' : ''}"><h3>${title}</h3>${body}
      <div class="error-text" data-err></div>
      <div class="btn-row"><button type="button" class="btn ghost" data-cancel>Cancel</button>
      ${onSubmit !== null ? html`<button class="btn ${danger ? 'danger' : 'primary'}" type="submit">${submitLabel}</button>` : ''}</div></form>`);
    root.appendChild(bg);
    const form = bg.querySelector('form');
    const close = (v) => { bg.remove(); resolve(v); };
    bg.querySelector('[data-cancel]').onclick = () => close(null);
    bg.addEventListener('mousedown', (e) => { if (e.target === bg) close(null); });
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const data = formData(form);
      const btn = form.querySelector('[type=submit]');
      if (!onSubmit) return close(data);
      btn.disabled = true;
      try { close(await onSubmit(data, form)); } catch (err) {
        const extra = err.data && Array.isArray(err.data.missing) ? `: ${err.data.missing.join('; ')}` : '';
        form.querySelector('[data-err]').textContent = err.message + extra;
        btn.disabled = false;
      }
    });
    const first = form.querySelector('input,select,textarea');
    if (first) first.focus();
  });
}
export const confirmBox = (title, message, label = 'Confirm', danger = false) =>
  modal({ title, body: html`<p class="muted">${message}</p>`, submitLabel: label, danger, onSubmit: async () => true });

export function formData(form) {
  const out = {};
  for (const el of form.elements) {
    if (!el.name || el.disabled) continue;
    if (el.type === 'checkbox') out[el.name] = el.checked;
    else if (el.type === 'radio') { if (el.checked) out[el.name] = el.value; }
    else if (el.type !== 'file') out[el.name] = el.value;
  }
  return out;
}

// ---------- formatting ----------
export function taka(n) {
  if (n == null) return '';
  if (n >= 1e7) return `Tk ${(n / 1e7).toFixed(2).replace(/\.?0+$/, '')} crore`;
  if (n >= 1e5) return `Tk ${(n / 1e5).toFixed(2).replace(/\.?0+$/, '')} lakh`;
  return `Tk ${Number(n).toLocaleString('en-IN')}`;
}
export function date(s, withTime = false) {
  if (!s) return '';
  const d = new Date(/Z|[+-]\d\d:?\d\d$/.test(s) ? s : `${s.replace(' ', 'T')}Z`);
  return d.toLocaleString('en-GB', withTime ? { dateStyle: 'medium', timeStyle: 'short' } : { dateStyle: 'medium' });
}
export const bytes = (n) => (n > 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.ceil(n / 1024)} KB`);
export const label = (s) => String(s || '').replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase());

const STATUS = {
  // property
  draft: ['pending', 'Draft'], submitted: ['info', 'Submitted'], under_review: ['warn', 'Under review'],
  requires_correction: ['bad', 'Needs correction'], approved: ['ok', 'Verified'], rejected: ['bad', 'Rejected'],
  // document verification
  pending: ['pending', 'Pending review'], verified: ['ok', 'Verified'],
  // purchases
  unpaid: ['pending', 'Unpaid'], payment_pending: ['warn', 'Payment pending'], paid: ['info', 'Paid'], report_unlocked: ['ok', 'Report unlocked'], cancelled: ['pending', 'Cancelled'],
  // visits
  requested: ['warn', 'Requested'], declined: ['bad', 'Declined'], completed: ['ok', 'Completed'],
  // leads
  lead_received: ['warn', 'Lead received'], accepted: ['info', 'Accepted'], negotiation: ['info', 'Negotiation'],
  deal_in_progress: ['info', 'Deal in progress'], registration_completed: ['ok', 'Registration completed'], closed: ['ok', 'Closed'],
};
// Visits reuse status words that mean something else for a listing (e.g. "approved" = Verified listing),
// so they get their own labels.
const VISIT_STATUS = {
  requested: ['warn', 'Awaiting realtor'], approved: ['ok', 'Confirmed'], declined: ['bad', 'Declined'],
  completed: ['ok', 'Shown'], no_show: ['bad', 'No-show'], cancelled: ['pending', 'Cancelled'],
};
const TRANSCRIPTION = { pending: ['pending', 'Not transcribed'], in_progress: ['warn', 'Transcribing'], completed: ['ok', 'Transcribed'] };
const AI = { none: ['pending', 'No AI report'], generating: ['info', 'AI report generating…'], ready: ['ok', 'AI report ready'], failed: ['bad', 'AI report failed'] };
export const ROLE_LABELS = { admin: 'Admin', seller: 'Seller', buyer: 'Buyer', realtor: 'Realtor', advocate: 'Advocate', transcriber: 'Transcription team' };
export const roleLabel = (r) => ROLE_LABELS[r] || label(r);
export function transcriptionPill(status) {
  const [cls, text] = TRANSCRIPTION[status] || TRANSCRIPTION.pending;
  return html`<span class="pill ${cls}">${text}</span>`;
}
export function aiPill(status, source) {
  const [cls, text] = AI[status] || AI.none;
  return html`<span class="pill ${cls}">${text}${status === 'ready' && source === 'template' ? ' (without AI)' : ''}</span>`;
}
// Appointment times are always shown in Bangladesh time, whatever the viewer's computer is set to.
export function dhaka(iso, opts = { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) {
  if (!iso) return '';
  return new Date(iso).toLocaleString('en-GB', { timeZone: 'Asia/Dhaka', ...opts });
}
export const dhakaTime = (iso) => dhaka(iso, { hour: '2-digit', minute: '2-digit' });
export const dhakaDay = (iso) => dhaka(iso, { weekday: 'long', day: 'numeric', month: 'long' });
export function visitWhen(v) {
  return v.scheduled_at ? dhaka(v.scheduled_at) : `${v.preferred_date} ${v.preferred_time}`;
}
const OCR = { pending: ['pending', 'OCR queued'], processing: ['info', 'OCR running…'], completed: ['ok', 'OCR done'], failed: ['bad', 'OCR failed'] };
const PAY_METHODS = { bkash: 'bKash', nagad: 'Nagad', card: 'Card', bank_transfer: 'Bank transfer' };
// "House 12, Road 5" + area + city, without repeating area / city when the seller already typed them in the address.
export function fullAddress(p) {
  const addr = (p.address || '').trim();
  const lower = addr.toLowerCase();
  return [addr, ...[p.area, p.city].filter((x) => x && !lower.includes(String(x).toLowerCase()))].filter(Boolean).join(', ');
}
export const payMethod = (m) => PAY_METHODS[m] || label(m);
export const visitLabel = (status) => (VISIT_STATUS[status] || [null, label(status)])[1];
export function visitPill(status) {
  const [cls, text] = VISIT_STATUS[status] || ['pending', label(status)];
  return html`<span class="pill ${cls}">${text}</span>`;
}
export function pill(status, override) {
  const [cls, text] = STATUS[status] || ['pending', label(status)];
  return html`<span class="pill ${cls}">${override || text}</span>`;
}
export function ocrPill(job) {
  if (!job) return html`<span class="pill pending">No OCR</span>`;
  const [cls, text] = OCR[job.status] || ['pending', job.status];
  return html`<span class="pill ${cls}" title="${job.error_message || ''}">${text}${job.status === 'processing' && job.progress ? ` (${job.progress})` : ''}</span>`;
}
export function ring(score, size = 84) {
  if (score == null) return '';
  const c = score >= 75 ? 'var(--green)' : score >= 50 ? 'var(--amber)' : 'var(--red)';
  return html`<div class="ring" style="--p:${score};--c:${c};--s:${size}px" title="Trust Score"><span>${score}</span></div>`;
}
export const yesNo = (v) => (v == null ? '—' : v ? 'Yes' : 'No');
export const sqft = (n) => (n ? `${Number(n).toLocaleString()} sq ft` : '—');
export const typeIcon = (t) => ({ plot: '🌳', commercial: '🏢', house: '🏡', duplex: '🏘' }[t] || '🏠');
