// End-to-end API test: starts a server against a THROWAWAY Postgres schema (created and dropped by
// this test, so it is safe to point at your Supabase project) and runs the full workflow with real OCR.
//   TEST_DATABASE_URL (or DATABASE_URL)  Postgres / Supabase connection string
//   E2E_REAL_R2=1                        use the real R2 bucket from R2_* variables (test files stay in the bucket);
//                                        otherwise an in-memory S3-compatible server is used with the real R2 driver.
// Run with:  npm run test:e2e
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const { Client: PgClient } = require('pg');
const fakeS3 = require('./fakeS3');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const FIX = path.join(__dirname, 'fixtures');
const PORT = 3900 + Math.floor(Math.random() * 90);
const BASE = `http://localhost:${PORT}`;
const SCHEMA = `jd_e2e_${Date.now().toString(36)}`;
const DB_URL = process.env.TEST_DATABASE_URL || process.env.DATABASE_URL;

let passed = 0;
const step = async (name, fn) => {
  try { await fn(); passed++; console.log(`  ✓ ${name}`); } catch (e) { console.error(`  ✗ ${name}\n    ${e.stack || e.message}`); throw e; }
};

class Client {
  constructor() { this.cookie = ''; }
  async req(method, url, body) {
    const headers = { 'X-Requested-With': 'JomirDalal' };
    if (this.cookie) headers.Cookie = this.cookie;
    let payload;
    if (body instanceof FormData) payload = body;
    else if (body !== undefined) { headers['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
    const res = await fetch(BASE + url, { method, headers, body: payload });
    const set = res.headers.get('set-cookie');
    if (set) this.cookie = set.split(';')[0];
    const ct = res.headers.get('content-type') || '';
    const data = ct.includes('json') ? await res.json() : await res.arrayBuffer();
    return { status: res.status, data };
  }
  get(u) { return this.req('GET', u); }
  post(u, b = {}) { return this.req('POST', u, b); }
  put(u, b) { return this.req('PUT', u, b); }
  del(u) { return this.req('DELETE', u); }
  async login(email, password = 'password123') {
    const r = await this.post('/api/auth/login', { email, password });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    return this;
  }
  upload(url, field, file) {
    const fd = new FormData();
    fd.append(field, new Blob([fs.readFileSync(path.join(FIX, file))]), file);
    return this.req('POST', url, fd);
  }
}
const ok = (r, code = 200) => { assert.equal(r.status, code, `expected ${code}, got ${r.status}: ${JSON.stringify(r.data)}`); return r.data; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitOcr(client, docId, timeoutMs = 120000) {
  const t0 = Date.now();
  for (;;) {
    const d = ok(await client.get(`/api/documents/${docId}`));
    if (d.ocr.job && ['completed', 'failed'].includes(d.ocr.job.status)) return d;
    if (Date.now() - t0 > timeoutMs) throw new Error(`OCR for doc ${docId} did not finish`);
    await sleep(700);
  }
}

async function main() {
  if (!DB_URL) throw new Error('Set TEST_DATABASE_URL (or DATABASE_URL) to a Postgres/Supabase connection string');
  let s3 = null;
  const storageEnv = {};
  if (process.env.E2E_REAL_R2 !== '1') {
    s3 = await fakeS3.start('jd-test');
    Object.assign(storageEnv, { STORAGE_DRIVER: 'r2', R2_ENDPOINT: s3.endpoint, R2_BUCKET: 'jd-test', R2_ACCOUNT_ID: '', R2_ACCESS_KEY_ID: 'test', R2_SECRET_ACCESS_KEY: 'test' });
  }
  console.log(`Database schema: ${SCHEMA} (dropped afterwards) · Storage: ${s3 ? `R2 driver → in-memory S3 at ${s3.endpoint}` : `real R2 bucket ${process.env.R2_BUCKET}`}`);
  const server = spawn(process.execPath, ['server/index.js'], {
    cwd: ROOT,
    env: { ...process.env, ...storageEnv, PORT: String(PORT), DATABASE_URL: DB_URL, DATABASE_SCHEMA: SCHEMA, OCR_POLL_MS: '300', SEED_DEMO: '1' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  server.stdout.on('data', (d) => { log += d; });
  server.stderr.on('data', (d) => { log += d; });
  try {
    for (let i = 0; i < 50 && !log.includes('running at'); i++) await sleep(200);
    assert.ok(log.includes('running at'), `server did not start:\n${log}`);

    const admin = await new Client().login('admin@jomirdalal.test', 'admin123');
    const seller = await new Client().login('seller@jomirdalal.test');
    const trust = await new Client().login('trust@jomirdalal.test');
    const buyer = await new Client().login('buyer@jomirdalal.test');
    const realtor = await new Client().login('realtor@jomirdalal.test');
    const anon = new Client();
    let newTypeId; let pid; const docIds = {};

    console.log('\nWorkflow');
    await step('1. Admin creates a new document type (no code change)', async () => {
      const cats = ok(await admin.get('/api/document-categories')).categories;
      const d = ok(await admin.post('/api/admin/document-types', {
        name: 'Utility Bill', name_bn: 'ইউটিলিটি বিল', description: 'Latest electricity bill for the flat', category_id: cats[0].id,
        is_required: true, extraction_fields: [{ label: 'Account no.', keywords: ['হিসাব নং', 'Account No'], in_report: false }],
      }), 201);
      newTypeId = d.document_type.id;
      assert.equal(d.document_type.extraction_fields[0].key, 'account_no');
    });
    await step('2. Seller creates a property listing (draft)', async () => {
      const d = ok(await seller.post('/api/seller/properties', { title: '3-bed flat, Mirpur DOHS', property_type: 'flat', area: 'Mirpur DOHS', size_sqft: 1450, bedrooms: 3, bathrooms: 3, floor: 5, price: 13500000 }), 201);
      pid = d.property.id;
      assert.equal(d.property.status, 'draft');
      ok(await seller.upload(`/api/seller/properties/${pid}/images`, 'images', 'deed-p2.png'), 201);
    });
    await step('3. New document type appears automatically in the seller checklist', async () => {
      const d = ok(await seller.get(`/api/seller/properties/${pid}`));
      const names = d.checklist.items.map((i) => i.type.name);
      assert.ok(names.includes('Utility Bill'));
      assert.ok(d.checklist.summary.missing_required.includes('Utility Bill'));
    });
    await step('Seller cannot submit with missing required documents', async () => {
      const r = await seller.post(`/api/seller/properties/${pid}/submit`);
      assert.equal(r.status, 400);
      assert.ok(r.data.missing.length >= 7);
    });
    await step('Unsupported file is rejected at upload', async () => {
      const r = await seller.upload(`/api/seller/properties/${pid}/documents/1`, 'file', 'not-a-pdf.pdf');
      assert.equal(r.status, 400);
    });
    await step('4. Seller uploads every required document and submits', async () => {
      const { items } = ok(await seller.get(`/api/seller/properties/${pid}`)).checklist;
      for (const i of items.filter((x) => x.type.is_required)) {
        const file = i.type.name === 'Registered Deed' ? 'scanned-deed.pdf' : i.type.name === 'Mutation / Khatian' ? 'khatian.png' : i.type.name === 'DCR' ? 'blank.png' : 'deed-p1.png';
        docIds[i.type.name] = ok(await seller.upload(`/api/seller/properties/${pid}/documents/${i.type.id}`, 'file', file), 201).document_id;
      }
      ok(await seller.post(`/api/seller/properties/${pid}/submit`));
      if (s3) {
        const keys = [...s3.objects.keys()];
        assert.ok(keys.filter((k) => k.startsWith(`documents/property-${pid}/`)).length >= 8, 'documents stored in R2');
        assert.ok(keys.some((k) => k.startsWith(`images/property-${pid}/`)), 'image stored in R2');
      }
    });
    let deed;
    await step('5-6. OCR runs in the background and extracts Bangla + English text from a 2-page scanned PDF', async () => {
      deed = await waitOcr(trust, docIds['Registered Deed']);
      assert.equal(deed.ocr.job.status, 'completed', deed.ocr.job.error_message);
      const res = deed.ocr.result;
      assert.equal(res.page_count, 2);
      assert.match(res.raw_text, /দলিল/);
      const f = res.structured.fields;
      assert.equal(f.document_number.normalized, '1234/2015');
      assert.equal(f.registration_date.normalized, '2015-03-12');
      assert.equal(f.khatian_no.normalized, '456');
      assert.equal(f.dag_no.normalized, '789');
      assert.match(f.mouza.value, /পল্লবী/);
      const kh = await waitOcr(trust, docIds['Mutation / Khatian']);
      assert.equal(kh.ocr.result.structured.fields.owner_name.value, 'Rahim Uddin');
    });
    await step('OCR completion does NOT verify the document', async () => {
      assert.equal(deed.document.verification_status, 'pending');
    });
    await step('Blank scan: OCR fails with a clear error, original kept', async () => {
      const d = await waitOcr(trust, docIds.DCR);
      assert.equal(d.ocr.job.status, 'failed');
      assert.match(d.ocr.job.error_message, /No readable text/);
      const file = await trust.get(`/api/documents/${docIds.DCR}/file`);
      assert.equal(file.status, 200);
      assert.deepEqual(Buffer.from(file.data), fs.readFileSync(path.join(FIX, 'blank.png')), 'original streamed back from R2 unchanged');
    });
    await step('Trust team retries the failed OCR job (new attempt, still failing for a blank page)', async () => {
      ok(await trust.post(`/api/documents/${docIds.DCR}/ocr/retry`), 202);
      const d = await waitOcr(trust, docIds.DCR);
      assert.equal(d.ocr.job.attempt, 2);
      assert.equal(d.ocr.jobs.length, 2);
    });
    await step('7-8. Trust team edits incorrect OCR output; original extraction preserved', async () => {
      const kh = docIds['Mutation / Khatian'];
      const r = ok(await trust.post(`/api/documents/${kh}/ocr/corrections`, { fields: { mutation_case_no: '2231/IX-I/2016', jl_no: '27' }, note: 'OCR read IX as 1X' }), 201);
      assert.equal(r.ocr.correction.corrected_fields.mutation_case_no, '2231/IX-I/2016');
      assert.notEqual(r.ocr.result.structured.fields.mutation_case_no.value, '2231/IX-I/2016');
      const r2 = await seller.post(`/api/documents/${kh}/ocr/corrections`, { fields: { x: 'y' } });
      assert.equal(r2.status, 403);
    });
    await step('9. Trust team rejects a document (requires correction) → seller replaces it', async () => {
      ok(await trust.post(`/api/documents/${docIds.DCR}/review`, { status: 'requires_correction', notes: 'Blank scan, please upload a clear copy' }));
      const r = await trust.post(`/api/trust/properties/${pid}/decision`, { decision: 'approve' });
      assert.equal(r.status, 400, 'approval must be blocked');
      ok(await trust.post(`/api/trust/properties/${pid}/request-correction`, { notes: 'Please re-upload the DCR' }));
      const typeId = ok(await seller.get(`/api/seller/properties/${pid}`)).checklist.items.find((i) => i.type.name === 'DCR').type.id;
      const blocked = await seller.post(`/api/seller/properties/${pid}/submit`);
      assert.equal(blocked.status, 400);
      docIds.DCR = ok(await seller.upload(`/api/seller/properties/${pid}/documents/${typeId}`, 'file', 'khatian.png'), 201).document_id;
      ok(await seller.post(`/api/seller/properties/${pid}/submit`));
    });
    await step('Only trust team can record decisions (admin/seller blocked)', async () => {
      assert.equal((await admin.post(`/api/documents/${docIds.DCR}/review`, { status: 'verified' })).status, 403);
      assert.equal((await seller.post(`/api/documents/${docIds.DCR}/review`, { status: 'verified' })).status, 403);
    });
    await step('10. Trust team verifies all required documents, adds findings, approves', async () => {
      const d = ok(await trust.get(`/api/trust/properties/${pid}`));
      for (const i of d.checklist.items.filter((x) => x.document)) ok(await trust.post(`/api/documents/${i.document.id}/review`, { status: 'verified', notes: 'Matches Sub-Registry volume' }));
      ok(await trust.post(`/api/trust/properties/${pid}/findings`, { title: 'Deed chain complete since 1998', severity: 'ok', document_type_id: 1 }), 201);
      ok(await trust.post(`/api/trust/properties/${pid}/findings`, { title: 'Old loan, released 2019', severity: 'warning', visible_in_report: true }), 201);
      const r = ok(await trust.post(`/api/trust/properties/${pid}/decision`, { decision: 'approve', trust_score: 82, notes: 'Clean title, one released loan.' }));
      assert.equal(r.trust_score, 82);
    });
    await step('11. Property is visible to buyers (and to anonymous browsing)', async () => {
      const list = ok(await anon.get('/api/properties?q=Mirpur')).properties;
      assert.ok(list.some((p) => p.id === pid));
      assert.equal(ok(await anon.get(`/api/properties?type=plot`)).properties.length, 0);
      assert.ok(ok(await anon.get(`/api/properties?max_price=14000000`)).properties.length >= 1);
    });
    let purchase;
    await step('12. Buyer sees report preview without extracted data, requests the full report', async () => {
      const prev = ok(await buyer.get(`/api/properties/${pid}/report`));
      assert.equal(prev.unlocked, false);
      assert.ok(!prev.findings);
      assert.ok(prev.documents.every((d) => !d.extracted));
      purchase = ok(await buyer.post(`/api/properties/${pid}/report/purchase`), 201).purchase;
      assert.equal(purchase.status, 'unpaid');
      const paid = ok(await buyer.post(`/api/purchases/${purchase.id}/pay`, { payment_method: 'bkash', transaction_ref: 'TX123' })).purchase;
      assert.equal(paid.status, 'payment_pending');
    });
    await step('Buyer cannot access original documents', async () => {
      assert.equal((await buyer.get(`/api/documents/${docIds['Registered Deed']}/file`)).status, 404);
      assert.equal((await buyer.get(`/api/documents/${docIds['Registered Deed']}`)).status, 404);
      assert.equal((await anon.get(`/api/documents/${docIds['Registered Deed']}/file`)).status, 401);
    });
    await step('13. Admin confirms payment and unlocks report; buyer sees verified, report-approved fields only', async () => {
      ok(await admin.post(`/api/admin/purchases/${purchase.id}/status`, { status: 'report_unlocked' }));
      const full = ok(await buyer.get(`/api/properties/${pid}/report`));
      assert.equal(full.unlocked, true);
      const deedDoc = full.documents.find((d) => d.name === 'Registered Deed');
      assert.ok(deedDoc.extracted.some((f) => f.value === '1234/2015'));
      const khDoc = full.documents.find((d) => d.name === 'Mutation / Khatian');
      assert.ok(khDoc.extracted.some((f) => f.value === '2231/IX-I/2016' && f.corrected_by_reviewer), 'corrected value shown');
      const util = full.documents.find((d) => d.name === 'Utility Bill');
      assert.equal(util.extracted.length, 0, 'fields not marked in_report are hidden');
      assert.equal(full.findings.length, 2);
    });
    let visitId;
    await step('14. Buyer requests a visit; seller accepts', async () => {
      const date = new Date(Date.now() + 3 * 864e5).toISOString().slice(0, 10);
      visitId = ok(await buyer.post(`/api/properties/${pid}/visits`, { preferred_date: date, preferred_time: '11:30', message: 'Weekend please' }), 201).visit.id;
      assert.equal((await buyer.post(`/api/properties/${pid}/visits`, { preferred_date: date, preferred_time: '12:00' })).status, 409);
      ok(await seller.put(`/api/visits/${visitId}`, { status: 'approved', response_note: 'See you then' }));
    });
    let leadId;
    await step('15. Admin assigns a realtor', async () => {
      const realtors = ok(await admin.get('/api/admin/realtors')).realtors;
      leadId = ok(await admin.post('/api/admin/leads', { visit_request_id: visitId, realtor_id: realtors[0].id }), 201).lead.id;
    });
    await step('16. Realtor accepts the lead and updates deal status', async () => {
      let leads = ok(await realtor.get('/api/realtor/leads')).leads;
      assert.equal(leads[0].buyer_phone, null, 'contact hidden before accepting');
      ok(await realtor.post(`/api/realtor/leads/${leadId}/respond`, { accept: true }));
      ok(await realtor.post(`/api/realtor/leads/${leadId}/status`, { status: 'negotiation', note: 'Price talks' }));
      ok(await realtor.post(`/api/realtor/leads/${leadId}/status`, { status: 'deal_in_progress', note: 'Bayna paid' }));
      leads = ok(await realtor.get('/api/realtor/leads')).leads;
      assert.equal(leads[0].status, 'deal_in_progress');
      assert.ok(leads[0].buyer_phone);
      assert.equal(leads[0].history.length, 4);
    });

    console.log('\nDocument configuration changes');
    await step('Admin deactivates a type: it disappears for sellers, existing uploads stay', async () => {
      ok(await admin.put(`/api/admin/document-types/${newTypeId}`, { is_active: false }));
      const active = ok(await seller.get('/api/document-types')).document_types;
      assert.ok(!active.some((t) => t.id === newTypeId));
      const tp = ok(await trust.get(`/api/trust/properties/${pid}`));
      assert.ok(tp.checklist.retired.some((i) => i.type.id === newTypeId && i.document), 'old upload still listed');
      const rep = ok(await buyer.get(`/api/properties/${pid}/report`));
      assert.ok(rep.documents.some((d) => d.name === 'Utility Bill'));
    });
    await step('Used document type cannot be deleted; unused one can', async () => {
      assert.equal((await admin.del(`/api/admin/document-types/${newTypeId}`)).status, 409);
      const t = ok(await admin.post('/api/admin/document-types', { name: 'Temp', extraction_fields: [] }), 201).document_type;
      ok(await admin.del(`/api/admin/document-types/${t.id}`));
    });
    await step('Admin changes an optional document to required → new listings must upload it', async () => {
      const types = ok(await admin.get('/api/document-types?all=1')).document_types;
      const mortgage = types.find((t) => t.name === 'Mortgage / Loan Clearance');
      assert.equal(mortgage.is_required, false);
      ok(await admin.put(`/api/admin/document-types/${mortgage.id}`, { is_required: true }));
      const p2 = ok(await seller.post('/api/seller/properties', { title: 'Plot', property_type: 'plot', area: 'Purbachal', size_sqft: 3600, price: 9000000 }), 201).property.id;
      const s = ok(await seller.get(`/api/seller/properties/${p2}`)).checklist.summary;
      assert.ok(s.missing_required.includes('Mortgage / Loan Clearance'));
    });
    await step('Admin reorders document types', async () => {
      const ids = ok(await admin.get('/api/document-types?all=1')).document_types.map((t) => t.id).reverse();
      ok(await admin.post('/api/admin/document-types/reorder', { ids }));
      assert.deepEqual(ok(await admin.get('/api/document-types?all=1')).document_types.map((t) => t.id), ids);
    });

    console.log('\nAccess control');
    await step('Non-admins cannot change document configuration', async () => {
      assert.equal((await seller.post('/api/admin/document-types', { name: 'X' })).status, 403);
      assert.equal((await trust.put('/api/admin/document-types/1', { is_active: false })).status, 403);
      assert.equal((await anon.get('/api/admin/stats')).status, 401);
    });
    await step("Another seller cannot see or modify someone else's property or documents", async () => {
      const other = new Client();
      ok(await other.post('/api/auth/register', { name: 'Other Seller', email: 'other@x.test', password: 'secret123', role: 'seller' }), 201);
      assert.equal((await other.get(`/api/seller/properties/${pid}`)).status, 403);
      assert.equal((await other.put(`/api/seller/properties/${pid}`, { title: 'hack' })).status, 403);
      assert.equal((await other.get(`/api/documents/${docIds['Registered Deed']}/file`)).status, 404);
      assert.equal((await other.upload(`/api/seller/properties/${pid}/documents/1`, 'file', 'deed-p1.png')).status, 403);
    });
    await step('Public sign-up cannot create admin or trust accounts', async () => {
      assert.equal((await new Client().post('/api/auth/register', { name: 'x', email: 'evil@x.test', password: 'secret123', role: 'admin' })).status, 400);
    });
    await step('Mutating requests without the CSRF header are refused', async () => {
      const res = await fetch(`${BASE}/api/admin/document-types`, { method: 'POST', headers: { Cookie: admin.cookie, 'Content-Type': 'application/json' }, body: '{"name":"x"}' });
      assert.equal(res.status, 403);
    });
    await step('Unapproved properties cannot be published', async () => {
      const draft = ok(await admin.get('/api/admin/properties')).properties.find((p) => p.status === 'draft');
      assert.equal((await admin.post(`/api/admin/properties/${draft.id}/publish`, { published: true })).status, 409);
    });
    await step('Admin dashboard stats', async () => {
      const s = ok(await admin.get('/api/admin/stats'));
      assert.equal(s.verified_properties, 1);
      assert.ok(s.registered_users >= 6);
    });

    console.log(`\nAll ${passed} checks passed.`);
  } finally {
    server.kill();
    if (s3) s3.server.close();
    const pg = new PgClient({ connectionString: DB_URL, ssl: process.env.DATABASE_SSL === 'disable' ? false : { rejectUnauthorized: false } });
    await pg.connect();
    await pg.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
    await pg.end();
  }
}

main().catch((e) => { console.error(`\n${e.message}\nFailed after ${passed} passing checks.`); process.exit(1); });
