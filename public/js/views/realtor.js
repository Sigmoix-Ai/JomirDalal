import { html, get, post, pill, visitLabel, fullAddress, taka, date, label, modal, toast } from '../ui.js';

const NEXT = [['negotiation', 'Negotiation'], ['deal_in_progress', 'Deal in progress (bayna)'], ['registration_completed', 'Registration completed'], ['closed', 'Closed'], ['cancelled', 'Cancelled']];
const FINAL = ['rejected', 'closed', 'cancelled'];

export async function render(el) {
  const load = async () => {
    const { leads } = await get('/api/realtor/leads');
    el.innerHTML = String(html`
      <div class="page-head"><div><div class="kicker">Realtor</div><h1>My leads</h1>
        <p class="lead">Pre-checked buyers for verified listings. Buyer contact details appear after you accept a lead.</p></div></div>
      ${leads.length ? leads.map((l) => html`
        <div class="card">
          <div style="display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap">
            <div><h3>${l.title}</h3><div class="small muted">${fullAddress(l)} · ${label(l.property_type)} · ${l.size_sqft} sft · ${taka(l.price)}${l.trust_score != null ? ` · Trust Score ${l.trust_score}` : ''}</div>
              <a class="small" href="#/property/${l.property_id}">View listing</a></div>
            <div>${pill(l.status)}</div>
          </div>
          <dl class="kv mt small"><dt>Buyer</dt><dd>${l.buyer_name}</dd>
            <dt>Contact</dt><dd>${l.buyer_phone || l.buyer_email ? `${l.buyer_phone || ''} ${l.buyer_email || ''}` : html`<span class="muted">Hidden until you accept</span>`}</dd>
            <dt>Owner</dt><dd>${l.seller_name}</dd>
            <dt>Owner contact</dt><dd>${l.seller_phone || l.seller_email ? `${l.seller_phone || ''} ${l.seller_email || ''}` : html`<span class="muted">Hidden until you accept</span>`}</dd>
            ${l.preferred_date ? html`<dt>Visit</dt><dd>${l.preferred_date} ${l.preferred_time} · ${visitLabel(l.visit_status)}</dd>` : ''}
            ${l.notes ? html`<dt>Notes</dt><dd>${l.notes}</dd>` : ''}</dl>
          <div class="btn-row mt">
            ${l.status === 'lead_received' ? html`<button class="btn primary sm" data-resp="${l.id}" data-accept="1">Accept lead</button><button class="btn ghost sm" data-resp="${l.id}" data-accept="0">Reject</button>` : ''}
            ${!FINAL.includes(l.status) && l.status !== 'lead_received' ? html`<button class="btn primary sm" data-status="${l.id}">Update deal progress</button>` : ''}
          </div>
          ${l.history.length ? html`<details class="mt"><summary class="small">Deal history (${l.history.length})</summary><ul class="timeline mt">${l.history.map((h) => html`<li>${label(h.to_status)} · ${h.by_name} · ${date(h.created_at, true)}${h.note ? html`<br><span class="muted">${h.note}</span>` : ''}</li>`)}</ul></details>` : ''}
        </div>`) : html`<div class="empty">No leads assigned yet. An admin assigns buyer visit requests to realtors.</div>`}`);

    el.querySelectorAll('[data-resp]').forEach((b) => { b.onclick = async () => {
      const accept = b.dataset.accept === '1';
      const ok = await modal({ title: accept ? 'Accept lead' : 'Reject lead', submitLabel: accept ? 'Accept' : 'Reject', danger: !accept,
        body: html`<div class="field"><label>Note (optional)</label><textarea name="note"></textarea></div>`,
        onSubmit: (v) => post(`/api/realtor/leads/${b.dataset.resp}/respond`, { accept, note: v.note }) });
      if (ok) { toast(accept ? 'Lead accepted' : 'Lead rejected', 'success'); load(); }
    }; });
    el.querySelectorAll('[data-status]').forEach((b) => { b.onclick = async () => {
      const ok = await modal({ title: 'Update deal progress', submitLabel: 'Update',
        body: html`<div class="field"><label>Stage</label><select name="status">${NEXT.map(([v, l]) => html`<option value="${v}">${l}</option>`)}</select></div>
          <div class="field"><label>Note</label><textarea name="note" placeholder="e.g. Bayna of Tk 10 lakh paid, registration on 12 Jan"></textarea></div>`,
        onSubmit: (v) => post(`/api/realtor/leads/${b.dataset.status}/status`, v) });
      if (ok) { toast('Deal updated', 'success'); load(); }
    }; });
  };
  await load();
}
