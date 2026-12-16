-- Optional but recommended after terminology import.
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE INDEX IF NOT EXISTS terminology_display_trgm_idx ON "TerminologyConcept" USING gin ("display" gin_trgm_ops);
CREATE INDEX IF NOT EXISTS terminology_code_trgm_idx ON "TerminologyConcept" USING gin ("code" gin_trgm_ops);
