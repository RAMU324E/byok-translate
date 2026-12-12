import {
  isInvalidMangaImageSrc,
  type MangaSiteSelectorRule,
} from "../../../shared/manga-sites";

const LAZY_ATTRS = [
  "data-original",
  "data-src",
  "data-lazy-src",
  "data-echo",
  "data-url",
  "data-img",
  "data-image",
  "data-actualsrc",
  "data-cfsrc",
] as const;

const PLACEHOLDER_RE =
  /^(?:data:image\/(?:gif|svg\+xml)|about:blank)|(?:^|[/_-])(sprite|loading|placeholder|blank|spacer)\.(?:gif|png|jpg|jpeg|webp|svg)(?:$|\?)/i;

const BAD_IMG_URL_RE =
  /(\.gif(?:$|\?)|\.svg(?:$|\?)|data:image\/svg|sprite\.(?:png|jpg)|loading\.(?:gif|png|svg)|\/100x100\/|user-profile|avatar|favicon|\/ads?\/|banner|\/thumbnails?\/|(?:^|\/)(?:thumb|thumbnail)\.(?:jpe?g|png|webp|avif)(?:$|\?))/i;

const GENERIC_UI_ALT_RE =
  /^(?:thumbnail|cover|poster|avatar|封面|缩略图|縮略圖|サムネイル)$/i;

const AD_ALT_RE = /광고|广告|廣告|\b(?:advertisement|sponsor(?:ed)?)\b/i;

const NEXT_LINK_SELECTORS = [
  'link[rel="next"][href]',
  'a[rel="next"][href]',
  "a#next[href]",
  "a.next[href]",
  "a.next-page[href]",
  'a[aria-label*="Next" i][href]',
  'a[title*="Next" i][href]',
] as const;

const NON_SINGLE_PAGE_NEXT_RE =
  /\b(?:chapter|episode|volume|series|post|article|prev(?:ious)?)\b|下一[话話章集篇]|上一[话話章集篇]|次の話|前の話|다음\s*화|이전\s*화|一覧|目録|목록/i;

const SKIP_NEXT_ANCHOR_ANCESTOR_SELECTOR =
  "header, footer, aside, .pagination, .page-numbers, .carousel, .slider, .swiper, .related, .recommend, .comment";

const SKIP_NEXT_ANCHOR_CLASS_RE =
  /(?:^|[-_\s])(?:pagination|page-numbers|carousel|slider|swiper|related|recommend(?:ed|ations?)?|comments?|sidebar)(?:$|[-_\s])/i;

const BAD_IMG_ANCESTOR_CLASS_RE =
  /(?:^|[-_\s])(?:related|recommend(?:ed|ations?)?|comments?|sidebar|thumbs?|thumbnails?|banners?|ads?|advert(?:isement)?)(?:$|[-_\s])/i;

const NON_READER_PATH_RE =
  /(?:^|\/)(?:home|library|updates|history|browse|search|catalog|popular|latest|ranking|recent)\/?$/i;

const PAGINATION_PATH_RE = /(?:^|\/)page\/\d+\/?$/i;

const READER_PATH_CONTEXT_RE =
  /(?:^|\/)(?:(?:chapter|chap|ch|episode|ep|vol|volume|issue)(?:[-_/.]?\d+(?:\/|$)|\/[^/])|posts?\/\d+(?:\/|$)|(?:read|reader|view|viewer|g|s|p)(?:[-_/.]?\d+(?:\/|$)|\/[^/])|[^/]*[-_.](?:chapter|chap|ch|episode|ep)[-_.]?\d+(?:\/|$))/i;

const DETAIL_PATH_RE =
  /^\/(?:manga|series|comic|comics|title|titles|manhwa|manhua|webtoon|book|books|work|works)(?:\/[^/]+(?:\/(?:info|details?|chapters?|episodes?|comments?|reviews?))?)?\/?$/i;

const CHAPTER_PREFIX_END_RE =
  /(?:^|[-_.])(?:chapter|chap|ch|episode|ep|vol|volume|issue|book|series|season)[-_.]?$/i;

const BARE_CHAPTER_KEYWORD_RE =
  /^(?:chapter|chap|ch|episode|ep|vol|volume|issue|book|series|season)$/i;

const CHAPTER_LINK_PATH_RE =
  /(?:^|\/|[-_.])(?:chapter|chap|ch|episode|ep)[-_/.]?\d+(?:\/|$)/i;

const CHAPTER_LINK_TEXT_RE =
  /^(?:ch(?:ap(?:ter)?)?\.?\s*\d+|ep(?:isode)?\.?\s*\d+|第\s*\d+\s*[话話章回集]|제?\s*\d+\s*화)\b/i;

const CATALOG_LINK_PATH_RE =
  /^\/(?:manga|series|comic|comics|title|titles|manhwa|manhua|webtoon|book|books|work|works|g|doujinshi|gallery)\/[^/?#]+\/?$/i;

const PAGE_QUERY_KEYS = ["p", "page", "pg", "idx", "index", "num", "pic"] as const;

const GENERIC_MAIN_IMG_SELECTORS = [
  "img#img",
  "img#image",
  "#image-container img",
  ".image-container img",
  "main img",
  "article img",
  "#content img",
] as const;

function stripHash(url: URL): string {
  return `${url.origin}${url.pathname}${url.search}`;
}

function hasReaderQueryParam(url: URL): boolean {
  for (const key of url.searchParams.keys()) {
    const k = key.toLowerCase();
    if (
      k === "post" ||
      k === "posts" ||
      k === "view" ||
      k === "chapter" ||
      k === "ch" ||
      k === "ep" ||
      k === "episode" ||
      k === "cid" ||
      k === "eid" ||
      k === "pid"
    ) {
      return true;
    }
  }
  const s = url.searchParams.get("s")?.toLowerCase();
  if (s === "view") return true;
  return false;
}

function isNonReaderUrl(url: URL): boolean {
  const pathname = url.pathname || "/";
  if (pathname === "/") {
    if (!url.search) return true;
    if (!hasReaderQueryParam(url)) {
      const pageVal =
        url.searchParams.get("page") ??
        url.searchParams.get("paged") ??
        url.searchParams.get("p");
      if (pageVal !== null && /^\d+$/.test(pageVal)) return true;
    }
  }

  if (NON_READER_PATH_RE.test(pathname) && !hasReaderQueryParam(url)) {
    return true;
  }

  if (PAGINATION_PATH_RE.test(pathname)) {
    const prefix = pathname.replace(PAGINATION_PATH_RE, "");
    if (!READER_PATH_CONTEXT_RE.test(prefix) && !hasReaderQueryParam(url)) {
      return true;
    }
  }

  const queryPage = url.searchParams.get("page") ?? url.searchParams.get("paged");
  if (
    queryPage !== null &&
    /^\d+$/.test(queryPage) &&
    !hasReaderQueryParam(url) &&
    !READER_PATH_CONTEXT_RE.test(pathname)
  ) {
    return true;
  }

  if (DETAIL_PATH_RE.test(pathname) && !hasReaderQueryParam(url)) {
    return true;
  }

  return false;
}

function resolveSameOriginNext(rawHref: string | null, base: URL): URL | null {
  const trimmed = String(rawHref || "").trim();
  if (!trimmed || trimmed.startsWith("#") || /^javascript:/i.test(trimmed)) {
    return null;
  }
  try {
    const resolved = new URL(trimmed, base.href);
    if (resolved.protocol !== "http:" && resolved.protocol !== "https:") {
      return null;
    }
    if (resolved.origin !== base.origin) return null;
    if (stripHash(resolved) === stripHash(base)) return null;
    if (isNonReaderUrl(resolved)) return null;
    return resolved;
  } catch {
    return null;
  }
}

function parseTrailingNumber(
  seg: string,
): { prefix: string; num: number; suffix: string } | null {
  const m = seg.match(/^(.*?)(\d+)(\.[a-z0-9]+)?$/i);
  if (!m) return null;
  return {
    prefix: (m[1] || "").toLowerCase(),
    num: Number(m[2]),
    suffix: (m[3] || "").toLowerCase(),
  };
}

function isSinglePageReaderProgression(base: URL, next: URL): boolean {
  if (isNonReaderUrl(base) || isNonReaderUrl(next)) return false;

  const baseNormPath = base.pathname.replace(/\/+$/, "") || "/";
  const nextNormPath = next.pathname.replace(/\/+$/, "") || "/";

  // 1. Same reader path with strictly incremented page query param (e.g. ?p=2, ?page=3)
  if (baseNormPath === nextNormPath) {
    for (const key of PAGE_QUERY_KEYS) {
      const nextRaw = next.searchParams.get(key);
      if (nextRaw === null || !/^\d+$/.test(nextRaw)) continue;
      const baseRaw = base.searchParams.get(key);
      const baseNum =
        baseRaw !== null && /^\d+$/.test(baseRaw) ? Number(baseRaw) : 1;
      if (Number(nextRaw) > baseNum) return true;
    }
    return false;
  }

  const baseSegs = baseNormPath.split("/").filter(Boolean);
  const nextSegs = nextNormPath.split("/").filter(Boolean);
  if (nextSegs.length === 0) return false;

  // 2. Shared path prefix where the trailing page number strictly increments
  if (baseSegs.length === nextSegs.length && baseSegs.length >= 2) {
    let sharedPrefix = true;
    for (let i = 0; i < baseSegs.length - 1; i++) {
      if (baseSegs[i]!.toLowerCase() !== nextSegs[i]!.toLowerCase()) {
        sharedPrefix = false;
        break;
      }
    }
    if (sharedPrefix) {
      const parentSeg = baseSegs[baseSegs.length - 2]!;
      const baseLast = parseTrailingNumber(baseSegs[baseSegs.length - 1]!);
      const nextLast = parseTrailingNumber(nextSegs[nextSegs.length - 1]!);
      if (
        baseLast &&
        nextLast &&
        baseLast.prefix === nextLast.prefix &&
        baseLast.suffix === nextLast.suffix &&
        nextLast.num > baseLast.num
      ) {
        // Reject chapter-to-chapter jumps like /chapter/1 -> /chapter/2, /chapter-1 -> /chapter-2, or /one-piece-chapter-1 -> /one-piece-chapter-2
        if (
          CHAPTER_PREFIX_END_RE.test(baseLast.prefix) ||
          (baseLast.prefix === "" && BARE_CHAPTER_KEYWORD_RE.test(parentSeg))
        ) {
          return false;
        }
        return true;
      }
    }
  }

  // 3. Page 1 omits suffix and page 2 appends `/2`, `/page-2`, `/p2`, or `/page/2`
  if (
    baseSegs.length >= 1 &&
    nextSegs.length > baseSegs.length &&
    nextSegs.length <= baseSegs.length + 2
  ) {
    let startsWithBase = true;
    for (let i = 0; i < baseSegs.length; i++) {
      if (baseSegs[i]!.toLowerCase() !== nextSegs[i]!.toLowerCase()) {
        startsWithBase = false;
        break;
      }
    }
    if (startsWithBase) {
      const extra = nextSegs.slice(baseSegs.length);
      if (extra.length === 1) {
        const parsed = parseTrailingNumber(extra[0]!);
        if (
          parsed &&
          parsed.num >= 2 &&
          !CHAPTER_PREFIX_END_RE.test(parsed.prefix) &&
          /^(?:|p|pg|page)[-_]?$/i.test(parsed.prefix)
        ) {
          return true;
        }
      } else if (
        extra.length === 2 &&
        /^(?:p|pg|page)$/i.test(extra[0]!) &&
        /^\d+$/.test(extra[1]!) &&
        Number(extra[1]) >= 2
      ) {
        return true;
      }
    }
  }

  return false;
}

function shouldSkipNextAnchor(el: Element): boolean {
  if (el.classList.contains("page-numbers")) return true;
  const rel = (el.getAttribute("rel") || "").toLowerCase();
  if (/\bprev\b/.test(rel)) return true;

  if (el.closest(SKIP_NEXT_ANCHOR_ANCESTOR_SELECTOR)) return true;

  let cur = el.parentElement;
  let depth = 0;
  while (cur && depth < 8) {
    if (cur.tagName === "BODY" || cur.tagName === "HTML") break;
    const cls = typeof cur.className === "string" ? cur.className : "";
    const id = cur.getAttribute("id") || "";
    if (
      (cls && SKIP_NEXT_ANCHOR_CLASS_RE.test(cls)) ||
      (id && SKIP_NEXT_ANCHOR_CLASS_RE.test(id))
    ) {
      return true;
    }
    cur = cur.parentElement;
    depth++;
  }
  return false;
}

/**
 * Find the next-page URL on a single-page manga/image reader (e.g. E-Hentai,
 * ExHentai, nhentai, Danbooru pools, or generic rel="next" single-page viewers).
 */
export function findNextPageUrl(doc: Document, currentUrl: string): string | null {
  let base: URL;
  try {
    base = new URL(currentUrl);
  } catch {
    return null;
  }
  if (base.protocol !== "http:" && base.protocol !== "https:") return null;

  const host = base.hostname.toLowerCase();

  // E-Hentai / ExHentai single-page viewer: /s/<hash>/<gid>-<page>
  if (/(?:^|\.)(?:e-hentai|exhentai)\.org$/i.test(host)) {
    const curMatch = base.pathname.match(/\/s\/[0-9a-f]+\/(\d+)-(\d+)/i);
    if (!curMatch) return null;
    const nextEl = doc.querySelector<HTMLAnchorElement>("a#next[href]");
    const next = resolveSameOriginNext(nextEl?.getAttribute("href") ?? null, base);
    if (!next) return null;
    const nextMatch = next.pathname.match(/\/s\/[0-9a-f]+\/(\d+)-(\d+)/i);
    if (!nextMatch) return null;
    // Must stay in the same gallery and strictly advance page number (prevents last-page ?nl= self-loop)
    if (nextMatch[1] !== curMatch[1] || Number(nextMatch[2]) <= Number(curMatch[2])) {
      return null;
    }
    return next.href;
  }

  // nhentai single-page viewer: /g/<id>/<page>/
  if (/(?:^|\.)nhentai\.(?:net|to|xxx|com)$/i.test(host)) {
    const curMatch = base.pathname.match(/\/g\/(\d+)\/(\d+)\/?$/i);
    if (!curMatch) return null;
    const nextEl = doc.querySelector<HTMLAnchorElement>(
      "a.next[href], #image-container a[href]",
    );
    const next = resolveSameOriginNext(nextEl?.getAttribute("href") ?? null, base);
    if (!next) return null;
    const nextMatch = next.pathname.match(/\/g\/(\d+)\/(\d+)\/?$/i);
    if (!nextMatch) return null;
    if (nextMatch[1] !== curMatch[1] || Number(nextMatch[2]) <= Number(curMatch[2])) {
      return null;
    }
    return next.href;
  }

  // Booru post pages: only follow pool/sequence next links to another post
  if (
    /(?:^|\.)(?:danbooru\.donmai\.us|gelbooru\.com|safebooru\.org|yande\.re|konachan\.com)$/i.test(
      host,
    )
  ) {
    const nextEl = doc.querySelector<HTMLAnchorElement>(
      'a.next[href*="/posts/"], a.next[href*="s=view"]',
    );
    const next = resolveSameOriginNext(nextEl?.getAttribute("href") ?? null, base);
    return next ? next.href : null;
  }

  // Generic single-page readers with explicit next link
  if (isNonReaderUrl(base)) return null;

  for (const selector of NEXT_LINK_SELECTORS) {
    const els = doc.querySelectorAll<HTMLElement>(selector);
    for (const el of els) {
      if (el.tagName === "A") {
        if (shouldSkipNextAnchor(el)) continue;
        const hintText = `${el.textContent || ""} ${el.getAttribute("aria-label") || ""} ${el.getAttribute("title") || ""}`;
        if (NON_SINGLE_PAGE_NEXT_RE.test(hintText)) continue;
        const next = resolveSameOriginNext(el.getAttribute("href"), base);
        if (next) return next.href;
      } else if (el.tagName === "LINK") {
        const next = resolveSameOriginNext(el.getAttribute("href"), base);
        if (next && isSinglePageReaderProgression(base, next)) {
          return next.href;
        }
      }
    }
  }

  return null;
}

function hasBadImgClassOrId(el: Element): boolean {
  const cls = typeof el.className === "string" ? el.className : "";
  if (cls && BAD_IMG_ANCESTOR_CLASS_RE.test(cls)) return true;
  const id = el.getAttribute("id") || "";
  if (id && BAD_IMG_ANCESTOR_CLASS_RE.test(id)) return true;
  return false;
}

function resolveImgUrl(
  img: Element,
  baseUrl: string,
  siteRules: readonly MangaSiteSelectorRule[],
): string | null {
  const alt = (img.getAttribute("alt") || "").trim();
  if (alt && (GENERIC_UI_ALT_RE.test(alt) || AD_ALT_RE.test(alt))) {
    return null;
  }
  const attrW = Number(img.getAttribute("width"));
  const attrH = Number(img.getAttribute("height"));
  if (
    (Number.isFinite(attrW) && attrW > 0 && attrW < 120) ||
    (Number.isFinite(attrH) && attrH > 0 && attrH < 120)
  ) {
    return null;
  }
  let raw = "";
  for (const attr of LAZY_ATTRS) {
    const val = img.getAttribute(attr)?.trim();
    if (val && !PLACEHOLDER_RE.test(val) && !BAD_IMG_URL_RE.test(val)) {
      raw = val;
      break;
    }
  }
  if (!raw) {
    raw = img.getAttribute("src")?.trim() ?? "";
  }
  if (!raw || PLACEHOLDER_RE.test(raw) || BAD_IMG_URL_RE.test(raw)) {
    return null;
  }
  let resolved: string;
  try {
    const u = new URL(raw, baseUrl);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    resolved = u.href;
  } catch {
    return null;
  }
  if (siteRules.length > 0 && isInvalidMangaImageSrc(resolved, siteRules)) {
    return null;
  }
  return resolved;
}

function isInsideExcludedRegion(el: Element): boolean {
  if (hasBadImgClassOrId(el)) return true;
  let cur = el.parentElement;
  let depth = 0;
  while (cur && depth < 6) {
    const tag = cur.tagName;
    if (tag === "HEADER" || tag === "FOOTER" || tag === "NAV" || tag === "ASIDE") {
      return true;
    }
    if (
      tag === "MAIN" ||
      cur.getAttribute("role") === "main" ||
      tag === "BODY" ||
      tag === "HTML"
    ) {
      break;
    }
    if (hasBadImgClassOrId(cur)) {
      return true;
    }
    cur = cur.parentElement;
    depth++;
  }
  return false;
}

function isInsideNonMainWidget(el: Element): boolean {
  let cur: Element | null = el.parentElement;
  let depth = 0;
  while (cur && depth < 8) {
    const tag = cur.tagName;
    if (tag === "HEADER" || tag === "FOOTER" || tag === "NAV" || tag === "ASIDE") {
      return true;
    }
    if (tag === "MAIN" || cur.getAttribute("role") === "main" || tag === "BODY") {
      break;
    }
    if (hasBadImgClassOrId(cur)) {
      return true;
    }
    cur = cur.parentElement;
    depth++;
  }
  return false;
}

function isDetailOrCatalogDocument(doc: Document, pageUrl: URL): boolean {
  const root = doc.querySelector("main, [role='main']") || doc.body;
  if (!root) return false;

  const chapterHrefs = new Set<string>();
  const catalogHrefs = new Set<string>();

  const anchors = root.querySelectorAll<HTMLAnchorElement>("a[href]");
  for (const a of anchors) {
    if (isInsideNonMainWidget(a)) continue;
    const rawHref = (a.getAttribute("href") || "").trim();
    if (!rawHref || rawHref.startsWith("#") || /^javascript:/i.test(rawHref)) continue;

    let resolved: URL;
    try {
      resolved = new URL(rawHref, pageUrl.href);
    } catch {
      continue;
    }
    if (resolved.protocol !== "http:" && resolved.protocol !== "https:") continue;

    const key = stripHash(resolved);
    const text = (a.textContent || "").trim();

    if (CHAPTER_LINK_PATH_RE.test(resolved.pathname) || CHAPTER_LINK_TEXT_RE.test(text)) {
      chapterHrefs.add(key);
      if (chapterHrefs.size >= 5) return true;
    }

    if (CATALOG_LINK_PATH_RE.test(resolved.pathname)) {
      catalogHrefs.add(key);
      if (catalogHrefs.size >= 8) return true;
    } else if (resolved.origin === pageUrl.origin) {
      const img = a.querySelector("img");
      if (img) {
        const imgId = (img.getAttribute("id") || "").toLowerCase();
        const attrW = Number(img.getAttribute("width"));
        const attrH = Number(img.getAttribute("height"));
        const isTiny =
          (Number.isFinite(attrW) && attrW > 0 && attrW < 80) ||
          (Number.isFinite(attrH) && attrH > 0 && attrH < 80);
        const imgSrc = (
          img.getAttribute("data-src") ||
          img.getAttribute("src") ||
          ""
        ).trim();
        const isIconOrVector =
          /(?:\.svg(?:$|\?)|\.gif(?:$|\?)|data:image\/(?:svg|gif)|(?:^|[/_-])icons?(?:[._/-]|$))/i.test(
            imgSrc,
          );
        if (imgId !== "img" && imgId !== "image" && !isTiny && !isIconOrVector) {
          catalogHrefs.add(key);
          if (catalogHrefs.size >= 8) return true;
        }
      }
    }
  }

  return false;
}

/**
 * Parse a fetched single-page reader HTML document to extract the primary manga
 * image URL and the following page URL (for rolling lookahead pre-translation).
 */
export function extractPrimaryImageFromHtml(
  html: string,
  pageUrl: string,
  siteRules: readonly MangaSiteSelectorRule[] = [],
): { imageUrl: string | null; nextUrl: string | null } {
  if (!html || !pageUrl) return { imageUrl: null, nextUrl: null };

  let parsedPageUrl: URL;
  try {
    parsedPageUrl = new URL(pageUrl);
  } catch {
    return { imageUrl: null, nextUrl: null };
  }
  if (parsedPageUrl.protocol !== "http:" && parsedPageUrl.protocol !== "https:") {
    return { imageUrl: null, nextUrl: null };
  }
  if (isNonReaderUrl(parsedPageUrl)) {
    return { imageUrl: null, nextUrl: null };
  }

  const doc = new DOMParser().parseFromString(html, "text/html");
  if (isDetailOrCatalogDocument(doc, parsedPageUrl)) {
    return { imageUrl: null, nextUrl: null };
  }

  const nextUrl = findNextPageUrl(doc, pageUrl);

  for (const rule of siteRules) {
    for (const selector of rule.imageSelectors) {
      let nodes: NodeListOf<Element>;
      try {
        nodes = doc.querySelectorAll(selector);
      } catch {
        continue;
      }
      for (const node of nodes) {
        if (node.tagName !== "IMG") continue;
        if (isInsideExcludedRegion(node)) continue;
        const url = resolveImgUrl(node, pageUrl, siteRules);
        if (url) return { imageUrl: url, nextUrl };
      }
    }
  }

  for (const selector of GENERIC_MAIN_IMG_SELECTORS) {
    let nodes: NodeListOf<Element>;
    try {
      nodes = doc.querySelectorAll(selector);
    } catch {
      continue;
    }
    for (const node of nodes) {
      if (node.tagName !== "IMG") continue;
      if (isInsideExcludedRegion(node)) continue;
      const url = resolveImgUrl(node, pageUrl, siteRules);
      if (url) return { imageUrl: url, nextUrl };
    }
  }

  return { imageUrl: null, nextUrl };
}
