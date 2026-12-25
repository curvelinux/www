#!/usr/bin/env python3
"""Static site generator for Curve Linux docs.

Combines language-agnostic HTML templates in templates/ with per-page JSON
locale files in locales/<lang>/ to produce static HTML in dist/.
"""

import json
import re
import shutil
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
TEMPLATES_DIR = ROOT / "templates"
PAGES_TEMPLATES_DIR = TEMPLATES_DIR / "pages"
LOCALES_DIR = ROOT / "locales"
ASSETS_DIR = ROOT / "assets"
DIST_DIR = ROOT / "dist"

SITE_BASE = "https://curve.nekoweb.org"
PAGES = [
    "index",
    "permissive",
    "core-stack",
    "architecture",
    "desktop",
    "install",
    "packages",
    "faq",
    "rosetta",
]
LANGS = ["en", "id"]
ASSETS = ["style.css", "curve-logo.svg", "packages.js"]

PLACEHOLDER_RE = re.compile(r"\{\{([A-Za-z0-9_.-]+)\}\}")


def flatten_dict(data: dict, prefix: str = "") -> dict[str, str]:
    out: dict[str, str] = {}
    for k, v in data.items():
        key = f"{prefix}.{k}" if prefix else k
        if isinstance(v, dict):
            out.update(flatten_dict(v, key))
        elif isinstance(v, str):
            out[key] = v
        else:
            raise TypeError(f"Locale key '{key}' must be a string or object, got {type(v).__name__}")
    return out


def load_json(path: Path) -> dict:
    try:
        with path.open("r", encoding="utf-8") as f:
            data = json.load(f)
    except Exception as exc:
        raise RuntimeError(f"Failed to parse {path.relative_to(ROOT)}: {exc}") from exc
    if not isinstance(data, dict):
        raise RuntimeError(f"{path.relative_to(ROOT)} must contain a JSON object")
    return data


def render_template(template_text: str, context: dict[str, str], source_label: str) -> str:
    missing: list[str] = []

    def repl(match: re.Match[str]) -> str:
        key = match.group(1)
        if key not in context:
            missing.append(key)
            return match.group(0)
        return context[key]

    rendered = PLACEHOLDER_RE.sub(repl, template_text)
    if missing:
        unique = ", ".join(sorted(set(missing)))
        raise KeyError(f"{source_label}: missing placeholder key(s): {unique}")
    return rendered


def check_key_parity(locale_maps: dict[str, dict[str, dict[str, str]]]) -> None:
    base_lang = LANGS[0]
    errors: list[str] = []
    for section, base_keys_map in locale_maps[base_lang].items():
        base_keys = set(base_keys_map.keys())
        for lang in LANGS[1:]:
            other_keys = set(locale_maps[lang][section].keys())
            missing = sorted(base_keys - other_keys)
            extra = sorted(other_keys - base_keys)
            if missing:
                errors.append(f"locales/{lang}/{section}.json missing keys: {', '.join(missing)}")
            if extra:
                errors.append(f"locales/{lang}/{section}.json unexpected keys: {', '.join(extra)}")
    if errors:
        raise RuntimeError("Locale key parity check failed:\n  " + "\n  ".join(errors))


def build_packages_scripts(pkg_i18n: dict[str, str], asset_prefix: str) -> str:
    # Escape '<' as \u003c so </script> can never break out of the inline script tag.
    serialized = json.dumps(pkg_i18n, ensure_ascii=False, indent=2).replace("<", "\\u003c")
    indented = "\n".join("    " + line if idx > 0 else line for idx, line in enumerate(serialized.splitlines()))
    return (
        f"\n  <script>\n"
        f"    window.CURVE_PKG_I18N = {indented};\n"
        f"  </script>\n"
        f'  <script src="{asset_prefix}packages.js" defer></script>'
    )


def main() -> int:
    layout_template = (TEMPLATES_DIR / "layout.html").read_text(encoding="utf-8")
    packages_head = (TEMPLATES_DIR / "packages-head.html").read_text(encoding="utf-8").rstrip("\n")
    page_templates = {
        page: (PAGES_TEMPLATES_DIR / f"{page}.html").read_text(encoding="utf-8").rstrip("\n")
        for page in PAGES
    }

    raw_locales: dict[str, dict[str, dict]] = {}
    flat_locales: dict[str, dict[str, dict[str, str]]] = {}
    for lang in LANGS:
        raw_locales[lang] = {}
        flat_locales[lang] = {}
        for section in ["common", *PAGES]:
            data = load_json(LOCALES_DIR / lang / f"{section}.json")
            raw_locales[lang][section] = data
            flat_locales[lang][section] = flatten_dict(data)

    check_key_parity(flat_locales)

    DIST_DIR.mkdir(parents=True, exist_ok=True)
    for asset in ASSETS:
        shutil.copyfile(ASSETS_DIR / asset, DIST_DIR / asset)

    active_attr = ' class="active" aria-current="page"'
    total_pages = 0

    for lang in LANGS:
        outdir = DIST_DIR if lang == "en" else DIST_DIR / lang
        outdir.mkdir(parents=True, exist_ok=True)
        common_flat = flat_locales[lang]["common"]

        for page in PAGES:
            page_flat = flat_locales[lang][page]
            content = render_template(
                page_templates[page],
                page_flat,
                f"templates/pages/{page}.html ({lang})",
            )

            if page == "index":
                alt_en_url = f"{SITE_BASE}/"
                alt_id_url = f"{SITE_BASE}/id/"
            else:
                alt_en_url = f"{SITE_BASE}/{page}.html"
                alt_id_url = f"{SITE_BASE}/id/{page}.html"

            if lang == "en":
                canonical_url = alt_en_url
                asset_prefix = ""
                lang_switch_html = (
                    '<span class="active" aria-current="true">EN</span>'
                    f'<a href="id/{page}.html" hreflang="id" lang="id">ID</a>'
                )
            else:
                canonical_url = alt_id_url
                asset_prefix = "../"
                lang_switch_html = (
                    f'<a href="../{page}.html" hreflang="en" lang="en">EN</a>'
                    '<span class="active" aria-current="true">ID</span>'
                )

            extra_head = f"\n{packages_head}" if page == "packages" else ""
            extra_scripts = (
                build_packages_scripts(raw_locales[lang]["packages"]["pkg"], asset_prefix)
                if page == "packages"
                else ""
            )

            layout_ctx = {
                **common_flat,
                "meta.title": page_flat["meta.title"],
                "meta.desc": page_flat["meta.desc"],
                "LANG": lang,
                "CANONICAL_URL": canonical_url,
                "ALT_EN_URL": alt_en_url,
                "ALT_ID_URL": alt_id_url,
                "ASSET_PREFIX": asset_prefix,
                "EXTRA_HEAD": extra_head,
                "LANG_SWITCH_HTML": lang_switch_html,
                "MAIN_CLASS": ' class="wide"' if page == "rosetta" else "",
                "CONTENT": content,
                "EXTRA_SCRIPTS": extra_scripts,
            }
            for p in PAGES:
                key = f"ACTIVE_{p.upper().replace('-', '_')}"
                layout_ctx[key] = active_attr if page == p else ""

            html = render_template(layout_template, layout_ctx, f"templates/layout.html ({lang}/{page})")
            (outdir / f"{page}.html").write_text(html, encoding="utf-8")
            total_pages += 1

    print(f"Built dist/ ({' + '.join(LANGS)}, {total_pages} HTML pages + {len(ASSETS)} assets)")
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except Exception as exc:
        print(f"build.py: {exc}", file=sys.stderr)
        raise SystemExit(1)
