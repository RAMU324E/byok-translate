// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import {
  getMangaSiteSelectorRules,
  hostMatchesPattern,
  MANGA_SITE_SELECTORS,
  matchMangaHost,
} from "../../../shared/manga-sites";
import { extractPrimaryImageFromHtml, findNextPageUrl } from "./lookahead";

describe("single-page manga lookahead helpers", () => {
  it("resolves E-Hentai next page link and stops on last page loop or gallery link", () => {
    const parser = new DOMParser();
    const doc1 = parser.parseFromString(
      `<html><body><a id="next" href="https://e-hentai.org/s/deadbeef01/12345-2">Next</a><img id="img" src="https://hath.network/h/page1.jpg"></body></html>`,
      "text/html",
    );
    expect(findNextPageUrl(doc1, "https://e-hentai.org/s/aaaa000001/12345-1")).toBe(
      "https://e-hentai.org/s/deadbeef01/12345-2",
    );

    // Last page: #next points back to same URL -> must stop
    const docLastSame = parser.parseFromString(
      `<html><body><a id="next" href="https://e-hentai.org/s/deadbeef02/12345-20">Next</a></body></html>`,
      "text/html",
    );
    expect(
      findNextPageUrl(docLastSame, "https://e-hentai.org/s/deadbeef02/12345-20"),
    ).toBeNull();

    // Last page pointing to gallery index /g/... -> must stop
    const docLastGallery = parser.parseFromString(
      `<html><body><a id="next" href="https://e-hentai.org/g/12345/abcdef/">Back</a></body></html>`,
      "text/html",
    );
    expect(
      findNextPageUrl(docLastGallery, "https://e-hentai.org/s/deadbeef02/12345-20"),
    ).toBeNull();

    // Last page with ?nl=... reload parameter on same page number -> must stop
    const docLastNl = parser.parseFromString(
      `<html><body><a id="next" href="https://e-hentai.org/s/deadbeef02/12345-20?nl=999">Next</a></body></html>`,
      "text/html",
    );
    expect(
      findNextPageUrl(docLastNl, "https://e-hentai.org/s/deadbeef02/12345-20"),
    ).toBeNull();

    // nhentai.com strictly advances page number within same gallery
    const nhDoc = parser.parseFromString(
      `<html><body><a class="next" href="/g/555/2/">Next</a></body></html>`,
      "text/html",
    );
    expect(findNextPageUrl(nhDoc, "https://nhentai.com/g/555/1/")).toBe(
      "https://nhentai.com/g/555/2/",
    );
    expect(findNextPageUrl(nhDoc, "https://nhentai.com/g/555/2/")).toBeNull();
  });

  it("skips generic Next Chapter links and rejects tiny explicit-dimension images", () => {
    const parser = new DOMParser();
    const chapDoc = parser.parseFromString(
      `<html><body><a class="next" href="/manga/foo/chapter-2">Next Chapter</a><a title="下一话" href="/manga/foo/ch2">下一话</a></body></html>`,
      "text/html",
    );
    expect(findNextPageUrl(chapDoc, "https://reader.test/manga/foo/chapter-1")).toBeNull();

    const tinyHtml = `
      <html><body>
        <main>
          <img src="https://reader.test/icon.png" width="64" height="64" />
          <img src="https://reader.test/real-page.jpg" width="900" height="1300" />
        </main>
      </body></html>
    `;
    expect(extractPrimaryImageFromHtml(tinyHtml, "https://reader.test/p/1")).toEqual({
      imageUrl: "https://reader.test/real-page.jpg",
      nextUrl: null,
    });
  });

  it("extracts E-Hentai and Danbooru primary images and chained next URLs from HTML", () => {
    const ehRules = getMangaSiteSelectorRules("e-hentai.org");
    const ehHtml = `
      <html><body>
        <div id="i3">
          <a id="next" href="/s/bbbb2222/12345-3">
            <img id="img" src="https://hath.network/h/p2.jpg" />
          </a>
        </div>
      </body></html>
    `;
    expect(
      extractPrimaryImageFromHtml(ehHtml, "https://e-hentai.org/s/aaaa1111/12345-2", ehRules),
    ).toEqual({
      imageUrl: "https://hath.network/h/p2.jpg",
      nextUrl: "https://e-hentai.org/s/bbbb2222/12345-3",
    });

    const danbooruRules = getMangaSiteSelectorRules("danbooru.donmai.us");
    const danbooruHtml = `
      <html><body>
        <section class="image-container">
          <picture>
            <img id="image" src="https://cdn.donmai.us/sample/p2.jpg" />
          </picture>
        </section>
        <a class="next" href="/posts/12745070?q=pool%3A123">next</a>
      </body></html>
    `;
    expect(
      extractPrimaryImageFromHtml(
        danbooruHtml,
        "https://danbooru.donmai.us/posts/12745069?q=pool%3A123",
        danbooruRules,
      ),
    ).toEqual({
      imageUrl: "https://cdn.donmai.us/sample/p2.jpg",
      nextUrl: "https://danbooru.donmai.us/posts/12745070?q=pool%3A123",
    });
  });

  it("rejects cross-origin next links and ignores header/aside images in generic fallback", () => {
    const html = `
      <html>
        <head><link rel="next" href="https://evil.other/page-2" /></head>
        <body>
          <header><img src="/logo.png" /></header>
          <aside><img src="https://reader.test/ad.jpg" /></aside>
          <main><img data-src="https://reader.test/pages/02.webp" src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7" /></main>
          <a rel="next" href="/chapter/1/page/3">Next</a>
        </body>
      </html>
    `;
    expect(extractPrimaryImageFromHtml(html, "https://reader.test/chapter/1/page/2")).toEqual({
      imageUrl: "https://reader.test/pages/02.webp",
      nextUrl: "https://reader.test/chapter/1/page/3",
    });
  });

  it("does not let a Next Chapter link shadow a subsequent Next Page link with the same selector", () => {
    const parser = new DOMParser();
    const doc = parser.parseFromString(
      `<html><body>
        <nav><a class="next" href="/manga/foo/chapter-2">Next Chapter</a></nav>
        <div class="pager"><a class="next" href="/manga/foo/chapter-1/page-2">Next Page</a></div>
      </body></html>`,
      "text/html",
    );
    expect(findNextPageUrl(doc, "https://reader.test/manga/foo/chapter-1/page-1")).toBe(
      "https://reader.test/manga/foo/chapter-1/page-2",
    );
  });

  it("rejects non-reader paths, pagination/carousel/sidebar links, and JP/KR chapter nav in findNextPageUrl", () => {
    const parser = new DOMParser();

    // Non-reader destination paths must be rejected
    for (const badHref of [
      "/home",
      "/library/",
      "/updates",
      "/history",
      "/browse",
      "/search?q=test",
      "/catalog",
      "/popular",
      "/latest",
      "/ranking",
      "/recent",
      "/page/2/",
      "/manga/page/2/",
      "/?page=2",
      "/manga/one-piece/",
    ]) {
      const doc = parser.parseFromString(
        `<html><body><a rel="next" href="${badHref}">Next</a></body></html>`,
        "text/html",
      );
      expect(findNextPageUrl(doc, "https://reader.test/chapter/1/page/1"), badHref).toBeNull();
    }

    // Anchors inside excluded containers or with page-numbers / rel="prev" must be skipped
    const containerDoc = parser.parseFromString(
      `<html><body>
        <header><a class="next" href="/chapter/1/page/2">Next</a></header>
        <footer><a class="next" href="/chapter/1/page/2">Next</a></footer>
        <aside><a class="next" href="/chapter/1/page/2">Next</a></aside>
        <div class="pagination"><a class="next" href="/chapter/1/page/2">Next</a></div>
        <div class="page-numbers"><a class="next" href="/chapter/1/page/2">Next</a></div>
        <div class="carousel"><a class="next" href="/chapter/1/page/2">Next</a></div>
        <div class="slider"><a class="next" href="/chapter/1/page/2">Next</a></div>
        <div class="swiper"><a class="next" href="/chapter/1/page/2">Next</a></div>
        <div class="related"><a class="next" href="/chapter/1/page/2">Next</a></div>
        <div class="recommend"><a class="next" href="/chapter/1/page/2">Next</a></div>
        <div class="comment"><a class="next" href="/chapter/1/page/2">Next</a></div>
        <a class="next page-numbers" href="/chapter/1/page/2">Next</a>
        <a class="next" rel="prev" href="/chapter/1/page/2">Next</a>
      </body></html>`,
      "text/html",
    );
    expect(findNextPageUrl(containerDoc, "https://reader.test/chapter/1/page/1")).toBeNull();

    // JP / KR chapter and index navigation labels must be skipped
    for (const label of ["次の話", "前の話", "다음화", "이전화", "一覧", "目録", "목록"]) {
      const doc = parser.parseFromString(
        `<html><body><a class="next" href="/chapter/2/page/1">${label}</a></body></html>`,
        "text/html",
      );
      expect(findNextPageUrl(doc, "https://reader.test/chapter/1/page/1"), label).toBeNull();
    }
  });

  it("validates link[rel=next] strictly as single-page reader progression", () => {
    const parser = new DOMParser();

    // Valid single-page progressions
    const okPath = parser.parseFromString(
      `<html><head><link rel="next" href="/chapter/1/page/3" /></head><body></body></html>`,
      "text/html",
    );
    expect(findNextPageUrl(okPath, "https://reader.test/chapter/1/page/2")).toBe(
      "https://reader.test/chapter/1/page/3",
    );

    const okQuery = parser.parseFromString(
      `<html><head><link rel="next" href="/chapter/1?p=2" /></head><body></body></html>`,
      "text/html",
    );
    expect(findNextPageUrl(okQuery, "https://reader.test/chapter/1?p=1")).toBe(
      "https://reader.test/chapter/1?p=2",
    );

    const okPage1To2 = parser.parseFromString(
      `<html><head><link rel="next" href="/chapter/1/page/2" /></head><body></body></html>`,
      "text/html",
    );
    expect(findNextPageUrl(okPage1To2, "https://reader.test/chapter/1")).toBe(
      "https://reader.test/chapter/1/page/2",
    );

    const okChapterNumPage = parser.parseFromString(
      `<html><head><link rel="next" href="/manga/foo/chapter-1/2" /></head><body></body></html>`,
      "text/html",
    );
    expect(findNextPageUrl(okChapterNumPage, "https://reader.test/manga/foo/chapter-1/1")).toBe(
      "https://reader.test/manga/foo/chapter-1/2",
    );

    const okFlatChapterPage = parser.parseFromString(
      `<html><head><link rel="next" href="/one-piece-chapter-1/page/2" /></head><body></body></html>`,
      "text/html",
    );
    expect(findNextPageUrl(okFlatChapterPage, "https://reader.test/one-piece-chapter-1/page/1")).toBe(
      "https://reader.test/one-piece-chapter-1/page/2",
    );

    // Invalid link[rel=next]: archive pagination, chapter jump, or catalog jump
    const badArchive = parser.parseFromString(
      `<html><head><link rel="next" href="/page/2/" /></head><body></body></html>`,
      "text/html",
    );
    expect(findNextPageUrl(badArchive, "https://reader.test/")).toBeNull();

    const badQueryArchive = parser.parseFromString(
      `<html><head><link rel="next" href="/?page=2" /></head><body></body></html>`,
      "text/html",
    );
    expect(findNextPageUrl(badQueryArchive, "https://reader.test/?page=1")).toBeNull();

    const badPostsList = parser.parseFromString(
      `<html><head><link rel="next" href="/posts?page=2" /></head><body><a class="next" href="/posts/page/2">Next</a></body></html>`,
      "text/html",
    );
    expect(findNextPageUrl(badPostsList, "https://reader.test/posts?page=1")).toBeNull();

    const badChapterJump = parser.parseFromString(
      `<html><head><link rel="next" href="/manga/foo/chapter-2" /></head><body></body></html>`,
      "text/html",
    );
    expect(findNextPageUrl(badChapterJump, "https://reader.test/manga/foo/chapter-1")).toBeNull();

    const badFlatChapterJump = parser.parseFromString(
      `<html><head><link rel="next" href="/read/one-piece-chapter-2" /></head><body></body></html>`,
      "text/html",
    );
    expect(findNextPageUrl(badFlatChapterJump, "https://reader.test/read/one-piece-chapter-1")).toBeNull();

    const badCatalogJump = parser.parseFromString(
      `<html><head><link rel="next" href="/manga/foo/" /></head><body></body></html>`,
      "text/html",
    );
    expect(findNextPageUrl(badCatalogJump, "https://reader.test/chapter/1/page/10")).toBeNull();

    // Non-reader base URL must not follow generic anchor next links either
    const nonReaderBaseDoc = parser.parseFromString(
      `<html><body><a class="next" href="/chapter/1/page/2">Next</a></body></html>`,
      "text/html",
    );
    expect(findNextPageUrl(nonReaderBaseDoc, "https://reader.test/manga/one-piece/")).toBeNull();
  });

  it("filters thumbnail/ad URLs, bad alt attributes, bad ancestor containers, and detail/catalog documents", () => {
    const filteredHtml = `
      <html><body>
        <main>
          <img src="https://reader.test/thumbnails/p1.jpg" />
          <img src="https://reader.test/media/thumb.webp?v=1" />
          <img src="https://reader.test/media/thumbnail.jpg" />
          <img src="https://reader.test/p-ui1.jpg" alt="cover" />
          <img src="https://reader.test/p-ui2.jpg" alt="サムネイル" />
          <img src="https://reader.test/p-ui3.jpg" alt="封面" />
          <img src="https://reader.test/p-ad1.jpg" alt="배너 광고" />
          <img src="https://reader.test/p-ad2.jpg" alt="精选广告" />
          <div class="related-list"><img src="https://reader.test/rel.jpg" /></div>
          <div class="recommend-box"><img src="https://reader.test/rec.jpg" /></div>
          <div class="comment-body"><img src="https://reader.test/cmt.jpg" /></div>
          <div class="sidebar-widget"><img src="https://reader.test/side.jpg" /></div>
          <div class="thumb-wrap"><img src="https://reader.test/th.jpg" /></div>
          <div class="ad-banner"><img src="https://reader.test/promo.jpg" /></div>
          <img src="https://reader.test/pages/real-01.jpg" alt="Page 1" />
        </main>
      </body></html>
    `;
    expect(extractPrimaryImageFromHtml(filteredHtml, "https://reader.test/chapter/1/page/1")).toEqual({
      imageUrl: "https://reader.test/pages/real-01.jpg",
      nextUrl: null,
    });

    // Reject non-reader pageUrl directly
    const simpleReaderHtml = `<html><body><main><img src="https://reader.test/pages/01.jpg" /></main></body></html>`;
    expect(extractPrimaryImageFromHtml(simpleReaderHtml, "https://reader.test/manga/one-piece/")).toEqual({
      imageUrl: null,
      nextUrl: null,
    });
    expect(extractPrimaryImageFromHtml(simpleReaderHtml, "https://reader.test/latest")).toEqual({
      imageUrl: null,
      nextUrl: null,
    });

    // Reject manga detail page with >= 5 chapter links in main body
    const detailHtml = `
      <html><body>
        <main>
          <img src="https://reader.test/series-hero.jpg" />
          <ul>
            <li><a href="/read/foo/chapter-1">Chapter 1</a></li>
            <li><a href="/read/foo/chapter-2">Chapter 2</a></li>
            <li><a href="/read/foo/chapter-3">Chapter 3</a></li>
            <li><a href="/read/foo/chapter-4">Chapter 4</a></li>
            <li><a href="/read/foo/chapter-5">Chapter 5</a></li>
          </ul>
        </main>
      </body></html>
    `;
    expect(extractPrimaryImageFromHtml(detailHtml, "https://reader.test/read/foo")).toEqual({
      imageUrl: null,
      nextUrl: null,
    });

    // Reject catalog page with >= 8 catalog links in main body
    const catalogLinks = Array.from(
      { length: 8 },
      (_, i) => `<a href="/manga/series-${i + 1}/">Series ${i + 1}</a>`,
    ).join("");
    const catalogHtml = `
      <html><body>
        <main>
          <img src="https://reader.test/hero.jpg" />
          <div class="grid">${catalogLinks}</div>
        </main>
      </body></html>
    `;
    expect(extractPrimaryImageFromHtml(catalogHtml, "https://reader.test/archive/2026")).toEqual({
      imageUrl: null,
      nextUrl: null,
    });

    // Do NOT reject a legitimate reader page that has >= 8 links inside a .related widget
    const readerWithRelated = `
      <html><body>
        <main>
          <img src="https://reader.test/pages/real-02.jpg" />
          <div class="related">${catalogLinks}</div>
        </main>
      </body></html>
    `;
    expect(
      extractPrimaryImageFromHtml(readerWithRelated, "https://reader.test/chapter/1/page/2"),
    ).toEqual({
      imageUrl: "https://reader.test/pages/real-02.jpg",
      nextUrl: null,
    });

    // Body/HTML utility classes like `no-sidebar comments-open` must NOT wipe out reader images
    const bodyClassHtml = `
      <html class="has-sidebar">
        <body class="no-sidebar comments-open">
          <div id="content"><img src="https://reader.test/pages/real-03.jpg" /></div>
        </body>
      </html>
    `;
    expect(
      extractPrimaryImageFromHtml(bodyClassHtml, "https://reader.test/chapter/1/page/3"),
    ).toEqual({
      imageUrl: "https://reader.test/pages/real-03.jpg",
      nextUrl: null,
    });

    // Cross-origin or tiny icon a>img links must NOT trigger catalog rejection
    const readerWithIcons = `
      <html><body>
        <main>
          <img src="https://reader.test/pages/real-04.jpg" />
          ${Array.from(
            { length: 10 },
            (_, i) =>
              `<a href="https://external.test/share/${i}"><img src="https://reader.test/icons/share-${i}.svg" width="24" height="24" /></a>`,
          ).join("")}
        </main>
      </body></html>
    `;
    expect(
      extractPrimaryImageFromHtml(readerWithIcons, "https://reader.test/chapter/1/page/4"),
    ).toEqual({
      imageUrl: "https://reader.test/pages/real-04.jpg",
      nextUrl: null,
    });
  });
});

describe("manga-sites port/path/IPv6 matching & selector hygiene", () => {
  it("supports port-aware and path-aware custom site matching while staying backwards compatible", () => {
    // Port-specific custom rule
    expect(
      matchMangaHost("192.168.31.120", "192.168.31.120:4567", {
        host: "192.168.31.120:4567",
        pathname: "/manga/1",
      }),
    ).toEqual({ matched: true, excluded: false, source: "custom" });

    expect(
      matchMangaHost("192.168.31.120", "192.168.31.120:4567", {
        host: "192.168.31.120:8080",
        pathname: "/manga/1",
      }),
    ).toEqual({ matched: false, excluded: false, source: "none" });

    expect(
      matchMangaHost("192.168.31.120", "192.168.31.120:4567", {
        host: "192.168.31.120",
        pathname: "/manga/1",
      }),
    ).toEqual({ matched: false, excluded: false, source: "none" });

    // Host-only rule matches regardless of port
    expect(
      matchMangaHost("192.168.31.120", "192.168.31.120", {
        host: "192.168.31.120:4567",
        pathname: "/anything",
      }),
    ).toEqual({ matched: true, excluded: false, source: "custom" });

    // Port + path custom include
    expect(
      matchMangaHost("192.168.31.120", "192.168.31.120:4567/manga/*", {
        host: "192.168.31.120:4567",
        pathname: "/manga/42/chapter/1",
      }),
    ).toEqual({ matched: true, excluded: false, source: "custom" });

    expect(
      matchMangaHost("192.168.31.120", "192.168.31.120:4567/manga/*", {
        host: "192.168.31.120:4567",
        pathname: "/library",
      }),
    ).toEqual({ matched: false, excluded: false, source: "none" });

    // Path-scoped exclusion only excludes matching paths, not the whole host
    expect(
      matchMangaHost("rawkuma.net", "-rawkuma.net/manga/*", {
        host: "rawkuma.net",
        pathname: "/manga/one-piece/",
      }),
    ).toEqual({ matched: false, excluded: true, source: "none" });

    expect(
      matchMangaHost("rawkuma.net", "-rawkuma.net/manga/*", {
        host: "rawkuma.net",
        pathname: "/one-piece-chapter-1/",
      }),
    ).toEqual({ matched: true, excluded: false, source: "builtin" });

    // Default ports :80 / :443 via protocol option & multi-slash root collapse
    expect(
      matchMangaHost("example.com", "http://example.com:80", {
        host: "example.com",
        pathname: "/reader/1",
        protocol: "http:",
      }),
    ).toEqual({ matched: true, excluded: false, source: "custom" });

    expect(
      matchMangaHost("example.com", "http://example.com:80", {
        host: "example.com",
        pathname: "/reader/1",
        protocol: "https:",
      }),
    ).toEqual({ matched: false, excluded: false, source: "none" });

    expect(
      matchMangaHost("example.com", "https://example.com:443", {
        host: "example.com",
        pathname: "/reader/1",
        protocol: "https:",
      }),
    ).toEqual({ matched: true, excluded: false, source: "custom" });

    expect(
      matchMangaHost("example.com", "example.com///", {
        host: "example.com",
        pathname: "/chapter/1",
      }),
    ).toEqual({ matched: true, excluded: false, source: "custom" });

    // Backwards-compatible calls without opts
    expect(matchMangaHost("rawkuma.net")).toEqual({
      matched: true,
      excluded: false,
      source: "builtin",
    });
    expect(matchMangaHost("example.com", "example.com")).toEqual({
      matched: true,
      excluded: false,
      source: "custom",
    });
  });

  it("handles bare and bracketed IPv6 addresses safely without corrupting colons", () => {
    expect(hostMatchesPattern("::1", "::1")).toBe(true);
    expect(hostMatchesPattern("::1", "::2")).toBe(false);
    expect(hostMatchesPattern("[::1]", "::1")).toBe(true);
    expect(hostMatchesPattern("2001:db8::1", "2001:db8::1")).toBe(true);
    expect(hostMatchesPattern("2001:db8::1", "2001:db8::2")).toBe(false);

    expect(
      matchMangaHost("::1", "[::1]:4567", { host: "[::1]:4567", pathname: "/" }),
    ).toEqual({ matched: true, excluded: false, source: "custom" });

    expect(
      matchMangaHost("[::1]", "[::1]:4567", { host: "[::1]:9999", pathname: "/" }),
    ).toEqual({ matched: false, excluded: false, source: "none" });
  });

  it("prunes harmful broad selectors, keeps rules non-empty, and omits v-comic when dedicated rules match", () => {
    expect(MANGA_SITE_SELECTORS.length).toBeGreaterThanOrEqual(100);
    for (const rule of MANGA_SITE_SELECTORS) {
      expect(rule.imageSelectors.length, `empty rule: ${rule.id}`).toBeGreaterThan(0);
    }

    // Dedicated sites must NOT have v-comic appended
    for (const host of [
      "nhentai.net",
      "asuracomic.net",
      "18comic.vip",
      "atsu.moe",
      "danbooru.donmai.us",
    ]) {
      const rules = getMangaSiteSelectorRules(host);
      expect(rules.length, host).toBeGreaterThan(0);
      expect(rules.some((r) => r.id === "v-comic"), host).toBe(false);
    }

    // Catch-all-only hosts still fall back to v-comic with fixed selector & pruned junk
    const rawkumaRules = getMangaSiteSelectorRules("rawkuma.net");
    expect(rawkumaRules.map((r) => r.id)).toEqual(["v-comic"]);
    const vComicSelectors = rawkumaRules[0]!.imageSelectors;
    expect(vComicSelectors).toContain("[data-reader-page] img");
    expect(vComicSelectors).not.toContain("data-reader-page img");
    expect(vComicSelectors).not.toContain("img.v-img");
    expect(vComicSelectors).not.toContain("amp-img img");
    expect(vComicSelectors).not.toContain(".gallery-item img");
    expect(vComicSelectors).not.toContain("div > img[alt='preview']");

    // Spot-check pruned selectors on dedicated rules (and Pixiv desktop selector kept)
    const pixivSelectors = getMangaSiteSelectorRules("www.pixiv.net").flatMap(
      (r) => r.imageSelectors,
    );
    expect(pixivSelectors).not.toContain(".work-thumb");
    expect(pixivSelectors).toContain('[role="presentation"] img');

    const cmoaSelectors = getMangaSiteSelectorRules("www.cmoa.jp").flatMap(
      (r) => r.imageSelectors,
    );
    expect(cmoaSelectors).toContain(".pt-img img");
    expect(cmoaSelectors).not.toContain(".slick-slide img");
    expect(cmoaSelectors).not.toContain("img[id*='r-bannerImg-after_viewer']");
  });
});
