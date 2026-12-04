import { type SupabaseClient, createClient } from "@supabase/supabase-js";

let supabaseInstance: SupabaseClient | null = null;

/** True when this build is the staging deployment (staging.ets.xyz). */
export function isStagingSite(): boolean {
  return process.env.NEXT_PUBLIC_SITE_ENV === "staging";
}

/**
 * Returns the Supabase client, or null when the site has no Supabase
 * configuration (staging and local builds). Callers must fail closed on null.
 */
export function getSupabaseClient(): SupabaseClient | null {
  if (supabaseInstance) return supabaseInstance;

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!supabaseUrl || !supabaseAnonKey) return null;

  supabaseInstance = createClient(supabaseUrl, supabaseAnonKey);
  return supabaseInstance;
}

// Type for our email subscriber
export interface EmailSubscriber {
  id?: number;
  email: string;
  created_at?: string;
  source?: string;
}
