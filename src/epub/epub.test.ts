import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/preact";
import { h } from "preact";
import { afterEach, describe, expect, it, vi } from "vitest";

const epubBrowserMock = vi.hoisted(() => ({
  runtime: {
    connect: vi.fn(),
    sendMessage: vi.fn(),
    onConnect: { addListener: vi.fn(), removeListener: vi.fn() },
  },
  storage: {
    local: { get: vi.fn(), set: vi.fn() },
    onChanged: { addListener: vi.fn(), removeListener: vi.fn() },
  },
}));

vi.mock("webextension-polyfill", () => ({
  default: epubBrowserMock,
}));

import { DEFAULT_CONFIG } from "../shared/config";
import {
  clearAllDocumentSessions,
  computeBytesSha256,
  documentSessionStore,
  fnv1aHex,
  loadDocumentSession,
  saveDocumentSession,
} from "../shared/document-session";
import type {
  ContentTranslatePort,
  TranslatePortRequest,
  TranslatePortResponse,
} from "../shared/messages";
import type { Config } from "../shared/types";
import {
  buildZipBlob,
  indexZipArchive,
  readZipEntries,
  type ZipEntryInput,
} from "../shared/zip";
import {
  buildTranslatedEpub,
  EPUB_MIME_TYPE,
  translatedEpubFilename,
} from "./builder";
import { epubErrorText, epubText } from "./i18n";
import {
  buildEpubParagraphAnchor,
  EpubTranslatorPage,
  hydrateEpubBookFromSession,
  prepareEpubBookForRetranslate,
} from "./index";
import { hasXmlParserError, parseEpubBuffer } from "./parser";
import { rewriteChapterXhtml, translateEpubBook } from "./translator";
import { EpubError } from "./types";

const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8");

const COVER_PNG_BYTES = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0xde, 0xad, 0xbe, 0xef, 0x42, 0x99, 0x01, 0x02,
]);

const CONTAINER_XML = `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`;

const CONTENT_OPF = `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="bookid">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="bookid">urn:uuid:12345678-1234-1234-1234-123456789abc</dc:identifier>
    <dc:title>The Starlight Archive</dc:title>
    <dc:creator>Elena Vance</dc:creator>
    <dc:language>en</dc:language>
  </metadata>
  <manifest>
    <item id="style" href="Styles/main.css" media-type="text/css"/>
    <item id="cover-img" href="Images/cover.png" media-type="image/png" properties="cover-image"/>
    <item id="ch1" href="Text/Chapter%201.xhtml" media-type="application/xhtml+xml"/>
    <item id="ch2" href="Text/jp-vertical.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine>
    <itemref idref="ch1"/>
    <itemref idref="ch2"/>
  </spine>
</package>`;

const MAIN_CSS = `body { font-family: serif; line-height: 1.6; }
.vrtl { writing-mode: vertical-rl; -webkit-writing-mode: vertical-rl; }`;

const CHAPTER_1_XHTML = `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" lang="en">
  <head>
    <title>Chapter One</title>
    <link rel="stylesheet" type="text/css" href="../Styles/main.css"/>
  </head>
  <body>
    <h1 id="ch1-title">The Dawn of Glass</h1>
    <p id="p1" class="lead">The observatory stood quiet above the harbor.</p>
    <p>   </p>
    <p>42</p>
    <p><code>const answer = 42;</code></p>
    <pre><code>function ignored() { return true; }</code></pre>
    <blockquote><p>Stars remember every voyage.</p></blockquote>
    <ul>
      <li>First compass bearing.</li>
    </ul>
  </body>
</html>`;

const CHAPTER_2_JP_VERTICAL_XHTML = `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" class="vrtl" lang="ja">
  <head>
    <title>第二章</title>
    <link rel="stylesheet" type="text/css" href="../Styles/main.css"/>
  </head>
  <body>
    <h2>星降る夜</h2>
    <p id="jp1">古い<ruby>魔法<rt>まほう</rt></ruby>の本が開かれた。</p>
  </body>
</html>`;

async function blobToUint8Array(blob: Blob): Promise<Uint8Array> {
  if (typeof blob.arrayBuffer === "function") {
    return new Uint8Array(await blob.arrayBuffer());
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error ?? new Error("Read failed"));
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
    reader.readAsArrayBuffer(blob);
  });
}

async function buildSyntheticEpubBuffer(
  overrides: {
    extraEntries?: ZipEntryInput[];
    chapter1Xml?: string;
    putMimetypeLast?: boolean;
  } = {},
): Promise<Uint8Array> {
  const baseEntries: ZipEntryInput[] = [
    { name: "META-INF/container.xml", bytes: encoder.encode(CONTAINER_XML) },
    { name: "OEBPS/content.opf", bytes: encoder.encode(CONTENT_OPF) },
    { name: "OEBPS/Styles/main.css", bytes: encoder.encode(MAIN_CSS) },
    { name: "OEBPS/Images/cover.png", bytes: COVER_PNG_BYTES },
    {
      name: "OEBPS/Text/Chapter 1.xhtml",
      bytes: encoder.encode(overrides.chapter1Xml ?? CHAPTER_1_XHTML),
    },
    {
      name: "OEBPS/Text/jp-vertical.xhtml",
      bytes: encoder.encode(CHAPTER_2_JP_VERTICAL_XHTML),
    },
    ...(overrides.extraEntries ?? []),
  ];
  const mimetypeEntry: ZipEntryInput = {
    name: "mimetype",
    bytes: encoder.encode(EPUB_MIME_TYPE),
  };
  const entries = overrides.putMimetypeLast
    ? [...baseEntries, mimetypeEntry]
    : [mimetypeEntry, ...baseEntries];

  const blob = buildZipBlob(entries, { mimeType: EPUB_MIME_TYPE });
  return blobToUint8Array(blob);
}

function makeTestConfig(patch: Partial<Config> = {}): Config {
  return {
    ...DEFAULT_CONFIG,
    service: "google",
    sourceLanguage: "auto",
    targetLanguage: "zh-CN",
    glossaries: [{ k: "Starlight", v: "星光" }],
    promptPreset: "fiction",
    ...patch,
  };
}

function createMockTranslatePort(
  handler: (
    request: Extract<TranslatePortRequest, { type: "translate" }>,
    emit: (res: TranslatePortResponse) => void,
  ) => void,
): {
  port: ContentTranslatePort;
  requests: Array<Extract<TranslatePortRequest, { type: "translate" }>>;
  disconnected: () => boolean;
} {
  const messageListeners = new Set<(msg: TranslatePortResponse) => void>();
  const disconnectListeners = new Set<() => void>();
  const requests: Array<Extract<TranslatePortRequest, { type: "translate" }>> = [];
  let isDisconnected = false;

  const port: ContentTranslatePort = {
    postMessage(message) {
      if (message.type !== "translate") return;
      requests.push(message);
      queueMicrotask(() => {
        if (isDisconnected) return;
        handler(message, (res) => {
          if (isDisconnected) return;
          for (const listener of messageListeners) listener(res);
        });
      });
    },
    onMessage(listener) {
      messageListeners.add(listener);
      return () => messageListeners.delete(listener);
    },
    onDisconnect(listener) {
      disconnectListeners.add(listener);
      return () => disconnectListeners.delete(listener);
    },
    disconnect() {
      if (isDisconnected) return;
      isDisconnected = true;
      for (const listener of disconnectListeners) listener();
    },
  };

  return { port, requests, disconnected: () => isDisconnected };
}

describe("EPUB parser", () => {
  it("parses metadata, manifest, URL-encoded spine paths, ruby text, and vertical-rl detection", async () => {
    const buf = await buildSyntheticEpubBuffer();
    const book = await parseEpubBuffer(buf, "starlight.epub");

    expect(book.metadata.title).toBe("The Starlight Archive");
    expect(book.metadata.creator).toBe("Elena Vance");
    expect(book.metadata.language).toBe("en");
    expect(book.metadata.opfPath).toBe("OEBPS/content.opf");
    expect(book.metadata.opfDir).toBe("OEBPS");

    expect(book.chapters).toHaveLength(2);

    const ch1 = book.chapters[0]!;
    expect(ch1.path).toBe("OEBPS/Text/Chapter 1.xhtml");
    expect(ch1.title).toBe("The Dawn of Glass");
    expect(ch1.isVertical).toBe(false);
    expect(ch1.wasHtmlFallback).toBe(false);
    // Skips empty <p>, numeric-only <p>42</p>, <code>-only <p>, and <pre><code>.
    // Extracts inner <p> of <blockquote> rather than outer <blockquote>.
    expect(ch1.paragraphs.map((p) => [p.tagName, p.text])).toEqual([
      ["h1", "The Dawn of Glass"],
      ["p", "The observatory stood quiet above the harbor."],
      ["p", "Stars remember every voyage."],
      ["li", "First compass bearing."],
    ]);

    const ch2 = book.chapters[1]!;
    expect(ch2.path).toBe("OEBPS/Text/jp-vertical.xhtml");
    expect(ch2.title).toBe("星降る夜");
    expect(ch2.isVertical).toBe(true);
    // Ruby <rt>まほう</rt> stripped cleanly so Japanese translation stays crisp.
    expect(ch2.paragraphs.map((p) => p.text)).toEqual([
      "星降る夜",
      "古い魔法の本が開かれた。",
    ]);
    expect(book.totalParagraphs).toBe(6);
  });

  it("rejects DRM-encrypted EPUBs with DRM_PROTECTED error", async () => {
    const drmEncryptionXml = `<?xml version="1.0" encoding="UTF-8"?>
<encryption xmlns="urn:oasis:names:tc:opendocument:xmlns:container"
            xmlns:enc="http://www.w3.org/2001/04/xmlenc#">
  <enc:EncryptedData>
    <enc:EncryptionMethod Algorithm="http://www.w3.org/2001/04/xmlenc#aes128-cbc"/>
    <enc:CipherData>
      <enc:CipherReference URI="OEBPS/Text/Chapter%201.xhtml"/>
    </enc:CipherData>
  </enc:EncryptedData>
</encryption>`;

    const buf = await buildSyntheticEpubBuffer({
      extraEntries: [
        {
          name: "META-INF/encryption.xml",
          bytes: encoder.encode(drmEncryptionXml),
        },
      ],
    });

    await expect(parseEpubBuffer(buf, "locked.epub")).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof EpubError && err.code === "DRM_PROTECTED",
    );
    expect(epubErrorText("DRM_PROTECTED", "zh-CN")).toContain("DRM");
    expect(epubErrorText("DRM_PROTECTED", "en")).toContain("DRM");
    expect(epubErrorText("DRM_PROTECTED", "ja")).toContain("DRM");
    expect(epubErrorText("DRM_PROTECTED", "zh-TW")).toContain("DRM");
  });

  it("allows harmless IDPF and Adobe font obfuscation in META-INF/encryption.xml", async () => {
    const fontObfuscationXml = `<?xml version="1.0" encoding="UTF-8"?>
<encryption xmlns="urn:oasis:names:tc:opendocument:xmlns:container"
            xmlns:enc="http://www.w3.org/2001/04/xmlenc#">
  <enc:EncryptedData>
    <enc:EncryptionMethod Algorithm="http://www.idpf.org/2008/embedding"/>
    <enc:CipherData>
      <enc:CipherReference URI="OEBPS/Fonts/serif.otf"/>
    </enc:CipherData>
  </enc:EncryptedData>
  <enc:EncryptedData>
    <enc:EncryptionMethod Algorithm="http://ns.adobe.com/pdf/enc#RC"/>
    <enc:CipherData>
      <enc:CipherReference URI="OEBPS/Fonts/sans.ttf"/>
    </enc:CipherData>
  </enc:EncryptedData>
</encryption>`;

    const buf = await buildSyntheticEpubBuffer({
      extraEntries: [
        {
          name: "META-INF/encryption.xml",
          bytes: encoder.encode(fontObfuscationXml),
        },
      ],
    });

    const book = await parseEpubBuffer(buf, "fonts-obfuscated.epub");
    expect(book.chapters).toHaveLength(2);
    expect(book.totalParagraphs).toBe(6);
  });

  it("falls back to HTML5 parsing for malformed EPUB 2 chapters and rewrites valid XHTML", async () => {
    const malformedEpub2 = `<html>
      <head><title>Legacy Chapter</title></head>
      <body>
        <h1>Legacy Title</h1>
        <p id="legacy-p">Line one<br>Line two &amp; more.</p>
      </body>
    </html>`;

    const buf = await buildSyntheticEpubBuffer({ chapter1Xml: malformedEpub2 });
    const book = await parseEpubBuffer(buf, "legacy.epub");
    const ch1 = book.chapters[0]!;
    expect(ch1.wasHtmlFallback).toBe(true);
    expect(ch1.paragraphs.map((p) => p.text)).toEqual([
      "Legacy Title",
      "Line one Line two & more.",
    ]);

    ch1.paragraphs[0]!.translation = "旧版标题";
    ch1.paragraphs[1]!.translation = "第一行 第二行与更多。";

    const rewritten = rewriteChapterXhtml(ch1, "dual", "zh-CN");
    const parsed = new DOMParser().parseFromString(
      rewritten,
      "application/xhtml+xml",
    );
    expect(hasXmlParserError(parsed)).toBe(false);
    expect(parsed.querySelectorAll(".byok-epub-trans")).toHaveLength(2);
  });
});

describe("EPUB XHTML rewriter & translator", () => {
  it("round-trips footnotes, return targets and inline fractions without flattening math into prose", async () => {
    const chapter1Xml = `<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">
      <head><title>Notes</title></head><body>
        <p id="ratio">The ratio is <math xmlns="http://www.w3.org/1998/Math/MathML"><mfrac><mi>a</mi><mi>b</mi></mfrac></math> here.<a id="ref" epub:type="noteref" href="#note"><sup>[1]</sup></a></p>
        <aside id="note" epub:type="footnote"><p>See source. <a href="#ref">Back</a></p></aside>
        <p>Next paragraph.</p>
      </body></html>`;
    const input = await parseEpubBuffer(await buildSyntheticEpubBuffer({ chapter1Xml }));
    const mock = createMockTranslatePort((req, emit) => {
      emit({
        type: "translateResult",
        requestId: req.requestId,
        results: req.paragraphs.map(({ id, text }) => ({
          id,
          text: text.replace("The ratio is", "比率为").replace("here.", "所示。")
            .replace("See source.", "参见来源。").replace("Back", "返回")
            .replace("Next paragraph.", "下一段。"),
        })),
        done: true,
      });
    });
    const book = await translateEpubBook(input, makeTestConfig(), { openPort: () => mock.port });
    for (const mode of ["translation", "dual"] as const) {
      const zipped = await blobToUint8Array(buildTranslatedEpub(book, mode, "zh-CN"));
      const entries = await readZipEntries(zipped);
      const xml = decoder.decode(entries.get("OEBPS/Text/Chapter 1.xhtml"));
      const doc = new DOMParser().parseFromString(xml, "application/xhtml+xml");
      expect(hasXmlParserError(doc)).toBe(false);
      expect(doc.querySelectorAll('[id="ref"]')).toHaveLength(1);
      expect(doc.getElementById("ref")?.getAttribute("href")).toBe("#note");
      expect(doc.querySelector("#ref sup")?.textContent).toBe("[1]");
      expect(doc.querySelector('#note a[href="#ref"]')?.textContent).toBe(mode === "dual" ? "Back" : "返回");
      expect(doc.querySelector("#ratio math mfrac")?.children).toHaveLength(2);
      expect(doc.body.textContent).toContain("下一段。");
      if (mode === "dual") {
        expect(doc.querySelector("#ratio + .byok-epub-trans math mfrac")?.children).toHaveLength(2);
        expect(doc.querySelector("#ratio + .byok-epub-trans")?.textContent?.replace(/\s/g, "")).toBe("比率为ab所示。[1]");
      } else {
        expect(doc.body.textContent?.replace(/\s/g, "")).toBe("比率为ab所示。[1]参见来源。返回下一段。");
      }
    }
    expect(mock.requests[0]!.paragraphs.some(({ text }) => text.includes("ab"))).toBe(false);
  });

  it("groups prose across <em> and collapses internal newlines around footnote anchors", async () => {
    const chapter1Xml = `<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">
      <head><title>Prose</title></head><body>
        <p id="fox">The
          <em>quick</em>
          brown   fox<a id="fn1" epub:type="noteref" href="#n1">[1]</a>
          jumps.</p>
      </body></html>`;
    const input = await parseEpubBuffer(await buildSyntheticEpubBuffer({ chapter1Xml }));
    const ch1 = input.chapters[0]!;
    expect(ch1.paragraphs.map((p) => p.text)).toEqual([
      "The quick brown fox",
      "jumps.",
    ]);

    ch1.paragraphs[0]!.translation = "敏捷的棕色狐狸";
    ch1.paragraphs[1]!.translation = "跳了起来。";

    for (const mode of ["translation", "dual"] as const) {
      const xml = rewriteChapterXhtml(ch1, mode, "zh-CN");
      const doc = new DOMParser().parseFromString(xml, "application/xhtml+xml");
      expect(hasXmlParserError(doc)).toBe(false);
      expect(doc.querySelectorAll('[id="fn1"]')).toHaveLength(1);
      expect(doc.getElementById("fn1")?.getAttribute("href")).toBe("#n1");
      expect(doc.getElementById("fn1")?.textContent).toBe("[1]");
      if (mode === "dual") {
        const trans = doc.querySelector("#fox + .byok-epub-trans");
        expect(trans?.textContent).toBe("敏捷的棕色狐狸[1] 跳了起来。");
        expect(trans?.querySelector("a")?.getAttribute("href")).toBe("#n1");
      } else {
        expect(doc.getElementById("fox")?.textContent).toBe("敏捷的棕色狐狸[1] 跳了起来。");
      }
    }
  });

  it("keeps <ruby> prose intact alongside protected anchors, strips <rt> in both modes, and avoids duplicate xml:id", async () => {
    const chapter1Xml = `<html xmlns="http://www.w3.org/1999/xhtml">
      <head><title>Ruby</title></head><body>
        <p id="jp-ref">古い<ruby>魔法<rt>まほう</rt></ruby>の本<a id="fn1" xml:id="x-fn1" href="#n1">[1]</a></p>
        <p id="jp-id-ruby">古い<ruby id="r1">魔法<rp>(</rp><rt>まほう</rt><rp>)</rp></ruby>の本<a xml:id="x-fn2" href="#n2">[2]</a></p>
      </body></html>`;
    const input = await parseEpubBuffer(await buildSyntheticEpubBuffer({ chapter1Xml }));
    const ch1 = input.chapters[0]!;
    // First paragraph stays a single coherent segment instead of fragmenting across <ruby>
    expect(ch1.paragraphs[0]!.text).toBe("古い魔法の本");
    expect(ch1.paragraphs.map((p) => p.text)).toEqual([
      "古い魔法の本",
      "古い",
      "魔法",
      "の本",
    ]);

    ch1.paragraphs[0]!.translation = "古老的魔法之书";
    ch1.paragraphs[1]!.translation = "古老的";
    ch1.paragraphs[2]!.translation = "魔法";
    ch1.paragraphs[3]!.translation = "之书";

    const countXmlId = (doc: Document, value: string): number =>
      Array.from(doc.getElementsByTagName("*")).filter(
        (node) =>
          node.getAttributeNS("http://www.w3.org/XML/1998/namespace", "id") === value ||
          node.getAttribute("xml:id") === value,
      ).length;

    const transDoc = new DOMParser().parseFromString(
      rewriteChapterXhtml(ch1, "translation", "zh-CN"),
      "application/xhtml+xml",
    );
    expect(hasXmlParserError(transDoc)).toBe(false);
    expect(transDoc.getElementsByTagName("rt")).toHaveLength(0);
    expect(transDoc.getElementsByTagName("rp")).toHaveLength(0);
    expect(transDoc.getElementById("jp-ref")?.textContent).toBe("古老的魔法之书[1]");
    expect(transDoc.getElementById("fn1")?.getAttribute("href")).toBe("#n1");
    expect(transDoc.getElementById("jp-id-ruby")?.textContent).toBe("古老的魔法之书[2]");
    expect(transDoc.getElementById("r1")).not.toBeNull();
    expect(countXmlId(transDoc, "x-fn1")).toBe(1);
    expect(countXmlId(transDoc, "x-fn2")).toBe(1);

    const dualDoc = new DOMParser().parseFromString(
      rewriteChapterXhtml(ch1, "dual", "zh-CN"),
      "application/xhtml+xml",
    );
    expect(hasXmlParserError(dualDoc)).toBe(false);
    expect(dualDoc.querySelectorAll('[id="fn1"]')).toHaveLength(1);
    expect(dualDoc.querySelectorAll('[id="r1"]')).toHaveLength(1);
    expect(countXmlId(dualDoc, "x-fn1")).toBe(1);
    expect(countXmlId(dualDoc, "x-fn2")).toBe(1);
    const transRef = dualDoc.querySelector("#jp-ref + .byok-epub-trans")!;
    expect(transRef.getElementsByTagName("rt")).toHaveLength(0);
    expect(transRef.textContent).toBe("古老的魔法之书[1]");
    const transIdRuby = dualDoc.querySelector("#jp-id-ruby + .byok-epub-trans")!;
    expect(transIdRuby.getElementsByTagName("rt")).toHaveLength(0);
    expect(transIdRuby.getElementsByTagName("rp")).toHaveLength(0);
    expect(transIdRuby.textContent).toBe("古老的魔法之书[2]");
  });

  it("preserves boundary spaces inside recursed inline elements while trimming outer block indentation, and keeps untranslated <ruby> readings on partial export", async () => {
    const chapter1Xml = `<html xmlns="http://www.w3.org/1999/xhtml">
      <head><title>Inline Spaces</title></head><body>
        <p id="a-trail"><a href="#1">Hello </a>world</p>
        <p id="a-lead">Hello<a href="#1"> world</a></p>
        <p id="em-nested"><em>Hello <a id="fn1" href="#n1">[1]</a> world </em>continues</p>
        <p id="outer-indent">
          <a href="#1">  Hello</a> world
        </p>
        <p id="partial-ruby"><ruby id="r1">漢字<rt>かんじ</rt></ruby><a id="fn2" href="#n2">[2]</a><ruby id="r2">世界<rt>せかい</rt></ruby></p>
      </body></html>`;

    const input = await parseEpubBuffer(
      await buildSyntheticEpubBuffer({ chapter1Xml }),
    );
    const ch1 = input.chapters[0]!;
    expect(ch1.paragraphs.map((p) => p.text)).toEqual([
      "Hello",
      "world",
      "Hello",
      "world",
      "Hello",
      "world",
      "continues",
      "Hello",
      "world",
      "漢字",
      "世界",
    ]);

    const translations: Array<string | undefined> = [
      "Bonjour",
      "monde",
      "Bonjour",
      "monde",
      "Bonjour",
      "monde",
      "continue",
      "Bonjour",
      "monde",
      "汉字",
      undefined, // Leave second <ruby id="r2"> untranslated
    ];
    translations.forEach((tr, idx) => {
      ch1.paragraphs[idx]!.translation = tr;
    });

    const transDoc = new DOMParser().parseFromString(
      rewriteChapterXhtml(ch1, "translation", "zh-CN"),
      "application/xhtml+xml",
    );
    expect(hasXmlParserError(transDoc)).toBe(false);
    expect(transDoc.getElementById("a-trail")?.textContent).toBe("Bonjour monde");
    expect(transDoc.getElementById("a-lead")?.textContent).toBe("Bonjour monde");
    expect(transDoc.getElementById("em-nested")?.textContent).toBe(
      "Bonjour [1] monde continue",
    );
    // Outer block indentation inside <a href="#1">  Hello</a> must NOT produce a leading space inside <a>
    expect(transDoc.querySelector("#outer-indent a")?.textContent).toBe("Bonjour");
    expect(transDoc.getElementById("outer-indent")?.textContent?.trim()).toBe(
      "Bonjour world".replace("world", "monde"),
    );

    // Partial translation-only export strips <rt> from translated <ruby id="r1">
    // while keeping <rt> intact inside untranslated <ruby id="r2">
    expect(transDoc.querySelectorAll("#r1 rt")).toHaveLength(0);
    expect(transDoc.getElementById("r1")?.textContent).toBe("汉字");
    expect(transDoc.querySelectorAll("#r2 rt")).toHaveLength(1);
    expect(transDoc.querySelector("#r2 rt")?.textContent).toBe("せかい");

    const dualDoc = new DOMParser().parseFromString(
      rewriteChapterXhtml(ch1, "dual", "zh-CN"),
      "application/xhtml+xml",
    );
    expect(hasXmlParserError(dualDoc)).toBe(false);
    expect(dualDoc.querySelector("#a-trail + .byok-epub-trans")?.textContent).toBe(
      "Bonjour monde",
    );
    expect(dualDoc.querySelector("#a-lead + .byok-epub-trans")?.textContent).toBe(
      "Bonjour monde",
    );
    expect(dualDoc.querySelector("#em-nested + .byok-epub-trans")?.textContent).toBe(
      "Bonjour [1] monde continue",
    );
  });

  it("rewrites dual and translation-only XHTML with zero parsererror, unique IDs, and vertical-rl CSS", async () => {
    const buf = await buildSyntheticEpubBuffer();
    const book = await parseEpubBuffer(buf, "starlight.epub");

    const ch1 = book.chapters[0]!;
    ch1.paragraphs[0]!.translation = "玻璃黎明";
    ch1.paragraphs[1]!.translation = "天文台静静矗立在海港上方。";
    ch1.paragraphs[2]!.translation = "群星铭记每一次航行。";
    ch1.paragraphs[3]!.translation = "首个罗盘方位。";

    const dualXml = rewriteChapterXhtml(ch1, "dual", "zh-CN");
    const dualDoc = new DOMParser().parseFromString(
      dualXml,
      "application/xhtml+xml",
    );
    expect(hasXmlParserError(dualDoc)).toBe(false);
    expect(dualDoc.getElementById("byok-epub-style")).not.toBeNull();
    // Original IDs preserved and never duplicated on translated siblings
    expect(dualDoc.querySelectorAll('[id="p1"]')).toHaveLength(1);
    expect(dualDoc.querySelectorAll('[id="ch1-title"]')).toHaveLength(1);
    const transNodes = dualDoc.querySelectorAll(".byok-epub-trans");
    expect(transNodes).toHaveLength(4);
    expect(transNodes[0]!.localName.toLowerCase()).toBe("h1");
    expect(transNodes[0]!.getAttribute("lang")).toBe("zh-CN");
    expect(transNodes[1]!.localName.toLowerCase()).toBe("p");
    expect(transNodes[1]!.textContent).toBe("天文台静静矗立在海港上方。");
    // List item keeps translation inside <li> to preserve valid list structure
    expect(transNodes[3]!.parentElement?.localName.toLowerCase()).toBe("li");

    // Translation-only mode preserves structural attributes and replaces text
    const transOnlyXml = rewriteChapterXhtml(ch1, "translation", "zh-CN");
    const transOnlyDoc = new DOMParser().parseFromString(
      transOnlyXml,
      "application/xhtml+xml",
    );
    expect(hasXmlParserError(transOnlyDoc)).toBe(false);
    expect(transOnlyDoc.getElementById("byok-epub-style")).toBeNull();
    const p1 = transOnlyDoc.getElementById("p1");
    expect(p1?.textContent).toBe("天文台静静矗立在海港上方。");
    expect(p1?.getAttribute("class")).toBe("lead");
    expect(p1?.getAttribute("lang")).toBe("zh-CN");

    // Vertical-rl Japanese chapter gets vertical-safe injected CSS
    const ch2 = book.chapters[1]!;
    ch2.paragraphs[0]!.translation = "星落之夜";
    ch2.paragraphs[1]!.translation = "古老的魔法书被翻开了。";
    const verticalDualXml = rewriteChapterXhtml(ch2, "dual", "zh-CN");
    const verticalDoc = new DOMParser().parseFromString(
      verticalDualXml,
      "application/xhtml+xml",
    );
    expect(hasXmlParserError(verticalDoc)).toBe(false);
    const styleText =
      verticalDoc.getElementById("byok-epub-style")?.textContent ?? "";
    expect(styleText).toContain("writing-mode: inherit");
    expect(styleText).toContain("-webkit-writing-mode: inherit");
  });

  it("translates via background port, supports partial-failure resume, and handles AbortSignal", async () => {
    const buf = await buildSyntheticEpubBuffer();
    const book = await parseEpubBuffer(buf, "starlight.epub");
    const config = makeTestConfig();

    // First run: fail on chapter 2 after chapter 1 completes
    let callCount = 0;
    const progressUpdates: number[] = [];
    const partialBook = structuredClone(book);

    const firstMock = createMockTranslatePort((req, emit) => {
      callCount += 1;
      if (callCount === 2) {
        emit({
          type: "translateResult",
          requestId: req.requestId,
          results: [
            {
              id: req.paragraphs[0]!.id,
              error: {
                code: "RATE_LIMIT",
                message: "Rate limit exceeded",
                retryable: true,
              },
            },
          ],
          done: true,
        });
        return;
      }
      emit({
        type: "translateResult",
        requestId: req.requestId,
        results: req.paragraphs.map((p) => ({
          id: p.id,
          text: `[ZH] ${p.text}`,
        })),
        done: true,
      });
    });

    await expect(
      translateEpubBook(partialBook, config, {
        mode: "dual",
        openPort: () => firstMock.port,
        onProgress: (p) => {
          progressUpdates.push(p.completedParagraphs);
          partialBook.chapters[p.chapterIndex] = p.chapter;
        },
      }),
    ).rejects.toThrow("Rate limit exceeded");

    expect(firstMock.requests[0]!.glossary).toEqual(config.glossaries);
    expect(firstMock.requests[0]!.promptPreset).toBe("fiction");
    expect(partialBook.chapters[0]!.status).toBe("done");
    expect(partialBook.chapters[1]!.status).toBe("error");
    expect(progressUpdates.some((n) => n === 4)).toBe(true);

    // Second run (resume): skips chapter 1 and only sends chapter 2's 2 paragraphs
    const resumeMock = createMockTranslatePort((req, emit) => {
      emit({
        type: "translateResult",
        requestId: req.requestId,
        results: req.paragraphs.map((p) => ({
          id: p.id,
          text: `[ZH] ${p.text}`,
        })),
        done: true,
      });
    });

    const completed = await translateEpubBook(partialBook, config, {
      mode: "dual",
      openPort: () => resumeMock.port,
    });

    expect(resumeMock.requests).toHaveLength(1);
    expect(resumeMock.requests[0]!.paragraphs).toHaveLength(2);
    expect(completed.chapters[0]!.status).toBe("done");
    expect(completed.chapters[1]!.status).toBe("done");
    expect(completed.chapters[1]!.paragraphs[1]!.translation).toBe(
      "[ZH] 古い魔法の本が開かれた。",
    );

    // AbortSignal cancellation
    const controller = new AbortController();
    const abortMock = createMockTranslatePort(() => {
      // Never responds — wait for abort
    });
    const abortPromise = translateEpubBook(book, config, {
      openPort: () => abortMock.port,
      signal: controller.signal,
    });
    controller.abort();
    await expect(abortPromise).rejects.toSatisfy(
      (err: unknown) => err instanceof DOMException && err.name === "AbortError",
    );
    expect(abortMock.disconnected()).toBe(true);
  });
});

describe("EPUB builder", () => {
  it("rebuilds standards-compliant EPUB with mimetype as Entry #0 (Store), intact binary assets, and valid bilingual XHTML", async () => {
    // Intentionally place mimetype last in source ZIP to verify builder enforces Entry #0 rule!
    const sourceBuf = await buildSyntheticEpubBuffer({ putMimetypeLast: true });
    const parsed = await parseEpubBuffer(sourceBuf, "Starlight Archive.epub");
    const config = makeTestConfig();

    const mock = createMockTranslatePort((req, emit) => {
      emit({
        type: "translateResult",
        requestId: req.requestId,
        results: req.paragraphs.map((p) => ({
          id: p.id,
          text: `译：${p.text}`,
        })),
        done: true,
      });
    });

    const translatedBook = await translateEpubBook(parsed, config, {
      mode: "dual",
      openPort: () => mock.port,
    });

    const dualBlob = buildTranslatedEpub(translatedBook, "dual", "zh-CN");
    expect(dualBlob.type).toBe(EPUB_MIME_TYPE);

    const dualBytes = await blobToUint8Array(dualBlob);
    const index = indexZipArchive(dualBytes);
    expect(index[0]!.name).toBe("mimetype");
    expect(index[0]!.compressionMethod).toBe(0); // Uncompressed Store mode required by EPUB spec

    const rebuiltEntries = await readZipEntries(dualBytes);
    expect(decoder.decode(rebuiltEntries.get("mimetype")!)).toBe(
      "application/epub+zip",
    );
    // Cover image bytes preserved 100% byte-for-byte
    expect(rebuiltEntries.get("OEBPS/Images/cover.png")).toEqual(
      COVER_PNG_BYTES,
    );
    // CSS & OPF preserved intact
    expect(decoder.decode(rebuiltEntries.get("OEBPS/Styles/main.css")!)).toBe(
      MAIN_CSS,
    );
    expect(decoder.decode(rebuiltEntries.get("OEBPS/content.opf")!)).toBe(
      CONTENT_OPF,
    );

    // Rewritten spine chapters are valid XHTML with bilingual blocks
    const rebuiltCh1 = decoder.decode(
      rebuiltEntries.get("OEBPS/Text/Chapter 1.xhtml")!,
    );
    const ch1Doc = new DOMParser().parseFromString(
      rebuiltCh1,
      "application/xhtml+xml",
    );
    expect(hasXmlParserError(ch1Doc)).toBe(false);
    expect(ch1Doc.querySelectorAll(".byok-epub-trans")).toHaveLength(4);
    expect(rebuiltCh1).toContain("译：The observatory stood quiet above the harbor.");

    const rebuiltCh2 = decoder.decode(
      rebuiltEntries.get("OEBPS/Text/jp-vertical.xhtml")!,
    );
    const ch2Doc = new DOMParser().parseFromString(
      rebuiltCh2,
      "application/xhtml+xml",
    );
    expect(hasXmlParserError(ch2Doc)).toBe(false);
    expect(ch2Doc.querySelectorAll(".byok-epub-trans")).toHaveLength(2);
    expect(rebuiltCh2).toContain("译：古い魔法の本が開かれた。");

    // Translation-only build also produces valid XHTML without dual style
    const transBlob = buildTranslatedEpub(
      translatedBook,
      "translation",
      "zh-CN",
    );
    const transEntries = await readZipEntries(await blobToUint8Array(transBlob));
    const transCh1 = decoder.decode(
      transEntries.get("OEBPS/Text/Chapter 1.xhtml")!,
    );
    const transDoc = new DOMParser().parseFromString(
      transCh1,
      "application/xhtml+xml",
    );
    expect(hasXmlParserError(transDoc)).toBe(false);
    expect(transDoc.getElementById("p1")?.textContent).toBe(
      "译：The observatory stood quiet above the harbor.",
    );

    expect(translatedEpubFilename("my-novel.epub", "dual", "zh-CN")).toBe(
      "my-novel.zh-CN.bilingual.epub",
    );
    expect(translatedEpubFilename("my-novel.epub", "translation", "en")).toBe(
      "my-novel.en.translated.epub",
    );
    expect(epubText("title", "en")).toBe("Translate Local EPUB Ebook");
  });

  it("sanitizes HTML5-fallback XHTML with xmlns, HTML entities, bad XML comments, unbound prefixes, and illegal control chars", async () => {
    const dirtyEpub2 = `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml">
  <head><title>Dirty Legacy</title></head>
  <body>
    <!-- a -- b -->
    <!-- trailing- -->
    <p id="dirty-p" o:p="1">Hello&nbsp;world&mdash;test\u0007<br>next line.</p>
  </body>
</html>`;

    const buf = await buildSyntheticEpubBuffer({ chapter1Xml: dirtyEpub2 });
    const book = await parseEpubBuffer(buf, "dirty.epub");
    const ch1 = book.chapters[0]!;
    expect(ch1.wasHtmlFallback).toBe(true);
    ch1.paragraphs[0]!.translation = "你好世界—测试 下一行。";

    const rewritten = rewriteChapterXhtml(ch1, "dual", "zh-CN");
    expect(rewritten).not.toContain("<!--?xml");
    expect(rewritten).not.toContain("o:p=");
    expect(rewritten).not.toContain("\u0007");
    expect((rewritten.match(/xmlns="http:\/\/www\.w3\.org\/1999\/xhtml"/g) ?? []).length).toBe(1);

    const parsed = new DOMParser().parseFromString(
      rewritten,
      "application/xhtml+xml",
    );
    expect(hasXmlParserError(parsed)).toBe(false);
    expect(parsed.querySelectorAll(".byok-epub-trans")).toHaveLength(1);
  });

  it("skips EPUB 3 nav documents in spine (preserving nav.xhtml byte-for-byte) and skips inline <nav> blocks", async () => {
    const navXml = `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">
  <head><title>Navigation</title></head>
  <body>
    <nav epub:type="toc">
      <h1>Contents</h1>
      <ol><li><a href="Text/Chapter%201.xhtml">Chapter One</a></li></ol>
    </nav>
  </body>
</html>`;
    const opfWithNav = CONTENT_OPF.replace(
      `<item id="ch1"`,
      `<item id="toc-nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>\n    <item id="ch1"`,
    ).replace(
      `<itemref idref="ch1"/>`,
      `<itemref idref="toc-nav"/>\n    <itemref idref="ch1"/>`,
    );
    const ch1WithInlineNav = CHAPTER_1_XHTML.replace(
      "</body>",
      `<nav><p>In-chapter mini TOC</p></nav></body>`,
    );

    const navBytes = encoder.encode(navXml);
    const entries: ZipEntryInput[] = [
      { name: "mimetype", bytes: encoder.encode(EPUB_MIME_TYPE) },
      { name: "META-INF/container.xml", bytes: encoder.encode(CONTAINER_XML) },
      { name: "OEBPS/content.opf", bytes: encoder.encode(opfWithNav) },
      { name: "OEBPS/nav.xhtml", bytes: navBytes },
      { name: "OEBPS/Styles/main.css", bytes: encoder.encode(MAIN_CSS) },
      { name: "OEBPS/Images/cover.png", bytes: COVER_PNG_BYTES },
      { name: "OEBPS/Text/Chapter 1.xhtml", bytes: encoder.encode(ch1WithInlineNav) },
      { name: "OEBPS/Text/jp-vertical.xhtml", bytes: encoder.encode(CHAPTER_2_JP_VERTICAL_XHTML) },
    ];
    const epubBuf = await blobToUint8Array(
      buildZipBlob(entries, { mimeType: EPUB_MIME_TYPE }),
    );
    const book = await parseEpubBuffer(epubBuf, "with-nav.epub");

    expect(book.chapters.map((c) => c.path)).toEqual([
      "OEBPS/Text/Chapter 1.xhtml",
      "OEBPS/Text/jp-vertical.xhtml",
    ]);
    expect(
      book.chapters[0]!.paragraphs.some((p) => p.text.includes("In-chapter mini TOC")),
    ).toBe(false);

    book.chapters[0]!.paragraphs[0]!.translation = "玻璃黎明";
    const rebuilt = await readZipEntries(
      await blobToUint8Array(buildTranslatedEpub(book, "dual", "zh-CN")),
    );
    expect(Array.from(rebuilt.get("OEBPS/nav.xhtml")!)).toEqual(
      Array.from(navBytes),
    );
  });

  it("handles <figcaption> inline-block dual rewrite, inline media preservation in translation-only mode, -epub-writing-mode, scene:'epub', postMessage throw, mixed malformed encryption.xml, and uppercase MIMETYPE", async () => {
    const richChapter = `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" lang="ja" style="-epub-writing-mode: vertical-rl;">
  <head><title>Rich</title></head>
  <body>
    <figure>
      <img src="../Images/cover.png" alt="cover"/>
      <figcaption>Harbor at midnight.</figcaption>
    </figure>
    <p id="p-media">Look <img src="../Images/cover.png" alt="star"/> and <svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><circle r="3"/></svg> here.</p>
  </body>
</html>`;

    const entries: ZipEntryInput[] = [
      { name: "MIMETYPE", bytes: encoder.encode(EPUB_MIME_TYPE) },
      { name: "META-INF/container.xml", bytes: encoder.encode(CONTAINER_XML) },
      { name: "OEBPS/content.opf", bytes: encoder.encode(CONTENT_OPF) },
      { name: "OEBPS/Styles/main.css", bytes: encoder.encode(MAIN_CSS) },
      { name: "OEBPS/Images/cover.png", bytes: COVER_PNG_BYTES },
      { name: "OEBPS/Text/Chapter 1.xhtml", bytes: encoder.encode(richChapter) },
      { name: "OEBPS/Text/jp-vertical.xhtml", bytes: encoder.encode(CHAPTER_2_JP_VERTICAL_XHTML) },
    ];
    const book = await parseEpubBuffer(
      await blobToUint8Array(buildZipBlob(entries, { mimeType: EPUB_MIME_TYPE })),
      "rich.epub",
    );

    const ch1 = book.chapters[0]!;
    expect(ch1.isVertical).toBe(true);
    ch1.paragraphs[0]!.translation = "午夜海港。";
    ch1.paragraphs[1]!.translation = "看这里。";

    // Dual mode: <figcaption> gets child <span class="byok-epub-trans byok-epub-trans-block">,
    // and CSS includes -epub-writing-mode: inherit
    const dualXml = rewriteChapterXhtml(ch1, "dual", "zh-CN");
    const dualDoc = new DOMParser().parseFromString(dualXml, "application/xhtml+xml");
    expect(hasXmlParserError(dualDoc)).toBe(false);
    const figcaption = dualDoc.getElementsByTagName("figcaption")[0]!;
    expect(figcaption.querySelector(".byok-epub-trans")?.localName.toLowerCase()).toBe("span");
    expect(dualDoc.getElementsByTagName("figure")[0]!.querySelectorAll(":scope > p")).toHaveLength(0);
    expect(dualDoc.getElementById("byok-epub-style")?.textContent).toContain(
      "-epub-writing-mode: inherit",
    );

    // Translation-only mode: preserves inline <img> and <svg>
    const transXml = rewriteChapterXhtml(ch1, "translation", "zh-CN");
    const transDoc = new DOMParser().parseFromString(transXml, "application/xhtml+xml");
    expect(hasXmlParserError(transDoc)).toBe(false);
    const pMedia = transDoc.getElementById("p-media")!;
    expect(pMedia.getElementsByTagName("img")).toHaveLength(1);
    expect(pMedia.getElementsByTagName("svg")).toHaveLength(1);
    expect(pMedia.textContent).toContain("看这里。");

    // Uppercase MIMETYPE deduplicated in rebuilt EPUB
    const rebuiltBytes = await blobToUint8Array(
      buildTranslatedEpub(book, "dual", "zh-CN"),
    );
    const rebuiltIndex = indexZipArchive(rebuiltBytes);
    expect(rebuiltIndex[0]!.name).toBe("mimetype");
    expect(
      rebuiltIndex.filter((entry) => entry.name.toLowerCase() === "mimetype"),
    ).toHaveLength(1);

    // scene: "epub" sent on translate port & postMessage throw cleans up cleanly
    const mock = createMockTranslatePort((req, emit) => {
      emit({
        type: "translateResult",
        requestId: req.requestId,
        results: req.paragraphs.map((p) => ({ id: p.id, text: `T:${p.text}` })),
        done: true,
      });
    });
    await translateEpubBook(book, makeTestConfig(), {
      openPort: () => mock.port,
      forceRetranslate: true,
    });
    expect(mock.requests[0]!.scene).toBe("epub");

    const throwingPort: ContentTranslatePort = {
      postMessage() {
        throw new Error("Port send boom");
      },
      onMessage: () => () => {},
      onDisconnect: () => () => {},
      disconnect: vi.fn(),
    };
    await expect(
      translateEpubBook(book, makeTestConfig(), {
        openPort: () => throwingPort,
        forceRetranslate: true,
      }),
    ).rejects.toThrow("Port send boom");

    // Mixed malformed encryption.xml (2 EncryptedData, only 1 IDPF Algorithm) rejected as DRM
    const mixedMalformedEnc = `<encryption><EncryptedData><EncryptionMethod Algorithm="http://www.idpf.org/2008/embedding"/></EncryptedData><EncryptedData><UnclosedTag></EncryptedData></encryption>`;
    const drmBuf = await buildSyntheticEpubBuffer({
      extraEntries: [
        {
          name: "META-INF/encryption.xml",
          bytes: encoder.encode(mixedMalformedEnc),
        },
      ],
    });
    await expect(parseEpubBuffer(drmBuf, "mixed-drm.epub")).rejects.toSatisfy(
      (err: unknown) => err instanceof EpubError && err.code === "DRM_PROTECTED",
    );
  });

  it("rejects corrupted ZIPs and archives missing META-INF/container.xml", async () => {
    await expect(
      parseEpubBuffer(encoder.encode("not-a-zip"), "broken.epub"),
    ).rejects.toSatisfy(
      (err: unknown) => err instanceof EpubError && err.code === "INVALID_EPUB",
    );

    const noContainerBlob = buildZipBlob([
      { name: "mimetype", bytes: encoder.encode(EPUB_MIME_TYPE) },
    ]);
    await expect(
      parseEpubBuffer(await blobToUint8Array(noContainerBlob), "nocontainer.epub"),
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof EpubError && err.code === "MISSING_CONTAINER",
    );
  });
});

describe("EPUB session persistence, inline editing & Recent Bookshelf", () => {
  afterEach(async () => {
    cleanup();
    await clearAllDocumentSessions();
    vi.restoreAllMocks();
  });

  it("inline edits a paragraph with inline tags without breaking XHTML, preserves editedText across service switch & retranslate, and restores chapter progress + edits with 0 extra translation calls", async () => {
    const chapter1WithInlineTags = `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang="en">
  <head><title>Chapter One</title></head>
  <body>
    <h1 id="ch1-title">The Dawn of Glass</h1>
    <p id="p-inline">The <em>observatory</em> stood quiet<a id="fn1" epub:type="noteref" href="#n1">[1]</a> above the harbor.</p>
    <aside id="n1" epub:type="footnote"><p>Harbor log entry.</p></aside>
  </body>
</html>`;

    const epubBytes = await buildSyntheticEpubBuffer({
      chapter1Xml: chapter1WithInlineTags,
    });
    const docHash = await computeBytesSha256(epubBytes);

    const storedConfig = makeTestConfig({
      uiLanguage: "zh-CN",
      service: "google",
      targetLanguage: "zh-CN",
      services: {
        ...DEFAULT_CONFIG.services,
        google: { kind: "google", enabled: true },
        "openai-compatible": {
          kind: "openai-compatible",
          enabled: true,
          apiKey: "sk-test",
        },
      },
    });
    epubBrowserMock.storage.local.get.mockImplementation(async () => ({
      config: storedConfig,
    }));

    const allRequests: Array<Extract<TranslatePortRequest, { type: "translate" }>> = [];
    const openFreshPort = (): ContentTranslatePort => {
      const instance = createMockTranslatePort((req, emit) => {
        allRequests.push(req);
        emit({
          type: "translateResult",
          requestId: req.requestId,
          results: req.paragraphs.map((p) => ({
            id: p.id,
            text: `[${req.service}] ${p.text}`,
          })),
          done: true,
        });
      });
      return instance.port;
    };

    const firstView = render(
      h(EpubTranslatorPage, { openPort: openFreshPort }),
    );
    await screen.findByRole("heading", { name: "翻译本地 EPUB 电子书" });

    const epubFile = new File([new Uint8Array(epubBytes)], "starlight-inline.epub", {
      type: EPUB_MIME_TYPE,
    });
    const mainEl = firstView.container.querySelector("main")!;
    fireEvent.drop(mainEl, { dataTransfer: { files: [epubFile] } });

    await screen.findByRole("heading", { name: "The Starlight Archive" });

    // Translate entire book initially with google
    fireEvent.click(screen.getByRole("button", { name: "开始翻译" }));
    await screen.findByRole("button", { name: "重新翻译" });
    expect(allRequests.length).toBe(2); // Chapter 1 + Chapter 2

    // Edit segment 0 ("The observatory stood quiet") inline in Chapter 1
    const editButtons = screen.getAllByRole("button", { name: "编辑" });
    fireEvent.click(editButtons[1]!);
    const textarea = screen.getByRole("textbox", {
      name: "编辑",
    }) as HTMLTextAreaElement;
    expect(textarea.value).toBe("[google] The observatory stood quiet");

    fireEvent.input(textarea, {
      target: { value: "人工校订：天文台静静伫立" },
    });
    fireEvent.keyDown(textarea, { key: "Enter", ctrlKey: true });

    await screen.findByText("已校订");
    expect(screen.getByText("人工校订：天文台静静伫立")).toBeTruthy();

    // Verify anchor format & persisted session state, and build exported .epub XHTML
    const parsedForCheck = await parseEpubBuffer(
      epubBytes,
      "starlight-inline.epub",
    );
    const ch1Seg0Anchor = buildEpubParagraphAnchor(
      parsedForCheck.chapters[0]!,
      1,
      "The observatory stood quiet",
    );
    expect(ch1Seg0Anchor.anchorKey).toBe(
      `ch1#1:${fnv1aHex("The observatory stood quiet")}`,
    );
    expect(ch1Seg0Anchor.scopeKey).toBe("ch1");

    await waitFor(async () => {
      const s = await loadDocumentSession("epub", docHash, "zh-CN");
      expect(s?.blocks[ch1Seg0Anchor.anchorKey]?.editedText).toBe(
        "人工校订：天文台静静伫立",
      );
      expect(s?.blocks[ch1Seg0Anchor.anchorKey]?.machineText).toBe(
        "[google] The observatory stood quiet",
      );
    });
    const savedSession = await loadDocumentSession("epub", docHash, "zh-CN");

    const hydratedExport = hydrateEpubBookFromSession(
      parsedForCheck,
      savedSession,
    ).book;
    for (const exportMode of ["dual", "translation"] as const) {
      const zipBytes = await blobToUint8Array(
        buildTranslatedEpub(hydratedExport, exportMode, "zh-CN"),
      );
      const entries = await readZipEntries(zipBytes);
      const ch1Xml = decoder.decode(entries.get("OEBPS/Text/Chapter 1.xhtml")!);
      const doc = new DOMParser().parseFromString(
        ch1Xml,
        "application/xhtml+xml",
      );
      expect(hasXmlParserError(doc)).toBe(false);
      // Protected footnote anchor id="fn1" stays unique and intact alongside inline edit!
      expect(doc.querySelectorAll('[id="fn1"]')).toHaveLength(1);
      expect(doc.getElementById("fn1")?.getAttribute("href")).toBe("#n1");
      if (exportMode === "dual") {
        const transSibling = doc.querySelector("#p-inline + .byok-epub-trans");
        expect(transSibling?.textContent).toBe(
          "人工校订：天文台静静伫立[1] [google] above the harbor.",
        );
        expect(transSibling?.querySelector("a")?.getAttribute("href")).toBe(
          "#n1",
        );
      } else {
        expect(doc.getElementById("p-inline")?.textContent).toBe(
          "人工校订：天文台静静伫立[1] [google] above the harbor.",
        );
      }
    }

    // Switch service to openai-compatible: unedited blocks clear, edited block stays locked!
    const serviceSelect = screen.getByLabelText("翻译服务") as HTMLSelectElement;
    fireEvent.change(serviceSelect, {
      target: { value: "openai-compatible" },
    });
    expect(screen.getByText("人工校订：天文台静静伫立")).toBeTruthy();
    expect(screen.getByRole("button", { name: "继续翻译" })).toBeTruthy();

    const prevReqCount = allRequests.length;
    fireEvent.click(screen.getByRole("button", { name: "继续翻译" }));
    await screen.findByRole("button", { name: "重新翻译" });

    const serviceSwitchSentTexts = allRequests
      .slice(prevReqCount)
      .flatMap((r) => r.paragraphs.map((p) => p.text));
    expect(serviceSwitchSentTexts).not.toContain("The observatory stood quiet");
    expect(serviceSwitchSentTexts).toContain("above the harbor.");
    expect(screen.getByText("人工校订：天文台静静伫立")).toBeTruthy();
    expect(screen.getByText("[openai-compatible] above the harbor.")).toBeTruthy();

    // Clicking "重新翻译" (Retranslate All) also preserves editedText and skips sending it
    const beforeRetranslateCount = allRequests.length;
    fireEvent.click(screen.getByRole("button", { name: "重新翻译" }));
    await waitFor(() =>
      expect(allRequests.length).toBeGreaterThan(beforeRetranslateCount),
    );
    await screen.findByRole("button", { name: "重新翻译" });
    const retranslateSentTexts = allRequests
      .slice(beforeRetranslateCount)
      .flatMap((r) => r.paragraphs.map((p) => p.text));
    expect(retranslateSentTexts).not.toContain("The observatory stood quiet");
    expect(screen.getByText("人工校订：天文台静静伫立")).toBeTruthy();

    // Select Chapter 2 ("星降る夜") and switch mode to "translation" so reading position is persisted
    fireEvent.click(screen.getByText("星降る夜"));
    const modeSelect = screen.getByLabelText("排版模式") as HTMLSelectElement;
    fireEvent.change(modeSelect, { target: { value: "translation" } });

    await waitFor(async () => {
      const s = await loadDocumentSession("epub", docHash, "zh-CN");
      expect(s?.selectedChapterIdx).toBe(1);
      expect(s?.viewMode).toBe("translation");
    });

    // Unmount and reopen a fresh EpubTranslatorPage: Recent Bookshelf 1-click Resume restores
    // Chapter 2, viewMode="translation", and all translations/edits with 0 extra port calls!
    const requestsBeforeReopen = allRequests.length;
    cleanup();

    render(h(EpubTranslatorPage, { openPort: openFreshPort }));
    await screen.findByRole("heading", { name: "最近阅读" });
    expect(screen.getByText("starlight-inline.epub")).toBeTruthy();
    expect(screen.getByText("已校订 1 处")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "继续阅读" }));
    await screen.findByRole("heading", { name: "The Starlight Archive" });

    // Restored directly to Chapter 2 in translation-only mode with 100% progress and 0 port calls!
    expect(allRequests.length).toBe(requestsBeforeReopen);
    expect(
      (screen.getByLabelText("排版模式") as HTMLSelectElement).value,
    ).toBe("translation");
    expect(
      screen.getByText("[openai-compatible] 古い魔法の本が開かれた。"),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "重新翻译" })).toBeTruthy();

    // Navigate back to Chapter 1: edited paragraph and "恢复原译" are intact
    fireEvent.click(screen.getByText("The Dawn of Glass"));
    expect(screen.getByText("人工校订：天文台静静伫立")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "恢复原译" }));
    await screen.findByText("[google] The observatory stood quiet");
  });

  it("shows re-select hint for sessions without stored binary (>20 MB) and restores progress when re-dropping bytes", async () => {
    const epubBytes = await buildSyntheticEpubBuffer();
    const docHash = await computeBytesSha256(epubBytes);
    const parsed = await parseEpubBuffer(epubBytes, "large-book.epub");
    const anchor = buildEpubParagraphAnchor(
      parsed.chapters[1]!,
      1,
      parsed.chapters[1]!.paragraphs[1]!.text,
    );

    // Simulate a >20 MB book session (no stored binary, saved progress at chapter 1 with an edit)
    await saveDocumentSession({
      docType: "epub",
      docHash,
      targetLanguage: "zh-CN",
      fileName: "large-book.epub",
      selectedChapterIdx: 1,
      viewMode: "dual",
      totalBlocks: parsed.totalParagraphs,
      userEdit: {
        anchorKey: anchor.anchorKey,
        scopeKey: anchor.scopeKey,
        textHash: anchor.textHash,
        editedText: "大体积电子书的手工校订译文",
      },
    });

    epubBrowserMock.storage.local.get.mockImplementation(async () => ({
      config: makeTestConfig({ uiLanguage: "zh-CN" }),
    }));

    const view = render(h(EpubTranslatorPage, null));
    await screen.findByText("重新选择同名文件即可秒恢复进度与校订");

    // Recent Ebook single-item delete is guarded by window.confirm
    const confirmSpy = vi.spyOn(window, "confirm").mockReturnValueOnce(false);
    fireEvent.click(
      screen.getByRole("button", { name: "删除记录: large-book.epub" }),
    );
    expect(confirmSpy).toHaveBeenCalledTimes(1);
    expect(screen.getByText("large-book.epub")).toBeTruthy();

    // Re-selecting the same .epub bytes restores chapter 1 and the manual edit immediately
    const file = new File([new Uint8Array(epubBytes)], "large-book.epub", {
      type: EPUB_MIME_TYPE,
    });
    fireEvent.drop(view.container.querySelector("main")!, {
      dataTransfer: { files: [file] },
    });
    await screen.findByText("大体积电子书的手工校订译文");
    expect(screen.getByText("已校订")).toBeTruthy();

    // Duplicate paragraphs ("Yes." / "Yes.") in the same chapter never share edits on hydration
    const dupBookBytes = await buildSyntheticEpubBuffer({
      chapter1Xml: `<?xml version="1.0" encoding="UTF-8"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>Dup</title></head><body><p>Yes.</p><p>Yes.</p></body></html>`,
    });
    const dupParsed = await parseEpubBuffer(dupBookBytes, "dup.epub");
    const dupAnchor0 = buildEpubParagraphAnchor(
      dupParsed.chapters[0]!,
      0,
      "Yes.",
    );
    const hydratedDup = hydrateEpubBookFromSession(dupParsed, {
      sessionKey: "epub:duphash:zh-CN",
      docType: "epub",
      docHash: "duphash",
      targetLanguage: "zh-CN",
      fileName: "dup.epub",
      translatedCount: 1,
      editedCount: 1,
      hasStoredBinary: false,
      blocks: {
        [dupAnchor0.anchorKey]: {
          anchorKey: dupAnchor0.anchorKey,
          scopeKey: dupAnchor0.scopeKey,
          textHash: dupAnchor0.textHash,
          editedText: "第一句是的",
          updatedAt: 1,
        },
      },
      createdAt: 1,
      updatedAt: 1,
    });
    expect(hydratedDup.book.chapters[0]!.paragraphs[0]!.translation).toBe(
      "第一句是的",
    );
    expect(
      hydratedDup.book.chapters[0]!.paragraphs[1]!.translation,
    ).toBeUndefined();

    // prepareEpubBookForRetranslate helper preserves locked edits cleanly
    const prepared = prepareEpubBookForRetranslate(parsed, {
      [anchor.anchorKey]: "大体积电子书的手工校订译文",
    });
    expect(prepared.chapters[1]!.paragraphs[1]!.translation).toBe(
      "大体积电子书的手工校订译文",
    );
    expect(prepared.chapters[0]!.paragraphs[0]!.translation).toBeUndefined();
  });

  it("persists completed batches incrementally during long-chapter translation when cancelled mid-chapter and disables inline Edit while busy", async () => {
    const thirtyParagraphs = Array.from(
      { length: 30 },
      (_, idx) => `<p id="lp-${idx}">Long chapter paragraph number ${idx + 1}.</p>`,
    ).join("\n");
    const longChapterXml = `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" lang="en">
  <head><title>Long Chapter</title></head>
  <body>${thirtyParagraphs}</body>
</html>`;

    const epubBytes = await buildSyntheticEpubBuffer({
      chapter1Xml: longChapterXml,
    });
    const docHash = await computeBytesSha256(epubBytes);

    epubBrowserMock.storage.local.get.mockImplementation(async () => ({
      config: makeTestConfig({ uiLanguage: "zh-CN" }),
    }));

    let batchCallCount = 0;
    const openStallingSecondBatchPort = (): ContentTranslatePort => {
      const instance = createMockTranslatePort((req, emit) => {
        batchCallCount += 1;
        if (batchCallCount === 1) {
          // Batch 1 (25 paragraphs) resolves immediately
          emit({
            type: "translateResult",
            requestId: req.requestId,
            results: req.paragraphs.map((p) => ({
              id: p.id,
              text: `[batch1] ${p.text}`,
            })),
            done: true,
          });
        }
        // Batch 2 (remaining 5 paragraphs) intentionally stalls so user can click Cancel mid-chapter!
      });
      return instance.port;
    };

    const view = render(
      h(EpubTranslatorPage, { openPort: openStallingSecondBatchPort }),
    );
    await screen.findByRole("heading", { name: "翻译本地 EPUB 电子书" });

    const file = new File([new Uint8Array(epubBytes)], "long-book.epub", {
      type: EPUB_MIME_TYPE,
    });
    fireEvent.drop(view.container.querySelector("main")!, {
      dataTransfer: { files: [file] },
    });
    await screen.findByRole("heading", { name: "The Starlight Archive" });

    fireEvent.click(screen.getByRole("button", { name: "开始翻译" }));

    // Wait until Batch 1 streams into the UI while Batch 2 is still in flight
    await screen.findByText("[batch1] Long chapter paragraph number 1.");
    expect(batchCallCount).toBe(2);

    // Inline Edit buttons must be disabled while translation is busy
    const editButtonsWhileBusy = screen.getAllByRole("button", {
      name: "编辑",
    }) as HTMLButtonElement[];
    expect(editButtonsWhileBusy[0]!.disabled).toBe(true);

    // Cancel mid-chapter!
    fireEvent.click(screen.getByRole("button", { name: "取消" }));
    await screen.findByRole("button", { name: "继续翻译" });

    // Verify all 25 paragraphs from Batch 1 were persisted to IndexedDB despite mid-chapter cancel!
    await waitFor(async () => {
      const saved = await loadDocumentSession("epub", docHash, "zh-CN");
      expect(saved?.translatedCount).toBe(25);
    });
  });

  it("keeps quota warning active until earlier failed edits are successfully replayed and persisted", async () => {
    const epubBytes = await buildSyntheticEpubBuffer();
    const docHash = await computeBytesSha256(epubBytes);

    epubBrowserMock.storage.local.get.mockImplementation(async () => ({
      config: makeTestConfig({ uiLanguage: "zh-CN" }),
    }));

    const view = render(h(EpubTranslatorPage, null));
    await screen.findByRole("heading", { name: "翻译本地 EPUB 电子书" });

    const file = new File([new Uint8Array(epubBytes)], "quota-replay.epub", {
      type: EPUB_MIME_TYPE,
    });
    fireEvent.drop(view.container.querySelector("main")!, {
      dataTransfer: { files: [file] },
    });
    await screen.findByRole("heading", { name: "The Starlight Archive" });

    const realSave = documentSessionStore.saveDocumentSession.bind(
      documentSessionStore,
    );
    let failEditA = true;
    const saveSpy = vi
      .spyOn(documentSessionStore, "saveDocumentSession")
      .mockImplementation(async (input) => {
        if (failEditA && input.userEdit?.editedText === "超大校订A") {
          return { persisted: false, reason: "quota_exceeded" };
        }
        return realSave(input);
      });

    // 1. Edit A fails with quota_exceeded -> warning banner appears
    fireEvent.click(screen.getAllByRole("button", { name: "编辑" })[0]!);
    fireEvent.input(screen.getByRole("textbox", { name: "编辑" }), {
      target: { value: "超大校订A" },
    });
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await screen.findByText(/本地存储空间已满/);

    // 2. Edit B succeeds while Edit A replay still fails -> warning MUST remain active!
    fireEvent.click(screen.getAllByRole("button", { name: "编辑" })[1]!);
    fireEvent.input(screen.getByRole("textbox", { name: "编辑" }), {
      target: { value: "短校订B" },
    });
    fireEvent.click(screen.getByRole("button", { name: "保存" }));

    await waitFor(async () => {
      const s = await loadDocumentSession("epub", docHash, "zh-CN");
      expect(s?.editedCount).toBe(1);
    });
    expect(screen.getByText(/本地存储空间已满/)).toBeTruthy();

    // 2.5 Switch target language zh-CN -> ja while Edit A is still unpersisted:
    // warning MUST stay visible, and saving an edit in ja once space frees must ALSO replay zh-CN's Edit A!
    const targetSelect = screen.getByLabelText("目标语言") as HTMLSelectElement;
    fireEvent.change(targetSelect, { target: { value: "ja" } });
    await waitFor(() => expect(targetSelect.value).toBe("ja"));
    expect(screen.getByText(/本地存储空间已满/)).toBeTruthy();

    // Switch back to zh-CN: unpersisted Edit A ("超大校订A") is overlaid in UI and warning remains active!
    fireEvent.change(targetSelect, { target: { value: "zh-CN" } });
    await screen.findByText("超大校订A");
    expect(screen.getByText(/本地存储空间已满/)).toBeTruthy();

    // 3. Space frees up (failEditA = false) and Edit C runs -> replays Edit A + saves Edit C -> warning clears!
    failEditA = false;
    fireEvent.click(screen.getAllByRole("button", { name: "编辑" })[2]!);
    fireEvent.input(screen.getByRole("textbox", { name: "编辑" }), {
      target: { value: "校订C" },
    });
    fireEvent.click(screen.getByRole("button", { name: "保存" }));

    await waitFor(async () => {
      const s = await loadDocumentSession("epub", docHash, "zh-CN");
      expect(s?.editedCount).toBe(3);
    });
    await waitFor(() =>
      expect(screen.queryByText(/本地存储空间已满/)).toBeNull(),
    );

    saveSpy.mockRestore();
  });
});
