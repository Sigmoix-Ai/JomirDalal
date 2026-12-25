// Buyer "See documents" page: each paper with the advocate's verification and the notarized copy.
// A buyer can also ask for the papers to be verified again; the request goes to the seller.
import { html, get, post, modal, toast, date } from '../ui.js';
import { unlockBox } from './unlock.js';

const RQ = { open: ['warn', 'Waiting for the seller'], responded: ['ok', 'Seller answered'] };

export async function render(el, { id }, { state, refresh }) {
  const isBuyer = state.user && state.user.role === 'buyer';
  const [d, mine] = await Promise.all([
    get(`/api/properties/${id}/documents`),
    isBuyer ? get(`/api/properties/${id}/reverification`) : { requests: [] },
  ]);
  const canAsk = isBuyer && d.property.status === 'approved' && d.property.is_published;

  el.innerHTML = String(html`
    <a href="#/property/${id}" class="small">← ${d.property.title}</a>
    <div class="page-head mt"><div><div class="kicker">Documents</div><h1>Property papers</h1>
      <p class="lead">Each paper was checked by an advocate, who also keeps a notarized copy. You see the notarized copies, never the seller's own uploads.</p></div>
      ${canAsk ? html`<button class="btn ghost" id="ask">↻ Request verification again</button>` : ''}</div>
    ${!d.unlocked ? html`<div id="unlock"></div>` : ''}
    <div class="card">
      ${d.documents.length ? d.documents.map((doc) => html`
        <div class="docrow">
          <div><b>${doc.name}</b>${doc.name_bn ? html` <span class="bn muted small">· ${doc.name_bn}</span>` : ''}
            <div class="tiny muted">${doc.category || ''}${doc.required ? '' : ' · optional'}</div></div>
          <div class="ticks">
            <span class="tick ${doc.status === 'verified' ? 'on' : ''}" title="${doc.verified_by ? `Verified by ${doc.verified_by} on ${date(doc.verified_at)}` : ''}">
              ${doc.status === 'verified' ? '✓' : '·'} Verified${doc.verified_by ? html`<span class="tiny muted"> by ${doc.verified_by}</span>` : ''}</span>
            <span class="tick ${doc.notarized ? 'on' : ''}">${doc.notarized ? '✓' : '·'} Notarized</span>
          </div>
          <div>${doc.notarized_url ? html`<a class="btn ghost sm" href="${doc.notarized_url}" target="_blank" rel="noopener">Open notarized copy</a>`
            : doc.notarized ? html`<span class="tiny muted">${d.unlocked ? 'Available once verified' : '🔒 Unlock to open'}</span>` : ''}</div>
        </div>`) : html`<p class="muted">No papers yet.</p>`}
    </div>
    ${mine.requests.length ? html`<div class="card mt"><h3>Your verification requests</h3>
      ${mine.requests.map((q) => html`<div class="rq">
        <div><b>${q.document_type_name || 'All papers'}</b> <span class="pill ${RQ[q.status][0]}">${RQ[q.status][1]}</span>
          <span class="tiny muted">· asked ${date(q.created_at, true)}</span></div>
        <div class="small">${q.message}</div>
        ${q.seller_response ? html`<div class="answer"><b>Seller:</b> ${q.seller_response} <span class="tiny muted">· ${date(q.responded_at, true)}</span></div>` : ''}
      </div>`)}</div>` : ''}
    <p class="disclaimer">A notarized copy is a certified copy of the paper the seller provided. "Verified" means a JomirDalal advocate checked it. Consult a lawyer before paying any bayna.</p>`);

  if (!d.unlocked) unlockBox(el.querySelector('#unlock'), id, { isBuyer, refresh, what: 'open the notarized copies and read the full AI report' });
  const ask = el.querySelector('#ask');
  if (ask) ask.onclick = async () => {
    const ok = await modal({
      title: 'Request verification again', submitLabel: 'Send request',
      body: html`<p class="small muted mb">Your request goes to the seller, who sees your name and your reason. They can have the papers checked again and answer you here.</p>
        <div class="field"><label for="rq-doc">Which paper?</label><select id="rq-doc" name="document_id">
          <option value="">All papers</option>${d.documents.map((doc) => html`<option value="${doc.id}">${doc.name}</option>`)}</select></div>
        <div class="field"><label for="rq-msg">Why do you want it checked again?</label>
          <textarea id="rq-msg" name="message" maxlength="1000" required placeholder="For example: the owner name on the khatian looks different from the deed"></textarea></div>`,
      onSubmit: (v) => post(`/api/properties/${id}/reverification`, { document_id: v.document_id || undefined, message: v.message }),
    });
    if (ok) { toast('Request sent to the seller.', 'success'); refresh(); }
  };
}
