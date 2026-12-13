import { describe, expect, it } from "vitest";

import { generalRule } from "../../src/background/rules/defaults";
import {
  applySelectorCandidates,
  globToRegExp,
  isBlockedSiteUrl,
  matchRule,
  matchRuleInPage,
  mergeRules,
  validateRule,
} from "../../src/background/rules/match";
import type { Rule } from "../../src/shared/types";

describe("globToRegExp", () => {
  it("matches wildcard schemes, ports, and query strings", () => {
    const pattern = globToRegExp("*://example.com/path*");

    expect(pattern.test("https://example.com/path?q=translation#result")).toBe(
      true,
    );
    expect(pattern.test("http://example.com:8080/path/next")).toBe(true);
    expect(pattern.test("https://example.com/other/path")).toBe(false);
  });

  it("lets a leading hostname wildcard match the root and nested subdomains", () => {
    const pattern = globToRegExp("https://*.github.com/*");

    expect(pattern.test("https://github.com/openai/codex")).toBe(true);
    expect(pattern.test("https://gist.github.com/user/id")).toBe(true);
    expect(pattern.test("https://deep.docs.github.com/page")).toBe(true);
    expect(pattern.test("https://notgithub.com/page")).toBe(false);
  });

  it("escapes regex characters and anchors the whole URL", () => {
    const pattern = globToRegExp("https://example.com/a.b/*");

    expect(pattern.test("https://example.com/a.b/value")).toBe(true);
    expect(pattern.test("https://example.com/axb/value")).toBe(false);
    expect(pattern.test("prefix-https://example.com/a.b/value")).toBe(false);
  });

  it("caches compiled RegExp instances and matches bare origin globs despite URL trailing slash", () => {
    const first = globToRegExp("https://example.com");
    const second = globToRegExp("https://example.com");
    expect(first).toBe(second);
    expect(first.test("https://example.com/")).toBe(true);
    expect(first.test("https://example.com")).toBe(true);
    expect(first.test("https://example.com/path")).toBe(false);

    const matched = matchRule("https://example.com", [
      { id: "origin-only", matches: ["https://example.com"], theme: "paper" },
    ]);
    expect(matched.id).toBe("origin-only");
  });
});

describe("mergeRules", () => {
  it("appends safety/CSS fields and additional* fields while replacing selectors and scalar fields", () => {
    const base: Rule = {
      matches: ["<all_urls>"],
      selectors: ["main"],
      excludeSelectors: [".base"],
      injectedCss: [".base {}"],
      paragraphMinTextCount: 2,
    };

    const merged = mergeRules(
      base,
      {
        selectors: ["article"],
        additionalSelectors: [".subtitle"],
        additionalExcludeSelectors: [".first"],
        paragraphMinTextCount: 4,
      },
      {
        additionalExcludeSelectors: [".second"],
        injectedCss: [".override {}"],
      },
    );

    expect(merged).toMatchObject({
      matches: ["<all_urls>"],
      selectors: ["article", ".subtitle"],
      excludeSelectors: [".base", ".first", ".second"],
      injectedCss: [".base {}", ".override {}"],
      paragraphMinTextCount: 4,
    });
    expect(merged.additionalSelectors).toBeUndefined();
    expect(merged.additionalExcludeSelectors).toBeUndefined();
    expect(base.excludeSelectors).toEqual([".base"]);
  });

  it("can append to an initially absent base field", () => {
    const merged = mergeRules(
      { matches: ["<all_urls>"] },
      { additionalShadowRootSelectors: ["custom-shell"] },
    );

    expect(merged.shadowRootSelectors).toEqual(["custom-shell"]);
  });

  it("preserves baseline safety protections when site rules define excludeSelectors or stayOriginalTags", () => {
    const merged = mergeRules(generalRule, {
      id: "site-with-exclusions",
      matches: ["*://example.com/*"],
      excludeSelectors: [".site-ad", ".notranslate"],
      additionalExcludeSelectors: [".site-banner"],
      stayOriginalTags: ["G-EMOJI", "code"],
      stayOriginalSelectors: [".custom-formula"],
    });

    expect(merged.excludeSelectors).toEqual(
      expect.arrayContaining([
        ".notranslate",
        "[translate='no']",
        ".prism-code",
        ".material-icons",
        ".site-ad",
        ".site-banner",
      ]),
    );
    expect(
      merged.excludeSelectors?.filter((s) => s === ".notranslate"),
    ).toHaveLength(1);
    expect(merged.stayOriginalTags).toEqual(
      expect.arrayContaining(["CODE", "KBD", "VAR", "TIME", "math", "G-EMOJI"]),
    );
    expect(
      merged.stayOriginalTags?.filter((t) => t.toUpperCase() === "CODE"),
    ).toHaveLength(1);
    expect(merged.stayOriginalSelectors).toEqual(
      expect.arrayContaining([
        ".katex",
        ".katex-mathml",
        ".MathJax",
        "mjx-container",
        ".custom-formula",
      ]),
    );
    expect(merged.excludeTags).toContain("TEMPLATE");
  });

  it("still allows explicit removal via excludeSelectorsRemove after additive merge", () => {
    const merged = mergeRules(generalRule, {
      id: "site-unlocking-notranslate",
      matches: ["*://example.com/*"],
      excludeSelectors: [".site-sidebar"],
      excludeSelectorsRemove: [".notranslate", "[translate='no']"],
    });

    expect(merged.excludeSelectors).toContain(".site-sidebar");
    expect(merged.excludeSelectors).toContain(".prism-code");
    expect(merged.excludeSelectors).not.toContain(".notranslate");
    expect(merged.excludeSelectors).not.toContain("[translate='no']");
    expect(merged.excludeSelectors).not.toContain("[translate='no' i]");
  });

  it("applies ordinary overrides before additions regardless of key order", () => {
    const override: Partial<Rule> = {
      additionalSelectors: [".appended-root"],
      selectors: [".replacement-root"],
      additionalExcludeSelectors: [".appended"],
      excludeSelectors: [".site-exclusion"],
    };

    const merged = mergeRules(
      { matches: ["<all_urls>"], selectors: [".base-root"], excludeSelectors: [".base"] },
      override,
    );

    expect(merged.selectors).toEqual([".replacement-root", ".appended-root"]);
    expect(merged.excludeSelectors).toEqual([
      ".base",
      ".site-exclusion",
      ".appended",
    ]);
  });

  it("shallow-merges object-valued fields", () => {
    type RuleWithMetadata = Rule & {
      metadata: Record<string, string>;
    };
    const base = {
      matches: ["<all_urls>"],
      metadata: { source: "base", keep: "yes" },
    } as RuleWithMetadata;
    const override = {
      metadata: { source: "user", added: "yes" },
    } as unknown as Partial<Rule>;

    const merged = mergeRules(base, override) as RuleWithMetadata;

    expect(merged.metadata).toEqual({
      source: "user",
      keep: "yes",
      added: "yes",
    });
    expect(merged.metadata).not.toBe(base.metadata);
  });

  it("removes tags case-insensitively and exact selectors via *Remove fields", () => {
    const base: Rule = {
      matches: ["<all_urls>"],
      excludeTags: ["PRE", "SCRIPT", "STYLE"],
      stayOriginalTags: ["CODE", "KBD", "math"],
      excludeSelectors: [".notranslate", "[translate='no']", "nav"],
    };

    const merged = mergeRules(base, {
      excludeTagsRemove: ["pre"],
      stayOriginalTagsRemove: ["code", "MATH"],
      excludeSelectorsRemove: [".notranslate", "[translate='no']"],
    });

    expect(merged.excludeTags).toEqual(["SCRIPT", "STYLE"]);
    expect(merged.stayOriginalTags).toEqual(["KBD"]);
    expect(merged.excludeSelectors).toEqual(["nav"]);
    expect(merged.excludeTagsRemove).toBeUndefined();
    expect(merged.stayOriginalTagsRemove).toBeUndefined();
    expect(merged.excludeSelectorsRemove).toBeUndefined();
    // Ensure base arrays are not mutated
    expect(base.excludeTags).toEqual(["PRE", "SCRIPT", "STYLE"]);
    expect(base.stayOriginalTags).toEqual(["CODE", "KBD", "math"]);
    expect(base.excludeSelectors).toEqual([
      ".notranslate",
      "[translate='no']",
      "nav",
    ]);
  });

  it("removes [translate='no' i] when excludeSelectorsRemove specifies [translate='no']", () => {
    const merged = mergeRules(generalRule, {
      excludeSelectorsRemove: [".notranslate", "[translate='no']"],
    });

    expect(merged.excludeSelectors).not.toContain(".notranslate");
    expect(merged.excludeSelectors).not.toContain("[translate='no' i]");
    expect(merged.excludeSelectors).not.toContain("[translate='no']");
    expect(generalRule.excludeSelectors).toContain("[translate='no' i]");
  });

  it("appends atomicBlockSelectors, shadowRootSelectors, translationOnlySelectors, and aiStreamingSelectors while replacing likePreSelectors", () => {
    const merged = mergeRules(
      generalRule,
      {
        id: "site-base",
        matches: ["*://example.com/*"],
        likePreSelectors: [".custom-pre"],
        atomicBlockSelectors: [".card-body", "x-p"],
        shadowRootSelectors: ["app-shell"],
        translationOnlySelectors: [".carousel-title"],
        aiStreamingSelectors: [".streaming"],
      },
      {
        id: "site-override",
        matches: ["*://example.com/*"],
        likePreSelectors: [".note-body"],
        atomicBlockSelectors: [".quote-body"],
        shadowRootSelectors: ["dialog-host"],
        translationOnlySelectors: [".compact-pill"],
        aiStreamingSelectors: ["[data-is-streaming='true']"],
      },
    );

    expect(merged.likePreSelectors).toEqual([".note-body"]);
    expect(merged.likePreSelectors).not.toContain("pre");
    expect(merged.atomicBlockSelectors).toEqual([
      "relin-hc",
      "x-p",
      "app-keyword-content",
      ".card-body",
      ".quote-body",
    ]);
    expect(merged.shadowRootSelectors).toEqual(["app-shell", "dialog-host"]);
    expect(merged.translationOnlySelectors).toEqual([
      ".carousel-title",
      ".compact-pill",
    ]);
    expect(merged.aiStreamingSelectors).toEqual([
      ".streaming",
      "[data-is-streaming='true']",
    ]);
  });

  it("merges excludeSelectorsRegexes and globalAttributes cleanly without mutating base", () => {
    const base: Rule = {
      matches: ["<all_urls>"],
      excludeSelectorsRegexes: {
        "[data-testid='tweetText'] span": ["^[0-9a-zA-Z]{30,}$"],
      },
      globalAttributes: {
        "[class='notranslate app-holder']": { class: "app-holder" },
      },
    };

    const merged = mergeRules(base, {
      excludeSelectorsRegexes: {
        "[data-testid='tweetText'] span": ["^[0-9a-zA-Z]{30,}$", "^0x[a-f0-9]+$"],
        ".badge": ["^\\d+$"],
      },
      globalAttributes: {
        "[class='notranslate app-holder']": { translate: "yes" },
        header: { translate: "yes" },
      },
    });

    expect(merged.excludeSelectorsRegexes).toEqual({
      "[data-testid='tweetText'] span": ["^[0-9a-zA-Z]{30,}$", "^0x[a-f0-9]+$"],
      ".badge": ["^\\d+$"],
    });
    expect(merged.globalAttributes).toEqual({
      "[class='notranslate app-holder']": {
        class: "app-holder",
        translate: "yes",
      },
      header: { translate: "yes" },
    });
    expect(base.excludeSelectorsRegexes?.["[data-testid='tweetText'] span"]).toEqual([
      "^[0-9a-zA-Z]{30,}$",
    ]);
    expect(base.globalAttributes?.["[class='notranslate app-holder']"]).toEqual({
      class: "app-holder",
    });
  });
});

describe("matchRule", () => {
  it("merges every matching rule in builtin then user order", () => {
    const userRules: Rule[] = [
      {
        id: "github-user-base",
        matches: ["*://github.com/*"],
        selectors: [".user-prose"],
        additionalExcludeSelectors: [".user-chrome"],
        theme: "highlight",
      },
      {
        id: "github-user-page",
        matches: ["*://github.com/openai/*"],
        additionalExcludeSelectors: [".second-exclusion"],
        theme: "paper",
      },
    ];

    const matched = matchRule(
      "https://github.com/openai/codex/issues/1?tab=comments",
      userRules,
    );

    expect(matched.id).toBe("github-user-page");
    expect(matched.selectors).toEqual([".user-prose"]);
    expect(matched.excludeSelectors).toContain(".diff-table");
    expect(matched.excludeSelectors).toContain(".user-chrome");
    expect(matched.excludeSelectors).toContain(".second-exclusion");
    expect(matched.theme).toBe("paper");
  });

  it("honors excludeMatches", () => {
    const rules: Rule[] = [
      {
        id: "docs-only",
        matches: ["*://example.com/*"],
        excludeMatches: ["*://example.com/admin/*"],
        theme: "grey",
      },
    ];

    expect(matchRule("https://example.com/docs", rules).id).toBe("docs-only");
    expect(matchRule("https://example.com/admin/users", rules).id).toBe(
      "general",
    );
  });

  it("keeps wildcard <all_urls> / *://*/* / https://*/* selectorMatches rules selector-gated while using OR semantics for specific-domain rules", () => {
    const wildcardRules: Rule[] = [
      {
        id: "wildcard-all-urls",
        matches: ["<all_urls>"],
        selectorMatches: ["article", ".story"],
        selectors: ["article"],
      },
      {
        id: "wildcard-star-scheme",
        matches: ["*://*/*"],
        selectorMatches: [".star-marker"],
        selectors: [".star-marker"],
      },
      {
        id: "wildcard-https-scheme",
        matches: ["https://*/*"],
        selectorMatches: [".https-marker"],
        selectors: [".https-marker"],
      },
      {
        id: "wildcard-http-scheme",
        matches: ["http://*/*"],
        selectorMatches: [".http-marker"],
        selectors: [".http-marker"],
      },
    ];

    expect(matchRule("https://example.com/post", wildcardRules).id).toBe(
      "general",
    );
    expect(matchRule("http://example.com/post", wildcardRules).id).toBe(
      "general",
    );
    expect(
      matchRule("https://example.com/post", wildcardRules, {
        hasSelector: (selector) => selector === ".story",
      }).id,
    ).toBe("wildcard-all-urls");
    expect(
      matchRule("https://example.com/post", wildcardRules, {
        hasSelector: (selector) => selector === ".star-marker",
      }).id,
    ).toBe("wildcard-star-scheme");
    expect(
      matchRule("https://example.com/post", wildcardRules, {
        hasSelector: (selector) => selector === ".https-marker",
      }).id,
    ).toBe("wildcard-https-scheme");
    expect(
      matchRule("http://example.com/post", wildcardRules, {
        hasSelector: (selector) => selector === ".http-marker",
      }).id,
    ).toBe("wildcard-http-scheme");

    const domainOrRules: Rule[] = [
      {
        id: "domain-or-selector",
        matches: ["*://example.com/*"],
        excludeMatches: ["*://blocked.example/*"],
        selectorMatches: [".story"],
        selectors: ["article"],
      },
    ];

    // URL matches -> activates immediately without needing DOM selectorMatches
    const urlMatchedBg = matchRule("https://example.com/post", domainOrRules);
    expect(urlMatchedBg.id).toBe("domain-or-selector");
    document.body.innerHTML = "<main><p>No .story selector here</p></main>";
    expect(applySelectorCandidates(urlMatchedBg, document).id).toBe(
      "domain-or-selector",
    );

    // Unlisted domain -> deferred until DOM selectorMatches hits
    const otherDomainBg = matchRule("https://other.example/post", domainOrRules);
    expect(otherDomainBg.id).toBe("general");
    expect(applySelectorCandidates(otherDomainBg, document).id).toBe("general");
    document.body.innerHTML = '<div class="story"><p>Story body</p></div>';
    expect(applySelectorCandidates(otherDomainBg, document).id).toBe(
      "domain-or-selector",
    );

    // excludeMatches ALWAYS wins even when selectorMatches matches the DOM
    const excludedBg = matchRule("https://blocked.example/post", domainOrRules);
    expect(excludedBg.id).toBe("general");
    expect(applySelectorCandidates(excludedBg, document).id).toBe("general");
    expect(
      matchRule("https://blocked.example/post", domainOrRules, {
        hasSelector: (selector) => selector === ".story",
      }).id,
    ).toBe("general");
    document.body.innerHTML = "";
  });

  it("provides a document-backed selector matcher for content scripts", () => {
    document.body.innerHTML = "<main><article>Story</article></main>";
    const rules: Rule[] = [
      {
        id: "article-layout",
        matches: ["*://example.com/*"],
        selectorMatches: ["article"],
        selectors: ["article"],
      },
    ];

    expect(
      matchRuleInPage("https://example.com/post", rules, document).id,
    ).toBe("article-layout");
  });

  it("merges remote rules after built-ins and before user rules", () => {
    const remoteRules: Rule[] = [
      {
        id: "remote-github",
        matches: ["*://github.com/*"],
        selectors: [".remote-prose"],
        theme: "grey",
      },
    ];
    const userRules: Rule[] = [
      {
        id: "user-github",
        matches: ["*://github.com/*"],
        additionalExcludeSelectors: [".user-control"],
        theme: "paper",
      },
    ];

    const remoteOnly = matchRule("https://github.com/openai/codex", [], {
      remoteRules,
      baseOverrides: { theme: "highlight" },
    });
    expect(remoteOnly.id).toBe("remote-github");
    expect(remoteOnly.selectors).toEqual([".remote-prose"]);
    expect(remoteOnly.theme).toBe("grey");

    const withUser = matchRule("https://github.com/openai/codex", userRules, {
      remoteRules,
    });
    expect(withUser.id).toBe("user-github");
    expect(withUser.theme).toBe("paper");
    expect(withUser.excludeSelectors).toContain(".user-control");
  });

  it("activates builtin selectorMatches rules via OR semantics (domain hit or custom-domain DOM hit)", () => {
    // Domain in matches -> immediate match even before DOM selector check
    const listedBg = matchRule("https://mastodon.social/@user/1");
    expect(listedBg.id).toBe("ported-mastodon");
    document.body.innerHTML = "<main><p>Shell before hydration</p></main>";
    expect(applySelectorCandidates(listedBg, document).id).toBe(
      "ported-mastodon",
    );

    // Custom Mastodon domain -> activates via DOM selectorMatches
    const customMastodonBg = matchRule("https://fosstodon.org/@user/1");
    expect(customMastodonBg.id).toBe("general");
    expect(applySelectorCandidates(customMastodonBg, document).id).toBe(
      "general",
    );
    document.body.innerHTML = '<div id="mastodon"><p>Toot content</p></div>';
    expect(applySelectorCandidates(customMastodonBg, document).id).toBe(
      "ported-mastodon",
    );

    // excludeMatches blocks Mastodon rule even when div#mastodon is present
    const excludedMastodonBg = matchRule("https://www.r-project.org/");
    expect(applySelectorCandidates(excludedMastodonBg, document).id).toBe(
      "general",
    );
    document.body.innerHTML = "";
  });

  it("supports builtin OR semantics for custom-domain Substack, Notion, Perplexity, v1-notranslate, v1-presites, and prevents misfires", () => {
    // Custom-domain Substack
    document.head.innerHTML =
      '<link href="https://substackcdn.com/bundle/app.js" rel="preload">';
    document.body.innerHTML = "<article><p>Newsletter post</p></article>";
    const substackBg = matchRule("https://custom-newsletter.example/p/hello");
    expect(substackBg.id).toBe("general");
    const substackResolved = applySelectorCandidates(substackBg, document);
    expect(substackResolved.id).toBe("ported-substack");
    expect(substackResolved.excludeSelectors).toContain(".publication-footer");
    document.head.innerHTML = "";

    // Custom-domain Notion
    document.body.innerHTML = '<div class="notion-app"><p>Doc</p></div>';
    const notionBg = matchRule("https://docs.custom-company.example/guide");
    expect(notionBg.id).toBe("general");
    const notionResolved = applySelectorCandidates(notionBg, document);
    expect(notionResolved.id).toBe("ported-notion");
    expect(notionResolved.excludeSelectors).toContain(".notion-code-block");

    // Unlisted page with <html translate="no"> activates v1-notranslate
    document.documentElement.setAttribute("translate", "no");
    document.body.innerHTML = "<main><p>Content</p></main>";
    const notranslateBg = matchRule("https://unlisted-app.example/page");
    expect(notranslateBg.id).toBe("general");
    const notranslateResolved = applySelectorCandidates(notranslateBg, document);
    expect(notranslateResolved.id).toBe("v1-notranslate");
    expect(notranslateResolved.excludeSelectors).not.toContain(".notranslate");
    expect(notranslateResolved.excludeSelectors).not.toContain(
      "[translate='no']",
    );

    // v1-notranslate excludeMatches prevents activation on Springer eproofing
    const springerBg = matchRule(
      "https://eproofing.springer.com/article/journals/123",
    );
    const springerResolved = applySelectorCandidates(springerBg, document);
    expect(springerResolved.id).not.toBe("v1-notranslate");
    expect(springerResolved.excludeSelectors).toContain(".notranslate");
    document.documentElement.removeAttribute("translate");

    // Perplexity matches v1-notranslate via URL (OR semantics) AND merges ported-perplexity while keeping PRE excluded
    const perplexityBg = matchRule("https://www.perplexity.ai/search/123");
    expect(perplexityBg.id).toBe("ported-perplexity");
    expect(perplexityBg.excludeSelectors).not.toContain(".notranslate");
    expect(perplexityBg.excludeTags).toContain("PRE");
    expect(perplexityBg.stayOriginalSelectors).toContain("a.citation");
    const perplexityResolved = applySelectorCandidates(perplexityBg, document);
    expect(perplexityResolved.id).toBe("ported-perplexity");
    expect(perplexityResolved.excludeSelectors).not.toContain(".notranslate");
    expect(perplexityResolved.excludeTags).toContain("PRE");

    // ChatGPT and Claude with ProseMirror[translate=no] must NOT activate v1-notranslate
    document.body.innerHTML = '<div class="ProseMirror" translate="no"></div>';
    for (const url of [
      "https://chatgpt.com/c/1",
      "https://claude.ai/chat/1",
    ]) {
      const resolved = applySelectorCandidates(matchRule(url), document);
      expect(resolved.excludeSelectors, url).toContain(".notranslate");
      expect(resolved.excludeSelectors, url).toContain("[translate='no']");
      expect(resolved.excludeTags, url).toContain("PRE");
    }

    // v1-presites: URL match on lwn.net AND selector match on unlisted pre.changelog
    const lwnRule = matchRule("https://lwn.net/Articles/12345/");
    expect(lwnRule.id).toBe("v1-presites");
    expect(lwnRule.excludeTags).not.toContain("PRE");
    document.body.innerHTML = '<pre class="changelog">v1.0 release notes</pre>';
    const changelogBg = matchRule("https://pkg.example/releases");
    const changelogResolved = applySelectorCandidates(changelogBg, document);
    expect(changelogResolved.id).toBe("v1-presites");
    expect(changelogResolved.excludeTags).not.toContain("PRE");

    // v1-txt must NOT fire on ordinary HTML pages with sibling body > pre, only plain-text body > pre:only-child
    const exampleBg = matchRule("https://example.com/");
    document.body.innerHTML = "<main><p>Article</p></main><pre>const x = 1;</pre>";
    const htmlWithPreResolved = applySelectorCandidates(exampleBg, document);
    expect(htmlWithPreResolved.id).toBe("general");
    expect(htmlWithPreResolved.excludeTags).toContain("PRE");
    document.body.innerHTML = "<pre>Plain text document body</pre>";
    const plainTxtResolved = applySelectorCandidates(exampleBg, document);
    expect(plainTxtResolved.id).toBe("v1-txt");
    expect(plainTxtResolved.excludeTags).not.toContain("PRE");

    // v1-fix-header must NOT misfire on ordinary sites with <header><nav>
    document.body.innerHTML =
      '<header><nav><a href="/">Home</a></nav><h1>Site</h1></header><article><header><h2>Title</h2></header><p>Body</p></article>';
    const genericBg = matchRule("https://generic-blog.example/post");
    const genericResolved = applySelectorCandidates(genericBg, document);
    expect(genericResolved.id).toBe("general");
    expect(genericResolved.excludeSelectors).toContain(".notranslate");

    // Tailwind [class*='line-clamp-'] must NOT trigger v1-autoheight or ported-you-search on generic sites
    document.body.innerHTML = '<div class="line-clamp-2">Card text</div>';
    const tailwindResolved = applySelectorCandidates(exampleBg, document);
    expect(tailwindResolved.id).toBe("general");
    expect(tailwindResolved.injectedCss?.join("\n") ?? "").not.toContain(
      "[style*='max-height']",
    );
    expect(tailwindResolved.excludeSelectors).toContain(".notranslate");
    expect(tailwindResolved.excludeSelectors).toContain("[translate='no']");

    // ported-arxiv must NOT leak onto non-arXiv PDF pages
    document.body.innerHTML =
      '<embed type="application/pdf" src="https://example.com/doc.pdf">';
    const pdfResolved = applySelectorCandidates(genericBg, document);
    expect(pdfResolved.id).toBe("general");
    expect(pdfResolved.enableRichTranslate).toBe(true);
    document.body.innerHTML = "";
  });

  it("preserves exact builtin < remote < user precedence with zero duplicate additional* entries in applySelectorCandidates", () => {
    document.body.innerHTML = '<div id="mastodon"><p>Toot content</p></div>';
    const remoteRules: Rule[] = [
      {
        id: "remote-selector",
        matches: ["*://mastodon.social/*"],
        selectorMatches: ["div#mastodon"],
        additionalExcludeSelectors: [".remote-sel-excl"],
        theme: "grey",
      },
      {
        id: "remote-plain",
        matches: ["*://mastodon.social/*"],
        additionalExcludeSelectors: [".remote-plain-excl"],
      },
    ];
    const userRules: Rule[] = [
      {
        id: "user-plain",
        matches: ["*://mastodon.social/*"],
        additionalExcludeSelectors: [".user-plain-excl"],
        theme: "paper",
      },
      {
        id: "user-selector",
        matches: ["*://mastodon.social/*"],
        selectorMatches: ["div#mastodon"],
        additionalExcludeSelectors: [".user-sel-excl"],
      },
    ];

    const bgRule = matchRule("https://mastodon.social/@user/1", userRules, {
      remoteRules,
      baseOverrides: { theme: "underline" },
    });
    const resolved = applySelectorCandidates(bgRule, document);
    const direct = matchRule("https://mastodon.social/@user/1", userRules, {
      remoteRules,
      baseOverrides: { theme: "underline" },
      hasSelector: (sel) => document.querySelector(sel) !== null,
    });

    expect(resolved).toEqual(direct);
    expect(resolved.id).toBe("user-selector");
    expect(resolved.theme).toBe("paper");
    // Ensure additionalExcludeSelectors were never double-merged
    expect(
      resolved.excludeSelectors?.filter((s) => s === ".user-plain-excl"),
    ).toHaveLength(1);
    expect(
      resolved.excludeSelectors?.filter((s) => s === ".remote-plain-excl"),
    ).toHaveLength(1);
  });
});

describe("validateRule", () => {
  it("accepts a valid object or JSON string", () => {
    const rule = {
      id: "example",
      matches: ["*://example.com/*"],
      translationMode: "dual",
      paragraphMinTextCount: 2,
    };

    expect(validateRule(rule)).toEqual({ ok: true, errors: [] });
    expect(validateRule(JSON.stringify(rule))).toEqual({
      ok: true,
      errors: [],
    });
  });

  it("rejects malformed JSON and invalid rule fields", () => {
    expect(validateRule('{"matches": [}').ok).toBe(false);

    const invalid = validateRule({
      matches: "*://example.com/*",
      translationMode: "translated",
      paragraphMinTextCount: -1,
    });
    expect(invalid.ok).toBe(false);
    expect(invalid.errors).toEqual(
      expect.arrayContaining([
        expect.stringContaining("matches"),
        expect.stringContaining("translationMode"),
        expect.stringContaining("paragraphMinTextCount"),
      ]),
    );
  });

  it("rejects missing, empty, and unknown editor input", () => {
    expect(validateRule({ id: "missing-matches" }).ok).toBe(false);
    expect(validateRule({ matches: [] }).ok).toBe(false);
    expect(
      validateRule({ matches: ["*://example.com/*"], typo: true }).ok,
    ).toBe(false);
  });

  it("validates new rule-engine fields", () => {
    expect(
      validateRule({
        id: "extended",
        matches: ["*://example.com/*"],
        additionalSelectors: ["article .summary"],
        excludeTagsRemove: ["PRE"],
        stayOriginalTagsRemove: ["CODE"],
        excludeSelectorsRemove: [".notranslate"],
        excludeSelectorsRegexes: { "p span": ["^[A-Z0-9]{20,}$"] },
        excludeRegexps: ["^\\d+\\s+MIN\\s+READ$"],
        paragraphMinWordCount: 2,
        blockMinWordCount: 4,
        globalAttributes: { ".notranslate": { class: "" } },
        urlChangeDelay: 1500,
      }),
    ).toEqual({ ok: true, errors: [] });

    expect(
      validateRule({
        matches: ["*://example.com/*"],
        urlChangeDelay: -10,
      }).ok,
    ).toBe(false);

    expect(
      validateRule({
        matches: ["*://example.com/*"],
        paragraphMinWordCount: -1,
      }).ok,
    ).toBe(false);

    expect(
      validateRule({
        matches: ["*://example.com/*"],
        blockMinWordCount: -1,
      }).ok,
    ).toBe(false);
  });

  it("enforces the safe allowlist on globalAttributes keys", () => {
    expect(
      validateRule({
        matches: ["*://example.com/*"],
        globalAttributes: {
          ".target": {
            class: "visible",
            translate: "yes",
            style: "display:block;",
            label: "",
            dir: "ltr",
            lang: "en",
          },
        },
      }),
    ).toEqual({ ok: true, errors: [] });

    for (const dangerousAttr of [
      "onclick",
      "onerror",
      "ONERROR",
      "href",
      "src",
      "srcdoc",
    ]) {
      const result = validateRule({
        matches: ["*://example.com/*"],
        globalAttributes: {
          body: { [dangerousAttr]: "alert(1)" },
        },
      });
      expect(result.ok, `should reject ${dangerousAttr}`).toBe(false);
    }
  });
});

describe("isBlockedSiteUrl", () => {
  it("blocks known translator web UIs", () => {
    expect(isBlockedSiteUrl("https://translate.google.com/?sl=en&tl=zh-CN")).toBe(
      true,
    );
    expect(isBlockedSiteUrl("https://translate.google.co.jp/")).toBe(true);
    expect(isBlockedSiteUrl("https://translate.google.cn/")).toBe(true);
    expect(isBlockedSiteUrl("https://translate.google.com.hk/")).toBe(true);
    expect(isBlockedSiteUrl("https://www.deepl.com/translator")).toBe(true);
    expect(isBlockedSiteUrl("https://www.deepl.com/en/translator#en/zh/hi")).toBe(
      true,
    );
    expect(
      isBlockedSiteUrl("https://www.deepl.com/zh-hans/translator#en/zh/hi"),
    ).toBe(true);
    expect(isBlockedSiteUrl("https://fanyi.baidu.com/")).toBe(true);
    expect(isBlockedSiteUrl("https://fanyi.youdao.com/index.html")).toBe(true);
  });

  it("blocks sensitive banking and payment checkout portals", () => {
    expect(isBlockedSiteUrl("https://www.chase.com/personal/banking")).toBe(true);
    expect(isBlockedSiteUrl("https://secure.bankofamerica.com/login")).toBe(true);
    expect(isBlockedSiteUrl("https://www.wellsfargo.com/")).toBe(true);
    expect(isBlockedSiteUrl("https://www.citi.com/credit-cards")).toBe(true);
    expect(isBlockedSiteUrl("https://www.hsbc.co.uk/security/")).toBe(true);
    expect(isBlockedSiteUrl("https://mybank.icbc.com.cn/icbc/newperbank/")).toBe(
      true,
    );
    expect(isBlockedSiteUrl("https://www.cmbchina.com/")).toBe(true);
    expect(isBlockedSiteUrl("https://www.paypal.com/checkoutnow?token=abc")).toBe(
      true,
    );
  });

  it("does not block normal sites, localhost, non-checkout pages, or lookalikes", () => {
    expect(isBlockedSiteUrl("https://example.com/article")).toBe(false);
    expect(isBlockedSiteUrl("http://localhost:3000/")).toBe(false);
    expect(isBlockedSiteUrl("https://www.deepl.com/docs-api")).toBe(false);
    expect(isBlockedSiteUrl("https://www.paypal.com/us/home")).toBe(false);
    expect(isBlockedSiteUrl("https://notchase.com/")).toBe(false);
    expect(isBlockedSiteUrl("https://translate.google.com.example.com/")).toBe(
      false,
    );
    expect(isBlockedSiteUrl("not-a-valid-url")).toBe(false);
  });
});
