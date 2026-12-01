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

/** Hosted projects of this deployment (supabase/environments.json, injected at build time). */
export interface EnvironmentRegistry {
  staging: { ref: string | null };
  protected: { ref: string; role: string }[];
}
const EMPTY_REGISTRY: EnvironmentRegistry = { staging: { ref: null }, protected: [] };

/** `abcd` for https://abcd.supabase.co; null for local or custom URLs. */
export function projectRefOf(url: string): string | null {
  const m = /^https:\/\/([a-z0-9]{20})\.supabase\.co\/?$/i.exec(url.trim());
  return m ? m[1].toLowerCase() : null;
}

const ENVS: AppEnv[] = ['local', 'demo', 'staging', 'production'];

export function resolveConfig(env: Env, registry: EnvironmentRegistry = EMPTY_REGISTRY): AppConfig {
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
    // Environment isolation: only a production build may use a protected (production) project,
    // and a production build may use nothing else. A staging build must use the registered staging project.
    const ref = projectRefOf(supabaseUrl);
    const isProtected = !!ref && registry.protected.some((p) => p.ref === ref);
    if (isProtected && appEnv !== 'production') {
      return { ...base, mode: 'live', problem: `This ${appEnv} build points at a protected production project. Use the local or staging project.` };
    }
    if (appEnv === 'production' && !isProtected) {
      return { ...base, mode: 'live', problem: 'A production build must use a registered production project (supabase/environments.json).' };
    }
    if (appEnv === 'staging' && (!registry.staging.ref || ref !== registry.staging.ref)) {
      return { ...base, mode: 'live', problem: 'A staging build must use the registered staging project (supabase/environments.json).' };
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

declare const __INNOSYS_ENVIRONMENTS__: EnvironmentRegistry | undefined;
const registry = typeof __INNOSYS_ENVIRONMENTS__ !== 'undefined' ? __INNOSYS_ENVIRONMENTS__ : EMPTY_REGISTRY;

export const config: AppConfig = resolveConfig((import.meta.env ?? {}) as unknown as Env, registry);
export const isLive = config.mode === 'live';
