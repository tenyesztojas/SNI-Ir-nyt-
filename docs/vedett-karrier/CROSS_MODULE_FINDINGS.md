# Közös komponensek – külön kezelendő akadálymentességi hibák (2026-12-20)

Forrás: `scripts/e2e/vedett-karrier-a11y-scan.mjs` (axe-core, WCAG 2.1 AA, helyi szerver, szintetikus fiókok). A Karrier-saját elemek
hibái javítva; az alábbiak **más modulhoz vagy a közös keretrendszerhez tartoznak**, ezért ebben a munkacsomagban nem módosultak
(Védett Család / Védett Útvonal / közös UI érintése nélkül). Mindegyik a Karrier oldalain is megjelenik.

| Elem | Fájl | Hiba | Javasolt javítás (külön, a modul gazdájának jóváhagyásával) |
|---|---|---|---|
| Lábléc két szürke sora | `components/Footer.tsx` (≈90–91. sor) | kontraszt 2.53:1 (`text-gray-400` fehéren) | `text-gray-600` (≈7:1) |
| Fejléc CTA-gomb | `components/HeaderClient.tsx` (≈309. sor) | fehér szöveg a márkatürkizen, 1.78:1 | sötét szöveg (`text-gray-900`, ≈9.5:1) vagy sötétebb háttér |
| Globális `.btn-primary` | `app/globals.css` (27. sor) | fehér szöveg a márkatürkizen, 1.78:1 | ugyanaz; minden modult érint |
| Belépőoldal e-mail/jelszó mező | belépőoldal komponense | nincs címke (`label`) | látható `<label>` vagy `aria-label` |
| Belépőoldal kisszövegei | belépőoldal | kontraszt 2.3–4.39:1 | `text-gray-600` |

Az automatikus mérés a képernyőolvasós és kognitív (autizmus/ADHD) kézi ellenőrzést nem helyettesíti; az a pilot előtti feladat.
