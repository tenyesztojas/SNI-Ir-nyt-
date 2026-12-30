# W1 – F16 útvonal- és funkcióleltár (Védett Karrier)

Generálva a tényleges kódból: `node scripts/vk-test-env/f16-route-inventory.mjs --md=docs/vedett-karrier/f16-f24/W1_F16_INVENTORY.md`.
Statikus forráselemzés: a „honnan/hová” az oldal és az általa importált Karrier-komponensek linkjeiből, a betöltési / hiba /
nem-található állapot a saját vagy a szülő szegmens `loading.tsx` / `error.tsx` / `not-found.tsx` fájljából (vagy oldalon belüli
`<Suspense>`-ből), a mobil-lefedettség a böngészős E2E-szkriptekből (melyik nyitja meg az útvonalat, és fut-e 320/375 px-en) jön.
Az üres állapot heurisztika (forrásminta). A regressziót a `__tests__/vedett-karrier/vk-f16-route-inventory.test.ts` őrzi.

Összesen: 29 oldal, 5 végpont; W1-terület: 21, W2-terület (munkáltató, szakértő): 13.
Nyitott hiány: nincs.

## Összefoglaló táblázat

| Útvonal | Szerep | Kapu | Betöltés | Hiba | Üres állapot | Lépésjelző | Következő lépés | Mobil E2E | Hiány |
|---|---|---|---|---|---|---|---|---|---|
| `/vedett-karrier` | nyilvános / álláskereső | nyilvános | nincs | error.tsx | van | nem | nem | admin-pilot-browser-e2e.mjs, c1-header-pref-e2e.mjs, f16-flow-e2e.mjs, karrier-browser-e2e-local.mjs, w2-onboarding-e2e.mjs | – |
| `/vedett-karrier/hozzajarulas` | álláskereső (személyes) | bejelentkezés, hozzájárulás (személyre szabás), zárt személyes kapu (VK_PERSONAL_FEATURES_OPEN) | nincs | error.tsx | – | nem | nem | c1-header-pref-e2e.mjs, f16-flow-e2e.mjs, w2-onboarding-e2e.mjs | – |
| `/vedett-karrier/karrieriranytu` | álláskereső (személyes) | bejelentkezés, hozzájárulás (személyre szabás) | oldalon belüli <Suspense> | error.tsx | van | igen | igen | discovery-browser-e2e.mjs, f16-flow-e2e.mjs, w2-onboarding-e2e.mjs | – |
| `/vedett-karrier/karrieriranytu/fejlodesi-terv` | álláskereső (személyes) | bejelentkezés, hozzájárulás (személyre szabás) | nincs | error.tsx | van | igen | igen | discovery-browser-e2e.mjs, f16-flow-e2e.mjs, w2-onboarding-e2e.mjs | – |
| `/vedett-karrier/karrieriranytu/mentett-lehetosegek` | álláskereső (személyes) | bejelentkezés, hozzájárulás (személyre szabás) | nincs | error.tsx | van | igen | igen | discovery-browser-e2e.mjs, f16-flow-e2e.mjs, w2-onboarding-e2e.mjs | – |
| `/vedett-karrier/karrieriranytu/osszehasonlitas` | álláskereső (személyes) | bejelentkezés, hozzájárulás (személyre szabás) | nincs | error.tsx | van | igen | igen | discovery-browser-e2e.mjs | – |
| `/vedett-karrier/kepessegek` | álláskereső (személyes) | bejelentkezés, hozzájárulás (személyre szabás) | oldalon belüli <Suspense> | error.tsx | – | igen | igen | c1-header-pref-e2e.mjs, f16-flow-e2e.mjs, w2-onboarding-e2e.mjs | – |
| `/vedett-karrier/kompatibilitas/[jobRoleId]` | álláskereső (személyes) | bejelentkezés, hozzájárulás (személyre szabás) | nincs | error.tsx | van | igen | igen | karrier-browser-e2e-local.mjs, vedett-karrier-employer-scenarios-e2e.mjs | – |
| `/vedett-karrier/lehetosegek` | nyilvános / álláskereső | nyilvános | nincs | error.tsx | van | igen | igen | discovery-browser-e2e.mjs, f16-flow-e2e.mjs, karrier-browser-e2e-local.mjs, w3-browse-share-e2e.mjs, w4-admin-mobile-e2e.mjs, w4-employer-e2e.mjs | – |
| `/vedett-karrier/lehetosegek/[id]` | nyilvános / álláskereső | nyilvános | nincs | error.tsx | van | igen | igen | discovery-browser-e2e.mjs, f16-flow-e2e.mjs, w3-browse-share-e2e.mjs, w4-employer-e2e.mjs, vedett-karrier-employer-scenarios-e2e.mjs | – |
| `/vedett-karrier/lehetosegek/osszehasonlitas` | nyilvános / álláskereső | nyilvános | nincs | error.tsx | van | igen | igen | discovery-browser-e2e.mjs | – |
| `/vedett-karrier/munkakorcsaladok` | nyilvános / álláskereső | nyilvános | oldalon belüli <Suspense> | error.tsx | van | igen | igen | f16-flow-e2e.mjs, karrier-browser-e2e-local.mjs | – |
| `/vedett-karrier/munkakorcsaladok/[slug]` | nyilvános / álláskereső | nyilvános | nincs | error.tsx | – | igen | igen | f16-flow-e2e.mjs | – |
| `/vedett-karrier/munkaltato` (W2) | munkáltató | bejelentkezés, munkáltatói fiók | nincs | error.tsx | van | nem | nem | w2-f12-f9-browser-e2e.mjs, w4-employer-e2e.mjs, vedett-karrier-employer-scenarios-e2e.mjs | – |
| `/vedett-karrier/munkaltato/lehetosegek/[id]` (W2) | munkáltató | munkáltatói fiók | nincs | error.tsx | – | nem | nem | w4-employer-e2e.mjs, vedett-karrier-employer-scenarios-e2e.mjs | – |
| `/vedett-karrier/munkaltato/lehetosegek/[id]/elonezet` (W2) | munkáltató | munkáltatói fiók | nincs | error.tsx | – | nem | nem | – | – |
| `/vedett-karrier/munkaltato/lehetosegek/[id]/szerkesztes` (W2) | munkáltató | munkáltatói fiók | nincs | error.tsx | – | nem | nem | – | – |
| `/vedett-karrier/munkaltato/lehetosegek/new` (W2) | munkáltató | munkáltatói fiók | nincs | error.tsx | – | nem | nem | w4-employer-e2e.mjs, vedett-karrier-employer-scenarios-e2e.mjs | – |
| `/vedett-karrier/munkaltato/munkakorok/[id]` (W2) | munkáltató | munkáltatói fiók | nincs | error.tsx | van | nem | nem | karrier-browser-e2e-local.mjs, w4-employer-e2e.mjs, vedett-karrier-employer-scenarios-e2e.mjs | – |
| `/vedett-karrier/munkaltato/munkakorok/[id]/szerkesztes` (W2) | munkáltató | bejelentkezés, munkáltatói fiók | nincs | error.tsx | – | nem | nem | – | – |
| `/vedett-karrier/munkaltato/munkakorok/new` (W2) | munkáltató | bejelentkezés, munkáltatói fiók | nincs | error.tsx | – | nem | nem | vedett-karrier-employer-scenarios-e2e.mjs | – |
| `/vedett-karrier/munkaltato/profil` (W2) | munkáltató | bejelentkezés, munkáltatói fiók | nincs | error.tsx | van | nem | nem | w2-f12-f9-browser-e2e.mjs | – |
| `/vedett-karrier/munkaltato/regisztracio` (W2) | munkáltató | bejelentkezés, munkáltatói fiók | nincs | error.tsx | – | nem | nem | – | – |
| `/vedett-karrier/munkaprofil` | álláskereső (személyes) | bejelentkezés, hozzájárulás (személyre szabás) | oldalon belüli <Suspense> | error.tsx | van | igen | igen | c1-header-pref-e2e.mjs, f16-flow-e2e.mjs, karrier-browser-e2e-local.mjs, w2-onboarding-e2e.mjs, vedett-karrier-employer-scenarios-e2e.mjs | – |
| `/vedett-karrier/pilot` | álláskereső (személyes) | bejelentkezés, zárt személyes kapu (VK_PERSONAL_FEATURES_OPEN) | nincs | error.tsx | van | nem | nem | admin-pilot-browser-e2e.mjs | – |
| `/vedett-karrier/preferencialap` | álláskereső (személyes) | bejelentkezés, hozzájárulás (személyre szabás) | nincs | error.tsx | van | igen | igen | c1-header-pref-e2e.mjs, f16-flow-e2e.mjs, w3-browse-share-e2e.mjs | – |
| `/vedett-karrier/preferencialap/megosztas/[token]` | megosztott link címzettje | megosztási token (lejárat, visszavonás) | nincs | error.tsx | – | nem | nem | f16-flow-e2e.mjs, w3-browse-share-e2e.mjs | – |
| `/vedett-karrier/szakertoi-validacio` (W2) | szakértő | bejelentkezés, szakértői szerep | oldalon belüli <Suspense> | error.tsx | van | nem | nem | karrier-browser-e2e-local.mjs, validation-workspace-e2e-f9.mjs, w2-f12-f9-browser-e2e.mjs | – |
| `/vedett-karrier/vedettmunka-megszunt` | nyilvános / álláskereső | nyilvános | nincs | error.tsx | – | nem | nem | – | – |

## Útvonalanként

### `/vedett-karrier` (oldal)

- Fájl: `app/vedett-karrier/page.tsx`
- Cél: nyilvános kezdőlap (W2 / F28)
- Szerep: nyilvános / álláskereső; kapu: nyilvános
- Honnan érhető el: `/vedett-karrier/hozzajarulas`, `/vedett-karrier/karrieriranytu`, `/vedett-karrier/karrieriranytu/fejlodesi-terv`, `/vedett-karrier/karrieriranytu/mentett-lehetosegek`, `/vedett-karrier/karrieriranytu/osszehasonlitas`, `/vedett-karrier/kepessegek`, `/vedett-karrier/kompatibilitas/[jobRoleId]`, `/vedett-karrier/lehetosegek`, `/vedett-karrier/lehetosegek/[id]`, `/vedett-karrier/lehetosegek/osszehasonlitas`, `/vedett-karrier/munkakorcsaladok`, `/vedett-karrier/munkakorcsaladok/[slug]`, `/vedett-karrier/munkaltato/regisztracio`, `/vedett-karrier/munkaprofil`, `/vedett-karrier/pilot`, `/vedett-karrier/preferencialap`, `/vedett-karrier/preferencialap/megosztas/[token]`, `/vedett-karrier/szakertoi-validacio`, `/vedett-karrier/vedettmunka-megszunt`, `(fejléc)`, `(szerverművelet)`
- Hová vezet tovább: `/vedett-karrier/hozzajarulas`, `/vedett-karrier/karrieriranytu`, `/vedett-karrier/kepessegek`, `/vedett-karrier/lehetosegek`, `/vedett-karrier/lehetosegek/[id]`, `/vedett-karrier/munkakorcsaladok`, `/vedett-karrier/munkaltato`, `/vedett-karrier/munkaprofil`
- Betöltési állapot: nincs
- Hibaállapot: `app/vedett-karrier/error.tsx`; nem található: `app/vedett-karrier/not-found.tsx`
- Üres állapot (heurisztika): van; lépésjelző: nem; „Mi a következő lépés?”: nem
- Böngészős E2E: admin-pilot-browser-e2e.mjs, c1-header-pref-e2e.mjs, f16-flow-e2e.mjs, karrier-browser-e2e-local.mjs, w2-onboarding-e2e.mjs; mobil (320/375 px): admin-pilot-browser-e2e.mjs, c1-header-pref-e2e.mjs, f16-flow-e2e.mjs, karrier-browser-e2e-local.mjs, w2-onboarding-e2e.mjs

### `/vedett-karrier/hozzajarulas` (oldal)

- Fájl: `app/vedett-karrier/hozzajarulas/page.tsx`
- Cél: F5 – Védett Karrier belépési nyilatkozat és személyre szabási hozzájárulás (tervezet szövegek: 03-NYILATKOZATOK).
- Szerep: álláskereső (személyes); kapu: bejelentkezés, hozzájárulás (személyre szabás), zárt személyes kapu (VK_PERSONAL_FEATURES_OPEN)
- Honnan érhető el: `/vedett-karrier`, `/vedett-karrier/karrieriranytu`, `/vedett-karrier/karrieriranytu/fejlodesi-terv`, `/vedett-karrier/karrieriranytu/mentett-lehetosegek`, `/vedett-karrier/karrieriranytu/osszehasonlitas`, `/vedett-karrier/kepessegek`, `/vedett-karrier/kompatibilitas/[jobRoleId]`, `/vedett-karrier/lehetosegek`, `/vedett-karrier/lehetosegek/[id]`, `/vedett-karrier/lehetosegek/osszehasonlitas`, `/vedett-karrier/munkakorcsaladok`, `/vedett-karrier/munkakorcsaladok/[slug]`, `/vedett-karrier/munkaprofil`, `/vedett-karrier/preferencialap`, `(szerverművelet)`
- Hová vezet tovább: `/vedett-karrier`, `/vedett-karrier/lehetosegek`, `/vedett-karrier/munkakorcsaladok`
- Betöltési állapot: nincs – szegmensszintű loading.tsx szándékosan nincs: a bejelentkezési 307 200-as meta-refresh-re romlott (mérve); Suspense sincs: a nyilatkozat-űrlap ugyanide irányít vissza
- Hibaállapot: `app/vedett-karrier/hozzajarulas/error.tsx`; nem található: `app/vedett-karrier/not-found.tsx`
- Üres állapot (heurisztika): nem jelzett; lépésjelző: nem; „Mi a következő lépés?”: nem
- Böngészős E2E: c1-header-pref-e2e.mjs, f16-flow-e2e.mjs, w2-onboarding-e2e.mjs, vedett-karrier-discovery-e2e.mjs, vedett-karrier-reference-e2e.mjs; mobil (320/375 px): c1-header-pref-e2e.mjs, f16-flow-e2e.mjs, w2-onboarding-e2e.mjs

### `/vedett-karrier/karrieriranytu` (oldal)

- Fájl: `app/vedett-karrier/karrieriranytu/page.tsx`
- Cél: Karrieriránytű 2.0 (F17)
- Szerep: álláskereső (személyes); kapu: bejelentkezés, hozzájárulás (személyre szabás)
- Honnan érhető el: `/vedett-karrier`, `/vedett-karrier/karrieriranytu/fejlodesi-terv`, `/vedett-karrier/karrieriranytu/mentett-lehetosegek`, `/vedett-karrier/karrieriranytu/osszehasonlitas`, `/vedett-karrier/kepessegek`, `/vedett-karrier/kompatibilitas/[jobRoleId]`, `/vedett-karrier/lehetosegek`, `/vedett-karrier/lehetosegek/[id]`, `/vedett-karrier/lehetosegek/osszehasonlitas`, `/vedett-karrier/munkakorcsaladok`, `/vedett-karrier/munkakorcsaladok/[slug]`, `/vedett-karrier/munkaprofil`, `/vedett-karrier/preferencialap`, `(szerverművelet)`
- Hová vezet tovább: `/vedett-karrier`, `/vedett-karrier/hozzajarulas`, `/vedett-karrier/karrieriranytu/fejlodesi-terv`, `/vedett-karrier/karrieriranytu/mentett-lehetosegek`, `/vedett-karrier/karrieriranytu/osszehasonlitas`, `/vedett-karrier/kepessegek`, `/vedett-karrier/lehetosegek`, `/vedett-karrier/munkakorcsaladok`, `/vedett-karrier/munkakorcsaladok/[slug]`, `/vedett-karrier/munkaprofil`, `/vedett-karrier/preferencialap`
- Betöltési állapot: oldalon belüli <Suspense> – szegmensszintű loading.tsx szándékosan nincs: a gyermekoldalak bejelentkezési/hozzájárulási átirányítása 200-ra romlana – oldalon belüli Suspense
- Hibaállapot: `app/vedett-karrier/karrieriranytu/error.tsx`; nem található: `app/vedett-karrier/not-found.tsx`
- Üres állapot (heurisztika): van; lépésjelző: igen; „Mi a következő lépés?”: igen
- Böngészős E2E: discovery-browser-e2e.mjs, f16-flow-e2e.mjs, w2-onboarding-e2e.mjs, vedett-karrier-discovery-e2e.mjs, vedett-karrier-reference-e2e.mjs; mobil (320/375 px): discovery-browser-e2e.mjs, f16-flow-e2e.mjs, w2-onboarding-e2e.mjs

### `/vedett-karrier/karrieriranytu/fejlodesi-terv` (oldal)

- Fájl: `app/vedett-karrier/karrieriranytu/fejlodesi-terv/page.tsx`
- Cél: F17 opcionális fejlődési terv
- Szerep: álláskereső (személyes); kapu: bejelentkezés, hozzájárulás (személyre szabás)
- Honnan érhető el: `/vedett-karrier/karrieriranytu`, `/vedett-karrier/karrieriranytu/mentett-lehetosegek`, `/vedett-karrier/karrieriranytu/osszehasonlitas`, `/vedett-karrier/munkakorcsaladok/[slug]`
- Hová vezet tovább: `/vedett-karrier`, `/vedett-karrier/hozzajarulas`, `/vedett-karrier/karrieriranytu`, `/vedett-karrier/kepessegek`, `/vedett-karrier/lehetosegek`, `/vedett-karrier/munkakorcsaladok`, `/vedett-karrier/munkaprofil`, `/vedett-karrier/preferencialap`
- Betöltési állapot: nincs – szegmensszintű loading.tsx szándékosan nincs: a gyermekoldalak bejelentkezési/hozzájárulási átirányítása 200-ra romlana – oldalon belüli Suspense
- Hibaállapot: `app/vedett-karrier/karrieriranytu/fejlodesi-terv/error.tsx`; nem található: `app/vedett-karrier/not-found.tsx`
- Üres állapot (heurisztika): van; lépésjelző: igen; „Mi a következő lépés?”: igen
- Böngészős E2E: discovery-browser-e2e.mjs, f16-flow-e2e.mjs, w2-onboarding-e2e.mjs; mobil (320/375 px): discovery-browser-e2e.mjs, f16-flow-e2e.mjs, w2-onboarding-e2e.mjs

### `/vedett-karrier/karrieriranytu/mentett-lehetosegek` (oldal)

- Fájl: `app/vedett-karrier/karrieriranytu/mentett-lehetosegek/page.tsx`
- Cél: F18 mentett lehetőségek (privát)
- Szerep: álláskereső (személyes); kapu: bejelentkezés, hozzájárulás (személyre szabás)
- Honnan érhető el: `/vedett-karrier/karrieriranytu`, `/vedett-karrier/kompatibilitas/[jobRoleId]`, `/vedett-karrier/lehetosegek`, `/vedett-karrier/lehetosegek/[id]`, `/vedett-karrier/lehetosegek/osszehasonlitas`
- Hová vezet tovább: `/vedett-karrier`, `/vedett-karrier/hozzajarulas`, `/vedett-karrier/karrieriranytu`, `/vedett-karrier/karrieriranytu/fejlodesi-terv`, `/vedett-karrier/kepessegek`, `/vedett-karrier/kompatibilitas/[jobRoleId]`, `/vedett-karrier/lehetosegek`, `/vedett-karrier/lehetosegek/[id]`, `/vedett-karrier/lehetosegek/osszehasonlitas`, `/vedett-karrier/munkakorcsaladok`, `/vedett-karrier/munkaprofil`, `/vedett-karrier/preferencialap`
- Betöltési állapot: nincs – szegmensszintű loading.tsx szándékosan nincs: a gyermekoldalak bejelentkezési/hozzájárulási átirányítása 200-ra romlana – oldalon belüli Suspense
- Hibaállapot: `app/vedett-karrier/karrieriranytu/mentett-lehetosegek/error.tsx`; nem található: `app/vedett-karrier/not-found.tsx`
- Üres állapot (heurisztika): van; lépésjelző: igen; „Mi a következő lépés?”: igen
- Böngészős E2E: discovery-browser-e2e.mjs, f16-flow-e2e.mjs, w2-onboarding-e2e.mjs; mobil (320/375 px): discovery-browser-e2e.mjs, f16-flow-e2e.mjs, w2-onboarding-e2e.mjs

### `/vedett-karrier/karrieriranytu/osszehasonlitas` (oldal)

- Fájl: `app/vedett-karrier/karrieriranytu/osszehasonlitas/page.tsx`
- Cél: F17 munkatípusok összehasonlítása (2–3 egymás mellett)
- Szerep: álláskereső (személyes); kapu: bejelentkezés, hozzájárulás (személyre szabás)
- Honnan érhető el: `/vedett-karrier/karrieriranytu`
- Hová vezet tovább: `/vedett-karrier`, `/vedett-karrier/hozzajarulas`, `/vedett-karrier/karrieriranytu`, `/vedett-karrier/karrieriranytu/fejlodesi-terv`, `/vedett-karrier/kepessegek`, `/vedett-karrier/lehetosegek`, `/vedett-karrier/munkakorcsaladok`, `/vedett-karrier/munkakorcsaladok/[slug]`, `/vedett-karrier/munkaprofil`, `/vedett-karrier/preferencialap`
- Betöltési állapot: nincs – szegmensszintű loading.tsx szándékosan nincs: a gyermekoldalak bejelentkezési/hozzájárulási átirányítása 200-ra romlana – oldalon belüli Suspense
- Hibaállapot: `app/vedett-karrier/karrieriranytu/osszehasonlitas/error.tsx`; nem található: `app/vedett-karrier/not-found.tsx`
- Üres állapot (heurisztika): van; lépésjelző: igen; „Mi a következő lépés?”: igen
- Böngészős E2E: discovery-browser-e2e.mjs; mobil (320/375 px): discovery-browser-e2e.mjs

### `/vedett-karrier/kepessegek` (oldal)

- Fájl: `app/vedett-karrier/kepessegek/page.tsx`
- Cél: Képességtérkép
- Szerep: álláskereső (személyes); kapu: bejelentkezés, hozzájárulás (személyre szabás)
- Honnan érhető el: `/vedett-karrier`, `/vedett-karrier/karrieriranytu`, `/vedett-karrier/karrieriranytu/fejlodesi-terv`, `/vedett-karrier/karrieriranytu/mentett-lehetosegek`, `/vedett-karrier/karrieriranytu/osszehasonlitas`, `/vedett-karrier/kompatibilitas/[jobRoleId]`, `/vedett-karrier/lehetosegek`, `/vedett-karrier/lehetosegek/[id]`, `/vedett-karrier/lehetosegek/osszehasonlitas`, `/vedett-karrier/munkakorcsaladok`, `/vedett-karrier/munkakorcsaladok/[slug]`, `/vedett-karrier/munkaprofil`, `/vedett-karrier/preferencialap`, `(szerverművelet)`
- Hová vezet tovább: `/vedett-karrier`, `/vedett-karrier/hozzajarulas`, `/vedett-karrier/karrieriranytu`, `/vedett-karrier/lehetosegek`, `/vedett-karrier/munkakorcsaladok`, `/vedett-karrier/munkaprofil`, `/vedett-karrier/preferencialap`
- Betöltési állapot: oldalon belüli <Suspense> – szegmensszintű loading.tsx szándékosan nincs: a bejelentkezési/hozzájárulási 307 200-as meta-refresh-re romlana – oldalon belüli Suspense
- Hibaállapot: `app/vedett-karrier/kepessegek/error.tsx`; nem található: `app/vedett-karrier/not-found.tsx`
- Üres állapot (heurisztika): nem jelzett; lépésjelző: igen; „Mi a következő lépés?”: igen
- Böngészős E2E: c1-header-pref-e2e.mjs, f16-flow-e2e.mjs, w2-onboarding-e2e.mjs, vedett-karrier-discovery-e2e.mjs, vedett-karrier-reference-e2e.mjs; mobil (320/375 px): c1-header-pref-e2e.mjs, f16-flow-e2e.mjs, w2-onboarding-e2e.mjs

### `/vedett-karrier/kompatibilitas/[jobRoleId]` (oldal)

- Fájl: `app/vedett-karrier/kompatibilitas/[jobRoleId]/page.tsx`
- Cél: Kompatibilitási Térkép
- Szerep: álláskereső (személyes); kapu: bejelentkezés, hozzájárulás (személyre szabás)
- Honnan érhető el: `/vedett-karrier/karrieriranytu/mentett-lehetosegek`, `/vedett-karrier/lehetosegek/[id]`
- Hová vezet tovább: `/vedett-karrier`, `/vedett-karrier/hozzajarulas`, `/vedett-karrier/karrieriranytu`, `/vedett-karrier/karrieriranytu/mentett-lehetosegek`, `/vedett-karrier/kepessegek`, `/vedett-karrier/lehetosegek`, `/vedett-karrier/munkakorcsaladok`, `/vedett-karrier/munkaltato/munkakorok/[id]`, `/vedett-karrier/munkaprofil`, `/vedett-karrier/preferencialap`
- Betöltési állapot: nincs – szegmensszintű loading.tsx szándékosan nincs: a nem aktív munkakör 404-e 200-ra romlana
- Hibaállapot: `app/vedett-karrier/kompatibilitas/[jobRoleId]/error.tsx`; nem található: `app/vedett-karrier/not-found.tsx` (az oldal notFound()-ot hív)
- Üres állapot (heurisztika): van; lépésjelző: igen; „Mi a következő lépés?”: igen
- Böngészős E2E: karrier-browser-e2e-local.mjs, vedett-karrier-employer-scenarios-e2e.mjs; mobil (320/375 px): karrier-browser-e2e-local.mjs, vedett-karrier-employer-scenarios-e2e.mjs

### `/vedett-karrier/lehetosegek` (oldal)

- Fájl: `app/vedett-karrier/lehetosegek/page.tsx`
- Cél: Munkalehetőségek: keresés, összetett szűrés, mentés, összehasonlítás (F18; alap: Sprint 6)
- Szerep: nyilvános / álláskereső; kapu: nyilvános
- Honnan érhető el: `/vedett-karrier`, `/vedett-karrier/hozzajarulas`, `/vedett-karrier/karrieriranytu`, `/vedett-karrier/karrieriranytu/fejlodesi-terv`, `/vedett-karrier/karrieriranytu/mentett-lehetosegek`, `/vedett-karrier/karrieriranytu/osszehasonlitas`, `/vedett-karrier/kepessegek`, `/vedett-karrier/kompatibilitas/[jobRoleId]`, `/vedett-karrier/lehetosegek/[id]`, `/vedett-karrier/lehetosegek/osszehasonlitas`, `/vedett-karrier/munkakorcsaladok`, `/vedett-karrier/munkakorcsaladok/[slug]`, `/vedett-karrier/munkaprofil`, `/vedett-karrier/preferencialap`, `(szerverművelet)`
- Hová vezet tovább: `/vedett-karrier`, `/vedett-karrier/hozzajarulas`, `/vedett-karrier/karrieriranytu`, `/vedett-karrier/karrieriranytu/mentett-lehetosegek`, `/vedett-karrier/kepessegek`, `/vedett-karrier/lehetosegek/[id]`, `/vedett-karrier/lehetosegek/osszehasonlitas`, `/vedett-karrier/munkakorcsaladok`, `/vedett-karrier/munkaprofil`, `/vedett-karrier/preferencialap`
- Betöltési állapot: nincs – szegmensszintű loading.tsx szándékosan nincs: a lezárt lehetőség 404-e 200-ra romlana; Suspense sincs: a mentés-űrlap ugyanide irányít vissza, ami Suspense-ben nem mindig véglegesült (mérve)
- Hibaállapot: `app/vedett-karrier/lehetosegek/error.tsx`; nem található: `app/vedett-karrier/not-found.tsx`
- Üres állapot (heurisztika): van; lépésjelző: igen; „Mi a következő lépés?”: igen
- Böngészős E2E: discovery-browser-e2e.mjs, f16-flow-e2e.mjs, karrier-browser-e2e-local.mjs, w3-browse-share-e2e.mjs, w4-admin-mobile-e2e.mjs, w4-employer-e2e.mjs; mobil (320/375 px): discovery-browser-e2e.mjs, f16-flow-e2e.mjs, karrier-browser-e2e-local.mjs, w3-browse-share-e2e.mjs, w4-admin-mobile-e2e.mjs, w4-employer-e2e.mjs

### `/vedett-karrier/lehetosegek/[id]` (oldal)

- Fájl: `app/vedett-karrier/lehetosegek/[id]/page.tsx`
- Cél: Álláslehetőség részletes oldal
- Szerep: nyilvános / álláskereső; kapu: nyilvános
- Honnan érhető el: `/vedett-karrier`, `/vedett-karrier/karrieriranytu/mentett-lehetosegek`, `/vedett-karrier/lehetosegek`, `/vedett-karrier/lehetosegek/osszehasonlitas`, `/vedett-karrier/munkaltato/lehetosegek/[id]`
- Hová vezet tovább: `/vedett-karrier`, `/vedett-karrier/hozzajarulas`, `/vedett-karrier/karrieriranytu`, `/vedett-karrier/karrieriranytu/mentett-lehetosegek`, `/vedett-karrier/kepessegek`, `/vedett-karrier/kompatibilitas/[jobRoleId]`, `/vedett-karrier/lehetosegek`, `/vedett-karrier/munkakorcsaladok`, `/vedett-karrier/munkaprofil`, `/vedett-karrier/preferencialap`
- Betöltési állapot: nincs – szegmensszintű loading.tsx szándékosan nincs: a lezárt lehetőség 404-e 200-ra romlana; Suspense sincs: a mentés-űrlap ugyanide irányít vissza, ami Suspense-ben nem mindig véglegesült (mérve)
- Hibaállapot: `app/vedett-karrier/lehetosegek/[id]/error.tsx`; nem található: `app/vedett-karrier/not-found.tsx` (az oldal notFound()-ot hív)
- Üres állapot (heurisztika): van; lépésjelző: igen; „Mi a következő lépés?”: igen
- Böngészős E2E: discovery-browser-e2e.mjs, f16-flow-e2e.mjs, w3-browse-share-e2e.mjs, w4-employer-e2e.mjs, vedett-karrier-employer-e2e.mjs, vedett-karrier-employer-scenarios-e2e.mjs; mobil (320/375 px): discovery-browser-e2e.mjs, f16-flow-e2e.mjs, w3-browse-share-e2e.mjs, w4-employer-e2e.mjs, vedett-karrier-employer-scenarios-e2e.mjs

### `/vedett-karrier/lehetosegek/osszehasonlitas` (oldal)

- Fájl: `app/vedett-karrier/lehetosegek/osszehasonlitas/page.tsx`
- Cél: F18 munkalehetőségek összehasonlítása (2–3 egymás mellett)
- Szerep: nyilvános / álláskereső; kapu: nyilvános
- Honnan érhető el: `/vedett-karrier/karrieriranytu/mentett-lehetosegek`, `/vedett-karrier/lehetosegek`
- Hová vezet tovább: `/vedett-karrier`, `/vedett-karrier/hozzajarulas`, `/vedett-karrier/karrieriranytu`, `/vedett-karrier/karrieriranytu/mentett-lehetosegek`, `/vedett-karrier/kepessegek`, `/vedett-karrier/lehetosegek`, `/vedett-karrier/lehetosegek/[id]`, `/vedett-karrier/munkakorcsaladok`, `/vedett-karrier/munkaprofil`, `/vedett-karrier/preferencialap`
- Betöltési állapot: nincs – szegmensszintű loading.tsx szándékosan nincs: a lezárt lehetőség 404-e 200-ra romlana; Suspense sincs: a mentés-űrlap ugyanide irányít vissza, ami Suspense-ben nem mindig véglegesült (mérve)
- Hibaállapot: `app/vedett-karrier/lehetosegek/osszehasonlitas/error.tsx`; nem található: `app/vedett-karrier/not-found.tsx`
- Üres állapot (heurisztika): van; lépésjelző: igen; „Mi a következő lépés?”: igen
- Böngészős E2E: discovery-browser-e2e.mjs; mobil (320/375 px): discovery-browser-e2e.mjs

### `/vedett-karrier/munkakorcsaladok` (oldal)

- Fájl: `app/vedett-karrier/munkakorcsaladok/page.tsx`
- Cél: Munkakörcsaládok lista
- Szerep: nyilvános / álláskereső; kapu: nyilvános
- Honnan érhető el: `/vedett-karrier`, `/vedett-karrier/hozzajarulas`, `/vedett-karrier/karrieriranytu`, `/vedett-karrier/karrieriranytu/fejlodesi-terv`, `/vedett-karrier/karrieriranytu/mentett-lehetosegek`, `/vedett-karrier/karrieriranytu/osszehasonlitas`, `/vedett-karrier/kepessegek`, `/vedett-karrier/kompatibilitas/[jobRoleId]`, `/vedett-karrier/lehetosegek`, `/vedett-karrier/lehetosegek/[id]`, `/vedett-karrier/lehetosegek/osszehasonlitas`, `/vedett-karrier/munkakorcsaladok/[slug]`, `/vedett-karrier/munkaprofil`, `/vedett-karrier/preferencialap`
- Hová vezet tovább: `/vedett-karrier`, `/vedett-karrier/hozzajarulas`, `/vedett-karrier/karrieriranytu`, `/vedett-karrier/kepessegek`, `/vedett-karrier/lehetosegek`, `/vedett-karrier/munkakorcsaladok/[slug]`, `/vedett-karrier/munkaprofil`, `/vedett-karrier/preferencialap`
- Betöltési állapot: oldalon belüli <Suspense> – szegmensszintű loading.tsx szándékosan nincs: a nem létező munkakörtípus 404-e 200-ra romlana – oldalon belüli Suspense
- Hibaállapot: `app/vedett-karrier/munkakorcsaladok/error.tsx`; nem található: `app/vedett-karrier/not-found.tsx`
- Üres állapot (heurisztika): van; lépésjelző: igen; „Mi a következő lépés?”: igen
- Böngészős E2E: f16-flow-e2e.mjs, karrier-browser-e2e-local.mjs, vedett-karrier-reference-e2e.mjs; mobil (320/375 px): f16-flow-e2e.mjs, karrier-browser-e2e-local.mjs

### `/vedett-karrier/munkakorcsaladok/[slug]` (oldal)

- Fájl: `app/vedett-karrier/munkakorcsaladok/[slug]/page.tsx`
- Cél: Family Detail
- Szerep: nyilvános / álláskereső; kapu: nyilvános
- Honnan érhető el: `/vedett-karrier/karrieriranytu`, `/vedett-karrier/karrieriranytu/osszehasonlitas`, `/vedett-karrier/munkakorcsaladok`
- Hová vezet tovább: `/vedett-karrier`, `/vedett-karrier/hozzajarulas`, `/vedett-karrier/karrieriranytu`, `/vedett-karrier/karrieriranytu/fejlodesi-terv`, `/vedett-karrier/kepessegek`, `/vedett-karrier/lehetosegek`, `/vedett-karrier/munkakorcsaladok`, `/vedett-karrier/munkaprofil`, `/vedett-karrier/preferencialap`
- Betöltési állapot: nincs – szegmensszintű loading.tsx szándékosan nincs: a nem létező munkakörtípus 404-e 200-ra romlana – oldalon belüli Suspense
- Hibaállapot: `app/vedett-karrier/munkakorcsaladok/[slug]/error.tsx`; nem található: `app/vedett-karrier/not-found.tsx` (az oldal notFound()-ot hív)
- Üres állapot (heurisztika): nem jelzett; lépésjelző: igen; „Mi a következő lépés?”: igen
- Böngészős E2E: f16-flow-e2e.mjs, vedett-karrier-discovery-e2e.mjs, vedett-karrier-reference-e2e.mjs; mobil (320/375 px): f16-flow-e2e.mjs

### `/vedett-karrier/munkaltato` (oldal, W2-terület)

- Fájl: `app/vedett-karrier/munkaltato/page.tsx`
- Cél: Munkáltatói Dashboard
- Szerep: munkáltató; kapu: bejelentkezés, munkáltatói fiók
- Honnan érhető el: `/vedett-karrier`, `/vedett-karrier/munkaltato/lehetosegek/[id]`, `/vedett-karrier/munkaltato/lehetosegek/new`, `/vedett-karrier/munkaltato/munkakorok/[id]/szerkesztes`, `/vedett-karrier/munkaltato/munkakorok/new`, `/vedett-karrier/munkaltato/profil`, `/vedett-karrier/munkaltato/regisztracio`
- Hová vezet tovább: `/vedett-karrier/munkaltato/lehetosegek/[id]`, `/vedett-karrier/munkaltato/munkakorok/[id]`, `/vedett-karrier/munkaltato/munkakorok/[id]/szerkesztes`, `/vedett-karrier/munkaltato/munkakorok/new`, `/vedett-karrier/munkaltato/profil`, `/vedett-karrier/munkaltato/regisztracio`
- Betöltési állapot: nincs
- Hibaállapot: `app/vedett-karrier/error.tsx`; nem található: `app/vedett-karrier/not-found.tsx`
- Üres állapot (heurisztika): van; lépésjelző: nem; „Mi a következő lépés?”: nem
- Böngészős E2E: w2-f12-f9-browser-e2e.mjs, w4-employer-e2e.mjs, vedett-karrier-employer-e2e.mjs, vedett-karrier-employer-scenarios-e2e.mjs; mobil (320/375 px): w2-f12-f9-browser-e2e.mjs, w4-employer-e2e.mjs, vedett-karrier-employer-scenarios-e2e.mjs

### `/vedett-karrier/munkaltato/lehetosegek/[id]` (oldal, W2-terület)

- Fájl: `app/vedett-karrier/munkaltato/lehetosegek/[id]/page.tsx`
- Cél: Employer lehetőség kezelése (Sprint 6; W4/F35: teljes közzétételi életciklus).
- Szerep: munkáltató; kapu: munkáltatói fiók
- Honnan érhető el: `/vedett-karrier/munkaltato`, `/vedett-karrier/munkaltato/lehetosegek/[id]/elonezet`, `/vedett-karrier/munkaltato/lehetosegek/[id]/szerkesztes`, `/vedett-karrier/munkaltato/lehetosegek/new`, `/vedett-karrier/munkaltato/munkakorok/[id]`
- Hová vezet tovább: `/vedett-karrier/lehetosegek/[id]`, `/vedett-karrier/munkaltato`, `/vedett-karrier/munkaltato/lehetosegek/[id]/elonezet`, `/vedett-karrier/munkaltato/lehetosegek/[id]/szerkesztes`, `/vedett-karrier/munkaltato/munkakorok/[id]`
- Betöltési állapot: nincs
- Hibaállapot: `app/vedett-karrier/error.tsx`; nem található: `app/vedett-karrier/not-found.tsx` (az oldal notFound()-ot hív)
- Üres állapot (heurisztika): nem jelzett; lépésjelző: nem; „Mi a következő lépés?”: nem
- Böngészős E2E: w4-employer-e2e.mjs, vedett-karrier-employer-e2e.mjs, vedett-karrier-employer-scenarios-e2e.mjs; mobil (320/375 px): w4-employer-e2e.mjs, vedett-karrier-employer-scenarios-e2e.mjs

### `/vedett-karrier/munkaltato/lehetosegek/[id]/elonezet` (oldal, W2-terület)

- Fájl: `app/vedett-karrier/munkaltato/lehetosegek/[id]/elonezet/page.tsx`
- Cél: W4/F35: álláslehetőség előnézete a munkáltatónak (közzététel előtt is).
- Szerep: munkáltató; kapu: munkáltatói fiók
- Honnan érhető el: `/vedett-karrier/munkaltato/lehetosegek/[id]`
- Hová vezet tovább: `/vedett-karrier/munkaltato/lehetosegek/[id]`
- Betöltési állapot: nincs
- Hibaállapot: `app/vedett-karrier/error.tsx`; nem található: `app/vedett-karrier/not-found.tsx` (az oldal notFound()-ot hív)
- Üres állapot (heurisztika): nem jelzett; lépésjelző: nem; „Mi a következő lépés?”: nem
- Böngészős E2E: –; mobil (320/375 px): –

### `/vedett-karrier/munkaltato/lehetosegek/[id]/szerkesztes` (oldal, W2-terület)

- Fájl: `app/vedett-karrier/munkaltato/lehetosegek/[id]/szerkesztes/page.tsx`
- Cél: álláslehetőség módosítása (F12).
- Szerep: munkáltató; kapu: munkáltatói fiók
- Honnan érhető el: `/vedett-karrier/munkaltato/lehetosegek/[id]`
- Hová vezet tovább: `/vedett-karrier/munkaltato/lehetosegek/[id]`
- Betöltési állapot: nincs
- Hibaállapot: `app/vedett-karrier/error.tsx`; nem található: `app/vedett-karrier/not-found.tsx` (az oldal notFound()-ot hív)
- Üres állapot (heurisztika): nem jelzett; lépésjelző: nem; „Mi a következő lépés?”: nem
- Böngészős E2E: –; mobil (320/375 px): –

### `/vedett-karrier/munkaltato/lehetosegek/new` (oldal, W2-terület)

- Fájl: `app/vedett-karrier/munkaltato/lehetosegek/new/page.tsx`
- Cél: Új álláslehetőség létrehozása (Employer)
- Szerep: munkáltató; kapu: munkáltatói fiók
- Honnan érhető el: `/vedett-karrier/munkaltato/munkakorok/[id]`, `/vedett-karrier/munkaltato/munkakorok/[id]/szerkesztes`
- Hová vezet tovább: `/vedett-karrier/munkaltato`, `/vedett-karrier/munkaltato/lehetosegek/[id]`, `/vedett-karrier/munkaltato/munkakorok/[id]`
- Betöltési állapot: nincs
- Hibaállapot: `app/vedett-karrier/error.tsx`; nem található: `app/vedett-karrier/not-found.tsx` (az oldal notFound()-ot hív)
- Üres állapot (heurisztika): nem jelzett; lépésjelző: nem; „Mi a következő lépés?”: nem
- Böngészős E2E: w4-employer-e2e.mjs, vedett-karrier-employer-e2e.mjs, vedett-karrier-employer-scenarios-e2e.mjs; mobil (320/375 px): w4-employer-e2e.mjs, vedett-karrier-employer-scenarios-e2e.mjs

### `/vedett-karrier/munkaltato/munkakorok/[id]` (oldal, W2-terület)

- Fájl: `app/vedett-karrier/munkaltato/munkakorok/[id]/page.tsx`
- Cél: Munkakör-Térkép nyilvános oldal
- Szerep: munkáltató; kapu: munkáltatói fiók
- Honnan érhető el: `/vedett-karrier/kompatibilitas/[jobRoleId]`, `/vedett-karrier/munkaltato`, `/vedett-karrier/munkaltato/lehetosegek/[id]`, `/vedett-karrier/munkaltato/lehetosegek/new`, `/vedett-karrier/munkaltato/munkakorok/[id]/szerkesztes`
- Hová vezet tovább: `/vedett-karrier/munkaltato/lehetosegek/[id]`, `/vedett-karrier/munkaltato/lehetosegek/new`, `/vedett-karrier/munkaltato/munkakorok/[id]/szerkesztes`
- Betöltési állapot: nincs
- Hibaállapot: `app/vedett-karrier/error.tsx`; nem található: `app/vedett-karrier/not-found.tsx` (az oldal notFound()-ot hív)
- Üres állapot (heurisztika): van; lépésjelző: nem; „Mi a következő lépés?”: nem
- Böngészős E2E: karrier-browser-e2e-local.mjs, w4-employer-e2e.mjs, vedett-karrier-employer-e2e.mjs, vedett-karrier-employer-scenarios-e2e.mjs; mobil (320/375 px): karrier-browser-e2e-local.mjs, w4-employer-e2e.mjs, vedett-karrier-employer-scenarios-e2e.mjs

### `/vedett-karrier/munkaltato/munkakorok/[id]/szerkesztes` (oldal, W2-terület)

- Fájl: `app/vedett-karrier/munkaltato/munkakorok/[id]/szerkesztes/page.tsx`
- Cél: Munkakör szerkesztése (7-lépéses wizard)
- Szerep: munkáltató; kapu: bejelentkezés, munkáltatói fiók
- Honnan érhető el: `/vedett-karrier/munkaltato`, `/vedett-karrier/munkaltato/munkakorok/[id]`, `/vedett-karrier/munkaltato/munkakorok/new`
- Hová vezet tovább: `/vedett-karrier/munkaltato`, `/vedett-karrier/munkaltato/lehetosegek/new`, `/vedett-karrier/munkaltato/munkakorok/[id]`
- Betöltési állapot: nincs
- Hibaállapot: `app/vedett-karrier/error.tsx`; nem található: `app/vedett-karrier/not-found.tsx` (az oldal notFound()-ot hív)
- Üres állapot (heurisztika): nem jelzett; lépésjelző: nem; „Mi a következő lépés?”: nem
- Böngészős E2E: –; mobil (320/375 px): –

### `/vedett-karrier/munkaltato/munkakorok/new` (oldal, W2-terület)

- Fájl: `app/vedett-karrier/munkaltato/munkakorok/new/page.tsx`
- Cél: Új munkakör feltérképezése (Server Component wrapper)
- Szerep: munkáltató; kapu: bejelentkezés, munkáltatói fiók
- Honnan érhető el: `/vedett-karrier/munkaltato`
- Hová vezet tovább: `/vedett-karrier/munkaltato`, `/vedett-karrier/munkaltato/munkakorok/[id]/szerkesztes`
- Betöltési állapot: nincs
- Hibaállapot: `app/vedett-karrier/error.tsx`; nem található: `app/vedett-karrier/not-found.tsx`
- Üres állapot (heurisztika): nem jelzett; lépésjelző: nem; „Mi a következő lépés?”: nem
- Böngészős E2E: vedett-karrier-employer-e2e.mjs, vedett-karrier-employer-scenarios-e2e.mjs; mobil (320/375 px): vedett-karrier-employer-scenarios-e2e.mjs

### `/vedett-karrier/munkaltato/profil` (oldal, W2-terület)

- Fájl: `app/vedett-karrier/munkaltato/profil/page.tsx`
- Cél: F12: szervezeti profil szerkesztése (jóváhagyott munkáltató)
- Szerep: munkáltató; kapu: bejelentkezés, munkáltatói fiók
- Honnan érhető el: `/vedett-karrier/munkaltato`
- Hová vezet tovább: `/vedett-karrier/munkaltato`
- Betöltési állapot: nincs
- Hibaállapot: `app/vedett-karrier/error.tsx`; nem található: `app/vedett-karrier/not-found.tsx`
- Üres állapot (heurisztika): van; lépésjelző: nem; „Mi a következő lépés?”: nem
- Böngészős E2E: w2-f12-f9-browser-e2e.mjs; mobil (320/375 px): w2-f12-f9-browser-e2e.mjs

### `/vedett-karrier/munkaltato/regisztracio` (oldal, W2-terület)

- Fájl: `app/vedett-karrier/munkaltato/regisztracio/page.tsx`
- Cél: munkáltatói regisztráció
- Szerep: munkáltató; kapu: bejelentkezés, munkáltatói fiók
- Honnan érhető el: `/vedett-karrier/munkaltato`
- Hová vezet tovább: `/vedett-karrier`, `/vedett-karrier/munkaltato`
- Betöltési állapot: nincs
- Hibaállapot: `app/vedett-karrier/error.tsx`; nem található: `app/vedett-karrier/not-found.tsx`
- Üres állapot (heurisztika): nem jelzett; lépésjelző: nem; „Mi a következő lépés?”: nem
- Böngészős E2E: vedett-karrier-employer-e2e.mjs; mobil (320/375 px): –

### `/vedett-karrier/munkaprofil` (oldal)

- Fájl: `app/vedett-karrier/munkaprofil/page.tsx`
- Cél: Munkaprofilom – Védett Karrier
- Szerep: álláskereső (személyes); kapu: bejelentkezés, hozzájárulás (személyre szabás)
- Honnan érhető el: `/vedett-karrier`, `/vedett-karrier/karrieriranytu`, `/vedett-karrier/karrieriranytu/fejlodesi-terv`, `/vedett-karrier/karrieriranytu/mentett-lehetosegek`, `/vedett-karrier/karrieriranytu/osszehasonlitas`, `/vedett-karrier/kepessegek`, `/vedett-karrier/kompatibilitas/[jobRoleId]`, `/vedett-karrier/lehetosegek`, `/vedett-karrier/lehetosegek/[id]`, `/vedett-karrier/lehetosegek/osszehasonlitas`, `/vedett-karrier/munkakorcsaladok`, `/vedett-karrier/munkakorcsaladok/[slug]`, `/vedett-karrier/preferencialap`, `(szerverművelet)`
- Hová vezet tovább: `/vedett-karrier`, `/vedett-karrier/hozzajarulas`, `/vedett-karrier/karrieriranytu`, `/vedett-karrier/kepessegek`, `/vedett-karrier/lehetosegek`, `/vedett-karrier/munkakorcsaladok`, `/vedett-karrier/preferencialap`
- Betöltési állapot: oldalon belüli <Suspense> – szegmensszintű loading.tsx szándékosan nincs: a bejelentkezési/hozzájárulási 307 200-as meta-refresh-re romlott (mérve) – oldalon belüli Suspense
- Hibaállapot: `app/vedett-karrier/munkaprofil/error.tsx`; nem található: `app/vedett-karrier/not-found.tsx`
- Üres állapot (heurisztika): van; lépésjelző: igen; „Mi a következő lépés?”: igen
- Böngészős E2E: c1-header-pref-e2e.mjs, f16-flow-e2e.mjs, karrier-browser-e2e-local.mjs, w2-onboarding-e2e.mjs, vedett-karrier-employer-scenarios-e2e.mjs; mobil (320/375 px): c1-header-pref-e2e.mjs, f16-flow-e2e.mjs, karrier-browser-e2e-local.mjs, w2-onboarding-e2e.mjs, vedett-karrier-employer-scenarios-e2e.mjs

### `/vedett-karrier/pilot` (oldal)

- Fájl: `app/vedett-karrier/pilot/page.tsx`
- Cél: pilot résztvevői oldal (F13): meghívó beváltása, saját pilotok, visszajelzés, hibajelzés, kilépés.
- Szerep: álláskereső (személyes); kapu: bejelentkezés, zárt személyes kapu (VK_PERSONAL_FEATURES_OPEN)
- Honnan érhető el: külső belépési pont – meghívó link (admin küldi)
- Hová vezet tovább: `/vedett-karrier`
- Betöltési állapot: nincs
- Hibaállapot: `app/vedett-karrier/pilot/error.tsx`; nem található: `app/vedett-karrier/not-found.tsx`
- Üres állapot (heurisztika): van; lépésjelző: nem; „Mi a következő lépés?”: nem
- Böngészős E2E: admin-pilot-browser-e2e.mjs; mobil (320/375 px): admin-pilot-browser-e2e.mjs

### `/vedett-karrier/preferencialap` (oldal)

- Fájl: `app/vedett-karrier/preferencialap/page.tsx`
- Cél: Preferencialap oldal (Munkakörülményeim)
- Szerep: álláskereső (személyes); kapu: bejelentkezés, hozzájárulás (személyre szabás)
- Honnan érhető el: `/vedett-karrier/karrieriranytu`, `/vedett-karrier/karrieriranytu/fejlodesi-terv`, `/vedett-karrier/karrieriranytu/mentett-lehetosegek`, `/vedett-karrier/karrieriranytu/osszehasonlitas`, `/vedett-karrier/kepessegek`, `/vedett-karrier/kompatibilitas/[jobRoleId]`, `/vedett-karrier/lehetosegek`, `/vedett-karrier/lehetosegek/[id]`, `/vedett-karrier/lehetosegek/osszehasonlitas`, `/vedett-karrier/munkakorcsaladok`, `/vedett-karrier/munkakorcsaladok/[slug]`, `/vedett-karrier/munkaprofil`
- Hová vezet tovább: `/vedett-karrier`, `/vedett-karrier/hozzajarulas`, `/vedett-karrier/karrieriranytu`, `/vedett-karrier/kepessegek`, `/vedett-karrier/lehetosegek`, `/vedett-karrier/munkakorcsaladok`, `/vedett-karrier/munkaprofil`, `/vedett-karrier/preferencialap/pdf/[id]`
- Betöltési állapot: nincs – szegmensszintű loading.tsx szándékosan nincs: a megosztott link lejárt/visszavont 404-e 200-ra romlana (C1)
- Hibaállapot: `app/vedett-karrier/preferencialap/error.tsx`; nem található: `app/vedett-karrier/not-found.tsx`
- Üres állapot (heurisztika): van; lépésjelző: igen; „Mi a következő lépés?”: igen
- Böngészős E2E: c1-header-pref-e2e.mjs, f16-flow-e2e.mjs, w3-browse-share-e2e.mjs; mobil (320/375 px): c1-header-pref-e2e.mjs, f16-flow-e2e.mjs, w3-browse-share-e2e.mjs

### `/vedett-karrier/preferencialap/megosztas/[token]` (oldal)

- Fájl: `app/vedett-karrier/preferencialap/megosztas/[token]/page.tsx`
- Cél: Megosztott Preferencialap (publikus nézet)
- Szerep: megosztott link címzettje; kapu: megosztási token (lejárat, visszavonás)
- Honnan érhető el: külső belépési pont – a felhasználó által megosztott, 7 napig érvényes link
- Hová vezet tovább: `/vedett-karrier`, `/vedett-karrier/preferencialap/megosztas/[token]/pdf`
- Betöltési állapot: nincs – szegmensszintű loading.tsx szándékosan nincs: a megosztott link lejárt/visszavont 404-e 200-ra romlana (C1)
- Hibaállapot: `app/vedett-karrier/preferencialap/megosztas/[token]/error.tsx`; nem található: `app/vedett-karrier/preferencialap/megosztas/[token]/not-found.tsx` (az oldal notFound()-ot hív)
- Üres állapot (heurisztika): nem jelzett; lépésjelző: nem; „Mi a következő lépés?”: nem
- Böngészős E2E: f16-flow-e2e.mjs, w3-browse-share-e2e.mjs; mobil (320/375 px): f16-flow-e2e.mjs, w3-browse-share-e2e.mjs

### `/vedett-karrier/preferencialap/megosztas/[token]/pdf` (végpont)

- Fájl: `app/vedett-karrier/preferencialap/megosztas/[token]/pdf/route.ts`
- Cél: F19 – megosztott preferencialap PDF-ben. Ugyanaz a szabály, mint a megosztott oldalon: csak érvényes, nem lejárt,
- Szerep: megosztott link címzettje; kapu: megosztási token (lejárat, visszavonás)
- Honnan érhető el: `/vedett-karrier/preferencialap/megosztas/[token]`
- Hová vezet tovább: **nincs (zsákutca)**

### `/vedett-karrier/preferencialap/megosztas/megszunt` (végpont)

- Fájl: `app/vedett-karrier/preferencialap/megosztas/megszunt/route.ts`
- Cél: W3/F34 – megszűnt (lejárt vagy visszavont) megosztási link: 410 Gone, önálló, tokenmentes HTML.
- Szerep: megosztott link címzettje; kapu: megosztási token (lejárat, visszavonás)
- Honnan érhető el: **nincs bejövő link**
- Hová vezet tovább: **nincs (zsákutca)**

### `/vedett-karrier/preferencialap/pdf/[id]` (végpont)

- Fájl: `app/vedett-karrier/preferencialap/pdf/[id]/route.ts`
- Cél: F19 – saját preferencialap PDF-ben (csak a tulajdonosnak, élő személyre szabási hozzájárulással; RLS-backstop).
- Szerep: álláskereső (személyes); kapu: hozzájárulás (személyre szabás), zárt személyes kapu (VK_PERSONAL_FEATURES_OPEN)
- Honnan érhető el: `/vedett-karrier/preferencialap`
- Hová vezet tovább: **nincs (zsákutca)**

### `/vedett-karrier/szakertoi-validacio` (oldal, W2-terület)

- Fájl: `app/vedett-karrier/szakertoi-validacio/page.tsx`
- Cél: F9 szakértői validációs munkafelület.
- Szerep: szakértő; kapu: bejelentkezés, szakértői szerep
- Honnan érhető el: `(admin)`
- Hová vezet tovább: `/vedett-karrier`
- Betöltési állapot: oldalon belüli <Suspense>
- Hibaállapot: `app/vedett-karrier/error.tsx`; nem található: `app/vedett-karrier/not-found.tsx`
- Üres állapot (heurisztika): van; lépésjelző: nem; „Mi a következő lépés?”: nem
- Böngészős E2E: karrier-browser-e2e-local.mjs, validation-workspace-e2e-f9.mjs, w2-f12-f9-browser-e2e.mjs; mobil (320/375 px): karrier-browser-e2e-local.mjs, validation-workspace-e2e-f9.mjs, w2-f12-f9-browser-e2e.mjs

### `/vedett-karrier/szakertoi-validacio/export` (végpont, W2-terület)

- Fájl: `app/vedett-karrier/szakertoi-validacio/export/route.ts`
- Cél: F9 – CSV-export a szakértői munkafelület AKTUÁLIS (szűrt) nézetéből (szakértő vagy admin; RLS a végső döntő).
- Szerep: szakértő; kapu: szakértői szerep
- Honnan érhető el: **nincs bejövő link**
- Hová vezet tovább: **nincs (zsákutca)**

### `/vedett-karrier/szakertoi-validacio/muvelet` (végpont, W2-terület)

- Fájl: `app/vedett-karrier/szakertoi-validacio/muvelet/route.ts`
- Cél: F9 – szakértői döntések POST végpontja (hagyományos űrlapküldés → 303 → teljes oldalbetöltés).
- Szerep: szakértő; kapu: nyilvános
- Honnan érhető el: **nincs bejövő link**
- Hová vezet tovább: **nincs (zsákutca)**

### `/vedett-karrier/vedettmunka-megszunt` (oldal)

- Fájl: `app/vedett-karrier/vedettmunka-megszunt/page.tsx`
- Cél: A régi VédettMunka megszűnt – Védett Karrier
- Szerep: nyilvános / álláskereső; kapu: nyilvános
- Honnan érhető el: külső belépési pont – a régi VédettMunka URL-ek átirányítási célja (middleware)
- Hová vezet tovább: `/vedett-karrier`
- Betöltési állapot: nincs
- Hibaállapot: `app/vedett-karrier/error.tsx`; nem található: `app/vedett-karrier/not-found.tsx`
- Üres állapot (heurisztika): nem jelzett; lépésjelző: nem; „Mi a következő lépés?”: nem
- Böngészős E2E: –; mobil (320/375 px): –

