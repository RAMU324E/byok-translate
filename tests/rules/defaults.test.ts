import { describe, expect, it } from "vitest";

import { generalRule } from "../../src/background/rules/defaults";
import { validateRule } from "../../src/background/rules/match";

describe("generalRule", () => {
  it("provides a complete, valid extraction baseline", () => {
    expect(validateRule(generalRule)).toEqual({ ok: true, errors: [] });
    expect(generalRule.matches).toEqual(["<all_urls>"]);
    expect(generalRule.excludeTags).toEqual(
      expect.arrayContaining([
        "SCRIPT",
        "AIO-CODE",
        "TTS-SENTENCE",
        "RELIN-TARGET",
        "DATETIME",
      ]),
    );
    expect(generalRule.excludeTags).not.toContain("MATH");
    expect(generalRule.excludeTags).not.toContain("KBD");
    expect(generalRule.stayOriginalTags).toContain("CODE");
    expect(generalRule.stayOriginalTags).toContain("KBD");
    expect(generalRule.stayOriginalTags).toContain("math");
    expect(generalRule.excludeSelectors).not.toContain("nav");
    expect(generalRule.excludeSelectors).not.toContain("[role='navigation']");
    expect(generalRule.excludeSelectors).toEqual(
      expect.arrayContaining([
        ".notranslate",
        "[translate='no']",
        '[contenteditable]:not([contenteditable="false"])',
        "h1 br",
        "h2 br",
        "h3 br",
        "h4 br",
        ".prism-code",
        ".material-icons",
        "span[class^='material-symbols-']",
        ".social-share",
        "#monica-content-root",
      ]),
    );
    expect(generalRule.stayOriginalSelectors).toEqual(
      expect.arrayContaining([
        ".math-block",
        ".math-container",
        '[aria-labelledby^="MathJax-SVG"]',
        "span.math.inline",
        "span.math.display",
        ".mathjax-block",
        "span.pretex-inline",
        "span.math-inline",
        ".reference-citations",
        "[data-test='json-editor']",
        ".jp-CodeMirrorEditor",
        "cds-code-snippet",
        ".interactive-markdown__code",
        "#ace-editor",
        "table.processedcode",
        "em[translate=no]",
        "code[translate=no]",
        "a[translate=no]",
        "b[translate=no]",
        "span.variable[translate=no]",
      ]),
    );
    expect(generalRule.excludeSelectorsRegexes).toEqual({
      "td,th": [
        "/^[A-Z0-9\\-_.]+$/",
        "/^[0-9,]+\\s+tokens$/i",
        "/^Up to [a-zA-Z]*\\s+\\d*$/i",
        "/^(\\/[a-zA-Z0-9\\-_.]+)+$/",
        "/^Model$/",
        "/^[a-z]+-[0-9]+B\\*?$/i",
      ],
      ".breadcrumbs": ["/^.{0,50}$/"],
    });
    expect(generalRule.extraBlockSelectors).toEqual(
      expect.arrayContaining([
        "turbo-frame",
        "readme-toc",
        "#hs_cos_wrapper_post_body",
        "option",
        "label",
        "button",
        "[class*='menu-button']",
      ]),
    );
    expect(generalRule.extraBlockSelectors).not.toContain("br");
    expect(generalRule.extraInlineSelectors).toEqual(
      expect.arrayContaining([
        "p a span",
        "article a span",
        "p > span a span",
        "a[data-testid='Link'] span",
        ".MathJax_Preview",
        ".MathJax",
        "math",
        ".highlighter--highlighted",
        ".rw-highlight",
        "ruby *",
        "p > button",
        "p span button",
      ]),
    );
    expect(generalRule.atomicBlockSelectors).toEqual(
      expect.arrayContaining(["relin-hc", "x-p", "app-keyword-content"]),
    );
    expect(generalRule.allBlockTags).toContain("C-WIZ");
    expect(generalRule.inlineTags).toBeUndefined();
    expect(generalRule.blockMinWordCount).toBe(4);
    expect(generalRule.paragraphMinWordCount).toBe(1);
    expect(generalRule.mutationExcludeSelectors).toEqual(
      expect.arrayContaining([
        "[data-imt]",
        "span.highlighter--highlighted",
        "mark",
        "pre",
        "pre code",
        ".uacc-clickable",
      ]),
    );
    expect(generalRule.translationMode).toBe("dual");
  });
});
