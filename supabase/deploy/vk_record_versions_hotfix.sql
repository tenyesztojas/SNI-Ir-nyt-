-- A(z) hotfix szakasz migrációs verzióinak rögzítése a Supabase migrációs naplóban (ha létezik), ugyanabban a tranzakcióban.
DO $$ BEGIN
  IF to_regclass('supabase_migrations.schema_migrations') IS NOT NULL THEN
    INSERT INTO supabase_migrations.schema_migrations (version) SELECT unnest(ARRAY['20261211000000','20261211000050','20261211000060']) ON CONFLICT DO NOTHING;
  END IF;
END $$;
