import { html, get, pill, aiPill, taka, date } from '../ui.js';

const TABS = [['open', 'Open queue'], ['submitted', 'New'], ['under_review', 'Under review'], ['requires_correction', 'Waiting for seller'], ['approved', 'Approved'], ['rejected', 'Rejected'], ['requests', 'Buyer requests']];

export async function render(el, _p, { query }) {
  const status = query.get('status') || 'open';
  const { properties } = await get(`/api/advocate/properties?status=${status}`);
  el.innerHTML = String(html`
    <div class="page-head"><div><div class="kicker">Advocate</div><h1>Verification queue</h1>
      <p class="lead">Open a listing to check each paper, upload its notarized copy, record findings and decide. The transcription team works on the same papers in parallel.</p></div></div>
    <div class="tabs">${TABS.map(([k, l]) => html`<a href="#/advocate?status=${k}" class="${status === k ? 'active' : ''}">${l}</a>`)}</div>
    ${properties.length ? html`<div class="table-wrap"><table><thead><tr><th>Listing</th><th>Seller</th><th>Required papers</th><th>Notarized</th><th>OCR</th><th>AI report</th><th>Buyer requests</th><th>Status</th><th>Submitted</th><th></th></tr></thead><tbody>
      ${properties.map((p) => html`<tr>
        <td><b>${p.title}</b><div class="tiny muted">${p.area} · ${taka(p.price)}</div></td><td class="small">${p.seller_name}</td>
        <td class="small">${p.documents.required_verified}/${p.documents.required_total} verified<br><span class="muted">${p.documents.required_transcribed}/${p.documents.required_total} transcribed</span>
          ${p.documents.missing_required.length ? html`<br><span class="pill warn">${p.documents.missing_required.length} missing</span>` : ''}</td>
        <td class="small">${p.documents.notarized_total}/${p.documents.uploaded_total}</td>
        <td>${p.ocr.failed ? html`<span class="pill bad">${p.ocr.failed} failed</span>` : ''} ${p.ocr.pending ? html`<span class="pill info">${p.ocr.pending} running</span>` : ''}${!p.ocr.failed && !p.ocr.pending ? html`<span class="pill ok">Done</span>` : ''}</td>
        <td>${aiPill(p.ai_status || 'none')}</td>
        <td>${p.open_requests ? html`<span class="pill warn">↻ ${p.open_requests} open</span>` : html`<span class="tiny muted">—</span>`}</td>
        <td>${pill(p.status)}</td><td class="small">${date(p.submitted_at)}</td>
        <td><a class="btn primary sm" href="#/advocate/property/${p.id}">Review</a></td></tr>`)}
    </tbody></table></div>` : html`<div class="empty">Nothing here right now.</div>`}`);
}
