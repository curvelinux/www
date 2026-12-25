#!/bin/sh
set -eu

PYTHON="${PYTHON:-python3}"
exec "$PYTHON" scripts/build.py "$@"
