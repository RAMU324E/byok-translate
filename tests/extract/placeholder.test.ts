import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  decode,
  decodePlaceholders,
  encode,
  encodePlaceholders,
} from "../../src/content/extract/placeholder";

const braces = { open: "{", close: "}" };
const bold = { open: "<b>", close: "</b>" };

function sourceNodes(html: string): Node[] {
  const source = document.createElement("div");
  source.innerHTML = html;
  return Array.from(source.childNodes);
}

function fragmentHtml(fragment: DocumentFragment): string {
  const output = document.createElement("div");
  output.append(fragment);
  return output.innerHTML;
}

describe("placeholder encoding and decoding", () => {
  beforeEach(() => {
    document.body.replaceChildren();
    vi.restoreAllMocks();
  });

  it("round-trips paired, nested, void, and stay-original elements", () => {
    const encoded = encode(
      sourceNodes(
        'Read <a href="/guide">read <strong>this</strong></a> <img src="x.png"> <code>npm test</code>.',
      ),
      braces,
    );

    expect(encoded.text).toBe("Read {1}read {2}this{/2}{/1} {3} {4}.");
    expect(encoded.placeholders.size).toBe(4);

    const decoded = decode(
      "Lire {1}lisez {2}ceci{/2}{/1} {3} {4}.",
      encoded.placeholders,
      braces,
    );

    expect(fragmentHtml(decoded)).toBe(
      'Lire <a href="/guide">lisez <strong>ceci</strong></a> <img src="x.png"> <code>npm test</code>.',
    );
  });

  it("collapses redundant single-child inline wrapper chains into one placeholder token", () => {
    const encoded = encode(
      sourceNodes(
        'See <span><span><strong>important</strong></span></span> and <a href="/guide"><em>docs</em></a>.',
      ),
      braces,
    );

    expect(encoded.text).toBe("See {1}important{/1} and {2}docs{/2}.");
    expect(encoded.placeholders.size).toBe(2);

    const decoded = decode(
      "Voir {1}important{/1} et {2}documentation{/2}.",
      encoded.placeholders,
      braces,
    );

    expect(fragmentHtml(decoded)).toBe(
      'Voir <span><span><strong>important</strong></span></span> et <a href="/guide"><em>documentation</em></a>.',
    );
  });

  it("treats mjx- and latex custom elements as standalone placeholders by default", () => {
    const encoded = encode(
      sourceNodes(
        "Formula <mjx-container>x^2</mjx-container> and <latex-math>y^2</latex-math> end.",
      ),
      braces,
    );

    expect(encoded.text).toBe("Formula {1} and {2} end.");
    const decoded = decode("公式 {1} 和 {2} 结束。", encoded.placeholders, braces);
    expect(fragmentHtml(decoded)).toBe(
      "公式 <mjx-container>x^2</mjx-container> 和 <latex-math>y^2</latex-math> 结束。",
    );
  });

  it("decodes whitespace-corrupted and fullwidth-bracket placeholder tokens cleanly", () => {
    const encoded = encode(
      sourceNodes('Click <a href="/docs">here</a> and run <code>pnpm test</code>.'),
      braces,
    );
    const decodedBraces = decode(
      "点击 ｛ 1 ｝这里｛ / 1 ｝ 并运行 { 2 }。",
      encoded.placeholders,
      braces,
    );
    expect(fragmentHtml(decodedBraces)).toBe(
      '点击 <a href="/docs">这里</a> 并运行 <code>pnpm test</code>。',
    );

    const doubleBrace = { open: "{{", close: "}}" };
    const encodedDouble = encode(sourceNodes("<em>hello</em>"), doubleBrace);
    expect(
      fragmentHtml(decode("{{ 1 }}你好{{ / 1 }}", encodedDouble.placeholders, doubleBrace)),
    ).toBe("<em>你好</em>");

    const encodedHtml = encode(sourceNodes("<strong>bold</strong>"), bold);
    expect(
      fragmentHtml(decode("< b > 1 < / b >粗体< b > / 1 < / b >", encodedHtml.placeholders, bold)),
    ).toBe("<strong>粗体</strong>");
  });

  it("compensates glued Latin word boundaries around standalone placeholders without over-spacing CJK", () => {
    const encoded = encode(
      sourceNodes("Run <code>pnpm test</code> before shipping."),
      braces,
    );

    const gluedEnglish = decode("Execute{1}before release.", encoded.placeholders, braces);
    expect(fragmentHtml(gluedEnglish)).toBe(
      "Execute <code>pnpm test</code> before release.",
    );

    const gluedCjk = decode("执行{1}之后发布。", encoded.placeholders, braces);
    expect(fragmentHtml(gluedCjk)).toBe("执行<code>pnpm test</code>之后发布。");
  });

  it("restores elements in translated placeholder order", () => {
    const encoded = encode(
      sourceNodes("<em>one</em> then <strong>two</strong>"),
      braces,
    );
    const decoded = decode(
      "{2}deux{/2} puis {1}un{/1}",
      encoded.placeholders,
      braces,
    );

    expect(fragmentHtml(decoded)).toBe(
      "<strong>deux</strong> puis <em>un</em>",
    );
  });

  it("supports HTML delimiter tokens and the contract aliases", () => {
    const encoded = encodePlaceholders(
      sourceNodes('<a href="/">word</a>'),
      bold,
    );
    expect(encoded.text).toBe("<b>1</b>word<b>/1</b>");

    const decoded = decodePlaceholders(
      "<b>1</b>mot<b>/1</b>",
      encoded.placeholders,
      bold,
    );
    expect(fragmentHtml(decoded)).toBe('<a href="/">mot</a>');
  });

  it("drops malformed and missing markers while preserving unknown tokens as literal text", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const encoded = encode(
      sourceNodes("<span>first</span><span>second</span>"),
      braces,
    );

    const decoded = decode(
      "{99}extra{/99} {1}kept",
      encoded.placeholders,
      braces,
    );

    expect(fragmentHtml(decoded)).toBe("{99}extra{/99} kept");
    expect(warn).toHaveBeenCalledWith(
      "[imt] Dropped unmatched opening placeholder 1",
    );
    expect(warn).toHaveBeenCalledWith(
      "[imt] Translation omitted placeholder 2",
    );
  });

  it("escapes literal {digits} and {/digits} tokens in source text and strips duplicate ids", () => {
    const encoded = encode(
      sourceNodes(
        'Format {0} and {1} and {/1} with <a id="dup-link" href="/x">word</a> and <code id="dup-code"><span id="inner-id">x</span></code>',
      ),
      braces,
    );

    expect(encoded.text).toBe(
      "Format {\\0} and {\\1} and {\\/1} with {1}word{/1} and {2}",
    );
    const decoded = decode(
      "格式 {\\0} 和 {\\1} 和 {\\/1} 用 {1}词{/1} 和 {2}",
      encoded.placeholders,
      braces,
    );
    expect(fragmentHtml(decoded)).toBe(
      '格式 {0} 和 {1} 和 {/1} 用 <a href="/x">词</a> 和 <code><span>x</span></code>',
    );
  });

  it("leaves literal {digits} untouched when a paragraph has no inline placeholders", () => {
    const encoded = encode(
      sourceNodes("Plain format {0} and {/1} without tags"),
      braces,
    );
    expect(encoded.placeholders.size).toBe(0);
    expect(encoded.text).toBe("Plain format {0} and {/1} without tags");

    const decoded = decode(
      "纯文本格式 {0} 和 {/1} 无标签",
      encoded.placeholders,
      braces,
    );
    expect(fragmentHtml(decoded)).toBe("纯文本格式 {0} 和 {/1} 无标签");
  });

  it("ignores duplicate placeholder pairs without warning", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const encoded = encode(sourceNodes("<em>one</em>"), braces);

    const decoded = decode(
      "{1}un{/1} plus {1}duplicate{/1}",
      encoded.placeholders,
      braces,
    );

    expect(fragmentHtml(decoded)).toBe("<em>un</em> plus duplicate");
    expect(warn).not.toHaveBeenCalled();
  });

  it("preserves rule-specific stay-original elements", () => {
    const encoded = encode(
      sourceNodes('<span class="formula">x + y</span> text'),
      braces,
      (element) => element.classList.contains("formula"),
    );
    const decoded = decode("{1} texte", encoded.placeholders, braces);

    expect(encoded.text).toBe("{1} text");
    expect(fragmentHtml(decoded)).toBe(
      '<span class="formula">x + y</span> texte',
    );
  });

  it("keeps escape/unescape symmetric for spaced/case-variant tokens and enforces strict symmetric delimiters", () => {
    const encodedSpaced = encode(
      sourceNodes("Literal { 1 } and <em>emphasized</em>"),
      braces,
    );
    expect(encodedSpaced.text).toBe("Literal { \\1 } and {1}emphasized{/1}");
    expect(
      fragmentHtml(
        decode("字面 { \\1 } 与 {1}强调{/1}", encodedSpaced.placeholders, braces),
      ),
    ).toBe("字面 { 1 } 与 <em>强调</em>");

    const encodedBold = encode(
      sourceNodes("Literal &lt;B&gt;1&lt;/B&gt; and <em>text</em>"),
      bold,
    );
    expect(encodedBold.text).toBe("Literal <B>\\1</B> and <b>1</b>text<b>/1</b>");
    expect(
      fragmentHtml(
        decode("字面 <B>\\1</B> 与 <b>1</b>正文<b>/1</b>", encodedBold.placeholders, bold),
      ),
    ).toBe("字面 &lt;B&gt;1&lt;/B&gt; 与 <em>正文</em>");

    const hashStyle = { open: "#", close: "#" };
    const encodedHash = encode(
      sourceNodes("Items #1 #2 and <code>ok</code>"),
      hashStyle,
    );
    expect(encodedHash.text).toBe("Items #1 #2 and #1#");
    expect(
      fragmentHtml(
        decode("项目 #1 #2 与 #1#", encodedHash.placeholders, hashStyle),
      ),
    ).toBe("项目 #1 #2 与 <code>ok</code>");
  });

  it("downgrades custom element inline wrappers to plain spans with safe presentation attributes only", () => {
    const encoded = encode(
      sourceNodes(
        '<yt-formatted-string force-default-style="" is-empty="" slot="header" data-reactive="1" class="style-scope ytd-watch-metadata" style="color: red;" dir="ltr" lang="en" title="Video title" id="x">Title</yt-formatted-string>',
      ),
      braces,
    );

    expect(encoded.text).toBe("{1}Title{/1}");

    const decoded = decode("{1}视频标题{/1}", encoded.placeholders, braces);
    const container = document.createElement("div");
    container.append(decoded);

    expect(container.querySelector("yt-formatted-string")).toBeNull();
    const span = container.firstElementChild;
    expect(span?.tagName).toBe("SPAN");
    expect(span?.textContent).toBe("视频标题");
    expect(span?.getAttribute("class")).toBe("style-scope ytd-watch-metadata");
    expect(span?.getAttribute("style")).toBe("color: red;");
    expect(span?.getAttribute("dir")).toBe("ltr");
    expect(span?.getAttribute("lang")).toBe("en");
    expect(span?.getAttribute("title")).toBe("Video title");
    expect(span?.hasAttribute("id")).toBe(false);
    expect(span?.hasAttribute("force-default-style")).toBe(false);
    expect(span?.hasAttribute("is-empty")).toBe(false);
    expect(span?.hasAttribute("slot")).toBe(false);
    expect(span?.hasAttribute("data-reactive")).toBe(false);
  });

  it("downgrades custom elements inside collapsed wrapper chains while keeping standard HTML tags intact", () => {
    const encoded = encode(
      sourceNodes(
        '<yt-formatted-string id="outer" force-default-style="" class="yt-title"><b id="inner" class="bold-text">text</b></yt-formatted-string> and <a href="/watch" id="lnk"><yt-attributed-string is-empty="" dir="auto">link</yt-attributed-string></a>',
      ),
      braces,
    );

    expect(encoded.text).toBe("{1}text{/1} and {2}link{/2}");

    const decoded = decode(
      "{1}文本{/1} 与 {2}链接{/2}",
      encoded.placeholders,
      braces,
    );
    const container = document.createElement("div");
    container.append(decoded);

    expect(container.querySelector("yt-formatted-string")).toBeNull();
    expect(container.querySelector("yt-attributed-string")).toBeNull();
    expect(container.innerHTML).toBe(
      '<span class="yt-title"><b class="bold-text">文本</b></span> 与 <a href="/watch"><span dir="auto">链接</span></a>',
    );
  });

  it("continues cloning standard HTML inline wrappers without regressions", () => {
    const encoded = encode(
      sourceNodes(
        '<a href="/docs" data-track="nav" id="a1">link</a> <strong class="hi">bold</strong> <em lang="en">ital</em> <code>const x = 1</code> <span data-role="badge" id="s1">tag</span>',
      ),
      braces,
    );

    const decoded = decode(
      "{1}链接{/1} {2}加粗{/2} {3}斜体{/3} {4} {5}标签{/5}",
      encoded.placeholders,
      braces,
    );

    expect(fragmentHtml(decoded)).toBe(
      '<a href="/docs" data-track="nav">链接</a> <strong class="hi">加粗</strong> <em lang="en">斜体</em> <code>const x = 1</code> <span data-role="badge">标签</span>',
    );
  });
});
