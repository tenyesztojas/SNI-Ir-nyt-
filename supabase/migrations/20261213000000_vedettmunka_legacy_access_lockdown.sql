-- ============================================================================
-- F2 – A régi VédettMunka közvetlen API-hozzáférésének lezárása (fail-closed)
--
-- A régi VédettMunka megszűnt (lib/vedettmunka/closure.ts). Ez a migráció a közvetlen PostgREST-hozzáférést
-- is lezárja: az anon és az authenticated szerepkör a régi táblákon semmilyen jogot nem kap (olvasás, írás,
-- törlés). Az adatok, táblák, RLS-szabályok és a hotfix triggerei változatlanul megmaradnak; a service_role
-- (adminisztratív adatvédelmi kérelmek, export, törlés) és az FK-kaszkádok (fióktörlés) működnek.
-- Idempotens; a nem létező táblákat kihagyja. Visszaállítás:
-- supabase/deferred_migrations/ROLLBACK_20261213000000_vedettmunka_legacy_access_lockdown.sql
-- ============================================================================
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['employers','job_posts','job_alerts','job_applications_log','job_reports',
                           'vm_admin_audit_log','vm_consent_log','vm_job_attributes','vm_job_attribute_values',
                           'vm_work_profiles'] LOOP
    IF to_regclass('public.' || t) IS NOT NULL THEN
      EXECUTE format('REVOKE ALL ON TABLE public.%I FROM PUBLIC, anon, authenticated', t);
      EXECUTE format('COMMENT ON TABLE public.%I IS %L', t,
        'Régi VédettMunka – megszűnt, csak megőrzött adat (F2, 20261213000000). Kliens-hozzáférés nincs.');
    END IF;
  END LOOP;
END $$;
