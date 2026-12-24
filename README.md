# JomirDalal MVP

JomirDalal is a marketplace for document-verified flats in Bangladesh. Sellers list a property and upload its legal papers. OCR reads the papers in Bangla and English. The trust team checks each document by hand and approves the listing. Buyers can then browse the listing, unlock its Dolil Report and request a visit. An admin assigns a realtor, who tracks the deal.

The process follows the JomirDalal activity workflow. Phone OTP, government or bank integrations, automatic fraud checks and escrow are out of scope.

## Run it locally

Requirements:
- Node.js 22.9 or later.
- poppler, for PDF documents: `brew install poppler` on macOS, or `apt install poppler-utils` on Ubuntu.
- A **Supabase** project (the database) and a **Cloudflare R2** bucket (document and photo storage).

```bash
npm install
cp .env.example .env   # fill in DATABASE_URL and the R2_* values (see below)
npm start              # creates the tables on first start, seeds demo data if SEED_DEMO=1 → http://localhost:3000
```

### 1. Supabase (database)
1. Create a project at supabase.com.
2. Open **Connect** and copy the **Session pooler** connection string. This works over IPv4 and suits a long-running server. Put it in `.env` as `DATABASE_URL`, with your database password filled in.
3. That's all. On startup the server applies [supabase/migrations/0001_init.sql](supabase/migrations/0001_init.sql), which is idempotent. You can also run `npm run migrate`, paste the file into the Supabase SQL editor, or use `supabase db push`.

Security: every table has **Row Level Security enabled with no policies**, so Supabase's public Data API (anon / authenticated keys) cannot read or change anything. Only the server can, through the connection string. Don't put the connection string in the frontend.

TLS: connections are encrypted. To also verify the certificate chain, download Supabase's CA certificate (**Database settings → SSL configuration**) and set `DATABASE_CA_CERT=./prod-ca-2021.crt`.

### 2. Cloudflare R2 (documents and photos)
1. In the Cloudflare dashboard, go to **R2** and create a bucket, for example `jomirdalal-documents`. Leave public access **off**.
2. Under **R2 → Manage R2 API Tokens**, create a token with **Object Read & Write** permission, scoped to that bucket.
3. Put your account ID, access key ID, secret access key and bucket name into `.env` (`R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET`).

How files are stored:
- Files go under unguessable keys such as `documents/property-12/2026-12/<uuid>.pdf` and `images/property-12/…`.
- The app checks the bucket at startup and refuses to start if the credentials are wrong.
- Files are never served from public R2 URLs. Every download is streamed through an API endpoint that checks the user's role first, so buyers can never fetch original documents.
- For offline development without R2, set `STORAGE_DRIVER=local`.

### Tests
```bash
TEST_DATABASE_URL="<a Postgres or Supabase URL>" npm run test:e2e
```
The test creates a throwaway schema (`jd_e2e_…`), runs 31 workflow and security checks with real OCR, then drops the schema. It is safe to point at your Supabase project.

By default the test runs the real R2 driver against a small in-memory S3-compatible server, so it needs no Cloudflare credentials. Set `E2E_REAL_R2=1` to use the bucket from your `.env` instead; the test files then stay in that bucket.

The first OCR job downloads the Bangla and English language models (about 7 MB) into `data/tessdata`, so it needs internet access once.

### Demo logins

| Role | Email | Password |
|---|---|---|
| Admin | admin@jomirdalal.test | admin123 |
| Seller / developer | seller@jomirdalal.test | password123 |
| Trust team | trust@jomirdalal.test | password123 |
| Buyer | buyer@jomirdalal.test | password123 |
| Realtor | realtor@jomirdalal.test | password123 |

Demo accounts are created only when the server starts with **`SEED_DEMO=1`** on an empty database (development only); the login page lists them only in that mode. For a real deployment leave `SEED_DEMO` unset and set `ADMIN_EMAIL` and `ADMIN_PASSWORD` (12+ characters) for the first start: that creates the first admin. The e2e test sets `SEED_DEMO=1` for its throwaway schema.

Anyone can sign up as a buyer, seller or realtor. Only an admin can create trust-team and admin accounts (Admin → Users).

## Configure document requirements (Admin → Document setup)

The documents a seller must upload are stored in the `document_types` table. They are not hard-coded anywhere. On the Document setup page an admin can:

- **Add or edit** a type: English and Bangla name, description, upload instructions, and category (verification authority).
- **Required / Active**: toggle these directly in the table. Changes apply immediately to every seller's upload form and to submission checks.
- **Reorder** types with the ↑ ↓ buttons.
- **Delete** a type that has never been used. A type that has uploads can only be **deactivated**. Its existing documents, reviews and report entries are kept and shown as "no longer requested".
- **OCR fields**: for each type, list the information to extract and the labels that appear before it on the paper (for example `খতিয়ান নং, Khatian No`). Tick **In report** to show a value in the buyer's Dolil Report once the document is verified.
- Manage **categories** in the second table on the same page.

## OCR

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
5. Errors (blank or unreadable scans, empty output, low confidence, provider failures, timeouts) mark the job failed or add warnings. The trust team can retry; each retry is a new attempt and the original file is kept.

OCR status and verification status are separate. Finishing OCR never changes a document's verification status. Only a trust-team member can mark a document Verified, and approval checks only those manual decisions.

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
| `SEED_DEMO` | 0 | `1` = create demo users on an empty database and list them on the login page (development only) |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `ADMIN_NAME` | (none) | First admin, created on start when there are no users |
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
  seed.js             demo users, sample categories/document types, settings
  auth.js             scrypt passwords, DB sessions (httpOnly cookie), role guards, CSRF header check
  storage/            r2.js (Cloudflare R2 through the S3 API), local.js (offline dev), index.js (driver choice)
  files.js            upload validation (magic bytes, size limits), save to storage, authorised streaming
  services.js         dynamic checklist, suggested Trust Score, OCR bundle
  ocr/worker.js       Postgres-backed job queue; ocr/pdf.js (poppler); ocr/extract.js (field extraction)
  ocr/providers/      tesseractjs.js, tesseractCli.js
  routes/             auth, documentTypes, properties, documents, trust, buyer, realtor, admin
supabase/migrations/  0001_init.sql: the full schema (tables, indexes, RLS)
public/               no-build single-page app (ES modules) in the prototype's palette and fonts
test/                 e2e.js (31 checks), fakeS3.js, fixtures/ (fictional sample documents)
```

### Database tables

`users`, `sessions`, `settings`, `document_categories`, `document_types`, `properties`, `property_images`, `property_documents`, `document_reviews`, `ocr_jobs`, `ocr_results`, `ocr_corrections`, `verification_reviews`, `verification_findings`, `property_reports`, `report_purchases`, `visit_requests`, `realtor_leads`, `deal_tracking`.

- **History is preserved.** Replacing a file adds a new `property_documents` row and marks the old one `is_current = 0`. Each document row stores a snapshot of its type name. Document types that are in use cannot be deleted. Every manual decision is logged (`document_reviews`, `verification_reviews`, `deal_tracking`).
- **Corrections are stored separately.** OCR corrections go into `ocr_corrections`, with who made them and when. The original output stays in `ocr_results`.
- **Postgres types.** Timestamps are `timestamptz`, flags are real booleans, and OCR output and per-type field definitions are `jsonb`. Files are referenced by their R2 `storage_key`.
- **Fixed statuses use CHECK constraints.** Document types are plain data rows. Fixed workflow states (OCR status, verification status, payment status and so on) use CHECK constraints.

## API

All mutating calls need the header `X-Requested-With: JomirDalal`. Authentication uses a session cookie.

| Area | Endpoints |
|---|---|
| Auth | `POST /api/auth/register` · `POST /api/auth/login` · `POST /api/auth/logout` · `GET /api/auth/me` |
| Document config | `GET /api/document-types` (active; admin `?all=1`) · `GET /api/document-categories` · admin: `POST/PUT/DELETE /api/admin/document-types[/:id]` · `POST /api/admin/document-types/reorder` · `POST/PUT/DELETE /api/admin/document-categories[/:id]` |
| Marketplace | `GET /api/properties?q=&type=&min_price=&max_price=` · `GET /api/properties/:id` · `GET /api/properties/:id/images/:imageId` |
| Seller | `GET/POST /api/seller/properties` · `GET/PUT/DELETE /api/seller/properties/:id` · `POST /api/seller/properties/:id/images` · `DELETE …/images/:imageId` · `POST …/documents/:typeId` (upload/replace, queues OCR) · `POST …/submit` · `GET /api/seller/visits` |
| Documents | `GET /api/documents/:id` · `GET /api/documents/:id/file[?download=1]` · `POST /api/documents/:id/ocr/retry` · `POST /api/documents/:id/ocr/corrections` · `POST /api/documents/:id/review` |
| Trust team | `GET /api/trust/properties?status=` · `GET /api/trust/properties/:id` · `POST …/start-review` · `POST …/request-correction` · `POST …/findings` · `DELETE /api/trust/findings/:id` · `POST …/decision` |
| Buyer | `GET /api/properties/:id/report` (preview or full) · `POST /api/properties/:id/report/purchase` · `POST /api/purchases/:id/pay` · `GET /api/buyer/purchases` · `POST /api/properties/:id/visits` · `GET /api/buyer/visits` · `POST /api/visits/:id/cancel` · `PUT /api/visits/:id` (seller/admin) |
| Realtor | `GET /api/realtor/leads` · `POST /api/realtor/leads/:id/respond` · `POST /api/realtor/leads/:id/status` |
| Admin | `GET /api/admin/stats` · `GET/POST /api/admin/users` · `PUT /api/admin/users/:id` · `GET /api/admin/properties` · `POST /api/admin/properties/:id/publish` · `GET /api/admin/ocr-jobs` · `GET /api/admin/purchases` · `POST /api/admin/purchases/:id/status` · `GET /api/admin/visits` · `GET /api/admin/realtors` · `GET/POST /api/admin/leads` · `GET/PUT /api/admin/settings` |

## Rules worth knowing

- **Approval** requires every active required document to be manually *Verified*. Any optional document that was uploaded must also have a decision, and there must be no critical finding.
- **Admins** can see the trust-team pages and retry OCR, but they cannot make verification decisions.
- **Publishing** is only possible for approved listings.
- **Trust Score** is a suggestion from review outcomes and findings: 70 points for verified required documents, 15 for verified optional documents (only those uploaded; full points if none apply), 15 base, minus 8 per warning and 25 per critical finding. The reviewer confirms or overrides it.
- **Buyers never receive original files or raw OCR.** The full report shows only fields marked "In report", only from verified documents, and only findings marked visible.
- **Payments are a manual or mock flow:** Unpaid → Payment pending (buyer enters a transaction ID) → Paid → Report unlocked (an admin confirms).

## Not in this MVP

- Phone OTP.
- Real payment gateway: the bKash/Nagad flow is manual confirmation only.
- The buyer "custom check" for unlisted flats.
- Automated double-sale registry lookup.
- Change alerts.
- Automatic realtor matching and commission splits.
- Email/SMS notifications: users see status changes on their dashboards.
- Handwritten Bangla OCR quality is limited with Tesseract; switch providers if you need it.
# JomirDalal
