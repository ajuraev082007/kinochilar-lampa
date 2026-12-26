// ==UserScript==
// @name        Kinochilar
// @version     0.7.7
// @description Kinochilar.com uchun Lampa plagini (clean POST search, real maxPage, TV modal, YouTube notice)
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
    { label: "Kolleksiyalar", path: "/kolleksiya/" }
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
      const maxFound = Math.max(...nums);
      return Math.max(maxFound, Number(currentPage) || 1);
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
      ["data-src", "data-original", "data-lazy-src", "data-echo", "data-bg", "data-cfsrc", "src"].forEach((attr) => {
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

    return toImageUrl(candidates[0] || "");
  }

  function fetchGet(url, timeoutMs = 8000) {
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

  function xhrGet(url, timeoutMs = 8000) {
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

  function lampaRequestGet(endpoint, timeoutMs = 8000) {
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

  async function fetchHtml(urlOrPath, retriesPerProxy = 1) {
    const fullUrl = toAbsUrl(urlOrPath);
    let lastErr;
    for (const base of PROXIES) {
      const endpoint = buildEndpoint(base, fullUrl);
      for (let attempt = 0; attempt <= retriesPerProxy; attempt++) {
        try { return await fetchGet(endpoint, 8000); } catch (e) { lastErr = e; }
        try { return await xhrGet(endpoint, 8000); } catch (e) { lastErr = e; }
        if (attempt < retriesPerProxy) await new Promise((r) => setTimeout(r, 350 * (attempt + 1)));
      }
      try { return await lampaRequestGet(endpoint, 8000); } catch (e) { lastErr = e; }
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
      return await fetchHtml(getUrl);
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

  function normalizeMediaUrl(raw) {
    if (!raw) return null;
    const cleaned = raw.replace(/\\\//g, "/").replace(/&amp;/g, "&").trim();
    try {
      const decoded = decodeURIComponent(cleaned);
      if (/^https?:\/\//i.test(decoded)) return decoded;
    } catch (_) {}
    return /^https?:\/\//i.test(cleaned) ? cleaned : null;
  }

  function extractMp4FromHtml(html) {
    const patterns = [
      /file=([^&"'\s<>]+)/i,
      /["']?(?:file|src|url|hls|mp4)["']?\s*[:=]\s*["'](https?:\\?\/\\?\/[^"'\s<>]+?\.(?:mp4|m3u8)[^"'\s<>]*)["']/i,
      /data-(?:file|src|video)=["'](https?:\/\/[^"'\s<>]+?\.(?:mp4|m3u8)[^"'\s<>]*)["']/i,
      /https?:\/\/[^\s"'<>]+?\.(?:mp4|m3u8)[^\s"'<>]*/i
    ];
    for (let i = 0; i < patterns.length; i++) {
      const m = html.match(patterns[i]);
      const raw = i === 3 ? m && m[0] : m && m[1];
      const url = normalizeMediaUrl(raw);
      if (url) return url;
    }
    return null;
  }

  function extractYouTubeEmbed(html) {
    const m = html.match(/(?:https?:)?\/\/(?:www\.)?(?:youtube\.com\/embed\/|youtu\.be\/)([A-Za-z0-9_-]{6,})/i);
    return m ? `https://www.youtube.com/watch?v=${m[1]}` : null;
  }

  function hasOnlyYouTube(html) {
    return /youtube\.com\/embed\/|youtu\.be\//i.test(html);
  }

  function hasIframePlayer(html) {
    return /<iframe[^>]+src=/i.test(html);
  }

  function extractQualities(html, pageUrl) {
    const doc = new DOMParser().parseFromString(html, "text/html");
    const map = new Map();

    const directMp4 = extractMp4FromHtml(html);
    if (directMp4) map.set("Avto / Asosiy", { title: "Avto / Asosiy", url: pageUrl, mp4: directMp4 });

    doc.querySelectorAll('a[href*="/sifat/"]').forEach((a) => {
      const href = toAbsUrl(a.getAttribute("href"));
      const m = href.match(/\/sifat\/([a-z0-9]+)\.html/i);
      const label = m ? m[1].toUpperCase() + "p" : (a.textContent || "").trim() || "Sifat";
      if (!map.has(label)) map.set(label, { title: label, url: href, mp4: null });
    });

    if (!map.size && hasOnlyYouTube(html)) {
      const ytUrl = extractYouTubeEmbed(html);
      map.set("YouTube", { title: "Faqat YouTube (pleerda ochilmaydi)", url: pageUrl, youtubeOnly: true, ytUrl });
    } else if (!map.size && hasIframePlayer(html)) {
      map.set("Iframe", { title: "Tashqi pleer (MP4 topilmadi)", url: pageUrl, iframeOnly: true });
    }
    return Array.from(map.values());
  }

  function isServiceUrl(href, title) {
    if (!href.startsWith(SITE_BASE + "/")) return true;
    if (/\/top(?:[-_]?100)?\.html$/i.test(href)) return true;
    if (/\/(sifat|player|user|index\.php|login|register|lostpassword|rules|mualliflarga|copyright|dmca|reklama|kontakty|o-sayte|feedback|qayta-aloqa|top-rated|yuqori-baholanganlar|saytda-reklama-joylashtirish)\b/i.test(href)) return true;
    if (/^(top\s*100|mualliflarga|qayta\s*aloqa|yuqori\s*baholanganlar|copyright|dmca|reklama)$/i.test(title.trim())) return true;
    return false;
  }

  function isNewsUrl(href) {
    return /\/kino-yangiliklari\//i.test(href);
  }

  function parseList(html, options = {}) {
    const isSearch = Boolean(options.isSearch);
    const doc = new DOMParser().parseFromString(html, "text/html");
    const pageSeen = new Set();
    const movies = [];
    const fallbackNews = [];

    doc.querySelectorAll('a[href*=".html"]').forEach((a) => {
      const rawHref = a.getAttribute("href") || "";
      const href = toAbsUrl(rawHref);
      if (!href || pageSeen.has(href)) return;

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

      const item = { title: cleanTitle, url: href, img: poster, isNews: isNewsUrl(href) };
      if (item.isNews) {
        if (isSearch) fallbackNews.push(item);
      } else {
        movies.push(item);
      }
    });

    if (isSearch && movies.length === 0 && fallbackNews.length > 0) {
      return fallbackNews;
    }
    return movies;
  }

  function playMp4(mp4Url, title) {
    if (window.Lampa && Lampa.Player && typeof Lampa.Player.play === "function") {
      Lampa.Player.play({ title: title || "Kinochilar", url: mp4Url });
    } else {
      notify("Lampa pleer topilmadi");
    }
  }

  async function openMovie(item) {
    try {
      const html = await fetchHtml(item.url);
      const qualities = extractQualities(html, item.url);
      if (!qualities.length) {
        notify("Video havolasi topilmadi");
        return;
      }

      const pickAndPlay = async (q) => {
        if (q.youtubeOnly) {
          notify(q.ytUrl ? `Faqat YouTube embed (MP4 yo‘q): ${q.ytUrl}` : "Faqat YouTube embed (MP4 yo‘q)");
          return;
        }
        if (q.iframeOnly) {
          notify("Tashqi iframe pleer (to‘g‘ridan-to‘g‘ri MP4 yo‘q)");
          return;
        }
        let mp4 = q.mp4;
        if (!mp4 && q.url) {
          const subHtml = await fetchHtml(q.url);
          mp4 = extractMp4FromHtml(subHtml);
          if (!mp4 && hasOnlyYouTube(subHtml)) {
            const ytUrl = extractYouTubeEmbed(subHtml);
            notify(ytUrl ? `Faqat YouTube embed (MP4 yo‘q): ${ytUrl}` : "Faqat YouTube embed (MP4 yo‘q)");
            return;
          }
        }
        if (!mp4) {
          notify("MP4 ajratilmadi");
          return;
        }
        playMp4(mp4, `${item.title} (${q.title})`);
      };

      if (qualities.length === 1 || !window.Lampa || !Lampa.Select) return pickAndPlay(qualities[0]);

      Lampa.Select.show({
        title: "Sifatni tanlang",
        items: qualities.map((q) => ({ title: q.title, quality: q })),
        onSelect: (selected) => pickAndPlay(selected.quality),
        onBack: () => { try { Lampa.Controller.toggle("content"); } catch (_) {} }
      });
    } catch (_) {
      notify("Kino ochishda xato");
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
            ${rows.map((r) => `
              <div style="display:flex;gap:5px;justify-content:center">
                ${r.split("").map((k) => `<div class="kc-key selector" data-k="${k}" style="width:38px;height:38px;display:flex;align-items:center;justify-content:center;border-radius:6px;background:#242424;font-size:14px;cursor:pointer">${k}</div>`).join("")}
              </div>
            `).join("")}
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

    const restoreController = () => {
      try { Lampa.Controller.toggle("content"); } catch (_) {}
    };
    const closeModal = () => {
      clearTimeout(debounceTimer);
      modal.remove();
      restoreController();
    };
    const submitValue = (val) => {
      const q = String(val || "").trim();
      clearTimeout(debounceTimer);
      modal.remove();
      restoreController();
      if (q && typeof onSubmit === "function") onSubmit(q);
    };

    const renderSuggestions = (list) => {
      sugBox.empty();
      if (!list || !list.length) return;
      list.forEach((it) => {
        const row = $(`
          <div class="kc-sug selector" style="padding:8px 12px;border-radius:6px;background:#232323;cursor:pointer;display:flex;justify-content:space-between;align-items:center;font-size:13px">
            <span>${it.title}</span>
            <span style="opacity:0.6;font-size:11px">${it.isNews ? "Yangilik" : "Film"}</span>
          </div>
        `);
        row.on("click hover:enter", () => {
          clearTimeout(debounceTimer);
          modal.remove();
          restoreController();
          openMovie(it);
        });
        sugBox.append(row);
      });
    };

    const scheduleSuggest = () => {
      clearTimeout(debounceTimer);
      const q = String(inputEl.val() || "").trim();
      if (q.length < 2) { sugBox.empty(); return; }
      debounceTimer = setTimeout(async () => {
        const list = await fetchLiveSuggestions(q);
        renderSuggestions(list);
      }, 350);
    };

    modal.find(".kc-key").on("click hover:enter", function () {
      inputEl.val((inputEl.val() || "") + $(this).attr("data-k"));
      scheduleSuggest();
    });
    modal.find(".kc-space").on("click hover:enter", () => { inputEl.val((inputEl.val() || "") + " "); });
    modal.find(".kc-back").on("click hover:enter", () => {
      inputEl.val(String(inputEl.val() || "").slice(0, -1));
      scheduleSuggest();
    });
    modal.find(".kc-clear").on("click hover:enter", () => { inputEl.val(""); sugBox.empty(); });
    modal.find(".kc-cancel").on("click hover:enter", closeModal);
    modal.find(".kc-ok").on("click hover:enter", () => submitValue(inputEl.val()));
    modal.find(".kc-preset").on("click hover:enter", function () {
      submitValue($(this).attr("data-q"));
    });

    inputEl.on("keydown keyup keypress input", (e) => {
      e.stopPropagation();
      if (e.type === "keydown" && (e.key === "Enter" || e.keyCode === 13)) {
        e.preventDefault();
        submitValue(e.target.value);
      } else if (e.type === "keydown" && (e.key === "Escape" || e.keyCode === 27)) {
        e.preventDefault();
        closeModal();
      } else if (e.type === "input") {
        scheduleSuggest();
      }
    });

    $("body").append(modal);
    setTimeout(() => {
      try {
        const domInput = inputEl.get(0);
        if (domInput) domInput.focus();
      } catch (_) {}
      scheduleSuggest();
    }, 60);
  }

  function KinochilarComponent(object) {
    const scroll = new Lampa.Scroll({ mask: true, over: true });
    const html = $ ? $('<div class="kinochilar-wrap" style="height:100%;overflow:hidden;display:flex;flex-direction:column"></div>') : document.createElement("div");
    let items = [];
    let maxPage = null;
    const currentQuery = (object.search || "").trim();
    const currentUrl = stripPageSuffix(toAbsUrl(object.url || "/"));
    const currentPath = currentUrl.replace(SITE_BASE, "") || "/";
    const currentPage = Math.max(1, Number(object.page) || 1);

    const loadContent = () => {
      if ($ && html.find) html.find(".kinochilar-body").remove();
      const body = $('<div class="kinochilar-body" style="flex:1;min-height:0;overflow-y:auto"></div>');
      html.append(body);

      const isSearch = Boolean(currentQuery);
      const req = isSearch
        ? fetchSearchHtml(currentQuery, currentPage)
        : fetchHtml(buildPageUrl(currentUrl || SITE_BASE, currentPage));

      req
        .then((pageHtml) => {
          items = parseList(pageHtml, { isSearch });
          maxPage = extractMaxPage(pageHtml, currentPage);
          this.build(body);
        })
        .catch(() => {
          body.append('<div style="padding:20px">Yuklashda xato</div>');
          this.activity.loader(false);
          this.activity.toggle();
        });
    };

    this.create = function () {
      if ($) {
        const bar = $(`
          <div style="display:flex;flex-direction:column;gap:8px;padding:12px 16px;background:rgba(255,255,255,0.04)">
            <div style="display:flex;gap:10px;align-items:center">
              <div class="kinochilar-search-btn selector" style="flex:1;padding:10px 14px;border-radius:8px;border:1px solid rgba(255,255,255,0.2);background:#181818;color:#fff;font-size:15px;cursor:pointer">
                ${currentQuery ? "Qidiruv: " + currentQuery.replace(/</g, "&lt;") : "Kino qidirish (bosing)..."}
              </div>
              <div class="kinochilar-reset-btn selector" style="padding:10px 14px;border-radius:8px;background:#333;color:#fff;cursor:pointer">Barchasi</div>
            </div>
            <div style="display:flex;flex-wrap:wrap;gap:8px">
              ${CATEGORIES.map((c) => {
                const active = !currentQuery && currentPath === c.path;
                return `<div class="kc-cat-btn selector" data-path="${c.path}" style="padding:6px 12px;border-radius:999px;background:${active ? "#e50914" : "#262626"};color:#fff;font-size:13px;cursor:pointer">${c.label}</div>`;
              }).join("")}
            </div>
          </div>
        `);

        bar.find(".kinochilar-search-btn").on("hover:enter click", () => {
          openCustomSearchModal(currentQuery, (q) => openKinochilarActivity(q, "/", 1));
        });
        bar.find(".kinochilar-reset-btn").on("hover:enter click", () => {
          openKinochilarActivity("", "/", 1);
        });
        bar.find(".kc-cat-btn").on("hover:enter click", function () {
          openKinochilarActivity("", $(this).attr("data-path") || "/", 1);
        });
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
        const badge = item.isNews ? `<div style="font-size:10px;color:#f5a623;margin-top:4px">Yangilik</div>` : "";
        const card = $(`
          <div class="selector" style="width:180px;cursor:pointer;flex-shrink:0">
            <div style="width:180px;height:260px;border-radius:8px;background:linear-gradient(160deg,#262626,#141414);border:1px solid rgba(255,255,255,0.08);overflow:hidden;display:flex;flex-direction:column;align-items:center;justify-content:center;color:#bbb;font-size:12px;text-align:center;padding:8px;box-sizing:border-box">
              ${initialSrc ? `<img src="${initialSrc}" loading="lazy" style="width:100%;height:100%;object-fit:cover;display:block">` : `<div style="font-size:11px;opacity:0.6;margin-bottom:6px">POSTER YO‘Q</div><div>${item.title}</div>`}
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
          else if (step === 2 && cur.includes("img.kinochilar.com")) this.src = cur.replace("https://img.kinochilar.com", SITE_BASE);
          else {
            this.style.display = "none";
            this.parentElement.innerHTML = `<div style="font-size:11px;opacity:0.6;margin-bottom:6px">POSTER YO‘Q</div><div>${item.title}</div>`;
          }
        });

        card.on("hover:enter click", () => openMovie(item));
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

      pager.find(".kc-prev").on("hover:enter click", () => {
        openKinochilarActivity(currentQuery, currentPath, currentPage - 1);
      });
      pager.find(".kc-next").on("hover:enter click", () => {
        openKinochilarActivity(currentQuery, currentPath, currentPage + 1);
      });

      const container = $('<div></div>').append(grid).append(pager);

      try {
        scroll.append(container);
        body.append(scroll.render());
        if (typeof scroll.update === "function") scroll.update();
      } catch (_) {
        body.append(container);
      }

      this.activity.loader(false);
      this.activity.toggle();
    };

    this.render = () => html;
    this.start = () => {
      try {
        Lampa.Controller.add("content", {
          toggle: () => Lampa.Controller.collectionSet(html),
          back: () => Lampa.Activity.backward()
        });
        Lampa.Controller.toggle("content");
      } catch (_) {}
    };
    this.pause = () => {};
    this.stop = () => {};
    this.destroy = () => {
      $("#kinochilar-search-modal").remove();
      try { scroll.destroy(); } catch (_) {}
      try { if ($ && html.remove) html.remove(); } catch (_) {}
    };
  }

  function addMenuFallback() {
    if (!$ || document.getElementById("kinochilar-menu-item")) return;
    const menuList = $(".menu .menu__list").first();
    if (!menuList.length) return;
    const item = $(`
      <li id="kinochilar-menu-item" class="menu__item selector" data-action="kinochilar">
        <div class="menu__ico"><svg viewBox="0 0 24 24" width="24" height="24" fill="currentColor"><path d="M4 6h16v12H4z"/></svg></div>
        <div class="menu__text">Kinochilar</div>
      </li>
    `);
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
    extractMp4FromHtml,
    extractQualities,
    parseList,
    open: (q, p, pg) => openKinochilarActivity(q, p, pg)
  };
})();
