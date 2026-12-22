import { html, get, post, pill, visitPill, payMethod, taka, date, busy, toast, confirmBox } from '../ui.js';

export async function render(el) {
  const load = async () => {
    const [{ purchases }, { visits }] = await Promise.all([get('/api/buyer/purchases'), get('/api/buyer/visits')]);
    el.innerHTML = String(html`
      <div class="page-head"><div><div class="kicker">Buyer</div><h1>My reports & visits</h1></div><a class="btn primary" href="#/">Browse verified flats</a></div>
      <h2>Dolil Reports</h2>
      ${purchases.length ? html`<div class="table-wrap"><table><thead><tr><th>Property</th><th>Amount</th><th>Payment</th><th>Updated</th><th></th></tr></thead><tbody>
        ${purchases.map((p) => html`<tr><td><a href="#/property/${p.property_id}">${p.title}</a><div class="tiny muted">${p.area}</div></td><td>${taka(p.amount)}</td>
          <td>${pill(p.status)}${p.transaction_ref ? html`<div class="tiny muted">${payMethod(p.payment_method)} · ${p.transaction_ref}</div>` : ''}</td><td class="small">${date(p.updated_at, true)}</td>
          <td>${p.status === 'report_unlocked' ? html`<a class="btn primary sm" href="#/report/${p.property_id}">Open report</a>` : p.status === 'unpaid' ? html`<a class="btn gold sm" href="#/property/${p.property_id}">Pay now</a>` : ''}</td></tr>`)}
      </tbody></table></div>` : html`<div class="empty">You haven't requested any reports yet.</div>`}
      <h2 class="mt2">Visit requests</h2>
      ${visits.length ? html`<div class="table-wrap"><table><thead><tr><th>Property</th><th>When</th><th>Status</th><th>Reply</th><th></th></tr></thead><tbody>
        ${visits.map((v) => html`<tr><td><a href="#/property/${v.property_id}">${v.title}</a></td><td>${v.preferred_date} ${v.preferred_time}</td><td>${visitPill(v.status)}</td>
          <td class="small">${v.response_note || ''}</td><td>${['requested', 'approved'].includes(v.status) ? html`<button class="btn ghost sm" data-cancel="${v.id}">Cancel</button>` : ''}</td></tr>`)}
      </tbody></table></div>` : html`<div class="empty">No visit requests yet.</div>`}`);
    el.querySelectorAll('[data-cancel]').forEach((b) => { b.onclick = async () => {
      if (!(await confirmBox('Cancel visit?', 'The owner will see that you cancelled.', 'Cancel visit', true))) return;
      await busy(b, () => post(`/api/visits/${b.dataset.cancel}/cancel`)); toast('Visit cancelled'); load();
    }; });
  };
  await load();
}
