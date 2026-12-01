import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { config } from '@/app/config';

/**
 * The browser's Supabase client. Exists only in live mode and only ever
 * holds the publishable (anon) key; every request carries the signed-in
 * user's session, and the database authorizes it with RLS.
 */
export const supabase: SupabaseClient | null =
  config.mode === 'live' && !config.problem
    ? createClient(config.supabaseUrl, config.supabaseAnonKey, {
        auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false, storageKey: 'innosysedu.auth' },
      })
    : null;

export function db(): SupabaseClient {
  if (!supabase) throw new Error('The school database is not configured for this build.');
  return supabase;
}

/**
 * Calls an Edge Function and returns its JSON. Non-2xx answers throw the
 * function's `{ error: { code, message } }` body so toUserError can show it.
 */
export async function callFunction<T>(name: string, body: unknown): Promise<T> {
  const client = db();
  const { data: { session } } = await client.auth.getSession();
  const res = await fetch(`${config.supabaseUrl}/functions/v1/${name}`, {
    method: 'POST',
    headers: {
      apikey: config.supabaseAnonKey,
      Authorization: `Bearer ${session?.access_token ?? config.supabaseAnonKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });
  let json: unknown = null;
  try { json = await res.json(); } catch { /* empty or non-JSON body */ }
  if (!res.ok) throw json ?? { error: { code: `http_${res.status}`, message: 'The server could not complete the request.' } };
  return json as T;
}
