-- One read-only transaction. Both dumps and the fingerprints read the same snapshot, so they always agree.
\set ON_ERROR_STOP on
\set VERBOSITY sqlstate
SET statement_timeout = 0;
BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY;
\o /work/server.txt
SELECT pg_catalog.current_setting('server_version_num')::integer / 10000;
\o
SELECT pg_catalog.pg_export_snapshot() AS snapshot \gset
\setenv FAYLO_SNAPSHOT :snapshot
\! pg_dump --no-password --format=custom --strict-names --snapshot="$FAYLO_SNAPSHOT" --schema=public --schema=private --schema=supabase_migrations --file=/work/app.dump
\if :SHELL_ERROR
SELECT 1 / 0;
\endif
\! pg_dump --no-password --format=custom --strict-names --snapshot="$FAYLO_SNAPSHOT" --data-only --table=auth.users --table=auth.identities --file=/work/auth.dump
\if :SHELL_ERROR
SELECT 1 / 0;
\endif
\i /work/fingerprint.sql
COMMIT;
