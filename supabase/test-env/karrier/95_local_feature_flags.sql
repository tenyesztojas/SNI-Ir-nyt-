-- CSAK HELYI / IZOLÁLT TESZTKÖRNYEZET: a Karrier személyes funkcióinak és a munkáltatói regisztrációnak
-- adatbázis-szintű kapcsolói. Productionben TILOS futtatni (ott a kapcsolók a jogi jóváhagyásig zárva maradnak).
INSERT INTO public.vk_settings (key, enabled) VALUES ('personal_features_enabled', true), ('employer_registration_enabled', true)
ON CONFLICT (key) DO UPDATE SET enabled = excluded.enabled, updated_at = now();

-- Helyi HMAC-tesztkulcs (32 bájt véletlen, csak az adatbázisban keletkezik, sehol nem jelenik meg).
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM vault.decrypted_secrets WHERE name = 'vk_legal_hmac_v1') THEN
    PERFORM vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'vk_legal_hmac_v1', 'VK jogi napló HMAC – HELYI TESZTKULCS');
  END IF;
END $$;
