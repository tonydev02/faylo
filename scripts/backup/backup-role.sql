-- The role of the nightly backup (#247). It can read everything and change nothing, so the secret that runs without
-- approval every night cannot damage the data. It has no password and cannot sign in until the owner sets one.
CREATE ROLE faylo_backup WITH LOGIN BYPASSRLS NOCREATEDB NOCREATEROLE CONNECTION LIMIT 5;
GRANT pg_read_all_data TO faylo_backup;
ALTER ROLE faylo_backup SET default_transaction_read_only = on;
