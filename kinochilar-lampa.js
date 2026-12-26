// ==UserScript==
// @name        Kinochilar
// @version     0.6.4
// @description Kinochilar.com uchun Lampa plagini (720p/1080p)
// ==/UserScript==

(function () {
  const WORKER_BASE = "https://rough-band-d24e.ajuraev0820.workers.dev";
  const SITE_BASE = "https://kinochilar.com";
  const IMG_BASE = "https://img.kinochilar.com";
  const $ = window.$ || window.jQuery;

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
    href = href.trim();
    if (/^data:/i.test(href)) return "";
    if (href.startsWith("//")) return "https:" + href;
    if (href.startsWith("http")) return href;
    if (!href.startsWith("/")) href = "/" + href;
    return SITE_BASE + href;
  }

  function toImageUrl(src) {
    if (!src) return "";
    src = src.trim();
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
    const s = v.trim();
    return (
      /^data:image/i.test(s) ||
      s.includes("blank") ||
      s.includes("spacer") ||
      s.includes("kcmx.gif")
    );
  }

  function extractImgFromElement(container, linkEl) {
    const candidates = [];
    const imgs = [];
    if (container && container.querySelectorAll) {
      imgs.push(...container.querySelectorAll("img"));
    }
    if (linkEl && linkEl.querySelectorAll) {
      imgs.push(...linkEl.querySelectorAll("img"));
    }

    imgs.forEach((img) => {
      [
        "data-src",
        "data-original",
        "data-lazy-src",
        "data-echo",
        "data-bg",
        "src"
      ].forEach((attr) => {
        const v = img.getAttribute(attr);
        if (v && !isPlaceholderImg(v)) {
          candidates.push(v);
        }
      });

      const srcset = img.getAttribute("srcset");
      if (srcset) {
        const firstPart = srcset.split(",")[0].trim().split(/\s+/)[0];
        if (firstPart && !isPlaceholderImg(firstPart)) candidates.push(firstPart);
      }
    });

    const bgNodes = [];
    if (container && container.querySelectorAll) {
      bgNodes.push(...container.querySelectorAll("[style*='background']"));
    }
    bgNodes.forEach((el) => {
      const st = el.getAttribute("style") || "";
      const m = st.match(/url\(["']?([^"')]+)["']?\)/i);
      if (m && m[1] && !isPlaceholderImg(m[1])) candidates.push(m[1]);
    });

    return toImageUrl(candidates[0] || "");
  }

  function fetchGet(url, timeoutMs = 7000) {
    const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timer = setTimeout(() => {
      if (ctrl) ctrl.abort();
    }, timeoutMs);

    return fetch(url, {
      cache: "no-store",
      signal: ctrl ? ctrl.signal : undefined
    })
      .then(async (res) => {
        clearTimeout(timer);
        if (!res.ok) throw new Error("HTTP " + res.status);
        return await res.text();
      })
      .catch((err) => {
        clearTimeout(timer);
        throw err;
      });
  }

  function xhrGet(url, timeoutMs = 7000) {
    return new Promise((resolve, reject) => {
      try {
        const xhr = new XMLHttpRequest();
        xhr.open("GET", url, true);
        xhr.timeout = timeoutMs;
        xhr.onload = () => {
          if (xhr.status >= 200 && xhr.status < 300) resolve(xhr.responseText);
          else reject(new Error("HTTP " + xhr.status));
        };
        xhr.onerror = () => reject(new Error("XHR error"));
        xhr.ontimeout = () => reject(new Error("XHR timeout"));
        xhr.send();
      } catch (e) {
        reject(e);
      }
    });
  }

  function lampaRequestGet(endpoint, timeoutMs = 7000) {
    return new Promise((resolve, reject) => {
      if (!window.Lampa || !Lampa.Reguest) {
        reject(new Error("Lampa.Reguest unavailable"));
        return;
      }
      let done = false;
      const timer = setTimeout(() => {
        if (!done) {
          done = true;
          reject(new Error("Lampa.Reguest timeout"));
        }
      }, timeoutMs);

      try {
        const req = new Lampa.Reguest();
        req.native(
          endpoint,
          (text) => {
            if (done) return;
            done = true;
            clearTimeout(timer);
            resolve(typeof text === "string" ? text : JSON.stringify(text));
          },
          (err) => {
            if (done) return;
            done = true;
            clearTimeout(timer);
            reject(err || new Error("Lampa.Reguest error"));
          }
        );
      } catch (e) {
        clearTimeout(timer);
        reject(e);
      }
    });
  }

  function buildEndpoint(base, rawUrl) {
    let cleanBase = String(base || "").trim();
    const encoded = encodeURIComponent(rawUrl);

    if (cleanBase.includes("?url=")) return cleanBase + encoded;
    if (cleanBase.endsWith("=") || cleanBase.endsWith("?")) return cleanBase + encoded;
    cleanBase = cleanBase.replace(/\/+$/, "");
    return `${cleanBase}/?url=${encoded}`;
  }

  async function fetchHtml(urlOrPath, retriesPerProxy = 1) {
    const fullUrl = toAbsUrl(urlOrPath);
    let lastErr;

    for (const base of PROXIES) {
      const endpoint = buildEndpoint(base, fullUrl);

      for (let attempt = 0; attempt <= retriesPerProxy; attempt++) {
        try {
          return await fetchGet(endpoint, 7000);
        } catch (err) {
          lastErr = err;
        }

        try {
          return await xhrGet(endpoint, 7000);
        } catch (err) {
          lastErr = err;
        }

        if (attempt < retriesPerProxy) {
          await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
        }
      }

      try {
        return await lampaRequestGet(endpoint, 7000);
      } catch (err) {
        lastErr = err;
      }
    }

    throw lastErr || new Error("Barcha proxy javob bermadi");
  }

  function normalizeMediaUrl(raw) {
    if (!raw) return null;
    const cleaned = raw
      .replace(/\\\//g, "/")
      .replace(/&amp;/g, "&")
      .trim();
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
      const re = patterns[i];
      const m = html.match(re);
      if (m && m[1]) {
        const url = normalizeMediaUrl(m[1]);
        if (url) return url;
      }
      if (i === 3 && m && m[0]) {
        const url = normalizeMediaUrl(m[0]);
        if (url) return url;
      }
    }
    return null;
  }

  function extractYouTubeUrl(html) {
    const m = html.match(/https?:\/\/(?:www\.)?(?:youtube\.com\/embed\/|youtu\.be\/)([A-Za-z0-9_-]{6,})/i);
    if (!m) return null;
    return `https://www.youtube.com/watch?v=${m[1]}`;
  }

  function extractQualities(html, pageUrl) {
    const doc = new DOMParser().parseFromString(html, "text/html");
    const map = new Map();

    const directMp4 = extractMp4FromHtml(html);
    if (directMp4) {
      map.set("Avto / Asosiy", { title: "Avto / Asosiy", url: pageUrl, mp4: directMp4 });
    }

    doc.querySelectorAll('a[href*="/sifat/"]').forEach((a) => {
      const href = toAbsUrl(a.getAttribute("href"));
      const m = href.match(/\/sifat\/([a-z0-9]+)\.html/i);
      const label = m ? m[1].toUpperCase() + "p" : (a.textContent || "").trim() || "Sifat";
      if (!map.has(label)) {
        map.set(label, { title: label, url: href, mp4: null });
      }
    });

    doc.querySelectorAll("iframe[src], iframe[data-src]").forEach((f) => {
      const src = toAbsUrl(f.getAttribute("src") || f.getAttribute("data-src") || "");
      if (!src) return;
      if (/youtube\.com\/embed\/|youtu\.be\//i.test(src)) {
        const yt = extractYouTubeUrl(src) || src;
        if (!map.has("YouTube")) {
          map.set("YouTube", { title: "YouTube (tashqi)", url: yt, youtube: yt });
        }
      } else if (!map.has("Player")) {
        map.set("Player", { title: "Player", url: src, mp4: null });
      }
    });

    return Array.from(map.values());
  }

  function isNonMovieUrl(href, title) {
    if (/\/top(?:[-_]?100)?\.html$/i.test(href)) return true;
    if (/\/(top[-_]?100|top|kino-yangiliklari|sifat|player|user|index\.php|login|register|rules|serial|multfilmlar|kolleksiyalar|yangilari)\b/i.test(href)) {
      return true;
    }
    if (/^top\s*100$/i.test(title.trim())) return true;
    return false;
  }

  function parseList(html) {
    const doc = new DOMParser().parseFromString(html, "text/html");
    const seen = new Set();
    const items = [];

    doc.querySelectorAll('a[href*=".html"]').forEach((a) => {
      const href = toAbsUrl(a.getAttribute("href"));
      if (!href.includes("kinochilar.com/")) return;
      if (seen.has(href)) return;

      const cardRoot = a.closest(".short, .movie, .film, .item, .card, article, li") || a.parentElement || a;
      const imgEl = cardRoot.querySelector("img") || a.querySelector("img");
      const title =
        (imgEl && (imgEl.getAttribute("alt") || imgEl.getAttribute("title"))) ||
        a.getAttribute("title") ||
        cardRoot.getAttribute("title") ||
        a.textContent ||
        "";
      const cleanTitle = title.replace(/\s+/g, " ").trim();
      if (!cleanTitle || cleanTitle.length < 2) return;
      if (isNonMovieUrl(href, cleanTitle)) return;

      const poster = extractImgFromElement(cardRoot, a);
      seen.add(href);
      items.push({ title: cleanTitle, url: href, img: poster });
    });

    return items.slice(0, 60);
  }

  function playMp4(mp4Url, title) {
    if (window.Lampa && Lampa.Player && typeof Lampa.Player.play === "function") {
      Lampa.Player.play({
        title: title || "Kinochilar",
        url: mp4Url
      });
    } else {
      window.open(mp4Url, "_blank");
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
        if (q.youtube) {
          notify("YouTube havolasi yangi oynada ochilmoqda");
          window.open(q.youtube, "_blank");
          return;
        }
        let mp4 = q.mp4;
        if (!mp4 && q.url) {
          const subHtml = await fetchHtml(q.url);
          mp4 = extractMp4FromHtml(subHtml);
          if (!mp4) {
            const yt = extractYouTubeUrl(subHtml);
            if (yt) {
              notify("YouTube havolasi yangi oynada ochilmoqda");
              window.open(yt, "_blank");
              return;
            }
          }
        }
        if (!mp4) {
          notify("MP4 ajratilmadi");
          return;
        }
        playMp4(mp4, `${item.title} (${q.title})`);
      };

      if (qualities.length === 1 || !window.Lampa || !Lampa.Select) {
        return pickAndPlay(qualities[0]);
      }

      Lampa.Select.show({
        title: "Sifatni tanlang",
        items: qualities.map((q) => ({ title: q.title, quality: q })),
        onSelect: (selected) => pickAndPlay(selected.quality),
        onBack: () => {
          try { Lampa.Controller.toggle("content"); } catch (_) {}
        }
      });
    } catch (_) {
      notify("Kino ochishda xato");
    }
  }

  function KinochilarComponent(object) {
    const scroll = new Lampa.Scroll({ mask: true, over: true });
    const html = $ ? $('<div class="kinochilar-wrap" style="height:100%;overflow:hidden;display:flex;flex-direction:column"></div>') : document.createElement("div");
    let items = [];
    let currentQuery = (object.search || "").trim();

    const loadUrl = (targetUrl) => {
      if ($ && html.find) {
        html.find(".kinochilar-body").remove();
      }
      const body = $('<div class="kinochilar-body" style="flex:1;min-height:0;overflow-y:auto"></div>');
      html.append(body);

      fetchHtml(targetUrl)
        .then((pageHtml) => {
          items = parseList(pageHtml);
          this.build(body);
        })
        .catch(() => {
          body.append('<div style="padding:20px">Yuklashda xato</div>');
          this.activity.loader(false);
          this.activity.toggle();
        });
    };

    const runSearch = (query) => {
      currentQuery = (query || "").trim();
      const targetUrl = currentQuery
        ? `${SITE_BASE}/?do=search&subaction=search&story=${encodeURIComponent(currentQuery)}`
        : SITE_BASE;
      loadUrl(targetUrl);
    };

    this.create = function () {
      if ($) {
        const bar = $(`
          <div style="display:flex;gap:10px;padding:12px 16px;align-items:center;background:rgba(255,255,255,0.04)">
            <input class="kinochilar-search-input selector" type="text" placeholder="Kino qidirish..." value="${currentQuery.replace(/"/g, "&quot;")}"
              style="flex:1;padding:10px 14px;border-radius:8px;border:1px solid rgba(255,255,255,0.2);background:#181818;color:#fff;font-size:15px">
            <div class="kinochilar-search-btn selector" style="padding:10px 18px;border-radius:8px;background:#e50914;color:#fff;cursor:pointer;font-weight:600">Qidirish</div>
            <div class="kinochilar-reset-btn selector" style="padding:10px 14px;border-radius:8px;background:#333;color:#fff;cursor:pointer">Barchasi</div>
          </div>
        `);

        const input = bar.find(".kinochilar-search-input");
        const btn = bar.find(".kinochilar-search-btn");
        const resetBtn = bar.find(".kinochilar-reset-btn");

        const trigger = () => runSearch(input.val());
        btn.on("hover:enter click", trigger);
        resetBtn.on("hover:enter click", () => {
          input.val("");
          runSearch("");
        });
        input.on("keydown", (e) => {
          if (e.key === "Enter" || e.keyCode === 13) trigger();
        });

        html.append(bar);
      }

      const targetUrl = currentQuery
        ? `${SITE_BASE}/?do=search&subaction=search&story=${encodeURIComponent(currentQuery)}`
        : object.url || SITE_BASE;
      loadUrl(targetUrl);

      return this.render();
    };

    this.build = function (body) {
      if (!$) return;
      const grid = $('<div class="kinochilar-grid" style="display:flex;flex-wrap:wrap;gap:16px;padding:16px;padding-bottom:80px"></div>');

      if (!items.length) {
        grid.append('<div style="padding:20px">Hech narsa topilmadi</div>');
      }

      items.forEach((item) => {
        const initialSrc = item.img ? proxyImageUrl(item.img) : "";
        const card = $(`
          <div class="selector" style="width:180px;cursor:pointer;flex-shrink:0">
            <div style="width:180px;height:260px;border-radius:8px;background:#222;overflow:hidden;display:flex;align-items:center;justify-content:center;color:#aaa;font-size:12px;text-align:center;padding:8px">
              ${initialSrc ? `<img src="${initialSrc}" style="width:100%;height:100%;object-fit:cover;display:block">` : item.title}
            </div>
            <div style="margin-top:8px;font-size:14px;line-height:1.3">${item.title}</div>
          </div>
        `);

        const imgNode = card.find("img");
        let step = 0;
        imgNode.on("error", function () {
          step += 1;
          const cur = item.img || "";
          if (step === 1 && cur) {
            this.src = cur;
          } else if (step === 2 && cur.includes("img.kinochilar.com")) {
            this.src = cur.replace("https://img.kinochilar.com", SITE_BASE);
          } else {
            this.style.display = "none";
            this.parentElement.textContent = item.title;
          }
        });

        card.on("hover:enter click", () => openMovie(item));
        grid.append(card);
      });

      try {
        scroll.append(grid);
        body.append(scroll.render());
        if (typeof scroll.update === "function") scroll.update();
      } catch (_) {
        body.append(grid);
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
      try { scroll.destroy(); } catch (_) {}
      try { if ($ && html.remove) html.remove(); } catch (_) {}
    };
  }

  function openKinochilarActivity(query) {
    if (!window.Lampa || !Lampa.Activity) return;
    Lampa.Activity.push({
      url: SITE_BASE,
      title: "Kinochilar",
      component: "kinochilar_view",
      search: query || "",
      page: 1
    });
  }

  function addMenuFallback() {
    if (!$ || document.getElementById("kinochilar-menu-item")) return;
    const menuList = $(".menu .menu__list").first();
    if (!menuList.length) return;

    const item = $(`
      <li id="kinochilar-menu-item" class="menu__item selector" data-action="kinochilar">
        <div class="menu__ico">
          <svg viewBox="0 0 24 24" width="24" height="24" fill="currentColor"><path d="M4 6h16v12H4z"/></svg>
        </div>
        <div class="menu__text">Kinochilar</div>
      </li>
    `);
    item.on("hover:enter click", () => openKinochilarActivity(""));
    menuList.append(item);
  }

  let initialized = false;
  function initPlugin() {
    if (initialized) return;
    if (!window.Lampa || !Lampa.Component) return;

    try {
      initialized = true;
      Lampa.Component.add("kinochilar_view", KinochilarComponent);

      const menuPayload = {
        title: "Kinochilar",
        icon: '<svg viewBox="0 0 24 24" width="24" height="24" fill="currentColor"><path d="M4 6h16v12H4z"/></svg>',
        onSelect: () => openKinochilarActivity("")
      };

      if (Lampa.Menu && typeof Lampa.Menu.add === "function") {
        Lampa.Menu.add(menuPayload);
      } else if (Lampa.Menu && typeof Lampa.Menu.buttons === "function") {
        const list = Lampa.Menu.buttons();
        if (Array.isArray(list)) list.push(menuPayload);
        addMenuFallback();
      } else {
        addMenuFallback();
      }
    } catch (_) {
      addMenuFallback();
      notify("Kinochilar menyu zaxira rejimda");
    }
  }

  initPlugin();
  if (window.Lampa && Lampa.Listener && typeof Lampa.Listener.follow === "function") {
    Lampa.Listener.follow("app", (e) => {
      if (e.type === "ready") {
        initPlugin();
        addMenuFallback();
      }
    });
  }

  setTimeout(addMenuFallback, 1500);

  window.KinochilarPlugin = {
    fetchHtml,
    extractMp4FromHtml,
    extractQualities,
    parseList,
    open: openKinochilarActivity
  };
})();
