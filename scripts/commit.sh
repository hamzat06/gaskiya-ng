#!/usr/bin/env bash
# Runs the checks, then commits what is staged. Refuses .env files and anything when a check fails.
#
#   scripts/commit.sh "message" [API test paths... | all]
set -euo pipefail
cd "$(dirname "$0")/.."
if [[ $# -lt 1 || -z $1 ]]; then
  echo "usage: scripts/commit.sh \"message\" [test paths... | all]" >&2
  exit 2
fi
message=$1
shift
if git diff --cached --quiet; then
  echo "✖ Nothing is staged." >&2
  exit 1
fi
scripts/check.sh "$@"
# The pre-commit hook checks the staged files again (and lint + typecheck); skip the repeat.
GASKIYA_CHECKED=1 git commit -m "$message"
