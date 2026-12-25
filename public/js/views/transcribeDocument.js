// Transcription workspace: the PDF page on the left, that page's text on the right (starts as the OCR
// output). Save as draft or mark complete; the original OCR output is never changed. The transcriber
// also corrects the extracted fields (owner, dag, khatian…).
import { html, get, post, pill, ocrPill, transcriptionPill, date, label, busy, toast, formData } from '../ui.js';

export async function render(el, { id }, { state }) {
  const canEdit = state.user.role === 'transcriber';
  let timer = null;
  let current = 0;
  let pages = null;   // [{page, text, ocr}] edited in memory until saved
  let dirty = false;

  const load = async (keepEdits = false) => {
    const d = await get(`/api/documents/${id}`);
    const doc = d.document;
    const { job, result, correction } = d.ocr;
    const tr = d.transcription;
    const ocrPages = result ? result.pages : [];
    if (!keepEdits || !pages) {
      const ocrText = (n) => { const p = ocrPages.find((x) => x.page === n); return p ? p.text || '' : ''; };
      const base = tr && tr.pages.length ? tr.pages : ocrPages.length ? ocrPages.map((p) => ({ page: p.page, text: (p.text || '').trim() })) : [{ page: 1, text: '' }];
      pages = base.map((p) => ({ page: p.page, text: p.text, ocr: ocrText(p.page) }));
      dirty = false;
      if (current >= pages.length) current = 0;
    }
    const isPdf = doc.mime_type === 'application/pdf';
    const writable = canEdit && doc.is_current && ['submitted', 'under_review', 'requires_correction', 'approved'].includes(doc.property_status);
    const fieldDefs = d.type.extraction_fields || [];
    const found = (result && result.structured.fields) || {};
    const corrected = (correction && correction.corrected_fields) || {};
    const keys = [...new Set([...fieldDefs.map((f) => f.key), ...Object.keys(found), ...Object.keys(corrected)])];
    const labelOf = (k) => (fieldDefs.find((f) => f.key === k) || found[k] || {}).label || label(k);
    const pg = pages[current];
    const ocrInfo = ocrPages.find((x) => x.page === pg.page);

    el.innerHTML = String(html`
      <a href="#/transcription" class="small">← Transcription queue</a>
      <div class="page-head mt">
        <div><div class="kicker">${doc.property_title}</div><h1>${doc.document_type_name}</h1>
          <div class="btn-row mt">${transcriptionPill(doc.transcription_status)} ${ocrPill(job)} ${pill(doc.verification_status)}
            ${!doc.is_current ? html`<span class="pill bad">Older version (replaced)</span>` : ''}</div></div>
        <div class="btn-row">${['advocate', 'admin'].includes(state.user.role) ? html`<a class="btn ghost sm" href="#/advocate/document/${doc.id}">Advocate view</a>` : ''}
          <a class="btn ghost sm" href="${doc.file_url}" target="_blank" rel="noopener">Open original ↗</a></div>
      </div>
      ${job && job.status === 'failed' ? html`<div class="notice warn small">OCR could not read this file (${job.error_message}). Type the text from the page yourself${canEdit ? ', or re-run OCR' : ''}.
        ${canEdit ? html`<button class="btn ghost sm" id="retry">Re-run OCR</button>` : ''}</div>` : ''}
      ${job && ['pending', 'processing'].includes(job.status) ? html`<div class="notice info small">OCR is still reading this file. The text appears here when it finishes.</div>` : ''}

      <div class="tabs" id="pagetabs">${pages.map((p, i) => html`<a href="javascript:void 0" data-page="${i}" class="${i === current ? 'active' : ''}">Page ${p.page}${p.text.trim() ? '' : ' ·'}</a>`)}
        ${writable ? html`<a href="javascript:void 0" id="addpage" title="Add a page the OCR missed">+ page</a>` : ''}</div>
      <div class="review">
        <div class="viewer" data-doc="${doc.id}-${pg.page}">${isPdf
          ? html`<iframe src="${doc.file_url}#page=${pg.page}&view=FitH" title="Page ${pg.page}"></iframe>`
          : html`<div class="imgwrap"><img src="${doc.file_url}" alt="Original"></div>`}</div>
        <div>
          <div class="card">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px"><h3>Page ${pg.page} text</h3>
              <span class="tiny muted">${ocrInfo ? (ocrInfo.confidence != null ? `OCR confidence ${Math.round(ocrInfo.confidence)}%` : ocrInfo.source === 'pdf-text-layer' ? 'From the PDF text layer' : '') : ''}</span></div>
            <textarea id="ptext" class="bn transcript" ${writable ? '' : 'readonly'} spellcheck="false">${pg.text}</textarea>
            ${pg.ocr && pg.ocr.trim() !== pg.text.trim() ? html`<details class="mt"><summary class="small">Original OCR text for this page (kept unchanged)</summary><div class="ocr-text mt">${pg.ocr}</div></details>` : ''}
            ${writable ? html`<div class="field mt"><label for="tnote">Note (optional)</label><input id="tnote" maxlength="1000" placeholder="e.g. page 2 stamp unreadable"></div>
              <div class="btn-row"><button class="btn ghost" id="draft">Save draft</button><button class="btn primary" id="complete">Mark transcription complete</button>
                <span class="tiny muted" id="dirty">${dirty ? 'Unsaved changes' : ''}</span></div>` : ''}
            ${tr ? html`<p class="tiny muted mt">Last saved by ${tr.transcribed_by_name} on ${date(tr.created_at, true)}${tr.is_complete ? ' (complete)' : ' (draft)'}${tr.note ? ` · ${tr.note}` : ''}</p>` : ''}
          </div>

          <div class="card">
            <h3>Extracted details</h3>
            <p class="small muted">Left: what OCR found (kept unchanged). Right: the correct value from the paper.</p>
            ${keys.length ? html`<form id="fields"><div class="table-wrap mt"><table class="field-table"><thead><tr><th>Field</th><th>OCR found</th><th>Correct value</th></tr></thead><tbody>
              ${keys.map((k) => {
                const f = found[k];
                const has = Object.prototype.hasOwnProperty.call(corrected, k);
                return html`<tr class="${has ? 'corrected' : ''}"><td class="small"><b>${labelOf(k)}</b></td>
                  <td class="bn small">${f ? html`${f.value}${f.normalized && f.normalized !== f.value ? html`<div class="orig">→ ${f.normalized}</div>` : ''}` : html`<span class="muted">not found</span>`}</td>
                  <td><input class="bn" name="${k}" aria-label="${labelOf(k)}" value="${has ? corrected[k] ?? '' : f ? f.normalized || f.value : ''}" ${canEdit ? '' : 'disabled'}></td></tr>`;
              })}</tbody></table></div>
              ${canEdit ? html`<button class="btn ghost sm mt">Save details</button>` : ''}
              ${correction ? html`<p class="tiny muted mt">Last corrected by ${correction.corrected_by_name} on ${date(correction.created_at, true)}</p>` : ''}</form>`
              : html`<p class="small muted mt">No fields are configured for this paper type.</p>`}
          </div>

          ${d.transcriptions.length ? html`<div class="card"><h3>Saves</h3><ul class="timeline mt">${d.transcriptions.slice(0, 10).map((t) => html`<li>${t.is_complete ? 'Completed' : 'Draft'} · ${t.transcribed_by_name}<br><span class="tiny muted">${date(t.created_at, true)}</span>${t.note ? html`<br><span class="small">${t.note}</span>` : ''}</li>`)}</ul></div>` : ''}
        </div>
      </div>`);

    const ta = el.querySelector('#ptext');
    ta.oninput = () => { pages[current].text = ta.value; dirty = true; const di = el.querySelector('#dirty'); if (di) di.textContent = 'Unsaved changes'; };
    el.querySelectorAll('#pagetabs [data-page]').forEach((a) => { a.onclick = () => { current = +a.dataset.page; load(true); }; });
    const add = el.querySelector('#addpage');
    if (add) add.onclick = () => { pages.push({ page: Math.max(...pages.map((p) => p.page)) + 1, text: '', ocr: '' }); current = pages.length - 1; dirty = true; load(true); };
    const save = (complete) => async (e) => {
      const note = el.querySelector('#tnote').value;
      await busy(e.target, async () => {
        await post(`/api/documents/${id}/transcription`, { pages: pages.map(({ page, text }) => ({ page, text })), complete, note });
        toast(complete ? 'Transcription complete' : 'Draft saved', 'success');
        await load(false);
      });
    };
    const dr = el.querySelector('#draft'); if (dr) dr.onclick = save(false);
    const cp = el.querySelector('#complete'); if (cp) cp.onclick = save(true);
    const rt = el.querySelector('#retry');
    if (rt) rt.onclick = () => busy(rt, async () => { await post(`/api/documents/${id}/ocr/retry`); toast('OCR queued'); load(false); });
    const ff = el.querySelector('#fields');
    if (ff && canEdit) ff.addEventListener('submit', (e) => {
      e.preventDefault();
      const v = formData(ff);
      const fields = {};
      for (const [k, val] of Object.entries(v)) {
        const f = found[k];
        const orig = f ? f.normalized || f.value : '';
        if (val.trim() !== orig || Object.prototype.hasOwnProperty.call(corrected, k)) fields[k] = val.trim() === '' ? null : val.trim();
      }
      busy(ff.querySelector('button'), async () => { await post(`/api/documents/${id}/ocr/corrections`, { fields }); toast('Details saved. The original OCR output is kept.', 'success'); load(true); });
    });

    clearTimeout(timer);
    if (job && ['pending', 'processing'].includes(job.status) && !dirty) timer = setTimeout(() => load(false).catch(() => {}), 3000);
  };
  await load();
  return () => clearTimeout(timer);
}
