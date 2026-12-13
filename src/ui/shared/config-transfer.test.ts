import { describe, expect, it, vi } from "vitest";

vi.mock("webextension-polyfill", () => ({ default: {} }));

import { DEFAULT_CONFIG } from "../../shared/config";
import { setUiLocaleOverride } from "./i18n";
import {
  mergeGlossaryEntries,
  mergeImportedConfig,
  parseGlossaryFile,
  parseImportedConfig,
  serializeConfig,
} from "./config-transfer";

describe("config-transfer parseImportedConfig (v1 & v2)", () => {
  it("imports v2 JSON configs, strips OAuth tokens, and never leaks secrets in summary", () => {
    const raw = JSON.stringify({
      ...DEFAULT_CONFIG,
      uiTheme: "dark",
      services: {
        ...DEFAULT_CONFIG.services,
        "custom-openai-1": {
          kind: "openai-compatible",
          name: "My Relay",
          enabled: true,
          apiKey: "sk-super-secret-v2-key",
          baseUrl: "https://relay.example.com/v1",
          model: "gpt-4o-mini",
          accessToken: "oauth-should-be-stripped",
        },
      },
    });

    const result = parseImportedConfig(raw);
    expect(result.sourceFormat).toBe("v2");
    expect(result.patch.uiTheme).toBe("dark");
    expect(result.patch.services?.["custom-openai-1"]).toMatchObject({
      kind: "openai-compatible",
      name: "My Relay",
      apiKey: "sk-super-secret-v2-key",
    });
    expect(
      (result.patch.services?.["custom-openai-1"] as unknown as Record<string, unknown>)
        .accessToken,
    ).toBeUndefined();
    expect(result.summary).not.toContain("sk-super-secret-v2-key");
    expect(result.summary).toContain("v2");
  });

  it("imports v1 BYOK configs including AI services, URL split, manga, ASR, sites, and glossaries", () => {
    const v1Payload = {
      targetLanguage: "zh-CN",
      translationMode: "translation",
      translationTheme: "paper",
      translationService: "openai",
      clientImageTranslationService: "deepseek",
      translationServices: {
        openai: {
          APIKEY: "sk-v1-openai-secret-999",
          apiUrl: "https://relay.example.com/v1/chat/completions",
          model: "gpt-4.1-mini",
          reasoningEffort: "low",
          temperature: 0.2,
          maxTokens: 2048,
          systemPrompt: "Translate accurately.",
        },
        deepseek: {
          APIKEY: "sk-v1-ds-secret-888",
          apiUrl: "https://api.deepseek.com/v1/chat/completions",
          model: "deepseek-chat",
        },
        claude: {
          apiKey: "sk-ant-secret-777",
          apiUrl: "https://api.anthropic.com/v1/messages",
          model: "claude-3-7-sonnet",
        },
        gemini: {
          apiKey: "AIza-secret-666",
          model: "gemini-2.5-flash",
          reasoningEffort: "minimal",
        },
      },
      generalRule: {
        imageRule: {
          mangaConcurrency: 8,
          mangaTextDirection: "horizontal",
          mangaFontFamily: "rounded",
          mangaFontScale: 1.15,
          mangaGlossary: "Hero=勇者",
          mangaPreloadScreens: "3",
        },
        "imageRule.add": {
          mangaCustomSites: "rawkuma.net\n*.mangadex.org",
        },
        "subtitleRule.add": {
          asrApiUrl: "https://api.groq.com/openai/v1/audio/transcriptions",
          asrApiKey: "gsk-secret-asr-555",
          asrModel: "whisper-large-v3-turbo",
          asrLanguage: "ja",
        },
        translationUrlPattern: {
          matches: ["github.com", "news.ycombinator.com"],
          excludeMatches: ["localhost"],
        },
      },
      glossaries: [{ k: "LLM", v: "大语言模型", domain: "github.com" }],
    };

    const result = parseImportedConfig(JSON.stringify(v1Payload));
    expect(result.sourceFormat).toBe("v1");
    expect(result.patch.service).toBe("openai-compatible");
    expect(result.patch.targetLanguage).toBe("zh-CN");
    expect(result.patch.translationMode).toBe("translation");
    expect(result.patch.theme).toBe("paper");

    expect(result.patch.services?.["openai-compatible"]).toMatchObject({
      kind: "openai-compatible",
      enabled: true,
      apiKey: "sk-v1-openai-secret-999",
      baseUrl: "https://relay.example.com/v1",
      apiPath: "/chat/completions",
      model: "gpt-4.1-mini",
      reasoningEffort: "low",
      temperature: 0.2,
      maxTokens: 2048,
      promptSystem: "Translate accurately.",
    });
    expect(result.patch.services?.deepseek).toMatchObject({
      kind: "openai-compatible",
      enabled: true,
      apiKey: "sk-v1-ds-secret-888",
      baseUrl: "https://api.deepseek.com/v1",
      apiPath: "/chat/completions",
      model: "deepseek-chat",
    });
    expect(result.patch.services?.claude).toMatchObject({
      kind: "claude",
      enabled: true,
      apiKey: "sk-ant-secret-777",
      baseUrl: "https://api.anthropic.com/v1",
      apiPath: "/messages",
      model: "claude-3-7-sonnet",
    });
    expect(result.patch.services?.gemini).toMatchObject({
      kind: "gemini",
      enabled: true,
      apiKey: "AIza-secret-666",
      model: "gemini-2.5-flash",
      reasoningEffort: "minimal",
    });

    expect(result.patch.manga).toMatchObject({
      visionService: "deepseek",
      customSites: "rawkuma.net\n*.mangadex.org",
      concurrency: 8,
      direction: "horizontal",
      fontFamily: "rounded",
      fontScale: 1.15,
      glossary: "Hero=勇者",
      preloadScreens: "3",
    });

    expect(result.patch.subtitle).toMatchObject({
      asrEnabled: true,
      asrApiUrl: "https://api.groq.com/openai/v1/audio/transcriptions",
      asrApiKey: "gsk-secret-asr-555",
      asrModel: "whisper-large-v3-turbo",
      asrLanguage: "ja",
    });

    expect(result.patch.alwaysTranslateSites).toEqual([
      "github.com",
      "news.ycombinator.com",
    ]);
    expect(result.patch.neverTranslateSites).toEqual(["localhost"]);
    expect(result.patch.glossaries).toEqual([
      { k: "LLM", v: "大语言模型", domain: "github.com" },
    ]);

    // Summary must be descriptive and NEVER contain any secret values
    expect(result.summary).toContain("已导入 v1 配置");
    expect(result.summary).toContain("OpenAI 兼容服务");
    expect(result.summary).toContain("漫画站点");
    expect(result.summary).toContain("ASR 设置");
    expect(result.summary).not.toContain("sk-v1-openai-secret-999");
    expect(result.summary).not.toContain("sk-v1-ds-secret-888");
    expect(result.summary).not.toContain("sk-ant-secret-777");
    expect(result.summary).not.toContain("AIza-secret-666");
    expect(result.summary).not.toContain("gsk-secret-asr-555");
  });

  it("supports flat top-level v1 BYOK keys and keeps legacy exports intact", () => {
    const flatV1 = {
      byokMangaCustomSites: ["site-a.com", "site-b.com"],
      byokAsrApiUrl: "https://asr.example.com/v1/audio/transcriptions",
      byokAsrApiKey: "flat-asr-secret",
      byokAsrModel: "whisper-1",
      byokAsrLanguage: "en",
    };
    const res = parseImportedConfig(JSON.stringify(flatV1));
    expect(res.sourceFormat).toBe("v1");
    expect(res.patch.manga?.customSites).toBe("site-a.com\nsite-b.com");
    expect(res.patch.subtitle?.asrApiKey).toBe("flat-asr-secret");
    expect(res.summary).not.toContain("flat-asr-secret");

    expect(() => parseImportedConfig("not-json")).toThrow();
    expect(() => parseImportedConfig(JSON.stringify({ foo: "bar" }))).toThrow();
    expect(serializeConfig(DEFAULT_CONFIG, true)).toContain('"uiTheme"');
  });

  it("does not include untouched default services or unset manga/subtitle fields in partial v1 imports", () => {
    const partialV1 = {
      translationServices: {
        openai: {
          APIKEY: "sk-only-openai",
          apiUrl: "https://relay.example.com/v1/chat/completions",
          model: "gpt-4o-mini",
        },
      },
      byokMangaCustomSites: "comic.example.com",
    };
    const res = parseImportedConfig(JSON.stringify(partialV1));
    expect(Object.keys(res.patch.services ?? {})).toEqual(["openai-compatible"]);
    expect(res.v1MangaPatch).toEqual({ customSites: "comic.example.com" });
    expect(res.v1SubtitlePatch).toBeUndefined();
  });

  it("recognizes promptPreset in partial v2 configs", () => {
    const res = parseImportedConfig(JSON.stringify({ promptPreset: "tech" }));
    expect(res.sourceFormat).toBe("v2");
    expect(res.patch.promptPreset).toBe("tech");
  });

  it("redacts sensitive headers and query credentials on export and preserves existing credentials on redacted v2 import", () => {
    const current = structuredClone(DEFAULT_CONFIG);
    current.services["openai-compatible"] = {
      ...current.services["openai-compatible"]!,
      enabled: true,
      apiKey: "sk-saved-openai-key",
      secret: "saved-secret-token",
      baseUrl: "https://relay.example.com/v1?api_key=query-secret&mode=fast",
      headers: {
        Authorization: "Bearer super-secret-bearer",
        "X-Api-Key": "header-secret-1",
        "x-goog-api-key": "header-secret-2",
        Cookie: "session=secret-cookie",
        Token: "raw-token-secret",
        "X-Title": "KeepMe",
      },
    };
    current.subtitle = {
      ...current.subtitle,
      asrApiKey: "gsk-saved-asr-key",
      asrApiUrl: "https://asr.example.com/v1?key=asr-query-secret",
    };

    const redactedJson = serializeConfig(current, true);
    expect(redactedJson).not.toContain("sk-saved-openai-key");
    expect(redactedJson).not.toContain("saved-secret-token");
    expect(redactedJson).not.toContain("super-secret-bearer");
    expect(redactedJson).not.toContain("header-secret-1");
    expect(redactedJson).not.toContain("header-secret-2");
    expect(redactedJson).not.toContain("secret-cookie");
    expect(redactedJson).not.toContain("raw-token-secret");
    expect(redactedJson).not.toContain("query-secret");
    expect(redactedJson).not.toContain("gsk-saved-asr-key");
    expect(redactedJson).not.toContain("asr-query-secret");
    expect(redactedJson).toContain("KeepMe");
    expect(redactedJson).toContain("mode=fast");

    // Importing the redacted backup must preserve existing saved credentials
    const imported = parseImportedConfig(redactedJson);
    const merged = mergeImportedConfig(current, imported);
    expect(merged.services?.["openai-compatible"]?.apiKey).toBe(
      "sk-saved-openai-key",
    );
    expect(merged.services?.["openai-compatible"]?.secret).toBe(
      "saved-secret-token",
    );
    expect(merged.services?.["openai-compatible"]?.headers).toMatchObject({
      Authorization: "Bearer super-secret-bearer",
      "X-Api-Key": "header-secret-1",
      "x-goog-api-key": "header-secret-2",
      Cookie: "session=secret-cookie",
      Token: "raw-token-secret",
      "X-Title": "KeepMe",
    });
    expect(merged.services?.["openai-compatible"]?.baseUrl).toBe(
      "https://relay.example.com/v1?api_key=query-secret&mode=fast",
    );
    expect(merged.subtitle?.asrApiKey).toBe("gsk-saved-asr-key");
    expect(merged.subtitle?.asrApiUrl).toBe(
      "https://asr.example.com/v1?key=asr-query-secret",
    );
  });

  it("does not force asrEnabled when a v1 backup only specifies asrLanguage and localizes summaries", () => {
    setUiLocaleOverride("en");
    try {
      const res = parseImportedConfig(
        JSON.stringify({ asrLanguage: "ja" }),
      );
      expect(res.sourceFormat).toBe("v1");
      expect(res.v1SubtitlePatch).toEqual({ asrLanguage: "ja" });
      expect(res.v1SubtitlePatch?.asrEnabled).toBeUndefined();
      expect(res.summary).toContain("Imported v1 configuration");
      expect(() => parseImportedConfig("bad")).toThrow(
        "Invalid JSON configuration file",
      );
    } finally {
      setUiLocaleOverride("auto");
    }
  });

  it("imports Immersive Translate config-with-terms (terms.data[*].glossaries, matches, active: false) and merges without wiping existing glossaries", () => {
    const configWithTerms = {
      version: 1,
      targetLanguage: "zh-CN",
      translationServices: {
        deepseek: {
          APIKEY: "sk-terms-test-key",
          model: "deepseek-chat",
        },
      },
      terms: {
        version: 1,
        exportedAt: "2026-04-01T00:00:00.000Z",
        data: [
          {
            id: "g-single-url",
            name: "Python Docs",
            matches: ["https://docs.python.org/*"],
            active: true,
            glossaries: [
              { k: "comprehension", v: "推导式" },
              { k: "PEP", v: "Python 增强提案", domain: "peps.python.org" },
            ],
          },
          {
            id: "g-wildcard-sub",
            name: "Subdomain",
            matches: ["*.example.com"],
            active: true,
            glossaries: [{ k: "Widget", v: "小组件" }],
          },
          {
            id: "g-multi-domain",
            name: "Multi",
            matches: ["example.com", "https://docs.python.org/*"],
            active: true,
            glossaries: [{ k: "LLM", v: "大语言模型" }],
          },
          {
            id: "g-global-wildcards",
            name: "Wildcards",
            matches: ["<all_urls>"],
            active: true,
            glossaries: [{ k: "Prompt", v: "提示词" }],
          },
          {
            id: "g-regex",
            name: "Regex",
            matches: ["^https://foo\\.com/.*$"],
            active: true,
            glossaries: [{ k: "Agent", v: "智能体" }],
          },
          {
            id: "g-inactive",
            name: "Disabled group",
            matches: ["disabled.com"],
            active: false,
            glossaries: [{ k: "ShouldSkip", v: "不应导入" }],
          },
        ],
      },
      glossaries: [
        { k: "LLM", v: "大型语言模型" },
        { k: "RAG", v: "检索增强生成" },
      ],
    };

    const imported = parseImportedConfig(JSON.stringify(configWithTerms));
    expect(imported.sourceFormat).toBe("v1");
    expect(imported.patch.glossaries).toEqual([
      { k: "comprehension", v: "推导式", domain: "docs.python.org" },
      { k: "PEP", v: "Python 增强提案", domain: "peps.python.org" },
      { k: "Widget", v: "小组件", domain: "example.com" },
      { k: "LLM", v: "大型语言模型" },
      { k: "Prompt", v: "提示词" },
      { k: "Agent", v: "智能体" },
      { k: "RAG", v: "检索增强生成" },
    ]);
    expect(imported.summary).toContain("术语表");

    // Merging preserves existing glossaries and appends only non-duplicates
    const current = structuredClone(DEFAULT_CONFIG);
    current.glossaries = [
      { k: "Existing", v: "已有词条" },
      { k: "llm", v: "旧译法" },
    ];
    const merged = mergeImportedConfig(current, imported);
    expect(merged.glossaries).toEqual([
      { k: "Existing", v: "已有词条" },
      { k: "llm", v: "旧译法" },
      { k: "comprehension", v: "推导式", domain: "docs.python.org" },
      { k: "PEP", v: "Python 增强提案", domain: "peps.python.org" },
      { k: "Widget", v: "小组件", domain: "example.com" },
      { k: "Prompt", v: "提示词" },
      { k: "Agent", v: "智能体" },
      { k: "RAG", v: "检索增强生成" },
    ]);
  });

  it("includes all groups when every group in terms.data has active: false", () => {
    const allDisabledTerms = {
      terms: {
        version: 1,
        data: [
          {
            id: "d1",
            matches: "https://foo.com/bar*",
            active: false,
            glossaries: [{ k: "Alpha", v: "阿尔法" }],
          },
          {
            id: "d2",
            matches: ["*"],
            active: false,
            glossaries: [{ k: "Beta", v: "贝塔" }],
          },
        ],
      },
    };
    const imported = parseImportedConfig(JSON.stringify(allDisabledTerms));
    expect(imported.sourceFormat).toBe("v1");
    expect(imported.patch.glossaries).toEqual([
      { k: "Alpha", v: "阿尔法", domain: "foo.com" },
      { k: "Beta", v: "贝塔" },
    ]);
  });

  it("recognizes standalone Immersive Translate terms JSON without tripping isV2Payload and preserves existing services/preferences", () => {
    const standaloneTerms = {
      version: 1,
      exportedAt: "2026-04-10T12:00:00.000Z",
      data: [
        {
          id: "group-1",
          name: "AI Terms",
          matches: ["https://arxiv.org/abs/*"],
          active: true,
          glossaries: [
            { k: "Transformer", v: "Transformer" },
            { k: "Attention", v: "注意力机制" },
          ],
        },
      ],
    };

    const imported = parseImportedConfig(
      `\uFEFF${JSON.stringify(standaloneTerms)}`,
    );
    expect(imported.sourceFormat).toBe("v1");
    expect(imported.summary).toBe("已导入沉浸式翻译术语库（2 条术语）");
    expect(imported.patch).toEqual({
      glossaries: [
        { k: "Transformer", v: "Transformer", domain: "arxiv.org" },
        { k: "Attention", v: "注意力机制", domain: "arxiv.org" },
      ],
    });

    const current = structuredClone(DEFAULT_CONFIG);
    current.targetLanguage = "ja";
    current.service = "claude";
    current.services.claude = {
      ...current.services.claude!,
      enabled: true,
      apiKey: "sk-ant-preserve-me",
    };
    current.glossaries = [{ k: "KeepMe", v: "保留我" }];

    const merged = mergeImportedConfig(current, imported);
    expect(merged.targetLanguage).toBeUndefined();
    expect(merged.service).toBeUndefined();
    expect(merged.services?.claude?.apiKey).toBe("sk-ant-preserve-me");
    expect(merged.glossaries).toEqual([
      { k: "KeepMe", v: "保留我" },
      { k: "Transformer", v: "Transformer", domain: "arxiv.org" },
      { k: "Attention", v: "注意力机制", domain: "arxiv.org" },
    ]);

    // Empty standalone terms payload throws unrecognizedFormat
    expect(() =>
      parseImportedConfig(
        JSON.stringify({
          version: 1,
          data: [{ id: "empty", active: true, glossaries: [] }],
        }),
      ),
    ).toThrow("未识别的配置格式");

    // Regression: empty data: [] or data entries without glossaries must NOT be misclassified as v2 config
    expect(() =>
      parseImportedConfig(
        JSON.stringify({
          version: 1,
          exportedAt: "2026-04-10T12:00:00.000Z",
          data: [],
        }),
      ),
    ).toThrow("未识别的配置格式");
    expect(() =>
      parseImportedConfig(
        JSON.stringify({
          version: 1,
          exportedAt: "2026-04-10T12:00:00.000Z",
          data: [{ id: "no-glossaries", name: "Empty group" }],
        }),
      ),
    ).toThrow("未识别的配置格式");
  });

  it("parses glossary files across JSON (terms, data, flat/wrapper) and CSV/TSV/k=v text formats", () => {
    // 1. JSON flat array with aliases
    const flatJson = JSON.stringify([
      { k: "LLM", v: "大语言模型" },
      { source: "Token", target: "词元", domain: "openai.com" },
      { original: "Fine-tuning", translation: "微调" },
      { from: "Embedding", to: "向量嵌入" },
      { term: "Inference", translation: "推理" },
    ]);
    expect(parseGlossaryFile(flatJson)).toEqual([
      { k: "LLM", v: "大语言模型" },
      { k: "Token", v: "词元", domain: "openai.com" },
      { k: "Fine-tuning", v: "微调" },
      { k: "Embedding", v: "向量嵌入" },
      { k: "Inference", v: "推理" },
    ]);

    // 2. JSON wrapper objects & Immersive Translate standalone data / terms
    expect(
      parseGlossaryFile(
        JSON.stringify({ customTerms: [{ k: "GPU", v: "显卡" }] }),
      ),
    ).toEqual([{ k: "GPU", v: "显卡" }]);
    expect(
      parseGlossaryFile(
        JSON.stringify({
          version: 1,
          data: [
            {
              matches: ["example.com"],
              active: true,
              glossaries: [{ k: "Foo", v: "福" }],
            },
          ],
        }),
      ),
    ).toEqual([{ k: "Foo", v: "福", domain: "example.com" }]);

    // 3. CSV with UTF-8 BOM, comments, header skip, quoted commas, escaped quotes, optional 3rd domain col
    const csv = [
      "\uFEFF# Immersive Translate CSV export",
      "",
      "Source,Target,Domain",
      '"Hello, world","你好，世界",example.com',
      '"Say ""Hi""","说""嗨"""',
      "LLM,大语言模型,github.com",
      "llm,大型语言模型,GITHUB.COM",
    ].join("\r\n");
    expect(parseGlossaryFile(csv)).toEqual([
      { k: "Hello, world", v: "你好，世界", domain: "example.com" },
      { k: 'Say "Hi"', v: '说"嗨"' },
      { k: "llm", v: "大型语言模型", domain: "GITHUB.COM" },
    ]);

    // 4. TSV with Chinese header skip and domain column
    const tsv = [
      "原文\t译文\t域名",
      "Hello, world\t你好，世界\tdocs.example.com",
      "Prompt\t提示词",
    ].join("\n");
    expect(parseGlossaryFile(tsv)).toEqual([
      { k: "Hello, world", v: "你好，世界", domain: "docs.example.com" },
      { k: "Prompt", v: "提示词" },
    ]);

    // 5. k=v text format
    const kv = ["# manga names", "メイ=梅", "先輩=前辈", "invalid line"].join(
      "\n",
    );
    expect(parseGlossaryFile(kv)).toEqual([
      { k: "メイ", v: "梅" },
      { k: "先輩", v: "前辈" },
    ]);

    // 6. mergeGlossaryEntries deduplicates case-insensitively on (k, domain)
    const { merged, addedCount } = mergeGlossaryEntries(
      [{ k: "LLM", v: "大语言模型" }],
      [
        { k: "llm", v: "重复项" },
        { k: "LLM", v: "站点专用", domain: "github.com" },
        { k: "RAG", v: "检索增强生成" },
      ],
    );
    expect(addedCount).toBe(2);
    expect(merged).toEqual([
      { k: "LLM", v: "大语言模型" },
      { k: "LLM", v: "站点专用", domain: "github.com" },
      { k: "RAG", v: "检索增强生成" },
    ]);
  });
});
