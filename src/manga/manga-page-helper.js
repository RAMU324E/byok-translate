/**
 * ============================================================================
 * BYOK Translate — 漫画页面智能发现、自定义站点规则、右键定位与加载层助手
 * 文件路径: src-clean/byok/manga-page-helper.js
 * 运行环境: Content Script (document_start, 注入在 content_main.js 之前)
 * ============================================================================
 *
 * 【核心职责】
 * 1. 智能章节图片发现（discoverMangaImagesSmart / isAutoDetectedMangaPage），免配置识别未知漫画站；
 * 2. 自定义漫画站点规则匹配（支持 * 通配符、路径匹配及 ! / - 排除规则）；
 * 3. 捕获阶段右键图片追踪与健壮目标定位（支持相对路径、data-src、srcset 与已译 .imt-img 还原）；
 * 4. 视口实时跟随的 fixed 加载层（彻底避免长条漫、overflow:hidden 或嵌套滚动容器吞掉加载转圈）；
 * 5. 屏蔽第三方推广横幅干扰。
 */
(function (global) {
  "use strict";

  // 扩展热重载后旧标签页内遗留回调触发的 Extension context invalidated 静默止血，避免刷屏扩展错误页
  if (typeof global.addEventListener === "function") {
    const isCtxInvalid = (val) => {
      const msg = typeof val === "string" ? val : val?.message || String(val || "");
      return /Extension context invalidated/i.test(msg);
    };
    global.addEventListener(
      "error",
      (ev) => {
        if (isCtxInvalid(ev?.message) || isCtxInvalid(ev?.error)) {
          ev.preventDefault();
          ev.stopImmediatePropagation?.();
        }
      },
      true
    );
    global.addEventListener(
      "unhandledrejection",
      (ev) => {
        if (isCtxInvalid(ev?.reason)) {
          ev.preventDefault();
          ev.stopImmediatePropagation?.();
        }
      },
      true
    );
  }

  const BAD_CONTAINER_RE =
    /(?:^|[-_\s])(ad|ads|adverts?|banners?|sponsors?|sponsored|promos?|popups?|modals?|recommend(?:ed|ations?|s)?|related|comments?|replies|disqus|giscus|avatars?|logos?|sidebars?|footers?|headers?|navs?|navbars?|menus?|thumbs?|thumbnails?|widgets?|popular|trending|similar|rankings?|synopsis|(?:hero|featured|spotlight)[-_](?:slider|banner|carousel|section)|(?:also|you[-_]may|may|more)[-_]like|(?:chapters?|episodes?)[-_]list|(?:manga|comic|book|series|title)[-_]info)(?:$|[-_\s\d])/i;
  const BAD_CONTAINER_CAMEL_RE =
    /(?:^|[-_\s])(adverts?|banners?|sponsors?|sponsored|promos?|popups?|modals?|recommend(?:ed|ations?|s)?|related|comments?|replies|disqus|giscus|avatars?|logos?|sidebars?|footers?|headers?|navs?|navbars?|menus?|thumbs?|thumbnails?|widgets?|popular|trending|similar|rankings?|synopsis|(?:hero|featured|spotlight)[-_](?:slider|banner|carousel|section)|(?:also|you[-_]may|may|more)[-_]like|(?:chapters?|episodes?)[-_]list|(?:manga|comic|book|series|title)[-_]info)(?:$|[-_\s\d])/i;
  const LAYOUT_WRAPPER_TOKEN_RE =
    /^(?:(?:has|with|no|page|main|site|app|layout)[-_](?:sidebar|header|footer|nav|menu)|(?:sidebar|header|footer|nav|menu)[-_](?:container|layout|wrapper|grid|page|shell|frame))$/i;
  const SAFE_WRAPPER_TOKEN_RE =
    /^(?:has[-_]post[-_]thumbnail|comments?[-_](?:open|closed)|no[-_]ads?|header[-_]hidden|menu[-_]open|sidebar[-_]collapsed|with[-_]fixed[-_]header|pt[-_]header|(?:reader|viewer)[-_]modal|popular[-_]reader)$/i;
  const CSS_IN_JS_HASH_TOKEN_RE =
    /^(?:(?:sc|css|mui|emotion)-[A-Za-z0-9_-]+|[A-Za-z0-9]*\d[A-Za-z][A-Za-z0-9]*)$/i;
  const BAD_IMG_URL_RE =
    /(\.gif(?:$|\?)|\.svg(?:$|\?)|data:image\/svg|sprite\.(?:png|jpg)|loading\.(?:gif|png|svg)|\/100x100\/|user-profile|favicon|\/ads?\/|(?:^|\/|[-_])(?:avatars?|banners?)(?:\/|\.(?:jpe?g|png|webp|avif|gif|svg)(?:$|\?)|$)|\/thumbnails?(?:\/|$|\?)|(?:^|\/)(?:thumb|thumbnail)\.(?:jpe?g|png|webp|avif)(?:$|\?))/i;
  const THUMBNAIL_URL_RE =
    /(?:\/thumbnails?(?:\/|$|\?)|(?:^|\/)(?:thumb|thumbnail)\.(?:jpe?g|png|webp|avif)(?:$|\?))/i;
  const EXACT_BAD_MANGA_ALT_RE =
    /^(?:(?:manga|comic|series|book|title|novel|anime|webtoon)\s+)?(?:thumbnail|cover(?:\s+(?:image|art))?|poster|avatar|logo|banner|封面|缩略图|サムネイル)$/i;
  const AD_ALT_RE = /(?:광고|广告)/i;
  const STRICT_NON_READER_PATH_RE =
    /^(?:\/[a-z]{2}(?:-[a-z]{2})?)?\/(?:home|library|updates|history|browse|downloads|settings(?:\/[^/?#]+)*|sources(?:\/\d+\/(?:popular|latest|search))?|extensions|search|catalog|directory|page\/\d+|(?:genres?|tags?)(?:\/(?:page\/\d+|[^/?#]+(?:\/page\/\d+)?))?|bookmarks?|favorites?|popular|latest|ranking|recent|hot|trending|completed|ongoing|manga-list|comic-list|az-list|authors?(?:\/[^/?#]+)*|artists?(?:\/[^/?#]+)*|categories?(?:\/[^/?#]+)*|profile|account|login|register|(?:manga|comics?|series|titles?)(?:\/(?:page\/\d+|popular|latest|search|trending|recent|ranking|hot|completed|ongoing))?)(?:\/page\/\d+)?\/?$/i;
  const INDEX_PATH_RE = /^\/index(?:\.[a-z0-9]+)?\/?$/i;
  const ROOT_HOME_PATH_RE = /^(?:\/[a-z]{2}(?:-[a-z]{2})?)?\/?$/i;
  const ANCHOR_WIDGET_EXCLUDE_RE =
    /(?:^|[-_\s])(sidebars?|related|recommend(?:ed|ations?|s)?|comments?|replies|disqus|giscus|popups?|modals?|menus?|drawers?|dropdowns?)(?:$|[-_\s\d])/i;
  const TABBED_CHAPTER_PANEL_SELECTOR =
    '[role="tabpanel"], [id*="chapter"], [class*="chapter-list"], [class*="chapters-list"], [class*="episode-list"]';
  const CHAPTER_HREF_RE =
    /(?:\/(?:chapter|chapters|ch|ep|episode|read)[/_-]|(?:^|[/_-])(?:chapter|ch|ep|episode)[._-]?\d+(?:[/_.-]|$)|\/c\d+(?:\/|$))/i;
  const CHAPTER_TEXT_RE =
    /(?:第\s*\d+(?:\.\d+)?\s*[话話章回卷]|(?:chapter|ch\.?|ep\.?)\s*\d+)/i;
  const PREV_NEXT_NAV_RE = /(?:^|\b)(?:prev|previous|next)(?:\b|$)|上一[话話章页頁]|下一[话話章页頁]|前へ|次へ/i;
  const IMAGE_EXT_PATH_RE = /\.(?:jpe?g|png|webp|avif|gif|bmp|svg)$/i;
  const EXTENSIONLESS_IMG_URL_RE =
    /[?&](?:format|url)=|\/_next\/image\b|=s0$|\/img\.php\b/i;
  const PIXIV_ARTWORK_PATH_RE = /(?:^|\/)artworks\/\d+(?:\/|$)/i;
  const NUMERIC_CHAPTER_PATH_RE =
    /(?:^|\/)(?:(?:manga|comic|series|title|book|doujin|webtoon|manhwa|manhua|works?|gallery|album)\/[^/?#]+\/(?:\d+(?:[.-]\d+)?[a-z]?(?:\/\d+)?|p(?:age)?[-_]?\d+)|g\/\d+\/\d+)\/?$/i;
  const CATALOG_PATH_RE =
    /(?:^|\/)(?:(?:manga|comic|series|title|book|doujin|webtoon|manhwa|manhua|works?|details?|gallery|album)\/[^/?#]+(?:\/[^/?#]+)?|g\/\d+|manga-[a-z0-9_-]+)\/?$/i;
  const READER_QUERY_RE =
    /[?&](?:p|page|ch|chapter|ep|episode|episode_no|no|cid|view|id)=|[?&]s=view\b/i;
  const PLACEHOLDER_SRC_RE =
    /^(?:data:image\/(?:gif|svg\+xml)|about:blank)|(?:^|[/_-])(sprite|loading|placeholder|blank|spacer)\.(?:gif|png|jpg|jpeg|webp|svg)(?:$|\?)/i;

  const smartTargets = new WeakSet();
  let autoMangaCache = { url: "", ts: 0, val: false };

  let lastContextImg = null;
  let lastContextTs = 0;
  let lastContextX = -1;
  let lastContextY = -1;

  if (typeof document !== "undefined" && typeof document.addEventListener === "function") {
    document.addEventListener(
      "contextmenu",
      (e) => {
        try {
          if (typeof e.clientX === "number" && typeof e.clientY === "number") {
            lastContextX = e.clientX;
            lastContextY = e.clientY;
          }
          const path = typeof e.composedPath === "function" ? e.composedPath() : [e.target];
          let hit = path.find((el) => el instanceof HTMLImageElement);
          if (!hit) {
            const sr = getComicLoomsShadowRoot();
            if (sr && typeof sr.elementsFromPoint === "function") {
              hit = sr
                .elementsFromPoint(e.clientX, e.clientY)
                .find((el) => el instanceof HTMLImageElement);
            }
          }
          if (!hit && typeof document.elementsFromPoint === "function") {
            hit = document
              .elementsFromPoint(e.clientX, e.clientY)
              .find((el) => el instanceof HTMLImageElement);
          }
          if (!hit && e.target && typeof e.target.closest === "function") {
            const box = e.target.closest("picture, figure");
            if (box) {
              const visOverlay = Array.from(box.querySelectorAll("img.imt-img")).find(
                (im) => im.style?.display !== "none"
              );
              hit = visOverlay || box.querySelector("img:not(.imt-img)") || null;
            }
          }
          if (hit) {
            lastContextImg = hit;
            lastContextTs = Date.now();
          }
        } catch (_) {}
      },
      true
    );
  }

  function isPlaceholderImageSrc(src) {
    const s = String(src || "").trim();
    return !s || s === "/" || s === "#" || PLACEHOLDER_SRC_RE.test(s);
  }

  function getComicLoomsShadowRoot() {
    try {
      const host = document.getElementById("ehvp-base");
      return host?.shadowRoot || null;
    } catch (_) {
      return null;
    }
  }

  function isComicLoomsOpen() {
    try {
      const sr = getComicLoomsShadowRoot();
      if (!sr) return false;
      const root = sr.querySelector(".ehvp-root");
      if (!root || root.classList.contains("ehvp-root-collapse")) return false;
      if (typeof global.getComputedStyle === "function") {
        if (global.getComputedStyle(root).display === "none") return false;
      }
      return true;
    } catch (_) {
      return false;
    }
  }

  function isComicLoomsBigViewerOpen() {
    try {
      if (!isComicLoomsOpen()) return false;
      const sr = getComicLoomsShadowRoot();
      if (!sr) return false;
      const frame = sr.querySelector("#big-img-frame");
      if (!frame || frame.classList.contains("big-img-frame-collapse")) return false;
      if (typeof global.getComputedStyle === "function") {
        if (global.getComputedStyle(frame).display === "none") return false;
      }
      return true;
    } catch (_) {
      return false;
    }
  }

  function getComicLoomsBigImages() {
    if (!isComicLoomsBigViewerOpen()) return [];
    try {
      const sr = getComicLoomsShadowRoot();
      if (!sr) return [];
      const container = sr.querySelector("#big-img-frame .bifm-container") || sr.querySelector("#big-img-frame");
      if (!container) return [];
      const imgs = Array.from(container.querySelectorAll("img:not(.imt-img)"));
      return imgs.filter((img) => {
        if (!(img instanceof HTMLImageElement) || !img.isConnected) return false;
        const src = img.currentSrc || img.src || "";
        if (!src || isPlaceholderImageSrc(src)) return false;
        // Comic Looms temporarily mounts low-res data:image/ preview thumbnails (e.g. 200x280) before swapping to full-res blob: URLs;
        // also reject undecoded data:image/ previews while naturalWidth/naturalHeight === 0
        if (
          src.startsWith("data:image/") &&
          img.dataset?.byokTranslated !== "1" &&
          (img.naturalWidth === 0 ||
            img.naturalHeight === 0 ||
            img.naturalWidth < 360 ||
            img.naturalHeight < 360)
        ) {
          return false;
        }
        return true;
      });
    } catch (_) {
      return [];
    }
  }

  function isSmartTarget(el) {
    return !!(el && smartTargets.has(el));
  }

  function isHiddenMangaImage(img, hiddenCache = null) {
    try {
      if (!img || typeof global.getComputedStyle !== "function") return false;
      let cur = img;
      let depth = 0;
      const visited = hiddenCache ? [] : null;
      while (cur && cur !== document.documentElement && depth < 32) {
        if (hiddenCache && hiddenCache.has(cur)) {
          const cached = hiddenCache.get(cur);
          for (const node of visited) hiddenCache.set(node, cached);
          return cached;
        }
        if (visited) visited.push(cur);
        const cs = global.getComputedStyle(cur);
        if (cs) {
          if (
            cs.display === "none" ||
            cs.visibility === "hidden" ||
            cs.visibility === "collapse"
          ) {
            if (hiddenCache) {
              for (const node of visited) hiddenCache.set(node, true);
            }
            return true;
          }
        }
        cur = cur.parentElement;
        depth++;
      }
      if (hiddenCache) {
        for (const node of visited) hiddenCache.set(node, false);
      }
    } catch (_) {}
    return false;
  }

  function hasPositiveBlurFilter(filterStr) {
    if (!filterStr || filterStr === "none") return false;
    const match = filterStr.match(/\bblur\(\s*([0-9]*\.?[0-9]+)/i);
    return Boolean(match && parseFloat(match[1]) > 0);
  }

  function hasLowBrightnessFilter(filterStr) {
    if (!filterStr || filterStr === "none") return false;
    const match = filterStr.match(/\bbrightness\(\s*([0-9]*\.?[0-9]+)(%?)\s*\)/i);
    if (!match) return false;
    const raw = parseFloat(match[1]);
    if (!Number.isFinite(raw)) return false;
    const val = match[2] === "%" ? raw / 100 : raw;
    return val <= 0.6;
  }

  function isBadMangaImgUrl(url) {
    const s = String(url || "").trim();
    return Boolean(s && BAD_IMG_URL_RE.test(s));
  }

  function isAdMangaAlt(alt) {
    const s = String(alt || "").trim();
    return Boolean(s && AD_ALT_RE.test(s));
  }

  function isStrictNonReaderPath() {
    try {
      const hash = (global.location?.hash || "").trim();
      if (hash.startsWith("#/")) return false;
      const search = (global.location?.search || "").trim();
      if (search && READER_QUERY_RE.test(search)) return false;
      const path = global.location?.pathname || "";
      return STRICT_NON_READER_PATH_RE.test(path);
    } catch (_) {
      return false;
    }
  }

  function extractHrefPathname(rawHref) {
    const s = String(rawHref || "").trim();
    if (!s || s.startsWith("#") || s.startsWith("javascript:")) return "";
    try {
      const base = global.location?.href || "https://example.invalid/";
      return new URL(s, base).pathname || "";
    } catch (_) {
      return s.split(/[?#]/)[0] || "";
    }
  }

  function normalizeLinkTarget(rawHref) {
    const s = String(rawHref || "").trim();
    if (!s || s.startsWith("#") || /^(?:javascript|data|blob|mailto|tel):/i.test(s)) return "";
    try {
      const base = global.location?.href || "https://example.invalid/";
      const u = new URL(s, base);
      return `${u.origin}${u.pathname}${u.search}`;
    } catch (_) {
      return s.split("#")[0] || "";
    }
  }

  function isCatalogUrlPath(rawHref) {
    const pathname = extractHrefPathname(rawHref);
    if (!pathname) return false;
    if (IMAGE_EXT_PATH_RE.test(pathname)) return false;
    if (CHAPTER_HREF_RE.test(pathname)) return false;
    if (NUMERIC_CHAPTER_PATH_RE.test(pathname)) return false;
    return CATALOG_PATH_RE.test(pathname);
  }

  function isWrappedInCatalogLink(img) {
    const anchor = img?.closest?.("a[href]");
    const href = (anchor?.getAttribute?.("href") || "").trim();
    return Boolean(href && isCatalogUrlPath(href));
  }

  function isCatalogLinkedCardGroup(items) {
    if (!Array.isArray(items) || items.length < 3) return false;
    try {
      const vw =
        typeof global.innerWidth === "number" && global.innerWidth > 0
          ? global.innerWidth
          : 1280;
      const maxCardW = Math.min(480, Math.max(260, vw * 0.48));
      const minLinkedCount = Math.ceil(items.length * 0.6);
      const catalogTargets = new Set();
      let catalogLinkedCount = 0;
      const genericTargets = new Set();
      let genericLinkedCount = 0;
      let measuredWidthCount = 0;
      let hasOversizedItem = false;

      for (const item of items) {
        const img = item?.img || item;
        if (!img || typeof img.closest !== "function") continue;
        let w = 0;
        if (typeof item?.width === "number" && item.width > 0) {
          w = item.width;
        } else if (typeof item?.w === "number" && item.w > 0) {
          w = item.w;
        } else if (typeof img.getBoundingClientRect === "function") {
          const r = img.getBoundingClientRect();
          w = r.width || img.naturalWidth || 0;
        } else {
          w = img.naturalWidth || 0;
        }
        if (w > 0) {
          measuredWidthCount++;
          if (w > maxCardW) hasOversizedItem = true;
        }

        const anchor = img.closest("a[href]");
        const rawHref = (anchor?.getAttribute?.("href") || "").trim();
        if (!rawHref) continue;
        const normalized = normalizeLinkTarget(rawHref);
        if (!normalized) continue;
        const pathname = extractHrefPathname(rawHref);
        if (isCatalogUrlPath(rawHref)) {
          catalogLinkedCount++;
          catalogTargets.add(pathname || normalized);
        }
        const isNonCardLink =
          IMAGE_EXT_PATH_RE.test(pathname) ||
          EXTENSIONLESS_IMG_URL_RE.test(normalized) ||
          CHAPTER_HREF_RE.test(pathname) ||
          NUMERIC_CHAPTER_PATH_RE.test(pathname) ||
          READER_QUERY_RE.test(normalized);
        if (!isNonCardLink) {
          genericLinkedCount++;
          genericTargets.add(normalized);
        }
      }

      if (catalogTargets.size >= 3 && catalogLinkedCount >= minLinkedCount) {
        return true;
      }
      if (
        measuredWidthCount > 0 &&
        !hasOversizedItem &&
        genericTargets.size >= 3 &&
        genericLinkedCount >= minLinkedCount
      ) {
        return true;
      }
    } catch (_) {}
    return false;
  }

  function isDecorativeBackdropOrCoverImg(img, rect = null, lazyInfo = null) {
    try {
      if (!img) return false;
      const alt = (img.getAttribute?.("alt") || "").trim();
      if (alt && EXACT_BAD_MANGA_ALT_RE.test(alt)) return true;
      const lazy = lazyInfo || getLazyImageSrc(img);
      const src = lazy?.src || img.currentSrc || img.src || "";
      if (src && THUMBNAIL_URL_RE.test(src)) {
        return true;
      }
      if (typeof global.getComputedStyle === "function") {
        const cs = global.getComputedStyle(img);
        if (cs) {
          if (!lazy?.fromLazyAttr) {
            let blurCur = img;
            for (
              let depth = 0;
              depth < 3 &&
              blurCur &&
              blurCur !== document.body &&
              blurCur !== document.documentElement;
              depth++
            ) {
              const bcs = depth === 0 ? cs : global.getComputedStyle(blurCur);
              if (bcs && hasPositiveBlurFilter(bcs.filter)) return true;
              blurCur = blurCur.parentElement;
            }
          }
          const pos = cs.position;
          const r =
            rect ||
            (typeof img.getBoundingClientRect === "function" ? img.getBoundingClientRect() : null);
          const nw = img.naturalWidth || 0;
          if (
            !lazy?.fromLazyAttr &&
            (pos === "fixed" || pos === "absolute") &&
            r &&
            nw >= 32 &&
            nw < 350 &&
            r.width > nw * 2.0
          ) {
            return true;
          }
          const vw =
            typeof global.innerWidth === "number" && global.innerWidth > 0
              ? global.innerWidth
              : 1280;
          const vh =
            typeof global.innerHeight === "number" && global.innerHeight > 0
              ? global.innerHeight
              : 720;
          if (
            !lazy?.fromLazyAttr &&
            pos === "fixed" &&
            cs.objectFit === "cover" &&
            r &&
            r.width >= vw * 0.9 &&
            r.height >= vh * 0.75
          ) {
            return true;
          }
          const op = parseFloat(cs.opacity);
          if (
            !lazy?.fromLazyAttr &&
            (pos === "fixed" || pos === "absolute") &&
            r &&
            r.width >= vw * 0.9 &&
            ((Number.isFinite(op) && op > 0 && op <= 0.45) ||
              hasLowBrightnessFilter(cs.filter))
          ) {
            return true;
          }
        }
      }
    } catch (_) {}
    return false;
  }

  function isNonMainAnchorWidget(el) {
    let cur = el?.parentElement;
    let depth = 0;
    while (cur && cur !== document.body && cur !== document.documentElement && depth < 10) {
      const tag = cur.tagName;
      if (tag === "HEADER" || tag === "FOOTER" || tag === "NAV" || tag === "ASIDE") return true;
      if (tag === "MAIN" || cur.getAttribute?.("role") === "main") break;
      const rawIdCls = `${cur.id || ""} ${typeof cur.className === "string" ? cur.className : ""}`.trim();
      if (rawIdCls && ANCHOR_WIDGET_EXCLUDE_RE.test(rawIdCls)) {
        const tokens = rawIdCls.split(/\s+/);
        for (const tok of tokens) {
          if (!tok || _isSafeWrapperToken(tok)) continue;
          if (ANCHOR_WIDGET_EXCLUDE_RE.test(tok)) return true;
        }
      }
      cur = cur.parentElement;
      depth++;
    }
    return false;
  }

  function isMangaCatalogOrDetailPage(candidates = 0) {
    try {
      const candidateList = Array.isArray(candidates) ? candidates : null;
      const candidateCount = candidateList ? candidateList.length : Number(candidates) || 0;
      const path = global.location?.pathname || "";
      const search = (global.location?.search || "").trim();
      const hash = (global.location?.hash || "").trim();
      if (isStrictNonReaderPath()) {
        return true;
      }
      if (candidateCount < 4 && !search && !hash.startsWith("#/") && INDEX_PATH_RE.test(path)) {
        return true;
      }
      if (candidateList && candidateList.length >= 3 && isCatalogLinkedCardGroup(candidateList)) {
        return true;
      }
      const isRootHomePath = !search && !hash.startsWith("#/") && ROOT_HOME_PATH_RE.test(path);
      if (typeof document === "undefined" || (candidateCount > 3 && !isRootHomePath)) {
        return false;
      }
      const isReaderUrl =
        CHAPTER_HREF_RE.test(path) ||
        NUMERIC_CHAPTER_PATH_RE.test(path) ||
        READER_QUERY_RE.test(search) ||
        PIXIV_ARTWORK_PATH_RE.test(path);
      if (isReaderUrl) {
        return false;
      }
      const isTitlePath = isCatalogUrlPath(path) && !READER_QUERY_RE.test(search);
      const anchors = Array.from(document.querySelectorAll("a[href]"));
      if (!isTitlePath && anchors.length < 5) return false;
      const chapterHrefs = new Set();
      const catalogHrefs = new Set();
      const hiddenCache = new Map();
      for (const a of anchors) {
        const href = (a.getAttribute("href") || "").trim();
        if (!href || href.startsWith("#") || href.startsWith("javascript:")) continue;
        if (a.closest?.("header, nav, footer, aside")) continue;
        const text = (a.textContent || "").trim();
        const isChapterLink =
          CHAPTER_HREF_RE.test(href) || (text.length <= 80 && CHAPTER_TEXT_RE.test(text));
        const isCatalogLink = !isChapterLink && isCatalogUrlPath(href);
        if (!isChapterLink && !isCatalogLink) continue;
        if (!(isRootHomePath && isCatalogLink) && isNonMainAnchorWidget(a)) continue;
        const allowHiddenTabbedChapters =
          isTitlePath && isChapterLink && Boolean(a.closest?.(TABBED_CHAPTER_PANEL_SELECTOR));
        if (!allowHiddenTabbedChapters && isHiddenMangaImage(a, hiddenCache)) continue;
        if (isChapterLink && candidateCount <= 3) {
          const rel = a.getAttribute("rel") || "";
          const cls = typeof a.className === "string" ? a.className : "";
          const isPrevNext =
            PREV_NEXT_NAV_RE.test(text) ||
            /\b(?:prev|next)\b/i.test(rel) ||
            /\b(?:prev|next)(?:[-_]|$)/i.test(cls);
          if (isPrevNext) continue;
          chapterHrefs.add(href);
          if ((isTitlePath && chapterHrefs.size >= 2) || chapterHrefs.size >= 5) return true;
        } else if (isCatalogLink) {
          catalogHrefs.add(extractHrefPathname(href) || href);
          if (catalogHrefs.size >= 8) return true;
        }
      }
    } catch (_) {}
    return false;
  }

  function _isSafeWrapperToken(tok) {
    return LAYOUT_WRAPPER_TOKEN_RE.test(tok) || SAFE_WRAPPER_TOKEN_RE.test(tok);
  }

  function isBadMangaAncestor(el) {
    let cur = el?.parentElement;
    let depth = 0;
    while (cur && cur !== document.body && cur !== document.documentElement && depth < 10) {
      const tag = cur.tagName;
      if (tag === "HEADER" || tag === "FOOTER" || tag === "NAV" || tag === "ASIDE") return true;
      if (tag === "MAIN" || cur.getAttribute?.("role") === "main") break;
      const rawIdCls = `${cur.id || ""} ${typeof cur.className === "string" ? cur.className : ""}`.trim();
      if (rawIdCls) {
        for (const rawTok of rawIdCls.split(/\s+/)) {
          if (!rawTok) continue;
          const cleanTok = rawTok.replace(
            /__(?=[A-Za-z0-9_-]*(?:\d|[A-Z][a-z]|[a-z][A-Z]))[A-Za-z0-9_-]{4,}$/,
            "",
          );
          if (!cleanTok) continue;
          if (_isSafeWrapperToken(rawTok) || _isSafeWrapperToken(cleanTok)) continue;
          if (CSS_IN_JS_HASH_TOKEN_RE.test(cleanTok)) continue;
          if (BAD_CONTAINER_RE.test(cleanTok)) return true;
          const splitTok = cleanTok
            .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
            .replace(/([A-Z]+)([A-Z][a-z])/g, "$1-$2");
          if (splitTok !== cleanTok) {
            if (_isSafeWrapperToken(splitTok)) continue;
            if (BAD_CONTAINER_CAMEL_RE.test(splitTok)) return true;
          }
        }
      }
      cur = cur.parentElement;
      depth++;
    }
    return false;
  }

  // 拦截书架/图库多列封面网格：同一水平行（top 差 <= 60px）在单屏宽度内并排 >= 3 张封面尺寸缩略图，
  // 或多行（>= 2 行）每行 >= 2 列封面卡片（总计 >= 4 张）时为封面墙；
  // 排除横向滑页/轮播漫画阅读器与单行双页跨页（1 行 2 页）
  function _hasThreeColRow(points) {
    if (!points || points.length < 3) return false;
    const vw = (typeof global.innerWidth === "number" && global.innerWidth > 0) ? global.innerWidth : 1280;
    const maxCoverColWidth = Math.min(520, Math.max(150, vw * 0.45));
    const maxThreeColSpan = vw * 1.05;
    const rows = [];
    for (const item of points) {
      if (typeof item.width === "number" && item.width > maxCoverColWidth) continue;
      let placed = false;
      for (const row of rows) {
        if (Math.abs(item.top - row.refTop) <= 60) {
          row.items.push(item);
          placed = true;
          break;
        }
      }
      if (!placed) rows.push({ refTop: item.top, items: [item] });
    }
    return rows.some((row) => {
      if (row.items.length < 3) return false;
      const distinctCols = [];
      for (const it of row.items) {
        if (!distinctCols.some((x) => Math.abs(x - it.left) <= 40)) {
          distinctCols.push(it.left);
        }
      }
      if (distinctCols.length < 3) return false;
      distinctCols.sort((a, b) => a - b);
      for (let i = 0; i + 2 < distinctCols.length; i++) {
        if (distinctCols[i + 2] - distinctCols[i] <= maxThreeColSpan) {
          return true;
        }
      }
      return false;
    });
  }

  function _hasMultiRowTwoColGrid(points) {
    if (!points || points.length < 4) return false;
    const vw = (typeof global.innerWidth === "number" && global.innerWidth > 0) ? global.innerWidth : 1280;
    const maxTwoColWidth = vw < 640 ? Math.min(360, Math.max(150, vw * 0.50)) : 260;
    const maxRowSpan = vw * 1.05;
    const rows = [];
    for (const item of points) {
      if (typeof item.width === "number" && item.width > maxTwoColWidth) continue;
      let placed = false;
      for (const row of rows) {
        if (Math.abs(item.top - row.refTop) <= 60) {
          row.items.push(item);
          placed = true;
          break;
        }
      }
      if (!placed) rows.push({ refTop: item.top, items: [item] });
    }
    let multiColRows = 0;
    let totalItems = 0;
    for (const row of rows) {
      if (row.items.length < 2) continue;
      const distinctCols = [];
      for (const it of row.items) {
        if (!distinctCols.some((x) => Math.abs(x - it.left) <= 40)) {
          distinctCols.push(it.left);
        }
      }
      if (distinctCols.length < 2) continue;
      distinctCols.sort((a, b) => a - b);
      let hasPairInSpan = false;
      for (let i = 0; i + 1 < distinctCols.length; i++) {
        if (distinctCols[i + 1] - distinctCols[i] <= maxRowSpan) {
          hasPairInSpan = true;
          break;
        }
      }
      if (!hasPairInSpan) continue;
      multiColRows++;
      totalItems += row.items.length;
    }
    return multiColRows >= 2 && totalItems >= 4;
  }

  function isMultiColCoverGrid(input) {
    if (!input) return false;
    try {
      if (Array.isArray(input)) {
        const points = [];
        for (const item of input) {
          if (!item) continue;
          if (typeof item.getBoundingClientRect === "function") {
            const r = item.getBoundingClientRect();
            if (r.width < 20 || r.height < 20) continue;
            points.push({ top: r.top, left: r.left, width: r.width });
          } else if (typeof item.top === "number" && typeof item.left === "number") {
            const itemW =
              typeof item.width === "number"
                ? item.width
                : typeof item.w === "number"
                  ? item.w
                  : undefined;
            points.push({
              top: item.top,
              left: item.left,
              width: itemW,
            });
          }
        }
        return _hasThreeColRow(points) || _hasMultiRowTwoColGrid(points);
      }

      if (typeof input.getBoundingClientRect === "function") {
        const r = input.getBoundingClientRect();
        if (r.width < 20 || r.height < 20) return false;
        const vw = (typeof global.innerWidth === "number" && global.innerWidth > 0) ? global.innerWidth : 1280;
        const maxCoverColWidth =
          vw < 640
            ? Math.min(360, vw * 0.50)
            : Math.min(520, Math.max(150, vw * 0.45));
        if (r.width > maxCoverColWidth) return false;
        const allImgs = Array.from(document.querySelectorAll("img:not(.imt-img)"));
        const sameRowPts = [{ top: r.top, left: r.left, width: r.width }];
        for (const other of allImgs) {
          if (other === input) continue;
          const or = other.getBoundingClientRect();
          if (or.width < 60 || or.height < 60 || or.width > maxCoverColWidth) continue;
          if (Math.abs(or.top - r.top) <= 60) {
            sameRowPts.push({ top: or.top, left: or.left, width: or.width });
          }
        }
        if (_hasThreeColRow(sameRowPts)) return true;
        // Check incomplete trailing row or multi-row 2-col grid inside the direct list/grid container
        let container = input.parentElement;
        for (
          let step = 0;
          step < 2 &&
          container &&
          (container.tagName === "A" ||
            container.tagName === "PICTURE" ||
            container.tagName === "FIGURE");
          step++
        ) {
          container = container.parentElement;
        }
        if (
          container &&
          container !== document.body &&
          container !== document.documentElement &&
          container.tagName !== "MAIN"
        ) {
          const siblingImgs = Array.from(container.querySelectorAll("img:not(.imt-img)"));
          if (siblingImgs.length >= 3 && siblingImgs.length <= 200) {
            const widthTol = Math.max(80, r.width * 0.45);
            const pts = [];
            for (const im of siblingImgs) {
              if (im !== input && (isBadMangaAncestor(im) || isHiddenMangaImage(im))) continue;
              const ir = im.getBoundingClientRect();
              if (ir.width < 60 || ir.height < 60) continue;
              if (Math.abs(ir.width - r.width) > widthTol) continue;
              pts.push({ top: ir.top, left: ir.left, width: ir.width });
            }
            if (_hasThreeColRow(pts) || _hasMultiRowTwoColGrid(pts)) return true;
          }
        }
      }
    } catch (_) {}
    return false;
  }

  function discoverMangaImagesSmart(imgRule, opts = {}, invalidRegexFn = null) {
    try {
      const imgs = Array.from(document.querySelectorAll("img:not(.imt-img)"));
      if (!imgs.length) return [];
      const vw =
        typeof global.innerWidth === "number" && global.innerWidth > 0
          ? global.innerWidth
          : 1280;
      const minW = vw < 520 ? Math.min(260, Math.round(vw * 0.65)) : 300;
      const minH = vw < 520 ? 180 : 220;
      const cands = [];
      for (const img of imgs) {
        if (isBadMangaAncestor(img)) continue;
        if (isHiddenMangaImage(img)) continue;
        const invalidFn =
          typeof invalidRegexFn === "function"
            ? imgRule?.inValidSrcRegex
              ? (url) => invalidRegexFn(imgRule.inValidSrcRegex, url)
              : (url) => invalidRegexFn(url)
            : null;
        const lazyInfo = getLazyImageSrc(img, invalidFn);
        const lazySrc = lazyInfo.fromLazyAttr ? lazyInfo.src : "";
        const src = img.currentSrc || img.src || "";
        const checkUrl = lazyInfo.src || src;
        if (!checkUrl || isBadMangaImgUrl(checkUrl)) continue;
        if (invalidFn && invalidFn(checkUrl)) {
          continue;
        }
        const alt = (img.getAttribute("alt") || "").trim();
        if (isAdMangaAlt(alt)) continue;
        const r = img.getBoundingClientRect();
        if (isDecorativeBackdropOrCoverImg(img, r, lazyInfo)) continue;
        const nw = img.naturalWidth || 0;
        const nh = img.naturalHeight || 0;
        const hasLayout = r.width > 0 && r.height > 0;
        let w = r.width || nw;
        let h = r.height || nh;
        let rescuedUnloaded = false;
        if (w < minW || h < minH) {
          const canUseNaturalFallback = !hasLayout && nw >= 420 && nh >= 320;
          const canUseLazyFallback = Boolean(lazySrc && r.width >= minW);
          const canUseIncompleteFallback =
            !img.complete && /^(?:https?|blob):/i.test(src) && r.width >= minW;
          if (!canUseNaturalFallback && !canUseLazyFallback && !canUseIncompleteFallback) {
            continue;
          }
          rescuedUnloaded = canUseLazyFallback || canUseIncompleteFallback;
          w = Math.max(w, nw);
          h = Math.max(h, nh);
        }
        if (!rescuedUnloaded && h > 0 && w / h > 2.8 && h < 260) continue;
        let container = img.parentElement;
        for (let depth = 0; depth < 3 && container && container.parentElement; depth++) {
          const tag = container.tagName;
          if (tag === "BODY" || tag === "HTML" || tag === "MAIN") break;
          const isSingleWrapper =
            tag === "A" ||
            tag === "PICTURE" ||
            tag === "FIGURE" ||
            container.querySelectorAll("img:not(.imt-img)").length === 1;
          if (!isSingleWrapper) break;
          container = container.parentElement;
        }
        cands.push({
          img,
          w,
          h,
          width: r.width || w,
          top: r.top,
          left: r.left,
          hasLayout,
          container: container || document.body,
        });
      }
      if (!cands.length) return [];

      const groups = new Map();
      for (const c of cands) {
        let arr = groups.get(c.container);
        if (!arr) {
          arr = [];
          groups.set(c.container, arr);
        }
        arr.push(c);
      }
      const validGroups = [];
      for (const arr of groups.values()) {
        if (isMultiColCoverGrid(arr) || isCatalogLinkedCardGroup(arr)) continue;
        validGroups.push(arr);
      }
      if (!validGroups.length) return [];

      let bestGroup = null;
      for (const arr of validGroups) {
        if (!bestGroup || arr.length > bestGroup.length) bestGroup = arr;
      }
      if (opts.strictChapter) {
        if (!bestGroup || bestGroup.length < 4) return [];
        const strictMinW = vw < 520 ? Math.min(280, Math.round(vw * 0.7)) : 360;
        const widths = bestGroup.map((c) => c.w).filter((w) => w >= strictMinW);
        if (widths.length < 4) return [];
        const sortedW = [...widths].sort((a, b) => a - b);
        const p20 = sortedW[Math.floor((sortedW.length - 1) * 0.2)];
        const medianW = sortedW[Math.floor(sortedW.length / 2)];
        const p80 = sortedW[Math.floor((sortedW.length - 1) * 0.8)];
        // Core page widths must stay consistent (<= 1.55x), while permitting occasional 2x double-page spreads
        if (p80 / Math.max(1, p20) > 1.55) return [];
        const spreadCount = sortedW.filter((w) => w > medianW * 1.55).length;
        const extremeOutlier = sortedW.some(
          (w) => w > medianW * 2.4 || w < medianW / 1.55
        );
        if (extremeOutlier || spreadCount > Math.max(1, Math.floor(sortedW.length * 0.25))) {
          return [];
        }
        const out = bestGroup.map((c) => c.img);
        out.forEach((img) => smartTargets.add(img));
        return out;
      }
      if (bestGroup && bestGroup.length >= 3) {
        const medianOf = (nums) => {
          if (!nums.length) return 0;
          const s = [...nums].sort((a, b) => a - b);
          return s[Math.floor(s.length / 2)];
        };
        const collectAncestors = (el, maxDepth = 3) => {
          const set = new Set();
          let cur = el?.parentElement;
          for (
            let d = 0;
            d < maxDepth &&
            cur &&
            cur !== document.body &&
            cur !== document.documentElement &&
            cur.tagName !== "MAIN" &&
            cur.getAttribute?.("role") !== "main";
            d++
          ) {
            set.add(cur);
            cur = cur.parentElement;
          }
          return set;
        };
        const isNonImageLinked = (img) => {
          const anchor = img?.closest?.("a[href]");
          if (!anchor) return false;
          const href = (anchor.getAttribute("href") || "").trim();
          if (!href || href.startsWith("#") || href.startsWith("javascript:")) return false;
          const pathname = extractHrefPathname(href);
          return !IMAGE_EXT_PATH_RE.test(pathname);
        };
        const bestMedW = medianOf(bestGroup.map((c) => c.w));
        const bestHasLayout = bestGroup.some((c) => c.hasLayout);
        const bestMidX = medianOf(bestGroup.map((c) => c.left + (c.width || c.w) / 2));
        const bestAncestors = collectAncestors(bestGroup[0].container, 3);
        const bestParent = bestGroup[0].container?.parentElement || null;
        const mergedSet = new Set(bestGroup);
        // Merge peer chapter containers in seamless infinite-scroll waterfalls (e.g. Suwayomi continuous vertical)
        for (const arr of validGroups) {
          if (arr === bestGroup || !arr.length) continue;
          if (arr.some((c) => isWrappedInCatalogLink(c.img) || isNonImageLinked(c.img))) continue;
          const medW = medianOf(arr.map((c) => c.w));
          const isDirectSibling =
            Boolean(bestParent) &&
            bestParent !== document.body &&
            bestParent !== document.documentElement &&
            arr[0].container?.parentElement === bestParent;
          if (arr.length === 1) {
            if (!isDirectSibling) continue;
            if (bestMedW > 0 && (medW < bestMedW * 0.8 || medW > bestMedW * 1.25)) continue;
          } else if (bestMedW > 0 && (medW < bestMedW * 0.65 || medW > bestMedW * 1.55)) {
            continue;
          }
          let sharesCloseAncestor = isDirectSibling;
          if (!sharesCloseAncestor) {
            let cur = arr[0].container?.parentElement;
            for (
              let d = 0;
              d < 3 &&
              cur &&
              cur !== document.body &&
              cur !== document.documentElement &&
              cur.tagName !== "MAIN" &&
              cur.getAttribute?.("role") !== "main";
              d++
            ) {
              if (bestAncestors.has(cur)) {
                sharesCloseAncestor = true;
                break;
              }
              cur = cur.parentElement;
            }
          }
          const arrHasLayout = arr.some((c) => c.hasLayout);
          const medMidX = medianOf(arr.map((c) => c.left + (c.width || c.w) / 2));
          const alignedColumn =
            !bestHasLayout ||
            !arrHasLayout ||
            Math.abs(medMidX - bestMidX) <= Math.max(140, bestMedW * 0.5);
          const allowCrossBranch =
            arr.length >= 3 &&
            bestHasLayout &&
            arrHasLayout &&
            alignedColumn &&
            (bestMedW <= 0 || (medW >= bestMedW * 0.75 && medW <= bestMedW * 1.35));
          if ((sharesCloseAncestor && alignedColumn) || allowCrossBranch) {
            for (const c of arr) mergedSet.add(c);
          }
        }
        const out = cands.filter((c) => mergedSet.has(c)).map((c) => c.img);
        out.forEach((img) => smartTargets.add(img));
        return out;
      }
      const keptSet = new Set();
      for (const arr of validGroups) {
        for (const c of arr) keptSet.add(c);
      }
      let remaining = cands.filter((c) => keptSet.has(c));
      const nonCatalog = remaining.filter((c) => !isWrappedInCatalogLink(c.img));
      if (nonCatalog.length > 0 && nonCatalog.length < remaining.length) {
        remaining = nonCatalog;
      }
      if (!remaining.length || isMultiColCoverGrid(remaining) || isCatalogLinkedCardGroup(remaining)) {
        return [];
      }
      const out = remaining.map((c) => c.img);
      out.forEach((img) => smartTargets.add(img));
      return out;
    } catch (_) {
      return [];
    }
  }

  function isAutoDetectedMangaPage(imgRule, invalidRegexFn = null) {
    if (getComicLoomsShadowRoot()) return true;
    const href = global.location?.href || "";
    const now = Date.now();
    if (autoMangaCache.url === href && now - autoMangaCache.ts < 2000) {
      return autoMangaCache.val;
    }
    const found = discoverMangaImagesSmart(imgRule, { strictChapter: true }, invalidRegexFn);
    const val = found.length >= 4 && !isMangaCatalogOrDetailPage(found);
    autoMangaCache = { url: href, ts: now, val };
    return val;
  }

  function matchCustomSitePattern(rawPat, host, hostPath) {
    const pat = String(rawPat || "")
      .trim()
      .replace(/^https?:\/\//i, "")
      .replace(/\/+$/, "");
    if (!pat) return false;
    const hasSlash = pat.includes("/");
    const target = (hasSlash ? hostPath : host).toLowerCase();
    const norm = pat.toLowerCase();
    if (norm.includes("*")) {
      const re = new RegExp(
        "^" +
          norm.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*") +
          (hasSlash ? "(?:[/?#].*)?$" : "$"),
        "i"
      );
      return re.test(target);
    }
    if (hasSlash) {
      return target === norm || target.startsWith(norm + "/");
    }
    const lh = host.toLowerCase();
    return lh === norm || lh.endsWith("." + norm);
  }

  function getCustomMangaSiteDecision(imgRule, ctxConfig, fallbackCfg) {
    try {
      const raw =
        imgRule?.mangaCustomSites ||
        ctxConfig?.rawUserConfig?.generalRule?.["imageRule.add"]?.mangaCustomSites ||
        ctxConfig?.generalRule?.["imageRule.add"]?.mangaCustomSites ||
        fallbackCfg?.rawUserConfig?.generalRule?.["imageRule.add"]?.mangaCustomSites ||
        fallbackCfg?.generalRule?.["imageRule.add"]?.mangaCustomSites ||
        "";
      if (!raw || typeof raw !== "string") return null;
      const host = global.location?.hostname || "";
      const hostPath = host + (global.location?.pathname || "");
      if (!host) return null;
      let matchedInclude = false;
      for (const line of raw.split(/\r?\n/)) {
        const s = line.trim();
        if (!s || s.startsWith("#")) continue;
        if (s.startsWith("!") || s.startsWith("-")) {
          if (matchCustomSitePattern(s.slice(1), host, hostPath)) return "exclude";
        } else if (matchCustomSitePattern(s, host, hostPath)) {
          matchedInclude = true;
        }
      }
      return matchedInclude ? "include" : null;
    } catch (_) {
      return null;
    }
  }

  function isEffectiveMangaSite(imgRule, ctxConfig, fallbackCfg, invalidRegexFn = null) {
    const dec = getCustomMangaSiteDecision(imgRule, ctxConfig, fallbackCfg);
    if (dec === "exclude") return false;
    if (dec === "include") return true;
    return !!(imgRule?.type?.startsWith("manga") || isAutoDetectedMangaPage(imgRule, invalidRegexFn));
  }

  function getLastContextImage(maxAgeMs = 15000) {
    if (lastContextImg && lastContextImg.isConnected && Date.now() - lastContextTs < maxAgeMs) {
      return lastContextImg;
    }
    return null;
  }

  function isImageTranslated(el) {
    if (!el) return false;
    if (el.dataset?.byokTranslated === "1") return true;
    if (el.classList?.contains("imt-img")) {
      return el.style?.display !== "none";
    }
    if (el.hasTranslate || el.originalImageElement) return true;
    if (el.translatedImageElement && el.translatedImageElement.style?.display !== "none") return true;
    if (typeof el.hasAttribute === "function" && el.hasAttribute("bak_src")) return true;
    const parent = el.parentElement;
    if (parent) {
      const overlay = parent.querySelector(".imt-img");
      if (overlay && overlay !== el && overlay.style?.display !== "none") {
        if (overlay.originalImageElement === el || parent.querySelectorAll("img:not(.imt-img)").length === 1) {
          return true;
        }
      }
    }
    return false;
  }

  function _imgMatchesUrlExact(img, rawUrl, normUrl) {
    if (!img || !rawUrl) return false;
    const bak = img.getAttribute?.("bak_src") || "";
    const dataSrc = img.getAttribute?.("data-src") || "";
    if (
      img.src === rawUrl ||
      img.currentSrc === rawUrl ||
      img.getAttribute?.("src") === rawUrl ||
      bak === rawUrl ||
      dataSrc === rawUrl
    ) {
      return true;
    }
    if (normUrl) {
      if (img.src === normUrl || img.currentSrc === normUrl) return true;
      if (bak) {
        try {
          if (new URL(bak, global.location.href).href === normUrl) return true;
        } catch (_) {}
      }
    }
    return false;
  }

  function _imgMatchesUrlLoose(img, urlObj) {
    if (!img || !urlObj) return false;
    const candRaw = img.getAttribute?.("bak_src") || img.currentSrc || img.src || "";
    if (!candRaw) return false;
    try {
      const cand = new URL(candRaw, global.location.href);
      return cand.origin === urlObj.origin && cand.pathname === urlObj.pathname;
    } catch (_) {
      return false;
    }
  }

  function _matchesOrPairedExact(el, srcUrl, normUrl) {
    if (!el) return false;
    if (!srcUrl) return true;
    if (_imgMatchesUrlExact(el, srcUrl, normUrl)) return true;
    const paired = el.originalImageElement || el.translatedImageElement;
    if (paired && _imgMatchesUrlExact(paired, srcUrl, normUrl)) return true;
    // Chrome 对超大 data:/blob: 译图 URL 可能在 contextMenus.srcUrl 中截断
    if (/^(?:data:|blob:)/i.test(srcUrl) && isImageTranslated(el)) return true;
    return false;
  }

  function _matchesOrPairedLoose(el, urlObj) {
    if (!el || !urlObj) return false;
    if (_imgMatchesUrlLoose(el, urlObj)) return true;
    const paired = el.originalImageElement || el.translatedImageElement;
    return !!(paired && _imgMatchesUrlLoose(paired, urlObj));
  }

  function resolveContextImageTarget(srcUrl, fallbackDomImg = null) {
    let normTarget = "";
    let urlObj = null;
    try {
      if (srcUrl && !/^data:/i.test(srcUrl)) {
        urlObj = new URL(srcUrl, global.location.href);
        normTarget = urlObj.href;
      }
    } catch (_) {}

    const recent = getLastContextImage(15000);
    if (recent && _matchesOrPairedExact(recent, srcUrl, normTarget)) {
      return recent;
    }
    if (fallbackDomImg && fallbackDomImg.isConnected && _matchesOrPairedExact(fallbackDomImg, srcUrl, normTarget)) {
      return fallbackDomImg;
    }

    const shadowImgs = getComicLoomsBigImages();
    const imgs = shadowImgs.length
      ? [...shadowImgs, ...Array.from(document.querySelectorAll("img"))]
      : Array.from(document.querySelectorAll("img"));
    const isVisible = (el) => {
      const r = el.getBoundingClientRect();
      return r.width > 20 && r.height > 20 && global.getComputedStyle(el).display !== "none";
    };

    if (srcUrl) {
      // Pass 1: 精确 URL 匹配（保留查询参数，兼容 /_next/image?url=... 和 /img.php?page=5）
      for (const img of imgs) {
        if (isVisible(img) && _imgMatchesUrlExact(img, srcUrl, normTarget)) return img;
      }
      for (const img of imgs) {
        if (_imgMatchesUrlExact(img, srcUrl, normTarget)) return img;
      }
      // Pass 2: 同源同路径宽松匹配（优先右键元素，其次页面可见图）
      if (urlObj) {
        if (recent && _matchesOrPairedLoose(recent, urlObj)) return recent;
        if (fallbackDomImg && fallbackDomImg.isConnected && _matchesOrPairedLoose(fallbackDomImg, urlObj)) {
          return fallbackDomImg;
        }
        for (const img of imgs) {
          if (isVisible(img) && _imgMatchesUrlLoose(img, urlObj)) return img;
        }
        for (const img of imgs) {
          if (_imgMatchesUrlLoose(img, urlObj)) return img;
        }
      }
      // Pass 3: srcset / bak_srcset 匹配
      for (const el of document.querySelectorAll("[srcset], [bak_srcset]")) {
        const ss = (el.getAttribute("srcset") || "") + " " + (el.getAttribute("bak_srcset") || "");
        if (ss.includes(srcUrl) || (normTarget && ss.includes(normTarget))) {
          if (el instanceof HTMLSourceElement) return el.parentElement?.querySelector("img") || null;
          if (el instanceof HTMLImageElement) return el;
          if (el instanceof HTMLPictureElement) return el.querySelector("img") || null;
        }
      }
      // Pass 4: 已译图片兜底（>15s 超时或超长 data:/blob: URL 截断时，按最后右键坐标或 srcUrl 前缀定位）
      const sr = getComicLoomsShadowRoot();
      const translatedImgs = [
        ...(sr ? Array.from(sr.querySelectorAll('img[data-byok-translated="1"]')) : []),
        ...Array.from(document.querySelectorAll('img[data-byok-translated="1"]')),
      ];
      if (translatedImgs.length) {
        if (lastContextX >= 0 && lastContextY >= 0) {
          for (const img of translatedImgs) {
            const r = img.getBoundingClientRect();
            if (
              r.width > 0 &&
              r.height > 0 &&
              lastContextX >= r.left &&
              lastContextX <= r.right &&
              lastContextY >= r.top &&
              lastContextY <= r.bottom
            ) {
              return img;
            }
          }
        }
        const prefixLen = Math.min(srcUrl.length, 256);
        if (prefixLen >= 16) {
          const prefix = srcUrl.slice(0, prefixLen);
          for (const img of translatedImgs) {
            const cur = img.currentSrc || img.src || "";
            if (cur && (cur.startsWith(prefix) || srcUrl.startsWith(cur.slice(0, prefixLen)))) {
              return img;
            }
          }
        }
        if (
          /^(?:data:|blob:)/i.test(srcUrl) &&
          lastContextImg &&
          lastContextImg.isConnected &&
          lastContextImg.dataset?.byokTranslated === "1"
        ) {
          return lastContextImg;
        }
      }
      return null;
    }

    if (recent) return recent;
    if (fallbackDomImg && fallbackDomImg.isConnected) return fallbackDomImg;
    if (lastContextX >= 0 && lastContextY >= 0) {
      const sr = getComicLoomsShadowRoot();
      const translatedAll = [
        ...(sr ? Array.from(sr.querySelectorAll('img[data-byok-translated="1"]')) : []),
        ...Array.from(document.querySelectorAll('img[data-byok-translated="1"]')),
      ];
      for (const img of translatedAll) {
        const r = img.getBoundingClientRect();
        if (
          r.width > 0 &&
          r.height > 0 &&
          lastContextX >= r.left &&
          lastContextX <= r.right &&
          lastContextY >= r.top &&
          lastContextY <= r.bottom
        ) {
          return img;
        }
      }
    }
    return null;
  }

  /**
   * 挂载视口实时跟随的 fixed 加载层，避免超长图/嵌套滚动容器/overflow:hidden 导致加载条不可见。
   */
  function mountFixedImageSpinner(imgEl, spinnerEl, boxW = 120, boxH = 80) {
    const root = document.documentElement || document.body;
    if (!root || !imgEl || !spinnerEl) return false;
    spinnerEl.style.setProperty("position", "fixed", "important");
    spinnerEl.style.setProperty("z-index", "2147483647", "important");
    spinnerEl.style.setProperty("pointer-events", "none", "important");
    spinnerEl.style.setProperty("display", "flex", "important");
    spinnerEl.style.setProperty("flex-direction", "column", "important");
    spinnerEl.style.setProperty("align-items", "center", "important");
    spinnerEl.style.setProperty("justify-content", "center", "important");
    spinnerEl.style.setProperty("background-color", "rgba(0, 0, 0, 0.68)", "important");
    spinnerEl.style.setProperty("color", "#ffffff", "important");
    spinnerEl.style.setProperty("border-radius", "16px", "important");
    spinnerEl.style.setProperty("padding", "10px 14px", "important");
    spinnerEl.style.setProperty("min-width", `${boxW}px`, "important");
    spinnerEl.style.setProperty("min-height", `${boxH}px`, "important");
    spinnerEl.style.setProperty("box-sizing", "border-box", "important");
    spinnerEl.style.setProperty("box-shadow", "0 6px 20px rgba(0,0,0,0.32)", "important");
    spinnerEl.style.transform = "none";

    let rafId = 0;
    let cleaned = false;
    let resizeObs = null;
    let isShown = false;
    let cachedSw = boxW;
    let cachedSh = boxH;
    let hasMeasured = false;
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      try {
        global.removeEventListener("scroll", onScrollOrResize, { capture: true });
        global.removeEventListener("resize", onScrollOrResize);
        imgEl.removeEventListener?.("load", onScrollOrResize);
        if (resizeObs) {
          resizeObs.disconnect();
          resizeObs = null;
        }
        if (rafId) global.cancelAnimationFrame(rafId);
        rafId = 0;
      } catch (_) {}
    };

    const updatePos = () => {
      if (!spinnerEl.isConnected) {
        cleanup();
        return;
      }
      if (!imgEl.isConnected) {
        if (isShown) {
          spinnerEl.style.setProperty("display", "none", "important");
          isShown = false;
        }
        return;
      }
      const g = imgEl.getBoundingClientRect();
      const vw = global.innerWidth || 1280;
      const vh = global.innerHeight || 800;
      const visOverlapH = Math.min(g.bottom, vh) - Math.max(g.top, 0);
      const visOverlapW = Math.min(g.right, vw) - Math.max(g.left, 0);
      if (g.width < 80 || g.height < 80 || visOverlapH < 80 || visOverlapW < 60) {
        if (isShown) {
          spinnerEl.style.setProperty("display", "none", "important");
          isShown = false;
        } else {
          spinnerEl.style.setProperty("display", "none", "important");
        }
        return;
      }
      // Measure once BEFORE style writes when already laid out, avoiding synchronous layout thrashing after display:flex
      if (isShown && !hasMeasured) {
        const mw = spinnerEl.offsetWidth;
        const mh = spinnerEl.offsetHeight;
        if (mw > 0) cachedSw = mw;
        if (mh > 0) cachedSh = mh;
        hasMeasured = true;
      }
      if (!isShown) {
        spinnerEl.style.setProperty("display", "flex", "important");
        spinnerEl.style.opacity = "1";
        isShown = true;
      }
      const visLeft = Math.max(g.left, 12);
      const visRight = Math.min(g.right, vw - 12);
      const visTop = Math.max(g.top, 16);
      const visBot = Math.min(g.bottom, vh - 16);
      const cx = visRight > visLeft + 40 ? (visLeft + visRight) / 2 : g.left + g.width / 2;
      const cy = visBot > visTop + 40 ? (visTop + visBot) / 2 : g.top + g.height / 2;
      const sw = cachedSw;
      const sh = cachedSh;
      const left = Math.max(8, Math.min(vw - sw - 8, Math.round(cx - sw / 2)));
      const top = Math.max(8, Math.min(vh - sh - 8, Math.round(cy - sh / 2)));
      spinnerEl.style.setProperty("left", `${left}px`, "important");
      spinnerEl.style.setProperty("top", `${top}px`, "important");
    };

    function onScrollOrResize() {
      if (!spinnerEl.isConnected) {
        cleanup();
        return;
      }
      if (rafId) return;
      rafId = global.requestAnimationFrame(() => {
        rafId = 0;
        updatePos();
      });
    }

    root.appendChild(spinnerEl);
    updatePos();

    global.addEventListener("scroll", onScrollOrResize, { capture: true, passive: true });
    global.addEventListener("resize", onScrollOrResize, { passive: true });
    try {
      imgEl.addEventListener?.("load", onScrollOrResize, { passive: true });
      if (typeof global.ResizeObserver === "function") {
        resizeObs = new global.ResizeObserver(onScrollOrResize);
        resizeObs.observe(imgEl);
      }
    } catch (_) {}

    const origRemove = spinnerEl.remove.bind(spinnerEl);
    spinnerEl.remove = function () {
      cleanup();
      return origRemove();
    };
    return true;
  }

  const LAZY_SRC_ATTRS = [
    "data-original",
    "data-src",
    "data-lazy-src",
    "data-echo",
    "data-url",
    "data-img",
    "data-image",
    "data-actualsrc",
    "data-cfsrc",
  ];

  function getLazyImageSrc(imgEl, invalidRegexFn = null) {
    if (!imgEl || typeof imgEl.getAttribute !== "function") {
      return { src: "", fromLazyAttr: false, attrName: null, rawAttrVal: "" };
    }
    const pageHref = global.location?.href || "";
    const isValid = (url) => {
      if (!url || url === pageHref || isPlaceholderImageSrc(url)) return false;
      if (/^data:image\//i.test(url) && url.length < 512) return false;
      if (invalidRegexFn && invalidRegexFn(url)) return false;
      return true;
    };
    const rawSrcAttr = (imgEl.getAttribute("src") || "").trim();
    // 切页和懒加载落位时，currentSrc 可能仍是上一页。仅响应式图片需要浏览器选源。
    const responsive = imgEl.srcset ||
      (imgEl.parentElement?.tagName === "PICTURE" && imgEl.parentElement.querySelector("source[srcset]"));
    const cur = (responsive && imgEl.currentSrc) || imgEl.src || imgEl.currentSrc || "";
    const tinyLoadedPlaceholder =
      !!imgEl.complete &&
      imgEl.naturalWidth > 0 &&
      (imgEl.naturalWidth < 120 || imgEl.naturalHeight < 120);
    if (rawSrcAttr && rawSrcAttr !== "#" && !tinyLoadedPlaceholder && isValid(cur)) {
      return { src: cur, fromLazyAttr: false, attrName: null, rawAttrVal: "" };
    }
    for (const attr of LAZY_SRC_ATTRS) {
      const raw = (imgEl.getAttribute(attr) || "").trim();
      if (!raw || raw === "#" || /^(?:data|javascript):/i.test(raw)) continue;
      let abs = raw;
      try {
        abs = new URL(raw, pageHref || "https://localhost/").href;
      } catch (_) {}
      if (isValid(abs)) {
        return { src: abs, fromLazyAttr: true, attrName: attr, rawAttrVal: raw };
      }
    }
    if (rawSrcAttr && rawSrcAttr !== "#" && isValid(cur)) {
      return { src: cur, fromLazyAttr: false, attrName: null, rawAttrVal: "" };
    }
    return { src: "", fromLazyAttr: false, attrName: null, rawAttrVal: "" };
  }

  function resolvePreloadRootMargin(rawVal) {
    const raw = rawVal === undefined || rawVal === null || rawVal === "" ? "all" : rawVal;
    const s = String(raw).trim().toLowerCase();
    if (s === "all" || s === "full" || s === "0") return "";
    const n = Number(s);
    if (Number.isFinite(n) && n >= 1 && n <= 100) {
      return `0px 0px ${Math.round(n * 100)}% 0px`;
    }
    return "";
  }

  function resolveMangaConcurrency(rawVal) {
    const n = Number(rawVal);
    if (!Number.isFinite(n) || n < 1) return 10;
    return Math.max(1, Math.min(20, Math.round(n)));
  }

  let activeMangaSlots = 0;
  let queuedMangaWaiters = [];

  function _isHorizontalRtl(ele) {
    try {
      if (ele?.closest?.('[dir="rtl"]')) return true;
      if (typeof global.getComputedStyle === "function") {
        const selfStyle = global.getComputedStyle(ele);
        if (selfStyle?.direction === "rtl") return true;
        const parent = ele?.parentElement;
        if (parent) {
          const pStyle = global.getComputedStyle(parent);
          if (pStyle?.direction === "rtl" || pStyle?.flexDirection === "row-reverse") {
            return true;
          }
        }
      }
    } catch (_) {}
    return false;
  }

  function _getViewportPriorityBucket(ele) {
    if (!ele || !ele.isConnected || typeof ele.getBoundingClientRect !== "function") return 2;
    try {
      const r = ele.getBoundingClientRect();
      if (r.width < 10 && r.height < 10) return 2;
      const vh = global.innerHeight || 800;
      const vw = global.innerWidth || 1280;
      const horizVisible = r.right > 0 && r.left < vw;
      const vertVisible = r.bottom > 0 && r.top < vh;
      // 0 = visible in 2D viewport; 1 = within 2 screens ahead; 2 = further ahead; 3 = already scrolled past
      if (horizVisible && vertVisible) return 0;
      if (horizVisible) {
        if (r.top >= vh && r.top < vh * 3) return 1;
        if (r.bottom <= 0) return 3;
      } else if (vertVisible) {
        const rtl = _isHorizontalRtl(ele);
        if (rtl) {
          if (r.right <= 0 && r.right > -vw * 2) return 1;
          if (r.left >= vw) return 3;
        } else {
          if (r.left >= vw && r.left < vw * 3) return 1;
          if (r.right <= 0) return 3;
        }
      }
    } catch (_) {}
    return 2;
  }

  function _getSlotWeight(ele) {
    if (!ele) return 1;
    try {
      const nw = ele.naturalWidth || 0;
      const nh = ele.naturalHeight || 0;
      if (nw > 0 && nh > 0) {
        if (nh >= 3500 && nh > nw * 2.5) return 4;
        if (nh >= 2200 && nh > nw * 2.5) return 3;
        return 1;
      }
      const attrW = Number(ele.getAttribute?.("width")) || 0;
      const attrH = Number(ele.getAttribute?.("height")) || 0;
      if (attrW > 0 && attrH > 0) {
        if (attrH >= 3500 && attrH > attrW * 2.5) return 4;
        if (attrH > attrW * 2.5) return 3;
        return 1;
      }
      const rect = typeof ele.getBoundingClientRect === "function" ? ele.getBoundingClientRect() : null;
      const rw = (rect && rect.width) || ele.clientWidth || 0;
      const rh = (rect && rect.height) || ele.clientHeight || 0;
      if (rw > 0 && rh > 0) {
        if (rh > rw * 2.5 && rh >= 1200) return 4;
        if (rh > rw * 2.2 && rh >= 800) return 3;
        return 1;
      }
      const parent = ele.parentElement;
      if (parent && typeof parent.getBoundingClientRect === "function") {
        const pr = parent.getBoundingClientRect();
        if (pr.width > 0 && pr.height > 0 && pr.height > pr.width * 2.5 && pr.height >= 1000) {
          return 4;
        }
      }
      // Unloaded lazy image with unknown dimensions: use conservative weight 2 instead of bypassing throttling blindly
      if (typeof HTMLImageElement !== "undefined" && ele instanceof HTMLImageElement && (!ele.complete || nw === 0)) {
        return 2;
      }
    } catch (_) {}
    return 1;
  }

  function _drainMangaQueue() {
    if (!queuedMangaWaiters.length) return;
    if (
      !queuedMangaWaiters.some(
        (w) => activeMangaSlots === 0 || activeMangaSlots + w.weight <= (w.isPriority ? Math.max(w.limit, 24) : w.limit)
      )
    ) {
      return;
    }
    for (const w of queuedMangaWaiters) {
      w._vpBucket = w.isPriority ? -1 : _getViewportPriorityBucket(w.ele);
    }
    queuedMangaWaiters.sort((a, b) => {
      if (a.isPriority !== b.isPriority) return a.isPriority ? -1 : 1;
      if (a._vpBucket !== b._vpBucket) return a._vpBucket - b._vpBucket;
      if (a.order !== b.order) return a.order - b.order;
      return a.seq - b.seq;
    });
    while (queuedMangaWaiters.length) {
      const next = queuedMangaWaiters[0];
      const limit = next.isPriority ? Math.max(next.limit, 24) : next.limit;
      if (activeMangaSlots > 0 && activeMangaSlots + next.weight > limit) break;
      queuedMangaWaiters.shift();
      const wt = next.weight;
      activeMangaSlots += wt;
      let released = false;
      const release = () => {
        if (released) return;
        released = true;
        activeMangaSlots = Math.max(0, activeMangaSlots - wt);
        _drainMangaQueue();
      };
      next.resolve(release);
    }
  }

  let waiterSeq = 0;

  function acquireMangaSlot(order = 999999, maxConcurrency = 10, isPriority = false, ele = null) {
    const limit = resolveMangaConcurrency(maxConcurrency);
    const ord = typeof order === "number" && order >= 0 ? order : 999999;
    const weight = isPriority ? 1 : _getSlotWeight(ele);
    return new Promise((resolve) => {
      queuedMangaWaiters.push({
        order: ord,
        limit,
        weight,
        isPriority: !!isPriority,
        ele: ele || null,
        _vpBucket: 2,
        seq: ++waiterSeq,
        resolve,
      });
      _drainMangaQueue();
    });
  }

  function cancelQueuedMangaSlots() {
    if (!queuedMangaWaiters.length) return;
    const kept = [];
    for (const w of queuedMangaWaiters) {
      if (w.isPriority) {
        kept.push(w);
      } else {
        w.resolve(null);
      }
    }
    queuedMangaWaiters = kept;
  }

  global.BYOKMangaPageHelper = {
    LAZY_SRC_ATTRS,
    isPlaceholderImageSrc,
    getComicLoomsShadowRoot,
    isComicLoomsOpen,
    isComicLoomsBigViewerOpen,
    getComicLoomsBigImages,
    isSmartTarget,
    isHiddenMangaImage,
    isBadMangaImgUrl,
    isAdMangaAlt,
    isStrictNonReaderPath,
    isCatalogLinkedCardGroup,
    isDecorativeBackdropOrCoverImg,
    isMangaCatalogOrDetailPage,
    isBadMangaAncestor,
    isMultiColCoverGrid,
    discoverMangaImagesSmart,
    isAutoDetectedMangaPage,
    matchCustomSitePattern,
    getCustomMangaSiteDecision,
    isEffectiveMangaSite,
    getLastContextImage,
    isImageTranslated,
    resolveContextImageTarget,
    mountFixedImageSpinner,
    getLazyImageSrc,
    resolvePreloadRootMargin,
    resolveMangaConcurrency,
    getViewportPriorityBucket: _getViewportPriorityBucket,
    acquireMangaSlot,
    cancelQueuedMangaSlots,
  };
})(globalThis);
