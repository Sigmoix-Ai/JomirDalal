-- Workflow v2 (docs/WORKFLOW_V2.md): advocate + transcription team, notarized copies, AI report,
-- realtor profiles with bookable availability, extra flat details. Idempotent like 0001.

-- ---------- Roles: "trust" becomes "advocate"; new "transcriber" ----------
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check;
UPDATE users SET role = 'advocate' WHERE role = 'trust';
ALTER TABLE users ADD CONSTRAINT users_role_check CHECK (role IN ('admin','seller','buyer','realtor','advocate','transcriber'));

-- ---------- Flat details ----------
ALTER TABLE properties ADD COLUMN IF NOT EXISTS carpet_area_sqft  INTEGER;
ALTER TABLE properties ADD COLUMN IF NOT EXISTS livable_area_sqft INTEGER;
ALTER TABLE properties ADD COLUMN IF NOT EXISTS has_parking       BOOLEAN;

-- ---------- Notarized copy (uploaded by the advocate) + transcription state, per document ----------
ALTER TABLE property_documents ADD COLUMN IF NOT EXISTS notarized_storage_key   TEXT;
ALTER TABLE property_documents ADD COLUMN IF NOT EXISTS notarized_mime_type     TEXT;
ALTER TABLE property_documents ADD COLUMN IF NOT EXISTS notarized_original_name TEXT;
ALTER TABLE property_documents ADD COLUMN IF NOT EXISTS notarized_file_size     INTEGER;
ALTER TABLE property_documents ADD COLUMN IF NOT EXISTS notarized_by            BIGINT REFERENCES users(id);
ALTER TABLE property_documents ADD COLUMN IF NOT EXISTS notarized_at            TIMESTAMPTZ;
ALTER TABLE property_documents ADD COLUMN IF NOT EXISTS transcription_status    TEXT NOT NULL DEFAULT 'pending'
  CHECK (transcription_status IN ('pending','in_progress','completed'));

-- Page-by-page transcription. Every save is a new row (latest = current); ocr_results stay untouched.
CREATE TABLE IF NOT EXISTS document_transcriptions (
  id                   BIGSERIAL PRIMARY KEY,
  property_document_id BIGINT NOT NULL REFERENCES property_documents(id) ON DELETE CASCADE,
  pages                JSONB NOT NULL,              -- [{page, text}]
  is_complete          BOOLEAN NOT NULL DEFAULT FALSE,
  note                 TEXT,
  transcribed_by       BIGINT NOT NULL REFERENCES users(id),
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS document_transcriptions_doc_idx ON document_transcriptions(property_document_id, id);

-- ---------- AI report (one per property, regenerated in place) ----------
ALTER TABLE property_reports ADD COLUMN IF NOT EXISTS ai_status TEXT NOT NULL DEFAULT 'none'
  CHECK (ai_status IN ('none','generating','ready','failed'));
ALTER TABLE property_reports ADD COLUMN IF NOT EXISTS ai_report       JSONB;
ALTER TABLE property_reports ADD COLUMN IF NOT EXISTS ai_source       TEXT;     -- 'ai' | 'template'
ALTER TABLE property_reports ADD COLUMN IF NOT EXISTS ai_model        TEXT;
ALTER TABLE property_reports ADD COLUMN IF NOT EXISTS ai_error        TEXT;
ALTER TABLE property_reports ADD COLUMN IF NOT EXISTS ai_requested_by BIGINT REFERENCES users(id);
ALTER TABLE property_reports ADD COLUMN IF NOT EXISTS ai_started_at   TIMESTAMPTZ;
ALTER TABLE property_reports ADD COLUMN IF NOT EXISTS ai_generated_at TIMESTAMPTZ;

-- ---------- Realtor profiles & bookable appointments ----------
CREATE TABLE IF NOT EXISTS realtor_profiles (
  user_id           BIGINT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  bio               TEXT,
  photo_storage_key TEXT,
  photo_mime_type   TEXT,
  -- Weekly hours in Asia/Dhaka time: [{day: 0-6 (0 = Sunday), start: "HH:MM", end: "HH:MM"}]
  availability      JSONB NOT NULL DEFAULT '[]'::jsonb,
  slot_minutes      INTEGER NOT NULL DEFAULT 60 CHECK (slot_minutes IN (30,45,60,90,120)),
  is_listed         BOOLEAN NOT NULL DEFAULT TRUE,
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE visit_requests ADD COLUMN IF NOT EXISTS realtor_id       BIGINT REFERENCES users(id);
ALTER TABLE visit_requests ADD COLUMN IF NOT EXISTS scheduled_at     TIMESTAMPTZ;
ALTER TABLE visit_requests ADD COLUMN IF NOT EXISTS duration_minutes INTEGER;
ALTER TABLE visit_requests DROP CONSTRAINT IF EXISTS visit_requests_status_check;
ALTER TABLE visit_requests ADD CONSTRAINT visit_requests_status_check
  CHECK (status IN ('requested','approved','declined','completed','no_show','cancelled'));
-- Backstop against double booking (the app also checks overlaps under a per-realtor lock).
CREATE UNIQUE INDEX IF NOT EXISTS visit_requests_realtor_slot_key ON visit_requests(realtor_id, scheduled_at)
  WHERE status IN ('requested','approved');
CREATE INDEX IF NOT EXISTS visit_requests_realtor_idx ON visit_requests(realtor_id, scheduled_at);

DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['document_transcriptions','realtor_profiles'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
  END LOOP;
END $$;
