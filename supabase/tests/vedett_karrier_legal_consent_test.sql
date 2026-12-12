-- F5 – jogi napló, hozzájárulási kapu, visszavonás, megosztás, fióktörlés, megőrzés (ELDOBHATÓ, HELYI Postgres)
\set ON_ERROR_STOP 1
CREATE SCHEMA IF NOT EXISTS t; GRANT USAGE ON SCHEMA t TO anon, authenticated, service_role;
CREATE OR REPLACE FUNCTION t.as_user(u text) RETURNS void LANGUAGE sql AS $$ SELECT set_config('request.jwt.claim.sub', u, false) $$;
CREATE OR REPLACE FUNCTION t.ok(c boolean, n text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF c THEN RAISE NOTICE 'PASS: %', n; ELSE RAISE EXCEPTION 'FAIL: %', n; END IF; END $$;
CREATE OR REPLACE FUNCTION t.err(q text, n text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN BEGIN EXECUTE q; EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'PASS: % (%)', n, SQLERRM; RETURN; END; RAISE EXCEPTION 'FAIL: % – nem kapott hibát', n; END $$;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA t TO anon, authenticated, service_role;
INSERT INTO auth.users(id) VALUES ('a1000000-0000-4000-8000-0000000000a1'), ('b2000000-0000-4000-8000-0000000000b2') ON CONFLICT DO NOTHING;
\set A '\'a1000000-0000-4000-8000-0000000000a1\''
\set B '\'b2000000-0000-4000-8000-0000000000b2\''

-- HMAC-kulcs nélkül a jogi esemény nem rögzíthető (fail-closed, nincs hash-tartalék)
SET ROLE authenticated; SELECT t.as_user(:A);
SELECT t.err($$SELECT vk_record_legal_event('terms_accepted')$$, 'hiányzó HMAC-kulcsnál nincs eseményrögzítés');
SELECT t.err($$SELECT vk__subject_ref(auth.uid())$$, 'kliens nem hívhatja a HMAC-függvényt');
SELECT t.err($$SELECT * FROM vault.decrypted_secrets$$, 'kliens nem olvashatja a titkokat');
RESET ROLE;
SELECT vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'vk_legal_hmac_v1', 'helyi teszt');
-- Kapcsolók zárva (production alapállapot): közvetlen API-val sem lehet hozzájárulni / munkáltatót regisztrálni
SET ROLE authenticated; SELECT t.as_user(:A);
SELECT vk_record_legal_event('terms_accepted'); SELECT vk_record_legal_event('privacy_acknowledged'); SELECT vk_record_legal_event('age_18_confirmed');
SELECT t.err($$SELECT vk_record_legal_event('personalization_consent_given')$$, 'zárt kapcsolónál a személyre szabás közvetlen RPC-vel sem kapcsolható be');
SELECT t.err($$INSERT INTO vk_employers(owner_user_id, organization_name, contact_email) VALUES (auth.uid(), 'x', 'x@example.test')$$, 'zárt kapcsolónál munkáltató közvetlen API-val sem regisztrálhat');
SELECT t.err($$SELECT vk_setting_enabled('x'); INSERT INTO vk_settings VALUES ('personal_features_enabled', true)$$, 'kliens nem nyithatja a kapcsolót');
RESET ROLE;
INSERT INTO vk_settings(key, enabled) VALUES ('personal_features_enabled', true), ('employer_registration_enabled', true);
SET ROLE authenticated; SELECT t.as_user(:A);
-- Hozzájárulás nélkül: a meglévő profilhoz sem fér hozzá, nem írhat
SELECT t.err($$INSERT INTO career_profiles(user_id, is_active) VALUES (auth.uid(), true)$$, 'hozzájárulás nélkül nem írhat profilt');
SELECT t.err($$SELECT vk_record_legal_event('nem_letezo')$$, 'ismeretlen eseménytípus elutasítva');
SELECT t.err($$INSERT INTO vk_legal_events(user_id, subject_ref, event_type) VALUES (auth.uid(), 'x', 'terms_accepted')$$, 'közvetlen naplóírás tiltott');
SELECT t.ok(vk_karrier_access_ok(auth.uid()) AND NOT vk_personalization_ok(auth.uid()), 'belépési feltételek ≠ személyre szabási hozzájárulás');
SELECT t.err($$INSERT INTO career_profiles(user_id, is_active) VALUES (auth.uid(), true)$$, 'csak ÁSZF-fel még nem írhat');
SELECT vk_record_legal_event('personalization_consent_given');
SELECT t.ok(vk_personalization_ok(auth.uid()), 'kifejezett hozzájárulás után engedélyezett');
INSERT INTO career_profiles(user_id, is_active) VALUES (auth.uid(), true);
INSERT INTO career_profile_dimensions(career_profile_id, sub_dimension_code) SELECT id, 'env_noise' FROM career_profiles WHERE user_id = auth.uid();
INSERT INTO user_skills(user_id, skill_id, proficiency) SELECT auth.uid(), id, 'basic' FROM skills LIMIT 1;
INSERT INTO career_interests(user_id, job_family_id, interest_level) SELECT auth.uid(), id, 'strong' FROM job_families LIMIT 1;
INSERT INTO work_preference_documents(user_id, career_profile_id, title_hu) SELECT auth.uid(), id, 'Szintetikus' FROM career_profiles WHERE user_id = auth.uid();
COMMIT; BEGIN READ ONLY;
SELECT t.ok((SELECT count(*) FROM career_profiles) = 1 AND (SELECT count(*) FROM user_skills) = 1, 'olvasás read-only tranzakcióban is működik (PostgREST GET)');
COMMIT;
SELECT t.ok((SELECT count(*) FROM vk_legal_events WHERE user_id = auth.uid()) = 4 AND (SELECT bool_and(created_at <= now()) FROM vk_legal_events), 'napló: 4 esemény, szerveroldali idő');
SELECT t.err($$UPDATE vk_legal_events SET event_type = 'terms_accepted'$$, 'napló nem módosítható');
SELECT t.err($$DELETE FROM vk_legal_events$$, 'napló nem törölhető');
-- Megosztás: 7 nap, új token, visszavonás
SELECT t.ok((SELECT (vk_share_preference_document(id)->>'share_expires_at')::timestamptz BETWEEN now() + interval '6 days 23 hours' AND now() + interval '7 days 1 minute'
             FROM work_preference_documents WHERE user_id = auth.uid()), 'megosztás: 7 napos szerveroldali lejárat');
CREATE TEMP TABLE tok AS SELECT share_token FROM work_preference_documents WHERE user_id = auth.uid();
GRANT SELECT ON tok TO anon, authenticated;
SELECT vk_share_preference_document(id) FROM work_preference_documents WHERE user_id = auth.uid();
SELECT t.ok((SELECT share_token FROM work_preference_documents WHERE user_id = auth.uid()) <> (SELECT share_token FROM tok), 'minden megosztás új tokent kap');
-- Másik felhasználó
SELECT t.as_user(:B);
SELECT t.ok((SELECT count(*) FROM career_profiles) = 0 AND (SELECT count(*) FROM vk_legal_events) = 0, 'másik felhasználó semmit nem lát');
SELECT t.ok(NOT vk_personalization_active(:A) AND NOT vk_karrier_access_ok(:A) AND NOT vk_personalization_ok(:A), 'más felhasználó hozzájárulási állapota nem kérdezhető le (nincs orákulum)');
SELECT t.err($$SELECT vk_share_preference_document((SELECT id FROM work_preference_documents LIMIT 1))$$, 'idegen dokumentum nem osztható meg');
SELECT t.err($$SELECT vk_record_legal_event('personalization_consent_given')$$, 'személyre szabás előtt ÁSZF + tájékoztató + 18+ kell');
RESET ROLE; SET ROLE anon; SELECT t.as_user('');
SELECT t.ok((SELECT count(*) FROM work_preference_documents) = 0, 'anon: token nélkül nincs listázás (régi publikus policy megszűnt)');
SELECT t.ok((SELECT count(*) FROM vk_get_shared_preference_document((SELECT share_token FROM tok))) = 0, 'anon: régi token érvénytelen');
RESET ROLE;
UPDATE work_preference_documents SET share_expires_at = NULL WHERE user_id = :A;
CREATE TEMP TABLE cur AS SELECT share_token FROM work_preference_documents WHERE user_id = :A; GRANT SELECT ON cur TO anon;
SET ROLE anon;
SELECT t.ok((SELECT count(*) FROM vk_get_shared_preference_document((SELECT share_token FROM cur))) = 0, 'lejárat nélküli (régi) token fail-closed');
RESET ROLE; UPDATE work_preference_documents SET share_expires_at = now() + interval '1 day' WHERE user_id = :A; SET ROLE anon;
SELECT t.ok((SELECT count(*) FROM vk_get_shared_preference_document((SELECT share_token FROM cur))) = 1, 'érvényes token olvasható');
SELECT t.ok(NOT EXISTS (SELECT 1 FROM information_schema.routines r JOIN information_schema.parameters p ON p.specific_name = r.specific_name
             WHERE r.routine_name = 'vk_get_shared_preference_document' AND p.parameter_name IN ('user_id', 'share_token', 'career_profile_id')),
            'a tokenes olvasás nem adja ki a tulajdonos azonosítóját és a tokent');
RESET ROLE; UPDATE work_preference_documents SET share_expires_at = now() - interval '1 second' WHERE user_id = :A; SET ROLE anon;
SELECT t.ok((SELECT count(*) FROM vk_get_shared_preference_document((SELECT share_token FROM cur))) = 0, 'lejárt token nem olvasható');
RESET ROLE;
-- Visszavonás: atomi törlés, más adat érintetlen
SET ROLE authenticated; SELECT t.as_user(:A);
SELECT t.ok((vk_withdraw_personalization()->>'profiles')::int = 1, 'visszavonás törli a profilt');
RESET ROLE;
SELECT t.ok((SELECT count(*) FROM career_profiles WHERE user_id = :A) + (SELECT count(*) FROM user_skills WHERE user_id = :A)
          + (SELECT count(*) FROM career_interests WHERE user_id = :A) + (SELECT count(*) FROM work_preference_documents WHERE user_id = :A)
          + (SELECT count(*) FROM career_profile_dimensions) = 0, 'visszavonás után nincs személyre szabott VK-adat (dokumentum, token is)');
SELECT t.ok((SELECT count(*) FROM job_families) = 25 AND (SELECT count(*) FROM skills) = 60, 'referenciaadatok érintetlenek');
SET ROLE authenticated; SELECT t.as_user(:A);
SELECT t.ok(NOT vk_personalization_ok(auth.uid()), 'visszavonás után a kapu zár');
SELECT t.err($$INSERT INTO career_profiles(user_id, is_active) VALUES (auth.uid(), true)$$, 'visszavonás után nem írhat (közvetlen API)');
RESET ROLE;
-- Verzióváltás: új ÁSZF-verzió → új elfogadás kell
INSERT INTO vk_legal_documents(code, version, sha256, title_hu, created_at) VALUES ('VK-ASZF', '1.1', 'x', 'teszt', now() + interval '1 second');
SELECT t.ok(NOT vk_karrier_access_ok(:A), 'új ÁSZF-verzió után újra el kell fogadni');
DELETE FROM vk_legal_documents WHERE version = '1.1';
-- Fióktörlés: minimális bizonyíték marad, személyes kötés nélkül
DELETE FROM auth.users WHERE id = :A;
SELECT t.ok((SELECT count(*) FROM vk_legal_events WHERE user_id IS NULL AND subject_ref IN (SELECT vk_legal_subject_refs('a1000000-0000-4000-8000-0000000000a1'))) >= 6,
            'fióktörlés: a bizonyíték HMAC-álnévvel megmarad és adatvédelmi megkereséshez visszakereshető');
SELECT t.ok(NOT EXISTS (SELECT 1 FROM vk_legal_events WHERE subject_ref = encode(extensions.digest('a1000000-0000-4000-8000-0000000000a1', 'sha256'), 'hex'))
            AND (SELECT bool_and(subject_ref LIKE 'hmac-v1:%') FROM vk_legal_events), 'nincs só nélküli hash, minden álnév HMAC v1');
-- Kulcsrotáció: új események v2-vel, a régi bizonyítékok változatlanok
CREATE TEMP TABLE before_rot AS SELECT id, subject_ref FROM vk_legal_events;
SELECT vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'vk_legal_hmac_v2', 'helyi teszt v2');
SET ROLE authenticated; SELECT t.as_user(:B); SELECT vk_record_legal_event('terms_accepted'); RESET ROLE;
SELECT t.ok((SELECT subject_ref LIKE 'hmac-v2:%' FROM vk_legal_events ORDER BY id DESC LIMIT 1), 'rotáció után az új esemény v2-es álnevet kap');
SELECT t.ok(NOT EXISTS (SELECT 1 FROM before_rot b JOIN vk_legal_events e USING (id) WHERE e.subject_ref <> b.subject_ref), 'rotáció után a korábbi bizonyítékok változatlanok');
SELECT t.ok((SELECT count(*) FROM vk_legal_subject_refs(:B)) = 2, 'a visszakereséshez mindkét kulcsverzió elérhető');
-- Megőrzési cleanup: dry-run nem töröl; csak service_role
SET ROLE authenticated; SELECT t.err($$SELECT vk_retention_cleanup(false)$$, 'cleanup kliensről tiltott'); RESET ROLE;
INSERT INTO vk_employer_status_events(actor_user_id, actor_kind, from_status, to_status, reason, created_at) VALUES
  (:B, 'admin', 'pending', 'approved', NULL, now() - interval '13 months'),
  (:B, 'admin', 'pending', 'approved', NULL, now() - interval '1 month');
SELECT t.err($$DELETE FROM vk_employer_status_events$$, 'audit a cleanupon kívül nem törölhető (postgres sem)');
SET ROLE service_role;
SELECT t.ok((vk_retention_cleanup(true)->>'employer_audit_12m')::int = 1, 'cleanup dry-run: 1 lejárt auditsor, nem töröl');
RESET ROLE; SELECT t.ok((SELECT count(*) FROM vk_employer_status_events) = 2, 'dry-run után minden megvan'); SET ROLE service_role;
SELECT vk_retention_cleanup(false); SELECT vk_retention_cleanup(false);
RESET ROLE;
SELECT t.ok((SELECT count(*) FROM vk_employer_status_events) = 1, 'cleanup: csak a 12 hónapnál régebbi auditsor törlődött, idempotens');
SELECT t.err($$DELETE FROM vk_employer_status_events$$, 'cleanup után is append-only');
