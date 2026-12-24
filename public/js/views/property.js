import { html, get, post, taka, ring, pill, visitPill, fullAddress, label, date, modal, busy, toast, typeIcon } from '../ui.js';

export async function render(el, { id }, { state }) {
  const load = async () => {
    const [d, rep] = await Promise.all([get(`/api/properties/${id}`), get(`/api/properties/${id}/report`).catch(() => null)]);
    const p = d.property;
    const user = state.user;
    const isBuyer = user && user.role === 'buyer';
    const purchase = d.purchase;

    el.innerHTML = String(html`
      <a href="#/" class="small">← All listings</a>
      ${!p.is_published ? html`<div class="notice warn mt">This listing is not public. You can see it because you own it or are on the JomirDalal team.</div>` : ''}
      <div class="page-head mt">
        <div><div class="kicker">${label(p.property_type)} · ${p.area}</div><h1>${p.title}</h1>
          <div class="muted">${fullAddress(p)}</div></div>
        <div style="text-align:right"><div class="price" style="font-size:28px">${taka(p.price)}</div>
          ${p.status === 'approved' ? html`<span class="pill ok">✓ Documents verified by trust team</span>` : pill(p.status)}</div>
      </div>

      ${d.images.length ? html`<div class="gallery"><img src="${d.images[0].url}" alt="">
        <div class="side">${d.images.slice(1, 3).map((i) => html`<img src="${i.url}" alt="">`)}</div></div>` : html`<div class="listing"><div class="img" style="height:220px">${typeIcon(p.property_type)}</div></div>`}

      <div class="grid g2 mt2" style="grid-template-columns:1.4fr 1fr">
        <div>
          <div class="card">
            <h3>Property details</h3>
            <dl class="kv mt">
              <dt>Type</dt><dd>${label(p.property_type)}</dd>
              <dt>Size</dt><dd>${p.size_sqft ? `${p.size_sqft.toLocaleString()} sft` : '—'}</dd>
              ${p.bedrooms != null ? html`<dt>Bedrooms</dt><dd>${p.bedrooms}</dd>` : ''}
              ${p.bathrooms != null ? html`<dt>Bathrooms</dt><dd>${p.bathrooms}</dd>` : ''}
              ${p.floor != null ? html`<dt>Floor</dt><dd>${p.floor}</dd>` : ''}
              <dt>Verified on</dt><dd>${date(p.decided_at) || '—'}</dd>
            </dl>
            ${p.description ? html`<p class="mt" style="white-space:pre-wrap">${p.description}</p>` : ''}
          </div>
          <div class="card">
            <h3>Document checks</h3>
            <p class="small muted">Each document was reviewed manually by the trust team at the issuing office's records.</p>
            <div class="mt">${d.verification.length ? d.verification.map((v) => html`
              <div class="row"><span>${v.document} <span class="tiny muted">${v.category || ''}${v.required ? '' : ' · optional'}</span></span>${pill(v.status)}</div>`)
              : html`<p class="muted small">No documents yet.</p>`}</div>
          </div>
        </div>
        <div>
          <div class="card" style="display:flex;gap:16px;align-items:center">
            ${ring(p.trust_score)}
            <div><h3>Trust Score</h3><p class="small muted">Based on the trust team's document review and findings. Not a legal guarantee.</p></div>
          </div>
          <div class="card">
            <div class="kicker">Dolil Report</div>
            <h3>Plain-language document report</h3>
            ${rep ? html`
              <p class="small muted mt">Includes: ${rep.documents.length} checked documents, the key details read from each verified document, and ${d.findings_count} recorded finding(s).</p>
              ${Object.keys(rep.finding_counts).length ? html`<div class="btn-row mt">${Object.entries(rep.finding_counts).map(([k, n]) => html`<span class="pill ${k === 'critical' ? 'bad' : k === 'warning' ? 'warn' : k === 'ok' ? 'ok' : 'info'}">${n} ${k}</span>`)}</div>` : ''}
              <div class="mt">${reportAction(rep, purchase, user, id)}</div>` : html`<p class="small muted">Report not available yet.</p>`}
          </div>
          ${isBuyer && p.is_published ? html`
          <div class="card">
            <h3>Visit this property</h3>
            ${d.visits.length ? html`<div class="mt">${d.visits.map((v) => html`<div class="row"><span>${v.preferred_date} ${v.preferred_time}${v.response_note ? html`<br><span class="tiny muted">${v.response_note}</span>` : ''}</span>${visitPill(v.status)}</div>`)}</div>` : html`<p class="small muted">Book a visit; your phone number stays private.</p>`}
            <button class="btn ghost mt" id="visit">Request a visit</button>
          </div>` : ''}
          ${!user && p.is_published ? html`<div class="card"><p class="small">Log in as a buyer to unlock the full report or book a visit.</p><a class="btn primary mt" href="#/login?next=${encodeURIComponent(`#/property/${id}`)}">Log in</a></div>` : ''}
        </div>
      </div>`);

    bind(el, id, purchase, load, rep);
  };
  await load();
}

function reportAction(rep, purchase, user, id) {
  if (rep.unlocked) return html`<a class="btn primary" href="#/report/${id}">Open full report</a>`;
  if (!user || user.role !== 'buyer') return html`<a class="btn ghost" href="#/report/${id}">Preview report</a>`;
  const preview = html`<a class="btn ghost" href="#/report/${id}">Preview</a>`;
  if (!purchase) return html`<div class="btn-row"><button class="btn gold" id="buy">Unlock for ${taka(rep.price)}</button>${preview}</div>`;
  if (purchase.status === 'unpaid') return html`<div class="btn-row"><button class="btn gold" id="pay">Pay ${taka(purchase.amount)}</button>${preview}</div><p class="tiny muted mt">Status: ${pill('unpaid')}</p>`;
  return html`<div class="btn-row">${pill(purchase.status)}${preview}</div><p class="tiny muted mt">We are confirming your payment. The full report unlocks as soon as it is confirmed.</p>`;
}

function payModal(purchase, instructions) {
  return modal({
    title: `Pay ${taka(purchase.amount)} for the Dolil Report`,
    body: html`${instructions
    ? html`<div class="notice info small mb"><b>How to pay ${taka(purchase.amount)}:</b><div style="white-space:pre-line">${instructions}</div></div>`
    : html`<div class="notice warn small mb">Payment details are not set up yet. Please contact JomirDalal before paying.</div>`}
      <p class="small muted mb">After paying, enter the transaction ID from your receipt. A JomirDalal admin checks it and unlocks your report.</p>
      <div class="field"><label>Method</label><select name="payment_method"><option value="bkash">bKash</option><option value="nagad">Nagad</option><option value="card">Card</option><option value="bank_transfer">Bank transfer</option></select></div>
      <div class="field"><label>Transaction ID</label><input name="transaction_ref" required maxlength="100" placeholder="e.g. 9FX7Q2K1LM"></div>`,
    submitLabel: 'Submit payment',
    onSubmit: (v) => post(`/api/purchases/${purchase.id}/pay`, v),
  });
}

function bind(el, id, purchase, reload, rep) {
  const instructions = rep && rep.payment_instructions;
  const buy = el.querySelector('#buy');
  if (buy) buy.onclick = () => busy(buy, async () => {
    const { purchase: pu } = await post(`/api/properties/${id}/report/purchase`);
    if (await payModal(pu, instructions)) toast('Payment submitted. We will unlock the report once it is confirmed.', 'success');
    await reload();
  });
  const pay = el.querySelector('#pay');
  if (pay) pay.onclick = async () => { if (await payModal(purchase, instructions)) { toast('Payment submitted', 'success'); await reload(); } };
  const visit = el.querySelector('#visit');
  if (visit) visit.onclick = async () => {
    const today = new Date().toISOString().slice(0, 10);
    const ok = await modal({
      title: 'Request a visit',
      body: html`<div class="form-grid"><div class="field"><label>Preferred date</label><input type="date" name="preferred_date" min="${today}" required></div>
        <div class="field"><label>Preferred time</label><input type="time" name="preferred_time" required value="11:00"></div></div>
        <div class="field"><label>Message (optional)</label><textarea name="message" maxlength="1000" placeholder="Anything the owner should know"></textarea></div>`,
      submitLabel: 'Send request',
      onSubmit: (v) => post(`/api/properties/${id}/visits`, v),
    });
    if (ok) { toast('Visit requested. You will see the status here and in “My reports & visits”.', 'success'); await reload(); }
  };
}
