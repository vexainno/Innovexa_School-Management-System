#!/usr/bin/env bash
# LOCAL DEVELOPMENT ONLY. Offline fallback for `supabase start`.
#
# Use when the Kong and PostgREST images cannot be downloaded. Requires the
# cached database, Auth and Storage containers (started with the -x flags
# below) and a PostgREST static binary (from the GitHub release, which is
# often reachable when container registries are not).
#
#   scripts/offline-stack/start.sh        # start (idempotent)
#   scripts/offline-stack/start.sh stop   # remove the extra containers
#
# Result: http://127.0.0.1:54321 serves /auth/v1, /rest/v1, /storage/v1 like
# the normal local stack. Use the ANON_KEY printed by `supabase status -o env`.
set -euo pipefail
export MSYS_NO_PATHCONV=1   # Git Bash on Windows: keep container paths as written
cd "$(dirname "$0")/../.."

NET=supabase_network_innosysedu
PGRST_VERSION=v14.13   # must match `supabase services`
PGRST_DIR="${PGRST_DIR:-$HOME/.cache/innosysedu-devtools/postgrest-$PGRST_VERSION}"
EDGE_IMAGE="${EDGE_IMAGE:-public.ecr.aws/supabase/edge-runtime:v1.74.1}"
PG_IMAGE="$(docker inspect supabase_db_innosysedu --format '{{.Config.Image}}' 2>/dev/null || true)"
winpath() { if command -v cygpath >/dev/null; then cygpath -w "$1"; else echo "$1"; fi; }

docker rm -f innosysedu_rest innosysedu_gateway >/dev/null 2>&1 || true
[[ "${1:-}" == "stop" ]] && { echo "stopped"; exit 0; }

if ! docker ps --format '{{.Names}}' | grep -qx supabase_auth_innosysedu; then
  supabase start -x kong,postgrest,studio,imgproxy,mailpit,postgres-meta,vector,logflare,supavisor,realtime,edge-runtime
fi

if [[ ! -x "$PGRST_DIR/postgrest" && ! -f "$PGRST_DIR/postgrest" ]]; then
  mkdir -p "$PGRST_DIR"
  curl -fsSL --retry 3 -o "$PGRST_DIR/pg.tar.xz" \
    "https://github.com/PostgREST/postgrest/releases/download/$PGRST_VERSION/postgrest-$PGRST_VERSION-linux-static-x86-64.tar.xz"
  tar -xJf "$PGRST_DIR/pg.tar.xz" -C "$PGRST_DIR"
fi

# Build the JWKS PostgREST needs from the Auth container's signing keys
# (HS256 secret for anon/service keys, ES256 public key for user sessions).
auth_env="$(docker inspect supabase_auth_innosysedu --format '{{range .Config.Env}}{{println .}}{{end}}')"
JWKS="$(AUTH_ENV="$auth_env" node -e '
  const env = Object.fromEntries(process.env.AUTH_ENV.split("\n").filter(Boolean).map(l => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
  const keys = [{ kty: "oct", k: Buffer.from(env.GOTRUE_JWT_SECRET).toString("base64url"), alg: "HS256" }];
  for (const k of JSON.parse(env.GOTRUE_JWT_KEYS || "[]")) { const { d, ...pub } = k; keys.push({ ...pub, key_ops: ["verify"] }); }
  process.stdout.write(JSON.stringify({ keys }));
')"

docker run -d --name innosysedu_rest --network "$NET" \
  -v "$(winpath "$PGRST_DIR"):/pgrst:ro" --entrypoint /pgrst/postgrest \
  -e PGRST_DB_URI="postgres://authenticator:postgres@supabase_db_innosysedu:5432/postgres" \
  -e PGRST_DB_SCHEMAS="public,graphql_public" \
  -e PGRST_DB_EXTRA_SEARCH_PATH="public,extensions" \
  -e PGRST_DB_ANON_ROLE=anon \
  -e PGRST_DB_MAX_ROWS=1000 \
  -e PGRST_DB_CHANNEL_ENABLED=true \
  -e PGRST_JWT_SECRET="$JWKS" \
  "$PG_IMAGE" >/dev/null

# Edge Functions import npm:@supabase/supabase-js, which Deno cannot download
# offline. Bundle the installed copy (same pinned version) and serve a copy of
# supabase/functions whose import points at the bundle. Re-run after editing a function.
SBJS_VERSION="$(node -p 'require("./node_modules/@supabase/supabase-js/package.json").version')"
DEVTOOLS="$(dirname "$PGRST_DIR")"
BUNDLE="$DEVTOOLS/supabase-js-$SBJS_VERSION.mjs"
if [[ ! -f "$BUNDLE" ]]; then
  node_modules/.bin/esbuild node_modules/@supabase/supabase-js/dist/module/index.js --bundle --format=esm \
    --platform=browser --target=es2022 --log-level=warning --outfile="$(winpath "$BUNDLE")"
fi
# Workers may only read inside the functions tree, so the bundle is vendored into the copy.
rm -rf "$DEVTOOLS/functions" && cp -r supabase/functions "$DEVTOOLS/functions"
mkdir -p "$DEVTOOLS/functions/_vendor" && cp "$BUNDLE" "$DEVTOOLS/functions/_vendor/supabase-js.mjs"
find "$DEVTOOLS/functions" -name '*.ts' -exec sed -i \
  "s#npm:@supabase/supabase-js@$SBJS_VERSION#../_vendor/supabase-js.mjs#g" {} +

status_env="$(supabase status -o env 2>/dev/null)"
key() { echo "$status_env" | grep "^$1=" | cut -d'"' -f2; }

docker run -d --name innosysedu_gateway --network "$NET" -p 54321:8000 \
  -v "$(winpath "$PWD/scripts/offline-stack"):/gateway:ro" \
  -v "$(winpath "$DEVTOOLS/functions"):/functions:ro" \
  -e SUPABASE_URL=http://innosysedu_gateway:8000 \
  -e SUPABASE_ANON_KEY="$(key ANON_KEY)" \
  -e SUPABASE_SERVICE_ROLE_KEY="$(key SERVICE_ROLE_KEY)" \
  -e ALLOWED_ORIGINS="http://localhost:5173,http://127.0.0.1:5173,http://localhost:4173,http://127.0.0.1:4173,http://127.0.0.1:4179" \
  "$EDGE_IMAGE" start --main-service /gateway --port 8000 >/dev/null

for i in $(seq 1 120); do
  if curl -fsS "http://127.0.0.1:54321/auth/v1/health" >/dev/null 2>&1; then echo "API ready at http://127.0.0.1:54321"; exit 0; fi
  sleep 1
done
echo "Gateway did not become ready; check: docker logs innosysedu_gateway / innosysedu_rest" >&2
exit 1
