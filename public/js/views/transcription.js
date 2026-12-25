import { html, get, transcriptionPill, ocrPill, pill, date } from '../ui.js';

const TABS = [['open', 'To do'], ['in_progress', 'In progress'], ['completed', 'Completed']];

export async function render(el, _p, { query }) {
  const status = query.get('status') || 'open';
  const { documents } = await get(`/api/transcription/documents?status=${status}`);
  el.innerHTML = String(html`
    <div class="page-head"><div><div class="kicker">Transcription team</div><h1>Transcription queue</h1>
      <p class="lead">Open a paper to see each PDF page next to its OCR text. Correct the text until it matches the page, then mark it complete. The AI report is built from your text.</p></div></div>
    <div class="tabs">${TABS.map(([k, l]) => html`<a href="#/transcription?status=${k}" class="${status === k ? 'active' : ''}">${l}</a>`)}</div>
    ${documents.length ? html`<div class="table-wrap"><table><thead><tr><th>Paper</th><th>Listing</th><th>OCR</th><th>Pages</th><th>Transcription</th><th>Advocate</th><th>Last saved</th><th></th></tr></thead><tbody>
      ${documents.map((d) => html`<tr>
        <td><b>${d.document_type_name}</b><div class="tiny muted">${d.original_name}</div></td>
        <td class="small">${d.property_title}<div class="tiny muted">${d.area}</div></td>
        <td>${ocrPill(d.ocr_status ? { status: d.ocr_status, error_message: d.ocr_error } : null)}${d.mean_confidence != null ? html`<div class="tiny muted">${d.mean_confidence}% confidence</div>` : ''}</td>
        <td class="small">${d.page_count || '—'}</td>
        <td>${transcriptionPill(d.transcription_status)}</td>
        <td>${pill(d.verification_status)}</td>
        <td class="small">${d.last_by ? html`${d.last_by}<div class="tiny muted">${date(d.last_at, true)}</div>` : '—'}</td>
        <td><a class="btn primary sm" href="#/transcription/document/${d.id}">${d.transcription_status === 'completed' ? 'View' : 'Transcribe'}</a></td></tr>`)}
    </tbody></table></div>` : html`<div class="empty">Nothing here right now.</div>`}`);
}
