// Supabase clients for Edge Functions.
//
// SUPABASE_URL, SUPABASE_ANON_KEY and SUPABASE_SERVICE_ROLE_KEY are injected
// by the Supabase platform (and by `supabase functions serve` locally).
// The service-role client bypasses RLS: use it only after the function has
// itself authorized the request, and never return its raw results blindly.
import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2.57.4';

function env(name: string): string {
  const value = Deno.env.get(name);
  if (!value) throw new Error(`Missing environment variable ${name}`);
  return value;
}

const noSession = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } };

/** Service-role client. Server-side only. */
export function adminClient(): SupabaseClient {
  return createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'), noSession);
}

/** Anonymous client, used to perform password sign-in on behalf of a resolved identity. */
export function anonClient(): SupabaseClient {
  return createClient(env('SUPABASE_URL'), env('SUPABASE_ANON_KEY'), noSession);
}

/** Client acting as the calling user: RLS and RPC permission checks apply to them. */
export function userClient(req: Request): SupabaseClient | null {
  const authorization = req.headers.get('Authorization');
  if (!authorization?.startsWith('Bearer ')) return null;
  return createClient(env('SUPABASE_URL'), env('SUPABASE_ANON_KEY'), {
    ...noSession,
    global: { headers: { Authorization: authorization } },
  });
}

export interface MyAccess {
  profile: { id: string; account_type: 'staff' | 'student' | 'guardian'; status: string; display_name: string };
  permissions: string[];
}

/** The caller's access as computed by the database (get_my_access RPC). */
export async function callerAccess(client: SupabaseClient): Promise<MyAccess | null> {
  const { data, error } = await client.rpc('get_my_access');
  if (error || !data) return null;
  return data as MyAccess;
}
