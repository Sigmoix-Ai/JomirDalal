-- Buyers can ask for a listing's papers (or one paper) to be verified again. The request goes to the seller,
-- who sees which buyer asked and answers it. Idempotent: safe to run on every start.

CREATE TABLE IF NOT EXISTS reverification_requests (
  id                   BIGSERIAL PRIMARY KEY,
  property_id          BIGINT NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  buyer_id             BIGINT NOT NULL REFERENCES users(id),
  property_document_id BIGINT REFERENCES property_documents(id) ON DELETE SET NULL,  -- NULL = all papers
  document_type_name   TEXT,                                                       -- snapshot for display
  message              TEXT,
  status               TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','responded')),
  seller_response      TEXT,
  responded_at         TIMESTAMPTZ,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS reverification_requests_property_idx ON reverification_requests(property_id, id);
CREATE INDEX IF NOT EXISTS reverification_requests_buyer_idx ON reverification_requests(buyer_id, id);
-- One open request per buyer, listing and paper (NULL paper = "all papers").
CREATE UNIQUE INDEX IF NOT EXISTS reverification_requests_one_open
  ON reverification_requests(property_id, buyer_id, COALESCE(property_document_id, 0)) WHERE status = 'open';

ALTER TABLE reverification_requests ENABLE ROW LEVEL SECURITY;
