#!/bin/sh
set -eu

PAGES="index permissive core-stack architecture desktop install packages faq rosetta"
FAIL=0

fail() {
  printf 'FAIL: %s\n' "$1" >&2
  FAIL=1
}

for asset in style.css curve-logo.svg packages.js; do
  [ -f "dist/$asset" ] || fail "missing dist/$asset"
done

for page in $PAGES; do
  en="dist/$page.html"
  id="dist/id/$page.html"
  [ -f "$en" ] || fail "missing $en"
  [ -f "$id" ] || fail "missing $id"

  grep -q '<html lang="en">' "$en" || fail "$en: missing lang=\"en\""
  grep -q '<html lang="id">' "$id" || fail "$id: missing lang=\"id\""
  grep -q 'href="style.css"' "$en" || fail "$en: bad style.css link"
  grep -q 'href="../style.css"' "$id" || fail "$id: bad ../style.css link"
  grep -q 'href="curve-logo.svg"' "$en" || fail "$en: bad curve-logo.svg link"
  grep -q 'href="../curve-logo.svg"' "$id" || fail "$id: bad ../curve-logo.svg link"
  grep -q "href=\"id/$page.html\"" "$en" || fail "$en: missing ID switcher link"
  grep -q "href=\"../$page.html\"" "$id" || fail "$id: missing EN switcher link"
  grep -q 'hreflang="en"' "$en" || fail "$en: missing hreflang en"
  grep -q 'hreflang="id"' "$en" || fail "$en: missing hreflang id"
  grep -q 'hreflang="en"' "$id" || fail "$id: missing hreflang en"
  grep -q 'hreflang="id"' "$id" || fail "$id: missing hreflang id"

  if [ "$page" = "packages" ]; then
    grep -q 'src="packages.js"' "$en" || fail "$en: missing packages.js"
    grep -q 'src="../packages.js"' "$id" || fail "$id: missing ../packages.js"
    grep -q 'window.CURVE_PKG_I18N' "$en" || fail "$en: missing CURVE_PKG_I18N"
    grep -q 'window.CURVE_PKG_I18N' "$id" || fail "$id: missing CURVE_PKG_I18N"
  fi
done

for f in dist/*.html dist/id/*.html dist/packages.js dist/style.css; do
  if grep -Eq 'buhflipexplode/|curve-linux/' "$f"; then
    fail "$f: contains stale buhflipexplode/ or curve-linux/ URL"
  fi
  if grep -Eq '/\.nekoweb-api/|cdn-cgi/content' "$f"; then
    fail "$f: contains injected Nekoweb/Cloudflare tag"
  fi
  if grep -q 'pkg-badge' "$f"; then
    fail "$f: contains pkg-badge class"
  fi
  if grep -q '{{' "$f"; then
    fail "$f: contains unexpanded template placeholder"
  fi
done

if command -v node >/dev/null 2>&1; then
  node --check dist/packages.js || fail "node --check dist/packages.js failed"
fi

for f in locales/en/*.json locales/id/*.json; do
  python3 -m json.tool "$f" >/dev/null || fail "invalid JSON: $f"
done

if [ "$FAIL" -ne 0 ]; then
  exit 1
fi

printf 'OK: all 18 HTML pages and 3 assets passed checks\n'
