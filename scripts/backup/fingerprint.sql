-- Writes one JSON line per table and per kind of object to /work/entries.jsonl: a count and a SHA-256, never a value.
SET search_path TO pg_catalog;
SET TimeZone TO 'UTC';
SET DateStyle TO 'ISO, YMD';
SET IntervalStyle TO 'iso_8601';
SET extra_float_digits TO 3;
SET bytea_output TO 'hex';
\o /work/entries.jsonl
SELECT format(
  $query$SELECT json_build_object('kind', 'table', 'name', %L, 'count', count(*), 'sha256',
    encode(sha256(convert_to(coalesce(string_agg(row_hash, '' ORDER BY row_hash COLLATE "C"), ''), 'UTF8')), 'hex'))
    FROM (SELECT encode(sha256(convert_to(ROW(%s)::text, 'UTF8')), 'hex') AS row_hash FROM %I.%I AS t) AS hashed$query$,
  picked.schema_name || '.' || picked.table_name, picked.columns, picked.schema_name, picked.table_name)
FROM (
  SELECT n.nspname::text AS schema_name, c.relname::text AS table_name,
         string_agg(format('t.%I', a.attname), ', ' ORDER BY a.attname::text COLLATE "C") AS columns
  FROM pg_class AS c
  JOIN pg_namespace AS n ON n.oid = c.relnamespace
  JOIN pg_attribute AS a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
  WHERE c.relkind IN ('r', 'p')
    AND (n.nspname IN ('public', 'private', 'supabase_migrations')
      -- Fixed columns: a newer project can have more columns in Supabase's own tables.
      OR (n.nspname = 'auth' AND c.relname = 'users' AND a.attname IN ('id', 'aud', 'role', 'email', 'email_confirmed_at',
          'last_sign_in_at', 'raw_app_meta_data', 'raw_user_meta_data', 'created_at', 'updated_at', 'banned_until', 'deleted_at'))
      OR (n.nspname = 'auth' AND c.relname = 'identities' AND a.attname IN ('id', 'user_id', 'provider', 'provider_id',
          'identity_data', 'last_sign_in_at', 'created_at', 'updated_at')))
  GROUP BY n.nspname, c.relname
) AS picked
ORDER BY picked.schema_name COLLATE "C", picked.table_name COLLATE "C"
\gexec
WITH scope AS (
  SELECT oid, nspname FROM pg_namespace WHERE nspname IN ('public', 'private')
), item(kind, line) AS (
  SELECT 'relation', concat_ws('|', c.oid::regclass, c.relkind, pg_get_userbyid(c.relowner), c.relrowsecurity, c.relforcerowsecurity, c.reloptions::text)
  FROM pg_class AS c JOIN scope AS s ON s.oid = c.relnamespace WHERE c.relkind IN ('r', 'p', 'v', 'm', 'S')
  UNION ALL
  SELECT 'column', concat_ws('|', c.oid::regclass, a.attname, format_type(a.atttypid, a.atttypmod), a.attnotnull, a.attidentity::text, a.attgenerated::text, pg_get_expr(d.adbin, d.adrelid))
  FROM pg_class AS c JOIN scope AS s ON s.oid = c.relnamespace
  JOIN pg_attribute AS a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
  LEFT JOIN pg_attrdef AS d ON d.adrelid = c.oid AND d.adnum = a.attnum WHERE c.relkind IN ('r', 'p', 'v', 'm')
  UNION ALL
  SELECT 'view', concat_ws('|', c.oid::regclass, pg_get_viewdef(c.oid))
  FROM pg_class AS c JOIN scope AS s ON s.oid = c.relnamespace WHERE c.relkind IN ('v', 'm')
  UNION ALL
  SELECT 'constraint', concat_ws('|', k.conrelid::regclass, k.conname, k.convalidated, pg_get_constraintdef(k.oid))
  FROM pg_constraint AS k JOIN scope AS s ON s.oid = k.connamespace
  UNION ALL
  SELECT 'index', pg_get_indexdef(i.indexrelid)
  FROM pg_index AS i JOIN pg_class AS c ON c.oid = i.indrelid JOIN scope AS s ON s.oid = c.relnamespace
  UNION ALL
  SELECT 'trigger', concat_ws('|', g.tgenabled::text, pg_get_triggerdef(g.oid))
  FROM pg_trigger AS g JOIN pg_class AS c ON c.oid = g.tgrelid JOIN scope AS s ON s.oid = c.relnamespace WHERE NOT g.tgisinternal
  UNION ALL
  SELECT 'policy', concat_ws('|', p.polrelid::regclass, p.polname, p.polcmd::text, p.polpermissive,
    (SELECT string_agg(CASE WHEN r = 0 THEN 'PUBLIC' ELSE pg_get_userbyid(r)::text END, ',' ORDER BY CASE WHEN r = 0 THEN 'PUBLIC' ELSE pg_get_userbyid(r)::text END COLLATE "C") FROM unnest(p.polroles) AS r),
    'using', pg_get_expr(p.polqual, p.polrelid), 'check', pg_get_expr(p.polwithcheck, p.polrelid))
  FROM pg_policy AS p JOIN pg_class AS c ON c.oid = p.polrelid JOIN scope AS s ON s.oid = c.relnamespace
  UNION ALL
  SELECT 'function', concat_ws('|', f.oid::regprocedure, pg_get_userbyid(f.proowner), pg_get_functiondef(f.oid))
  FROM pg_proc AS f JOIN scope AS s ON s.oid = f.pronamespace WHERE f.prokind IN ('f', 'p')
  UNION ALL
  SELECT 'type', concat_ws('|', y.oid::regtype, pg_get_userbyid(y.typowner), (SELECT string_agg(e.enumlabel::text, ',' ORDER BY e.enumsortorder) FROM pg_enum AS e WHERE e.enumtypid = y.oid))
  FROM pg_type AS y JOIN scope AS s ON s.oid = y.typnamespace WHERE y.typtype = 'e'
  UNION ALL
  SELECT 'grant', concat_ws('|', acl.object, CASE WHEN x.grantee = 0 THEN 'PUBLIC' ELSE pg_get_userbyid(x.grantee)::text END, x.privilege_type, x.is_grantable)
  FROM (
    SELECT 'relation ' || c.oid::regclass::text AS object, coalesce(c.relacl, acldefault((CASE c.relkind WHEN 'S' THEN 's' ELSE 'r' END)::"char", c.relowner)) AS acl
    FROM pg_class AS c JOIN scope AS s ON s.oid = c.relnamespace WHERE c.relkind IN ('r', 'p', 'v', 'm', 'S')
    UNION ALL
    SELECT 'column ' || c.oid::regclass::text || '.' || a.attname::text, a.attacl
    FROM pg_class AS c JOIN scope AS s ON s.oid = c.relnamespace JOIN pg_attribute AS a ON a.attrelid = c.oid AND NOT a.attisdropped WHERE a.attacl IS NOT NULL
    UNION ALL
    SELECT 'function ' || f.oid::regprocedure::text, coalesce(f.proacl, acldefault('f'::"char", f.proowner))
    FROM pg_proc AS f JOIN scope AS s ON s.oid = f.pronamespace
    UNION ALL
    SELECT 'type ' || y.oid::regtype::text, coalesce(y.typacl, acldefault('T'::"char", y.typowner))
    FROM pg_type AS y JOIN scope AS s ON s.oid = y.typnamespace WHERE y.typtype = 'e'
    UNION ALL
    -- The `public` schema's own grants belong to the platform; the restore does not touch them.
    SELECT 'schema private', coalesce(n.nspacl, acldefault('n'::"char", n.nspowner)) FROM pg_namespace AS n WHERE n.nspname = 'private'
  ) AS acl, aclexplode(acl.acl) AS x
  UNION ALL
  SELECT 'default grant', concat_ws('|', s.nspname, d.defaclobjtype::text, CASE WHEN x.grantee = 0 THEN 'PUBLIC' ELSE pg_get_userbyid(x.grantee)::text END, x.privilege_type, x.is_grantable)
  FROM pg_default_acl AS d JOIN scope AS s ON s.oid = d.defaclnamespace, aclexplode(d.defaclacl) AS x
  WHERE pg_get_userbyid(d.defaclrole) = 'postgres'
  UNION ALL
  SELECT 'schema access', concat_ws('|', r.rolname, p.privilege, has_schema_privilege(r.rolname, 'public', p.privilege))
  FROM pg_roles AS r CROSS JOIN (VALUES ('USAGE'), ('CREATE')) AS p(privilege) WHERE r.rolname IN ('anon', 'authenticated')
)
SELECT json_build_object('kind', kind, 'name', '(all)', 'count', count(*), 'sha256',
  encode(sha256(convert_to(string_agg(line, E'\n' ORDER BY line COLLATE "C"), 'UTF8')), 'hex'))
FROM item GROUP BY kind ORDER BY kind COLLATE "C";
\o
