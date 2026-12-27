// ==UserScript==
// @name        Kinochilar
// @version     0.8.9
// @description Kinochilar.com uchun Lampa plagini (custom episodes modal, poster fallback, catalog filter, quality picker)
// ==/UserScript==

(function () {
  const WORKER_BASE = "https://rough-band-d24e.ajuraev0820.workers.dev";
  const SITE_BASE = "https://kinochilar.com";
  const IMG_BASE = "https://img.kinochilar.com";
  const $ = window.$ || window.jQuery;

  const CATEGORIES = [
    { label: "Barchasi", path: "/" },
    { label: "Kinolar", path: "/tarjima-kinolar/" },
    { label: "Seriallar", path: "/tarjima-seriallar/" },
    { label: "Multfilmlar", path: "/tarjima-multfilm/" },
    { label: "Yangilari", path: "/lastnews/" },
    { label: "Top 100", path: "/top.html" },
    { label: "Kolleksiyalar", path: "/kolleksiya/" }
  ];

  const COLLECTION_FILTERS = [
    { label: "Barchasi", path: "/kolleksiya/" },
    { label: "Yangi yil", path: "/kolleksiya/yangi-yil-filmlari/" },
    { label: "Aktyorlar", path: "/kolleksiya/aktyorlar/" },
    { label: "Rejissyorlar", path: "/kolleksiya/rejissyorlar/" },
    { label: "Garry Potter", path: "/kolleksiya/garry-potter/" },
    { label: "Qasoskorlar", path: "/kolleksiya/qasoskorlar/" },
    { label: "Forsaj", path: "/kolleksiya/forsaj/" },
    { label: "O‘rgimchak odam", path: "/kolleksiya/orgimchak-odam/" }
  ];

  const PROXIES = [
    WORKER_BASE,
    "https://api.allorigins.win/raw?url=",
    "https://corsproxy.io/?"
  ];

  function notify(msg) {
    try {
      if (window.Lampa && Lampa.Noty && typeof Lampa.Noty.show === "function") {
        Lampa.Noty.show(msg);
      }
    } catch (_) {}
  }

  function toAbsUrl(href) {
    if (!href) return "";
    href = String(href).trim();
    if (/^data:/i.test(href)) return "";
    if (href.startsWith("//")) return "https:" + href;
    if (href.startsWith("http")) return href;
    if (!href.startsWith("/")) href = "/" + href;
    return SITE_BASE + href;
  }

  function stripPageSuffix(url) {
    return url
      .replace(/\/page\/\d+\/?(?=[?#]|$)/i, "/")
      .replace(/([?&])search_start=\d+/gi, "$1")
      .replace(/[?&]+$/g, "");
  }

  function buildPageUrl(baseUrl, page) {
    const p = Math.max(1, Number(page) || 1);
    const clean = stripPageSuffix(toAbsUrl(baseUrl || "/"));
    if (p === 1) return clean;

    if (clean.includes("do=search")) {
      const u = new URL(clean);
      u.searchParams.set("search_start", String(p));
      return u.toString();
    }

    if (/\.html$/i.test(clean)) {
      return `${clean}?page=${p}`;
    }

    const normalized = clean.endsWith("/") ? clean : clean + "/";
    return `${normalized}page/${p}/`;
  }

  function extractMaxPage(html, currentPage) {
    try {
      const doc = new DOMParser().parseFromString(html, "text/html");
      const nums = [...doc.querySelectorAll(".navigation a, .pagi a, .pages a, a[href*='/page/']")]
        .map((a) => Number((a.textContent || "").trim()))
        .filter((n) => Number.isFinite(n) && n > 0 && n < 5000);
      if (!nums.length) return null;
      return Math.max(Math.max(...nums), Number(currentPage) || 1);
    } catch (_) {
      return null;
    }
  }

  function toImageUrl(src) {
    if (!src) return "";
    src = String(src).trim();
    if (/^data:/i.test(src)) return "";
    if (src.startsWith("//")) return "https:" + src;
    if (src.startsWith("http")) return src;
    if (!src.startsWith("/")) src = "/" + src;
    if (src.startsWith("/uploads/")) return IMG_BASE + src;
    return SITE_BASE + src;
  }

  function proxyImageUrl(imgUrl) {
    if (!imgUrl || /^data:/i.test(imgUrl)) return "";
    return `${WORKER_BASE.replace(/\/+$/, "")}/?url=${encodeURIComponent(imgUrl)}`;
  }

  function isPlaceholderImg(v) {
    if (!v) return true;
    const s = String(v).trim();
    return (
      /^data:image/i.test(s) ||
      s.includes("blank") ||
      s.includes("spacer") ||
      s.includes("kcmx.gif") ||
      s.includes("no-poster") ||
      s.includes("noposter")
    );
  }

  function extractImgFromElement(container, linkEl) {
    const candidates = [];
    const imgs = [];
    if (container && container.querySelectorAll) imgs.push(...container.querySelectorAll("img"));
    if (linkEl && linkEl.querySelectorAll) imgs.push(...linkEl.querySelectorAll("img"));

    imgs.forEach((img) => {
      ["data-src", "data-original", "data-lazy-src", "data-echo", "data-bg", "data-cfsrc", "data-img", "src"].forEach((attr) => {
        const v = img.getAttribute(attr);
        if (v && !isPlaceholderImg(v)) candidates.push(v);
      });
      const srcset = img.getAttribute("srcset") || img.getAttribute("data-srcset");
      if (srcset) {
        const firstPart = srcset.split(",")[0].trim().split(/\s+/)[0];
        if (firstPart && !isPlaceholderImg(firstPart)) candidates.push(firstPart);
      }
    });

    const bgNodes = container && container.querySelectorAll ? [...container.querySelectorAll("[style*='background']")] : [];
    bgNodes.forEach((el) => {
      const st = el.getAttribute("style") || "";
      const m = st.match(/url\(["']?([^"')]+)["']?\)/i);
      if (m && m[1] && !isPlaceholderImg(m[1])) candidates.push(m[1]);
    });

    for (const c of candidates) {
      const abs = toImageUrl(c);
      if (abs) return abs;
    }
    return "";
  }

  function fetchGet(url, timeoutMs = 5500) {
    const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timer = setTimeout(() => { if (ctrl) ctrl.abort(); }, timeoutMs);
    return fetch(url, { cache: "no-store", signal: ctrl ? ctrl.signal : undefined })
      .then(async (res) => {
        clearTimeout(timer);
        if (!res.ok) throw new Error("HTTP " + res.status);
        return await res.text();
      })
      .catch((err) => { clearTimeout(timer); throw err; });
  }

  function xhrGet(url, timeoutMs = 5500) {
    return new Promise((resolve, reject) => {
      try {
        const xhr = new XMLHttpRequest();
        xhr.open("GET", url, true);
        xhr.timeout = timeoutMs;
        xhr.onload = () => (xhr.status >= 200 && xhr.status < 300 ? resolve(xhr.responseText) : reject(new Error("HTTP " + xhr.status)));
        xhr.onerror = () => reject(new Error("XHR error"));
        xhr.ontimeout = () => reject(new Error("XHR timeout"));
        xhr.send();
      } catch (e) { reject(e); }
    });
  }

  function lampaRequestGet(endpoint, timeoutMs = 5500) {
    return new Promise((resolve, reject) => {
      if (!window.Lampa || !Lampa.Reguest) return reject(new Error("Lampa.Reguest unavailable"));
      let done = false;
      const timer = setTimeout(() => { if (!done) { done = true; reject(new Error("timeout")); } }, timeoutMs);
      try {
        const req = new Lampa.Reguest();
        req.native(
          endpoint,
          (text) => { if (done) return; done = true; clearTimeout(timer); resolve(typeof text === "string" ? text : JSON.stringify(text)); },
          (err) => { if (done) return; done = true; clearTimeout(timer); reject(err || new Error("error")); }
        );
      } catch (e) { clearTimeout(timer); reject(e); }
    });
  }

  function buildEndpoint(base, rawUrl) {
    let cleanBase = String(base || "").trim();
    const encoded = encodeURIComponent(rawUrl);
    if (cleanBase.includes("?url=")) return cleanBase + encoded;
    if (cleanBase.endsWith("=") || cleanBase.endsWith("?")) return cleanBase + encoded;
    return `${cleanBase.replace(/\/+$/, "")}/?url=${encoded}`;
  }

  async function fetchHtml(urlOrPath, retriesPerProxy = 0) {
    const fullUrl = toAbsUrl(urlOrPath);
    let lastErr;
    for (const base of PROXIES) {
      const endpoint = buildEndpoint(base, fullUrl);
      for (let attempt = 0; attempt <= retriesPerProxy; attempt++) {
        try { return await fetchGet(endpoint, 5500); } catch (e) { lastErr = e; }
        try { return await xhrGet(endpoint, 5500); } catch (e) { lastErr = e; }
        if (attempt < retriesPerProxy) await new Promise((r) => setTimeout(r, 250 * (attempt + 1)));
      }
      try { return await lampaRequestGet(endpoint, 5500); } catch (e) { lastErr = e; }
    }
    throw lastErr || new Error("Proxy javob bermadi");
  }

  async function fetchSearchHtml(query, page = 1) {
    const form = new URLSearchParams();
    form.set("do", "search");
    form.set("subaction", "search");
    form.set("story", query);
    if (page > 1) form.set("search_start", String(page));

    const endpoint = buildEndpoint(WORKER_BASE, SITE_BASE + "/");
    try {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: form.toString(),
        cache: "no-store"
      });
      if (!res.ok) throw new Error("HTTP " + res.status);
      return await res.text();
    } catch (_) {
      const getUrl = buildPageUrl(
        `${SITE_BASE}/?do=search&subaction=search&story=${encodeURIComponent(query)}`,
        page
      );
      return await fetchHtml(getUrl, 0);
    }
  }

  async function fetchLiveSuggestions(query) {
    const q = String(query || "").trim();
    if (q.length < 2) return [];
    try {
      const html = await fetchSearchHtml(q, 1);
      return parseList(html, { isSearch: true }).slice(0, 8);
    } catch (_) {
      return [];
    }
  }

  function hasGeoBlock(html) {
    return /hududiy\s*cheklov|onlayn\s*ko['’]?rib\s*bo['’]?lmaydi|mavjud\s*emas/i.test(html || "");
  }

  function safeDecode(str) {
    let cur = String(str || "");
    for (let i = 0; i < 2; i++) {
      try {
        const next = decodeURIComponent(cur);
        if (next === cur) break;
        cur = next;
      } catch (_) {
        break;
      }
    }
    return cur;
  }

  function normalizeMediaUrl(raw) {
    if (!raw) return null;
    const cleaned = safeDecode(raw).replace(/\\\//g, "/").replace(/&amp;/g, "&").trim();
    return /^https?:\/\//i.test(cleaned) ? cleaned : null;
  }

  function extractPlayerJsQualitiesFromString(str) {
    const decoded = safeDecode(str || "");
    const m = decoded.match(/[?&]file=([^"'<>\s]+)/i);
    const rawList = m ? m[1] : decoded;
    const results = [];
    const seen = new Set();

    const parts = rawList.split(/,(?=\[|https?:\/\/)/i);
    parts.forEach((part, idx) => {
      const trimmed = part.trim();
      const labelMatch = trimmed.match(/^\[([^\]]+)\]\s*(https?:\/\/.+)$/i);
      const label = labelMatch ? labelMatch[1].trim() : `Manba ${idx + 1}`;
      const url = normalizeMediaUrl(labelMatch ? labelMatch[2] : trimmed);
      if (!url || !/\.(?:mp4|m3u8)(?:[?#]|$)/i.test(url)) return;
      if (seen.has(url)) return;
      seen.add(url);
      results.push({ title: label, mp4: url });
    });

    return results;
  }

  function extractIframeUrls(html) {
    const doc = new DOMParser().parseFromString(html, "text/html");
    const found = new Set();
    doc.querySelectorAll("iframe").forEach((f) => {
      const src = f.getAttribute("src") || f.getAttribute("data-src") || "";
      const abs = toAbsUrl(src);
      if (abs) found.add(abs);
    });
    return Array.from(found);
  }

  function extractAllMediaUrls(html) {
    const found = new Set();

    extractIframeUrls(html).forEach((ifUrl) => {
      extractPlayerJsQualitiesFromString(ifUrl).forEach((q) => found.add(q.mp4));
    });

    const regexes = [
      /[?&]file=([^&"'\s<>]+)/gi,
      /["']?(?:file|src|url|hls|mp4)["']?\s*[:=]\s*["'](https?:\\?\/\\?\/[^"'\s<>]+?\.(?:mp4|m3u8)[^"'\s<>]*)["']/gi,
      /data-(?:file|src|video)=["'](https?:\/\/[^"'\s<>]+?\.(?:mp4|m3u8)[^"'\s<>]*)["']/gi,
      /https?:\/\/[^\s"'<>]+?\.(?:mp4|m3u8)[^\s"'<>]*/gi
    ];
    regexes.forEach((re, idx) => {
      let m;
      while ((m = re.exec(html)) !== null) {
        const raw = idx === 3 ? m[0] : m[1];
        const norm = normalizeMediaUrl(raw);
        if (norm) found.add(norm);
      }
    });
    return Array.from(found);
  }

  function extractEpisodeUrls(html, pageUrl) {
    const doc = new DOMParser().parseFromString(html, "text/html");
    const map = new Map();
    doc.querySelectorAll('a[href*="/episode/"]').forEach((a) => {
      const href = toAbsUrl(a.getAttribute("href"));
      if (!href || map.has(href)) return;
      const m = href.match(/\/episode\/(\d+)\.html/i);
      const num = m ? Number(m[1]) : null;
      const rawText = (a.textContent || "").replace(/\s+/g, " ").trim();
      const label = num ? `${num}-qism` : (rawText || "Qism");
      map.set(href, { num: num || 999999, title: label, url: href });
    });

    if (!map.size && /\/episode\/\d+\.html/i.test(pageUrl)) {
      const m = pageUrl.match(/\/episode\/(\d+)\.html/i);
      const num = m ? Number(m[1]) : 1;
      map.set(pageUrl, { num, title: `${num}-qism`, url: pageUrl });
    }

    return Array.from(map.values()).sort((a, b) => a.num - b.num);
  }

  function extractYouTubeUrls(html) {
    const found = new Set();
    const re = /(?:https?:)?\/\/(?:www\.)?(?:youtube\.com\/embed\/|youtu\.be\/)([A-Za-z0-9_-]{6,})/gi;
    let m;
    while ((m = re.exec(html)) !== null) {
      found.add(`https://www.youtube.com/watch?v=${m[1]}`);
    }
    return Array.from(found);
  }

  function extractVsQualitiesFromHtml(iframeHtml, pageUrl) {
    if (!iframeHtml) return [];
    const fileMatch = iframeHtml.match(/vs\.file\s*=\s*["']([\s\S]*?)["']\s*;/i);
    if (!fileMatch || !fileMatch[1]) return [];

    const rawFile = fileMatch[1].replace(/\\\//g, "/").trim();
    const urls = rawFile
      .split(",")
      .map((u) => u.trim())
      .filter((u) => /^https?:\/\//i.test(u));

    if (!urls.length) return [];

    const qualMatch = iframeHtml.match(/vs\.qualities\s*=\s*["']([\s\S]*?)["']\s*;/i);
    const labels = qualMatch && qualMatch[1]
      ? qualMatch[1]
          .split(",")
          .map((s) => s.replace(/<[^>]*>/g, "").replace(/\\u[0-9a-fA-F]{4}/g, "").trim())
          .filter(Boolean)
      : [];

    return urls.map((mp4, idx) => {
      const fallbackLabel = (mp4.match(/(\d{3,4})\.mp4/i) || [])[1];
      const title = labels[idx] || (fallbackLabel ? `${fallbackLabel}p` : `Manba ${idx + 1}`);
      return { title, url: pageUrl, mp4 };
    });
  }

  function extractQualities(html, pageUrl) {
    const doc = new DOMParser().parseFromString(html, "text/html");
    const options = [];
    const seen = new Set();

    const iframes = extractIframeUrls(html);
    iframes.forEach((ifUrl) => {
      extractPlayerJsQualitiesFromString(ifUrl).forEach((q) => {
        const key = "mp4:" + q.mp4;
        if (seen.has(key)) return;
        seen.add(key);
        options.push({ title: q.title, url: pageUrl, mp4: q.mp4 });
      });
    });

    const mediaUrls = extractAllMediaUrls(html);
    mediaUrls.forEach((mp4, i) => {
      const key = "mp4:" + mp4;
      if (seen.has(key)) return;
      seen.add(key);
      options.push({
        title: mediaUrls.length > 1 ? `Manba ${i + 1} (MP4)` : "Avto / Asosiy (MP4)",
        url: pageUrl,
        mp4
      });
    });

    doc.querySelectorAll('a[href*="/sifat/"]').forEach((a) => {
      const href = toAbsUrl(a.getAttribute("href"));
      const m = href.match(/\/sifat\/([a-z0-9]+)\.html/i);
      const label = m ? m[1].toUpperCase() + "p" : (a.textContent || "").trim() || "Sifat";
      const key = "qual:" + href;
      if (seen.has(key)) return;
      seen.add(key);
      options.push({ title: label, url: href, mp4: null });
    });

    iframes.forEach((iframeUrl, i) => {
      if (/youtube\.com\/embed\/|youtu\.be\//i.test(iframeUrl)) return;
      if (/playerjs\.html\?file=/i.test(iframeUrl)) return;
      const key = "if:" + iframeUrl;
      if (seen.has(key)) return;
      seen.add(key);
      options.push({
        title: iframes.length > 1 ? `Pleer ${i + 1} (iframe)` : "Pleer (iframe)",
        url: iframeUrl,
        iframeOnly: true
      });
    });

    if (!hasGeoBlock(html)) {
      const ytUrls = extractYouTubeUrls(html);
      ytUrls.forEach((ytUrl, i) => {
        const key = "yt:" + ytUrl;
        if (seen.has(key)) return;
        seen.add(key);
        options.push({
          title: ytUrls.length > 1 ? `YouTube ${i + 1} (tashqi)` : "YouTube embed (tashqi)",
          url: pageUrl,
          youtubeOnly: true,
          ytUrl
        });
      });
    }

    return options;
  }

  async function resolveQualitiesWithIframeFallback(html, pageUrl) {
    const direct = extractQualities(html, pageUrl);
    const directMp4 = direct.filter((q) => q.mp4);
    if (directMp4.length) return directMp4;

    const iframes = extractIframeUrls(html).filter((u) => /\/player\/iframe\//i.test(u));
    const collected = [];
    const seen = new Set();

    for (const ifUrl of iframes) {
      try {
        const ifHtml = await fetchHtml(ifUrl, 0);
        const vsList = extractVsQualitiesFromHtml(ifHtml, pageUrl);
        for (const q of vsList) {
          if (seen.has(q.mp4)) continue;
          seen.add(q.mp4);
          collected.push(q);
        }
        if (collected.length) break;
      } catch (e) {
        console.warn("[Kinochilar] iframe fetch failed:", ifUrl, e);
      }
    }

    return collected.length ? collected : direct;
  }

  function isServiceUrl(href, title) {
    if (!href.startsWith(SITE_BASE + "/")) return true;
    if (/\/(sifat|player|user|index\.php|login|register|lostpassword|rules|mualliflarga|copyright|dmca|reklama|kontakty|o-sayte|feedback|qayta-aloqa|top-rated|yuqori-baholanganlar|saytda-reklama-joylashtirish)\b/i.test(href)) return true;
    if (/^(mualliflarga|qayta\s*aloqa|yuqori\s*baholanganlar|copyright|dmca|reklama)$/i.test(title.trim())) return true;
    return false;
  }

  function isNewsUrl(href) { return /\/kino-yangiliklari\//i.test(href); }
  function isSerialUrl(href, title) { return /\/tarjima-seriallar\/|serial|qismlar|qsimlar|mavsum/i.test(href + " " + title); }
  function isCollectionUrl(href) { return /\/kolleksiya\//i.test(href); }

  function parseList(html, options = {}) {
    const isSearch = Boolean(options.isSearch);
    const isCollectionPage = Boolean(options.isCollectionPage);
    const doc = new DOMParser().parseFromString(html, "text/html");
    const pageSeen = new Set();
    const movies = [];
    const fallbackNews = [];

    const selector = isCollectionPage
      ? 'a[href*="/kolleksiya/"], a[href*=".html"]'
      : 'a[href*=".html"]';

    doc.querySelectorAll(selector).forEach((a) => {
      const href = toAbsUrl(a.getAttribute("href") || "");
      if (!href || pageSeen.has(href)) return;
      if (isCollectionPage && href === SITE_BASE + "/kolleksiya/") return;

      const cardRoot = a.closest(".short, .movie, .film, .item, .card, article, li") || a.parentElement || a;
      const imgEl = cardRoot.querySelector("img") || a.querySelector("img");
      const title =
        (imgEl && (imgEl.getAttribute("alt") || imgEl.getAttribute("title"))) ||
        a.getAttribute("title") ||
        cardRoot.getAttribute("title") ||
        a.textContent ||
        "";
      const cleanTitle = title.replace(/\s+/g, " ").trim();
      if (!cleanTitle || cleanTitle.length < 2 || isServiceUrl(href, cleanTitle)) return;

      const poster = extractImgFromElement(cardRoot, a);
      pageSeen.add(href);

      const item = {
        title: cleanTitle,
        url: href,
        img: poster,
        isNews: isNewsUrl(href),
        isSerial: isSerialUrl(href, cleanTitle),
        isCollection: isCollectionUrl(href)
      };

      if (item.isNews) {
        if (isSearch) fallbackNews.push(item);
      } else if (!isCollectionPage && item.isCollection && !isSearch) {
        // "Barchasi" va boshqa kataloglarda kolleksiya kartochkalarini aralashtirmaymiz
      } else {
        movies.push(item);
      }
    });

    if (isSearch && movies.length === 0 && fallbackNews.length > 0) return fallbackNews;
    return movies;
  }

  function playMp4(mp4Url, title) {
    if (!mp4Url) return notify("Video havola bo‘sh");
    if (window.Lampa && Lampa.Player && typeof Lampa.Player.play === "function") {
      try {
        Lampa.Player.play({
          title: title || "Kinochilar",
          url: mp4Url
        });
      } catch (e) {
        console.error("[Kinochilar] playMp4:", e);
        notify("Pleer xatosi: " + (e && e.message ? e.message : "ochib bo‘lmadi"));
      }
    } else {
      notify("Lampa pleer topilmadi");
    }
  }

  function openExternalLink(url, label) {
    if (!url) return;
    try { if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(url).catch(() => {}); } catch (_) {}
    try { window.open(url, "_blank", "noopener,noreferrer"); } catch (_) {}
    notify(`${label || "Havola"}: ${url}`);
  }

  function pickQualityAndPlay(qualities, title, fallbackUrl, alwaysShowMenu = false) {
    const mp4Qualities = qualities.filter((q) => q.mp4);
    const list = mp4Qualities.length ? mp4Qualities : qualities;
    if (!list.length) return openExternalLink(fallbackUrl, "Pleer topilmadi");

    if (!alwaysShowMenu && (list.length === 1 || !window.Lampa || !Lampa.Select)) {
      const only = list[0];
      if (only.mp4) return playMp4(only.mp4, `${title} (${only.title})`);
      if (only.youtubeOnly) return openExternalLink(only.ytUrl || fallbackUrl, "YouTube (tashqi)");
      return openExternalLink(only.url || fallbackUrl, "Tashqi pleer");
    }

    if (!window.Lampa || !Lampa.Select) {
      const only = list[0];
      if (only.mp4) return playMp4(only.mp4, `${title} (${only.title})`);
      return openExternalLink(only.url || fallbackUrl, "Tashqi pleer");
    }

    Lampa.Select.show({
      title: `${title} — sifatni tanlang`,
      items: list.map((q) => ({ title: q.title, quality: q })),
      onSelect: (sel) => {
        const q = sel.quality;
        if (q.mp4) playMp4(q.mp4, `${title} (${q.title})`);
        else if (q.youtubeOnly) openExternalLink(q.ytUrl || fallbackUrl, "YouTube (tashqi)");
        else openExternalLink(q.url || fallbackUrl, "Tashqi pleer");
      },
      onBack: () => { try { Lampa.Controller.toggle("content"); } catch (_) {} }
    });
  }

  function openEpisodesModal(title, rows, onPick, onBack) {
    if (!$) return;
    $("#kinochilar-episodes-modal").remove();
    const modal = $(`
      <div id="kinochilar-episodes-modal" style="position:fixed;inset:0;z-index:999999;background:rgba(0,0,0,0.82);display:flex;align-items:center;justify-content:flex-end">
        <div style="width:100%;max-width:460px;height:100%;background:#181818;border-left:1px solid rgba(255,255,255,0.16);display:flex;flex-direction:column;color:#fff">
          <div style="padding:18px 20px;border-bottom:1px solid rgba(255,255,255,0.12);display:flex;align-items:center;justify-content:space-between;gap:12px">
            <div style="font-size:17px;font-weight:700;line-height:1.3">${String(title || "").replace(/</g, "&lt;")}</div>
            <div class="kc-ep-close selector" style="padding:8px 12px;border-radius:8px;background:#333;cursor:pointer;flex-shrink:0">Yopish</div>
          </div>
          <div class="kc-ep-list" style="flex:1;min-height:0;overflow-y:auto;padding:12px 16px 36px;display:flex;flex-direction:column;gap:8px;-webkit-overflow-scrolling:touch"></div>
        </div>
      </div>
    `);

    const listEl = modal.find(".kc-ep-list");
    rows.forEach((row) => {
      const btn = $(`
        <div class="selector" style="padding:13px 16px;border-radius:8px;background:#242424;cursor:pointer;font-size:15px;flex-shrink:0">
          ${String(row.title || "").replace(/</g, "&lt;")}
        </div>
      `);
      btn.on("click hover:enter", (e) => {
        if (e && typeof e.stopPropagation === "function") e.stopPropagation();
        modal.remove();
        onPick(row);
      });
      listEl.append(btn);
    });

    const closeModal = () => {
      modal.remove();
      if (typeof onBack === "function") onBack();
      else { try { Lampa.Controller.toggle("content"); } catch (_) {} }
    };
    modal.find(".kc-ep-close").on("click hover:enter", closeModal);
    modal.on("click", (e) => { if (e.target === modal[0]) closeModal(); });

    $("body").append(modal);
  }

  function showEpisodesGrouped(episodes, seriesTitle) {
    const CHUNK_SIZE = 20;
    const shortTitle = String(seriesTitle || "").split(" Barcha ")[0].slice(0, 48);

    const openEpisodeSafe = async (ep) => {
      try {
        await openEpisodeUrl(ep.url, `${shortTitle} — ${ep.title}`);
      } catch (err) {
        console.error("[Kinochilar] episode:", err);
        notify("Qism xatosi: " + (err && err.message ? err.message : "tarmoq"));
      }
    };

    if (episodes.length <= CHUNK_SIZE) {
      openEpisodesModal(
        `${shortTitle} — qismni tanlang`,
        episodes.map((ep) => ({ title: ep.title, ep })),
        (row) => openEpisodeSafe(row.ep)
      );
      return;
    }

    const chunks = [];
    for (let i = 0; i < episodes.length; i += CHUNK_SIZE) {
      const slice = episodes.slice(i, i + CHUNK_SIZE);
      const first = slice[0] && slice[0].num && slice[0].num < 999999 ? slice[0].num : i + 1;
      const last = slice[slice.length - 1] && slice[slice.length - 1].num && slice[slice.length - 1].num < 999999
        ? slice[slice.length - 1].num
        : i + slice.length;
      chunks.push({ title: `${first}–${last}-qismlar (${slice.length} ta)`, slice });
    }

    const openGroups = () => {
      openEpisodesModal(
        `${shortTitle} — qismlar guruhi`,
        chunks,
        (grp) => {
          openEpisodesModal(
            `${shortTitle} (${grp.title})`,
            grp.slice.map((ep) => ({ title: ep.title, ep })),
            (row) => openEpisodeSafe(row.ep),
            openGroups
          );
        }
      );
    };

    openGroups();
  }

  async function openEpisodeUrl(episodeUrl, seriesTitle) {
    notify("Qism yuklanmoqda: " + seriesTitle);
    const epHtml = await fetchHtml(episodeUrl, 0);
    if (hasGeoBlock(epHtml)) return notify("Bu qism hududiy cheklov sabab Lampa'da ochilmaydi");

    const qualities = await resolveQualitiesWithIframeFallback(epHtml, episodeUrl);
    if (qualities.length) return pickQualityAndPlay(qualities, seriesTitle, episodeUrl, qualities.length > 1);

    const yt = extractYouTubeUrls(epHtml)[0];
    if (yt) return openExternalLink(yt, "YouTube (tashqi)");
    openExternalLink(episodeUrl, "Epizod sahifasi");
  }

  async function openMovie(item) {
    if (!item || !item.url) return notify("Havola topilmadi");
    console.log("[Kinochilar] openMovie:", item.title, item.url);
    if (item.isCollection) {
      openKinochilarActivity("", item.url.replace(SITE_BASE, "") || "/kolleksiya/", 1);
      return;
    }

    notify("Yuklanmoqda: " + item.title);
    try {
      const html = await fetchHtml(item.url, 0);
      if (hasGeoBlock(html)) return notify("Bu film hududiy cheklov sabab Lampa'da ochilmaydi (treyler emas)");

      const episodes = extractEpisodeUrls(html, item.url);
      if (episodes.length > 1 && window.Lampa && Lampa.Select) {
        showEpisodesGrouped(episodes, item.title);
        return;
      }
      if (episodes.length === 1 && episodes[0].url !== item.url) {
        await openEpisodeUrl(episodes[0].url, `${item.title} — ${episodes[0].title}`);
        return;
      }

      const qualities = await resolveQualitiesWithIframeFallback(html, item.url);
      if (!qualities.length) {
        console.warn("[Kinochilar] Pleer topilmadi:", item.url);
        openExternalLink(item.url, "Sayt sahifasi (pleer topilmadi)");
        return;
      }
      pickQualityAndPlay(qualities, item.title, item.url, qualities.length > 1);
    } catch (err) {
      console.error("[Kinochilar] openMovie:", err);
      notify("Xato: " + (err && err.message ? err.message : "ochib bo‘lmadi"));
    }
  }

  function openKinochilarActivity(query, path, page = 1) {
    if (!window.Lampa || !Lampa.Activity) return;
    const cleanPath = stripPageSuffix(path || "/") || "/";
    const cat = CATEGORIES.find((c) => c.path === cleanPath);
    const title = query
      ? `Kinochilar: ${query} (${page}-sahifa)`
      : cat && cat.path !== "/"
        ? `Kinochilar — ${cat.label} (${page}-sahifa)`
        : `Kinochilar (${page}-sahifa)`;
    Lampa.Activity.push({
      url: toAbsUrl(cleanPath),
      title,
      component: "kinochilar_view",
      search: query || "",
      page: Number(page) || 1
    });
  }

  function openCustomSearchModal(initialQuery, onSubmit) {
    if (!$) return;
    $("#kinochilar-search-modal").remove();
    const presets = ["qora", "ishq", "qutqaruv", "vampir", "muhabbat", "qiroli"];
    const rows = ["qwertyuiop", "asdfghjkl", "zxcvbnm"];
    const modal = $(`
      <div id="kinochilar-search-modal" style="position:fixed;inset:0;z-index:999999;background:rgba(0,0,0,0.88);display:flex;align-items:center;justify-content:center;padding:16px">
        <div style="width:100%;max-width:660px;max-height:92vh;overflow-y:auto;background:#181818;border:1px solid rgba(255,255,255,0.2);border-radius:12px;padding:18px;color:#fff">
          <div style="font-size:18px;font-weight:700;margin-bottom:10px">Kino qidirish (klaviatura + takliflar)</div>
          <input id="kinochilar-modal-input" type="text" autocomplete="off" spellcheck="false"
            value="${String(initialQuery || "").replace(/"/g, "&quot;")}" placeholder="Masalan: qora..."
            style="width:100%;box-sizing:border-box;padding:12px 14px;border-radius:8px;border:1px solid rgba(255,255,255,0.35);background:#101010;color:#fff;font-size:16px;outline:none">
          <div id="kc-suggestions" style="display:flex;flex-direction:column;gap:4px;margin-top:8px;max-height:190px;overflow-y:auto"></div>
          <div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:10px">
            ${presets.map((p) => `<div class="kc-preset selector" data-q="${p}" style="padding:6px 12px;border-radius:999px;background:#2b2b2b;font-size:13px;cursor:pointer">${p}</div>`).join("")}
          </div>
          <div style="display:flex;flex-direction:column;gap:6px;margin-top:10px">
            ${rows.map((r) => `<div style="display:flex;gap:5px;justify-content:center">${r.split("").map((k) => `<div class="kc-key selector" data-k="${k}" style="width:38px;height:38px;display:flex;align-items:center;justify-content:center;border-radius:6px;background:#242424;font-size:14px;cursor:pointer">${k}</div>`).join("")}</div>`).join("")}
            <div style="display:flex;gap:6px;justify-content:center">
              <div class="kc-space selector" style="padding:0 18px;height:38px;display:flex;align-items:center;border-radius:6px;background:#242424;font-size:13px;cursor:pointer">Bo‘sh joy</div>
              <div class="kc-back selector" style="padding:0 14px;height:38px;display:flex;align-items:center;border-radius:6px;background:#3a2222;font-size:14px;cursor:pointer">⌫</div>
              <div class="kc-clear selector" style="padding:0 14px;height:38px;display:flex;align-items:center;border-radius:6px;background:#333;font-size:13px;cursor:pointer">Tozalash</div>
            </div>
          </div>
          <div style="display:flex;justify-content:flex-end;gap:10px;margin-top:16px">
            <div class="kc-cancel selector" style="padding:10px 16px;border-radius:8px;background:#333;cursor:pointer">Yopish</div>
            <div class="kc-ok selector" style="padding:10px 22px;border-radius:8px;background:#e50914;font-weight:600;cursor:pointer">Qidirish</div>
          </div>
        </div>
      </div>
    `);
    const inputEl = modal.find("#kinochilar-modal-input");
    const sugBox = modal.find("#kc-suggestions");
    let debounceTimer = null;
    const restoreController = () => { try { Lampa.Controller.toggle("content"); } catch (_) {} };
    const closeModal = () => { clearTimeout(debounceTimer); modal.remove(); restoreController(); };
    const submitValue = (val) => { const q = String(val || "").trim(); closeModal(); if (q && typeof onSubmit === "function") onSubmit(q); };
    const renderSuggestions = (list) => {
      sugBox.empty();
      if (!list || !list.length) return;
      list.forEach((it) => {
        const tag = it.isNews ? "Yangilik" : (it.isCollection ? "To‘plam" : (it.isSerial ? "Serial" : "Film"));
        const row = $(`<div class="kc-sug selector" style="padding:8px 12px;border-radius:6px;background:#232323;cursor:pointer;display:flex;justify-content:space-between;align-items:center;font-size:13px"><span>${it.title}</span><span style="opacity:0.6;font-size:11px">${tag}</span></div>`);
        row.on("click hover:enter", () => { closeModal(); openMovie(it); });
        sugBox.append(row);
      });
    };
    const scheduleSuggest = () => {
      clearTimeout(debounceTimer);
      const q = String(inputEl.val() || "").trim();
      if (q.length < 2) { sugBox.empty(); return; }
      debounceTimer = setTimeout(async () => { renderSuggestions(await fetchLiveSuggestions(q)); }, 350);
    };
    modal.find(".kc-key").on("click hover:enter", function () { inputEl.val((inputEl.val() || "") + $(this).attr("data-k")); scheduleSuggest(); });
    modal.find(".kc-space").on("click hover:enter", () => { inputEl.val((inputEl.val() || "") + " "); });
    modal.find(".kc-back").on("click hover:enter", () => { inputEl.val(String(inputEl.val() || "").slice(0, -1)); scheduleSuggest(); });
    modal.find(".kc-clear").on("click hover:enter", () => { inputEl.val(""); sugBox.empty(); });
    modal.find(".kc-cancel").on("click hover:enter", closeModal);
    modal.find(".kc-ok").on("click hover:enter", () => submitValue(inputEl.val()));
    modal.find(".kc-preset").on("click hover:enter", function () { submitValue($(this).attr("data-q")); });
    inputEl.on("keydown keyup keypress input", (e) => {
      e.stopPropagation();
      if (e.type === "keydown" && (e.key === "Enter" || e.keyCode === 13)) { e.preventDefault(); submitValue(e.target.value); }
      else if (e.type === "keydown" && (e.key === "Escape" || e.keyCode === 27)) { e.preventDefault(); closeModal(); }
      else if (e.type === "input") scheduleSuggest();
    });
    $("body").append(modal);
    setTimeout(() => { try { inputEl.get(0).focus(); } catch (_) {} scheduleSuggest(); }, 60);
  }

  function KinochilarComponent(object) {
    const scroll = new Lampa.Scroll({ mask: true, over: true });
    const html = $ ? $('<div class="kinochilar-wrap" style="height:100%;overflow:hidden;display:flex;flex-direction:column"></div>') : document.createElement("div");
    let items = [];
    let maxPage = null;
    const currentQuery = (object.search || "").trim();
    const currentUrl = stripPageSuffix(toAbsUrl(object.url || "/"));
    const currentPath = currentUrl.replace(SITE_BASE, "") || "/";
    const isCollectionPage = currentPath.startsWith("/kolleksiya");
    const currentPage = Math.max(1, Number(object.page) || 1);

    const loadContent = () => {
      if ($ && html.find) html.find(".kinochilar-body").remove();
      const body = $('<div class="kinochilar-body" style="flex:1;min-height:0;overflow-y:auto"></div>');
      html.append(body);
      const isSearch = Boolean(currentQuery);
      const req = isSearch
        ? fetchSearchHtml(currentQuery, currentPage)
        : fetchHtml(buildPageUrl(currentUrl || SITE_BASE, currentPage), 0);
      req.then((pageHtml) => {
        items = parseList(pageHtml, { isSearch, isCollectionPage });
        maxPage = extractMaxPage(pageHtml, currentPage);
        this.build(body);
      }).catch(() => {
        body.append('<div style="padding:20px">Yuklashda xato</div>');
        this.activity.loader(false);
        this.activity.toggle();
      });
    };

    this.create = function () {
      if ($) {
        const filterBarHtml = isCollectionPage
          ? `<div style="display:flex;flex-wrap:wrap;gap:6px;padding-top:4px;border-top:1px solid rgba(255,255,255,0.08)">${COLLECTION_FILTERS.map((f) => `<div class="kc-col-filter selector" data-path="${f.path}" style="padding:5px 10px;border-radius:6px;background:${currentPath === f.path ? "#1f6feb" : "#1e1e1e"};color:#fff;font-size:12px;cursor:pointer">${f.label}</div>`).join("")}</div>`
          : "";
        const bar = $(`
          <div style="display:flex;flex-direction:column;gap:8px;padding:12px 16px;background:rgba(255,255,255,0.04)">
            <div style="display:flex;gap:10px;align-items:center">
              <div class="kinochilar-search-btn selector" style="flex:1;padding:10px 14px;border-radius:8px;border:1px solid rgba(255,255,255,0.2);background:#181818;color:#fff;font-size:15px;cursor:pointer">${currentQuery ? "Qidiruv: " + currentQuery.replace(/</g, "&lt;") : "Kino qidirish (bosing)..."}</div>
              <div class="kinochilar-reset-btn selector" style="padding:10px 14px;border-radius:8px;background:#333;color:#fff;cursor:pointer">Barchasi</div>
            </div>
            <div style="display:flex;flex-wrap:wrap;gap:8px">
              ${CATEGORIES.map((c) => `<div class="kc-cat-btn selector" data-path="${c.path}" style="padding:6px 12px;border-radius:999px;background:${!currentQuery && currentPath === c.path ? "#e50914" : "#262626"};color:#fff;font-size:13px;cursor:pointer">${c.label}</div>`).join("")}
            </div>
            ${filterBarHtml}
          </div>
        `);
        bar.find(".kinochilar-search-btn").on("hover:enter click", () => openCustomSearchModal(currentQuery, (q) => openKinochilarActivity(q, "/", 1)));
        bar.find(".kinochilar-reset-btn").on("hover:enter click", () => openKinochilarActivity("", "/", 1));
        bar.find(".kc-cat-btn").on("hover:enter click", function () { openKinochilarActivity("", $(this).attr("data-path") || "/", 1); });
        bar.find(".kc-col-filter").on("hover:enter click", function () { openKinochilarActivity("", $(this).attr("data-path") || "/kolleksiya/", 1); });
        html.append(bar);
      }
      loadContent();
      return this.render();
    };

    this.build = function (body) {
      if (!$) return;
      const grid = $('<div class="kinochilar-grid" style="display:flex;flex-wrap:wrap;gap:16px;padding:16px;padding-bottom:24px"></div>');
      if (!items.length) grid.append('<div style="padding:20px">Bu sahifada film topilmadi</div>');
      items.forEach((item) => {
        const initialSrc = item.img ? proxyImageUrl(item.img) : "";
        const badge = item.isNews ? `<div style="font-size:10px;color:#f5a623;margin-top:4px">Yangilik</div>`
          : (item.isCollection ? `<div style="font-size:10px;color:#58a6ff;margin-top:4px">To‘plam</div>`
            : (item.isSerial ? `<div style="font-size:10px;color:#4ea8de;margin-top:4px">Serial</div>` : ""));
        const card = $(`
          <div class="selector" style="width:180px;cursor:pointer;flex-shrink:0">
            <div class="kc-poster" style="width:180px;height:260px;border-radius:8px;background:linear-gradient(160deg,#262626,#141414);border:1px solid rgba(255,255,255,0.08);overflow:hidden;display:flex;flex-direction:column;align-items:center;justify-content:center;color:#bbb;font-size:12px;text-align:center;padding:8px;box-sizing:border-box">
              ${initialSrc ? `<img src="${initialSrc}" referrerpolicy="no-referrer" style="width:100%;height:100%;object-fit:cover;display:block">` : `<div style="font-size:11px;opacity:0.6;margin-bottom:6px">POSTER YO‘Q</div><div>${item.title}</div>`}
            </div>
            <div style="margin-top:8px;font-size:14px;line-height:1.3">${item.title}</div>
            ${badge}
          </div>
        `);
        const imgNode = card.find("img");
        let step = 0;
        imgNode.on("error", function () {
          step += 1;
          const cur = item.img || "";
          if (step === 1 && cur) this.src = cur;
          else if (step === 2 && cur.includes("img.kinochilar.com")) {
            this.src = proxyImageUrl(cur.replace("https://img.kinochilar.com", SITE_BASE));
          } else if (step === 3 && cur.includes("img.kinochilar.com")) {
            this.src = cur.replace("https://img.kinochilar.com", SITE_BASE);
          } else {
            const box = card.find(".kc-poster").get(0);
            if (box) {
              box.innerHTML = `<div style="font-size:11px;opacity:0.6;margin-bottom:6px">POSTER YO‘Q</div><div>${item.title}</div>`;
            }
          }
        });

        let lastTap = 0;
        const triggerOpen = (e) => {
          const now = Date.now();
          if (now - lastTap < 400) return;
          lastTap = now;
          if (e && typeof e.stopPropagation === "function") e.stopPropagation();
          openMovie(item);
        };
        card.on("hover:enter", triggerOpen);
        if (card[0] && typeof card[0].addEventListener === "function") {
          card[0].addEventListener("click", triggerOpen, true);
        }
        grid.append(card);
      });
      const pageLabel = maxPage ? `${currentPage}/${maxPage}-sahifa` : `${currentPage}-sahifa`;
      const pager = $(`
        <div style="display:flex;gap:12px;align-items:center;justify-content:center;padding:12px 16px 80px">
          ${currentPage > 1 ? `<div class="kc-prev selector" style="padding:10px 18px;border-radius:8px;background:#333;color:#fff;cursor:pointer">Oldingi (${currentPage - 1})</div>` : ""}
          <div style="padding:10px 14px;color:#bbb;font-size:14px">${pageLabel} (${items.length} ta)</div>
          <div class="kc-next selector" style="padding:10px 18px;border-radius:8px;background:#e50914;color:#fff;font-weight:600;cursor:pointer">Keyingi (${currentPage + 1})</div>
        </div>
      `);
      pager.find(".kc-prev").on("hover:enter click", () => openKinochilarActivity(currentQuery, currentPath, currentPage - 1));
      pager.find(".kc-next").on("hover:enter click", () => openKinochilarActivity(currentQuery, currentPath, currentPage + 1));
      const container = $('<div></div>').append(grid).append(pager);
      try {
        if (typeof scroll.clear === "function") scroll.clear();
        scroll.append(container);
        body.empty().append(scroll.render());
        if (typeof scroll.update === "function") scroll.update();
      } catch (_) { body.empty().append(container); }
      this.activity.loader(false);
      this.activity.toggle();
    };

    this.render = () => html;
    this.start = () => {
      try {
        Lampa.Controller.add("content", {
          toggle: () => {
            Lampa.Controller.collectionSet(html);
            Lampa.Controller.collectionFocus(false, html);
          },
          back: () => Lampa.Activity.backward()
        });
        Lampa.Controller.toggle("content");
      } catch (_) {}
    };
    this.pause = () => {};
    this.stop = () => {};
    this.destroy = () => {
      $("#kinochilar-search-modal").remove();
      $("#kinochilar-episodes-modal").remove();
      try { scroll.destroy(); } catch (_) {}
      try { if ($ && html.remove) html.remove(); } catch (_) {}
    };
  }

  function addMenuFallback() {
    if (!$ || document.getElementById("kinochilar-menu-item")) return;
    const menuList = $(".menu .menu__list").first();
    if (!menuList.length) return;
    const item = $(`<li id="kinochilar-menu-item" class="menu__item selector" data-action="kinochilar"><div class="menu__ico"><svg viewBox="0 0 24 24" width="24" height="24" fill="currentColor"><path d="M4 6h16v12H4z"/></svg></div><div class="menu__text">Kinochilar</div></li>`);
    item.on("hover:enter click", () => openKinochilarActivity("", "/", 1));
    menuList.append(item);
  }

  let initialized = false;
  function initPlugin() {
    if (initialized || !window.Lampa || !Lampa.Component) return;
    try {
      initialized = true;
      Lampa.Component.add("kinochilar_view", KinochilarComponent);
      const menuPayload = {
        title: "Kinochilar",
        icon: '<svg viewBox="0 0 24 24" width="24" height="24" fill="currentColor"><path d="M4 6h16v12H4z"/></svg>',
        onSelect: () => openKinochilarActivity("", "/", 1)
      };
      if (Lampa.Menu && typeof Lampa.Menu.add === "function") Lampa.Menu.add(menuPayload);
      else if (Lampa.Menu && typeof Lampa.Menu.buttons === "function") {
        const list = Lampa.Menu.buttons();
        if (Array.isArray(list)) list.push(menuPayload);
        addMenuFallback();
      } else addMenuFallback();
    } catch (_) {
      addMenuFallback();
      notify("Kinochilar menyu zaxira rejimda");
    }
  }

  initPlugin();
  if (window.Lampa && Lampa.Listener && typeof Lampa.Listener.follow === "function") {
    Lampa.Listener.follow("app", (e) => { if (e.type === "ready") { initPlugin(); addMenuFallback(); } });
  }
  setTimeout(addMenuFallback, 1500);

  window.KinochilarPlugin = {
    fetchHtml,
    fetchSearchHtml,
    fetchLiveSuggestions,
    hasGeoBlock,
    extractPlayerJsQualitiesFromString,
    extractVsQualitiesFromHtml,
    resolveQualitiesWithIframeFallback,
    extractEpisodeUrls,
    extractQualities,
    parseList,
    open: (q, p, pg) => openKinochilarActivity(q, p, pg)
  };
})();
