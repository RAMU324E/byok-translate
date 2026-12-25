import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { isBlockedSiteUrl, resolveEffectiveFrameUrl } from "../../src/content/bailout";
import {
  matchingSubtitleAdapters,
  SUBTITLE_ADAPTERS,
} from "../../src/content/features/subtitle/adapters";
import { collectEarlySubtitleCapturePatterns } from "../../src/content/features/subtitle/early-patterns";
import { PORTED_SUBTITLE_SPECS } from "../../src/content/features/subtitle/ported-adapters";
import {
  CONTENT_I18N_KEYS,
  CONTENT_I18N_TABLES,
  currentUiLocale as contentCurrentUiLocale,
  languageName as contentLanguageName,
  t as contentT,
  type UiLocale,
} from "../../src/content/i18n-content";
import manifest from "../../src/manifest";
import {
  currentUiLocale as uiCurrentUiLocale,
  languageName as uiLanguageName,
  setUiLocaleOverride,
  t as uiT,
  type I18nKey,
} from "../../src/ui/shared/i18n";

const ALL_LOCALES: readonly UiLocale[] = ["zh-CN", "zh-TW", "en", "ja"];

afterEach(() => {
  setUiLocaleOverride("auto");
});

describe("content i18n diet & shared locale state", () => {
  it("keeps every ContentI18nKey present in all 4 locales and 100% identical to src/ui/shared/i18n.ts", () => {
    expect(CONTENT_I18N_KEYS.length).toBeGreaterThan(100);
    expect(CONTENT_I18N_KEYS.length).toBeLessThan(200);

    for (const key of CONTENT_I18N_KEYS) {
      for (const locale of ALL_LOCALES) {
        const contentEntry = CONTENT_I18N_TABLES[locale][key];
        expect(
          typeof contentEntry,
          `missing ${key} in content locale ${locale}`,
        ).toBe("string");
        expect(contentEntry.length).toBeGreaterThan(0);
        expect(contentT(key, {}, locale)).toBe(
          uiT(key as I18nKey, {}, locale),
        );
      }
    }

    for (const code of [
      "auto",
      "zh-CN",
      "zh-TW",
      "en",
      "ja",
      "ko",
      "fr",
      "de",
      "es",
      "ru",
      "pt",
      "it",
      "ar",
      "vi",
      "th",
      "unknown-lang",
    ]) {
      for (const locale of ALL_LOCALES) {
        expect(contentLanguageName(code, locale)).toBe(
          uiLanguageName(code, locale),
        );
      }
    }
  });

  it("synchronizes setUiLocaleOverride from src/ui/shared/i18n.ts with i18n-content.ts t() output", () => {
    setUiLocaleOverride("en");
    expect(uiCurrentUiLocale()).toBe("en");
    expect(contentCurrentUiLocale()).toBe("en");
    expect(contentT("common.loading")).toBe("Loading…");
    expect(contentT("floatBall.openSettings")).toBe("Open settings");

    setUiLocaleOverride("zh_CN");
    expect(uiCurrentUiLocale()).toBe("zh-CN");
    expect(contentCurrentUiLocale()).toBe("zh-CN");
    expect(contentT("common.loading")).toBe("正在加载…");
    expect(contentT("floatBall.openSettings")).toBe("打开设置");

    setUiLocaleOverride("zh-TW");
    expect(contentCurrentUiLocale()).toBe("zh-TW");
    expect(contentT("common.loading")).toBe(uiT("common.loading", {}, "zh-TW"));

    setUiLocaleOverride("ja");
    expect(contentCurrentUiLocale()).toBe("ja");
    expect(contentT("common.loading")).toBe("読み込み中…");

    const uiLocaleSource = readFileSync(
      resolve(process.cwd(), "src/shared/ui-locale.ts"),
      "utf8",
    );
    expect(uiLocaleSource.trim().split(/\r?\n/).length).toBeLessThan(60);
  });
});

describe("early subtitle capture pattern matcher", () => {
  it("does not import ported-adapters or subtitle parsers", () => {
    const source = readFileSync(
      resolve(
        process.cwd(),
        "src/content/features/subtitle/early-patterns.ts",
      ),
      "utf8",
    );
    expect(source).not.toContain("ported-adapters");
    expect(source).not.toContain("./parsers");
  });

  it("matches matchingSubtitleAdapters().flatMap(a => a.capturePatterns) across representative video and generic URLs", () => {
    const representativeUrls = [
      "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
      "https://www.youtubekids.com/watch?v=1",
      "https://www.youtube-nocookie.com/embed/abc",
      "https://www.youtubeeducation.com/embed/abc",
      "https://www.bilibili.com/video/BV1xx411c7mD",
      "https://vimeo.com/123456",
      "https://www.twitch.tv/videos/123456",
      "https://www.coursera.org/learn/machine-learning",
      "https://www.udemy.com/course/typescript/",
      "https://www.netflix.com/watch/80057281",
      "https://www.primevideo.com/detail/1",
      "https://www.disneyplus.com/video/1",
      "https://play.max.com/video/1",
      "https://www.hulu.com/watch/1",
      "https://www.linkedin.com/learning/typescript-essential-training",
      "https://www.linkedin.com/feed/",
      "https://us02web.zoom.us/rec/play/abc",
      "https://us02web.zoom.us/j/123456",
      "https://www.bbc.co.uk/iplayer/episode/m001",
      "https://www.bbc.co.uk/news/world-123",
      "https://emp.bbc.co.uk/emp/SMPj/2.51.0/iframe.html",
      "https://www.iqiyi.com/v_12345.html",
      "https://www.iqiyi.com/manhua/detail_1.html",
      "https://www.gagaoolala.com/en/verticals/watch/123",
      "https://www.gagaoolala.com/en/videos/123",
      "https://www.tiktok.com/@user/video/12345",
      "https://missav123.com/watch/1",
      "https://example.com/articles/hello-world",
      "about:blank",
      "not-a-valid-url",
    ];

    for (const url of representativeUrls) {
      const expected = matchingSubtitleAdapters(url).flatMap(
        (adapter) => adapter.capturePatterns ?? [],
      );
      expect(collectEarlySubtitleCapturePatterns(url), url).toEqual(expected);
    }
  });

  it("preserves 100% parity across every adapter in SUBTITLE_ADAPTERS that defines capturePatterns", () => {
    const adaptersWithCapture = SUBTITLE_ADAPTERS.filter(
      (adapter) => adapter.capturePatterns.length > 0,
    );
    expect(adaptersWithCapture.length).toBe(SUBTITLE_ADAPTERS.length - 1);

    const sampleUrls = new Set<string>([
      "https://www.linkedin.com/learning/course",
      "https://missav99.xyz/video/1",
      "https://www.thaipbs.or.th/program",
      "https://pan.quark.cn/s/abc",
      "https://kerolaunochan.online/embed/1",
      "https://www.ardmediathek.de/video/1",
      "https://www.bbc.co.uk/iplayer/episode/1",
      "https://emp.bbc.co.uk/emp/player",
      "https://www.bbc.com/sport/1",
      "https://www.rtve.es/play/videos/1",
      "https://customer-abc123.cloudflarestream.com/xyz/iframe",
      "https://static.foxnews.com/static/orion/html/video/iframe/vod.html",
      "https://www.artstation.com/learning/courses/abc",
      "https://us02web.zoom.us/rec/share/abc",
      "https://www.youtubeeducation.com/embed/abc",
      "https://www.iqiyi.com/v_abcdef.html",
      "https://www.gagaoolala.com/en/verticals/watch/1",
      "https://www.gagaoolala.com/en/movies/1",
    ]);

    for (const spec of PORTED_SUBTITLE_SPECS) {
      for (const host of spec.hosts) {
        sampleUrls.add(`https://${host}/`);
        sampleUrls.add(`https://sub.${host}/watch/1`);
      }
    }

    // Cover curated hosts as well so every single adapter ID with capturePatterns is hit.
    for (const host of [
      "youtube.com",
      "netflix.com",
      "primevideo.com",
      "disneyplus.com",
      "max.com",
      "hulu.com",
      "coursera.org",
      "udemy.com",
      "edx.org",
      "khanacademy.org",
      "ted.com",
      "vimeo.com",
      "bilibili.com",
      "x.com",
      "facebook.com",
      "dailymotion.com",
      "hanime1.me",
      "iwara.tv",
      "nicovideo.jp",
      "ani.gamer.com.tw",
      "pornhub.com",
      "xvideos.com",
      "spankbang.com",
      "jable.tv",
      "missav.ws",
      "twitch.tv",
      "kick.com",
      "odysee.com",
      "hianime.to",
      "rule34video.com",
      "reddit.com",
      "crunchyroll.com",
      "tver.jp",
      "hstream.moe",
      "rumble.com",
      "vk.com",
    ]) {
      sampleUrls.add(`https://${host}/watch/1`);
    }

    const coveredAdapterIds = new Set<string>();
    for (const url of sampleUrls) {
      const expected = matchingSubtitleAdapters(url).flatMap(
        (adapter) => adapter.capturePatterns ?? [],
      );
      const actual = collectEarlySubtitleCapturePatterns(url);
      expect(actual, url).toEqual(expected);
      for (const pat of actual) {
        coveredAdapterIds.add(pat.adapterId);
      }
    }

    for (const adapter of adaptersWithCapture) {
      expect(
        coveredAdapterIds.has(adapter.id),
        `untested adapter ${adapter.id}`,
      ).toBe(true);
    }
  });
});

describe("URL-only document_start bailout & WAR cleanup", () => {
  it("blocks Cloudflare challenge, payment, banking, translator, and internal browser/extension URLs", () => {
    for (const blockedUrl of [
      "https://challenges.cloudflare.com/turnstile/v0/api.js",
      "https://example.com/cdn-cgi/challenge-platform/h/b/orchestrate/chl_page/v1",
      "https://js.stripe.com/v3/controller-123.html",
      "https://checkout.stripe.com/c/pay/cs_live_123",
      "https://hooks.stripe.com/3d_secure_2/hosted",
      "https://www.paypal.com/checkoutnow?token=EC-123",
      "https://www.chase.com/personal/banking",
      "https://login.dingtalk.com/oauth2/auth",
      "https://translate.google.com/?sl=en&tl=zh-CN",
      "https://www.deepl.com/en/translator",
      "chrome://extensions/",
      "chrome-extension://abcdefghijklmnop/popup.html",
      "moz-extension://12345678-1234-1234-1234-123456789abc/options.html",
      "edge://settings/privacy",
      "devtools://devtools/bundled/inspector.html",
      "about:addons",
      "about:config",
      "blob:https://challenges.cloudflare.com/1234-5678",
    ]) {
      expect(isBlockedSiteUrl(blockedUrl), blockedUrl).toBe(true);
    }
  });

  it("allows normal web, video, manga, developer docs, and about:blank / about:srcdoc fallback URLs", () => {
    for (const allowedUrl of [
      "https://example.com/articles/1",
      "https://example.com/search?q=/cdn-cgi/challenge-platform/",
      "https://docs.stripe.com/api",
      "https://www.paypal.com/us/home",
      "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
      "https://mangadex.org/chapter/12345",
      "https://arxiv.org/abs/1706.03762",
      "http://localhost:3000/",
      "about:blank",
      "about:srcdoc",
      "blob:https://www.youtube.com/1234-5678",
      "",
    ]) {
      expect(isBlockedSiteUrl(allowedUrl), allowedUrl).toBe(false);
    }

    // Inherit parent URL for about:blank child frames without touching window dimensions
    const normalBlankFrame = resolveEffectiveFrameUrl(
      {
        innerWidth: 0,
        innerHeight: 0,
        location: { href: "about:blank" },
        parent: { location: { href: "https://www.youtube.com/embed/abc" } },
      } as unknown as Window,
      { referrer: "" } as Document,
    );
    expect(normalBlankFrame).toBe("https://www.youtube.com/embed/abc");
    expect(isBlockedSiteUrl(normalBlankFrame)).toBe(false);

    const cloudflareBlankFrame = resolveEffectiveFrameUrl(
      {
        innerWidth: 0,
        innerHeight: 0,
        location: {
          href: "about:srcdoc",
          ancestorOrigins: ["https://challenges.cloudflare.com"],
        },
        parent: null,
      } as unknown as Window,
      { referrer: "" } as Document,
    );
    expect(isBlockedSiteUrl(cloudflareBlankFrame)).toBe(true);
  });

  it("removes icons/* from web_accessible_resources and deletes zombie src/_locales while preserving public/_locales", () => {
    const rawManifest = manifest as unknown as {
      web_accessible_resources?: Array<{ resources?: string[] }>;
    };
    expect(rawManifest.web_accessible_resources?.[0]?.resources).toEqual([
      "src/pdf/index.html",
    ]);
    expect(existsSync(resolve(process.cwd(), "src/_locales"))).toBe(false);
    expect(
      existsSync(resolve(process.cwd(), "public/_locales/zh_CN/messages.json")),
    ).toBe(true);
  });
});
