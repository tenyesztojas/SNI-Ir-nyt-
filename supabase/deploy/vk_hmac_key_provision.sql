-- Védett Karrier – jogi napló HMAC-kulcsának idempotens létrehozása (adatbázison belül).
-- A kulcs a Vaultban keletkezik (32 bájt véletlen), értéke nem kerül kiolvasásra, naplóba vagy kimenetbe.
-- Meglévő kulcsot NEM ír felül (csak a név létezését vizsgálja). Rotációhoz új verziónév kell (runbook).
\set ON_ERROR_STOP 1
BEGIN;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM vault.secrets WHERE name ~ '^vk_legal_hmac_v[0-9]+$') THEN
    PERFORM vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'vk_legal_hmac_v1', 'VK jogi napló HMAC v1');
    RAISE NOTICE 'vk_legal_hmac_v1 létrehozva';
  ELSE
    RAISE NOTICE 'HMAC-kulcs már létezik – nincs változás';
  END IF;
END $$;
COMMIT;
