"use server";

import { redirect } from "next/navigation";
import { cookies, headers } from "next/headers";
import { isPreviewDeployment, previewSiteUrl } from "@/lib/preview-isolation";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { safeReturnPath, isVedettUtvonalReturnPath } from "@/lib/pwa/safeReturnPath";
import { upsertCommunityProfile } from "@/app/kozosseg/actions";
import type { CommunityRole } from "@/lib/community/types";

export type AuthActionState = { error?: string; info?: string } | null;

export async function signInAction(
  _prevState: AuthActionState,
  formData: FormData
): Promise<AuthActionState> {
  const email = String(formData.get("email") ?? "").trim();
  const password = String(formData.get("password") ?? "");

  if (!email || !password) return { error: "Add meg az emailt és a jelszót." };

  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword({ email, password });

  if (error) return { error: "Hibás email vagy jelszó." };

  // VÉDETT ÚTVONAL NAVIGATION-ONLY PWA sprint (2026-09-21) — ha a
  // felhasználó egy "next" return-URL-lel érkezett (pl. a Védett Útvonal
  // PWA shell irányította ide bejelentkezés nélkül), sikeres belépés után
  // oda térünk vissza, NEM a normál /profil-ra. safeReturnPath() nyílt
  // redirect ellen véd (csak "/"-lel kezdődő, relatív útvonalat fogad el).
  const nextPath = safeReturnPath(String(formData.get("next") ?? ""), "/profil");

  revalidatePath("/", "layout");
  redirect(nextPath);
}

export async function signUpAction(
  _prevState: AuthActionState,
  formData: FormData
): Promise<AuthActionState> {
  const email = String(formData.get("email") ?? "").trim();
  const password = String(formData.get("password") ?? "");
  const displayName = String(formData.get("displayName") ?? "").trim();
  const noNewsletter = formData.get("noNewsletter") === "on";
  const joinCommunity = formData.get("joinCommunity") === "on";
  const communityRole = (String(formData.get("communityRole") ?? "szulo")) as CommunityRole;
  const communityCity = String(formData.get("communityCity") ?? "").trim();

  if (!email || !password || !displayName) return { error: "Tölts ki minden mezőt." };
  if (password.length < 6) return { error: "A jelszó legalább 6 karakter legyen." };
  if (joinCommunity && !communityCity) return { error: "A közösségi profilhoz add meg a települést." };

  const supabase = await createClient();
  // VÉDETT ÚTVONAL ACCOUNT ACCESS (2026-10-03) — a regisztráció UGYANAZ a
  // meglévő supabase.auth.signUp (auth.users + handle_new_user trigger ->
  // public.profiles). Ha a Védett Útvonal-ból jön (next=/vedett-utvonal...),
  // az email-megerősítő link a MEGLÉVŐ /auth/callback-re mutat, sanitizált
  // next-tel. Normál webes regisztrációnál nincs emailRedirectTo (változatlan).
  const rawNext = String(formData.get("next") ?? "");
  const fromVedettUtvonal = isVedettUtvonalReturnPath(rawNext);
  // Preview-ban a megerősítő link NEM az éles domainre (NEXT_PUBLIC_SITE_URL / vedettsarok.hu) mutat, hanem a Preview saját hosztjára.
  let siteUrl = process.env.NEXT_PUBLIC_SITE_URL ?? "https://vedettsarok.hu";
  if (isPreviewDeployment()) {
    const h = await headers();
    const pv = previewSiteUrl(h.get("x-forwarded-host") ?? h.get("host"));
    if (!pv) return { error: "Preview-környezetben a regisztráció nem érhető el (izoláció)." };
    siteUrl = pv;
  }
  const { data, error } = await supabase.auth.signUp({
    email,
    password,
    options: {
      data: { display_name: displayName },
      ...(fromVedettUtvonal
        ? {
            emailRedirectTo: `${siteUrl}/auth/callback?next=${encodeURIComponent(
              safeReturnPath(rawNext, "/vedett-utvonal")
            )}`,
          }
        : {}),
    },
  });

  if (error) {
    if (error.message.toLowerCase().includes("already registered"))
      return { error: "Ezzel az emaillel már van regisztráció." };
    return { error: "Nem sikerült a regisztráció. Próbáld újra." };
  }

  if (data.user && !noNewsletter === false) {
    await supabase
      .from("profiles")
      .update({ newsletter_subscribed: !noNewsletter })
      .eq("id", data.user.id);
  }

  if (!data.session) {
    const communityNote = joinCommunity
      ? " A közösségi profilodat belépés után a Közösség menüpontban tudod kitölteni."
      : "";
    if (fromVedettUtvonal) {
      // Az email-megerősítő link gyakran külső böngészőben (pl. Chrome) nyílik
      // meg, ahol a session NEM kerül át automatikusan az appba.
      return {
        info:
          "Sikeres regisztráció! Erősítsd meg az emailcímedet a kapott levélben, " +
          "majd térj vissza a Védett Útvonal alkalmazásba, és lépj be az e-mail-címeddel és a jelszavaddal.",
      };
    }
    return { info: `Sikeres regisztráció! Erősítsd meg az emailcímedet a belépéshez.${communityNote}` };
  }

  // Van session (email-megerősítés nem szükséges) → közösségi profil létrehozása
  if (joinCommunity) {
    await upsertCommunityProfile({
      display_name: displayName,
      role: communityRole,
      city: communityCity,
      intro_text: "",
      county: "",
      district: "",
      map_display_enabled: true,
      connection_goals: [],
      neurodivergence_tags: [],
      child_age_group: [],
      accepts_friend_requests: true,
      accepts_first_message: "connection",
      push_friend_requests: true,
      push_messages: true,
      push_connection_accepted: true,
      profile_visibility: "active",
    });
    revalidatePath("/", "layout");
    redirect("/kozosseg/profilom?uj=1");
  }

  const nextPath = safeReturnPath(String(formData.get("next") ?? ""), "/profil");
  revalidatePath("/", "layout");
  redirect(nextPath);
}

export async function changePasswordAction(
  _prevState: AuthActionState,
  formData: FormData
): Promise<AuthActionState> {
  const currentPassword = String(formData.get("currentPassword") ?? "");
  const newPassword = String(formData.get("newPassword") ?? "");
  const confirmPassword = String(formData.get("confirmPassword") ?? "");

  if (!currentPassword || !newPassword || !confirmPassword)
    return { error: "Tölts ki minden mezőt." };
  if (newPassword.length < 6)
    return { error: "Az új jelszó legalább 6 karakter legyen." };
  if (newPassword !== confirmPassword)
    return { error: "A két jelszó nem egyezik." };

  const supabase = await createClient();
  const { data: userData } = await supabase.auth.getUser();
  if (!userData.user?.email) return { error: "Nem vagy bejelentkezve." };

  // Jelenlegi jelszó ellenőrzése
  const { error: verifyError } = await supabase.auth.signInWithPassword({
    email: userData.user.email,
    password: currentPassword,
  });
  if (verifyError) return { error: "A jelenlegi jelszó helytelen." };

  // Új jelszó beállítása
  const { error } = await supabase.auth.updateUser({ password: newPassword });
  if (error) return { error: "Nem sikerült a jelszóváltoztatás. Próbáld újra." };

  return { info: "Jelszó sikeresen megváltoztatva." };
}

// VÉDETT ÚTVONAL ACCOUNT ACCESS (2026-10-03) — return-aware kilépés. A
// meglévő <form action={signOutAction}> hívók nem küldenek "next" mezőt, így
// az alapértelmezett cél VÁLTOZATLANUL "/". A Védett Útvonal rejtett
// next=/vedett-utvonal mezőt küld; safeReturnPath() nyílt redirect ellen véd.
export async function signOutAction(formData?: FormData): Promise<void> {
  const supabase = await createClient();
  await supabase.auth.signOut();
  // Jelző a kliensnek: töröld a készüléken tárolt navigációs sessiont (SignOutDataCleanup).
  (await cookies()).set({ name: "vu_signed_out", value: "1", path: "/", maxAge: 60, sameSite: "lax" });
  const nextPath = safeReturnPath(
    formData ? String(formData.get("next") ?? "") : "",
    "/"
  );
  revalidatePath("/", "layout");
  redirect(nextPath);
}

export type ProfileActionState = { error?: string; success?: boolean } | null;

export async function updateProfileAction(
  _prevState: ProfileActionState,
  formData: FormData
): Promise<ProfileActionState> {
  const supabase = await createClient();
  const { data: userData } = await supabase.auth.getUser();
  if (!userData.user) return { error: "Nem vagy bejelentkezve." };

  const firstName = String(formData.get("firstName") ?? "").trim();
  const showFirstName = formData.get("showFirstName") === "on";
  const displayName = String(formData.get("displayName") ?? "").trim();
  const newsletterSubscribed = formData.get("newsletterSubscribed") === "on";

  const update: Record<string, unknown> = {
    show_first_name: showFirstName,
    newsletter_subscribed: newsletterSubscribed,
  };
  if (firstName) update.first_name = firstName;
  if (displayName.length >= 2) update.display_name = displayName;

  const { error } = await supabase
    .from("profiles")
    .update(update)
    .eq("id", userData.user.id);

  if (error) return { error: "Nem sikerült menteni. Próbáld újra." };

  revalidatePath("/profil");
  return { success: true };
}
