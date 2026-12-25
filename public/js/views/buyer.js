import { html, get, post, pill, visitPill, visitWhen, payMethod, taka, date, busy, toast, confirmBox } from '../ui.js';

export async function render(el) {
  const load = async () => {
    const [{ purchases }, { visits }] = await Promise.all([get('/api/buyer/purchases'), get('/api/buyer/visits')]);
    el.innerHTML = String(html`
      <div class="page-head"><div><div class="kicker">Buyer</div><h1>My reports & appointments</h1></div><a class="btn primary" href="#/">Browse verified flats</a></div>
      <h2>Appointments</h2>
      ${visits.length ? html`<div class="table-wrap"><table><thead><tr><th>Property</th><th>When (Bangladesh time)</th><th>Realtor</th><th>Status</th><th>Note</th><th></th></tr></thead><tbody>
        ${visits.map((v) => html`<tr><td><a href="#/property/${v.property_id}">${v.title}</a><div class="tiny muted">${v.area}</div></td><td>${visitWhen(v)}</td>
          <td>${v.realtor_name || '—'}</td><td>${visitPill(v.status)}</td><td class="small">${v.response_note || ''}</td>
          <td>${['requested', 'approved'].includes(v.status) ? html`<button class="btn ghost sm" data-cancel="${v.id}">Cancel</button>` : ''}</td></tr>`)}
      </tbody></table></div>` : html`<div class="empty">No appointments yet. Open a flat and choose “Book an appointment”.</div>`}
      <h2 class="mt2">Unlocked reports</h2>
      ${purchases.length ? html`<div class="table-wrap"><table><thead><tr><th>Property</th><th>Amount</th><th>Payment</th><th>Updated</th><th></th></tr></thead><tbody>
        ${purchases.map((p) => html`<tr><td><a href="#/property/${p.property_id}">${p.title}</a><div class="tiny muted">${p.area}</div></td><td>${taka(p.amount)}</td>
          <td>${pill(p.status)}${p.transaction_ref ? html`<div class="tiny muted">${payMethod(p.payment_method)} · ${p.transaction_ref}</div>` : ''}</td><td class="small">${date(p.updated_at, true)}</td>
          <td>${p.status === 'report_unlocked' ? html`<div class="btn-row"><a class="btn primary sm" href="#/report/${p.property_id}">AI report</a><a class="btn ghost sm" href="#/property/${p.property_id}/documents">Documents</a></div>`
            : p.status === 'unpaid' ? html`<a class="btn gold sm" href="#/report/${p.property_id}">Pay now</a>` : ''}</td></tr>`)}
      </tbody></table></div>` : html`<div class="empty">You haven't unlocked any reports yet.</div>`}`);
    el.querySelectorAll('[data-cancel]').forEach((b) => { b.onclick = async () => {
      if (!(await confirmBox('Cancel appointment?', 'The realtor will see that you cancelled, and the time becomes free again.', 'Cancel appointment', true))) return;
      await busy(b, () => post(`/api/visits/${b.dataset.cancel}/cancel`)); toast('Appointment cancelled'); load();
    }; });
  };
  await load();
}
