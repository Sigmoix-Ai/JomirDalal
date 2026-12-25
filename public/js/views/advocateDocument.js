// Advocate's paper check: the original (or notarized copy) on the left; on the right the transcribed
// text and fields (read-only, from the transcription team), the notarized-copy upload and the decision.
import { html, get, post, pill, ocrPill, transcriptionPill, date, label, busy, toast, showError, formData } from '../ui.js';

const DECISIONS = [['under_review', 'Under review'], ['verified', 'Verified'], ['requires_correction', 'Requires correction'], ['rejected', 'Rejected'], ['pending', 'Pending']];
const ACCEPT = '.pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png';

function viewer(url, mime, docId, which) {
  const isPdf = mime === 'application/pdf';
  return html`<div class="viewer" data-doc="${docId}-${which}">${isPdf
    ? html`<iframe src="${url}#view=FitH" title="Document"></iframe>`
    : html`<div class="imgwrap"><img src="${url}" alt="Document"></div>`}</div>`;
}

export async function render(el, { id }, { state }) {
  const isAdvocate = state.user.role === 'advocate';
  let which = 'original';
  let timer = null;

  const load = async () => {
    const d = await get(`/api/documents/${id}`);
    const doc = d.document;
    const { job, result } = d.ocr;
    const tr = d.transcription;
    const fieldDefs = d.type.extraction_fields || [];
    const found = (result && result.structured.fields) || {};
    const corrected = (d.ocr.correction && d.ocr.correction.corrected_fields) || {};
    const keys = [...new Set([...fieldDefs.map((f) => f.key), ...Object.keys(found), ...Object.keys(corrected)])];
    const labelOf = (k) => (fieldDefs.find((f) => f.key === k) || found[k] || {}).label || label(k);
    const valueOf = (k) => (Object.prototype.hasOwnProperty.call(corrected, k) ? corrected[k] : found[k] ? found[k].normalized || found[k].value : null);
    const canReview = isAdvocate && doc.is_current && ['submitted', 'under_review'].includes(doc.property_status);
    const canNotarize = isAdvocate && doc.is_current && ['submitted', 'under_review', 'requires_correction', 'approved'].includes(doc.property_status);
    if (which === 'notarized' && !doc.has_notarized) which = 'original';
    const pages = tr ? tr.pages : result ? result.pages.map((p) => ({ page: p.page, text: p.text })) : [];

    const old = el.querySelector('.viewer');
    const keep = old && old.dataset.doc === `${doc.id}-${which}` ? old : null;

    el.innerHTML = String(html`
      <a href="#/advocate/property/${doc.property_id}" class="small">← ${doc.property_title}</a>
      <div class="page-head mt">
        <div><div class="kicker">${d.type.category || 'Paper'} · ${d.type.is_required ? 'Required' : 'Optional'}</div>
          <h1>${doc.document_type_name}</h1>
          <div class="btn-row mt">${pill(doc.verification_status)} ${transcriptionPill(doc.transcription_status)} ${ocrPill(job)}
            ${doc.has_notarized ? html`<span class="pill ok">Notarized copy ✓</span>` : html`<span class="pill pending">No notarized copy</span>`}
            ${!doc.is_current ? html`<span class="pill bad">Older version (replaced)</span>` : ''}</div></div>
        <div class="btn-row"><a class="btn ghost sm" href="#/transcription/document/${doc.id}">Transcription workspace</a></div>
      </div>
      <div class="review">
        <div>
          <div class="tabs" style="margin-bottom:8px"><a href="javascript:void 0" data-which="original" class="${which === 'original' ? 'active' : ''}">Seller's upload</a>
            ${doc.has_notarized ? html`<a href="javascript:void 0" data-which="notarized" class="${which === 'notarized' ? 'active' : ''}">Notarized copy</a>` : ''}
            <a href="${which === 'notarized' ? doc.notarized_url : doc.file_url}" target="_blank" rel="noopener" style="margin-left:auto">Open in new tab ↗</a></div>
          <div id="viewer-slot">${keep ? '' : which === 'notarized' ? viewer(doc.notarized_url, doc.notarized_mime_type, doc.id, which) : viewer(doc.file_url, doc.mime_type, doc.id, which)}</div>
        </div>
        <div>
          <div class="card">
            <h3>Notarized copy</h3>
            ${doc.has_notarized ? html`<p class="small mt">📎 <a href="${doc.notarized_url}" target="_blank" rel="noopener">${doc.notarized_original_name || 'notarized copy'}</a>
              <br><span class="tiny muted">Uploaded by ${doc.notarized_by_name || 'an advocate'} on ${date(doc.notarized_at, true)}. Buyers who unlock the report can open it once the paper is verified.</span></p>`
              : html`<p class="small muted">Upload the notarized version of this paper. It is stored privately and shown to buyers instead of the seller's own upload.</p>`}
            ${canNotarize ? html`<label class="btn ${doc.has_notarized ? 'ghost' : 'primary'} sm upload-btn mt">${doc.has_notarized ? 'Replace notarized copy' : 'Upload notarized copy'}
              <input type="file" id="notarized" accept="${ACCEPT}"></label><span class="tiny muted"> PDF, JPG or PNG · max 15 MB</span>` : ''}
          </div>

          <div class="card">
            <div style="display:flex;justify-content:space-between;gap:8px;align-items:center"><h3>Transcribed text</h3>${transcriptionPill(doc.transcription_status)}</div>
            <p class="small muted">${tr ? `By ${tr.transcribed_by_name}, ${date(tr.created_at, true)}${tr.is_complete ? '' : ' (draft)'}.` : result ? 'Not transcribed yet: showing the raw OCR text.' : 'No text yet.'}</p>
            ${pages.length > 1 ? html`<div class="tabs" id="pagetabs" style="margin:10px 0">${pages.map((pg, i) => html`<a href="javascript:void 0" data-page="${i}" class="${i === 0 ? 'active' : ''}">Page ${pg.page}</a>`)}</div>` : ''}
            ${pages.length ? html`<div class="ocr-text mt" id="ptext">${pages[0].text || '(empty page)'}</div>` : ''}
            ${job && job.status === 'failed' ? html`<div class="notice bad mt small"><b>OCR failed:</b> ${job.error_message}</div>` : ''}
          </div>

          <div class="card">
            <h3>Extracted details</h3>
            ${keys.length ? html`<dl class="kv mt small">${keys.map((k) => html`<dt>${labelOf(k)}</dt><dd class="bn">${valueOf(k) || html`<span class="muted">not found</span>`}${Object.prototype.hasOwnProperty.call(corrected, k) ? html` <span class="tiny muted">(corrected)</span>` : ''}</dd>`)}</dl>`
              : html`<p class="small muted">No fields are configured for this paper type.</p>`}
          </div>

          <div class="card">
            <h3>Your decision</h3>
            <p class="small muted">Independent of OCR and transcription. Mark Verified only after checking the paper against the office records.</p>
            ${canReview ? html`<form id="review" class="mt">
              <div class="field"><label for="dec">Decision</label><select id="dec" name="status">${DECISIONS.map(([v, l]) => html`<option value="${v}" ${doc.verification_status === v ? 'selected' : ''}>${l}</option>`)}</select></div>
              <div class="field"><label for="dn">Notes <span class="hint">(required for rejection / correction; the seller sees these)</span></label><textarea id="dn" name="notes">${doc.verification_notes || ''}</textarea></div>
              <button class="btn primary">Save decision</button></form>`
              : html`<div class="notice info small mt">${!isAdvocate ? 'Only advocates can record decisions.' : !doc.is_current ? 'This version was replaced; check the current one.' : 'The listing is not currently under review.'}</div>`}
            ${d.reviews.length ? html`<h4 class="mt">History</h4><ul class="timeline mt">${d.reviews.map((r) => html`<li>${r.from_status === r.to_status ? '' : html`${pill(r.from_status || 'pending')} → ${pill(r.to_status)} · `}${r.reviewer_name}<br><span class="tiny muted">${date(r.created_at, true)}</span>${r.notes ? html`<br><span class="small">${r.notes}</span>` : ''}</li>`)}</ul>` : ''}
          </div>

          ${d.versions.length > 1 ? html`<div class="card"><h3>Upload versions</h3>${d.versions.map((v) => html`<div class="row"><a href="#/advocate/document/${v.id}">${v.original_name}</a><span class="small">${date(v.uploaded_at, true)} ${pill(v.verification_status)} ${v.is_current ? html`<span class="pill ok">current</span>` : ''}</span></div>`)}</div>` : ''}
        </div>
      </div>`);

    if (keep) el.querySelector('#viewer-slot').appendChild(keep);
    el.querySelectorAll('[data-which]').forEach((a) => { a.onclick = () => { which = a.dataset.which; load(); }; });
    el.querySelectorAll('#pagetabs [data-page]').forEach((a) => { a.onclick = () => {
      el.querySelectorAll('#pagetabs a').forEach((x) => x.classList.toggle('active', x === a));
      el.querySelector('#ptext').textContent = pages[+a.dataset.page].text || '(empty page)';
    }; });
    const nf = el.querySelector('#notarized');
    if (nf) nf.onchange = async () => {
      const file = nf.files[0];
      if (!file) return;
      if (file.size > 15 * 1024 * 1024) return toast('File is larger than 15 MB', 'error');
      const fd = new FormData();
      fd.append('file', file);
      nf.closest('label').firstChild.textContent = 'Uploading…';
      try { await post(`/api/documents/${id}/notarized`, fd); toast('Notarized copy saved', 'success'); which = 'notarized'; } catch (e) { showError(e); }
      load();
    };
    const rf = el.querySelector('#review');
    if (rf) rf.addEventListener('submit', (e) => {
      e.preventDefault();
      busy(rf.querySelector('button'), async () => { await post(`/api/documents/${id}/review`, formData(rf)); toast('Decision saved', 'success'); load(); });
    });

    clearTimeout(timer);
    if (job && ['pending', 'processing'].includes(job.status)) timer = setTimeout(() => load().catch(() => {}), 3000);
  };
  await load();
  return () => clearTimeout(timer);
}
