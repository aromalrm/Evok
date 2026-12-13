-- Baseline: turn on pgvector for search embeddings (Milestone 7).
-- Supabase installs extensions into the "extensions" schema.
CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA extensions;
