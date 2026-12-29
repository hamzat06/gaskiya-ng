#!/usr/bin/env bash
# The gate before a commit: lint, typecheck and API tests. Stops at the first failure with its
# exit code. Nothing is piped (a pipe's exit code is its last command's, which hid a lint
# failure on 29 Dec), so every step's own exit code decides.
#
#   scripts/check.sh                       lint + typecheck
#   scripts/check.sh test/imports ...      + those API test files (paths under apps/api)
#   scripts/check.sh all                   + the whole API suite
set -euo pipefail
cd "$(dirname "$0")/.."

step() {
  local name=$1
  shift
  echo
  echo "▶ ${name}"
  local start=$SECONDS
  if "$@"; then
    echo "✔ ${name} ($((SECONDS - start))s)"
  else
    local code=$?
    echo
    echo "✖ ${name} FAILED (exit ${code}). Fix the cause; nothing after this step ran."
    exit "${code}"
  fi
}

step "Build @gaskiya/shared" pnpm build:shared
step "Lint (all apps)" pnpm -r lint
step "Typecheck (all apps)" pnpm -r typecheck
if [[ $# -gt 0 ]]; then
  if [[ $1 == all ]]; then
    step "API tests (whole suite)" pnpm --filter @gaskiya/api exec vitest run
  else
    step "API tests: $*" pnpm --filter @gaskiya/api exec vitest run "$@"
  fi
fi
echo
echo "✔ All checks passed."
