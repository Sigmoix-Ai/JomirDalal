import { html, get, post, del, pill, ocrPill, transcriptionPill, aiPill, fullAddress, taka, date, label, sqft, yesNo, modal, busy, toast, confirmBox } from '../ui.js';

const SEV = { critical: 'bad', warning: 'warn', ok: 'ok', info: 'info' };

export async function render(el, { id }, { state }) {
  const role = state.user.role;
  const isAdvocate = role === 'advocate';
  let timer = null;
  const load = async () => {
    const d = await get(`/api/advocate/properties/${id}`);
    const p = d.property;
    const active = ['submitted', 'under_review'].includes(p.status);
    const s = d.checklist.summary;
    const allItems = [...d.checklist.items, ...d.checklist.retired];
    const docTypes = d.checklist.items.map((i) => i.type);
    const air = d.ai_report;
    const canAi = (isAdvocate || role === 'admin') && p.status !== 'draft' && air.status !== 'generating';
    const reqs = d.reverification_requests || [];
    const openReqs = reqs.filter((q) => q.status === 'open').length;

    el.innerHTML = String(html`
      <a href="${role === 'transcriber' ? '#/transcription' : '#/advocate'}" class="small">← Queue</a>
      <div class="page-head mt">
        <div><div class="kicker">Listing #${p.id} · ${label(p.property_type)}</div><h1>${p.title}</h1>
          <div class="muted">${fullAddress(p)} · ${sqft(p.size_sqft)} · ${taka(p.price)}</div>
          <div class="btn-row mt">${pill(p.status)} ${p.is_published ? html`<span class="pill ok">Published</span>` : ''} ${p.trust_score != null ? html`<span class="pill info">Trust Score ${p.trust_score}</span>` : ''}</div></div>
        ${isAdvocate && active ? html`<div class="btn-row">
          ${p.status === 'submitted' ? html`<button class="btn ghost" id="start">Start review</button>` : ''}
          <button class="btn warn" id="correct">Request correction</button>
          <button class="btn danger" id="reject">Reject listing</button>
          <button class="btn primary" id="approve">Approve & publish</button></div>` : ''}
      </div>
      ${!isAdvocate ? html`<div class="notice info">Read-only view. Verification decisions are made by advocate accounts.</div>` : ''}
      ${openReqs ? html`<div class="notice warn">↻ ${openReqs} buyer${openReqs === 1 ? ' has' : 's have'} asked for the papers to be verified again. <a href="" data-scroll="rv">See the requests</a></div>` : ''}

      <div class="grid" style="grid-template-columns:1.6fr 1fr">
        <div>
          <div class="card">
            <div style="display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap"><h3>Papers</h3>
              <span class="small muted">${s.required_verified}/${s.required_total} verified · ${s.required_transcribed}/${s.required_total} transcribed · ${s.notarized_total} notarized</span></div>
            ${s.missing_required.length ? html`<div class="notice warn mt small">Missing required: <b>${s.missing_required.join(', ')}</b></div>` : ''}
            <div class="table-wrap mt"><table><thead><tr><th>Paper</th><th>OCR</th><th>Transcription</th><th>Notarized</th><th>Advocate</th><th></th></tr></thead><tbody>
            ${allItems.map(({ type: t, document: doc }) => html`<tr class="${t.is_active === false ? 'inactive' : ''}">
              <td><b>${t.name}</b><div class="tiny muted">${t.category || ''} · ${t.is_active === false ? 'type deactivated' : t.is_required ? 'required' : 'optional'}</div>
                ${doc ? html`<div class="tiny"><a href="/api/documents/${doc.id}/file" target="_blank" rel="noopener">${doc.original_name}</a></div>` : html`<div class="tiny muted">Not uploaded</div>`}</td>
              <td>${doc ? ocrPill(doc.ocr) : ''}</td>
              <td>${doc ? transcriptionPill(doc.transcription_status) : ''}</td>
              <td>${doc ? (doc.has_notarized ? html`<span class="pill ok">✓ ${date(doc.notarized_at)}</span>` : html`<span class="pill pending">Not yet</span>`) : ''}</td>
              <td>${doc ? pill(doc.verification_status) : t.is_required ? html`<span class="pill warn">Missing</span>` : ''}</td>
              <td>${doc ? html`<div class="btn-row">${role !== 'transcriber' ? html`<a class="btn primary sm" href="#/advocate/document/${doc.id}">Check</a>` : ''}
                <a class="btn ghost sm" href="#/transcription/document/${doc.id}">Transcription</a></div>` : ''}</td></tr>`)}
            </tbody></table></div>
          </div>

          <div class="card">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap"><h3>AI report</h3>
              <span class="btn-row">${aiPill(air.status, air.source)}${canAi ? html`<button class="btn ghost sm" id="genai">${air.status === 'none' ? 'Generate draft' : 'Regenerate'}</button>` : ''}</span></div>
            <p class="small muted">Built from the transcribed papers, your decisions and findings. It is generated again automatically when you approve.</p>
            ${air.error ? html`<div class="notice warn small mt">${air.error}</div>` : ''}
            ${air.report ? html`<p class="mt"><b>${air.report.headline}</b></p>
              <div class="btn-row mt"><span class="pill ${air.report.red_flags.length ? 'bad' : 'ok'}">${air.report.red_flags.length} red flag(s)</span>
                <span class="pill ${air.report.cross_checks.some((c) => c.status === 'mismatch') ? 'bad' : 'ok'}">${air.report.cross_checks.filter((c) => c.status === 'mismatch').length} mismatch(es)</span>
                <a class="small" href="#/report/${p.id}">Open full report →</a></div>
              ${air.report.cross_checks.filter((c) => c.status === 'mismatch').map((c) => html`<div class="finding sev-warning mt"><b>${c.item}</b><div class="small bn">${c.detail}</div></div>`)}
              <p class="tiny muted mt">${date(air.generated_at, true)}${air.model ? ` · ${air.model}` : ''}</p>` : ''}
          </div>

          ${reqs.length ? html`<div class="card" id="rv">
            <h3>Re-verification requests from buyers ${openReqs ? html`<span class="pill warn">${openReqs} open</span>` : ''}</h3>
            <p class="small muted">Buyers asked for these papers to be checked again. The seller answers the buyer; re-check the paper here and record a new decision or finding if needed.</p>
            <div class="mt">${reqs.map((q) => html`<div class="rq">
              <div><b>${q.document_type_name || 'All papers'}</b> · ${q.buyer_name}
                ${q.status === 'open' ? html`<span class="pill warn">Waiting for seller</span>` : html`<span class="pill ok">Seller answered</span>`}
                <span class="tiny muted">· ${date(q.created_at, true)}</span>
                ${q.property_document_id ? html` · <a class="small" href="#/advocate/document/${q.property_document_id}">Open paper</a>` : ''}</div>
              <div class="small">${q.message}</div>
              ${q.seller_response ? html`<div class="answer"><b>Seller:</b> ${q.seller_response} <span class="tiny muted">· ${date(q.responded_at, true)}</span></div>` : ''}
            </div>`)}</div>
          </div>` : ''}

          <div class="card">
            <div style="display:flex;justify-content:space-between;align-items:center"><h3>Findings</h3>${isAdvocate && active ? html`<button class="btn ghost sm" id="addf">+ Add finding</button>` : ''}</div>
            <p class="small muted">What you found at the offices (deed chain, mutation, RAJUK plan, NEC, double-sale lookup…). Report-visible findings appear in the buyer's report.</p>
            <div class="mt">${d.findings.length ? d.findings.map((f) => html`
              <div class="finding sev-${f.severity}"><div style="display:flex;justify-content:space-between;gap:8px"><b>${f.title}</b>
                <span class="btn-row"><span class="pill ${SEV[f.severity]}">${f.severity}</span>${f.visible_in_report ? '' : html`<span class="pill pending">internal</span>`}
                ${isAdvocate && active ? html`<button class="btn ghost sm" data-delf="${f.id}">Delete</button>` : ''}</span></div>
                <div class="tiny muted">${f.document_type_name || 'General'} · ${f.created_by_name} · ${date(f.created_at, true)}</div>
                ${f.detail ? html`<p class="small mt" style="white-space:pre-wrap">${f.detail}</p>` : ''}</div>`) : html`<p class="small muted">No findings yet.</p>`}</div>
          </div>
        </div>
        <div>
          <div class="card"><h3>Flat details</h3><dl class="kv mt small"><dt>Square feet</dt><dd>${sqft(p.size_sqft)}</dd><dt>Carpet area</dt><dd>${sqft(p.carpet_area_sqft)}</dd>
            <dt>Actual livable</dt><dd>${sqft(p.livable_area_sqft)}</dd><dt>Parking</dt><dd>${yesNo(p.has_parking)}</dd><dt>Price</dt><dd>${taka(p.price)}</dd></dl></div>
          <div class="card"><h3>Seller</h3><dl class="kv mt"><dt>Name</dt><dd>${d.seller.name}</dd><dt>Email</dt><dd>${d.seller.email}</dd><dt>Phone</dt><dd>${d.seller.phone || '—'}</dd></dl></div>
          <div class="card"><h3>Suggested Trust Score: ${d.suggested_score.score}</h3><p class="tiny muted mt">${d.suggested_score.explanation} You can override it when approving.</p></div>
          ${d.images.length ? html`<div class="card"><h3>Photos</h3><div class="thumbs mt">${d.images.map((u) => html`<a class="t" href="${u}" target="_blank"><img src="${u}" alt=""></a>`)}</div></div>` : ''}
          <div class="card"><h3>History</h3><ul class="timeline mt">${d.history.map((h) => html`<li><b>${label(h.action)}</b> · ${h.by_name}<br><span class="tiny muted">${date(h.created_at, true)}</span>${h.notes ? html`<br><span class="small">${h.notes}</span>` : ''}</li>`)}</ul></div>
        </div>
      </div>`);

    const on = (sel, fn) => { const b = el.querySelector(sel); if (b) b.onclick = () => fn(b); };
    on('#start', (b) => busy(b, async () => { await post(`/api/advocate/properties/${id}/start-review`); toast('Review started'); load(); }));
    on('#genai', (b) => busy(b, async () => { await post(`/api/advocate/properties/${id}/ai-report`); toast('Generating the AI report…'); load(); }));
    on('#correct', async () => {
      const ok = await modal({ title: 'Request correction from seller', submitLabel: 'Send to seller',
        body: html`<p class="small muted mb">Tip: first mark the specific papers as “Requires correction” with a note, so the seller sees exactly which file to replace.</p>
          <div class="field"><label for="cn">Message to seller</label><textarea id="cn" name="notes" required></textarea></div>`,
        onSubmit: (v) => post(`/api/advocate/properties/${id}/request-correction`, v) });
      if (ok) { toast('Sent back to seller', 'success'); load(); }
    });
    on('#reject', async () => {
      const ok = await modal({ title: 'Reject listing', submitLabel: 'Reject', danger: true,
        body: html`<div class="notice bad small">Use this for fraud or fatal problems (e.g. double sale, forged deed). The listing will not appear on the marketplace.</div>
          <div class="field"><label for="rn">Reason</label><textarea id="rn" name="notes" required></textarea></div>`,
        onSubmit: (v) => post(`/api/advocate/properties/${id}/decision`, { decision: 'reject', notes: v.notes }) });
      if (ok) { toast('Listing rejected'); load(); }
    });
    on('#approve', async () => {
      const ok = await modal({ title: 'Approve listing', submitLabel: 'Approve',
        body: html`<p class="small muted mb">Every required paper must be verified by you and transcribed by the transcription team. The AI report is generated again after approval.</p>
          <div class="field"><label for="ts">Trust Score (0–100)</label><input id="ts" name="trust_score" type="number" min="0" max="100" value="${d.suggested_score.score}" required></div>
          <div class="field"><label for="an">Advocate's note for buyers</label><textarea id="an" name="notes" placeholder="Plain-language note shown in the full report"></textarea></div>
          <label class="check"><input type="checkbox" name="publish" checked> Publish to the marketplace now</label>`,
        onSubmit: (v) => post(`/api/advocate/properties/${id}/decision`, { decision: 'approve', ...v }) });
      if (ok) { toast('Listing approved', 'success'); load(); }
    });
    el.querySelectorAll('[data-scroll]').forEach((x) => { x.onclick = (e) => { e.preventDefault(); el.querySelector(`#${x.dataset.scroll}`).scrollIntoView({ behavior: 'smooth' }); }; });
    on('#addf', async () => {
      const ok = await modal({ title: 'Add finding', submitLabel: 'Add',
        body: html`<div class="field"><label for="ft">Finding</label><input id="ft" name="title" required maxlength="200" placeholder="e.g. Deed chain complete back to 1998"></div>
          <div class="form-grid"><div class="field"><label for="fs">Severity</label><select id="fs" name="severity"><option value="ok">OK / clear</option><option value="info">Info</option><option value="warning">Warning</option><option value="critical">Critical</option></select></div>
          <div class="field"><label for="fd">Related paper</label><select id="fd" name="document_type_id"><option value="">General</option>${docTypes.map((t) => html`<option value="${t.id}">${t.name}</option>`)}</select></div></div>
          <div class="field"><label for="fx">Details</label><textarea id="fx" name="detail"></textarea></div>
          <label class="check"><input type="checkbox" name="visible_in_report" checked> Show in the buyer's report</label>`,
        onSubmit: (v) => post(`/api/advocate/properties/${id}/findings`, v) });
      if (ok) { toast('Finding added', 'success'); load(); }
    });
    el.querySelectorAll('[data-delf]').forEach((b) => { b.onclick = async () => {
      if (await confirmBox('Delete finding?', 'This removes it from the record.', 'Delete', true)) { await busy(b, () => del(`/api/advocate/findings/${b.dataset.delf}`)); load(); }
    }; });

    clearTimeout(timer);
    const busyOcr = allItems.some((i) => i.document && i.document.ocr && ['pending', 'processing'].includes(i.document.ocr.status));
    if (busyOcr || air.status === 'generating') timer = setTimeout(() => load().catch(() => {}), 4000);
  };
  await load();
  return () => clearTimeout(timer);
}
