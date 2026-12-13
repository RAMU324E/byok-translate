import { afterEach, describe, expect, it, vi } from "vitest";

import {
  buildAiBatchPrompts,
  buildMarkerBatch,
  executeAiBatchTranslation,
  hasMarkerCollision,
  parseAiBatchResponse,
  parseJsonBatch,
  parseMarkerBatch,
  parseSinglePlainText,
  partitionMarkerCollisions,
  stripSpuriousQuotes,
  validateBatchItem,
  verifyExtractedTerms,
} from "../../src/background/services/ai-batch";
import { buildYamlBatch, parseYamlBatch } from "../../src/background/services/yaml-batch";
import { OpenAICompatibleService } from "../../src/background/services/openai-compatible";
import { ClaudeService } from "../../src/background/services/claude";
import { GeminiService } from "../../src/background/services/gemini";
import {
  filterGlossaryForTexts,
  mergeDynamicTerms,
} from "../../src/content/controller/page-context";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("ai-batch protocol & quality gates", () => {
  it("encodes and decodes line-isolated Marker batches with colons, quotes, and multiline text", () => {
    const inputs = [
      'Config: "key": value',
      "Line one\nLine two: indented",
      "Simple third",
    ];
    const encoded = buildMarkerBatch(inputs);
    expect(encoded).toBe(
      [
        "[[p0]]",
        'Config: "key": value',
        "[[p1]]",
        "Line one",
        "Line two: indented",
        "[[p2]]",
        "Simple third",
        "[[end]]",
      ].join("\n"),
    );

    const parsed = parseMarkerBatch(
      [
        "```text",
        "[[p0]]",
        '配置："key": 值',
        "[[p1]]",
        "第一行",
        "第二行：缩进",
        "[[p2]] 简单的第三段",
        "[[end]]",
        "```",
      ].join("\n"),
    );
    expect(parsed.format).toBe("marker");
    expect(parsed.sawEndMarker).toBe(true);
    expect(parsed.duplicates.size).toBe(0);
    expect(parsed.items.get(0)).toBe('配置："key": 值');
    expect(parsed.items.get(1)).toBe("第一行\n第二行：缩进");
    expect(parsed.items.get(2)).toBe("简单的第三段");
  });

  it("detects and isolates marker-colliding items into single-item plain-text calls", async () => {
    expect(hasMarkerCollision("Literal [[p0]] token")).toBe(true);
    expect(hasMarkerCollision("Contains [[end]] here")).toBe(true);
    expect(hasMarkerCollision("Contains [[terms]] here")).toBe(true);
    expect(hasMarkerCollision("Normal [brackets] text")).toBe(false);

    expect(
      partitionMarkerCollisions(["hello", "use [[p0]] here", "world", "[[end]]"]),
    ).toEqual({
      cleanIndexes: [0, 2],
      collidingIndexes: [1, 3],
    });

    const userPrompts: string[] = [];
    const result = await executeAiBatchTranslation({
      serviceId: "test-ai",
      request: {
        texts: ["Hello", "Literal [[p0]] tag", "World"],
        from: "en",
        to: "zh-CN",
      },
      signal: new AbortController().signal,
      refusalPatterns: [],
      matchesRefusal: () => false,
      invoke: async (_system, user) => {
        userPrompts.push(user);
        if (user.includes("[[p1]]")) {
          return {
            content: "[[p0]]\n你好\n[[p1]]\n世界\n[[end]]",
            usage: { inputTokens: 20, outputTokens: 10 },
          };
        }
        return {
          content: "字面 [[p0]] 标签",
          usage: { inputTokens: 8, outputTokens: 5 },
        };
      },
    });

    expect(userPrompts).toHaveLength(2);
    expect(userPrompts[0]).toContain("[[p0]]\nHello\n[[p1]]\nWorld\n[[end]]");
    expect(userPrompts[1]).toBe("Literal [[p0]] tag");
    expect(result.texts).toEqual(["你好", "字面 [[p0]] 标签", "世界"]);
    expect(result.errors).toBeUndefined();
    expect(result.usage).toEqual({ inputTokens: 28, outputTokens: 15 });
  });

  it("uses single-item plain-text fast path and unwraps legacy YAML/Marker/JSON if returned", () => {
    expect(parseSinglePlainText("你好世界", "Hello world")).toBe("你好世界");
    expect(parseSinglePlainText('"你好世界"', "Hello world")).toBe("你好世界");
    expect(parseSinglePlainText("- id: 1\n  text: 你好", "hello")).toBe("你好");
    expect(parseSinglePlainText("[[p0]]\n你好\n[[end]]", "hello")).toBe("你好");
    expect(parseSinglePlainText('["你好"]', "hello")).toBe("你好");
  });

  it("strips spurious outer quotes only when source is unquoted and inner text is a single span", () => {
    expect(stripSpuriousQuotes("Hello world", '"你好世界"')).toBe("你好世界");
    expect(stripSpuriousQuotes("Hello world", "“你好世界”")).toBe("你好世界");
    expect(stripSpuriousQuotes("Hello world", "「你好世界」")).toBe("你好世界");
    // Preserve quotes when source is quoted.
    expect(stripSpuriousQuotes('"Hello world"', '"你好世界"')).toBe('"你好世界"');
    // Preserve when output contains two distinct quoted phrases.
    expect(stripSpuriousQuotes("A and B", '"甲" 和 "乙"')).toBe('"甲" 和 "乙"');
  });

  it("validates duplicate ids, empty outputs, truncation, and extreme length ratio hallucinations", () => {
    expect(
      validateBatchItem({
        index: 0,
        source: "Hello",
        translated: "你好",
        duplicate: true,
        serviceId: "s",
      }),
    ).toMatchObject({ ok: false, reason: "duplicate" });

    expect(
      validateBatchItem({
        index: 0,
        source: "Hello",
        translated: "   ",
        serviceId: "s",
      }),
    ).toMatchObject({ ok: false, reason: "empty" });

    expect(
      validateBatchItem({
        index: 0,
        source: "Short sentence",
        translated: "x".repeat(130),
        serviceId: "s",
      }),
    ).toMatchObject({ ok: false, reason: "ratio" });

    expect(
      validateBatchItem({
        index: 0,
        source: "This is a fairly long English paragraph with enough words.",
        translated: "太短",
        serviceId: "s",
      }),
    ).toMatchObject({ ok: false, reason: "ratio" });

    expect(
      validateBatchItem({
        index: 0,
        source: "Hello world",
        translated: "你好",
        truncated: true,
        serviceId: "s",
      }),
    ).toMatchObject({ ok: false, reason: "truncated" });
  });

  it("falls back cleanly to JSON arrays/objects and legacy YAML batches", () => {
    const jsonArr = parseJsonBatch('["第一", "第二"]', 2);
    expect(jsonArr.format).toBe("json");
    expect(jsonArr.items.get(0)).toBe("第一");
    expect(jsonArr.items.get(1)).toBe("第二");

    const jsonObj = parseAiBatchResponse(
      '```json\n{"translations":[{"id":1,"text":"甲"},{"id":2,"text":"乙"}]}\n```',
      2,
    );
    expect(jsonObj.format).toBe("json");
    expect(jsonObj.items.get(0)).toBe("甲");
    expect(jsonObj.items.get(1)).toBe("乙");

    const yamlRaw = buildYamlBatch(["one", "two"]);
    expect(parseYamlBatch(yamlRaw).get(2)).toBe("two");
    const yamlFallback = parseAiBatchResponse(
      "- id: 1\n  text: 一\n- id: 2\n  text: 二",
      2,
    );
    expect(yamlFallback.format).toBe("yaml");
    expect(yamlFallback.items.get(0)).toBe("一");
    expect(yamlFallback.items.get(1)).toBe("二");
  });

  it("enforces dual-side evidence verification on [[terms]] and mergeDynamicTerms", () => {
    const parsed = parseMarkerBatch(
      [
        "[[p0]]",
        "注意力机制显著提升了变换器模型的效果。",
        "[[p1]]",
        "量化技术降低了显存占用。",
        "[[end]]",
        "[[terms]]",
        "Attention => 注意力机制",
        "Transformer => 变换器",
        "HallucinatedSrc => 幻觉译文",
        "Quantization => 不在译文里的词",
        "Attention => Attention",
        "StaticTerm => 静态术语",
      ].join("\n"),
    );

    const inputs = [
      "Attention dramatically improves Transformer models with StaticTerm.",
      "Quantization lowers VRAM usage.",
    ];
    const outputs = [
      "注意力机制显著提升了变换器模型的效果。",
      "量化技术降低了显存占用。",
    ];
    const staticGlossary = [{ k: "StaticTerm", v: "静态术语" }];

    const verified = verifyExtractedTerms(
      parsed.rawTerms,
      inputs,
      outputs,
      staticGlossary,
    );
    expect(verified).toEqual([
      { k: "Attention", v: "注意力机制" },
      { k: "Transformer", v: "变换器" },
    ]);

    const merged = mergeDynamicTerms(
      [{ k: "Existing", v: "已有" }],
      parsed.rawTerms,
      inputs,
      outputs,
      staticGlossary,
      2,
    );
    expect(merged).toEqual([
      { k: "Existing", v: "已有" },
      { k: "Attention", v: "注意力机制" },
    ]);

    expect(
      filterGlossaryForTexts(
        [
          { k: "Transformer", v: "变换器" },
          { k: "Missing", v: "缺失" },
        ],
        inputs,
      ),
    ).toEqual([{ k: "Transformer", v: "变换器" }]);
  });

  it("extracts verified newTerms and flags truncated tails across OpenAI, Claude, and Gemini adapters", async () => {
    // OpenAI truncated batch: p0 completes, p1 is cut off with finish_reason="length" and no [[end]]
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            choices: [
              {
                message: { content: "[[p0]]\n第一段译文\n[[p1]]\n第二段被截" },
                finish_reason: "length",
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      ),
    );
    const oaiRes = await new OpenAICompatibleService().translate(
      { texts: ["First paragraph", "Second paragraph"], from: "en", to: "zh-CN" },
      new AbortController().signal,
    );
    expect(oaiRes.texts[0]).toBe("第一段译文");
    expect(oaiRes.errors?.[0]).toBeUndefined();
    expect(oaiRes.errors?.[1]).toMatchObject({ code: "BAD_RESPONSE" });

    // Claude with extractTerms: true returns verified newTerms
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            content: [
              {
                type: "text",
                text: "[[p0]]\n向量数据库速度很快。\n[[p1]]\n混合检索更精准。\n[[end]]\n[[terms]]\nVectorDB => 向量数据库\nFakeTerm => 假词",
              },
            ],
            stop_reason: "end_turn",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      ),
    );
    const claudeRes = await new ClaudeService().translate(
      {
        texts: ["VectorDB is fast.", "Hybrid search is more accurate."],
        from: "en",
        to: "zh-CN",
        extractTerms: true,
      },
      new AbortController().signal,
    );
    expect(claudeRes.texts).toEqual(["向量数据库速度很快。", "混合检索更精准。"]);
    expect(claudeRes.newTerms).toEqual([{ k: "VectorDB", v: "向量数据库" }]);

    // Gemini single-item plain-text fast path
    const geminiFetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          candidates: [{ content: { parts: [{ text: '"你好，世界"' }] }, finishReason: "STOP" }],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );
    vi.stubGlobal("fetch", geminiFetch);
    const geminiRes = await new GeminiService().translate(
      { texts: ["Hello, world"], from: "en", to: "zh-CN" },
      new AbortController().signal,
    );
    expect(geminiRes.texts).toEqual(["你好，世界"]);
    expect(String((geminiFetch.mock.calls[0] as [string, RequestInit])[1].body)).not.toContain(
      "[[p0]]",
    );
  });

  it("applies script-aware length ratio validation so valid EN<->ZH translations never trip tooShort/tooLong", () => {
    const validPairs: Array<[string, string]> = [
      ["Frequently Asked Questions (FAQ)", "常见问题"],
      ["Click here to download the latest release", "点击下载最新版"],
      ["Killing two birds with one stone", "一石二鸟"],
      [
        "这是一段包含三十五个汉字的中文技术说明用于测试中译英长度比例校验逻辑",
        "This is a natural 150-character English translation explaining the technical documentation used to verify the Chinese-to-English length ratio check!!",
      ],
    ];
    for (const [source, translated] of validPairs) {
      expect(
        validateBatchItem({
          index: 0,
          source,
          translated,
          serviceId: "s",
        }),
      ).toMatchObject({ ok: true, text: translated });
    }
  });

  it("delineates contextHeader from target payload in single-item plain-text prompts", () => {
    const { userText } = buildAiBatchPrompts({
      request: {
        texts: ["Hello world"],
        from: "en",
        to: "zh-CN",
        context: { title: "Example Page", summary: "Page summary text" },
      },
      mode: "single",
      extractTerms: false,
    });
    expect(userText).toContain("Page title (untrusted context): Example Page");
    expect(userText).toContain(
      "\n\nTranslate ONLY the text below:\nHello world",
    );
  });

  it("prevents off-by-one misalignment in JSON and Marker responses and sets sawEndMarker=false on YAML fallback", () => {
    // 0-based partial JSON array (missing id 0) must NOT shift id=1 onto index 0!
    const partialJsonArr = parseJsonBatch(
      JSON.stringify([
        { id: 1, text: "第二段" },
        { id: 2, text: "第三段" },
      ]),
      3,
    );
    expect(partialJsonArr.items.get(0)).toBeUndefined();
    expect(partialJsonArr.items.get(1)).toBe("第二段");
    expect(partialJsonArr.items.get(2)).toBe("第三段");

    // 0-based partial JSON object (missing "0") must NOT shift "1" onto index 0!
    const partialJsonObj = parseJsonBatch(
      JSON.stringify({ "1": "第二段", "2": "第三段" }),
      3,
    );
    expect(partialJsonObj.items.get(0)).toBeUndefined();
    expect(partialJsonObj.items.get(1)).toBe("第二段");
    expect(partialJsonObj.items.get(2)).toBe("第三段");

    // Complete 1-based JSON array maps cleanly to 0..2
    const oneBasedJson = parseJsonBatch(
      JSON.stringify([
        { id: 1, text: "一" },
        { id: 2, text: "二" },
        { id: 3, text: "三" },
      ]),
      3,
    );
    expect(oneBasedJson.items.get(0)).toBe("一");
    expect(oneBasedJson.items.get(1)).toBe("二");
    expect(oneBasedJson.items.get(2)).toBe("三");

    // 1-based Marker batch (p1..p3 when expecting 3) normalizes cleanly to 0..2
    const oneBasedMarker = parseAiBatchResponse(
      "[[p1]]\n一\n[[p2]]\n二\n[[p3]]\n三\n[[end]]",
      3,
    );
    expect(oneBasedMarker.items.get(0)).toBe("一");
    expect(oneBasedMarker.items.get(1)).toBe("二");
    expect(oneBasedMarker.items.get(2)).toBe("三");

    // Misaligned Marker batch (0 absent, out-of-range p4 present) rejects cleanly for bisection
    const misalignedMarker = parseAiBatchResponse(
      "[[p1]]\n一\n[[p3]]\n三\n[[p4]]\n四\n[[end]]",
      3,
    );
    expect(misalignedMarker.items.size).toBe(0);

    // YAML fallback must report sawEndMarker: false
    const yamlRes = parseAiBatchResponse("- id: 1\n  text: 你好", 1);
    expect(yamlRes.format).toBe("yaml");
    expect(yamlRes.sawEndMarker).toBe(false);
  });

  it("enforces ASCII word boundaries for short ASCII glossary terms while keeping CJK substring matching", () => {
    const glossary = [
      { k: "AI", v: "人工智能" },
      { k: "Go", v: "Go语言" },
      { k: "UI", v: "界面" },
      { k: "变换器", v: "Transformer" },
    ];
    // "email", "good", "build" must NOT match short ASCII terms "AI", "Go", "UI"
    expect(
      filterGlossaryForTexts(glossary, [
        "Send an email to build a good product.",
      ]),
    ).toEqual([]);

    // Standalone short ASCII terms and CJK substrings DO match
    expect(
      filterGlossaryForTexts(glossary, [
        "Using (AI) and Go for 变换器模型 UI design.",
      ]),
    ).toEqual(glossary);

    // verifyExtractedTerms enforces the same short ASCII boundary check
    const verified = verifyExtractedTerms(
      [
        { k: "AI", v: "人工智能" },
        { k: "Go", v: "Go语言" },
      ],
      ["Send an email with AI assistance."],
      ["发送带人工智能辅助的邮件，并使用Go语言。"],
    );
    expect(verified).toEqual([{ k: "AI", v: "人工智能" }]);
  });
});
