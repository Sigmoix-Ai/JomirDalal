# JomirDalal MVP

JomirDalal is a marketplace for document-verified flats in Bangladesh. The flow, taken from the team's whiteboard plan, is described in [docs/WORKFLOW_V2.md](docs/WORKFLOW_V2.md):

1. A **seller** lists a flat (square feet, carpet area, actual livable area, parking, price) and uploads its legal papers. They are stored privately in R2.
2. **OCR** reads each paper in Bangla and English. The **transcription team** then types or corrects the text page by page, next to the PDF.
3. An **advocate** checks each paper by hand (Khatian, DCR and so on), uploads a **notarized copy**, and approves the listing.
4. An **AI report** is built from the transcribed papers and the advocate's decisions.
5. **Buyers** open the flat page and pick one of three actions: **See documents** (verification ticks and the notarized copies), **See AI report**, or **Book an appointment** with a realtor on a month calendar (green = free, red = booked). On See documents they can also **request verification again**; the request goes to the seller, and the advocate sees it too.
6. **Realtors** confirm appointments, mark them shown, and track the deal. Their cards show two scores: showings and sales.

Phone OTP, government or bank integrations, automatic fraud checks and escrow are out of scope.

## Run it locally

Requirements:
- Node.js 22.9 or later.
- poppler, for PDF documents: `brew install poppler` on macOS, or `apt install poppler-utils` on Ubuntu.
- A **Supabase** project (the database) and a **Cloudflare R2** bucket (document and photo storage).

```bash
npm install
cp .env.example .env   # fill in DATABASE_URL and the R2_* values (see below)
npm start              # creates/updates the tables on start, seeds demo data if SEED_DEMO=1 → http://localhost:3000
```

### 1. Supabase (database)
1. Create a project at supabase.com.
2. Open **Connect** and copy the **Session pooler** connection string. This works over IPv4 and suits a long-running server. Put it in `.env` as `DATABASE_URL`, with your database password filled in.
3. That's all. On startup the server applies every file in [supabase/migrations/](supabase/migrations/) in order; they are idempotent. You can also run `npm run migrate`, paste the files into the Supabase SQL editor, or use `supabase db push`.

Security: every table has **Row Level Security enabled with no policies**, so Supabase's public Data API (anon / authenticated keys) cannot read or change anything. Only the server can, through the connection string. Don't put the connection string in the frontend.

TLS: connections are encrypted. To also verify the certificate chain, download Supabase's CA certificate (**Database settings → SSL configuration**) and set `DATABASE_CA_CERT=./prod-ca-2021.crt`.

### 2. Cloudflare R2 (documents and photos)
1. In the Cloudflare dashboard, go to **R2** and create a bucket, for example `jomirdalal-documents`. Leave public access **off**.
2. Under **R2 → Manage R2 API Tokens**, create a token with **Object Read & Write** permission, scoped to that bucket.
3. Put your account ID, access key ID, secret access key and bucket name into `.env` (`R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET`).

How files are stored:
- Files go under unguessable keys such as `documents/property-12/2026-12/<uuid>.pdf`, `notarized/property-12/…`, `images/property-12/…` and `realtors/user-7/…`.
- The app checks the bucket at startup and refuses to start if the credentials are wrong.
- Files are never served from public R2 URLs. Every download is streamed through an API endpoint that checks the user's role first. Buyers can never fetch the seller's original uploads; they get the advocate's notarized copies, and only after unlocking.
- For offline development without R2, set `STORAGE_DRIVER=local`.

### 3. AI report (optional)
Without Claude credentials the report is built by rules from the same data (cross-checks of owner name, khatian and dag numbers, mouza, J.L. no. and land area across papers) and is labelled "generated without AI". To have Claude write it:

```bash
ant auth login   # or set ANTHROPIC_API_KEY, ant CLI: https://platform.claude.com/docs/en/cli-sdks-libraries/cli/quickstart
```

With `ant auth login`, also set `AI_REPORT=claude` (an API key switches it on by itself). The report uses `claude-opus-5-6` (set `AI_MODEL` to change it), with structured JSON output and server-side fallbacks for declined requests. Claude Opus 5.6 needs an organization with 30-day data retention. When AI is on, the transcribed text of the seller's papers (including owner names) is sent to Anthropic.

### Tests
```bash
TEST_DATABASE_URL="<a Postgres or Supabase URL>" npm run test:e2e
```
The test creates a throwaway schema (`jd_e2e_…`), runs 32 workflow and security checks with real OCR, then drops the schema. It is safe to point at your Supabase project. It covers the whole v2 flow: transcription, advocate approval rules, notarized copies, the AI report (rule-based mode, no API calls), buyer access and paywall, slot booking and double-booking, re-verification requests, and realtor scores.

By default the test runs the real R2 driver against a small in-memory S3-compatible server, so it needs no Cloudflare credentials. Set `E2E_REAL_R2=1` to use the bucket from your `.env` instead; the test files then stay in that bucket.

The first OCR job downloads the Bangla and English language models (about 7 MB) into `data/tessdata`, so it needs internet access once.

### Demo logins

| Role | Email | Password |
|---|---|---|
| Admin | admin@jomirdalal.test | admin123 |
| Seller / developer | seller@jomirdalal.test | password123 |
| Advocate | advocate@jomirdalal.test | password123 |
| Transcription team | transcriber@jomirdalal.test | password123 |
| Buyer | buyer@jomirdalal.test | password123 |
| Realtor (Sumon) | realtor@jomirdalal.test | password123 |
| Realtor (Farhana) | realtor2@jomirdalal.test | password123 |

Demo accounts are created only when the server starts with **`SEED_DEMO=1`** (development only); missing ones are added on each start, and the login page lists them only in that mode. The demo realtors work Saturday to Thursday, 10:00–13:00 and 15:00–18:00 Dhaka time. For a real deployment leave `SEED_DEMO` unset and set `ADMIN_EMAIL` and `ADMIN_PASSWORD` (12+ characters) for the first start: that creates the first admin.

Anyone can sign up as a buyer, seller or realtor. Only an admin can create advocate, transcription-team and admin accounts (Admin → Users). Accounts from before v2 with the old "trust" role became advocates.

## Configure document requirements (Admin → Document setup)

The documents a seller must upload are stored in the `document_types` table. They are not hard-coded anywhere. On the Document setup page an admin can:

- **Add or edit** a type: English and Bangla name, description, upload instructions, and category (verification authority).
- **Required / Active**: toggle these directly in the table. Changes apply immediately to every seller's upload form and to submission checks.
- **Reorder** types with the ↑ ↓ buttons.
- **Delete** a type that has never been used. A type that has uploads can only be **deactivated**. Its existing documents and reviews are kept and shown as "no longer requested".
- **OCR fields**: for each type, list the information to extract and the labels that appear before it on the paper (for example `খতিয়ান নং, Khatian No`). The extracted values feed the AI report's key facts and cross-checks.
- Manage **categories** in the second table on the same page.

## OCR and transcription

**Engine: Tesseract LSTM**, through [tesseract.js](https://github.com/naptha/tesseract.js) (WebAssembly) with the `ben+eng` models. I chose it because:
- it is free, runs locally and needs no native install or cloud credentials;
- it has trained Bangla (`ben`) models, and mixed Bangla/English pages work with `ben+eng`;
- the providers sit behind one small interface (`recognizeImage(path) → {text, confidence}`), so a cloud engine can replace it later. Google Cloud Vision has better Bangla handwriting support but costs money and needs credentials.

How a document is processed:
1. The upload is stored privately in R2 and an `ocr_jobs` row is queued in Postgres. The seller does not wait.
2. A background worker claims jobs with `FOR UPDATE SKIP LOCKED`, so jobs survive restarts and several app instances can share the queue. It downloads the original from R2 to a temp folder; the stored original is never modified.
3. Images are OCR'd directly. PDFs are split page by page:
   - pages with a usable text layer are read as text;
   - scanned pages, and pages typed in legacy Bijoy/SutonnyMJ fonts (whose text layer is unreadable), are rendered at 300 DPI and OCR'd.
   A page that fails is recorded, and the other pages are still processed.
4. The raw text, per-page text and confidence, structured fields (Bangla digits normalised, dates converted to ISO) and unclassified lines are saved to `ocr_results`. This row is never changed afterwards.
5. Errors (blank or unreadable scans, empty output, low confidence, provider failures, timeouts) mark the job failed or add warnings. Staff can retry; each retry is a new attempt and the original file is kept.
6. The **transcription team** (Transcription → queue) opens each paper: the PDF on one side, one text box per page on the other, pre-filled with the OCR text. They save drafts, then mark the paper complete. Every save is kept in `document_transcriptions`. They can also correct extracted fields (stored in `ocr_corrections`).

OCR, transcription and verification are separate. Finishing OCR or transcription never changes a document's verification status. Only an advocate can mark a document Verified.

**Faster native engine (optional):** `brew install tesseract tesseract-lang`, then start with `OCR_PROVIDER=tesseract-cli`.

### Environment variables (all optional)

| Variable | Default | Purpose |
|---|---|---|
| `DATABASE_URL` | **required** | Supabase Postgres connection string |
| `DATABASE_CA_CERT` | (none) | Supabase CA certificate path, to verify TLS |
| `DATABASE_SSL` | require | `disable` only for a local Postgres without TLS |
| `DATABASE_POOL_MAX` | 10 | Connection pool size |
| `DATABASE_SCHEMA` | public | Postgres schema to use (the tests use a throwaway one) |
| `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET` | **required** | Cloudflare R2 bucket and API token |
| `R2_ENDPOINT` | `https://<account>.r2.cloudflarestorage.com` | Override, e.g. for EU-jurisdiction buckets |
| `STORAGE_DRIVER` | r2 | `local` = files in `data/uploads` (offline development only) |
| `PORT` | 3000 | HTTP port |
| `SEED_DEMO` | 0 | `1` = create demo users and list them on the login page (development only) |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `ADMIN_NAME` | (none) | First admin, created on start when there are no users |
| `ANTHROPIC_API_KEY` | (none) | Claude credentials for the AI report (or use `ant auth login`) |
| `AI_REPORT` | `claude` if a key is set, else `template` | `claude` or `template` (rule-based, no AI) |
| `AI_MODEL` / `AI_EFFORT` | claude-opus-5-6 / high | Model and effort for the AI report |
| `OCR_PROVIDER` | tesseractjs | `tesseractjs` or `tesseract-cli` |
| `OCR_LANGS` | ben+eng | Tesseract languages |
| `OCR_TESSDATA_DIR` | data/tessdata | Model cache for tesseract.js |
| `OCR_LANG_PATH` | (CDN) | Folder or URL with `*.traineddata` files, for offline installs or `tessdata_best` models |
| `OCR_PDF_DPI` / `OCR_MAX_PAGES` | 300 / 30 | PDF rendering |
| `OCR_DISABLED` | 0 | Set to `1` to stop the worker; jobs stay queued |
| `OCR_STALE_MINUTES` | 15 | On startup, jobs stuck in “processing” longer than this go back to the queue |
| `MAX_DOCUMENT_MB` / `MAX_IMAGE_MB` | 15 / 8 | Upload limits |
| `COOKIE_SECURE` | 0 | Set to `1` behind HTTPS |
| `PDFTOPPM_PATH`, `PDFTOTEXT_PATH`, `PDFINFO_PATH`, `TESSERACT_PATH` | on PATH | Binary locations |

## Architecture

```
server/
  index.js            Express app; on start: migrate → seed → check R2 bucket → listen → start OCR worker
  config.js           all settings from environment variables (.env is loaded automatically)
  db.js               Postgres pool (Supabase), ? → $n placeholders, async transactions, migration runner
  seed.js             demo users and realtor profiles, sample categories/document types, settings
  auth.js             scrypt passwords, DB sessions (httpOnly cookie), role guards, CSRF header check
  storage/            r2.js (Cloudflare R2 through the S3 API), local.js (offline dev), index.js (driver choice)
  files.js            upload validation (magic bytes, size limits), save to storage, authorised streaming
  services.js         dynamic checklist, suggested Trust Score, OCR bundle, transcriptions, buyer access
  appointments.js     realtor weekly availability → free slots (Asia/Dhaka), booking checks, realtor cards
  ai/report.js        AI report: Claude with a JSON schema, or the rule-based template; background job
  ocr/worker.js       Postgres-backed job queue; ocr/pdf.js (poppler); ocr/extract.js (field extraction)
  ocr/providers/      tesseractjs.js, tesseractCli.js
  routes/             auth, documentTypes, properties, documents, transcription, advocate, buyer, realtor, admin
supabase/migrations/  0001_init.sql (base schema), 0002_workflow_v2.sql (advocate, transcription, notarized, AI, appointments), 0003 (re-verification requests)
public/               no-build single-page app (ES modules)
test/                 e2e.js (32 checks), fakeS3.js, fixtures/ (fictional sample documents)
docs/WORKFLOW_V2.md   the flow and requirements taken from the whiteboard plan
```

### Database tables

`users`, `sessions`, `settings`, `document_categories`, `document_types`, `properties`, `property_images`, `property_documents`, `document_reviews`, `ocr_jobs`, `ocr_results`, `ocr_corrections`, `document_transcriptions`, `verification_reviews`, `verification_findings`, `property_reports`, `report_purchases`, `reverification_requests`, `realtor_profiles`, `visit_requests`, `realtor_leads`, `deal_tracking`.

- **History is preserved.** Replacing a file adds a new `property_documents` row and marks the old one `is_current = 0`. Each document row stores a snapshot of its type name. Document types that are in use cannot be deleted. Every manual decision is logged (`document_reviews`, `verification_reviews`, `deal_tracking`), and every transcription save is kept.
- **Corrections are stored separately.** OCR corrections go into `ocr_corrections` and transcriptions into `document_transcriptions`, with who made them and when. The original OCR output stays in `ocr_results`.
- **Notarized copies** live on the `property_documents` row (`notarized_storage_key`, `notarized_by`, `notarized_at`).
- **The AI report** is stored on `property_reports` (`ai_status`, `ai_report` jsonb, `ai_source` = `ai` or `template`).
- **Appointments** are `visit_requests` with a realtor and a `scheduled_at` time. A partial unique index stops two active bookings of the same realtor at the same time.
- **Fixed statuses use CHECK constraints.** Document types are plain data rows. Fixed workflow states (OCR, transcription, verification, payment, appointment status and so on) use CHECK constraints.

## API

All mutating calls need the header `X-Requested-With: JomirDalal`. Authentication uses a session cookie.

| Area | Endpoints |
|---|---|
| Auth | `POST /api/auth/register` · `POST /api/auth/login` · `POST /api/auth/logout` · `GET /api/auth/me` |
| Document config | `GET /api/document-types` (active; admin `?all=1`) · `GET /api/document-categories` · admin: `POST/PUT/DELETE /api/admin/document-types[/:id]` · `POST /api/admin/document-types/reorder` · `POST/PUT/DELETE /api/admin/document-categories[/:id]` |
| Marketplace | `GET /api/properties?q=&type=&min_price=&max_price=` · `GET /api/properties/:id` · `GET /api/properties/:id/images/:imageId` · `GET /api/properties/:id/documents` (See documents) |
| Seller | `GET/POST /api/seller/properties` · `GET/PUT/DELETE /api/seller/properties/:id` · `POST /api/seller/properties/:id/images` · `DELETE …/images/:imageId` · `POST …/documents/:typeId` (upload/replace, queues OCR) · `POST …/submit` · `GET /api/seller/visits` |
| Documents | `GET /api/documents/:id` · `GET /api/documents/:id/file[?download=1]` (staff and owner) · `GET /api/documents/:id/notarized` · `POST /api/documents/:id/ocr/retry` · `POST /api/documents/:id/ocr/corrections` (transcriber) · `POST /api/documents/:id/transcription` (transcriber) · `POST /api/documents/:id/notarized` (advocate) · `POST /api/documents/:id/review` (advocate) |
| Transcription | `GET /api/transcription/documents?status=open\|pending\|in_progress\|completed` |
| Advocate | `GET /api/advocate/properties?status=` (`open`, a listing status, or `requests` = listings with open buyer requests) · `GET /api/advocate/properties/:id` (includes the buyers' re-verification requests) · `POST …/start-review` · `POST …/request-correction` · `POST …/findings` · `DELETE /api/advocate/findings/:id` · `POST …/decision` · `POST …/ai-report` |
| Buyer | `GET /api/properties/:id/report` (preview or full) · `POST /api/properties/:id/report/purchase` · `POST /api/purchases/:id/pay` · `GET /api/buyer/purchases` · `GET /api/properties/:id/realtors` (cards, free and booked slots) · `POST /api/properties/:id/appointments` · `GET /api/buyer/visits` · `POST /api/visits/:id/cancel` |
| Re-verification | buyer: `GET/POST /api/properties/:id/reverification` · seller: `GET /api/seller/reverification-requests` · `POST /api/reverification-requests/:id/respond` · advocate/admin: via `GET /api/advocate/properties/:id` |
| Realtor | `GET/PUT /api/realtor/profile` · `POST /api/realtor/profile/photo` · `GET /api/realtors/:id/photo` · `GET /api/realtor/appointments` · `PUT /api/visits/:id` (confirm / decline / shown / no-show) · `GET /api/realtor/leads` · `POST /api/realtor/leads/:id/status` |
| Admin | `GET /api/admin/stats` · `GET/POST /api/admin/users` · `PUT /api/admin/users/:id` · `GET /api/admin/properties` · `POST /api/admin/properties/:id/publish` · `GET /api/admin/ocr-jobs` · `GET /api/admin/purchases` · `POST /api/admin/purchases/:id/status` · `GET /api/admin/visits` · `GET /api/admin/realtors` (scoreboard) · `GET /api/admin/leads` · `GET/PUT /api/admin/settings` |

## Rules worth knowing

- **Approval** requires every active required document to be *Verified* by an advocate **and** transcribed by the transcription team. Any optional document that was uploaded must also have a decision, and there must be no critical finding.
- **Roles:** only advocates make verification decisions and upload notarized copies; only the transcription team saves transcriptions and field corrections. Admins can see the advocate and transcription pages, retry OCR and (re)generate the AI report, but cannot verify.
- **The AI report never verifies anything.** It is a reading aid built from the transcribed text and the advocate's decisions, and it treats the papers' text as untrusted data. It is rebuilt when the listing is approved; advocates and admins can regenerate it.
- **Publishing** is only possible for approved listings.
- **Trust Score** is a suggestion from review outcomes and findings: 70 points for verified required documents, 15 for verified optional documents (only those uploaded; full points if none apply), 15 base, minus 8 per warning and 25 per critical finding. The advocate confirms or overrides it.
- **Buyers never receive the seller's original files, OCR or transcriptions.** See documents lists each paper with its verification and notarized ticks. Notarized copies and the full AI report open once the buyer unlocks the report, or for every signed-in buyer if an admin switches the paywall off (Admin → Settings).
- **Re-verification requests:** on See documents a buyer can ask for all papers, or one paper, to be verified again, with a reason. The seller sees the request with the buyer's name on their dashboard and answers it; the buyer sees the answer on the documents page. One open request per buyer, listing and paper. Advocates (and admins) see the same requests, read-only: a **Buyer requests** tab and column in the verification queue, and a banner and list on the listing page with a link to each paper, so they can re-check it and record a new decision or finding.
- **Payments are a manual or mock flow:** Unpaid → Payment pending (buyer enters a transaction ID) → Paid → Report unlocked (an admin confirms).
- **Appointments:** realtors set weekly windows and a slot length; buyers pick a day on a month calendar (green = free times, red = fully booked, grey = not working) for the next 14 days (Dhaka time, at least 2 hours ahead), then a time (green = free, red = booked). One active booking per buyer per property; a slot can't be booked twice. The realtor confirms (which opens a deal and reveals contacts), then marks it shown or no-show after the time has passed. A realtor's **showings** score counts shown appointments; **sales** counts closed deals.

## Not in this MVP

- Phone OTP.
- Real payment gateway: the bKash/Nagad flow is manual confirmation only.
- Calendly or Google Calendar sync: availability is kept in JomirDalal.
- Email/SMS notifications and reminders: users see status changes on their dashboards.
- OCR of the notarized copies.
- The buyer "custom check" for unlisted flats, automated double-sale registry lookup, change alerts, commission splits.
- Handwritten Bangla OCR quality is limited with Tesseract; switch providers if you need it.
