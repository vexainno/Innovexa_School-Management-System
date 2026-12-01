#!/usr/bin/env bash
# Scan tracked and staged files for credentials that must never be committed.
# Exit code 1 if anything suspicious is found.
set -uo pipefail
cd "$(dirname "$0")/.."

patterns=(
  'sb_secret_[A-Za-z0-9_-]{20,}'                         # Supabase secret keys
  'service_role["'"'"' ]*[:=]'                            # service-role assignments
  'eyJhbGciOi[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]*cm9sZSI6InNlcnZpY2Vfcm9sZS' # JWT with role=service_role
  'SUPABASE_SERVICE_ROLE_KEY *= *["'"'"']?[A-Za-z0-9_.-]{20,}' # literal service key values (not $VAR or $(cmd))
  'postgres(ql)?://[^:@/ ]+:[^@/ ]+@[^ ]*supabase\.(co|com)' # remote DB connection strings with password
  '-----BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY-----'
  'sk_live_[A-Za-z0-9]{16,}'                             # live payment keys
)

files="$( (git ls-files; git diff --cached --name-only) | sort -u | grep -vE '^(package-lock\.json|scripts/check-secrets\.sh)$' )"
found=0
for p in "${patterns[@]}"; do
  hits="$(echo "$files" | xargs -d '\n' grep -nIE -- "$p" 2>/dev/null || true)"
  if [[ -n "$hits" ]]; then
    echo "Possible secret matching /$p/:"
    echo "$hits" | cut -c1-200
    found=1
  fi
done

for f in .env .env.local supabase/.env supabase/.temp/project-ref; do
  if git ls-files --error-unmatch "$f" >/dev/null 2>&1; then
    echo "Tracked file must not be committed: $f"; found=1
  fi
done

if [[ $found -eq 0 ]]; then echo "No secrets found."; fi
exit $found
