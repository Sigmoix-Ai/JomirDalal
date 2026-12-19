// Side-by-side OCR review: original document on the left, OCR output + corrections + manual decision on the right.
import { html, get, post, pill, ocrPill, date, label, busy, toast, formData } from '../ui.js';

const DECISIONS = [['under_review', 'Under review'], ['verified', 'Verified'], ['requires_correction', 'Requires correction'], ['rejected', 'Rejected'], ['pending', 'Pending']];

export async function render(el, { id }, { state }) {
  const isTrust = state.user.role === 'trust';
  let timer = null;
  let firstDraw = true;

  const load = async () => {
    const d = await get(`/api/documents/${id}`);
    const doc = d.document;
    const { job, result, correction } = d.ocr;
    const fieldDefs = d.type.extraction_fields || [];
    const found = (result && result.structured.fields) || {};
    const corrected = (correction && correction.corrected_fields) || {};
    // Rows = configured fields + anything extracted/corrected that is not configured any more.
    const keys = [...new Set([...fieldDefs.map((f) => f.key), ...Object.keys(found), ...Object.keys(corrected)])];
    const labelOf = (k) => (fieldDefs.find((f) => f.key === k) || found[k] || {}).label || label(k);
    const canReview = isTrust && doc.is_current && ['submitted', 'under_review'].includes(doc.property_status);
    const isPdf = doc.mime_type === 'application/pdf';

    const viewer = el.querySelector('.viewer');
    const keepViewer = !firstDraw && viewer && viewer.dataset.doc === String(doc.id);
    const viewerHtml = keepViewer ? null : html`<div class="viewer" data-doc="${doc.id}">${isPdf
      ? html`<iframe src="${doc.file_url}#view=FitH" title="Original document"></iframe>`
      : html`<div class="imgwrap"><img src="${doc.file_url}" alt="Original document"></div>`}</div>`;
    const savedViewer = keepViewer ? viewer : null;

    el.innerHTML = String(html`
      <a href="#/trust/property/${doc.property_id}" class="small">← ${doc.property_title}</a>
      <div class="page-head mt">
        <div><div class="kicker">${d.type.category || 'Document'} · ${d.type.is_required ? 'Required' : 'Optional'}</div>
          <h1>${doc.document_type_name}</h1>
          <div class="btn-row mt">${pill(doc.verification_status)} ${ocrPill(job)} ${!doc.is_current ? html`<span class="pill bad">Older version (replaced)</span>` : ''}</div></div>
        <div class="btn-row"><a class="btn ghost sm" href="${doc.file_url}" target="_blank" rel="noopener">Open original</a><a class="btn ghost sm" href="${doc.file_url}?download=1">Download</a></div>
      </div>
      <div class="review">
        <div id="viewer-slot">${viewerHtml || ''}</div>
        <div>
          <div class="card">
            <div style="display:flex;justify-content:space-between;gap:10px;align-items:center"><h3>OCR status</h3>
              ${isTrust || state.user.role === 'admin' ? (job && ['pending', 'processing'].includes(job.status) ? '' : html`<button class="btn ghost sm" id="retry">${job && job.status === 'failed' ? 'Retry OCR' : 'Re-run OCR'}</button>`) : ''}</div>
            <p class="small muted">OCR reads the text to help you; it does not verify anything. Always compare with the original on the left.</p>
            ${job ? html`<dl class="kv mt small"><dt>Status</dt><dd>${ocrPill(job)}</dd><dt>Attempt</dt><dd>${job.attempt}</dd>
              ${result ? html`<dt>Engine</dt><dd>${result.provider} (${result.languages})</dd><dt>Pages</dt><dd>${result.page_count}</dd><dt>Confidence</dt><dd>${result.mean_confidence != null ? `${result.mean_confidence}%` : 'n/a (text layer)'}</dd><dt>Processed</dt><dd>${date(result.created_at, true)}</dd>` : ''}</dl>` : ''}
            ${job && job.status === 'failed' ? html`<div class="notice bad mt small"><b>OCR failed:</b> ${job.error_message}</div>` : ''}
            ${result && result.warnings.length ? result.warnings.map((w) => html`<div class="notice warn mt small">${w}</div>`) : ''}
            ${result && job && job.status !== 'completed' ? html`<p class="tiny muted mt">Showing the most recent successful result.</p>` : ''}
          </div>

          <div class="card">
            <h3>Extracted information</h3>
            <p class="small muted">Left column is what OCR found (kept unchanged). Edit the right column to correct it.</p>
            ${keys.length ? html`<form id="fields"><div class="table-wrap mt"><table class="field-table"><thead><tr><th>Field</th><th>OCR found</th><th>Corrected value</th></tr></thead><tbody>
              ${keys.map((k) => {
                const f = found[k];
                const has = Object.prototype.hasOwnProperty.call(corrected, k);
                return html`<tr class="${has ? 'corrected' : ''}"><td class="small"><b>${labelOf(k)}</b></td>
                  <td class="bn small">${f ? html`${f.value}${f.normalized && f.normalized !== f.value ? html`<div class="orig">→ ${f.normalized}</div>` : ''}${f.alternatives && f.alternatives.length ? html`<div class="orig">also: ${f.alternatives.map((a) => a.value).join(' / ')}</div>` : ''}` : html`<span class="muted">not found</span>`}</td>
                  <td><input class="bn" name="${k}" value="${has ? corrected[k] ?? '' : f ? f.normalized || f.value : ''}" ${isTrust ? '' : 'disabled'}></td></tr>`;
              })}</tbody></table></div>
              ${isTrust ? html`<div class="field mt"><label>Correction note (optional)</label><input name="__note" maxlength="1000"></div><button class="btn primary sm">Save corrections</button>` : ''}
              ${correction ? html`<p class="tiny muted mt">Last corrected by ${correction.corrected_by_name} on ${date(correction.created_at, true)}</p>` : ''}</form>`
              : html`<p class="small muted mt">No fields are configured for this document type.</p>`}
          </div>

          ${result ? html`<div class="card">
            <h3>Extracted text</h3>
            ${result.pages.length > 1 ? html`<div class="tabs" id="pagetabs" style="margin:10px 0">${result.pages.map((pg, i) => html`<a href="javascript:void 0" data-page="${i}" class="${i === 0 ? 'active' : ''}">Page ${pg.page}${pg.error ? ' ⚠' : ''}</a>`)}</div>` : ''}
            <div class="ocr-text mt" id="ocrtext">${pageText(result.pages[0])}</div>
            ${result.unclassified_lines.length ? html`<details class="mt"><summary class="small"><b>${result.unclassified_lines.length} unclassified line(s)</b> — text OCR could not match to a field</summary>
              <div class="ocr-text mt">${result.unclassified_lines.join('\n')}</div></details>` : ''}
          </div>` : ''}

          <div class="card">
            <h3>Manual verification</h3>
            <p class="small muted">Your decision is independent of OCR. Mark Verified only after checking the original against the office records.</p>
            ${canReview ? html`<form id="review" class="mt">
              <div class="field"><label>Decision</label><select name="status">${DECISIONS.map(([v, l]) => html`<option value="${v}" ${doc.verification_status === v ? 'selected' : ''}>${l}</option>`)}</select></div>
              <div class="field"><label>Notes <span class="hint">(required for rejection / correction; the seller sees these)</span></label><textarea name="notes">${doc.verification_notes || ''}</textarea></div>
              <button class="btn primary">Save decision</button></form>`
              : html`<div class="notice info small mt">${!isTrust ? 'Only trust team members can record decisions.' : !doc.is_current ? 'This version was replaced; review the current one.' : 'The listing is not currently under review.'}</div>`}
            ${d.reviews.length ? html`<h4 class="mt">Decision history</h4><ul class="timeline mt">${d.reviews.map((r) => html`<li>${pill(r.from_status || 'pending')} → ${pill(r.to_status)} · ${r.reviewer_name}<br><span class="tiny muted">${date(r.created_at, true)}</span>${r.notes ? html`<br><span class="small">${r.notes}</span>` : ''}</li>`)}</ul>` : ''}
          </div>

          ${d.versions.length > 1 ? html`<div class="card"><h3>Upload versions</h3>${d.versions.map((v) => html`<div class="row"><a href="#/trust/document/${v.id}">${v.original_name}</a><span class="small">${date(v.uploaded_at, true)} ${pill(v.verification_status)} ${v.is_current ? html`<span class="pill ok">current</span>` : ''}</span></div>`)}</div>` : ''}
          ${d.ocr.jobs.length > 1 ? html`<div class="card"><h3>OCR attempts</h3>${d.ocr.jobs.map((j) => html`<div class="row"><span class="small">#${j.attempt} · ${date(j.queued_at, true)}${j.error_message ? html`<br><span class="tiny muted">${j.error_message}</span>` : ''}</span>${ocrPill(j)}</div>`)}</div>` : ''}
        </div>
      </div>`);

    if (savedViewer) el.querySelector('#viewer-slot').appendChild(savedViewer);
    firstDraw = false;

    el.querySelectorAll('#pagetabs [data-page]').forEach((a) => { a.onclick = () => {
      el.querySelectorAll('#pagetabs a').forEach((x) => x.classList.toggle('active', x === a));
      el.querySelector('#ocrtext').textContent = pageText(result.pages[+a.dataset.page]);
    }; });
    const retry = el.querySelector('#retry');
    if (retry) retry.onclick = () => busy(retry, async () => { await post(`/api/documents/${id}/ocr/retry`); toast('OCR queued'); load(); });
    const ff = el.querySelector('#fields');
    if (ff && isTrust) ff.addEventListener('submit', (e) => {
      e.preventDefault();
      const v = formData(ff);
      const note = v.__note; delete v.__note;
      // Store only fields that differ from what OCR found, or that were corrected before.
      const fields = {};
      for (const [k, val] of Object.entries(v)) {
        const f = found[k];
        const orig = f ? f.normalized || f.value : '';
        if (val.trim() !== orig || Object.prototype.hasOwnProperty.call(corrected, k)) fields[k] = val.trim() === '' ? null : val.trim();
      }
      busy(ff.querySelector('button'), async () => { await post(`/api/documents/${id}/ocr/corrections`, { fields, note }); toast('Corrections saved. The original OCR output is kept.', 'success'); load(); });
    });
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

function pageText(pg) {
  if (!pg) return '';
  if (pg.error) return `⚠ This page could not be processed: ${pg.error}`;
  return (pg.source === 'pdf-text-layer' ? '[Embedded PDF text layer]\n' : '') + (pg.text || '').trim() || '(no text found on this page)';
}
