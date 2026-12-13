import { afterEach, describe, expect, it, vi } from "vitest";

import {
  findMainContent,
  findMainHeadline,
  isShortChromeRegion,
  mainContentScore,
} from "../../src/content/extract/main-area";

afterEach(() => {
  document.body.replaceChildren();
});

describe("main-area detection", () => {
  it("selects semantic prose and excludes navigation, aside, and footer", () => {
    document.body.innerHTML = `
      <nav>${"Navigation link ".repeat(30)}</nav>
      <main id="shell">
        <article id="story"><h1>Headline</h1><p>${"Article sentence with useful detail. ".repeat(15)}</p></article>
        <aside>${"Related link ".repeat(40)}</aside>
      </main>
      <footer>${"Footer text ".repeat(40)}</footer>`;

    expect(findMainContent(document)?.id).toBe("story");
    expect(mainContentScore(document.querySelector("nav")!)).toBe(0);
    expect(mainContentScore(document.querySelector("aside")!)).toBe(0);
  });

  it("falls back to the densest non-semantic container", () => {
    document.body.innerHTML = `
      <div id="toolbar"><a>${"Menu ".repeat(30)}</a></div>
      <div id="copy"><p>${"Dense prose sentence with several words. ".repeat(12)}</p></div>`;
    expect(findMainContent(document)?.id).toBe("copy");
  });

  it("preserves a visible document <h1> positioned outside and before the main article", () => {
    document.body.innerHTML = `
      <nav><h1>Site Navigation Logo</h1></nav>
      <header class="article-hero">
        <h1 id="headline">Breaking Headline Outside Article</h1>
      </header>
      <article id="story">
        <p>${"Article paragraph with substantial detail. ".repeat(15)}</p>
      </article>
      <section><h1 id="after">Related Section After</h1></section>`;

    const main = findMainContent(document);
    expect(main?.id).toBe("story");
    expect(findMainHeadline(document, main!)?.id).toBe("headline");
  });

  it("ignores outside <h1> when hidden, excluded, after main, or when main already has an <h1>", () => {
    document.body.innerHTML = `
      <header class="skip"><h1 id="excluded">Excluded Headline</h1></header>
      <div style="display: none"><h1 id="hidden">Hidden Headline</h1></div>
      <article id="story">
        <p>${"Article paragraph with substantial detail. ".repeat(15)}</p>
      </article>`;
    const story = findMainContent(document)!;
    expect(findMainHeadline(document, story, [".skip"])).toBeNull();

    document.body.innerHTML = `
      <header><h1 id="masthead">Site Masthead</h1></header>
      <article id="story">
        <h1 id="inner">Real Article Headline</h1>
        <p>${"Article paragraph with substantial detail. ".repeat(15)}</p>
      </article>`;
    const storyWithInnerH1 = findMainContent(document)!;
    expect(findMainHeadline(document, storyWithInnerH1)).toBeNull();
  });

  it("scores without cloning DOM subtrees and skips invisible containers", () => {
    document.body.innerHTML = `
      <article id="hidden" style="display: none">
        <p>${"Huge hidden article prose that should not be selected. ".repeat(30)}</p>
      </article>
      <article id="visible">
        <p>${"Visible article prose with sufficient content length. ".repeat(10)}</p>
      </article>`;
    const cloneSpy = vi.spyOn(Node.prototype, "cloneNode");
    try {
      expect(mainContentScore(document.querySelector("#hidden")!)).toBe(0);
      expect(findMainContent(document)?.id).toBe("visible");
      expect(cloneSpy).not.toHaveBeenCalled();

      // Empty <a> elements must not decrement linkTextLen below previous link lengths.
      document.body.innerHTML = `
        <article id="with-empty-links">
          <a href="#1">Link one</a><a href="#2"></a><a href="#3">   </a>
          <p>${"Substantial prose paragraph following links. ".repeat(10)}</p>
        </article>`;
      expect(
        mainContentScore(document.querySelector("#with-empty-links")!),
      ).toBeGreaterThan(0);
    } finally {
      cloneSpy.mockRestore();
    }
  });

  it("keeps <main> instead of collapsing to a single child <article> on multi-article pages", () => {
    const noisyWrapper = (text: string) =>
      `<div><div><div><div><span>${text}</span></div></div></div></div>`;
    document.body.innerHTML = `
      <nav>${"Nav link ".repeat(25)}</nav>
      <main id="main-feed">
        <article id="first-story">
          <h2>Lead story</h2>
          <p>${"Lead story prose with dense paragraphs and very few wrapper nodes. ".repeat(14)}</p>
        </article>
        <article id="second-story">
          ${noisyWrapper("Second article summary with substantial prose content inside nested wrappers. ".repeat(3))}
        </article>
        <article id="third-story">
          ${noisyWrapper("Third article summary with substantial prose content inside nested wrappers. ".repeat(3))}
        </article>
      </main>
      <footer>${"Footer info ".repeat(20)}</footer>`;

    expect(findMainContent(document)?.id).toBe("main-feed");
  });

  it("prefers a shared container when it directly holds multiple visible sibling <article> elements", () => {
    document.body.innerHTML = `
      <header><nav>${"Site link ".repeat(20)}</nav></header>
      <div id="timeline">
        <article id="post-1"><p>${"First timeline post with substantial English prose content. ".repeat(4)}</p></article>
        <article id="post-2"><p>${"Second timeline post with substantial English prose content. ".repeat(4)}</p></article>
      </div>`;

    expect(findMainContent(document)?.id).toBe("timeline");
  });

  it("identifies short chrome regions while preserving long prose and dialogs", () => {
    const shortNavLinks = Array.from(
      { length: 15 },
      (_, i) => `<a href="/p${i}">Item ${i + 1}</a>`,
    ).join(" ");
    document.body.innerHTML = `
      <header id="short-header"><a href="/">Brand</a><nav>${shortNavLinks}</nav></header>
      <nav id="short-nav">${shortNavLinks}</nav>
      <div id="role-nav" role="navigation"><a href="/a">Home</a><a href="/b">Docs</a></div>
      <footer id="short-footer"><p>Copyright 2026 Example Corp.</p></footer>
      <aside id="short-aside"><p>Quick links</p><a href="/x">Help</a></aside>
      <header id="prose-header">
        <h1>This article hero headline explains a major scientific discovery in quantum error correction</h1>
      </header>
      <aside id="bio-aside">
        <p>Jane Doe is a distributed systems engineer who writes in depth about browser internals, compilers, and consensus protocols.</p>
      </aside>
      <dialog id="native-dialog"><p>Confirm</p></dialog>
      <div id="role-dialog" role="dialog"><p>Settings</p></div>
      <div id="modal-div" aria-modal="true"><p>Notice</p></div>
      <section id="plain-section"><p>Short label</p></section>`;

    expect(isShortChromeRegion(document.querySelector("#short-header")!)).toBe(true);
    expect(isShortChromeRegion(document.querySelector("#short-nav")!)).toBe(true);
    expect(isShortChromeRegion(document.querySelector("#role-nav")!)).toBe(true);
    expect(isShortChromeRegion(document.querySelector("#short-footer")!)).toBe(true);
    expect(isShortChromeRegion(document.querySelector("#short-aside")!)).toBe(true);

    expect(isShortChromeRegion(document.querySelector("#prose-header")!)).toBe(false);
    expect(isShortChromeRegion(document.querySelector("#bio-aside")!)).toBe(false);
    expect(isShortChromeRegion(document.querySelector("#native-dialog")!)).toBe(false);
    expect(isShortChromeRegion(document.querySelector("#role-dialog")!)).toBe(false);
    expect(isShortChromeRegion(document.querySelector("#modal-div")!)).toBe(false);
    expect(isShortChromeRegion(document.querySelector("#plain-section")!)).toBe(false);
  });

  it("preserves <header>/<footer> inside content landmarks, heading heroes, CJK prose, and splits separator-delimited nav links", () => {
    const pipeNavLinks = Array.from(
      { length: 15 },
      (_, i) => `<a href="/p${i}">Link ${i + 1}</a>`,
    ).join(" | ");
    document.body.innerHTML = `
      <nav id="pipe-nav">${pipeNavLinks}</nav>
      <article>
        <header id="article-header"><h1>Short Post Title</h1></header>
        <p>${"Substantial article prose paragraph with enough words. ".repeat(6)}</p>
        <footer id="article-footer"><p>By Jane Doe</p></footer>
      </article>
      <section><footer id="section-footer"><p>Published today</p></footer></section>
      <header id="standalone-hero"><h2>Section Hero Title</h2></header>
      <header id="banner-header" role="banner"><h1>Site Logo</h1></header>
      <aside id="cjk-aside"><p>这是一段五十个字左右的中文侧边栏简介，用于介绍作者在浏览器渲染引擎与分布式系统架构方面多年的研究经验。</p></aside>`;

    expect(isShortChromeRegion(document.querySelector("#pipe-nav")!)).toBe(true);
    expect(isShortChromeRegion(document.querySelector("#banner-header")!)).toBe(true);
    expect(isShortChromeRegion(document.querySelector("#article-header")!)).toBe(false);
    expect(isShortChromeRegion(document.querySelector("#article-footer")!)).toBe(false);
    expect(isShortChromeRegion(document.querySelector("#section-footer")!)).toBe(false);
    expect(isShortChromeRegion(document.querySelector("#standalone-hero")!)).toBe(false);
    expect(isShortChromeRegion(document.querySelector("#cjk-aside")!)).toBe(false);
  });
});
