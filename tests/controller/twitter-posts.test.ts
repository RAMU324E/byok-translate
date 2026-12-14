import { afterEach, expect, it, vi } from "vitest";

const posts = vi.hoisted(() => [] as Array<{ requestId: string; paragraphs: { id: string; text: string }[] }>);
const reply = vi.hoisted(() => vi.fn());
vi.mock("webextension-polyfill", () => ({
  default: {
    runtime: {
      sendMessage: vi.fn(async () => undefined),
      connect: () => ({
        postMessage: (msg: typeof posts[number]) => posts.push(msg),
        onMessage: { addListener: reply, removeListener: vi.fn() },
        onDisconnect: { addListener: vi.fn(), removeListener: vi.fn() },
        disconnect: vi.fn(),
      }),
    },
    storage: { local: { get: async () => ({}), set: async () => undefined } },
  },
}));

import { matchRule } from "../../src/background/rules/match";
import { TranslationController } from "../../src/content/controller/translation-controller";
import { DEFAULT_CONFIG } from "../../src/shared/config";

afterEach(() => {
  vi.useRealTimers();
  posts.length = 0;
  reply.mockClear();
  document.body.replaceChildren();
});

const tweet = (body: string) => `
  <article data-testid="tweet"><div class="css-175oi2r">
    <div data-testid="User-Name"><span>Display Name</span></div>
    <div data-testid="tweetText">${body}</div>
    <button><span>Like</span></button>
  </div></article>`;

it.each(["main", "whole"] as const)("preserves X author names and repost bylines during %s scans and remounts", async (scope) => {
  vi.useFakeTimers();
  const rule = matchRule("https://x.com/home");
  const timelineRow = (body: string) => `
    <article data-testid="tweet"><div class="css-175oi2r">
      <a href="/reposter" role="link"><span data-testid="socialContext"><span>呉マサヒロ</span> 已转帖</span></a>
      <div data-testid="User-Name"><a href="/author"><span>${body}</span></a></div>
      <div data-testid="tweetText"><span>${body}</span><img alt="💕"></div>
    </div></article>`;
  document.body.innerHTML = `
    <main>
      <div data-testid="HoverCard"><div data-testid="UserName" dir="auto"><span>日本語の名前</span></div></div>
      <div data-testid="UserDescription">プロフィール紹介</div>
      ${timelineRow("ダーリン")}
      <div data-testid="tweetText"><a href="/profile">詳しくはこちら</a></div>
    </main>`;
  const controller = new TranslationController(structuredClone(DEFAULT_CONFIG), rule);
  const sent = () => posts.flatMap((post) => post.paragraphs.map((p) => p.text));
  const expectNoBylineChanges = () => {
    const bylines = document.querySelectorAll(
      "[data-testid=User-Name], [data-testid=UserName], [data-testid=socialContext]",
    );
    for (const label of bylines) {
      expect(label.matches("[data-imt-id], [data-imt-loading]")).toBe(false);
      expect(label.querySelector("[data-imt], [data-imt-loading]")).toBeNull();
    }
  };
  try {
    controller.start(scope);
    await vi.advanceTimersByTimeAsync(500);
    expect(sent().sort()).toEqual(["プロフィール紹介", "ダーリン", "詳しくはこちら"].sort());
    expectNoBylineChanges();
    const main = document.querySelector("main")!;
    main.querySelector('[data-testid="User-Name"] span')!.textContent = "新しい作者";
    main.querySelector('[data-testid="socialContext"]')!.textContent = "著者さん 已转帖";
    main.insertAdjacentHTML("beforeend", timelineRow("おはよう"));
    await vi.advanceTimersByTimeAsync(500);
    expect(sent().sort()).toEqual(["プロフィール紹介", "ダーリン", "詳しくはこちら", "おはよう"].sort());
    expectNoBylineChanges();
    const listener = reply.mock.calls[0]![0];
    for (const req of posts) {
      listener({
        type: "translateResult",
        requestId: req.requestId,
        results: req.paragraphs.map(({ id, text }) => ({ id, text: text === "おはよう" ? "早上好" : "译文" })),
        done: true,
      });
    }
    await vi.advanceTimersByTimeAsync(100);
    const lastTweet = main.querySelector("article:last-child")!;
    expect(lastTweet.querySelector("[data-testid=User-Name]")?.textContent).toBe("おはよう");
    expect(lastTweet.querySelector('[data-testid=tweetText] [data-imt="target"]')?.textContent).toBe("早上好");
    expectNoBylineChanges();
  } finally { controller.destroy(); }
});

it("retries newly mounted tweets when a hidden timeline row becomes visible", async () => {
  vi.useFakeTimers();
  const rule = matchRule("https://x.com/home");
  document.body.innerHTML = '<main></main>';
  const controller = new TranslationController(structuredClone(DEFAULT_CONFIG), rule);
  try {
    controller.start("main");
    await vi.advanceTimersByTimeAsync(300);
    const main = document.querySelector('main')!;
    const row = document.createElement("div");
    row.setAttribute("data-testid", "cellInnerDiv");
    row.innerHTML = tweet('<span>ダーリン</span><img alt="💕">');
    const body = row.querySelector<HTMLElement>('[data-testid="tweetText"]')!;
    body.style.opacity = "0";
    main.append(row);
    await vi.advanceTimersByTimeAsync(500);
    expect(posts).toHaveLength(0);
    body.style.opacity = "1";
    await vi.advanceTimersByTimeAsync(500);
    expect(posts.flatMap(p => p.paragraphs.map(t => t.text))).toEqual(["ダーリン"]);
  } finally { controller.destroy(); }
});

it("keeps short tweet text, excluding standalone ASCII tags and handles while preserving CJK hashtags", async () => {
  vi.useFakeTimers();
  const rule = matchRule("https://twitter.com/home");
  document.body.innerHTML = [
    tweet('<span>Grace Ashcroft </span><img alt="🔥"><span>\n\n</span><a href="/hashtag/RE9">#RE9</a>'),
    tweet('<span>ダーリン</span><img alt="💕">'),
    tweet('<a href="/hashtag/RE9">#RE9</a>'),
    tweet('<span>@alicia</span>'),
    tweet('<span>#かわいい</span>'),
    tweet('<span>Hello\n#RE9\nGoodbye</span>'),
  ].join("");
  const controller = new TranslationController(structuredClone(DEFAULT_CONFIG), rule);
  try {
    controller.start("main");
    await vi.advanceTimersByTimeAsync(300);
    expect(posts.flatMap(p => p.paragraphs.map(t => t.text))).toEqual([
      "Grace Ashcroft", "ダーリン", "#かわいい", "Hello", "Goodbye",
    ]);
    const translations: Record<string, string> = {
      "ダーリン": "亲爱的", "#かわいい": "#可爱", Hello: "你好", Goodbye: "再见",
    };
    const listener = reply.mock.calls[0]![0];
    for (const req of posts) {
      listener({
        type: "translateResult",
        requestId: req.requestId,
        results: req.paragraphs.map(({ id, text }) => ({ id, text: translations[text] ?? text })),
        done: true,
      });
    }
    await vi.advanceTimersByTimeAsync(100);
    const targets = Array.from(document.querySelectorAll('[data-testid="tweetText"]'), (el) =>
      el.querySelector('[data-imt="target"]')?.textContent,
    );
    expect(targets).toEqual([undefined, "亲爱的", undefined, undefined, "#可爱", "你好\n#RE9\n再见"]);
  } finally { controller.destroy(); }
});
