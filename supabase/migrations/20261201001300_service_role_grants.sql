-- =====================================================================
-- Explicit privileges for service_role (trusted server code: Edge
-- Functions). Current Supabase projects no longer give API roles DML on
-- new tables by default (service_role received only TRUNCATE/REFERENCES/
-- TRIGGER/MAINTAIN), so server-side workflows could not read or write.
--
-- service_role bypasses RLS and is never exposed to browsers; every Edge
-- Function authorizes the caller before using it.
-- =====================================================================

grant usage on schema public to service_role;
grant select, insert, update, delete on all tables in schema public to service_role;
grant usage, select on all sequences in schema public to service_role;
grant execute on all functions in schema public to service_role;

-- Tables, sequences and functions created by later migrations.
alter default privileges in schema public grant select, insert, update, delete on tables to service_role;
alter default privileges in schema public grant usage, select on sequences to service_role;
alter default privileges in schema public grant execute on functions to service_role;
