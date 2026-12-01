import { assertSupabaseEnvSafe } from "@/lib/preview-isolation";
import { createClient } from "@supabase/supabase-js";

export function createAdminClient() {
  assertSupabaseEnvSafe();
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { autoRefreshToken: false, persistSession: false } }
  );
}
