/**
 * Application configuration, resolved once from build-time environment
 * variables (Vite inlines `import.meta.env.VITE_*`).
 *
 * Modes
 *  - live: Supabase URL and publishable key are configured. Every screen that
 *          is connected reads and writes the school's database; screens that
 *          are not connected yet say so instead of showing sample data.
 *  - demo: no backend configured on a local or demo build. The original
 *          browser-only sample school is used and clearly labelled.
 *
 * A staging or production build without backend configuration is a
 * deployment mistake: it must never fall back to sample data.
 */

export type DataMode = 'live' | 'demo';
export type AppEnv = 'local' | 'demo' | 'staging' | 'production';

export interface AppConfig {
  mode: DataMode;
  env: AppEnv;
  supabaseUrl: string;
  supabaseAnonKey: string;
  /** Set when the build cannot run safely; the app shows it instead of signing in. */
  problem: string | null;
}

type Env = Record<string, string | boolean | undefined>;

const ENVS: AppEnv[] = ['local', 'demo', 'staging', 'production'];

export function resolveConfig(env: Env): AppConfig {
  const str = (k: string) => (typeof env[k] === 'string' ? (env[k] as string).trim() : '');
  const declared = str('VITE_APP_ENV') as AppEnv;
  const appEnv: AppEnv = ENVS.includes(declared) ? declared : env.PROD === true ? 'production' : 'local';
  const supabaseUrl = str('VITE_SUPABASE_URL');
  const supabaseAnonKey = str('VITE_SUPABASE_ANON_KEY');
  const base = { env: appEnv, supabaseUrl, supabaseAnonKey };

  if (supabaseUrl || supabaseAnonKey) {
    if (!supabaseUrl || !supabaseAnonKey) {
      return { ...base, mode: 'live', problem: 'Both VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY must be set.' };
    }
    if (!/^https?:\/\/[^\s/]+/.test(supabaseUrl)) {
      return { ...base, mode: 'live', problem: 'VITE_SUPABASE_URL is not a valid URL.' };
    }
    if (appEnv === 'production' && !supabaseUrl.startsWith('https://')) {
      return { ...base, mode: 'live', problem: 'Production must connect to the school database over HTTPS.' };
    }
    if (looksLikeSecretKey(supabaseAnonKey)) {
      return { ...base, mode: 'live', problem: 'A secret (service role) key was configured in the browser build. Use the publishable / anon key.' };
    }
    return { ...base, mode: 'live', problem: null };
  }

  if (appEnv === 'staging' || appEnv === 'production') {
    return { ...base, mode: 'demo', problem: 'This deployment is not connected to the school database. Contact the system administrator.' };
  }
  return { ...base, mode: 'demo', problem: null };
}

/** Detects keys that must never ship to a browser (new-style secret keys or service_role JWTs). */
export function looksLikeSecretKey(key: string): boolean {
  if (key.startsWith('sb_secret_')) return true;
  const parts = key.split('.');
  if (parts.length !== 3) return false;
  try {
    const payload = JSON.parse(atob(parts[1].replace(/-/g, '+').replace(/_/g, '/')));
    return payload?.role === 'service_role';
  } catch {
    return false;
  }
}

export const config: AppConfig = resolveConfig((import.meta.env ?? {}) as unknown as Env);
export const isLive = config.mode === 'live';
