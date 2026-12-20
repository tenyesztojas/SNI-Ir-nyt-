import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { generateDisplayName } from "@/lib/utils/display-name";
import { safeReturnPath } from "@/lib/pwa/safeReturnPath";

const POPUP_MESSAGE = "supabase:auth_complete";
const KNOWN_OAUTH_PROVIDERS = ["github", "google", "facebook"];

export async function GET(request: Request) {
  const { searchParams, origin } = new URL(request.url);
  const code = searchParams.get("code");
  const isPopup = searchParams.get("popup") === "1";
  // Opcionális, SANITIZÁLT visszatérési cél (pl. Védett Útvonal email-
  // megerősítés). Alapértelmezés változatlan: /profil.
  const nextPath = safeReturnPath(searchParams.get("next"), "/profil");
  const hasExplicitNext = searchParams.get("next") !== null;
  let exchangeFailed = false;

  if (code) {
    const supabase = await createClient();
    const { data, error } = await supabase.auth.exchangeCodeForSession(code);
    if (error || !data.user) exchangeFailed = true;

    if (!error && data.user) {
      const user = data.user;
      // Supabase natív OAuth (Google, Facebook, GitHub) esetén a provider
      // nevét a session app_metadata.provider mezője adja vissza.
      const rawProvider = user.app_metadata?.provider;
      const provider = KNOWN_OAUTH_PROVIDERS.includes(rawProvider ?? "")
        ? (rawProvider as string)
        : null;
      const isGitHub = provider === "github";

      const { data: profile } = await supabase
        .from("profiles")
        .select("display_name")
        .eq("id", user.id)
        .maybeSingle();

      const isGenericName =
        !profile?.display_name ||
        /^Felhasznalo\d+$/.test(profile.display_name) ||
        profile.display_name === user.email?.split("@")[0];

      const updatePayload: Record<string, unknown> = {
        last_login_at: new Date().toISOString(),
        auth_provider: provider ?? "email",
      };

      if (provider && isGenericName) {
        updatePayload.display_name = generateDisplayName();
      }

      await supabase
        .from("profiles")
        .update(updatePayload)
        .eq("id", user.id);
    }

    if (isPopup) {
      // Popup ablakban: kuldj uzenetet a szulo ablaknak, majd csukd be
      return new NextResponse(
        `<!DOCTYPE html><html><head><meta charset="utf-8"></head><body>
<script>
  try {
    if (window.opener && window.opener.location.origin === window.location.origin) {
      window.opener.postMessage("${POPUP_MESSAGE}", window.location.origin);
    } else {
      window.location.replace("/profil");
    }
  } catch(e) {
    window.location.replace("/profil");
  }
<\/script>
</body></html>`,
        { headers: { "Content-Type": "text/html; charset=utf-8" } }
      );
    }
  }

  // Védett Útvonal (explicit next): sikertelen kódcsere / provider hiba esetén
  // a /belepes ismert hibakóddal jelzi (nyers hibaszöveg nélkül). Next nélkül a
  // viselkedés VÁLTOZATLAN.
  const providerError = searchParams.get("error");
  if (hasExplicitNext && !isPopup && (exchangeFailed || providerError)) {
    const code = providerError === "access_denied" ? "oauth_cancelled" : "oauth_failed";
    return NextResponse.redirect(
      `${origin}/belepes?next=${encodeURIComponent(nextPath)}&error=${code}`
    );
  }

  return NextResponse.redirect(`${origin}${nextPath}`);
}
