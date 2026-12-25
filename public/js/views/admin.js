import { html, get, post, put, del, pill, visitPill, visitWhen, payMethod, ocrPill, aiPill, roleLabel, taka, date, label, modal, busy, toast, showError, confirmBox } from '../ui.js';

const TABS = [['dashboard', 'Dashboard'], ['documents', 'Document setup'], ['users', 'Users'], ['properties', 'Properties'], ['verification', 'Verification'],
  ['ocr', 'OCR jobs'], ['payments', 'Reports & payments'], ['visits', 'Appointments & realtors'], ['settings', 'Settings']];

export async function render(el, { tab = 'dashboard' }) {
  if (!TABS.some(([k]) => k === tab)) tab = 'dashboard';
  el.innerHTML = String(html`<div class="page-head"><div><div class="kicker">Admin</div><h1>${TABS.find(([k]) => k === tab)[1]}</h1></div></div>
    <div class="tabs">${TABS.map(([k, l]) => html`<a href="#/admin/${k}" class="${tab === k ? 'active' : ''}">${l}</a>`)}</div><div id="tab"></div>`);
  const box = el.querySelector('#tab');
  return VIEWS[tab](box);
}

const VIEWS = { dashboard, documents, users, properties, verification, ocr, payments, visits, settings };

// ---------------- dashboard ----------------
async function dashboard(box) {
  const s = await get('/api/admin/stats');
  const tile = (n, l, href, cls = '') => html`<a class="stat ${cls}" href="${href}" style="color:inherit;text-decoration:none"><div class="n">${n}</div><div class="l">${l}</div></a>`;
  box.innerHTML = String(html`
    <div class="grid g4">
      ${tile(s.total_properties, 'Total properties', '#/admin/properties')}
      ${tile(s.pending_verifications, 'Pending verification', '#/admin/verification', s.pending_verifications ? 'attn' : '')}
      ${tile(s.verified_properties, `Verified (${s.published_properties} published)`, '#/admin/properties')}
      ${tile(s.rejected_properties, 'Rejected', '#/admin/properties')}
      ${tile(s.registered_users, 'Registered users', '#/admin/users')}
      ${tile(s.pending_transcriptions, 'Papers waiting for transcription', '#/transcription', s.pending_transcriptions ? 'attn' : '')}
      ${tile(s.pending_visits, 'Appointments awaiting a realtor', '#/admin/visits', s.pending_visits ? 'attn' : '')}
      ${tile(s.upcoming_visits, 'Confirmed upcoming appointments', '#/admin/visits')}
      ${tile(s.ai_reports_ready, `AI reports ready${s.ai_reports_failed ? ` (${s.ai_reports_failed} failed)` : ''}`, '#/admin/properties', s.ai_reports_failed ? 'alert' : '')}
      ${tile(s.pending_ocr, 'OCR jobs queued / running', '#/admin/ocr')}
      ${tile(s.failed_ocr, 'Failed OCR jobs', '#/admin/ocr', s.failed_ocr ? 'alert' : '')}
      ${tile(s.payments_to_confirm, 'Payments to confirm', '#/admin/payments', s.payments_to_confirm ? 'attn' : '')}
      ${tile(s.awaiting_seller, 'Waiting for seller corrections', '#/admin/properties')}
      ${tile(s.drafts, 'Drafts', '#/admin/properties')}
      ${tile(s.active_leads, 'Active realtor leads', '#/admin/visits')}
    </div>
    <div class="card mt2"><h3>Users by role</h3><div class="btn-row mt">${s.users_by_role.map((r) => html`<span class="pill info">${roleLabel(r.role)}: ${r.n}</span>`)}</div></div>`);
}

// ---------------- document configuration ----------------
async function documents(box) {
  const load = async () => {
    const [{ document_types: types }, { categories }] = await Promise.all([get('/api/document-types?all=1'), get('/api/document-categories')]);
    box.innerHTML = String(html`
      <div class="notice info small">This list drives the seller's upload form, the advocate's checklist and the transcription queue. Changes apply immediately: new types appear for sellers right away;
        deactivated types stop being requested but documents already uploaded against them are kept.</div>
      <div class="page-head"><h2 style="margin:0">Document types</h2><button class="btn primary" id="addType">+ Add document type</button></div>
      <div class="table-wrap"><table><thead><tr><th style="width:70px">Order</th><th>Document</th><th>Category / authority</th><th>Required</th><th>Active</th><th>OCR fields</th><th>Uploads</th><th></th></tr></thead><tbody>
      ${types.map((t, i) => html`<tr class="${t.is_active ? '' : 'inactive'}">
        <td><div class="btn-row"><button class="btn ghost sm" data-move="${i}" data-dir="-1" ${i === 0 ? 'disabled' : ''} title="Move up">↑</button><button class="btn ghost sm" data-move="${i}" data-dir="1" ${i === types.length - 1 ? 'disabled' : ''} title="Move down">↓</button></div></td>
        <td><b>${t.name}</b>${t.name_bn ? html`<div class="small bn muted">${t.name_bn}</div>` : ''}${t.description ? html`<div class="tiny muted" style="max-width:340px">${t.description}</div>` : ''}</td>
        <td class="small">${t.category || html`<span class="muted">—</span>`}</td>
        <td><label class="check"><input type="checkbox" data-toggle="is_required" data-id="${t.id}" ${t.is_required ? 'checked' : ''}> ${t.is_required ? 'Required' : 'Optional'}</label></td>
        <td><label class="check"><input type="checkbox" data-toggle="is_active" data-id="${t.id}" ${t.is_active ? 'checked' : ''}> ${t.is_active ? 'Active' : 'Inactive'}</label></td>
        <td class="small">${t.extraction_fields.length}</td>
        <td class="small">${t.usage_count}</td>
        <td><div class="btn-row"><button class="btn ghost sm" data-edit="${t.id}">Edit</button><button class="btn ghost sm" data-del="${t.id}" title="${t.usage_count ? 'In use: can only be deactivated' : 'Delete'}">${t.usage_count ? 'Deactivate' : 'Delete'}</button></div></td></tr>`)}
      </tbody></table></div>

      <div class="page-head mt2"><h2 style="margin:0">Categories / verification authorities</h2><button class="btn ghost" id="addCat">+ Add category</button></div>
      <div class="table-wrap"><table><thead><tr><th>Name</th><th>Description</th><th>Order</th><th>Types</th><th>Active</th><th></th></tr></thead><tbody>
      ${categories.map((c) => html`<tr class="${c.is_active ? '' : 'inactive'}"><td><b>${c.name}</b></td><td class="small">${c.description || ''}</td><td>${c.display_order}</td><td>${c.type_count}</td><td>${c.is_active ? 'Yes' : 'No'}</td>
        <td><div class="btn-row"><button class="btn ghost sm" data-editcat="${c.id}">Edit</button><button class="btn ghost sm" data-delcat="${c.id}">Delete</button></div></td></tr>`)}
      </tbody></table></div>`);

    const byId = (id) => types.find((t) => t.id === Number(id));
    box.querySelector('#addType').onclick = async () => { if (await typeModal(null, categories)) { toast('Document type added. Sellers will see it immediately.', 'success'); load(); } };
    box.querySelectorAll('[data-edit]').forEach((b) => { b.onclick = async () => { if (await typeModal(byId(b.dataset.edit), categories)) { toast('Saved', 'success'); load(); } }; });
    box.querySelectorAll('[data-toggle]').forEach((c) => { c.onchange = async () => {
      try { await put(`/api/admin/document-types/${c.dataset.id}`, { [c.dataset.toggle]: c.checked }); toast('Updated', 'success'); } catch (e) { showError(e); }
      load();
    }; });
    box.querySelectorAll('[data-move]').forEach((b) => { b.onclick = () => busy(b, async () => {
      const i = Number(b.dataset.move); const j = i + Number(b.dataset.dir);
      const ids = types.map((t) => t.id); [ids[i], ids[j]] = [ids[j], ids[i]];
      await post('/api/admin/document-types/reorder', { ids }); await load();
    }); });
    box.querySelectorAll('[data-del]').forEach((b) => { b.onclick = async () => {
      const t = byId(b.dataset.del);
      if (t.usage_count) {
        if (!(await confirmBox('Deactivate document type?', `"${t.name}" has ${t.usage_count} uploaded document(s), so it can't be deleted. Deactivating stops it being requested from sellers; existing uploads and their reviews are kept.`, 'Deactivate'))) return;
        await busy(b, () => put(`/api/admin/document-types/${t.id}`, { is_active: false }));
      } else {
        if (!(await confirmBox('Delete document type?', `"${t.name}" has never been used and will be removed permanently.`, 'Delete', true))) return;
        await busy(b, () => del(`/api/admin/document-types/${t.id}`));
      }
      load();
    }; });
    box.querySelector('#addCat').onclick = async () => { if (await catModal(null)) load(); };
    box.querySelectorAll('[data-editcat]').forEach((b) => { b.onclick = async () => { if (await catModal(categories.find((c) => c.id === Number(b.dataset.editcat)))) load(); }; });
    box.querySelectorAll('[data-delcat]').forEach((b) => { b.onclick = async () => {
      if (await confirmBox('Delete category?', 'Only possible when no document type uses it.', 'Delete', true)) { await busy(b, () => del(`/api/admin/document-categories/${b.dataset.delcat}`)); load(); }
    }; });
  };
  await load();
}

function fieldRow(f = { label: '', keywords: [], in_report: true, key: '' }) {
  return html`<tr data-row><td><input data-f="label" value="${f.label}" placeholder="e.g. Khatian no." required><input type="hidden" data-f="key" value="${f.key || ''}"></td>
    <td><input data-f="keywords" class="bn" value="${(f.keywords || []).join(', ')}" placeholder="খতিয়ান নং, Khatian No"></td>
    <td style="text-align:center"><input type="checkbox" data-f="in_report" ${f.in_report ? 'checked' : ''}></td>
    <td><button type="button" class="btn ghost sm" data-rmrow>✕</button></td></tr>`;
}

async function typeModal(t, categories) {
  const isNew = !t;
  t = t || { is_required: true, is_active: true, extraction_fields: [] };
  const p = modal({
    title: isNew ? 'Add document type' : `Edit: ${t.name}`, wide: true, submitLabel: isNew ? 'Add' : 'Save',
    body: html`
      <div class="form-grid">
        <div class="field"><label>Name (English)</label><input name="name" required maxlength="120" value="${t.name || ''}"></div>
        <div class="field"><label>Name (Bangla)</label><input name="name_bn" class="bn" maxlength="120" value="${t.name_bn || ''}"></div>
        <div class="field"><label>Category / verification authority</label><select name="category_id"><option value="">—</option>
          ${categories.map((c) => html`<option value="${c.id}" ${t.category_id === c.id ? 'selected' : ''}>${c.name}${c.is_active ? '' : ' (inactive)'}</option>`)}</select></div>
      </div>
      <div class="field"><label>Description <span class="hint">(what this document is, in plain words, shown to sellers)</span></label><textarea name="description" maxlength="2000">${t.description || ''}</textarea></div>
      <div class="field"><label>Upload instructions</label><textarea name="instructions" maxlength="2000">${t.instructions || ''}</textarea></div>
      <div class="btn-row mb"><label class="check"><input type="checkbox" name="is_required" ${t.is_required ? 'checked' : ''}> Required before submission</label>
        <label class="check"><input type="checkbox" name="is_active" ${t.is_active ? 'checked' : ''}> Active (shown to sellers)</label></div>
      <h4>OCR fields to extract</h4>
      <p class="tiny muted">For each piece of information, list the labels that appear before it on the document (Bangla and English, comma-separated). OCR takes the text after the label. "In report" lets buyers who unlock the Dolil Report see the value once the document is verified.</p>
      <div class="table-wrap mt"><table><thead><tr><th>Field</th><th>Labels to look for</th><th>In report</th><th></th></tr></thead><tbody id="frows">
        ${t.extraction_fields.map((f) => fieldRow(f))}</tbody></table></div>
      <button type="button" class="btn ghost sm mt" id="addrow">+ Add field</button>`,
    onSubmit: async (v, form) => {
      const extraction_fields = [...form.querySelectorAll('[data-row]')].map((r) => ({
        key: r.querySelector('[data-f=key]').value,
        label: r.querySelector('[data-f=label]').value,
        keywords: r.querySelector('[data-f=keywords]').value.split(',').map((s) => s.trim()).filter(Boolean),
        in_report: r.querySelector('[data-f=in_report]').checked,
      }));
      const body = { ...v, category_id: v.category_id || null, extraction_fields };
      return isNew ? post('/api/admin/document-types', body) : put(`/api/admin/document-types/${t.id}`, body);
    },
  });
  const m = document.querySelector('#modal-root .modal:last-child') || document.querySelector('#modal-root .modal');
  const rows = m.querySelector('#frows');
  const bindRm = () => rows.querySelectorAll('[data-rmrow]').forEach((b) => { b.onclick = () => b.closest('tr').remove(); });
  m.querySelector('#addrow').onclick = () => { rows.insertAdjacentHTML('beforeend', String(fieldRow())); bindRm(); };
  bindRm();
  return p;
}

function catModal(c) {
  const isNew = !c;
  c = c || { is_active: 1, display_order: 0 };
  return modal({
    title: isNew ? 'Add category' : `Edit category: ${c.name}`, submitLabel: 'Save',
    body: html`<div class="field"><label>Name</label><input name="name" required maxlength="80" value="${c.name || ''}"></div>
      <div class="field"><label>Description</label><input name="description" maxlength="500" value="${c.description || ''}"></div>
      <div class="field"><label>Display order</label><input name="display_order" type="number" min="0" value="${c.display_order}"></div>
      <label class="check"><input type="checkbox" name="is_active" ${c.is_active ? 'checked' : ''}> Active</label>`,
    onSubmit: (v) => (isNew ? post('/api/admin/document-categories', v) : put(`/api/admin/document-categories/${c.id}`, v)),
  });
}

// ---------------- users ----------------
async function users(box) {
  const load = async () => {
    const { users: list, roles } = await get('/api/admin/users');
    box.innerHTML = String(html`
      <div class="page-head"><p class="small muted">Advocate, transcription team and admin accounts can only be created here.</p><button class="btn primary" id="add">+ Create user</button></div>
      <div class="table-wrap"><table><thead><tr><th>Name</th><th>Email</th><th>Phone</th><th>Role</th><th>Status</th><th>Joined</th><th></th></tr></thead><tbody>
      ${list.map((u) => html`<tr class="${u.is_active ? '' : 'inactive'}"><td>${u.name}</td><td class="small">${u.email}</td><td class="small">${u.phone || ''}</td>
        <td><select data-role="${u.id}">${roles.map((r) => html`<option value="${r}" ${u.role === r ? 'selected' : ''}>${roleLabel(r)}</option>`)}</select></td>
        <td>${u.is_active ? html`<span class="pill ok">Active</span>` : html`<span class="pill bad">Deactivated</span>`}</td><td class="small">${date(u.created_at)}</td>
        <td><button class="btn ghost sm" data-active="${u.id}" data-val="${u.is_active ? 0 : 1}">${u.is_active ? 'Deactivate' : 'Activate'}</button></td></tr>`)}
      </tbody></table></div>`);
    box.querySelectorAll('[data-role]').forEach((s) => { s.onchange = async () => { try { await put(`/api/admin/users/${s.dataset.role}`, { role: s.value }); toast('Role updated', 'success'); } catch (e) { showError(e); } load(); }; });
    box.querySelectorAll('[data-active]').forEach((b) => { b.onclick = () => busy(b, async () => { await put(`/api/admin/users/${b.dataset.active}`, { is_active: b.dataset.val === '1' }); toast('Updated', 'success'); load(); }); });
    box.querySelector('#add').onclick = async () => {
      const ok = await modal({ title: 'Create user', submitLabel: 'Create',
        body: html`<div class="field"><label>Name</label><input name="name" required></div><div class="field"><label>Email</label><input name="email" type="email" required></div>
          <div class="field"><label>Phone</label><input name="phone"></div><div class="field"><label>Role</label><select name="role">${roles.map((r) => html`<option value="${r}" ${r === 'advocate' ? 'selected' : ''}>${roleLabel(r)}</option>`)}</select></div>
          <div class="field"><label>Temporary password</label><input name="password" required minlength="6"></div>`,
        onSubmit: (v) => post('/api/admin/users', v) });
      if (ok) { toast('User created', 'success'); load(); }
    };
  };
  await load();
}

// ---------------- properties ----------------
async function properties(box) {
  const load = async () => {
    const { properties: list } = await get('/api/admin/properties');
    box.innerHTML = String(list.length ? html`<div class="table-wrap"><table><thead><tr><th>Listing</th><th>Seller</th><th>Price</th><th>Docs</th><th>Status</th><th>Public</th><th>AI report</th><th></th></tr></thead><tbody>
      ${list.map((p) => html`<tr><td><b>${p.title}</b><div class="tiny muted">${p.area} · ${label(p.property_type)}</div></td><td class="small">${p.seller_name}</td><td>${taka(p.price)}</td>
        <td class="small">${p.documents.required_verified}/${p.documents.required_total} req. verified<br><span class="muted">${p.documents.uploaded_total} uploaded</span></td>
        <td>${pill(p.status)}${p.trust_score != null ? html`<div class="tiny muted">Score ${p.trust_score}</div>` : ''}</td>
        <td>${p.is_published ? html`<span class="pill ok">Live</span>` : html`<span class="pill pending">Hidden</span>`}</td>
        <td>${aiPill(p.ai_status || 'none', p.ai_source)}</td>
        <td><div class="btn-row"><a class="btn ghost sm" href="#/advocate/property/${p.id}">Details</a>
          ${p.status === 'approved' ? html`<button class="btn ${p.is_published ? 'ghost' : 'primary'} sm" data-pub="${p.id}" data-val="${p.is_published ? 0 : 1}">${p.is_published ? 'Unpublish' : 'Publish'}</button>` : ''}</div></td></tr>`)}
      </tbody></table></div>` : html`<div class="empty">No properties yet.</div>`);
    box.querySelectorAll('[data-pub]').forEach((b) => { b.onclick = () => busy(b, async () => { await post(`/api/admin/properties/${b.dataset.pub}/publish`, { published: b.dataset.val === '1' }); toast('Updated', 'success'); load(); }); });
  };
  await load();
}

// ---------------- verification monitor ----------------
async function verification(box) {
  const { properties: list } = await get('/api/advocate/properties?status=open');
  box.innerHTML = String(html`<p class="small muted mb">Listings currently with the advocate and the transcription team. Open one for papers, transcription, findings and the AI report (read-only for admins).</p>
    ${list.length ? html`<div class="table-wrap"><table><thead><tr><th>Listing</th><th>Required verified</th><th>Transcribed</th><th>Missing</th><th>OCR</th><th>Findings</th><th>Status</th><th></th></tr></thead><tbody>
    ${list.map((p) => html`<tr><td><b>${p.title}</b><div class="tiny muted">${p.seller_name} · submitted ${date(p.submitted_at)}</div></td>
      <td><div class="progress" style="width:120px"><div style="width:${p.documents.required_total ? Math.round((p.documents.required_verified / p.documents.required_total) * 100) : 0}%"></div></div><span class="tiny">${p.documents.required_verified}/${p.documents.required_total}</span></td>
      <td class="small">${p.documents.required_transcribed}/${p.documents.required_total}</td>
      <td class="small">${p.documents.missing_required.join(', ') || '—'}</td>
      <td>${p.ocr.failed ? html`<span class="pill bad">${p.ocr.failed} failed</span>` : ''} ${p.ocr.pending ? html`<span class="pill info">${p.ocr.pending} running</span>` : ''}</td>
      <td>${p.findings}</td><td>${pill(p.status)}</td><td><a class="btn ghost sm" href="#/advocate/property/${p.id}">Open</a></td></tr>`)}
    </tbody></table></div>` : html`<div class="empty">No listings awaiting verification.</div>`}`);
}

// ---------------- OCR ----------------
async function ocr(box) {
  let timer = null;
  let filter = '';
  const load = async () => {
    const { jobs } = await get(`/api/admin/ocr-jobs${filter ? `?status=${filter}` : ''}`);
    box.innerHTML = String(html`
      <div class="btn-row mb">${['', 'pending', 'processing', 'completed', 'failed'].map((s) => html`<button class="btn ${filter === s ? 'primary' : 'ghost'} sm" data-f="${s}">${s ? label(s) : 'All'}</button>`)}</div>
      ${jobs.length ? html`<div class="table-wrap"><table><thead><tr><th>Job</th><th>Document</th><th>Property</th><th>OCR status</th><th>Result</th><th>Verification</th><th>Queued</th><th></th></tr></thead><tbody>
      ${jobs.map((j) => html`<tr class="${j.is_latest ? '' : 'inactive'}"><td class="small">#${j.id} · try ${j.attempt}${j.is_latest ? '' : html`<br><span class="tiny">superseded</span>`}</td>
        <td><b>${j.document_type_name}</b><div class="tiny muted">${j.original_name}</div></td><td class="small">${j.property_title}</td>
        <td>${ocrPill(j)}${j.error_message ? html`<div class="tiny" style="color:var(--red);max-width:260px">${j.error_message}</div>` : ''}</td>
        <td class="small">${j.page_count ? `${j.page_count} page(s)` : ''}${j.mean_confidence != null ? html`<br>${j.mean_confidence}% conf.` : ''}</td>
        <td>${pill(j.verification_status)}</td><td class="small">${date(j.queued_at, true)}</td>
        <td><div class="btn-row"><a class="btn ghost sm" href="#/transcription/document/${j.document_id}">View</a>
          ${j.is_latest && j.status === 'failed' ? html`<button class="btn primary sm" data-retry="${j.document_id}">Retry</button>` : ''}</div></td></tr>`)}
      </tbody></table></div>` : html`<div class="empty">No OCR jobs${filter ? ` with status “${filter}”` : ''}.</div>`}`);
    box.querySelectorAll('[data-f]').forEach((b) => { b.onclick = () => { filter = b.dataset.f; load(); }; });
    box.querySelectorAll('[data-retry]').forEach((b) => { b.onclick = () => busy(b, async () => { await post(`/api/documents/${b.dataset.retry}/ocr/retry`); toast('OCR re-queued'); load(); }); });
    clearTimeout(timer);
    if (jobs.some((j) => ['pending', 'processing'].includes(j.status))) timer = setTimeout(() => load().catch(() => {}), 4000);
  };
  await load();
  return () => clearTimeout(timer);
}

// ---------------- payments ----------------
const PAY_ACTIONS = {
  unpaid: [['paid', 'Mark paid'], ['cancelled', 'Cancel']],
  payment_pending: [['report_unlocked', 'Confirm & unlock'], ['paid', 'Mark paid'], ['unpaid', 'Reject payment'], ['cancelled', 'Cancel']],
  paid: [['report_unlocked', 'Unlock report'], ['cancelled', 'Cancel']],
  report_unlocked: [['cancelled', 'Revoke']],
  cancelled: [],
};
async function payments(box) {
  const load = async () => {
    const { purchases } = await get('/api/admin/purchases');
    box.innerHTML = String(purchases.length ? html`<div class="table-wrap"><table><thead><tr><th>#</th><th>Buyer</th><th>Property</th><th>Amount</th><th>Payment</th><th>Status</th><th>Updated</th><th></th></tr></thead><tbody>
      ${purchases.map((p) => html`<tr><td>${p.id}</td><td>${p.buyer_name}<div class="tiny muted">${p.buyer_email}</div></td><td class="small">${p.title}</td><td>${taka(p.amount)}</td>
        <td class="small">${p.payment_method ? html`${payMethod(p.payment_method)}<br><code>${p.transaction_ref}</code>${p.duplicate_ref_count ? html`<div><span class="pill bad">ID used on ${p.duplicate_ref_count} other purchase${p.duplicate_ref_count > 1 ? 's' : ''}</span></div>` : ''}` : html`<span class="muted">not submitted</span>`}</td>
        <td>${pill(p.status)}${p.confirmed_by_name ? html`<div class="tiny muted">by ${p.confirmed_by_name}</div>` : ''}</td><td class="small">${date(p.updated_at, true)}</td>
        <td><div class="btn-row">${PAY_ACTIONS[p.status].map(([s, l]) => html`<button class="btn ${s === 'report_unlocked' ? 'primary' : 'ghost'} sm" data-pay="${p.id}" data-s="${s}">${l}</button>`)}</div></td></tr>`)}
      </tbody></table></div>` : html`<div class="empty">No report purchases yet.</div>`);
    box.querySelectorAll('[data-pay]').forEach((b) => { b.onclick = () => busy(b, async () => { await post(`/api/admin/purchases/${b.dataset.pay}/status`, { status: b.dataset.s }); toast('Payment updated', 'success'); load(); }); });
  };
  await load();
}

// ---------------- appointments & realtors ----------------
const VISIT_ACTIONS = { requested: [['approved', 'Confirm'], ['declined', 'Decline']], approved: [['completed', 'Mark shown'], ['no_show', 'No-show'], ['declined', 'Cancel']] };
async function visits(box) {
  const load = async () => {
    const [{ visits: vs }, { leads }, { realtors }] = await Promise.all([get('/api/admin/visits'), get('/api/admin/leads'), get('/api/admin/realtors')]);
    box.innerHTML = String(html`
      <h2>Realtors</h2>
      <p class="small muted mb">“Showed” goes up when a realtor marks a visit shown; “Sold” when they close a deal. Realtors set their own hours under My appointments.</p>
      ${realtors.length ? html`<div class="table-wrap"><table><thead><tr><th>Realtor</th><th>Showed</th><th>Sold</th><th>No-shows</th><th>Active deals</th><th>Profile</th></tr></thead><tbody>
      ${realtors.map((r) => html`<tr class="${r.is_active ? '' : 'inactive'}"><td><b>${r.name}</b><div class="tiny muted">${r.email}</div></td><td><b>${r.showings}</b></td><td><b>${r.sales}</b></td>
        <td>${r.no_shows}</td><td>${r.active_leads}</td>
        <td class="small">${r.is_listed ? html`<span class="pill ok">Taking bookings</span>` : html`<span class="pill pending">Not listed</span>`}
          <div class="tiny muted">${r.windows || 0} weekly window(s) · ${r.has_photo ? 'photo' : 'no photo'}</div></td></tr>`)}
      </tbody></table></div>` : html`<div class="empty">No realtor accounts yet.</div>`}

      <h2 class="mt2">Appointments</h2>
      ${vs.length ? html`<div class="table-wrap"><table><thead><tr><th>Property</th><th>Buyer</th><th>When (Bangladesh time)</th><th>Realtor</th><th>Status</th><th>Deal</th><th></th></tr></thead><tbody>
      ${vs.map((v) => html`<tr><td class="small"><b>${v.title}</b><div class="tiny muted">${v.area} · owner ${v.seller_name}</div></td><td class="small">${v.buyer_name}<div class="tiny muted">${v.buyer_phone || ''}</div></td>
        <td class="small">${visitWhen(v)}${v.message ? html`<div class="tiny muted">${v.message}</div>` : ''}</td><td class="small">${v.realtor_name || '—'}</td><td>${visitPill(v.status)}</td>
        <td>${v.lead_status ? pill(v.lead_status) : '—'}</td>
        <td><div class="btn-row">${(VISIT_ACTIONS[v.status] || []).map(([st, l]) => html`<button class="btn ghost sm" data-visit="${v.id}" data-s="${st}">${l}</button>`)}</div></td></tr>`)}
      </tbody></table></div>` : html`<div class="empty">No appointments yet.</div>`}

      <h2 class="mt2">Deals</h2>
      ${leads.length ? html`<div class="table-wrap"><table><thead><tr><th>Property</th><th>Buyer</th><th>Realtor</th><th>Stage</th><th>Notes</th><th>Updated</th></tr></thead><tbody>
      ${leads.map((l) => html`<tr><td class="small">${l.title}</td><td class="small">${l.buyer_name}</td><td class="small">${l.realtor_name}</td><td>${pill(l.status)}</td><td class="small">${l.notes || ''}</td><td class="small">${date(l.updated_at, true)}</td></tr>`)}
      </tbody></table></div>` : html`<div class="empty">No deals yet.</div>`}`);

    box.querySelectorAll('[data-visit]').forEach((b) => { b.onclick = () => busy(b, async () => { await put(`/api/visits/${b.dataset.visit}`, { status: b.dataset.s }); toast('Appointment updated', 'success'); load(); }); });
  };
  await load();
}

// ---------------- settings ----------------
async function settings(box) {
  const s = await get('/api/admin/settings');
  box.innerHTML = String(html`<form class="card" id="f" style="max-width:480px">
    <div class="field"><label>Report price (Tk)</label><input type="number" name="report_price" min="0" value="${s.report_price}" required>
      <span class="hint">Applies to listings approved from now on. Existing reports keep their price.</span></div>
    <label class="check mb"><input type="checkbox" name="paywall_enabled" ${s.paywall_enabled ? 'checked' : ''}> Buyers pay to open notarized documents and the full AI report</label>
    <div class="field"><label>Payment instructions for buyers</label><textarea name="payment_instructions" maxlength="1000" rows="4" placeholder="e.g. bKash merchant 01XXXXXXXXX (Payment, not Send Money). Use your email as the reference.">${s.payment_instructions || ''}</textarea>
      <span class="hint">Shown in the buyer's payment box. Buyers can't pay without this.</span></div>
    <button class="btn primary">Save</button></form>
    <div class="card" style="max-width:480px"><h3>AI report</h3><p class="small muted mt">${s.ai_mode === 'claude' ? 'Reports are written by Claude from the transcribed papers.' : 'No Claude credentials are configured, so reports are built without AI (same layout, rule-based cross-checks). Set ANTHROPIC_API_KEY on the server to turn AI on.'}</p></div>
    <div class="card" style="max-width:480px"><h3>Document requirements</h3><p class="small muted mt">Configured under <a href="#/admin/documents">Document setup</a>.</p></div>`);
  const f = box.querySelector('#f');
  f.addEventListener('submit', (e) => { e.preventDefault(); busy(f.querySelector('button'), async () => { await put('/api/admin/settings', { report_price: f.report_price.value, payment_instructions: f.payment_instructions.value, paywall_enabled: f.paywall_enabled.checked }); toast('Saved', 'success'); }); });
}

