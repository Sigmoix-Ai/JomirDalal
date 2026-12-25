import { html, get, post, modal, toast, pill, visitPill, visitWhen, taka, date } from '../ui.js';

export async function render(el) {
  const load = async () => {
    const [{ properties }, { visits }, { requests }] = await Promise.all([get('/api/seller/properties'), get('/api/seller/visits'), get('/api/seller/reverification-requests')]);
    const open = requests.filter((q) => q.status === 'open').length;
    el.innerHTML = String(html`
      <div class="page-head"><div><div class="kicker">Seller / developer</div><h1>My listings</h1></div><a class="btn primary" href="#/seller/new">+ New listing</a></div>
      ${properties.length ? html`<div class="table-wrap"><table><thead><tr><th>Listing</th><th>Price</th><th>Documents</th><th>Status</th><th>Updated</th><th></th></tr></thead><tbody>
      ${properties.map((p) => {
        const d = p.documents;
        const pct = d.required_total ? Math.round((d.required_uploaded / d.required_total) * 100) : 100;
        return html`<tr><td><b>${p.title}</b><div class="tiny muted">${p.area}</div></td><td>${taka(p.price)}</td>
          <td style="min-width:170px"><div class="progress"><div style="width:${pct}%"></div></div>
            <div class="tiny muted">${d.required_uploaded}/${d.required_total} required uploaded · ${d.verified_total} verified</div></td>
          <td>${pill(p.status)} ${p.is_published ? html`<span class="pill ok">Live</span>` : ''}</td><td class="small">${date(p.updated_at)}</td>
          <td><a class="btn ${['draft', 'requires_correction'].includes(p.status) ? 'primary' : 'ghost'} sm" href="#/seller/property/${p.id}">${['draft', 'requires_correction'].includes(p.status) ? 'Continue' : 'View'}</a></td></tr>`;
      })}</tbody></table></div>`
      : html`<div class="empty">You have no listings yet. <a href="#/seller/new">Create your first listing</a> — you'll be guided through the documents needed.</div>`}

      <h2 class="mt2" id="requests">Re-verification requests from buyers ${open ? html`<span class="pill warn">${open} open</span>` : ''}</h2>
      <p class="small muted mb">A buyer looking at your papers asked for them to be verified again. Have them checked (or upload a clearer copy), then answer the buyer.</p>
      ${requests.length ? html`<div class="table-wrap"><table><thead><tr><th>Asked</th><th>Listing</th><th>Buyer</th><th>Paper</th><th>Reason</th><th>Status</th><th></th></tr></thead><tbody>
        ${requests.map((q) => html`<tr><td class="small">${date(q.created_at, true)}</td><td>${q.property_title}<div class="tiny muted">${q.area}</div></td>
          <td><b>${q.buyer_name}</b></td><td>${q.document_type_name || 'All papers'}</td><td class="small">${q.message}
            ${q.seller_response ? html`<div class="tiny muted mt">Your answer: ${q.seller_response}</div>` : ''}</td>
          <td>${q.status === 'open' ? html`<span class="pill warn">Open</span>` : html`<span class="pill ok">Answered</span>`}</td>
          <td>${q.status === 'open' ? html`<button class="btn primary sm" data-answer="${q.id}">Answer</button>` : ''}</td></tr>`)}
      </tbody></table></div>` : html`<div class="empty">No buyer has asked for re-verification.</div>`}

      <h2 class="mt2">Appointments booked on your listings</h2>
      <p class="small muted mb">Buyers book a realtor's free time; the realtor confirms and shows the flat. The realtor gets your contact details once they confirm.</p>
      ${visits.length ? html`<div class="table-wrap"><table><thead><tr><th>Property</th><th>Buyer</th><th>When (Bangladesh time)</th><th>Realtor</th><th>Status</th></tr></thead><tbody>
        ${visits.map((v) => html`<tr><td>${v.title}</td><td>${v.buyer_name}<div class="tiny muted">Contact via the realtor</div></td><td>${visitWhen(v)}</td>
          <td>${v.realtor_name || '—'}</td><td>${visitPill(v.status)}</td></tr>`)}
      </tbody></table></div>` : html`<div class="empty">No appointments yet.</div>`}`);

    el.querySelectorAll('[data-answer]').forEach((b) => { b.onclick = async () => {
      const q = requests.find((x) => x.id === Number(b.dataset.answer));
      const ok = await modal({
        title: `Answer ${q.buyer_name}`, submitLabel: 'Send answer',
        body: html`<p class="small mb"><b>${q.document_type_name || 'All papers'}</b> · ${q.property_title}</p>
          <p class="small muted mb">“${q.message}”</p>
          <div class="field"><label for="ans">Your answer (the buyer sees it on the documents page)</label>
            <textarea id="ans" name="response" maxlength="2000" required placeholder="For example: we asked the advocate to check the khatian again; a clearer copy is uploaded"></textarea></div>`,
        onSubmit: (v) => post(`/api/reverification-requests/${q.id}/respond`, v),
      });
      if (ok) { toast('Answer sent to the buyer.', 'success'); await load(); }
    }; });
  };
  await load();
}
