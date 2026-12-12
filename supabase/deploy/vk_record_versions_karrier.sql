-- A(z) karrier szakasz migrációs verzióinak rögzítése a Supabase migrációs naplóban (ha létezik), ugyanabban a tranzakcióban.
DO $$ BEGIN
  IF to_regclass('supabase_migrations.schema_migrations') IS NOT NULL THEN
    INSERT INTO supabase_migrations.schema_migrations (version) SELECT unnest(ARRAY['20261213000000','20261214000000','20261215000000']) ON CONFLICT DO NOTHING;
  END IF;
END $$;
