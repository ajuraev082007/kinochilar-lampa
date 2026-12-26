// ==UserScript==
// @name        Kinochilar
// @version     0.4.0
// @description Kinochilar.com uchun Lampa plagini (720p/1080p)
// ==/UserScript==

(function () {
  const WORKER_BASE = "https://rough-band-d24e.ajuraev0820.workers.dev";
  const SITE_BASE = "https://kinochilar.com";
  const IMG_BASE = "https://img.kinochilar.com";
  const $ = window.$ || window.jQuery;

  function notify(msg) {
    try {
      if (window.Lampa && Lampa.Noty && typeof Lampa.Noty.show === "function") {
        Lampa.Noty.show(msg);
      }
    } catch (_) {}
  }

  function toAbsUrl(href) {
    if (!href) return "";
    if (href.startsWith("//")) return "https:" + href;
    if (href.startsWith("http")) return href;
    if (!href.startsWith("/")) href = "/" + href;
    return SITE_BASE + href;
  }

  function toImageUrl(src) {
    if (!src) return "";
    if (src.startsWith("//")) return "https:" + src;
    if (src.startsWith("http")) return src;
    if (!src.startsWith("/")) src = "/" + src;
    if (src.startsWith("/uploads/")) return IMG_BASE + src;
    return SITE_BASE + src;
  }

  async function fetchHtml(urlOrPath) {
    const fullUrl = toAbsUrl(urlOrPath);
    const res = await fetch(`${WORKER_BASE}?url=${encodeURIComponent(fullUrl)}`);
    if (!res.ok) throw new Error("HTTP " + res.status);
    return await res.text();
  }

  function extractMp4FromHtml(html) {
    const match = html.match(/file=([^&"']+)/i);
    if (match) {
      try {
        const decoded = decodeURIComponent(match[1]);
        if (decoded.startsWith("http")) return decoded;
      } catch (_) {}
    }
    const direct = html.match(/https?:\/\/[^\s"'<>]+?\.(?:mp4|m3u8)[^\s"'<>]*/i);
    return direct ? direct[0] : null;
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

    doc.querySelectorAll('iframe[src]').forEach((f) => {
      const src = toAbsUrl(f.getAttribute("src"));
      if (src && !map.has("Player")) {
        map.set("Player", { title: "Player", url: src, mp4: null });
      }
    });

    return Array.from(map.values());
  }

  function parseList(html) {
    const doc = new DOMParser().parseFromString(html, "text/html");
    const seen = new Set();
    const items = [];

    doc.querySelectorAll('a[href*=".html"]').forEach((a) => {
      const href = toAbsUrl(a.getAttribute("href"));
      if (!href.includes("kinochilar.com/")) return;
      if (/\/(top|kino-yangiliklari|sifat|player|user|index\.php)\.html$/i.test(href)) return;
      if (/\/(kino-yangiliklari|sifat|player|user|index\.php)\b/i.test(href)) return;
      if (seen.has(href)) return;

      const img = a.querySelector("img");
      const title =
        (img && (img.getAttribute("alt") || img.getAttribute("title"))) ||
        a.getAttribute("title") ||
        a.textContent ||
        "";
      const cleanTitle = title.replace(/\s+/g, " ").trim();
      if (!cleanTitle || cleanTitle.length < 2) return;

      const rawImg = img ? (img.getAttribute("data-src") || img.getAttribute("src") || "") : "";
      const poster = toImageUrl(rawImg);
      seen.add(href);
      items.push({ title: cleanTitle, url: href, img: poster });
    });

    return items.slice(0, 40);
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
        let mp4 = q.mp4;
        if (!mp4 && q.url) {
          const subHtml = await fetchHtml(q.url);
          mp4 = extractMp4FromHtml(subHtml);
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
    const html = $ ? $("<div></div>") : document.createElement("div");
    let items = [];

    this.create = function () {
      const query = (object.search || "").trim();
      const targetUrl = query
        ? `${SITE_BASE}/?do=search&subaction=search&story=${encodeURIComponent(query)}`
        : object.url || SITE_BASE;

      fetchHtml(targetUrl)
        .then((pageHtml) => {
          items = parseList(pageHtml);
          this.build();
        })
        .catch(() => {
          if ($) html.append('<div style="padding:20px">Yuklashda xato</div>');
          this.activity.loader(false);
          this.activity.toggle();
        });

      return this.render();
    };

    this.build = function () {
      if (!$) return;
      const grid = $('<div class="kinochilar-grid" style="display:flex;flex-wrap:wrap;gap:16px;padding:16px"></div>');

      items.forEach((item) => {
        const card = $(`
          <div class="selector" style="width:180px;cursor:pointer">
            <img src="${item.img}" style="width:180px;height:260px;object-fit:cover;border-radius:8px;background:#222">
            <div style="margin-top:8px;font-size:14px">${item.title}</div>
          </div>
        `);
        card.on("hover:enter", () => openMovie(item));
        grid.append(card);
      });

      scroll.append(grid);
      html.append(scroll.render());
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

  function openKinochilarActivity() {
    if (!window.Lampa || !Lampa.Activity) return;
    Lampa.Activity.push({
      url: SITE_BASE,
      title: "Kinochilar",
      component: "kinochilar_view",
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
    item.on("hover:enter click", openKinochilarActivity);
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
        onSelect: openKinochilarActivity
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
