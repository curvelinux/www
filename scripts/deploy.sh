#!/bin/sh
set -eu

SITE_DIR="${NEKOWEB_SITE_DIR:-/curve.nekoweb.org}"
API_BASE="https://nekoweb.org/api/2"

if [ ! -d dist ] || [ ! -f dist/index.html ] || [ ! -f dist/id/index.html ]; then
  printf 'error: dist/ is not built; run make first\n' >&2
  exit 1
fi

API_KEY="${NEKOWEB_API_KEY:-}"
if [ -z "$API_KEY" ]; then
  if command -v secret-tool >/dev/null 2>&1; then
    API_KEY="$(secret-tool lookup curve-nekoweb api-key || true)"
  fi
fi
if [ -z "$API_KEY" ]; then
  printf 'error: set NEKOWEB_API_KEY or store curve-nekoweb api-key in secret-tool\n' >&2
  exit 1
fi

NEKOWEB_API_KEY="$API_KEY" SITE_DIR="$SITE_DIR" API_BASE="$API_BASE" python3 - <<'PY'
import json
import os
import sys
import urllib.error
import urllib.parse
import urllib.request

api_key = os.environ["NEKOWEB_API_KEY"]
site_dir = os.environ["SITE_DIR"].rstrip("/")
api_base = os.environ["API_BASE"].rstrip("/")
headers_base = {"Authorization": f"Bearer {api_key}"}


def api_json(method, endpoint, payload=None):
    data = None
    headers = dict(headers_base)
    if payload is not None:
        data = json.dumps(payload).encode("utf-8")
        headers["Content-Type"] = "application/json"
    req = urllib.request.Request(f"{api_base}{endpoint}", data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            return resp.status, json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        body = e.read().decode("utf-8", errors="replace")
        try:
            return e.code, json.loads(body)
        except Exception:
            return e.code, {"success": False, "error": body}


def upload_file(local_path, remote_path):
    with open(local_path, "rb") as f:
        data = f.read()
    qs = urllib.parse.urlencode({"path": remote_path, "overwrite": "true"})
    req = urllib.request.Request(
        f"{api_base}/files/content?{qs}",
        data=data,
        headers=headers_base,
        method="PUT",
    )
    try:
        with urllib.request.urlopen(req, timeout=60) as resp:
            res = json.loads(resp.read().decode("utf-8"))
            if not res.get("success"):
                raise RuntimeError(f"upload failed for {remote_path}: {res}")
    except urllib.error.HTTPError as e:
        body = e.read().decode("utf-8", errors="replace")
        raise RuntimeError(f"HTTP {e.code} uploading {remote_path}: {body}")


# Ensure /curve.nekoweb.org/id folder exists
id_dir = f"{site_dir}/id"
status, res = api_json("POST", "/files/folder", {"path": id_dir})
if status not in (200, 201, 409) and not res.get("success"):
    if res.get("code") != "exists":
        sys.stderr.write(f"error creating {id_dir}: HTTP {status} {res}\n")
        sys.exit(1)

uploaded = 0
for root, _, files in os.walk("dist"):
    rel_dir = os.path.relpath(root, "dist")
    for name in sorted(files):
        local_path = os.path.join(root, name)
        if rel_dir == ".":
            remote_path = f"{site_dir}/{name}"
        else:
            remote_path = f"{site_dir}/{rel_dir}/{name}"
        upload_file(local_path, remote_path)
        uploaded += 1
        print(f"uploaded {remote_path}")

print(f"Deploy complete: {uploaded} files uploaded to {site_dir}")
PY
