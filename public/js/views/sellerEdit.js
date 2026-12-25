// Seller listing editor. The document section is generated from the document types returned by the
// API (configured by admins), so new or changed document requirements appear with no frontend change.
import { html, get, post, put, del, pill, ocrPill, date, bytes, busy, toast, showError, confirmBox, formData, label, sqft, yesNo } from '../ui.js';

const TYPES = ['flat', 'apartment', 'plot', 'house', 'duplex', 'commercial'];
const EDITABLE = ['draft', 'requires_correction'];
const ACCEPT = '.pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png';

export async function render(el, { id }) {
  if (!id) return renderNew(el);
  let timer = null;
  const load = async () => {
    const d = await get(`/api/seller/properties/${id}`);
    draw(el, d, load);
    const running = d.checklist.items.some((i) => i.document && i.document.ocr && ['pending', 'processing'].includes(i.document.ocr.status));
    clearTimeout(timer);
    if (running) timer = setTimeout(() => load().catch(() => {}), 4000);
  };
  await load();
  return () => clearTimeout(timer);
}

function propertyForm(p = {}) {
  const isPlot = p.property_type === 'plot';
  return html`
    <div class="form-grid">
      <div class="field" style="grid-column:1/-1"><label>Listing title</label><input name="title" required maxlength="150" value="${p.title || ''}" placeholder="e.g. 3-bed flat near Mirpur DOHS gate"></div>
      <div class="field"><label>Property type</label><select name="property_type" id="ptype">${TYPES.map((t) => html`<option value="${t}" ${p.property_type === t ? 'selected' : ''}>${label(t)}</option>`)}</select></div>
      <div class="field"><label>Area / neighbourhood</label><input name="area" required maxlength="120" value="${p.area || ''}" placeholder="e.g. Mirpur DOHS"></div>
      <div class="field"><label>City</label><input name="city" maxlength="80" value="${p.city || 'Dhaka'}"></div>
      <div class="field" style="grid-column:1/-1"><label>Address <span class="hint">(house, road, block; shown on the listing; area and city are added from the fields above)</span></label><input name="address" maxlength="300" placeholder="e.g. House 12, Road 5" value="${p.address || ''}"></div>
      <div class="field"><label>Square feet (total)</label><input name="size_sqft" type="number" min="1" required value="${p.size_sqft ?? ''}"></div>
      <div class="field flat-only" ${isPlot ? 'hidden' : ''}><label>Carpet area (sq ft)</label><input name="carpet_area_sqft" type="number" min="1" value="${p.carpet_area_sqft ?? ''}"></div>
      <div class="field flat-only" ${isPlot ? 'hidden' : ''}><label>Actual livable area (sq ft)</label><input name="livable_area_sqft" type="number" min="1" value="${p.livable_area_sqft ?? ''}"></div>
      <div class="field flat-only" ${isPlot ? 'hidden' : ''}><label>Parking</label><select name="has_parking"><option value="">—</option>
        <option value="yes" ${p.has_parking === true ? 'selected' : ''}>Yes, with parking</option><option value="no" ${p.has_parking === false ? 'selected' : ''}>No parking</option></select></div>
      <div class="field flat-only" ${isPlot ? 'hidden' : ''}><label>Bedrooms</label><input name="bedrooms" type="number" min="0" max="50" value="${p.bedrooms ?? ''}"></div>
      <div class="field flat-only" ${isPlot ? 'hidden' : ''}><label>Bathrooms</label><input name="bathrooms" type="number" min="0" max="50" value="${p.bathrooms ?? ''}"></div>
      <div class="field flat-only" ${isPlot ? 'hidden' : ''}><label>Floor</label><input name="floor" type="number" min="-5" max="200" value="${p.floor ?? ''}"></div>
      <div class="field"><label>Asking price (Tk)</label><input name="price" type="number" min="1" required value="${p.price ?? ''}"></div>
      <div class="field" style="grid-column:1/-1"><label>Description</label><textarea name="description" maxlength="5000">${p.description || ''}</textarea></div>
    </div>`;
}
function bindType(form) {
  const sel = form.querySelector('#ptype');
  sel.onchange = () => form.querySelectorAll('.flat-only').forEach((f) => { f.hidden = sel.value === 'plot'; });
}

async function renderNew(el) {
  const { document_types: types } = await get('/api/document-types');
  el.innerHTML = String(html`
    <a href="#/seller" class="small">← My listings</a>
    <div class="page-head mt"><div><div class="kicker">Step 1 of 2 · Property details</div><h1>New listing</h1>
      <p class="lead">Save the details as a draft first. Next you'll upload the documents; you can come back any time before submitting.</p></div></div>
    <div class="grid" style="grid-template-columns:1.6fr 1fr">
      <form class="card" id="f">${propertyForm()}<button class="btn primary">Save draft & continue to documents →</button></form>
      <div class="card"><h3>Documents you'll need</h3><p class="small muted">Have these ready (scans or clear phone photos):</p>
        <div class="mt">${types.map((t) => html`<div class="row"><span>${t.name}${t.name_bn ? html`<br><span class="tiny muted bn">${t.name_bn}</span>` : ''}</span>${t.is_required ? html`<span class="pill warn">Required</span>` : html`<span class="pill pending">Optional</span>`}</div>`)}</div></div>
    </div>`);
  const form = el.querySelector('#f');
  bindType(form);
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    busy(form.querySelector('button'), async () => {
      const { property } = await post('/api/seller/properties', formData(form));
      toast('Draft saved', 'success');
      location.hash = `#/seller/property/${property.id}`;
    });
  });
}

function docCard(item, editable) {
  const { type: t, document: d } = item;
  const st = d ? d.verification_status : null;
  const flagged = st === 'rejected' || st === 'requires_correction';
  const cls = !d ? (t.is_required ? 'missing' : '') : flagged ? 'flagged' : 'done';
  const canUpload = editable && t.is_active !== false && st !== 'verified';
  return html`
    <div class="doc-item ${cls}">
      <div>
        <h4>${t.name} ${t.name_bn ? html`<span class="bn muted" style="font-weight:500">· ${t.name_bn}</span>` : ''}</h4>
        <div class="meta">
          ${t.is_active === false ? html`<span class="pill pending">No longer requested</span>` : t.is_required ? html`<span class="pill warn">Required</span>` : html`<span class="pill pending">Optional</span>`}
          ${t.category ? html`<span class="tiny muted">${t.category}</span>` : ''}
        </div>
        ${t.description ? html`<p class="small mt">${t.description}</p>` : ''}
        ${t.instructions ? html`<details><summary>How to upload this</summary><p class="mt">${t.instructions}</p></details>` : ''}
        ${d ? html`<div class="meta mt">
            <span class="small">📄 <a href="/api/documents/${d.id}/file" target="_blank" rel="noopener">${d.original_name || 'file'}</a> · ${bytes(d.file_size)} · ${date(d.uploaded_at, true)}</span></div>
          <div class="meta">${pill(st)} ${ocrPill(d.ocr)}</div>
          ${d.verification_notes ? html`<div class="notice ${flagged ? 'bad' : 'info'} mt small"><b>Advocate's note:</b> ${d.verification_notes}</div>` : ''}`
        : html`<p class="small muted mt">${t.is_required ? 'Not uploaded yet' : 'Optional — upload if it applies to this property'}</p>`}
      </div>
      <div>${canUpload ? html`<label class="btn ${d ? 'ghost' : 'primary'} sm upload-btn">${d ? 'Replace file' : 'Upload'}
          <input type="file" accept="${ACCEPT}" data-type="${t.id}"></label><div class="tiny muted mt">PDF, JPG or PNG · max 15 MB</div>` : ''}</div>
    </div>`;
}

function draw(el, d, reload) {
  const p = d.property;
  const editable = EDITABLE.includes(p.status);
  const s = d.checklist.summary;
  const lastCorrection = d.history.find((h) => h.action === 'correction_requested');
  el.innerHTML = String(html`
    <a href="#/seller" class="small">← My listings</a>
    <div class="page-head mt">
      <div><div class="kicker">Listing #${p.id}</div><h1>${p.title}</h1><div class="btn-row mt">${pill(p.status)} ${p.is_published ? html`<span class="pill ok">Live on marketplace</span>` : ''}</div></div>
      <div class="btn-row">${p.is_published ? html`<a class="btn ghost" href="#/property/${p.id}">View public page</a>` : ''}
        ${editable ? html`<button class="btn primary" id="submit">${p.status === 'requires_correction' ? 'Resubmit for verification' : 'Submit for verification'}</button>` : ''}</div>
    </div>
    ${p.status === 'requires_correction' && lastCorrection ? html`<div class="notice bad"><b>The advocate asked for corrections:</b> ${lastCorrection.notes}</div>` : ''}
    ${['submitted', 'under_review'].includes(p.status) ? html`<div class="notice info">Your listing is with the advocate and the transcription team. The advocate checks each paper; you'll see each result below.</div>` : ''}
    ${p.status === 'rejected' ? html`<div class="notice bad">This listing was rejected. ${d.history.find((h) => h.action === 'rejected')?.notes || ''}</div>` : ''}

    <div class="card">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap">
        ${editable
    ? html`<div><div class="kicker">Step 2 · Documents</div><h2 style="margin:0">Upload your property papers</h2>
          <p class="small muted">Text is read automatically (Bangla and English) for the transcription team. Uploading does not verify a document: an advocate checks every one.</p></div>`
    : html`<div><div class="kicker">Documents</div><h2 style="margin:0">Your property papers</h2>
          <p class="small muted">${p.status === 'approved' ? 'Every required paper was checked by an advocate.' : p.status === 'rejected' ? 'The advocate\'s decision on each paper is shown below.' : 'An advocate is checking these. Each paper shows its result as soon as it is reviewed.'}</p></div>`}
        <div style="min-width:220px"><div class="progress"><div style="width:${s.required_total ? Math.round((s.required_uploaded / s.required_total) * 100) : 100}%"></div></div>
          <div class="small muted mt">${s.required_uploaded} of ${s.required_total} required documents uploaded</div></div>
      </div>
      ${s.missing_required.length && editable ? html`<div class="notice warn mt small">Still needed before you can submit: <b>${s.missing_required.join(', ')}</b></div>` : ''}
      <div class="mt">${d.checklist.items.map((i) => docCard(i, editable))}</div>
      ${d.checklist.retired.length ? html`<h4 class="mt2">Previously uploaded (document type no longer requested)</h4><div class="mt">${d.checklist.retired.map((i) => docCard(i, false))}</div>` : ''}
    </div>

    <div class="card">
      <h3>Photos</h3>
      ${!d.images.length ? html`<p class="small muted">No photos yet. Listings with clear photos get more buyer interest.</p>` : ''}
      <div class="thumbs mt">${d.images.map((i) => html`<div class="t"><img src="${i.url}" alt="">${editable ? html`<button data-delimg="${i.id}">✕</button>` : ''}</div>`)}</div>
      ${editable ? html`<label class="btn ghost sm upload-btn mt">+ Add photos<input type="file" id="imgs" multiple accept=".jpg,.jpeg,.png,image/jpeg,image/png"></label><span class="tiny muted"> Up to 10 JPG/PNG images, 8 MB each</span>` : ''}
    </div>

    <div class="card">
      <h3>Property details</h3>
      ${editable ? html`<form id="f" class="mt">${propertyForm(p)}<button class="btn ghost">Save changes</button></form>` : html`<p class="small muted">Details are locked while the listing is being verified.</p>
        <dl class="kv mt"><dt>Area</dt><dd>${p.area}, ${p.city}</dd><dt>Type</dt><dd>${label(p.property_type)}</dd><dt>Square feet</dt><dd>${sqft(p.size_sqft)}</dd>
          <dt>Carpet area</dt><dd>${sqft(p.carpet_area_sqft)}</dd><dt>Actual livable</dt><dd>${sqft(p.livable_area_sqft)}</dd><dt>Parking</dt><dd>${yesNo(p.has_parking)}</dd>
          <dt>Price</dt><dd>Tk ${Number(p.price).toLocaleString('en-IN')}</dd></dl>`}
    </div>

    ${d.history.length ? html`<div class="card"><h3>History</h3><ul class="timeline mt">${d.history.map((h) => html`<li><b>${label(h.action)}</b> · ${h.by_name} · ${date(h.created_at, true)}${h.notes ? html`<br><span class="muted">${h.notes}</span>` : ''}</li>`)}</ul></div>` : ''}
    ${p.status === 'draft' ? html`<p class="mt"><button class="btn ghost sm" id="deldraft">Delete draft</button></p>` : ''}`);

  el.querySelectorAll('input[type=file][data-type]').forEach((inp) => {
    inp.onchange = async () => {
      const file = inp.files[0];
      if (!file) return;
      if (file.size > 15 * 1024 * 1024) return toast('File is larger than 15 MB', 'error');
      const fd = new FormData();
      fd.append('file', file);
      const lbl = inp.closest('label');
      lbl.firstChild.textContent = 'Uploading…';
      try {
        await post(`/api/seller/properties/${p.id}/documents/${inp.dataset.type}`, fd);
        toast('Uploaded. Reading the text in the background…', 'success');
      } catch (e) { showError(e); }
      reload();
    };
  });
  const imgs = el.querySelector('#imgs');
  if (imgs) imgs.onchange = async () => {
    const fd = new FormData();
    [...imgs.files].forEach((f) => fd.append('images', f));
    try { await post(`/api/seller/properties/${p.id}/images`, fd); toast('Photos added', 'success'); } catch (e) { showError(e); }
    reload();
  };
  el.querySelectorAll('[data-delimg]').forEach((b) => { b.onclick = async () => { try { await del(`/api/seller/properties/${p.id}/images/${b.dataset.delimg}`); } catch (e) { showError(e); } reload(); }; });

  const form = el.querySelector('#f');
  if (form) {
    bindType(form);
    form.addEventListener('submit', (e) => { e.preventDefault(); busy(form.querySelector('button'), async () => { await put(`/api/seller/properties/${p.id}`, formData(form)); toast('Saved', 'success'); reload(); }); });
  }
  const submit = el.querySelector('#submit');
  if (submit) submit.onclick = async () => {
    if (!(await confirmBox('Submit for verification?', 'An advocate will review each document. You will not be able to edit the listing while it is under review.', 'Submit'))) return;
    await busy(submit, async () => { await post(`/api/seller/properties/${p.id}/submit`); toast('Submitted for verification', 'success'); });
    reload();
  };
  const dd = el.querySelector('#deldraft');
  if (dd) dd.onclick = async () => {
    if (!(await confirmBox('Delete this draft?', 'This cannot be undone.', 'Delete', true))) return;
    await busy(dd, async () => { await del(`/api/seller/properties/${p.id}`); location.hash = '#/seller'; });
  };
}
