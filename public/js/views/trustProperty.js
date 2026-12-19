import { html, get, post, del, pill, ocrPill, taka, date, label, modal, busy, toast, confirmBox } from '../ui.js';

const SEV = { critical: 'bad', warning: 'warn', ok: 'ok', info: 'info' };

export async function render(el, { id }, { state }) {
  const isTrust = state.user.role === 'trust';
  let timer = null;
  const load = async () => {
    const d = await get(`/api/trust/properties/${id}`);
    const p = d.property;
    const active = ['submitted', 'under_review'].includes(p.status);
    const s = d.checklist.summary;
    const allItems = [...d.checklist.items, ...d.checklist.retired];
    const docTypes = d.checklist.items.map((i) => i.type);

    el.innerHTML = String(html`
      <a href="#/trust" class="small">← Queue</a>
      <div class="page-head mt">
        <div><div class="kicker">Listing #${p.id} · ${label(p.property_type)}</div><h1>${p.title}</h1>
          <div class="muted">${[p.address, p.area, p.city].filter(Boolean).join(', ')} · ${p.size_sqft} sft · ${taka(p.price)}</div>
          <div class="btn-row mt">${pill(p.status)} ${p.is_published ? html`<span class="pill ok">Published</span>` : ''} ${p.trust_score != null ? html`<span class="pill info">Trust Score ${p.trust_score}</span>` : ''}</div></div>
        ${isTrust && active ? html`<div class="btn-row">
          ${p.status === 'submitted' ? html`<button class="btn ghost" id="start">Start review</button>` : ''}
          <button class="btn warn" id="correct">Request correction</button>
          <button class="btn danger" id="reject">Reject listing</button>
          <button class="btn primary" id="approve">Approve & publish</button></div>` : ''}
      </div>
      ${!isTrust ? html`<div class="notice info">Read-only view. Verification decisions are made by trust team accounts.</div>` : ''}

      <div class="grid" style="grid-template-columns:1.6fr 1fr">
        <div>
          <div class="card">
            <div style="display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap"><h3>Documents</h3>
              <span class="small muted">${s.required_verified}/${s.required_total} required verified · ${s.uploaded_total} uploaded</span></div>
            ${s.missing_required.length ? html`<div class="notice warn mt small">Missing required: <b>${s.missing_required.join(', ')}</b></div>` : ''}
            <div class="table-wrap mt"><table><thead><tr><th>Document</th><th>File</th><th>OCR</th><th>Verification</th><th></th></tr></thead><tbody>
            ${allItems.map(({ type: t, document: doc }) => html`<tr class="${t.is_active === false ? 'inactive' : ''}">
              <td><b>${t.name}</b><div class="tiny muted">${t.category || ''} · ${t.is_active === false ? 'type deactivated' : t.is_required ? 'required' : 'optional'}</div></td>
              <td class="small">${doc ? html`<a href="/api/documents/${doc.id}/file" target="_blank" rel="noopener">${doc.original_name}</a><div class="tiny muted">${date(doc.uploaded_at, true)}</div>` : html`<span class="muted">Not uploaded</span>`}</td>
              <td>${doc ? ocrPill(doc.ocr) : ''}</td>
              <td>${doc ? pill(doc.verification_status) : t.is_required ? html`<span class="pill warn">Missing</span>` : ''}</td>
              <td>${doc ? html`<a class="btn primary sm" href="#/trust/document/${doc.id}">Open review</a>` : ''}</td></tr>`)}
            </tbody></table></div>
          </div>

          <div class="card">
            <div style="display:flex;justify-content:space-between;align-items:center"><h3>Findings</h3>${isTrust && active ? html`<button class="btn ghost sm" id="addf">+ Add finding</button>` : ''}</div>
            <p class="small muted">Findings are what the field team and advocate found at the offices (deed chain, mutation, RAJUK plan, NEC, double-sale lookup…). Report-visible findings appear in the buyer's Dolil Report.</p>
            <div class="mt">${d.findings.length ? d.findings.map((f) => html`
              <div class="finding sev-${f.severity}"><div style="display:flex;justify-content:space-between;gap:8px"><b>${f.title}</b>
                <span class="btn-row"><span class="pill ${SEV[f.severity]}">${f.severity}</span>${f.visible_in_report ? '' : html`<span class="pill pending">internal</span>`}
                ${isTrust && active ? html`<button class="btn ghost sm" data-delf="${f.id}">Delete</button>` : ''}</span></div>
                <div class="tiny muted">${f.document_type_name || 'General'} · ${f.created_by_name} · ${date(f.created_at, true)}</div>
                ${f.detail ? html`<p class="small mt" style="white-space:pre-wrap">${f.detail}</p>` : ''}</div>`) : html`<p class="small muted">No findings yet.</p>`}</div>
          </div>
        </div>
        <div>
          <div class="card"><h3>Seller</h3><dl class="kv mt"><dt>Name</dt><dd>${d.seller.name}</dd><dt>Email</dt><dd>${d.seller.email}</dd><dt>Phone</dt><dd>${d.seller.phone || '—'}</dd></dl></div>
          <div class="card"><h3>Suggested Trust Score: ${d.suggested_score.score}</h3><p class="tiny muted mt">${d.suggested_score.explanation} You can override it when approving.</p></div>
          ${d.images.length ? html`<div class="card"><h3>Photos</h3><div class="thumbs mt">${d.images.map((u) => html`<a class="t" href="${u}" target="_blank"><img src="${u}" alt=""></a>`)}</div></div>` : ''}
          <div class="card"><h3>History</h3><ul class="timeline mt">${d.history.map((h) => html`<li><b>${label(h.action)}</b> · ${h.by_name}<br><span class="tiny muted">${date(h.created_at, true)}</span>${h.notes ? html`<br><span class="small">${h.notes}</span>` : ''}</li>`)}</ul></div>
        </div>
      </div>`);

    const on = (sel, fn) => { const b = el.querySelector(sel); if (b) b.onclick = () => fn(b); };
    on('#start', (b) => busy(b, async () => { await post(`/api/trust/properties/${id}/start-review`); toast('Review started'); load(); }));
    on('#correct', async () => {
      const ok = await modal({ title: 'Request correction from seller', submitLabel: 'Send to seller',
        body: html`<p class="small muted mb">Tip: first mark the specific documents as “Requires correction” with a note, so the seller sees exactly which file to replace.</p>
          <div class="field"><label>Message to seller</label><textarea name="notes" required></textarea></div>`,
        onSubmit: (v) => post(`/api/trust/properties/${id}/request-correction`, v) });
      if (ok) { toast('Sent back to seller', 'success'); load(); }
    });
    on('#reject', async () => {
      const ok = await modal({ title: 'Reject listing', submitLabel: 'Reject', danger: true,
        body: html`<div class="notice bad small">Use this for fraud or fatal problems (e.g. double sale, forged deed). The seller and buyers will not see it on the marketplace.</div>
          <div class="field"><label>Reason</label><textarea name="notes" required></textarea></div>`,
        onSubmit: (v) => post(`/api/trust/properties/${id}/decision`, { decision: 'reject', notes: v.notes }) });
      if (ok) { toast('Listing rejected'); load(); }
    });
    on('#approve', async () => {
      const ok = await modal({ title: 'Approve listing', submitLabel: 'Approve',
        body: html`<p class="small muted mb">Approval requires every required document to be verified by a reviewer. OCR results are not used for this check.</p>
          <div class="field"><label>Trust Score (0–100)</label><input name="trust_score" type="number" min="0" max="100" value="${d.suggested_score.score}" required></div>
          <div class="field"><label>Summary for the Dolil Report</label><textarea name="notes" placeholder="Plain-language summary for buyers"></textarea></div>
          <label class="check"><input type="checkbox" name="publish" checked> Publish to the marketplace now</label>`,
        onSubmit: (v) => post(`/api/trust/properties/${id}/decision`, { decision: 'approve', ...v }) });
      if (ok) { toast('Listing approved', 'success'); load(); }
    });
    on('#addf', async () => {
      const ok = await modal({ title: 'Add finding', submitLabel: 'Add',
        body: html`<div class="field"><label>Finding</label><input name="title" required maxlength="200" placeholder="e.g. Deed chain complete back to 1998"></div>
          <div class="form-grid"><div class="field"><label>Severity</label><select name="severity"><option value="ok">OK / clear</option><option value="info">Info</option><option value="warning">Warning</option><option value="critical">Critical</option></select></div>
          <div class="field"><label>Related document</label><select name="document_type_id"><option value="">General</option>${docTypes.map((t) => html`<option value="${t.id}">${t.name}</option>`)}</select></div></div>
          <div class="field"><label>Details</label><textarea name="detail"></textarea></div>
          <label class="check"><input type="checkbox" name="visible_in_report" checked> Show in buyer's Dolil Report</label>`,
        onSubmit: (v) => post(`/api/trust/properties/${id}/findings`, v) });
      if (ok) { toast('Finding added', 'success'); load(); }
    });
    el.querySelectorAll('[data-delf]').forEach((b) => { b.onclick = async () => {
      if (await confirmBox('Delete finding?', 'This removes it from the record.', 'Delete', true)) { await busy(b, () => del(`/api/trust/findings/${b.dataset.delf}`)); load(); }
    }; });

    clearTimeout(timer);
    if (allItems.some((i) => i.document && i.document.ocr && ['pending', 'processing'].includes(i.document.ocr.status))) timer = setTimeout(() => load().catch(() => {}), 4000);
  };
  await load();
  return () => clearTimeout(timer);
}
