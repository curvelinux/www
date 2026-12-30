(function () {
  "use strict";

  var DEFAULT_I18N = {
    pageTitle: "Packages - Curve Linux",
    notFoundTitle: "Package not found - Curve Linux",
    detailTitleSuffix: " - Curve Linux Packages",
    fetchingMetadata: "Fetching live package metadata from GitLab and Hugging Face...",
    loadFailed: "Failed to load package metadata: {error}",
    metadataUnavailable: "Metadata unavailable.",
    allLicenses: "All licenses",
    allGroups: "All groups",
    cachedLocally: "Cached locally ({time})",
    liveFromSources: "Live from GitLab + HF ({time})",
    showingCount: "Showing {shown} of {total} packages",
    noMatches: "No matching packages found.",
    recipeOnly: "recipe only",
    filesCount: "{n} files",
    signed: "signed",
    pageInfo: "Page {page} of {total}",
    backToPackages: "\u2190 Back to packages",
    notFoundCount: "Package not found: {name}",
    notFoundBody: "No package named {name} was found in core or extra.",
    viewingPackage: "Viewing package: {name} ({repo})",
    noBinaryListed: "None listed in binary index (build from GitLab recipe)",
    loadingPkgbuild: "Loading PKGBUILD metadata...",
    splitBinaryPkg: "(Split binary package)",
    fetchPkgbuildFailed: "Could not fetch PKGBUILD ({error})",
    viewPkgbuild: "View PKGBUILD",
    thDescription: "Description",
    thUpstreamUrl: "Upstream URL",
    thLicense: "License",
    thGroups: "Groups",
    thArchitecture: "Architecture",
    thDepends: "Depends",
    thMakedepends: "Makedepends",
    thProvides: "Provides",
    thConflicts: "Conflicts",
    thRecipe: "Recipe",
    thSignedBinary: "Signed binary"
  };

  var I18N = Object.assign({}, DEFAULT_I18N, window.CURVE_PKG_I18N || {});

  function tr(key, vars) {
    var s = I18N[key] != null ? String(I18N[key]) : String(DEFAULT_I18N[key] || key);
    if (!vars) return s;
    return s.replace(/\{(\w+)\}/g, function (_, k) {
      return vars[k] != null ? String(vars[k]) : "";
    });
  }

  var CACHE_KEY = "curve_pkg_index_v2";
  var DETAIL_PREFIX = "curve_pkg_detail_v1:";
  var CACHE_TTL_MS = 30 * 60 * 1000;
  var PAGE_SIZE = 50;

  var URLS = {
    coreIndex: "https://gitlab.com/api/v4/projects/curvelinux%2Fcore/repository/files/index.tsv/raw?ref=main",
    extraIndex: "https://gitlab.com/api/v4/projects/curvelinux%2Fextra/repository/files/index.tsv/raw?ref=main",
    coreSums: "https://huggingface.co/datasets/curvelinux/curve-bin/resolve/main/packages/x86_64/SHA256SUMS",
    extraManifest: "https://huggingface.co/datasets/curvelinux/extra-bin/resolve/main/packages/x86_64/manifest.tsv",
    coreBinBase: "https://huggingface.co/datasets/curvelinux/curve-bin/resolve/main/packages/x86_64/",
    extraBinBase: "https://huggingface.co/datasets/curvelinux/extra-bin/resolve/main/packages/x86_64/"
  };

  var elApp = document.getElementById("pkg-app");
  if (!elApp) return;

  var elForm = document.getElementById("pkg-filter-form");
  var elQuery = document.getElementById("pkg-query");
  var elRepo = document.getElementById("pkg-repo");
  var elGroup = document.getElementById("pkg-group");
  var elLicense = document.getElementById("pkg-license");
  var elBin = document.getElementById("pkg-bin");
  var elRefresh = document.getElementById("pkg-refresh");
  var elCount = document.getElementById("pkg-count");
  var elCacheInfo = document.getElementById("pkg-cache-info");
  var elError = document.getElementById("pkg-error");
  var elDetail = document.getElementById("pkg-detail-view");
  var elList = document.getElementById("pkg-list-view");
  var elTbody = document.getElementById("pkg-tbody");
  var elPager = document.getElementById("pkg-pager");
  var elPrev = document.getElementById("pkg-prev");
  var elNext = document.getElementById("pkg-next");
  var elPageInfo = document.getElementById("pkg-page-info");

  var state = {
    packages: [],
    byName: Object.create(null),
    filtered: [],
    page: 1,
    fetchedAt: 0,
    fromCache: false,
    lastQuery: ""
  };

  function escapeHtml(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function formatBytes(n) {
    if (!n || isNaN(n)) return "";
    var units = ["B", "KiB", "MiB", "GiB"];
    var v = Number(n);
    var i = 0;
    while (v >= 1024 && i < units.length - 1) {
      v /= 1024;
      i++;
    }
    return (i === 0 ? String(Math.round(v)) : v.toFixed(1)) + " " + units[i];
  }

  function storageGet(key) {
    try {
      var raw = window.localStorage.getItem(key);
      return raw ? JSON.parse(raw) : null;
    } catch (e) {
      return null;
    }
  }

  function storageSet(key, val) {
    try {
      window.localStorage.setItem(key, JSON.stringify(val));
    } catch (e) {
      /* ignore quota or private-mode storage errors */
    }
  }

  function clearDetailCache() {
    try {
      var keys = [];
      for (var i = 0; i < window.localStorage.length; i++) {
        var k = window.localStorage.key(i);
        if (k && k.indexOf(DETAIL_PREFIX) === 0) keys.push(k);
      }
      for (var j = 0; j < keys.length; j++) {
        window.localStorage.removeItem(keys[j]);
      }
    } catch (e) {
      /* ignore */
    }
  }

  function fetchText(url) {
    return fetch(url, { mode: "cors" }).then(function (r) {
      if (!r.ok) throw new Error("HTTP " + r.status + " for " + url);
      return r.text();
    });
  }

  function parseIndexTsv(text, repo) {
    var lines = text.split(/\r?\n/);
    var out = [];
    for (var i = 1; i < lines.length; i++) {
      var line = lines[i].trim();
      if (!line) continue;
      var cols = line.split("\t");
      if (cols.length < 5) continue;
      out.push({
        name: cols[0],
        repo: repo,
        pkgver: cols[1],
        pkgrel: cols[2],
        version: cols[1] + "-" + cols[2],
        license: cols[3] || "",
        path: cols[4],
        sha256: cols[5] || "",
        groups: cols[6] ? cols[6].trim().split(/\s+/).filter(Boolean) : [],
        bins: []
      });
    }
    return out;
  }

  function parseExtraManifest(text) {
    var lines = text.split(/\r?\n/);
    var map = Object.create(null);
    for (var i = 1; i < lines.length; i++) {
      var line = lines[i].trim();
      if (!line) continue;
      var cols = line.split("\t");
      if (cols.length < 6) continue;
      map[cols[0]] = {
        pkgname: cols[0],
        version: cols[1],
        arch: cols[2],
        filename: cols[3],
        size: Number(cols[4]) || 0,
        sha256: cols[5]
      };
    }
    return map;
  }

  function parseCoreSums(text) {
    var lines = text.split(/\r?\n/);
    var map = Object.create(null);
    for (var i = 0; i < lines.length; i++) {
      var line = lines[i].trim();
      if (!line) continue;
      var m = line.match(/^([0-9a-fA-F]{64})\s+\*?(.+)$/);
      if (!m) continue;
      var sha = m[1];
      var fn = m[2].replace(/^\.\//, "");
      if (!/\.pkg\.tar\.zst$/.test(fn)) continue;
      var pm = fn.match(/^(.+)-([^-]+-[^-]+)-(x86_64|any)\.pkg\.tar\.zst$/);
      if (!pm) continue;
      map[pm[1]] = {
        pkgname: pm[1],
        version: pm[2],
        arch: pm[3],
        filename: fn,
        size: 0,
        sha256: sha
      };
    }
    return map;
  }

  function attachBinaries(pkgs, coreBins, extraBins) {
    var seenCore = Object.create(null);
    var seenExtra = Object.create(null);
    for (var i = 0; i < pkgs.length; i++) {
      var p = pkgs[i];
      var bmap = p.repo === "core" ? coreBins : extraBins;
      var seen = p.repo === "core" ? seenCore : seenExtra;
      if (bmap[p.name]) {
        p.bins.push(bmap[p.name]);
        seen[p.name] = true;
      }
    }
    var byRepoVer = Object.create(null);
    for (var j = 0; j < pkgs.length; j++) {
      var pk = pkgs[j];
      var key = pk.repo + ":" + pk.version;
      if (!byRepoVer[key]) byRepoVer[key] = [];
      byRepoVer[key].push(pk);
    }
    function attachLeftovers(bmap, seen, repo) {
      var names = Object.keys(bmap);
      for (var k = 0; k < names.length; k++) {
        var bn = names[k];
        if (seen[bn]) continue;
        var bin = bmap[bn];
        var cands = byRepoVer[repo + ":" + bin.version] || [];
        var matched = null;
        for (var c = 0; c < cands.length; c++) {
          if (bn.indexOf(cands[c].name) === 0 || cands[c].name.indexOf(bn) === 0) {
            matched = cands[c];
            break;
          }
        }
        if (matched) {
          matched.bins.push(bin);
        } else {
          pkgs.push({
            name: bn,
            repo: repo,
            pkgver: bin.version.replace(/-[^-]+$/, ""),
            pkgrel: bin.version.replace(/^.*-/, ""),
            version: bin.version,
            license: "",
            path: "",
            sha256: "",
            groups: [],
            bins: [bin]
          });
        }
      }
    }
    attachLeftovers(coreBins, seenCore, "core");
    attachLeftovers(extraBins, seenExtra, "extra");
  }

  function loadMetadata(forceRefresh) {
    elError.classList.add("pkg-hidden");
    if (!forceRefresh) {
      var cached = storageGet(CACHE_KEY);
      if (cached && cached.packages && cached.fetchedAt &&
          (Date.now() - cached.fetchedAt) < CACHE_TTL_MS) {
        state.packages = cached.packages;
        state.fetchedAt = cached.fetchedAt;
        state.fromCache = true;
        indexLoaded();
        return Promise.resolve();
      }
    } else {
      clearDetailCache();
    }

    elCount.textContent = tr("fetchingMetadata");
    elCacheInfo.textContent = "";

    return Promise.all([
      fetchText(URLS.coreIndex),
      fetchText(URLS.extraIndex),
      fetchText(URLS.coreSums).catch(function () { return ""; }),
      fetchText(URLS.extraManifest).catch(function () { return ""; })
    ]).then(function (res) {
      var corePkgs = parseIndexTsv(res[0], "core");
      var extraPkgs = parseIndexTsv(res[1], "extra");
      var coreBins = res[2] ? parseCoreSums(res[2]) : Object.create(null);
      var extraBins = res[3] ? parseExtraManifest(res[3]) : Object.create(null);
      var all = corePkgs.concat(extraPkgs);
      attachBinaries(all, coreBins, extraBins);
      all.sort(function (a, b) {
        return a.name < b.name ? -1 : (a.name > b.name ? 1 : (a.repo < b.repo ? -1 : 1));
      });
      state.packages = all;
      state.fetchedAt = Date.now();
      state.fromCache = false;
      storageSet(CACHE_KEY, { fetchedAt: state.fetchedAt, packages: all });
      indexLoaded();
    }).catch(function (err) {
      elError.textContent = tr("loadFailed", { error: err.message });
      elError.classList.remove("pkg-hidden");
      elCount.textContent = tr("metadataUnavailable");
    });
  }

  function populateLicenseFilter() {
    var prev = elLicense.value;
    var counts = Object.create(null);
    for (var i = 0; i < state.packages.length; i++) {
      var lic = state.packages[i].license;
      if (!lic) continue;
      var tokens = lic.split(/\s+(?:AND|OR)\s+/);
      for (var t = 0; t < tokens.length; t++) {
        var tok = tokens[t].replace(/[()]/g, "").trim();
        if (tok) counts[tok] = (counts[tok] || 0) + 1;
      }
    }
    var list = Object.keys(counts).sort(function (a, b) {
      return counts[b] - counts[a] || (a < b ? -1 : 1);
    });
    var opts = ['<option value="all">' + escapeHtml(tr("allLicenses")) + "</option>"];
    for (var j = 0; j < list.length; j++) {
      var l = list[j];
      opts.push('<option value="' + escapeHtml(l) + '">' + escapeHtml(l) + " (" + counts[l] + ")</option>");
    }
    elLicense.innerHTML = opts.join("");
    if (prev && counts[prev]) elLicense.value = prev;
  }

  function populateGroupFilter() {
    if (!elGroup) return;
    var prev = elGroup.value;
    var counts = Object.create(null);
    for (var i = 0; i < state.packages.length; i++) {
      var grps = state.packages[i].groups;
      if (!grps || !grps.length) continue;
      for (var g = 0; g < grps.length; g++) {
        var gn = grps[g];
        if (gn) counts[gn] = (counts[gn] || 0) + 1;
      }
    }
    var list = Object.keys(counts).sort(function (a, b) {
      return a < b ? -1 : (a > b ? 1 : 0);
    });
    var opts = ['<option value="all">' + escapeHtml(tr("allGroups")) + "</option>"];
    for (var j = 0; j < list.length; j++) {
      var nm = list[j];
      opts.push('<option value="' + escapeHtml(nm) + '">' + escapeHtml(nm) + " (" + counts[nm] + ")</option>");
    }
    elGroup.innerHTML = opts.join("");
    if (prev && counts[prev]) elGroup.value = prev;
  }

  function indexLoaded() {
    state.byName = Object.create(null);
    for (var i = 0; i < state.packages.length; i++) {
      var p = state.packages[i];
      if (!state.byName[p.name] || p.repo === "core") {
        state.byName[p.name] = p;
      }
    }
    populateGroupFilter();
    populateLicenseFilter();
    var stamp = new Date(state.fetchedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    elCacheInfo.textContent = state.fromCache
      ? tr("cachedLocally", { time: stamp })
      : tr("liveFromSources", { time: stamp });
    routeFromUrl();
  }

  function applyFilters() {
    var q = elQuery.value.trim().toLowerCase();
    var repo = elRepo.value;
    var grp = elGroup ? elGroup.value : "all";
    var lic = elLicense.value;
    var bin = elBin.value;

    var out = [];
    for (var i = 0; i < state.packages.length; i++) {
      var p = state.packages[i];
      if (repo !== "all" && p.repo !== repo) continue;
      if (grp !== "all" && (!p.groups || p.groups.indexOf(grp) === -1)) continue;
      if (bin === "bin" && (!p.bins || p.bins.length === 0)) continue;
      if (lic !== "all" && p.license.indexOf(lic) === -1) continue;
      if (q) {
        var hay = (p.name + " " + p.version + " " + p.license + " " + p.repo + " " + (p.groups ? p.groups.join(" ") : "")).toLowerCase();
        if (hay.indexOf(q) === -1) continue;
      }
      out.push(p);
    }
    state.filtered = out;
    state.page = 1;
    renderList();
  }

  function renderList() {
    elDetail.classList.add("pkg-hidden");
    elList.classList.remove("pkg-hidden");

    var total = state.filtered.length;
    var allTotal = state.packages.length;
    elCount.textContent = tr("showingCount", { shown: total, total: allTotal });

    if (total === 0) {
      elTbody.innerHTML = '<tr><td colspan="5">' + escapeHtml(tr("noMatches")) + "</td></tr>";
      elPager.classList.add("pkg-hidden");
      return;
    }

    var totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
    if (state.page > totalPages) state.page = totalPages;
    var start = (state.page - 1) * PAGE_SIZE;
    var end = Math.min(total, start + PAGE_SIZE);

    var rows = [];
    for (var i = start; i < end; i++) {
      var p = state.filtered[i];
      var binCell = tr("recipeOnly");
      if (p.bins && p.bins.length > 0) {
        var sz = p.bins[0].size ? " (" + formatBytes(p.bins[0].size) + ")" : "";
        binCell = p.bins.length > 1 ? tr("filesCount", { n: p.bins.length }) : tr("signed") + sz;
      }
      rows.push(
        "<tr>" +
          '<td><a href="?pkg=' + encodeURIComponent(p.name) + '" data-pkg="' + escapeHtml(p.name) + '">' + escapeHtml(p.name) + "</a></td>" +
          "<td>" + escapeHtml(p.repo) + "</td>" +
          "<td>" + escapeHtml(p.version) + "</td>" +
          "<td>" + escapeHtml(p.license || "-") + "</td>" +
          "<td>" + escapeHtml(binCell) + "</td>" +
        "</tr>"
      );
    }
    elTbody.innerHTML = rows.join("");

    if (totalPages > 1) {
      elPager.classList.remove("pkg-hidden");
      elPageInfo.textContent = tr("pageInfo", { page: state.page, total: totalPages });
      elPrev.disabled = state.page <= 1;
      elNext.disabled = state.page >= totalPages;
    } else {
      elPager.classList.add("pkg-hidden");
    }
  }

  function parsePkgbuild(src) {
    var meta = {};
    var vars = ["pkgname", "pkgbase", "pkgver", "pkgrel", "pkgdesc", "url", "arch", "license",
                "depends", "makedepends", "optdepends", "provides", "conflicts", "replaces", "groups"];
    for (var i = 0; i < vars.length; i++) {
      var v = vars[i];
      var re = new RegExp("^" + v + "=(?:'([^']*)'|\"([^\"]*)\"|([^\\s#]+))", "m");
      var m = src.match(re);
      if (m) {
        meta[v] = (m[1] !== undefined ? m[1] : (m[2] !== undefined ? m[2] : m[3])).trim();
      }
    }
    return meta;
  }

  function renderDepLinks(raw) {
    if (!raw) return "-";
    var toks = raw.split(/\s+/).filter(Boolean);
    var out = [];
    for (var i = 0; i < toks.length; i++) {
      var tok = toks[i];
      var base = tok.split(/[<>=]/)[0];
      if (state.byName[base]) {
        out.push('<a href="?pkg=' + encodeURIComponent(base) + '" data-pkg="' + escapeHtml(base) + '">' + escapeHtml(tok) + "</a>");
      } else {
        out.push("<span>" + escapeHtml(tok) + "</span>");
      }
    }
    return '<div class="pkg-dep-list">' + out.join("") + "</div>";
  }

  function fetchPkgbuild(pkg) {
    if (!pkg.path) return Promise.resolve(null);
    var key = DETAIL_PREFIX + pkg.repo + ":" + pkg.name + ":" + pkg.version;
    var cached = storageGet(key);
    if (cached && cached.fetchedAt && (Date.now() - cached.fetchedAt) < CACHE_TTL_MS) {
      return Promise.resolve(cached.text);
    }
    var apiUrl = "https://gitlab.com/api/v4/projects/curvelinux%2F" +
      encodeURIComponent(pkg.repo) + "/repository/files/" +
      encodeURIComponent(pkg.path) + "/raw?ref=main";
    return fetchText(apiUrl).then(function (txt) {
      storageSet(key, { fetchedAt: Date.now(), text: txt });
      return txt;
    });
  }

  function renderGroupLinks(grps) {
    if (!grps || !grps.length) return "-";
    var out = [];
    for (var i = 0; i < grps.length; i++) {
      var g = grps[i];
      if (!g) continue;
      out.push('<a href="?group=' + encodeURIComponent(g) + '" data-group="' + escapeHtml(g) + '">' + escapeHtml(g) + "</a>");
    }
    return out.length ? out.join(" ") : "-";
  }

  function renderDetail(pkgName) {
    var pkg = state.byName[pkgName];
    elList.classList.add("pkg-hidden");
    elDetail.classList.remove("pkg-hidden");

    var backHref = state.lastQuery ? ("?query=" + encodeURIComponent(state.lastQuery)) : "packages.html";
    if (!pkg) {
      document.title = tr("notFoundTitle");
      elCount.textContent = tr("notFoundCount", { name: pkgName });
      var nfMsg = escapeHtml(tr("notFoundBody", { name: "__PKGNAME__" }))
        .replace("__PKGNAME__", "<strong>" + escapeHtml(pkgName) + "</strong>");
      elDetail.innerHTML =
        '<p><a href="' + backHref + '" id="pkg-back">' + escapeHtml(tr("backToPackages")) + "</a></p>" +
        "<p>" + nfMsg + "</p>";
      bindBackLink();
      return;
    }

    document.title = pkg.name + " " + pkg.version + tr("detailTitleSuffix");
    elCount.textContent = tr("viewingPackage", { name: pkg.name, repo: pkg.repo });

    var installCmd = pkg.repo === "core" ? ("repoc -S " + pkg.name) : ("repoc-extra install " + pkg.name);
    var recipeBlobUrl = pkg.path
      ? ("https://gitlab.com/curvelinux/" + pkg.repo + "/-/blob/main/" + pkg.path)
      : ("https://gitlab.com/curvelinux/" + pkg.repo);

    var binBase = pkg.repo === "core" ? URLS.coreBinBase : URLS.extraBinBase;
    var binHtml = escapeHtml(tr("noBinaryListed"));
    if (pkg.bins && pkg.bins.length > 0) {
      var items = [];
      for (var i = 0; i < pkg.bins.length; i++) {
        var b = pkg.bins[i];
        var dl = binBase + encodeURIComponent(b.filename);
        var sig = dl + ".sig";
        items.push(
          '<div><a href="' + dl + '">' + escapeHtml(b.filename) + "</a>" +
          ' (<a href="' + sig + '">.sig</a>' +
          (b.size ? ", " + escapeHtml(formatBytes(b.size)) : "") + ")" +
          '<br><span style="color:#666666">sha256: ' + escapeHtml(b.sha256) + "</span></div>"
        );
      }
      binHtml = items.join("");
    }

    elDetail.innerHTML =
      '<p><a href="' + backHref + '" id="pkg-back">' + escapeHtml(tr("backToPackages")) + "</a></p>" +
      '<div class="pkg-detail-head">' +
        "<h2>" + escapeHtml(pkg.name) + " " + escapeHtml(pkg.version) + " (" + escapeHtml(pkg.repo) + ")</h2>" +
      "</div>" +
      '<pre class="pkg-install-cmd">' + escapeHtml(installCmd) + "</pre>" +
      '<table class="pkg-detail-table">' +
        "<tr><th>" + escapeHtml(tr("thDescription")) + '</th><td id="pd-desc">' + escapeHtml(tr("loadingPkgbuild")) + "</td></tr>" +
        "<tr><th>" + escapeHtml(tr("thUpstreamUrl")) + '</th><td id="pd-url">-</td></tr>' +
        "<tr><th>" + escapeHtml(tr("thLicense")) + '</th><td id="pd-lic">' + escapeHtml(pkg.license || "-") + "</td></tr>" +
        "<tr><th>" + escapeHtml(tr("thGroups")) + '</th><td id="pd-groups">' + renderGroupLinks(pkg.groups) + "</td></tr>" +
        "<tr><th>" + escapeHtml(tr("thArchitecture")) + '</th><td id="pd-arch">x86_64</td></tr>' +
        "<tr><th>" + escapeHtml(tr("thDepends")) + '</th><td id="pd-deps">-</td></tr>' +
        "<tr><th>" + escapeHtml(tr("thMakedepends")) + '</th><td id="pd-mdeps">-</td></tr>' +
        "<tr><th>" + escapeHtml(tr("thProvides")) + '</th><td id="pd-prov">-</td></tr>' +
        "<tr><th>" + escapeHtml(tr("thConflicts")) + '</th><td id="pd-conf">-</td></tr>' +
        "<tr><th>" + escapeHtml(tr("thRecipe")) + '</th><td><a href="' + recipeBlobUrl + '">' + escapeHtml(pkg.repo + "/" + (pkg.path || pkg.name)) + "</a>" +
          (pkg.sha256 ? '<br><span class="mono" style="color:#666666">sha256: ' + escapeHtml(pkg.sha256) + "</span>" : "") + "</td></tr>" +
        "<tr><th>" + escapeHtml(tr("thSignedBinary")) + '</th><td class="mono">' + binHtml + "</td></tr>" +
      "</table>" +
      '<div id="pd-raw" class="pkg-raw"></div>';

    bindBackLink();

    fetchPkgbuild(pkg).then(function (txt) {
      if (!txt) {
        var splitEl = document.getElementById("pd-desc");
        if (splitEl) splitEl.textContent = tr("splitBinaryPkg");
        return;
      }
      var m = parsePkgbuild(txt);
      var descEl = document.getElementById("pd-desc");
      if (!descEl) return;
      descEl.textContent = m.pkgdesc || "-";
      if (m.url) {
        document.getElementById("pd-url").innerHTML =
          '<a href="' + escapeHtml(m.url) + '" rel="noopener">' + escapeHtml(m.url) + "</a>";
      }
      if (m.license) document.getElementById("pd-lic").textContent = m.license;
      if (m.groups) {
        var gEl = document.getElementById("pd-groups");
        if (gEl) gEl.innerHTML = renderGroupLinks(m.groups.split(/\s+/).filter(Boolean));
      }
      if (m.arch) document.getElementById("pd-arch").textContent = m.arch;
      document.getElementById("pd-deps").innerHTML = renderDepLinks(m.depends);
      document.getElementById("pd-mdeps").innerHTML = renderDepLinks(m.makedepends);
      document.getElementById("pd-prov").textContent = m.provides || "-";
      document.getElementById("pd-conf").textContent = m.conflicts || "-";
      document.getElementById("pd-raw").innerHTML =
        "<details><summary>" + escapeHtml(tr("viewPkgbuild")) + "</summary><pre>" + escapeHtml(txt) + "</pre></details>";
    }).catch(function (err) {
      var descEl = document.getElementById("pd-desc");
      if (descEl) descEl.textContent = tr("fetchPkgbuildFailed", { error: err.message });
    });
  }

  function bindBackLink() {
    var back = document.getElementById("pkg-back");
    if (!back) return;
    back.addEventListener("click", function (ev) {
      ev.preventDefault();
      navigateToQuery(state.lastQuery, true);
    });
  }

  function buildUrl(params) {
    var sp = new URLSearchParams();
    if (params.pkg) {
      sp.set("pkg", params.pkg);
    } else {
      if (params.query) sp.set("query", params.query);
      if (params.repo && params.repo !== "all") sp.set("repo", params.repo);
      if (params.group && params.group !== "all") sp.set("group", params.group);
    }
    var qs = sp.toString();
    return window.location.pathname + (qs ? "?" + qs : "");
  }

  function scrollToBrowser() {
    var h = document.getElementById("package-browser");
    if (h && h.scrollIntoView) h.scrollIntoView({ behavior: "auto", block: "start" });
  }

  function navigateToPkg(name) {
    window.history.pushState({ pkg: name }, "", buildUrl({ pkg: name }));
    renderDetail(name);
    scrollToBrowser();
  }

  function navigateToQuery(q, push) {
    state.lastQuery = q || "";
    elQuery.value = state.lastQuery;
    var grp = elGroup ? elGroup.value : "all";
    var url = buildUrl({ query: state.lastQuery, repo: elRepo.value, group: grp });
    if (push) {
      window.history.pushState({ query: state.lastQuery }, "", url);
    } else {
      window.history.replaceState({ query: state.lastQuery }, "", url);
    }
    document.title = tr("pageTitle");
    applyFilters();
  }

  function routeFromUrl() {
    var sp = new URLSearchParams(window.location.search);
    var pkg = sp.get("pkg");
    var q = sp.get("query") || "";
    var repo = sp.get("repo") || "all";
    var grp = sp.get("group") || "all";
    if (repo === "core" || repo === "extra") {
      elRepo.value = repo;
    } else {
      elRepo.value = "all";
    }
    if (elGroup) {
      var hasGrp = false;
      for (var i = 0; i < elGroup.options.length; i++) {
        if (elGroup.options[i].value === grp) {
          hasGrp = true;
          break;
        }
      }
      elGroup.value = hasGrp ? grp : "all";
    }
    if (pkg) {
      renderDetail(pkg);
      scrollToBrowser();
    } else {
      state.lastQuery = q;
      elQuery.value = q;
      document.title = tr("pageTitle");
      applyFilters();
      if (q || (elGroup && elGroup.value !== "all")) scrollToBrowser();
    }
  }

  elForm.addEventListener("submit", function (ev) {
    ev.preventDefault();
    navigateToQuery(elQuery.value.trim(), false);
  });

  elQuery.addEventListener("input", function () {
    navigateToQuery(elQuery.value.trim(), false);
  });

  elRepo.addEventListener("change", function () {
    navigateToQuery(elQuery.value.trim(), false);
  });

  if (elGroup) {
    elGroup.addEventListener("change", function () {
      navigateToQuery(elQuery.value.trim(), false);
    });
  }

  elLicense.addEventListener("change", function () {
    applyFilters();
  });

  elBin.addEventListener("change", function () {
    applyFilters();
  });

  elRefresh.addEventListener("click", function () {
    loadMetadata(true);
  });

  elPrev.addEventListener("click", function () {
    if (state.page > 1) {
      state.page--;
      renderList();
    }
  });

  elNext.addEventListener("click", function () {
    var totalPages = Math.ceil(state.filtered.length / PAGE_SIZE);
    if (state.page < totalPages) {
      state.page++;
      renderList();
    }
  });

  elApp.addEventListener("click", function (ev) {
    var ag = ev.target.closest ? ev.target.closest("a[data-group]") : null;
    if (ag && !ev.metaKey && !ev.ctrlKey && !ev.shiftKey && !ev.altKey) {
      ev.preventDefault();
      if (elGroup) elGroup.value = ag.getAttribute("data-group");
      elQuery.value = "";
      navigateToQuery("", true);
      scrollToBrowser();
      return;
    }
    var a = ev.target.closest ? ev.target.closest("a[data-pkg]") : null;
    if (!a || ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey) return;
    ev.preventDefault();
    navigateToPkg(a.getAttribute("data-pkg"));
  });

  window.addEventListener("popstate", routeFromUrl);

  loadMetadata(false);
})();
