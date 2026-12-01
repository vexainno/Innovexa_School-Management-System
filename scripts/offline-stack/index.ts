// LOCAL DEVELOPMENT ONLY — minimal stand-in for the Supabase API gateway.
//
// `supabase start` normally runs Kong in front of Auth, PostgREST and Storage.
// When those images cannot be downloaded (offline machine), scripts/offline-stack/start.sh
// runs this file in the cached edge-runtime image and PostgREST from its
// GitHub release binary. It only routes paths and adds CORS headers; it
// performs no authorization (every upstream verifies the JWT itself).

const routes: Record<string, string> = {
  '/auth/v1': Deno.env.get('AUTH_UPSTREAM') ?? 'http://supabase_auth_innosysedu:9999',
  '/rest/v1': Deno.env.get('REST_UPSTREAM') ?? 'http://innosysedu_rest:3000',
  '/storage/v1': Deno.env.get('STORAGE_UPSTREAM') ?? 'http://supabase_storage_innosysedu:5000',
};

// No pooled keep-alive connections to upstreams: a pooled connection that an
// upstream closed for idleness made requests fail intermittently. A fresh
// connection per request is fine for local development.
const upstreamClient = (() => {
  try {
    return (Deno as unknown as { createHttpClient(o: Record<string, unknown>): unknown }).createHttpClient({ poolMaxIdlePerHost: 0 });
  } catch {
    return undefined;
  }
})();

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers':
    'authorization, x-client-info, apikey, content-type, prefer, range, accept-profile, content-profile, x-upsert, cache-control, x-supabase-api-version',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS, HEAD',
  'Access-Control-Expose-Headers': 'content-range, content-location, x-total-count',
};

// Edge Functions run as isolated user workers, as in Supabase's own runtime.
declare const EdgeRuntime: {
  userWorkers: {
    create(opts: Record<string, unknown>): Promise<{ fetch(req: Request): Promise<Response> }>;
  };
};
const FUNCTION_NAME = /^[a-z0-9][a-z0-9-]*$/;
const workerEnv = ['SUPABASE_URL', 'SUPABASE_ANON_KEY', 'SUPABASE_SERVICE_ROLE_KEY', 'ALLOWED_ORIGINS']
  .map((k) => [k, Deno.env.get(k) ?? ''] as [string, string]);

async function runFunction(name: string, req: Request): Promise<Response> {
  if (!FUNCTION_NAME.test(name) || name.startsWith('_')) {
    return new Response(JSON.stringify({ message: 'function not found' }), { status: 404, headers: cors });
  }
  const worker = await EdgeRuntime.userWorkers.create({
    servicePath: `/functions/${name}`,
    memoryLimitMb: 150,
    workerTimeoutMs: 60_000,
    noModuleCache: false,
    envVars: workerEnv,
    forceCreate: false,
    netAccessDisabled: false,
    cpuTimeSoftLimitMs: 10_000,
    cpuTimeHardLimitMs: 20_000,
  });
  const res = await worker.fetch(req);
  const out = new Headers(res.headers);
  if (!out.has('Access-Control-Allow-Origin')) out.set('Access-Control-Allow-Origin', '*');
  return new Response(res.body, { status: res.status, headers: out });
}

console.log(`gateway: upstream connection pooling ${upstreamClient ? 'disabled' : 'unchanged (createHttpClient unavailable)'}`);

Deno.serve({ port: 8000 }, async (req) => {
  const url = new URL(req.url);
  const fn = url.pathname.match(/^\/functions\/v1\/([^/]+)/);
  if (fn) {
    try {
      return await runFunction(fn[1], req);
    } catch (err) {
      console.error(err);
      return new Response(JSON.stringify({ message: 'function failed to start', detail: String(err) }), { status: 500, headers: cors });
    }
  }

  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });

  const prefix = Object.keys(routes).find((p) => url.pathname === p || url.pathname.startsWith(p + '/'));
  if (!prefix) return new Response(JSON.stringify({ message: 'no route' }), { status: 404, headers: cors });

  // Like Kong, strip the service prefix before forwarding.
  const rest = url.pathname.slice(prefix.length) || '/';
  const target = routes[prefix] + rest + url.search;

  const headers = new Headers(req.headers);
  headers.delete('host');
  // PostgREST / Storage need a bearer token; supabase-js sends the anon key as apikey.
  if (!headers.get('authorization') && headers.get('apikey')) headers.set('authorization', `Bearer ${headers.get('apikey')}`);

  const safe = req.method === 'GET' || req.method === 'HEAD';
  const body = safe ? undefined : await req.arrayBuffer();
  const send = () => fetch(target, { method: req.method, headers, body, redirect: 'manual', ...(upstreamClient ? { client: upstreamClient } : {}) } as RequestInit);

  try {
    let upstream: Response;
    try {
      upstream = await send();
    } catch (err) {
      // A pooled keep-alive connection the upstream already closed. Like Kong,
      // retry once, but only for requests that are safe to repeat.
      if (!safe) throw err;
      console.error(`gateway: retrying ${req.method} ${url.pathname} after ${String(err)}`);
      upstream = await send();
    }
    const out = new Headers(upstream.headers);
    for (const [k, v] of Object.entries(cors)) out.set(k, v);
    return new Response(upstream.body, { status: upstream.status, headers: out });
  } catch (err) {
    console.error(`gateway: ${req.method} ${url.pathname} -> ${String(err)}`);
    return new Response(JSON.stringify({ message: 'upstream unavailable', detail: String(err) }), { status: 502, headers: cors });
  }
});
