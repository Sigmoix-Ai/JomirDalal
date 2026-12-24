import { html, get, put, pill, visitPill, taka, date, modal, toast } from '../ui.js';

export async function render(el) {
  const load = async () => {
    const [{ properties }, { visits }] = await Promise.all([get('/api/seller/properties'), get('/api/seller/visits')]);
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

      <h2 class="mt2">Visit requests from buyers</h2>
      ${visits.length ? html`<div class="table-wrap"><table><thead><tr><th>Property</th><th>Buyer</th><th>When</th><th>Message</th><th>Status</th><th></th></tr></thead><tbody>
        ${visits.map((v) => html`<tr><td>${v.title}</td><td>${v.buyer_name}<div class="tiny muted">Phone hidden until a realtor is assigned</div></td><td>${v.preferred_date} ${v.preferred_time}</td>
          <td class="small">${v.message || ''}</td><td>${visitPill(v.status)}</td>
          <td class="btn-row">${v.status === 'requested' ? html`<button class="btn primary sm" data-v="${v.id}" data-s="approved">Accept</button><button class="btn ghost sm" data-v="${v.id}" data-s="declined">Decline</button>` : ''}
            ${v.status === 'approved' ? html`<button class="btn ghost sm" data-v="${v.id}" data-s="completed">Mark shown</button>` : ''}</td></tr>`)}
      </tbody></table></div>` : html`<div class="empty">No visit requests yet.</div>`}`);

    el.querySelectorAll('[data-v]').forEach((b) => { b.onclick = async () => {
      const ok = await modal({
        title: `${b.textContent} visit`, submitLabel: b.textContent,
        body: html`<div class="field"><label>Note to buyer (optional)</label><textarea name="response_note" maxlength="1000"></textarea></div>`,
        onSubmit: (v) => put(`/api/visits/${b.dataset.v}`, { status: b.dataset.s, response_note: v.response_note }),
      });
      if (ok) { toast('Visit updated', 'success'); load(); }
    }; });
  };
  await load();
}
