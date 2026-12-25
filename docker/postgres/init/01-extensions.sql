-- Runs only on first init of an empty data directory, so tools that expect
-- the extensions (the pg integration preflight) work before the backend has
-- started. The backend's initial migration creates the same extensions
-- (IF NOT EXISTS) and owns them from then on.
CREATE EXTENSION IF NOT EXISTS postgis;
CREATE EXTENSION IF NOT EXISTS vector;
CREATE EXTENSION IF NOT EXISTS pg_trgm;
