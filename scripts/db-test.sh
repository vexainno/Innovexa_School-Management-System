#!/usr/bin/env bash
# Run the pgTAP database tests against the LOCAL Supabase database.
#
# Preferred:  supabase test db        (uses the pg_prove container)
# Fallback:   scripts/db-test.sh      (pipes each test file through psql in the
#                                       local db container; no extra image needed)
#
# Every test file runs inside BEGIN … ROLLBACK, so the database is unchanged.
set -euo pipefail

cd "$(dirname "$0")/.."
container="${SUPABASE_DB_CONTAINER:-supabase_db_innosysedu}"

if ! docker ps --format '{{.Names}}' | grep -qx "$container"; then
  echo "Local database container '$container' is not running. Start it with: supabase start" >&2
  exit 2
fi

failed=0
total_ok=0
for file in supabase/tests/database/*.test.sql; do
  out="$(docker exec -i "$container" psql -U postgres -d postgres -X -q -t -A -v ON_ERROR_STOP=1 < "$file" 2>&1)" || {
    echo "ERROR  $file"; echo "$out" | grep -E 'ERROR|not ok|#' | head -20; failed=1; continue; }
  plan="$(echo "$out" | grep -Eo '^1\.\.[0-9]+' | head -1 | cut -d. -f3)"
  oks="$(echo "$out" | grep -cE '^ok ' || true)"
  notoks="$(echo "$out" | grep -E '^not ok' || true)"
  total_ok=$((total_ok + oks))
  if [[ -n "$notoks" || "$oks" != "$plan" ]]; then
    echo "FAIL   $file ($oks/$plan passed)"
    echo "$out" | grep -E '^not ok|^#' | head -40
    failed=1
  else
    echo "PASS   $file ($oks/$plan)"
  fi
done

echo "Assertions passed: $total_ok"
exit "$failed"
