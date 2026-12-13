import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import {
  BUILTIN_RULE_STATS,
  builtinRules,
} from "./builtin-rules";
import { generatedRules, portedWebRules } from "./builtin-rules/index";
import { matchRule, validateRule } from "./match";
import {
  BUILTIN_MANGA_DOMAINS,
  getMangaSiteSelectorRules,
  isInvalidMangaImageSrc,
  MANGA_SITE_SELECTORS,
  matchMangaHost,
} from "../../shared/manga-sites";
import type { Rule } from "../../shared/types";

const META_ONLY_KEYS = new Set([
  "id",
  "matches",
  "excludeMatches",
  "selectorMatches",
]);

function hasEffectiveFields(rule: Rule): boolean {
  return Object.entries(rule).some(
    ([key, value]) => !META_ONLY_KEYS.has(key) && value !== undefined,
  );
}

describe("v1 full parity builtin webpage rules", () => {
  it("validates 100% of builtinRules with zero schema errors and unique IDs", () => {
    expect(portedWebRules.length).toBeGreaterThanOrEqual(450);
    expect(BUILTIN_RULE_STATS.total).toBe(builtinRules.length);
    expect(BUILTIN_RULE_STATS.generated).toBe(generatedRules.length);
    expect(BUILTIN_RULE_STATS.handWritten).toBe(12);

    const ids = new Set<string>();
    for (const rule of builtinRules) {
      expect(validateRule(rule), rule.id).toEqual({ ok: true, errors: [] });
      expect(rule.id).toBeTruthy();
      expect(ids.has(rule.id!), `duplicate id: ${rule.id}`).toBe(false);
      ids.add(rule.id!);
    }
  });

  it("contains zero empty-shell rules and zero internal/notranslate patterns", () => {
    for (const rule of builtinRules) {
      expect(hasEffectiveFields(rule), `empty shell: ${rule.id}`).toBe(true);
      for (const pattern of [...rule.matches, ...(rule.excludeMatches ?? [])]) {
        expect(pattern).not.toMatch(
          /immersivetranslate|localhost:38001|_notranslate/i,
        );
      }
      for (const css of [
        ...(rule.injectedCss ?? []),
        ...(rule.additionalInjectedCss ?? []),
      ]) {
        expect(css, `${rule.id} dead CSS`).not.toMatch(
          /\.immersive-translate-target|\[imt-state=|\[data-imt-p=/,
        );
      }
      for (const sel of [
        ...(rule.excludeSelectors ?? []),
        ...(rule.excludeSelectorsRemove ?? []),
      ]) {
        expect(sel, `${rule.id} dead selector`).not.toContain(
          "[default-translate]",
        );
      }
    }
  });

  it("spot-checks real URL matching across modern, old, and v1 ported sites", () => {
    const modernReddit = matchRule(
      "https://www.reddit.com/r/programming/comments/abc/hello",
    );
    expect(modernReddit.id).toBe("reddit");
    expect(modernReddit.selectors).toContain("shreddit-post [slot='title']");
    expect(modernReddit.selectors).toContain("shreddit-comment [slot='comment']");

    const oldReddit = matchRule(
      "https://old.reddit.com/r/programming/comments/abc/hello",
    );
    expect(oldReddit.id).toBe("reddit");
    expect(oldReddit.selectors).toContain(".thing.comment .usertext-body .md");

    const xPost = matchRule("https://x.com/user/status/1");
    expect(xPost.id).toBe("twitter");
    expect(xPost.selectors).toContain("[data-testid='tweetText']");
    expect(xPost.selectors).toContain("[data-testid='UserDescription']");
    expect(xPost.selectors).toContain(
      "[data-testid='card.layoutSmall.detail'] > div:nth-child(2)",
    );
    expect(xPost.selectors).toContain("[data-testid='twitterArticleReadView']");
    expect(xPost.injectedCss?.join("\n")).toContain("white-space: pre-wrap");
    expect(xPost.isTransformPreTagNewLine).toBe(true);

    const googleNews = matchRule("https://news.google.com/home?hl=en-US");
    expect(googleNews.id).not.toBe("general");
    expect(googleNews.excludeSelectors?.length).toBeGreaterThan(0);

    const yahooJp = matchRule("https://news.yahoo.co.jp/articles/123456");
    expect(yahooJp.id).toBe("v1-yahoo");
    expect(yahooJp.isTransformPreTagNewLine).toBe(true);

    const gitlab = matchRule("https://gitlab.com/org/repo/-/issues/1");
    expect(gitlab.id).toBe("curated-gitlab");
    expect(gitlab.excludeSelectors).toContain(".tree-content-holder");
    expect(gitlab.excludeSelectors).toContain(".diff-content");

    const pixiv = matchRule("https://www.pixiv.net/artworks/1");
    expect(pixiv.id).toBe("ported-pixiv");
    expect(pixiv.injectedCss?.length).toBeGreaterThan(0);

    const whatsapp = matchRule("https://web.whatsapp.com/");
    expect(whatsapp.id).toBe("curated-whatsapp-web");
    expect(whatsapp.selectors).toEqual(
      expect.arrayContaining([
        "._akbu",
        "[role=list]",
        ".copyable-text",
        ".quoted-mention",
        "span.selectable-text.copyable-text",
      ]),
    );

    const twitch = matchRule("https://www.twitch.tv/shroud");
    expect(twitch.id).toBe("curated-twitch");
    expect(twitch.excludeSelectors).toContain(".persistent-player");
  });
});

describe("v1 full parity manga sites & site-specific selectors", () => {
  it("includes 237+ curated manga domains with zero _notranslate typos", () => {
    expect(BUILTIN_MANGA_DOMAINS.length).toBeGreaterThanOrEqual(237);
    expect(MANGA_SITE_SELECTORS.length).toBeGreaterThanOrEqual(100);
    for (const domain of BUILTIN_MANGA_DOMAINS) {
      expect(domain).not.toMatch(/_notranslate/i);
    }
  });

  it.each([
    "comic.echooee.cc",
    "rawkuma.net",
    "wfwf557.com",
    "www.pixiv.net",
    "mangadex.org",
    "hitomi.la",
    "shonenjumpplus.com",
    "mangaplus.shueisha.co.jp",
    "hanime1.me",
    "newtoki468.com",
    "manatoki468.net",
    "www.wnacg02.cc",
    "18comic.vip",
  ])("matches built-in manga host %s", (host) => {
    const res = matchMangaHost(host);
    expect(res.matched).toBe(true);
    expect(res.source).toBe("builtin");
  });

  it("looks up site-specific image selectors and filters invalid placeholder URLs", () => {
    const pixivRules = getMangaSiteSelectorRules("www.pixiv.net");
    expect(pixivRules.length).toBeGreaterThan(0);
    expect(pixivRules[0]!.imageSelectors.length).toBeGreaterThan(0);
    expect(
      isInvalidMangaImageSrc(
        "https://i.pximg.net/user-profile/img/avatar.png",
        pixivRules,
      ),
    ).toBe(true);
    expect(
      isInvalidMangaImageSrc(
        "https://i.pximg.net/img-master/img/2025/01/01/12345_p0.jpg",
        pixivRules,
      ),
    ).toBe(false);

    const mangadexRules = getMangaSiteSelectorRules("mangadex.org");
    expect(mangadexRules.some((r) => r.id === "mangadex")).toBe(true);

    const hitomiRules = getMangaSiteSelectorRules("hitomi.la");
    expect(hitomiRules.some((r) => r.id === "hitomi")).toBe(true);

    const naverRules = getMangaSiteSelectorRules("comic.naver.com");
    expect(naverRules.length).toBeGreaterThan(0);
    expect(
      isInvalidMangaImageSrc(
        "https://static.naver.net/bg_transparency.png",
        naverRules,
      ),
    ).toBe(true);

    const wfwfRules = getMangaSiteSelectorRules("wfwf557.com");
    expect(wfwfRules.length).toBeGreaterThan(0);
    expect(
      isInvalidMangaImageSrc("https://cdn.example/loading.gif", wfwfRules),
    ).toBe(true);
  });
});

describe("static anti-hotlink & local LLM CORS DNR rules", () => {
  it("contains valid rules with unique IDs, key manga referers, local CORS, and zero extension IDs", () => {
    const dnrPath = path.resolve(process.cwd(), "public/dnr-rules.json");
    const raw = fs.readFileSync(dnrPath, "utf8");
    expect(raw).not.toContain("chrome-extension://");

    const rules = JSON.parse(raw) as Array<{
      id: number;
      condition?: { urlFilter?: string };
      action?: { requestHeaders?: Array<{ header: string; value?: string }> };
    }>;
    expect(rules.length).toBeGreaterThanOrEqual(25);

    const ids = new Set(rules.map((r) => r.id));
    expect(ids.size).toBe(rules.length);

    const filters = rules.map((r) => r.condition?.urlFilter ?? "");
    expect(filters).toEqual(
      expect.arrayContaining([
        "||pximg.net/",
        "||gold-usergeneratedcontent.net/",
        "||images.jcomic.net/",
        "||sinaimg.cn/",
        "||toonilycdnv2.xyz/",
        "||image.yymanhua.com/",
        "https://img1.newtoki21*.org/*",
        "https://*.whatsnew*.net/*",
        "||stcdn.manhwato.com/images/manga/",
      ]),
    );
    expect(filters).not.toContain("http://*:11434/*");
    expect(filters).not.toContain("http://*:1234/*");
  });
});
