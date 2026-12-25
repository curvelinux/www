#!/bin/sh
set -eu

if [ -z "${NEKOWEB_API_KEY:-}" ]; then
  printf 'error: NEKOWEB_API_KEY environment variable is required for CI deploy\n' >&2
  exit 1
fi

exec sh scripts/deploy.sh
