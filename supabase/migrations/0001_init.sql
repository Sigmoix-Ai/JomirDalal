-- JomirDalal schema for Supabase (PostgreSQL 15+).
-- Idempotent: the server runs this file on every start, and it can also be pasted into the
-- Supabase SQL editor or applied with `supabase db push`.
--
-- Security note: the app connects with the database connection string (table owner), so it bypasses
-- RLS. RLS is ENABLED with NO policies on every table so that Supabase's public Data API
-- (anon / authenticated keys) cannot read or write anything directly.

CREATE TABLE IF NOT EXISTS users (
  id            BIGSERIAL PRIMARY KEY,
  name          TEXT NOT NULL,
  email         TEXT NOT NULL,
  phone         TEXT,
  password_hash TEXT NOT NULL,
  -- System roles are part of access control (not configurable data).
  role          TEXT NOT NULL CHECK (role IN ('admin','seller','trust','buyer','realtor')),
  is_active     BOOLEAN NOT NULL DEFAULT TRUE,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS users_email_lower_key ON users (lower(email));

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id    BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS sessions_user_idx ON sessions(user_id);

CREATE TABLE IF NOT EXISTS settings (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ---------- Dynamic document configuration (admin managed, no enums) ----------
CREATE TABLE IF NOT EXISTS document_categories (
  id            BIGSERIAL PRIMARY KEY,
  name          TEXT NOT NULL,
  description   TEXT,
  display_order INTEGER NOT NULL DEFAULT 0,
  is_active     BOOLEAN NOT NULL DEFAULT TRUE,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS document_categories_name_key ON document_categories (lower(name));

CREATE TABLE IF NOT EXISTS document_types (
  id                BIGSERIAL PRIMARY KEY,
  name              TEXT NOT NULL,
  name_bn           TEXT,
  description       TEXT,
  instructions      TEXT,
  category_id       BIGINT REFERENCES document_categories(id) ON DELETE SET NULL,
  is_required       BOOLEAN NOT NULL DEFAULT TRUE,
  is_active         BOOLEAN NOT NULL DEFAULT TRUE,
  display_order     INTEGER NOT NULL DEFAULT 0,
  -- [{key,label,keywords[],in_report}]: what OCR should look for in this document type.
  extraction_fields JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS document_types_name_key ON document_types (lower(name));
CREATE INDEX IF NOT EXISTS document_types_active_idx ON document_types(is_active, display_order);

-- ---------- Properties ----------
CREATE TABLE IF NOT EXISTS properties (
  id            BIGSERIAL PRIMARY KEY,
  seller_id     BIGINT NOT NULL REFERENCES users(id),
  title         TEXT NOT NULL,
  property_type TEXT NOT NULL,
  area          TEXT NOT NULL,
  city          TEXT NOT NULL DEFAULT 'Dhaka',
  address       TEXT,
  size_sqft     INTEGER,
  bedrooms      INTEGER,
  bathrooms     INTEGER,
  floor         INTEGER,
  price         BIGINT NOT NULL,
  description   TEXT,
  status        TEXT NOT NULL DEFAULT 'draft'
                CHECK (status IN ('draft','submitted','under_review','requires_correction','approved','rejected')),
  is_published  BOOLEAN NOT NULL DEFAULT FALSE,
  trust_score   INTEGER,
  submitted_at  TIMESTAMPTZ,
  decided_at    TIMESTAMPTZ,
  decided_by    BIGINT REFERENCES users(id),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS properties_status_idx ON properties(status);
CREATE INDEX IF NOT EXISTS properties_published_idx ON properties(is_published, area);
CREATE INDEX IF NOT EXISTS properties_seller_idx ON properties(seller_id);

CREATE TABLE IF NOT EXISTS property_images (
  id            BIGSERIAL PRIMARY KEY,
  property_id   BIGINT NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  storage_key   TEXT NOT NULL,            -- object key in the R2 bucket
  original_name TEXT,
  mime_type     TEXT NOT NULL,
  file_size     INTEGER,
  display_order INTEGER NOT NULL DEFAULT 0,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS property_images_property_idx ON property_images(property_id);

-- Every upload is a row; a replacement adds a new row and sets the old one is_current = false.
CREATE TABLE IF NOT EXISTS property_documents (
  id                  BIGSERIAL PRIMARY KEY,
  property_id         BIGINT NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  document_type_id    BIGINT NOT NULL REFERENCES document_types(id) ON DELETE RESTRICT,
  document_type_name  TEXT NOT NULL,      -- snapshot of the type name at upload time
  storage_key         TEXT NOT NULL,      -- private object key in the R2 bucket
  original_name       TEXT,
  mime_type           TEXT NOT NULL,
  file_size           INTEGER,
  verification_status TEXT NOT NULL DEFAULT 'pending'
                      CHECK (verification_status IN ('pending','under_review','verified','rejected','requires_correction')),
  verification_notes  TEXT,
  is_current          BOOLEAN NOT NULL DEFAULT TRUE,
  replaced_by_id      BIGINT REFERENCES property_documents(id),
  uploaded_by         BIGINT NOT NULL REFERENCES users(id),
  reviewed_by         BIGINT REFERENCES users(id),
  uploaded_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  reviewed_at         TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS property_documents_property_idx ON property_documents(property_id, is_current);
CREATE INDEX IF NOT EXISTS property_documents_type_idx ON property_documents(document_type_id);

CREATE TABLE IF NOT EXISTS document_reviews (
  id                   BIGSERIAL PRIMARY KEY,
  property_document_id BIGINT NOT NULL REFERENCES property_documents(id) ON DELETE CASCADE,
  reviewer_id          BIGINT NOT NULL REFERENCES users(id),
  from_status          TEXT,
  to_status            TEXT NOT NULL,
  notes                TEXT,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS document_reviews_doc_idx ON document_reviews(property_document_id);

-- ---------- OCR (separate from verification) ----------
CREATE TABLE IF NOT EXISTS ocr_jobs (
  id                   BIGSERIAL PRIMARY KEY,
  property_document_id BIGINT NOT NULL REFERENCES property_documents(id) ON DELETE CASCADE,
  status               TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','processing','completed','failed')),
  provider             TEXT,
  attempt              INTEGER NOT NULL DEFAULT 1,
  progress             TEXT,
  error_message        TEXT,
  requested_by         BIGINT REFERENCES users(id),
  queued_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  started_at           TIMESTAMPTZ,
  completed_at         TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS ocr_jobs_status_idx ON ocr_jobs(status, id);
CREATE INDEX IF NOT EXISTS ocr_jobs_doc_idx ON ocr_jobs(property_document_id);

-- Immutable original OCR output.
CREATE TABLE IF NOT EXISTS ocr_results (
  id                   BIGSERIAL PRIMARY KEY,
  ocr_job_id           BIGINT NOT NULL UNIQUE REFERENCES ocr_jobs(id) ON DELETE CASCADE,
  property_document_id BIGINT NOT NULL REFERENCES property_documents(id) ON DELETE CASCADE,
  provider             TEXT NOT NULL,
  languages            TEXT NOT NULL,
  page_count           INTEGER NOT NULL,
  raw_text             TEXT NOT NULL,
  pages                JSONB NOT NULL,          -- [{page, text, confidence, source, error}]
  structured_data      JSONB NOT NULL,          -- {fields:{key:{label,value,normalized,...}}, missing_expected:[]}
  unclassified_lines   JSONB NOT NULL,          -- text OCR could not map to a field
  mean_confidence      REAL,
  warnings             JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ocr_results_doc_idx ON ocr_results(property_document_id);

-- Trust-team corrections; ocr_results rows are never modified.
CREATE TABLE IF NOT EXISTS ocr_corrections (
  id                   BIGSERIAL PRIMARY KEY,
  property_document_id BIGINT NOT NULL REFERENCES property_documents(id) ON DELETE CASCADE,
  ocr_result_id        BIGINT REFERENCES ocr_results(id),
  corrected_fields     JSONB NOT NULL,
  corrected_text       TEXT,
  note                 TEXT,
  corrected_by         BIGINT NOT NULL REFERENCES users(id),
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ocr_corrections_doc_idx ON ocr_corrections(property_document_id);

-- ---------- Property-level verification ----------
CREATE TABLE IF NOT EXISTS verification_reviews (
  id          BIGSERIAL PRIMARY KEY,
  property_id BIGINT NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  reviewer_id BIGINT NOT NULL REFERENCES users(id),
  action      TEXT NOT NULL,  -- submitted | review_started | correction_requested | approved | rejected | published | unpublished
  notes       TEXT,
  trust_score INTEGER,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS verification_reviews_property_idx ON verification_reviews(property_id);

CREATE TABLE IF NOT EXISTS verification_findings (
  id                BIGSERIAL PRIMARY KEY,
  property_id       BIGINT NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  document_type_id  BIGINT REFERENCES document_types(id),
  title             TEXT NOT NULL,
  detail            TEXT,
  severity          TEXT NOT NULL DEFAULT 'info' CHECK (severity IN ('ok','info','warning','critical')),
  visible_in_report BOOLEAN NOT NULL DEFAULT TRUE,
  created_by        BIGINT NOT NULL REFERENCES users(id),
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS verification_findings_property_idx ON verification_findings(property_id);

-- ---------- Reports & payments ----------
CREATE TABLE IF NOT EXISTS property_reports (
  id           BIGSERIAL PRIMARY KEY,
  property_id  BIGINT NOT NULL UNIQUE REFERENCES properties(id) ON DELETE CASCADE,
  price        INTEGER NOT NULL,
  summary      TEXT,
  generated_by BIGINT REFERENCES users(id),
  generated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS report_purchases (
  id              BIGSERIAL PRIMARY KEY,
  report_id       BIGINT NOT NULL REFERENCES property_reports(id),
  property_id     BIGINT NOT NULL REFERENCES properties(id),
  buyer_id        BIGINT NOT NULL REFERENCES users(id),
  amount          INTEGER NOT NULL,
  payment_method  TEXT,
  transaction_ref TEXT,
  status          TEXT NOT NULL DEFAULT 'unpaid'
                  CHECK (status IN ('unpaid','payment_pending','paid','report_unlocked','cancelled')),
  confirmed_by    BIGINT REFERENCES users(id),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  paid_at         TIMESTAMPTZ,
  unlocked_at     TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS report_purchases_buyer_idx ON report_purchases(buyer_id, property_id);

-- ---------- Visits, realtors, deals ----------
CREATE TABLE IF NOT EXISTS visit_requests (
  id             BIGSERIAL PRIMARY KEY,
  property_id    BIGINT NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  buyer_id       BIGINT NOT NULL REFERENCES users(id),
  preferred_date TEXT NOT NULL,     -- YYYY-MM-DD as chosen by the buyer (kept as text: no timezone shifts)
  preferred_time TEXT NOT NULL,     -- HH:MM
  message        TEXT,
  status         TEXT NOT NULL DEFAULT 'requested'
                 CHECK (status IN ('requested','approved','declined','completed','cancelled')),
  response_note  TEXT,
  handled_by     BIGINT REFERENCES users(id),
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS visit_requests_property_idx ON visit_requests(property_id);

CREATE TABLE IF NOT EXISTS realtor_leads (
  id               BIGSERIAL PRIMARY KEY,
  property_id      BIGINT NOT NULL REFERENCES properties(id),
  buyer_id         BIGINT NOT NULL REFERENCES users(id),
  visit_request_id BIGINT REFERENCES visit_requests(id),
  realtor_id       BIGINT NOT NULL REFERENCES users(id),
  assigned_by      BIGINT NOT NULL REFERENCES users(id),
  status           TEXT NOT NULL DEFAULT 'lead_received'
                   CHECK (status IN ('lead_received','accepted','rejected','negotiation','deal_in_progress','registration_completed','closed','cancelled')),
  notes            TEXT,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS realtor_leads_realtor_idx ON realtor_leads(realtor_id);

CREATE TABLE IF NOT EXISTS deal_tracking (
  id          BIGSERIAL PRIMARY KEY,
  lead_id     BIGINT NOT NULL REFERENCES realtor_leads(id) ON DELETE CASCADE,
  from_status TEXT,
  to_status   TEXT NOT NULL,
  note        TEXT,
  updated_by  BIGINT NOT NULL REFERENCES users(id),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS deal_tracking_lead_idx ON deal_tracking(lead_id);

-- Lock every table against Supabase's Data API (no policies = no access for anon/authenticated).
DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['users','sessions','settings','document_categories','document_types','properties','property_images',
    'property_documents','document_reviews','ocr_jobs','ocr_results','ocr_corrections','verification_reviews','verification_findings',
    'property_reports','report_purchases','visit_requests','realtor_leads','deal_tracking']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
  END LOOP;
END $$;
