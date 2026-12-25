// Realtor: profile (photo, bio, weekly hours, appointment length), appointments and deals.
import { html, get, post, put, pill, visitPill, visitWhen, dhaka, fullAddress, taka, date, label, modal, busy, toast, showError } from '../ui.js';

const NEXT = [['negotiation', 'Negotiation'], ['deal_in_progress', 'Deal in progress (bayna)'], ['registration_completed', 'Registration completed'], ['closed', 'Closed (sold)'], ['cancelled', 'Cancelled']];
const FINAL = ['rejected', 'closed', 'cancelled'];
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const ORDER = [6, 0, 1, 2, 3, 4, 5]; // Bangladesh week starts on Saturday

const windowRow = (w = { day: 6, start: '10:00', end: '13:00' }) => html`<div class="win" data-win>
  <select data-f="day" aria-label="Day">${ORDER.map((d) => html`<option value="${d}" ${w.day === d ? 'selected' : ''}>${DAYS[d]}</option>`)}</select>
  <input type="time" data-f="start" value="${w.start}" aria-label="From"> <span class="muted">to</span> <input type="time" data-f="end" value="${w.end}" aria-label="To">
  <button type="button" class="btn ghost sm" data-rm>✕</button></div>`;

export async function render(el) {
  const load = async () => {
    const [{ profile, card, preview_slots: preview }, { appointments }, { leads }] = await Promise.all([
      get('/api/realtor/profile'), get('/api/realtor/appointments'), get('/api/realtor/leads')]);
    const upcoming = appointments.filter((a) => ['requested', 'approved'].includes(a.status));
    const past = appointments.filter((a) => !['requested', 'approved'].includes(a.status));
    const sortedWins = [...profile.availability].sort((a, b) => ORDER.indexOf(a.day) - ORDER.indexOf(b.day) || a.start.localeCompare(b.start));

    el.innerHTML = String(html`
      <div class="page-head"><div><div class="kicker">Realtor</div><h1>My appointments</h1>
        <p class="lead">Buyers book your free times from a flat's page. Confirm each booking, show the flat, then mark it shown.</p></div>
        <div class="scorebox"><div><b>${card ? card.showings : 0}</b><span>showed</span></div><div><b>${card ? card.sales : 0}</b><span>sold</span></div></div></div>

      <h2>Upcoming</h2>
      ${upcoming.length ? upcoming.map((a) => apptCard(a)) : html`<div class="empty">No upcoming appointments.</div>`}

      <div class="grid g2 mt2">
        <form class="card" id="prof">
          <h3>Your public profile</h3>
          <p class="small muted">Buyers see your photo, name, about text, your showed / sold scores and your free times.</p>
          <div style="display:flex;gap:14px;align-items:center" class="mt">
            ${profile.has_photo ? html`<img class="avatar-lg" src="/api/realtors/${card ? card.id : ''}/photo?v=${Date.now()}" alt="">` : html`<span class="avatar avatar-lg">?</span>`}
            <label class="btn ghost sm upload-btn">${profile.has_photo ? 'Change photo' : 'Add photo'}<input type="file" id="photo" accept=".jpg,.jpeg,.png,image/jpeg,image/png"></label>
          </div>
          <div class="field mt"><label for="bio">About you</label><textarea id="bio" name="bio" maxlength="1000" placeholder="Areas you cover, languages, experience">${profile.bio || ''}</textarea></div>
          <h4 class="mt">Weekly hours <span class="hint">(Bangladesh time)</span></h4>
          <div id="wins" class="mt">${sortedWins.map((w) => windowRow(w))}</div>
          <button type="button" class="btn ghost sm" id="addwin">+ Add time window</button>
          <div class="form-grid mt">
            <div class="field"><label for="slot">Appointment length</label><select id="slot" name="slot_minutes">${[30, 45, 60, 90, 120].map((m) => html`<option value="${m}" ${profile.slot_minutes === m ? 'selected' : ''}>${m} minutes</option>`)}</select></div>
          </div>
          <label class="check"><input type="checkbox" name="is_listed" ${profile.is_listed ? 'checked' : ''}> Take new bookings</label>
          <div class="btn-row mt"><button class="btn primary">Save profile</button></div>
          ${preview.length ? html`<p class="tiny muted mt">Next free times buyers will see: ${preview.slice(0, 6).map((s) => dhaka(s)).join(' · ')}</p>` : html`<p class="tiny muted mt">Add weekly hours so buyers can book you.</p>`}
        </form>
        <div class="card">
          <h3>Deals</h3>
          <p class="small muted">A deal starts when you confirm an appointment. Moving a deal to “Closed” adds one to your sold score.</p>
          ${leads.length ? leads.map((l) => html`<div class="deal">
            <div style="display:flex;justify-content:space-between;gap:10px"><div><b>${l.title}</b><div class="tiny muted">${fullAddress(l)} · ${taka(l.price)}</div></div>${pill(l.status)}</div>
            <div class="small mt">Buyer: ${l.buyer_name}${l.buyer_phone ? ` · ${l.buyer_phone}` : ''} · Owner: ${l.seller_name}${l.seller_phone ? ` · ${l.seller_phone}` : ''}</div>
            ${l.status === 'lead_received' ? html`<div class="btn-row mt"><button class="btn primary sm" data-resp="${l.id}" data-accept="1">Accept lead</button><button class="btn ghost sm" data-resp="${l.id}" data-accept="0">Reject</button></div>` : ''}
            ${!FINAL.includes(l.status) && l.status !== 'lead_received' ? html`<button class="btn ghost sm mt" data-status="${l.id}">Update deal</button>` : ''}
            ${l.history.length ? html`<details class="mt"><summary class="small">History (${l.history.length})</summary><ul class="timeline mt">${l.history.map((h) => html`<li>${label(h.to_status)} · ${h.by_name} · ${date(h.created_at, true)}${h.note ? html`<br><span class="muted">${h.note}</span>` : ''}</li>`)}</ul></details>` : ''}
          </div>`) : html`<p class="small muted mt">No deals yet.</p>`}
        </div>
      </div>

      ${past.length ? html`<h2 class="mt2">Past appointments</h2><div class="table-wrap"><table><thead><tr><th>When</th><th>Property</th><th>Buyer</th><th>Status</th></tr></thead><tbody>
        ${past.map((a) => html`<tr><td class="small">${visitWhen(a)}</td><td class="small">${a.title}</td><td class="small">${a.buyer_name}</td><td>${visitPill(a.status)}</td></tr>`)}</tbody></table></div>` : ''}`);

    // appointments
    el.querySelectorAll('[data-appt]').forEach((b) => { b.onclick = async () => {
      const s = b.dataset.s;
      const ok = await modal({ title: b.textContent.trim(), submitLabel: b.textContent.trim(), danger: s === 'declined' || s === 'no_show',
        body: html`<div class="field"><label for="rn">Note to the buyer (optional)</label><textarea id="rn" name="response_note" maxlength="1000"></textarea></div>`,
        onSubmit: (v) => put(`/api/visits/${b.dataset.appt}`, { status: s, response_note: v.response_note }) });
      if (ok) { toast('Appointment updated', 'success'); load(); }
    }; });
    // profile
    const wins = el.querySelector('#wins');
    const bindRm = () => wins.querySelectorAll('[data-rm]').forEach((x) => { x.onclick = () => x.closest('[data-win]').remove(); });
    bindRm();
    el.querySelector('#addwin').onclick = () => { wins.insertAdjacentHTML('beforeend', String(windowRow())); bindRm(); };
    const form = el.querySelector('#prof');
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const availability = [...wins.querySelectorAll('[data-win]')].map((w) => ({
        day: Number(w.querySelector('[data-f=day]').value), start: w.querySelector('[data-f=start]').value, end: w.querySelector('[data-f=end]').value,
      }));
      busy(form.querySelector('button.primary'), async () => {
        await put('/api/realtor/profile', { bio: form.bio.value, slot_minutes: Number(form.slot_minutes.value), is_listed: form.is_listed.checked, availability });
        toast('Profile saved', 'success'); load();
      });
    });
    const photo = el.querySelector('#photo');
    photo.onchange = async () => {
      const fd = new FormData(); fd.append('photo', photo.files[0]);
      try { await post('/api/realtor/profile/photo', fd); toast('Photo saved', 'success'); } catch (e) { showError(e); }
      load();
    };
    // deals
    el.querySelectorAll('[data-resp]').forEach((b) => { b.onclick = () => busy(b, async () => {
      await post(`/api/realtor/leads/${b.dataset.resp}/respond`, { accept: b.dataset.accept === '1' }); load();
    }); });
    el.querySelectorAll('[data-status]').forEach((b) => { b.onclick = async () => {
      const ok = await modal({ title: 'Update deal', submitLabel: 'Update',
        body: html`<div class="field"><label for="st">Stage</label><select id="st" name="status">${NEXT.map(([v, l]) => html`<option value="${v}">${l}</option>`)}</select></div>
          <div class="field"><label for="sn">Note</label><textarea id="sn" name="note" placeholder="e.g. Bayna of Tk 10 lakh paid, registration on 12 Jan"></textarea></div>`,
        onSubmit: (v) => post(`/api/realtor/leads/${b.dataset.status}/status`, v) });
      if (ok) { toast('Deal updated', 'success'); load(); }
    }; });
  };
  await load();
}

function apptCard(a) {
  const started = a.scheduled_at && new Date(a.scheduled_at) <= new Date();
  return html`<div class="card appt">
    <div style="display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap">
      <div><div class="kicker">${visitWhen(a)} · ${a.duration_minutes || 60} min</div><h3>${a.title}</h3><div class="small muted">${fullAddress(a)}</div>
        <a class="small" href="#/property/${a.property_id}">View listing</a></div>
      <div>${visitPill(a.status)}</div></div>
    <dl class="kv mt small"><dt>Buyer</dt><dd>${a.buyer_name}${a.buyer_phone || a.buyer_email ? ` · ${a.buyer_phone || ''} ${a.buyer_email || ''}` : html` <span class="muted">(contact shown after you confirm)</span>`}</dd>
      <dt>Owner</dt><dd>${a.seller_name}${a.seller_phone || a.seller_email ? ` · ${a.seller_phone || ''} ${a.seller_email || ''}` : ''}</dd>
      ${a.message ? html`<dt>Message</dt><dd>${a.message}</dd>` : ''}</dl>
    <div class="btn-row mt">
      ${a.status === 'requested' ? html`<button class="btn primary sm" data-appt="${a.id}" data-s="approved">Confirm</button><button class="btn ghost sm" data-appt="${a.id}" data-s="declined">Decline</button>` : ''}
      ${a.status === 'approved' ? (started ? html`<button class="btn primary sm" data-appt="${a.id}" data-s="completed">Mark shown</button><button class="btn ghost sm" data-appt="${a.id}" data-s="no_show">Buyer didn't come</button>`
        : html`<span class="tiny muted">After the visit you can mark it shown.</span><button class="btn ghost sm" data-appt="${a.id}" data-s="declined">Cancel appointment</button>`) : ''}
    </div></div>`;
}
