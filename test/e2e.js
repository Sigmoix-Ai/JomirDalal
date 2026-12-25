// End-to-end API test for workflow v2 (docs/WORKFLOW_V2.md). Starts a server against a THROWAWAY Postgres
// schema (created and dropped by this test, so it is safe to point at your Supabase project) and runs the
// whole flow with real OCR:
//   seller → R2 → OCR → transcription team → advocate (verify + notarized copy) → AI report →
//   buyer (documents, report, booking) → realtor (confirm, shown, sale).
//   TEST_DATABASE_URL (or DATABASE_URL)  Postgres / Supabase connection string
//   E2E_REAL_R2=1                        use the real R2 bucket from R2_* variables (test files stay in the bucket);
//                                        otherwise an in-memory S3-compatible server is used with the real R2 driver.
// The AI report runs in template mode (no Claude call, no cost).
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
const pgSsl = () => (process.env.DATABASE_SSL === 'disable' ? false : { rejectUnauthorized: false });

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
const dhakaDate = (iso) => new Date(Date.parse(iso) + 6 * 3600e3); // read with getUTC*()

async function waitOcr(client, docId, timeoutMs = 120000) {
  const t0 = Date.now();
  for (;;) {
    const d = ok(await client.get(`/api/documents/${docId}`));
    if (d.ocr.job && ['completed', 'failed'].includes(d.ocr.job.status)) return d;
    if (Date.now() - t0 > timeoutMs) throw new Error(`OCR for doc ${docId} did not finish`);
    await sleep(700);
  }
}
async function waitAi(client, pid, timeoutMs = 30000) {
  const t0 = Date.now();
  for (;;) {
    const d = ok(await client.get(`/api/advocate/properties/${pid}`));
    if (['ready', 'failed'].includes(d.ai_report.status)) return d.ai_report;
    if (Date.now() - t0 > timeoutMs) throw new Error('AI report did not finish');
    await sleep(300);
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
    env: { ...process.env, ...storageEnv, PORT: String(PORT), DATABASE_URL: DB_URL, DATABASE_SCHEMA: SCHEMA, OCR_POLL_MS: '300', SEED_DEMO: '1', AI_REPORT: 'template' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  server.stdout.on('data', (d) => { log += d; });
  server.stderr.on('data', (d) => { log += d; });
  const db = new PgClient({ connectionString: DB_URL, ssl: pgSsl() });
  try {
    for (let i = 0; i < 50 && !log.includes('running at'); i++) await sleep(200);
    assert.ok(log.includes('running at'), `server did not start:\n${log}`);
    await db.connect();
    await db.query(`SET search_path TO ${SCHEMA}`);

    const admin = await new Client().login('admin@jomirdalal.test', 'admin123');
    const seller = await new Client().login('seller@jomirdalal.test');
    const advocate = await new Client().login('advocate@jomirdalal.test');
    const transcriber = await new Client().login('transcriber@jomirdalal.test');
    const buyer = await new Client().login('buyer@jomirdalal.test');
    const realtor = await new Client().login('realtor@jomirdalal.test');
    const realtor2 = await new Client().login('realtor2@jomirdalal.test');
    const anon = new Client();
    let newTypeId; let pid; const docIds = {};

    console.log('\nSeller');
    await step('1. Admin creates a new document type (no code change)', async () => {
      const cats = ok(await admin.get('/api/document-categories')).categories;
      const d = ok(await admin.post('/api/admin/document-types', {
        name: 'Utility Bill', name_bn: 'ইউটিলিটি বিল', description: 'Latest electricity bill for the flat', category_id: cats[0].id,
        is_required: true, extraction_fields: [{ label: 'Account no.', keywords: ['হিসাব নং', 'Account No'], in_report: false }],
      }), 201);
      newTypeId = d.document_type.id;
      assert.equal(d.document_type.extraction_fields[0].key, 'account_no');
    });
    await step('2. Seller lists a flat with square feet, carpet area, livable area and parking', async () => {
      const bad = await seller.post('/api/seller/properties', { title: 'x', property_type: 'flat', area: 'Mirpur', size_sqft: 1000, carpet_area_sqft: 1200, price: 1 });
      assert.equal(bad.status, 400, 'carpet area larger than the total is refused');
      const d = ok(await seller.post('/api/seller/properties', { title: '3-bed flat, Mirpur DOHS', property_type: 'flat', area: 'Mirpur DOHS', size_sqft: 1450,
        carpet_area_sqft: 1200, livable_area_sqft: 1050, has_parking: 'yes', bedrooms: 3, bathrooms: 3, floor: 5, price: 13500000 }), 201);
      pid = d.property.id;
      assert.equal(d.property.status, 'draft');
      assert.equal(d.property.carpet_area_sqft, 1200);
      assert.equal(d.property.livable_area_sqft, 1050);
      assert.equal(d.property.has_parking, true);
      ok(await seller.upload(`/api/seller/properties/${pid}/images`, 'images', 'deed-p2.png'), 201);
    });
    await step('3. New document type appears in the seller checklist; missing papers block submission', async () => {
      const d = ok(await seller.get(`/api/seller/properties/${pid}`));
      assert.ok(d.checklist.summary.missing_required.includes('Utility Bill'));
      assert.equal((await seller.post(`/api/seller/properties/${pid}/submit`)).status, 400);
      assert.equal((await seller.upload(`/api/seller/properties/${pid}/documents/1`, 'file', 'not-a-pdf.pdf')).status, 400, 'fake PDF refused');
    });
    await step('4. Seller uploads every required paper (stored in R2) and submits', async () => {
      const { items } = ok(await seller.get(`/api/seller/properties/${pid}`)).checklist;
      for (const i of items.filter((x) => x.type.is_required)) {
        const file = i.type.name === 'Registered Deed' ? 'scanned-deed.pdf' : i.type.name === 'Mutation / Khatian' ? 'khatian.png' : i.type.name === 'DCR' ? 'blank.png' : 'deed-p1.png';
        docIds[i.type.name] = ok(await seller.upload(`/api/seller/properties/${pid}/documents/${i.type.id}`, 'file', file), 201).document_id;
      }
      ok(await seller.post(`/api/seller/properties/${pid}/submit`));
      if (s3) assert.ok([...s3.objects.keys()].filter((k) => k.startsWith(`documents/property-${pid}/`)).length >= 8, 'documents stored in R2');
    });

    console.log('\nOCR and transcription team');
    let deed;
    await step('5. OCR reads Bangla + English from a 2-page scanned PDF; it verifies nothing', async () => {
      deed = await waitOcr(transcriber, docIds['Registered Deed']);
      assert.equal(deed.ocr.job.status, 'completed', deed.ocr.job.error_message);
      assert.equal(deed.ocr.result.page_count, 2);
      assert.equal(deed.ocr.result.structured.fields.khatian_no.normalized, '456');
      assert.equal(deed.document.verification_status, 'pending');
      assert.equal(deed.document.transcription_status, 'pending');
      const kh = await waitOcr(transcriber, docIds['Mutation / Khatian']);
      assert.equal(kh.ocr.result.structured.fields.owner_name.value, 'Rahim Uddin');
    });
    await step('Blank scan: OCR fails clearly, original kept byte-for-byte', async () => {
      const d = await waitOcr(transcriber, docIds.DCR);
      assert.equal(d.ocr.job.status, 'failed');
      assert.match(d.ocr.job.error_message, /No readable text/);
      const file = await transcriber.get(`/api/documents/${docIds.DCR}/file`);
      assert.deepEqual(Buffer.from(file.data), fs.readFileSync(path.join(FIX, 'blank.png')));
    });
    await step('6. Transcription queue lists the submitted papers (staff only)', async () => {
      const q = ok(await transcriber.get('/api/transcription/documents')).documents;
      assert.ok(q.some((d) => d.id === docIds['Registered Deed'] && d.page_count === 2));
      assert.equal((await buyer.get('/api/transcription/documents')).status, 403);
    });
    await step('7. Transcriber saves a draft, then completes page-by-page text; OCR output stays unchanged', async () => {
      const docId = docIds['Registered Deed'];
      const pages = deed.ocr.result.pages.map((p) => ({ page: p.page, text: p.text || '' }));
      ok(await transcriber.post(`/api/documents/${docId}/transcription`, { pages, complete: false }), 201);
      assert.equal(ok(await transcriber.get(`/api/documents/${docId}`)).document.transcription_status, 'in_progress');
      pages[0].text = `${pages[0].text}\n[corrected by transcriber]`;
      ok(await transcriber.post(`/api/documents/${docId}/transcription`, { pages, complete: true, note: 'Checked against the scan' }), 201);
      const d = ok(await transcriber.get(`/api/documents/${docId}`));
      assert.equal(d.document.transcription_status, 'completed');
      assert.match(d.transcription.pages[0].text, /corrected by transcriber/);
      assert.doesNotMatch(d.ocr.result.raw_text, /corrected by transcriber/, 'original OCR untouched');
      assert.equal(d.transcriptions.length, 2, 'every save is kept');
      assert.equal((await transcriber.post(`/api/documents/${docId}/transcription`, { pages: [{ page: 1, text: ' ' }], complete: true })).status, 400, 'empty text cannot be completed');
      assert.equal((await seller.post(`/api/documents/${docId}/transcription`, { pages, complete: true })).status, 403);
      assert.equal((await advocate.post(`/api/documents/${docId}/transcription`, { pages, complete: true })).status, 403);
    });
    await step('8. Transcriber corrects extracted fields; original extraction preserved', async () => {
      const kh = docIds['Mutation / Khatian'];
      const r = ok(await transcriber.post(`/api/documents/${kh}/ocr/corrections`, { fields: { mutation_case_no: '2231/IX-I/2016', jl_no: '27' }, note: 'OCR read IX as 1X' }), 201);
      assert.equal(r.ocr.correction.corrected_fields.mutation_case_no, '2231/IX-I/2016');
      assert.notEqual(r.ocr.result.structured.fields.mutation_case_no.value, '2231/IX-I/2016');
      assert.equal((await seller.post(`/api/documents/${kh}/ocr/corrections`, { fields: { x: 'y' } })).status, 403);
    });

    console.log('\nAdvocate');
    await step('9. Advocate flags the blank DCR → seller replaces it and resubmits', async () => {
      ok(await advocate.post(`/api/documents/${docIds.DCR}/review`, { status: 'requires_correction', notes: 'Blank scan, please upload a clear copy' }));
      ok(await advocate.post(`/api/advocate/properties/${pid}/request-correction`, { notes: 'Please re-upload the DCR' }));
      const typeId = ok(await seller.get(`/api/seller/properties/${pid}`)).checklist.items.find((i) => i.type.name === 'DCR').type.id;
      assert.equal((await seller.post(`/api/seller/properties/${pid}/submit`)).status, 400, 'flagged paper must be replaced first');
      docIds.DCR = ok(await seller.upload(`/api/seller/properties/${pid}/documents/${typeId}`, 'file', 'khatian.png'), 201).document_id;
      ok(await seller.post(`/api/seller/properties/${pid}/submit`));
    });
    await step('Only advocates record decisions (admin, transcriber, seller blocked)', async () => {
      for (const c of [admin, transcriber, seller]) assert.equal((await c.post(`/api/documents/${docIds.DCR}/review`, { status: 'verified' })).status, 403);
    });
    await step('10. Advocate uploads notarized copies (stored privately in R2)', async () => {
      ok(await advocate.upload(`/api/documents/${docIds['Registered Deed']}/notarized`, 'file', 'deed-p1.png'), 201);
      ok(await advocate.upload(`/api/documents/${docIds['Mutation / Khatian']}/notarized`, 'file', 'khatian.png'), 201);
      assert.equal((await transcriber.upload(`/api/documents/${docIds.DCR}/notarized`, 'file', 'khatian.png')).status, 403);
      if (s3) assert.ok([...s3.objects.keys()].some((k) => k.startsWith(`notarized/property-${pid}/`)), 'notarized copy in R2');
      const d = ok(await advocate.get(`/api/documents/${docIds['Registered Deed']}`));
      assert.equal(d.document.has_notarized, true);
      assert.equal(d.document.notarized_by_name, 'Advocate Nasrin Akter');
      assert.equal(d.document.storage_key, undefined, 'storage keys never sent to the browser');
    });
    await step('11. Approval needs every required paper verified AND transcribed', async () => {
      const d = ok(await advocate.get(`/api/advocate/properties/${pid}`));
      for (const i of d.checklist.items.filter((x) => x.document)) ok(await advocate.post(`/api/documents/${i.document.id}/review`, { status: 'verified', notes: 'Matches Sub-Registry volume' }));
      const r = await advocate.post(`/api/advocate/properties/${pid}/decision`, { decision: 'approve' });
      assert.equal(r.status, 400);
      assert.ok(r.data.missing.some((m) => /transcription not completed/.test(m)), JSON.stringify(r.data));
      for (const i of d.checklist.items.filter((x) => x.document && x.type.name !== 'Registered Deed')) {
        const doc = ok(await transcriber.get(`/api/documents/${i.document.id}`));
        const pages = doc.ocr.result && doc.ocr.result.pages.length
          ? doc.ocr.result.pages.map((p) => ({ page: p.page, text: p.text || 'typed by hand' })) : [{ page: 1, text: 'typed by hand' }];
        ok(await transcriber.post(`/api/documents/${i.document.id}/transcription`, { pages, complete: true }), 201);
      }
    });
    let ai;
    await step('12. Advocate generates a draft AI report before approving (template mode: no AI call)', async () => {
      ok(await advocate.post(`/api/advocate/properties/${pid}/ai-report`), 202);
      ai = await waitAi(advocate, pid);
      assert.equal(ai.status, 'ready', ai.error);
      assert.equal(ai.source, 'template');
      for (const k of ['headline', 'summary_en', 'summary_bn', 'key_facts', 'cross_checks', 'red_flags', 'missing_or_unclear', 'buyer_questions']) assert.ok(k in ai.report, k);
      assert.ok(ai.report.cross_checks.some((c) => c.item === 'Khatian no.'), `khatian number compared across papers: ${JSON.stringify(ai.report.cross_checks)}`);
      assert.ok(ai.report.key_facts.some((f) => f.value === '1234/2015'), 'deed number among the key facts');
      assert.equal((await transcriber.post(`/api/advocate/properties/${pid}/ai-report`)).status, 403);
    });
    await step('13. Advocate adds findings and approves; the AI report is rebuilt', async () => {
      ok(await advocate.post(`/api/advocate/properties/${pid}/findings`, { title: 'Deed chain complete since 1998', severity: 'ok', document_type_id: 1 }), 201);
      ok(await advocate.post(`/api/advocate/properties/${pid}/findings`, { title: 'Old loan, released 2019', severity: 'warning' }), 201);
      const r = ok(await advocate.post(`/api/advocate/properties/${pid}/decision`, { decision: 'approve', trust_score: 82, notes: 'Clean title, one released loan.' }));
      assert.equal(r.trust_score, 82);
      ai = await waitAi(advocate, pid);
      assert.ok(ai.report.red_flags.some((f) => f.title === 'Old loan, released 2019'), 'warning finding became a red flag');
    });

    console.log('\nBuyer');
    await step('14. Flat page shows the new details; listing is public', async () => {
      assert.ok(ok(await anon.get('/api/properties?q=Mirpur')).properties.some((p) => p.id === pid));
      const d = ok(await anon.get(`/api/properties/${pid}`));
      assert.equal(d.property.carpet_area_sqft, 1200);
      assert.equal(d.property.livable_area_sqft, 1050);
      assert.equal(d.property.has_parking, true);
      assert.equal(d.ai_report_status, 'ready');
      assert.equal(d.verification.find((v) => v.document === 'Registered Deed').notarized, true);
    });
    let purchase;
    await step('15. See documents: verified + notarized ticks; notarized copies locked until unlocked', async () => {
      const d = ok(await buyer.get(`/api/properties/${pid}/documents`));
      assert.equal(d.unlocked, false);
      const row = d.documents.find((x) => x.name === 'Registered Deed');
      assert.equal(row.status, 'verified');
      assert.equal(row.notarized, true);
      assert.equal(row.verified_by, 'Advocate Nasrin Akter');
      assert.equal(row.notarized_url, null);
      assert.equal((await buyer.get(`/api/documents/${docIds['Registered Deed']}/notarized`)).status, 402);
      assert.equal((await anon.get(`/api/documents/${docIds['Registered Deed']}/notarized`)).status, 401);
    });
    await step('16. See AI report: the preview shows the headline only; buyer pays (mock bKash)', async () => {
      const prev = ok(await buyer.get(`/api/properties/${pid}/report`));
      assert.equal(prev.unlocked, false);
      assert.ok(prev.ai.headline);
      assert.equal(prev.ai.model, undefined, 'model / errors are staff-only');
      assert.equal(prev.report, undefined);
      assert.equal(prev.findings, undefined);
      purchase = ok(await buyer.post(`/api/properties/${pid}/report/purchase`), 201).purchase;
      ok(await buyer.post(`/api/purchases/${purchase.id}/pay`, { payment_method: 'bkash', transaction_ref: 'TX123' }));
    });
    await step('17. Admin confirms → full AI report and notarized copies open; seller originals never', async () => {
      ok(await admin.post(`/api/admin/purchases/${purchase.id}/status`, { status: 'report_unlocked' }));
      const full = ok(await buyer.get(`/api/properties/${pid}/report`));
      assert.equal(full.unlocked, true);
      assert.ok(full.report.cross_checks.length);
      assert.equal(full.findings.length, 2);
      const docs = ok(await buyer.get(`/api/properties/${pid}/documents`));
      const url = docs.documents.find((x) => x.name === 'Registered Deed').notarized_url;
      assert.ok(url);
      assert.deepEqual(Buffer.from(ok(await buyer.get(url))), fs.readFileSync(path.join(FIX, 'deed-p1.png')), 'notarized copy streamed from R2');
      assert.equal((await buyer.get(`/api/documents/${docIds['Registered Deed']}/file`)).status, 404, 'seller original never served to buyers');
      assert.equal((await buyer.get(`/api/documents/${docIds['Registered Deed']}`)).status, 404, 'no OCR / transcription data for buyers');
    });
    await step('Paywall switched off (admin setting): any signed-in buyer sees everything', async () => {
      const other = new Client();
      ok(await other.post('/api/auth/register', { name: 'Second Buyer', email: 'b2@x.test', password: 'secret123', role: 'buyer' }), 201);
      assert.equal(ok(await other.get(`/api/properties/${pid}/report`)).unlocked, false);
      ok(await admin.put('/api/admin/settings', { report_price: 1500, payment_instructions: 'bKash 01XXXXXXXXX', paywall_enabled: false }));
      assert.equal(ok(await other.get(`/api/properties/${pid}/report`)).unlocked, true);
      assert.ok(ok(await other.get(`/api/properties/${pid}/documents`)).documents.find((x) => x.name === 'Registered Deed').notarized_url);
      ok(await admin.put('/api/admin/settings', { report_price: 1500, payment_instructions: 'bKash 01XXXXXXXXX', paywall_enabled: true }));
    });

    await step('Buyer asks for re-verification; the seller sees who asked and answers', async () => {
      const deedId = docIds['Registered Deed'];
      assert.equal((await seller.post(`/api/properties/${pid}/reverification`, { message: 'x' })).status, 403, 'buyers only');
      assert.equal((await buyer.post(`/api/properties/${pid}/reverification`, {})).status, 400, 'a reason is required');
      ok(await buyer.post(`/api/properties/${pid}/reverification`, { message: 'Please check all papers again' }), 201);
      assert.equal((await buyer.post(`/api/properties/${pid}/reverification`, { message: 'again' })).status, 409, 'one open request per paper');
      const docs = ok(await buyer.get(`/api/properties/${pid}/documents`)).documents;
      assert.equal(docs.find((x) => x.name === 'Registered Deed').id, deedId);
      ok(await buyer.post(`/api/properties/${pid}/reverification`, { document_id: deedId, message: 'Owner name differs from the khatian' }), 201);
      assert.equal((await buyer.post(`/api/properties/${pid}/reverification`, { document_id: 999999, message: 'x' })).status, 400);
      const list = ok(await seller.get('/api/seller/reverification-requests')).requests;
      assert.equal(list.length, 2);
      const q = list.find((x) => x.document_type_name === 'Registered Deed');
      assert.equal(q.buyer_name, 'Karim Buyer');
      assert.equal(q.status, 'open');
      const stranger = new Client();
      ok(await stranger.post('/api/auth/register', { name: 'Stranger Seller', email: 'stranger@x.test', password: 'secret123', role: 'seller' }), 201);
      assert.equal(ok(await stranger.get('/api/seller/reverification-requests')).requests.length, 0);
      assert.equal((await stranger.post(`/api/reverification-requests/${q.id}/respond`, { response: 'x' })).status, 404);
      ok(await seller.post(`/api/reverification-requests/${q.id}/respond`, { response: 'Advocate re-checked it; the name matches.' }));
      assert.equal((await seller.post(`/api/reverification-requests/${q.id}/respond`, { response: 'again' })).status, 409);
      const mine = ok(await buyer.get(`/api/properties/${pid}/reverification`)).requests;
      assert.equal(mine.find((x) => x.id === q.id).seller_response, 'Advocate re-checked it; the name matches.');
      ok(await buyer.post(`/api/properties/${pid}/reverification`, { document_id: deedId, message: 'Still unsure' }), 201);
      const adv = ok(await advocate.get(`/api/advocate/properties/${pid}`)).reverification_requests;
      assert.equal(adv.length, 3, 'advocate sees every request on the listing');
      assert.ok(adv.some((x) => x.buyer_name === 'Karim Buyer' && x.seller_response), 'with the buyer and the seller answer');
      const queue = ok(await advocate.get('/api/advocate/properties?status=requests')).properties;
      assert.equal(queue.find((x) => x.id === pid).open_requests, 2, '"Buyer requests" tab lists listings with open requests');
    });

    console.log('\nAppointments and realtors');
    let slot; let visitId; let realtorId;
    await step('18. Book an appointment: realtor cards with scores and free slots (Dhaka time, no Fridays)', async () => {
      const d = ok(await anon.get(`/api/properties/${pid}/realtors`));
      assert.equal(d.realtors.length, 2);
      const r = d.realtors.find((x) => x.name === 'Sumon Realtor');
      realtorId = r.id;
      assert.equal(r.showings, 0);
      assert.equal(r.sales, 0);
      assert.ok(r.slots.length > 20, `${r.slots.length} slots`);
      for (const s of r.slots) {
        const local = dhakaDate(s);
        assert.notEqual(local.getUTCDay(), 5, 'no slots on Friday');
        const hm = local.toISOString().slice(11, 16);
        assert.ok((hm >= '10:00' && hm < '13:00') || (hm >= '15:00' && hm < '18:00'), `slot ${hm} inside working hours`);
        assert.ok(Date.parse(s) > Date.now() + 2 * 3600e3 - 60e3, 'at least 2 hours notice');
      }
      slot = r.slots[0];
    });
    await step('19. Buyer books a slot; it disappears for others; double bookings refused', async () => {
      assert.equal((await anon.post(`/api/properties/${pid}/appointments`, { realtor_id: realtorId, start: slot })).status, 401);
      assert.equal((await seller.post(`/api/properties/${pid}/appointments`, { realtor_id: realtorId, start: slot })).status, 403);
      const v = ok(await buyer.post(`/api/properties/${pid}/appointments`, { realtor_id: realtorId, start: slot, message: 'Evening is better' }), 201).visit;
      visitId = v.id;
      assert.equal(v.status, 'requested');
      assert.equal(new Date(v.scheduled_at).toISOString(), slot);
      const r = ok(await anon.get(`/api/properties/${pid}/realtors`)).realtors.find((x) => x.id === realtorId);
      assert.ok(!r.slots.includes(slot), 'booked slot no longer offered');
      assert.ok(r.booked.includes(slot), 'booked slot shown as booked (red) on the calendar');
      assert.equal((await buyer.post(`/api/properties/${pid}/appointments`, { realtor_id: realtorId, start: r.slots[0] })).status, 409, 'one active booking per property');
      const other = new Client();
      ok(await other.post('/api/auth/register', { name: 'Third Buyer', email: 'b3@x.test', password: 'secret123', role: 'buyer' }), 201);
      assert.equal((await other.post(`/api/properties/${pid}/appointments`, { realtor_id: realtorId, start: slot })).status, 409, 'same slot cannot be booked twice');
      assert.equal((await other.post(`/api/properties/${pid}/appointments`, { realtor_id: realtorId, start: '2020-01-01T04:00:00.000Z' })).status, 409, 'past slot refused');
    });
    await step('20. Only the booked realtor (or admin) handles it; confirming opens a deal and reveals contacts', async () => {
      assert.equal((await seller.put(`/api/visits/${visitId}`, { status: 'approved' })).status, 403);
      assert.equal((await realtor2.put(`/api/visits/${visitId}`, { status: 'approved' })).status, 403);
      assert.equal(ok(await realtor.get('/api/realtor/appointments')).appointments[0].buyer_phone, null, 'contact hidden before confirming');
      ok(await realtor.put(`/api/visits/${visitId}`, { status: 'approved', response_note: 'See you at the gate' }));
      assert.ok(ok(await realtor.get('/api/realtor/appointments')).appointments[0].buyer_phone);
      assert.equal((await realtor.put(`/api/visits/${visitId}`, { status: 'completed' })).status, 409, 'cannot mark shown before the visit');
      const leads = ok(await realtor.get('/api/realtor/leads')).leads;
      assert.equal(leads.length, 1);
      assert.equal(leads[0].status, 'accepted');
      const sv = ok(await seller.get('/api/seller/visits')).visits;
      assert.equal(sv[0].realtor_name, 'Sumon Realtor');
      assert.equal(sv[0].buyer_phone, undefined, 'seller never sees the buyer phone');
      assert.equal(ok(await buyer.get('/api/buyer/visits')).visits[0].status, 'approved');
    });
    await step('21. After the visit: "shown" adds to the showed score; closing the deal adds to the sale score', async () => {
      await db.query(`UPDATE visit_requests SET scheduled_at = now() - interval '2 hours' WHERE id = $1`, [visitId]); // pretend the visit happened
      ok(await realtor.put(`/api/visits/${visitId}`, { status: 'completed' }));
      const lead = ok(await realtor.get('/api/realtor/leads')).leads[0];
      ok(await realtor.post(`/api/realtor/leads/${lead.id}/status`, { status: 'negotiation' }));
      ok(await realtor.post(`/api/realtor/leads/${lead.id}/status`, { status: 'closed', note: 'Registered' }));
      const r = ok(await anon.get(`/api/properties/${pid}/realtors`)).realtors.find((x) => x.id === realtorId);
      assert.equal(r.showings, 1);
      assert.equal(r.sales, 1);
      const board = ok(await admin.get('/api/admin/realtors')).realtors.find((x) => x.id === realtorId);
      assert.equal(board.showings, 1);
      assert.equal(board.sales, 1);
    });
    await step('Realtor profile: weekly hours are validated; the photo is public on the booking page', async () => {
      assert.equal((await realtor2.put('/api/realtor/profile', { slot_minutes: 60, availability: [{ day: 1, start: '10:00', end: '12:00' }, { day: 1, start: '11:00', end: '13:00' }] })).status, 400, 'overlap');
      assert.equal((await realtor2.put('/api/realtor/profile', { slot_minutes: 60, availability: [{ day: 1, start: '12:00', end: '10:00' }] })).status, 400, 'end before start');
      assert.equal((await realtor2.put('/api/realtor/profile', { slot_minutes: 50, availability: [] })).status, 400, 'odd slot length');
      ok(await realtor2.put('/api/realtor/profile', { bio: 'Uttara and Bashundhara', slot_minutes: 30, availability: [{ day: 1, start: '10:00', end: '11:00' }] }));
      ok(await realtor2.upload('/api/realtor/profile/photo', 'photo', 'deed-p2.png'), 201);
      const r = ok(await anon.get(`/api/properties/${pid}/realtors`)).realtors.find((x) => x.name === 'Farhana Realtor');
      assert.ok(r.photo_url);
      assert.equal((await anon.get(r.photo_url)).status, 200);
      assert.ok(r.slots.length >= 2 && r.slots.every((s) => dhakaDate(s).getUTCDay() === 1), 'only Mondays now');
    });

    console.log('\nDocument configuration and access control');
    await step('Admin deactivates a type: it disappears for sellers, existing uploads stay', async () => {
      ok(await admin.put(`/api/admin/document-types/${newTypeId}`, { is_active: false }));
      assert.ok(!ok(await seller.get('/api/document-types')).document_types.some((t) => t.id === newTypeId));
      assert.ok(ok(await advocate.get(`/api/advocate/properties/${pid}`)).checklist.retired.some((i) => i.type.id === newTypeId && i.document));
    });
    await step('Used document type cannot be deleted; unused one can', async () => {
      assert.equal((await admin.del(`/api/admin/document-types/${newTypeId}`)).status, 409);
      const t = ok(await admin.post('/api/admin/document-types', { name: 'Temp', extraction_fields: [] }), 201).document_type;
      ok(await admin.del(`/api/admin/document-types/${t.id}`));
    });
    await step('Non-admins cannot change configuration; sign-up cannot create staff roles', async () => {
      assert.equal((await seller.post('/api/admin/document-types', { name: 'X' })).status, 403);
      assert.equal((await advocate.put('/api/admin/document-types/1', { is_active: false })).status, 403);
      assert.equal((await anon.get('/api/admin/stats')).status, 401);
      for (const role of ['admin', 'advocate', 'transcriber']) {
        assert.equal((await new Client().post('/api/auth/register', { name: 'x', email: `evil-${role}@x.test`, password: 'secret123', role })).status, 400);
      }
    });
    await step("Another seller cannot see or modify someone else's property or papers", async () => {
      const other = new Client();
      ok(await other.post('/api/auth/register', { name: 'Other Seller', email: 'other@x.test', password: 'secret123', role: 'seller' }), 201);
      assert.equal((await other.get(`/api/seller/properties/${pid}`)).status, 403);
      assert.equal((await other.get(`/api/documents/${docIds['Registered Deed']}/file`)).status, 404);
      assert.equal((await other.get(`/api/documents/${docIds['Registered Deed']}/notarized`)).status, 404);
    });
    await step('Mutating requests without the CSRF header are refused', async () => {
      const res = await fetch(`${BASE}/api/admin/document-types`, { method: 'POST', headers: { Cookie: admin.cookie, 'Content-Type': 'application/json' }, body: '{"name":"x"}' });
      assert.equal(res.status, 403);
    });
    await step('Admin dashboard counts', async () => {
      const s = ok(await admin.get('/api/admin/stats'));
      assert.equal(s.verified_properties, 1);
      assert.equal(s.ai_reports_ready, 1);
      assert.ok(s.users_by_role.some((r) => r.role === 'transcriber'));
    });

    console.log(`\nAll ${passed} checks passed.`);
  } finally {
    server.kill();
    if (s3) s3.server.close();
    await db.end().catch(() => {});
    const pg = new PgClient({ connectionString: DB_URL, ssl: pgSsl() });
    await pg.connect();
    await pg.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
    await pg.end();
    if (process.env.E2E_LOG) console.log(`\n--- server log ---\n${log}`);
  }
}

main().catch((e) => { console.error(`\n${e.message}\nFailed after ${passed} passing checks.`); process.exit(1); });
