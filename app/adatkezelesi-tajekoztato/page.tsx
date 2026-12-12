/* eslint-disable react/no-unescaped-entities */
import VkLegalDraft from '@/components/vedett-karrier/VkLegalDraft'
import { VK_PRIV_DRAFT_MD } from '@/lib/vedett-karrier/legal/texts'
import Link from "next/link";
import AnalyticsSettingsButton from "@/components/analytics/AnalyticsSettingsButton";

function Section({ id, title, children }: { id: string; title: string; children: React.ReactNode }) {
  return (
    <section id={id} className="mb-10 scroll-mt-20">
      <h2 className="mb-4 text-xl font-bold text-sni-text border-b border-gray-200 pb-2">{title}</h2>
      <div className="space-y-3">{children}</div>
    </section>
  );
}

function P({ children }: { children: React.ReactNode }) {
  return <p className="text-gray-700 leading-relaxed">{children}</p>;
}

function Sub({ n, title, children }: { n: string; title?: string; children: React.ReactNode }) {
  return (
    <div className="mt-4">
      {title ? (
        <p className="font-semibold text-gray-900 mb-1">{n} {title}</p>
      ) : (
        <p className="font-medium text-gray-800 mb-1">{n}</p>
      )}
      <div className="pl-4 space-y-2 text-gray-700 leading-relaxed">{children}</div>
    </div>
  );
}

function DataTable({ rows }: { rows: [string, string][] }) {
  return (
    <div className="mt-3 overflow-hidden rounded-xl border border-gray-200">
      {rows.map(([label, value]) => (
        <div key={label} className="flex border-b border-gray-100 last:border-0">
          <div className="w-40 shrink-0 bg-gray-50 px-4 py-3 text-xs font-semibold text-gray-600 uppercase tracking-wide">
            {label}
          </div>
          <div className="px-4 py-3 text-sm text-gray-700 leading-relaxed">{value}</div>
        </div>
      ))}
    </div>
  );
}

function LetterList({ items }: { items: string[] }) {
  return (
    <ul className="list-none space-y-1 pl-2">
      {items.map((item, i) => (
        <li key={i} className="text-gray-700 leading-relaxed">{item}</li>
      ))}
    </ul>
  );
}

export default function AdatkezelesiTajekoztato() {
  return (
    <div className="mx-auto max-w-3xl px-4 py-12 sm:px-6">
      <h1 className="mb-2 text-3xl font-bold text-sni-text">Adatkezelési Tájékoztató</h1>
      <p className="mb-1 text-sm text-gray-500">Hatályos: 2026. augusztus 5. napjától</p>
      <div className="mb-8 rounded-xl border border-gray-200 bg-gray-50 px-4 py-3 text-sm text-gray-600">
        <strong>Adatkezelő:</strong> 4 Nature Korlátolt Felelősségű Társaság (rövid név: 4 Nature Kft.)
        <span className="ml-1 text-gray-400">(a továbbiakban: „Adatkezelő")</span>
        <span className="block mt-1">Székhely: 2038 Sóskút, Kőszikla utca 21.</span>
        <span className="block">Cégjegyzékszám: 13-09-221686</span>
        <span className="block">Adószám: 32038107-1-13</span>
      </div>

      <P>Jelen tájékoztató a Weboldal (a továbbiakban: „Weboldal") működésével összefüggő adatkezelésekről nyújt tájékoztatást, az Európai Parlament és a Tanács (EU) 2016/679 rendelete (a továbbiakban: „GDPR"), valamint az információs önrendelkezési jogról és az információszabadságról szóló 2011. évi CXII. törvény (a továbbiakban: „Infotv.") rendelkezéseivel összhangban. A jelen tájékoztató a Weboldal <Link href="/aszf" className="text-sni-brand-blue hover:underline">Általános Szerződési Feltételeivel (ÁSZF)</Link> együtt értelmezendő; a fogalommeghatározások tekintetében az ÁSZF-ben foglaltak az irányadók. A VédettSarok szolgáltatásai elérhetők lehetnek a weboldalon, webalkalmazásként, valamint – különösen a Védett Útvonal esetében – Android és iOS mobilalkalmazásként is; a jelen tájékoztató ezekre is kiterjed.</P>

      <div className="my-8" />

      <Section id="alapelvek" title="1. Az adatkezelés alapelvei">
        <Sub n="1.1.">
          <P>Az Adatkezelő a személyes adatokat jogszerűen, tisztességesen és az érintett számára átlátható módon, célhoz kötötten, a szükséges mértékre korlátozva, pontosan, korlátozott ideig tárolva, valamint megfelelő biztonsági intézkedésekkel kezeli, a GDPR 5. cikkében rögzített elvekkel összhangban.</P>
        </Sub>
        <Sub n="1.2.">
          <P>Az Adatkezelő kifejezetten rögzíti, hogy egyetlen adatkezelési célhoz kapcsolódó személyes adatot sem használ fel más, azzal összeegyeztethetetlen célra anélkül, hogy erről az érintettet tájékoztatná, illetve – ahol jogszabály ezt előírja – hozzájárulását kérné.</P>
        </Sub>
      </Section>

      <Section id="adatkezelesek" title="2. Az egyes adatkezelések">
        <Sub n="2.1." title="Regisztráció">
          <DataTable rows={[
            ["Kezelt adatok", "e-mail cím, jelszó (titkosítva), felhasználónév, regisztráció időpontja, IP-cím"],
            ["Cél", "fiók létrehozása, azonosítás, a Weboldal biztonságos működésének biztosítása"],
            ["Jogalap", "szerződés teljesítése (GDPR 6. cikk (1) b) pont) – a Weboldal használatára vonatkozó ÁSZF elfogadása"],
            ["Megőrzési idő", "a fiók fennállásának ideje, törlési kérelemig, illetve jogszabályi megőrzési kötelezettség esetén az arra irányadó ideig"],
          ]} />
        </Sub>

        <Sub n="2.2." title="Hely-javaslat">
          <DataTable rows={[
            ["Kezelt adatok", "a javasolt Hely adatai, a javaslattevő felhasználói fiókjához kapcsolt azonosító, időpont"],
            ["Cél", "a Hely-adatbázis bővítése, az Automatikus technikai ellenőrzés lefolytatása"],
            ["Jogalap", "szerződés teljesítése (GDPR 6. cikk (1) b) pont)"],
            ["Megőrzési idő", "a Hely adatbázisban való szereplésének ideje, illetve a fiók törléséig"],
          ]} />
        </Sub>

        <Sub n="2.3." title="Értékelés közzététele">
          <DataTable rows={[
            ["Kezelt adatok", "az Értékelés szövege, minősítése (pl. csillagszám), a közzétevő felhasználói fiókjához kapcsolt azonosító, időpont, technikai adatok (IP-cím, eszközazonosító – kizárólag az Automatikus technikai ellenőrzés céljára)"],
            ["Cél", "az Értékelés közzététele, Automatikus technikai ellenőrzés, visszaélések (pl. manipulált, duplikált Értékelés) kiszűrése"],
            ["Jogalap", "szerződés teljesítése (GDPR 6. cikk (1) b) pont); a visszaélés-szűrés tekintetében az Adatkezelő jogos érdeke (GDPR 6. cikk (1) f) pont)"],
            ["Megőrzési idő", "az Értékelés közzétételének ideje, illetve jogsértés-bejelentés esetén a bejelentés elbírálásához szükséges ideig"],
          ]} />
        </Sub>

        <Sub n="2.4." title="Nyilvános Válasz (az Érintett Hely részéről)">
          <DataTable rows={[
            ["Kezelt adatok", "az Érintett Hely képviselőjének igazoláshoz megadott adatai (pl. céges e-mail cím, kapcsolattartó neve), a Nyilvános Válasz szövege, időpont"],
            ["Cél", "az Érintett Hely jogosultságának igazolása, a Nyilvános Válasz közzététele az ÁSZF 7. pontja szerint"],
            ["Jogalap", "szerződés teljesítése, illetve az Adatkezelő jogos érdeke a jogosultság-igazolás lefolytatásához (GDPR 6. cikk (1) b) és f) pont)"],
            ["Megőrzési idő", "a Nyilvános Válasz közzétételének ideje"],
          ]} />
          <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
            <strong>Fontos, kiemelt tájékoztatás:</strong> Az Adatkezelő a jelen 2.4. pont szerinti Nyilvános Válasz funkció keretében az Értékelést közzétevő Felhasználó valós nevét, e-mail címét, telefonszámát vagy egyéb, a személyazonosságára közvetlenül utaló adatát az Érintett Hely részére nem továbbítja, és azt az Érintett Hely számára a Weboldal felületén sem teszi megismerhetővé. A Nyilvános Válasz kizárólag az Értékeléshez, nem a Felhasználó személyéhez kapcsolódóan, nyilvánosan jelenik meg.
          </div>
        </Sub>

        <Sub n="2.5." title="Anonimizált üzenetküldő funkció (amennyiben elérhető)">
          <DataTable rows={[
            ["Kezelt adatok", "az üzenet szövege, a felek felhasználói fiókjához kapcsolt azonosító, időpont; a felek valós elérhetősége (e-mail, telefonszám) nem kerül felfedésre, kivéve, ha a Felhasználó ezt a jelen tájékoztató 3. pontja szerint kifejezetten engedélyezi"],
            ["Cél", "az Érintett Hely és a Felhasználó közötti, a valós elérhetőség felfedése nélküli kapcsolatfelvétel lehetővé tétele"],
            ["Jogalap", "az érintett hozzájárulása (GDPR 6. cikk (1) a) pont) – az üzenetküldő funkció igénybevétele önkéntes"],
            ["Megőrzési idő", "az üzenetváltás lezárását követő, az Adatkezelő által meghatározott idő, illetve törlési kérelemig"],
          ]} />
        </Sub>

        <Sub n="2.6." title="Jogsértés-bejelentés (Notice-and-Action)">
          <DataTable rows={[
            ["Kezelt adatok", "a bejelentő elérhetősége, a bejelentés tartalma, az érintett Tartalom megjelölése, időpont"],
            ["Cél", "a bejelentés kivizsgálása, a jogszabályi (Ekertv., DSA) bejelentés-alapú eljárás lefolytatása"],
            ["Jogalap", "jogi kötelezettség teljesítése (GDPR 6. cikk (1) c) pont), illetve az Adatkezelő jogos érdeke"],
            ["Megőrzési idő", "a bejelentés elbírálásától számított, jogi igényérvényesítési határidőn belüli, indokolt ideig"],
          ]} />
        </Sub>
      </Section>

      <Section id="adatadas" title="3. A Felhasználó személyes adatainak Érintett Hely részére történő átadása – kifejezett, elkülönített hozzájárulás">
        <Sub n="3.1.">
          <P>Az Adatkezelő elsődleges és alapértelmező eljárása szerint a Felhasználó személyes adatait nem továbbítja az Érintett Hely részére. Amennyiben a Weboldal ezen felül olyan funkciót is biztosít, amelynek keretében a Felhasználó – kifejezetten és önként – hozzájárulhat ahhoz, hogy elérhetőségét egy adott Értékeléssel kapcsolatban az Érintett Hely megismerhesse, ez a hozzájárulás:</P>
          <LetterList items={[
            "a) kizárólag az adott, konkrét Értékeléshez kapcsolódóan, eseti jelleggel kérhető (nem az általános ÁSZF-elfogadás vagy regisztráció részeként);",
            "b) egyértelmű, aktív cselekvést (pl. jelölőnégyzet bejelölése, gombra kattintás) igényel, hallgatás vagy előre bejelölt opció nem minősül hozzájárulásnak;",
            "c) bármikor, korlátozás nélkül visszavonható, a visszavonás azonban nem érinti a visszavonás előtt már megtörtént adatátadás jogszerűségét;",
            "d) elutasítása esetén a Felhasználó a Weboldal egyéb funkcióit (pl. Értékelés közzététele) korlátozás nélkül továbbra is használhatja – a hozzájárulás megadása semmilyen szolgáltatás feltételéül nem szabható.",
          ]} />
        </Sub>
        <Sub n="3.2.">
          <P>Az Adatkezelő a 3.1. pont szerinti hozzájárulás megadása előtt köteles a Felhasználót tájékoztatni arról, hogy adatai mely körben, milyen célból és mely Érintett Hely számára kerülnek átadásra.</P>
        </Sub>
      </Section>

      <Section id="automatizalt" title="4. Automatizált döntéshozatal">
        <Sub n="4.1.">
          <P>A Weboldal az Értékelések és Hely-javaslatok közzétételéről az ÁSZF 3. pontja szerinti Automatikus technikai ellenőrzés keretében, kizárólag automatizált módon dönt, amely a GDPR 22. cikke szerinti, kizárólag automatizált döntéshozatalnak minősülhet, amennyiben az a Felhasználóra vonatkozó joghatással jár (pl. a Tartalom elutasítása).</P>
        </Sub>
        <Sub n="4.2.">
          <P>A Felhasználót az ilyen automatizált döntéssel kapcsolatban megilleti:</P>
          <LetterList items={[
            "a) a döntés emberi beavatkozás útján történő felülvizsgálatának kérelmezéséhez való jog;",
            "b) a saját álláspontja kifejtésének joga;",
            "c) a döntés megtámadásának joga.",
          ]} />
          <P>E jogokat az Üzemeltető az ÁSZF 5.2. pontja szerinti panaszeljárás útján biztosítja.</P>
        </Sub>
      </Section>

      <Section id="adattovabbitas" title="5. Adattovábbítás, adatfeldolgozók">
        <Sub n="5.1.">
          <P>Az Adatkezelő a Weboldal működtetéséhez adatfeldolgozókat (pl. tárhelyszolgáltató, adatbázis-szolgáltató – Supabase Inc., e-mail küldő szolgáltató) vehet igénybe. Az adatfeldolgozók listája és az esetleges harmadik országba (EGT-n kívüli) irányuló adattovábbítás részletei a Weboldalon elérhető, mindenkor aktuális adatfeldolgozói jegyzékben találhatók.</P>
        </Sub>
        <Sub n="5.2.">
          <P>Az Adatkezelő a Felhasználó személyes adatait – a jelen tájékoztató 3. pontjában rögzített, kifejezett hozzájáruláson alapuló eseten kívül – harmadik személy (így különösen az Érintett Hely) részére nem továbbítja.</P>
        </Sub>
      </Section>

      <Section id="jogok" title="6. Az érintett jogai">
        <Sub n="6.1.">
          <P>A Felhasználót és az Érintett Helyet a GDPR alapján megilleti:</P>
          <LetterList items={[
            "a hozzáféréshez való jog (15. cikk);",
            "a helyesbítéshez való jog (16. cikk);",
            "a törléshez való jog (17. cikk);",
            "az adatkezelés korlátozásához való jog (18. cikk);",
            "az adathordozhatósághoz való jog (20. cikk);",
            "a tiltakozáshoz való jog (21. cikk);",
            "a hozzájárulás visszavonásához való jog, amennyiben az adatkezelés hozzájáruláson alapul (7. cikk (3) bekezdés).",
          ]} />
        </Sub>
        <Sub n="6.2.">
          <P>A jogok gyakorlására vonatkozó kérelmet az Adatkezelő a <a href="mailto:kapcsolat@vedettsarok.hu" className="underline">kapcsolat@vedettsarok.hu</a> címen fogadja, és azt a GDPR-ban meghatározott határidőn (alapesetben egy hónapon) belül teljesíti.</P>
        </Sub>
        <Sub n="6.3.">
          <P>Az érintett jogosult a Nemzeti Adatvédelmi és Információszabadság Hatósághoz (NAIH, 1055 Budapest, Falk Miksa utca 9–11., www.naih.hu) panasszal fordulni, illetve jogainak megsértése esetén bírósághoz fordulni.</P>
        </Sub>
      </Section>

      <Section id="adatbiztonsag" title="7. Adatbiztonság">
        <Sub n="7.1.">
          <P>Az Adatkezelő megfelelő technikai és szervezési intézkedésekkel gondoskodik a személyes adatok jogosulatlan hozzáféréstől, megváltoztatástól, továbbítástól, nyilvánosságra hozataltól, törléstől vagy megsemmisítéstől való védelméről.</P>
        </Sub>
      </Section>

      <Section id="modositas" title="8. A tájékoztató módosítása">
        <Sub n="8.1.">
          <P>Az Adatkezelő fenntartja a jogot a jelen Adatkezelési Tájékoztató módosítására. A módosított tájékoztató a Weboldalon történő közzétételt követően lép hatályba.</P>
        </Sub>
      </Section>

      {/* ─── Védett Karrier – F5 tervezet (VK-ASZF-1.0 / VK-PRIV-1.0). A korábbi szakasz archiválva: docs/vedett-karrier/legal/archive/adatkezeles-vedett-karrier-2026-08-30.tsx.txt ─── */}
      <div id="vedett-karrier" className="scroll-mt-20" />
      <VkLegalDraft markdown={VK_PRIV_DRAFT_MD} />

      {/* ─── Közösségi segítség AT kiegészítés ─── */}
      <div className="mt-12 mb-6 border-t-2 border-sni-brand-teal pt-8">
        <h2 className="text-2xl font-bold text-sni-text">Közösségi segítség és felhasználói jelentések – Adatkezelési Tájékoztató kiegészítése</h2>
        <p className="text-sm text-gray-500 mt-1">Hatályos: 2026. augusztus 30. napjától</p>
        <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          A jelen kiegészítés a VédettSarok meglévő Adatkezelési Tájékoztatójának a Közösségi segítség funkcióra és a felhasználói bejelentési rendszerre vonatkozó kiegészítése. A meglévő Tájékoztató általános rendelkezései e funkcióra is alkalmazandók, kivéve, ha a jelen kiegészítés eltérően rendelkezik.
        </div>
      </div>

      <Section id="ks-at-1" title="KS AT 1. A Közösségi segítség funkció adatkezelése">
        <Sub n="KS AT 1.1." title="Közösségi segítség beállítások">
          <DataTable rows={[
            ["Kezelt adatok", "a funkció engedélyezésének ténye és időpontja, segítségkérési és -felajánlási kategóriák, opcionális szöveges leírások (legfeljebb 500 karakter), láthatósági szint, felelősségi nyilatkozat elfogadásának időpontja"],
            ["Cél", "a KS funkció működtetése, a felhasználó elérhetővé tétele más tagok számára a beállított láthatósági körben"],
            ["Jogalap", "az érintett hozzájárulása (GDPR 6. cikk (1) a) pont) – a funkció aktiválása önkéntes"],
            ["Megőrzési idő", "a funkció kikapcsolásáig, illetve a fiók törléséig"],
          ]} />
        </Sub>
        <Sub n="KS AT 1.2.">
          <P>A KS funkció keretében megadott szöveges leírásokban az Adatkezelő kifejezetten felhívja a figyelmet arra, hogy ne kerüljön feltüntetésre gyermeknév, pontos lakcím, diagnózis, egészségügyi adat vagy más érzékeny személyes adat.</P>
        </Sub>
      </Section>

      <Section id="ks-at-2" title="KS AT 2. Felhasználói bejelentések adatkezelése">
        <Sub n="KS AT 2.1." title="Bejelentési adatok">
          <DataTable rows={[
            ["Kezelt adatok", "bejelentő felhasználói azonosítója, bejelentett felhasználói azonosítója, bejelentési kategória, leírás szövege, automatikusan számított súlyossági szint (kritikus / magas / normál), bejelentés időpontja, moderációs döntés és indoklás, audit napló bejegyzések"],
            ["Cél", "a közösségi biztonság védelme, visszaélések, jogsértések és bűncselekményre utaló magatartások kivizsgálása, az ÁSZF Közösségi segítség kiegészítésének érvényesítése"],
            ["Jogalap", "az Adatkezelő jogos érdeke a közösségi platform biztonságának fenntartásában (GDPR 6. cikk (1) f) pont); büntetőjogi vonatkozású vagy hatósági eljárást igénylő esetekben jogi kötelezettség teljesítése (GDPR 6. cikk (1) c) pont)"],
            ["Megőrzési idő", "legalább 6 hónap (kritikus esetekben legalább 12 hónap) a bejelentéstől számítva; hatósági eljárás, jogi igény vagy legalHold jelölés esetén az eljárás lezárultáig; anonimizálás ezt követően, törlés 24 hónappal az anonimizálás után"],
          ]} />
        </Sub>
        <Sub n="KS AT 2.2.">
          <P>A bejelentő személye a bejelentett felhasználóval nem kerül megosztásra, kivéve, ha ezt jogszabály, bíróság vagy hatóság kötelezően előírja. A bejelentés leírása a legszükségesebb mértékre korlátozandó; az Adatkezelő a bejelentési felületen kifejezetten felhívja a figyelmet arra, hogy szükségtelenül ne kerüljön megadásra gyermeknév, lakcím, diagnózis vagy más érzékeny adat.</P>
        </Sub>
        <Sub n="KS AT 2.3." title="Automatikus súlyossági besorolás">
          <P>A bejelentési kategória alapján az Adatkezelő szerver oldalon automatikusan meghatározza a bejelentés súlyossági szintjét. Ez az automatizált feldolgozás nem minősül a GDPR 22. cikke szerinti, kizárólag automatizált döntéshozatalnak, mivel minden bejelentést emberi adminisztrátori felülvizsgálat követ. Az érintett az automatikus súlyossági besorolást az Adatkezelő ügyfélszolgálatán keresztül vitathatja.</P>
        </Sub>
      </Section>

      <Section id="ks-at-3" title="KS AT 3. Moderációs audit napló">
        <Sub n="KS AT 3.1.">
          <DataTable rows={[
            ["Kezelt adatok", "az intézkedést meghozó adminisztrátor azonosítója, az intézkedés típusa, az előző és új állapot, az indoklás szövege, az intézkedés időpontja"],
            ["Cél", "az adminisztrátori döntések átláthatósága és elszámoltathatósága, belső jogorvoslat biztosítása"],
            ["Jogalap", "az Adatkezelő jogos érdeke (GDPR 6. cikk (1) f) pont)"],
            ["Megőrzési idő", "az érintett bejelentés megőrzési idejével megegyező ideig"],
          ]} />
        </Sub>
      </Section>

      <Section id="ks-at-4" title="KS AT 4. Fellebbezési eljárás">
        <Sub n="KS AT 4.1.">
          <DataTable rows={[
            ["Kezelt adatok", "fellebbező felhasználói azonosítója, fellebbezés szövege, fellebbezési státusz, adminisztrátori válasz, felülvizsgálat időpontja"],
            ["Cél", "belső fellebbezési eljárás lefolytatása, az érintett jogorvoslathoz való jogának biztosítása"],
            ["Jogalap", "jogi kötelezettség teljesítése, illetve az Adatkezelő jogos érdeke (GDPR 6. cikk (1) c) és f) pont)"],
            ["Megőrzési idő", "a fellebbezés lezárásától számított 3 évig"],
          ]} />
        </Sub>
        <Sub n="KS AT 4.2.">
          <P>A bejelentett felhasználó a moderációs döntésről szóló értesítéstől számított 6 hónapon belül fellebbezést nyújthat be az Adatkezelő ügyfélszolgálatán. A fellebbezési határidő lejárta után a bejelentés adatai – legalHold és nyitott eljárás hiányában – anonimizálásra kerülnek.</P>
        </Sub>
      </Section>

      <Section id="ks-at-5" title="KS AT 5. Automatizált adatmegőrzés és anonimizálás">
        <Sub n="KS AT 5.1.">
          <P>Az Adatkezelő automatizált folyamat (cron task) útján naponta ellenőrzi a bejelentések megőrzési idejét. A megőrzési idő lejárta és a fellebbezési határidő letelte esetén, ha sem jogi igény, sem hatósági megőrzési kötelezettség (legalHold) nem áll fenn, az Adatkezelő a bejelentés személyazonosításra alkalmas adatait anonimizálja. Az anonimizálástól számított 24 hónap elteltével az anonimizált rekord is törlésre kerül.</P>
        </Sub>
        <Sub n="KS AT 5.2.">
          <P>A legalHold jelölés manuálisan, adminisztrátori döntés alapján kerül alkalmazásra, kizárólag olyan esetekben, amikor folyamatban lévő vagy várható hatósági eljárás, bírósági ügy vagy jogvita indokolja az adatok fokozott megőrzését. A legalHold jelölés feloldása szintén adminisztrátori döntés alapján történik.</P>
        </Sub>
      </Section>

      {/* ─── Védett Útvonal AT kiegészítés ─── */}
      <div className="mt-12 mb-6 border-t-2 border-sni-brand-teal pt-8">
        <h2 className="text-2xl font-bold text-sni-text">Védett Útvonal – Adatkezelési Kiegészítés</h2>
        <p className="text-sm text-gray-500 mt-1">Hatályos: 2026. október 4.</p>
        <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          A jelen kiegészítés a VédettSarok meglévő Adatkezelési Tájékoztatójának a Védett Útvonal szolgáltatásra vonatkozó kiegészítése. A Tájékoztató általános rendelkezései e szolgáltatásra is alkalmazandók, kivéve, ha a jelen kiegészítés eltérően rendelkezik.
        </div>
      </div>

      <Section id="vu-at-1" title="VU AT 1. Hatály, adatkezelő">
        <Sub n="VU AT 1.1.">
          <P>A jelen kiegészítés a Védett Útvonal útvonaltervező és navigációtámogató szolgáltatás webes, Android és iOS változatára terjed ki. A Védett Útvonal a VédettSarok része.</P>
        </Sub>
        <Sub n="VU AT 1.2.">
          <P>Adatkezelő: 4 Nature Kft. (székhely: 2038 Sóskút, Kőszikla utca 21.; cégjegyzékszám: 13-09-221686; adószám: 32038107-1-13). Elérhetőség: <a href="mailto:kapcsolat@vedettsarok.hu" className="underline">kapcsolat@vedettsarok.hu</a>.</P>
        </Sub>
      </Section>

      <Section id="vu-at-2" title="VU AT 2. Aktuális hely és GPS">
        <Sub n="VU AT 2.1.">
          <P>A Védett Útvonal az eszköz helyadatához kizárólag a felhasználó engedélyével fér hozzá, és csak előtérben, használat közben kéri le azt. Háttérben történő helymeghatározást nem végez. Aktív navigáció során az alkalmazás folyamatosan, a helyzet változását figyelve (watchPosition) kérheti le az aktuális pozíciót.</P>
          <P>Az aktuális GPS-pozíciót az alkalmazás elsődlegesen az eszköz memóriájában dolgozza fel. Az Adatkezelő szerveroldalon nem tárol folyamatos GPS-előzményt. Útvonaltervezéskor az aktuális hely koordinátája továbbításra kerülhet az útvonaltervezést végző infrastruktúrának (lásd VU AT 4.).</P>
        </Sub>
        <Sub n="VU AT 2.2." title="Kezelt adatok, cél, jogalap">
          <DataTable rows={[
            ["Adatok", "földrajzi szélesség és hosszúság; szükség esetén az eszköz által szolgáltatott technikai helyadatok"],
            ["Cél", "az aktuális hely felhasználása az útvonal kiindulópontjaként, útvonaltervezés, aktív navigáció"],
            ["Jogalap", "GDPR 6. cikk (1) bekezdés b) pont – a felhasználó által kért szolgáltatás nyújtása"],
          ]} />
          <P>Az operációs rendszer helyadat-engedélye technikai hozzáférési engedély, amely nem minősül a GDPR szerinti hozzájárulásnak.</P>
        </Sub>
        <Sub n="VU AT 2.3.">
          <P>Ha a felhasználó megtagadja a helyadathoz való hozzáférést, az indulási pontot továbbra is megadhatja kézzel, de az aktuális helyhez kötött funkciók nem érhetők el.</P>
        </Sub>
      </Section>

      <Section id="vu-at-3" title="VU AT 3. Címkeresés és geokódolás">
        <Sub n="VU AT 3.1.">
          <DataTable rows={[
            ["Adatok", "a keresőkifejezés, a megadott cím, valamint a címhez rendelt koordináta"],
            ["Cél", "helyek megtalálása, az útvonal indulási és célpontjának meghatározása"],
            ["Jogalap", "GDPR 6. cikk (1) bekezdés b) pont"],
          ]} />
          <P>A címkeresés technikailag a Mapbox Search Box szolgáltatással, szükség esetén a Nominatim/OpenStreetMap szolgáltatással történik; ezeket a hívásokat az Adatkezelő szervere indítja. A megadott címet az Adatkezelő tartósan nem tárolja, kivéve, ha a felhasználó azt a Mentett helyek között kifejezetten elmenti (lásd VU AT 5.).</P>
        </Sub>
      </Section>

      <Section id="vu-at-4" title="VU AT 4. Útvonaltervezés">
        <Sub n="VU AT 4.1.">
          <DataTable rows={[
            ["Adatok", "indulási és célkoordináták, útvonaltervezési paraméterek, közlekedési mód, a kérés szerinti preferenciák"],
            ["Cél", "az útvonal kiszámítása"],
            ["Címzettek", "az Adatkezelő saját VédettSarok/Védett Útvonal szerverinfrastruktúrája, saját VPS/MOTIS útvonaltervező rendszere; autós útvonaltervezés esetén a Mapbox"],
            ["Jogalap", "GDPR 6. cikk (1) bekezdés b) pont"],
          ]} />
        </Sub>
        <Sub n="VU AT 4.2.">
          <P>Az útvonaltervezés során a BKK, a MÁV, a Volán és a MOL Bubi forrásaiból származó közlekedési adatok is felhasználhatók. Ez nem jelenti azt, hogy a felhasználók személyes adatait az Adatkezelő e szervezeteknek továbbítaná.</P>
        </Sub>
      </Section>

      <Section id="vu-at-5" title="VU AT 5. Mentett helyek">
        <Sub n="VU AT 5.1.">
          <DataTable rows={[
            ["Érintettek", "kizárólag regisztrált felhasználók"],
            ["Adatok", "felhasználói azonosító, a hely saját megnevezése, cím, földrajzi szélesség és hosszúság, létrehozási és módosítási technikai adatok"],
            ["Cél", "a gyakori helyek gyors elérése"],
            ["Jogalap", "GDPR 6. cikk (1) bekezdés b) pont"],
            ["Megőrzés", "a felhasználó általi törlésig vagy a fiók törléséig, a jogszabály által előírt további megőrzés kivételével"],
          ]} />
          <P>A mentés a felhasználó kifejezett cselekedete; az Adatkezelő nem épít automatikus útvonaltörténetet.</P>
        </Sub>
      </Section>

      <Section id="vu-at-6" title="VU AT 6. Kedvenc útvonalak és preferenciák">
        <Sub n="VU AT 6.1.">
          <P>A kedvenc útvonalak (vedett_route_favorites) tárolhatnak egy súlyozási beállítást (weights, JSONB). A preferenciák vonatkozhatnak például kevesebb gyaloglásra, kevesebb átszállásra, zajra, zsúfoltságra, várakozásra vagy akadálymentességre.</P>
        </Sub>
        <Sub n="VU AT 6.2.">
          <P>A preferenciák nem minősülnek diagnózisnak, és az Adatkezelő a preferenciákból diagnózisra nem következtet. Ha azonban a felhasználó olyan információt ad meg vagy ment el, amelyből közvetlenül vagy közvetve egészségi állapotra vagy fogyatékosságra lehet következtetni, az a GDPR 9. cikke szerinti különleges személyes adatnak minősülhet.</P>
          {/* TODO PRIVACY: A GDPR 9. cikk szerinti különleges adatok kezelésének végleges jogalapját és szükség esetén a kifejezett hozzájárulási mechanizmust a DPIA lezárásakor rendezni kell. */}
        </Sub>
        <Sub n="VU AT 6.3.">
          <P>Jogalap: GDPR 6. cikk (1) bekezdés b) pont. Megőrzés: a felhasználó általi törlésig vagy a fiók törléséig.</P>
        </Sub>
      </Section>

      <Section id="vu-at-7" title="VU AT 7. Saját pihenőpontok">
        <Sub n="VU AT 7.1.">
          <DataTable rows={[
            ["Adatok", "koordináta, megnevezés vagy megjegyzés (ha van), a pihenőpont jellemzői (ülőhely, mosdó, csendes tér, beltéri jelleg), felhasználói azonosító"],
            ["Cél", "a felhasználó által mentett pihenőpontok kezelése és az útvonaltervezés támogatása"],
            ["Jogalap", "GDPR 6. cikk (1) bekezdés b) pont; ha az adat különleges személyes adatot tartalmaz, a VU AT 6. szerint"],
          ]} />
        </Sub>
      </Section>

      <Section id="vu-at-8" title="VU AT 8. Navigációs munkamenet az eszközön">
        <Sub n="VU AT 8.1.">
          <P>A folyamatban lévő navigáció visszaállítása érdekében az eszköz böngészője vagy WebView-ja a helyi tárolóban (local storage) átmenetileg elmentheti a navigációs munkamenetet. Ez tartalmazhatja a célt, az útvonalat és az útvonalszakaszok koordinátáit.</P>
          <P>Az adat legfeljebb 6 óráig marad az eszközön, kijelentkezéskor és fióktörléskor törlésre kerül. Ez nem szerveroldali útvonaltörténet.</P>
        </Sub>
      </Section>

      <Section id="vu-at-9" title="VU AT 9. Google Analytics 4">
        <Sub n="VU AT 9.1.">
          <P>A VédettSarok a Google Analytics 4 (GA4) szolgáltatást használja a webes és mobilalkalmazásos használat statisztikai elemzésére és a szolgáltatás fejlesztésére. A Védett Útvonal saját eseményei az alábbi kategóriákba tartoznak: az alkalmazás megnyitása; útvonaltervezés és egy javasolt útvonal kiválasztása; navigáció indítása, leállítása, a célhoz érkezés felismerése, egy korábbi navigáció folytatása, az útvonal újratervezése, valamint navigáció közbeni hiba (például a helymeghatározás vagy a hangos navigáció nem érhető el); a mentett helyek funkció használata; bejelentkezési vagy regisztrációs folyamat megkezdése. Az adminisztrációs felületen végzett tesztelésből Védett Útvonal események nem kerülnek továbbításra.</P>
          <P>Az események paraméterei: a platform (web, android, ios), a hitelesítési állapot (anonymous vagy authenticated), valamint – ahol releváns – a sikeres vagy hibás eredmény, a kiválasztott útvonal sorszáma a találati listában (1–4, illetve 5 vagy több), az újratervezés típusa (automatikus, élő alternatíva, korábbi indulás, pihenő utáni folytatás) és a hiba típusa egy előre rögzített listából. Az oldalmegtekintéseknél a Google Analytics csak a webcím domainjét és útvonalát kapja meg, keresési paramétereket (például helynevet vagy koordinátát) és az oldal címét nem.</P>
          <P>A Védett Útvonal saját analitikai eseményeiben az Adatkezelő nem továbbít a Google Analytics részére pontos GPS-koordinátát, konkrét indulási vagy célcímet, helynevet, keresési szöveget, járat- vagy útvonalazonosítót, gyermekadatot, szenzoros profilértéket, felhasználói azonosítót vagy hibaüzenet-szöveget.</P>
        </Sub>
        <Sub n="VU AT 9.2.">
          <P>A Google (Google Analytics) a jelen tájékoztató szerinti szolgáltatóként és címzettként jár el; az adatait a Google saját tájékoztatói szerint is kezeli. Jogalap: a felhasználó hozzájárulása (GDPR 6. cikk (1) bekezdés a) pont), mivel a statisztikai célú tárolás és hozzáférés nem minősül szigorúan szükségesnek. A Google Analytics (gtag.js) a hozzájárulás megadásáig nem töltődik be, és a hozzájárulás hiányában vagy elutasítása esetén a Google Analytics felé adat nem kerül továbbításra. A felhasználó a hozzájárulását az első megjelenéskor feltett kérdésnél adhatja meg vagy utasíthatja el, és később az „Analitikai beállítások” gombbal bármikor módosíthatja vagy visszavonhatja; a választást az eszköz helyi tárolója jegyzi meg (ez a választáson kívül más adatot nem tartalmaz). Visszavonás esetén a további adatküldés leáll, és a Google Analytics sütiket a rendszer törli. A hozzájárulás visszavonása nem érinti a visszavonás előtti adatkezelés jogszerűségét. Az analitika elutasítása nem korlátozza a szolgáltatások használatát.</P>
          <AnalyticsSettingsButton className="mt-2 rounded-lg border border-gray-400 bg-white px-4 py-2 text-sm font-semibold text-gray-900 hover:bg-gray-50" />
        </Sub>
      </Section>

      <Section id="vu-at-10" title="VU AT 10. Technikai biztonság és rate limiting">
        <Sub n="VU AT 10.1.">
          <P>A névtelenül elérhető útvonaltervezési végpontokon az Adatkezelő technikai kérésszámlimitálást (rate limiting) alkalmaz. Ennek során az IP-cím egy Upstash Redis rate-limit kulcsban szerepelhet, rövid, jellemzően 60 másodperces élettartammal.</P>
          <P>Cél: biztonság, visszaélések megelőzése és a szolgáltatás rendelkezésre állásának védelme. Jogalap: GDPR 6. cikk (1) bekezdés f) pont; az Adatkezelő jogos érdeke a szolgáltatás védelme a túlterheléssel és a visszaélésekkel szemben.</P>
        </Sub>
      </Section>

      <Section id="vu-at-11" title="VU AT 11. Mobilalkalmazások">
        <Sub n="VU AT 11.1.">
          <P>Az Android és iOS alkalmazás internet-hozzáférést és előtérben használt helyadatot igényel. A jelenlegi verzióban az alkalmazás nem használ háttérben történő helymeghatározást, kamera- és mikrofonengedélyt, névjegyekhez való hozzáférést, egészségügyi rendszeradatokhoz való hozzáférést, továbbá nem igazolt hirdetési azonosító használata.</P>
          <P>Az operációs rendszer engedélykezelése külön réteg; a helyadat-engedély az Android vagy iOS beállításaiban bármikor visszavonható.</P>
        </Sub>
      </Section>

      <Section id="vu-at-12" title="VU AT 12. Adatfeldolgozók, szolgáltatók és egyéb címzettek">
        <Sub n="VU AT 12.1.">
          <P>A Védett Útvonal működéséhez az alábbi adatfeldolgozók, szolgáltatók és egyéb címzettek vehetők igénybe:</P>
          <LetterList items={[
            "Supabase – hitelesítés és adatbázis;",
            "Vercel – webes tárhely, szerver- és API-futtatás;",
            "Upstash – kérésszámlimitálás;",
            "Mapbox – címkeresés, geokódolási és útvonaltervezési funkciók;",
            "Google – Google OAuth bejelentkezés és Google Analytics;",
            "Nominatim/OpenStreetMap – geokódolás;",
            "OpenFreeMap – térképmegjelenítés; a térképcsempék lekérése az eszközről közvetlenül történik;",
            "saját VPS/MOTIS – útvonaltervezési infrastruktúra.",
          ]} />
          {/* TODO LEGAL: Processor/controller roles, processing regions and international transfer safeguards must be verified against the current contracts/DPA/DPF/SCC documentation before final legal sign-off. */}
        </Sub>
      </Section>

      <Section id="vu-at-13" title="VU AT 13. Fióktörlés">
        <Sub n="VU AT 13.1.">
          <P>A felhasználó a fiók törlését a profil oldalon (/profil, „Fiók törlése") kezdeményezheti bejelentkezve. Bejelentkezés nélkül is elérhető tájékoztató oldal: <Link href="/fiok-torles" className="text-sni-brand-blue hover:underline">/fiok-torles</Link>. A törlés általában a fiókot, a profilt, a mentett helyeket, a kedvenc útvonalakat, a saját pihenőpontokat és a push-feliratkozási adatokat érinti, a jogszabály által előírt megőrzésre kötelezett adatok kivételével. Fiókot hitelesítés nélkül, pusztán e-mail-cím megadásával nem törlünk.</P>
        </Sub>
        <Sub n="VU AT 13.2." title="Családi (Family) adatokkal kapcsolatos esetek">
          <LetterList items={[
            "a) Ha a fiókhoz nem kapcsolódik családi adat, a fiók a fentiek szerint törlődik.",
            "b) Ha a felhasználó a család nem tulajdonos (guardian) tagja, vagy a családnak van másik aktív tulajdonosa, a felhasználó saját családtagsága és gondviselői jogosultságai törlődnek; a család és a gyermekadatok a többi felhasználó számára megmaradnak.",
            "c) Ha a felhasználó a család egyetlen aktív tulajdonosa, és van másik aktív családtag, a törlés előtt a tulajdonjogot át kell adnia egy általa kiválasztott aktív családtagnak; az Adatkezelő új tulajdonost nem jelöl ki automatikusan.",
            "d) Ha a felhasználó a család egyetlen aktív tulajdonosa és nincs másik aktív családtag, külön, kifejezett megerősítés után a család, a kizárólag ehhez a családhoz tartozó gyermekprofilok, a kapcsolódó napirendi adatok, a gyermekprofilokhoz kötött jogosultságok és meghívók a fiókkal együtt véglegesen törlődnek.",
            "e) Ha a fiók gyermekfiókhoz kapcsolódik, vagy a törlés más felhasználó adatait vagy hozzáférését is érintené, automatikus törlés nem történik.",
          ]} />
          <P>Ha a fiók családi vagy gyermekprofil-adatokhoz kapcsolódik, és az automatikus törlés adatbiztonsági okból nem végezhető el, az Adatkezelő a törlési kérelmet egyedileg kezeli annak érdekében, hogy más érintettek adatai vagy jogosultságai ne sérüljenek. Gyermekfiók törlését a gyermek szülője vagy gondviselője kérheti. Kapcsolat: <a href="mailto:kapcsolat@vedettsarok.hu" className="underline">kapcsolat@vedettsarok.hu</a>.</P>
        </Sub>
      </Section>

      <Section id="vu-at-14" title="VU AT 14. Family és gyermekadatok">
        <Sub n="VU AT 14.1.">
          <P>A Family funkció keretében kezelt adatok: a gyermek keresztneve és születési éve, a Family-tagság és a jogosultságok, a gyermek ütemezési elemei, valamint a hozzájuk tartozó cím, koordináta és időpont.</P>
          <P>A jelenlegi implementációban Family-tagság önmagában NEM biztosít hozzáférést más személy aktuális GPS-helyzetéhez. A can_view_live_location jogosultsági mező létezése ellenére jelenleg nincs megvalósított élő helyadat-tárolási vagy -megosztási funkció.</P>
          {/* TODO DPIA: Any future live child/family location sharing requires a separate DPIA and privacy/legal implementation before activation. */}
        </Sub>
      </Section>

      <Section id="vu-at-15" title="VU AT 15. Érintetti jogok">
        <Sub n="VU AT 15.1.">
          <P>A jelen tájékoztató 6. pontja szerinti jogok a Védett Útvonal tekintetében is megilletik az érintettet: a hozzáféréshez, a helyesbítéshez, a törléshez, az adatkezelés korlátozásához való jog, adott esetben a tiltakozáshoz és az adathordozhatósághoz való jog, a hozzájárulás visszavonásának joga, a NAIH-hoz fordulás joga és a bírósági jogorvoslat. Kérelem: <a href="mailto:kapcsolat@vedettsarok.hu" className="underline">kapcsolat@vedettsarok.hu</a>.</P>
        </Sub>
      </Section>
    </div>
  );
}
