import { describe, expect, it, vi } from "vitest";

vi.mock("webextension-polyfill", () => ({ default: {} }));

import {
  CONFIG_VERSION,
  DEFAULT_CONFIG,
  migrateConfig,
  serviceConfigSchema,
} from "../../src/shared/config";

describe("configuration migration", () => {
  it("defaults old or invalid manga thread settings to auto without changing concurrency", () => {
    for (const cpuThreads of [undefined, 3, "4", -1, null]) {
      const config = migrateConfig({
        version: CONFIG_VERSION,
        manga: { concurrency: 7, cpuThreads },
      });
      expect(config.manga).toMatchObject({ cpuThreads: 0, concurrency: 7 });
    }
  });

  it("applies and validates Big-3 reasoningEffort options", () => {
    expect(
      serviceConfigSchema.parse({
        kind: "openai-compatible",
        reasoningEffort: "medium",
      }),
    ).toMatchObject({
      kind: "openai-compatible",
      reasoningEffort: "medium",
    });
    expect(
      serviceConfigSchema.parse({
        kind: "gemini",
        reasoningEffort: "minimal",
      }),
    ).toMatchObject({
      kind: "gemini",
      reasoningEffort: "minimal",
    });
    expect(() =>
      serviceConfigSchema.parse({
        kind: "openai-compatible",
        reasoningEffort: "invalid-tier",
      }),
    ).toThrow();
  });

  it("upgrades legacy phase-one UI fields without losing service settings", () => {
    const migrated = migrateConfig({
      ...DEFAULT_CONFIG,
      version: 1,
      services: {
        google: { kind: "google", enabled: true },
        custom: {
          kind: "custom-http",
          enabled: true,
          baseUrl: "https://example.com/translate",
        },
      },
      shortcuts: {
        "toggle-translate": "Alt+Q",
        "toggle-whole-page": "Alt+E",
      },
      subtitle: {
        youtube: false,
        style: {
          mode: "translation",
          fontSize: 28,
          color: "#112233",
          background: "#010203",
          position: "top",
        },
      },
      pdf: { autoOpenOnline: true, translationMode: "translation" },
      globalCss: ".imt-target { color: red; }",
    });

    expect(migrated.version).toBe(CONFIG_VERSION);
    expect(migrated.services.custom).toMatchObject({
      kind: "custom-http",
      enabled: true,
    });
    expect(migrated.services.gemini).toMatchObject({
      kind: "gemini",
      enabled: false,
    });
    expect(migrated.services.chatgpt).toBeUndefined();
    expect(migrated.shortcuts.toggleTranslatePage).toBe("Alt+Q");
    expect(migrated.subtitle).toMatchObject({
      youtube: false,
      mode: "translation-only",
      fontSize: 28,
      sourceColor: "#112233",
      translationColor: "#112233",
      backgroundColor: "#010203",
      position: "top",
    });
    expect(migrated.pdf).toMatchObject({
      interceptLinks: true,
      mode: "translation",
    });
    expect(migrated.globalCustomCss).toContain("color: red");
  });

  it("strips legacy ChatGPT OAuth service and falls back to google during migration", () => {
    const migrated = migrateConfig({
      ...DEFAULT_CONFIG,
      version: 2,
      service: "chatgpt",
      services: {
        ...DEFAULT_CONFIG.services,
        chatgpt: { kind: "chatgpt", enabled: true, model: "gpt-5.5" },
      },
    });

    expect(migrated.service).toBe("google");
    expect(migrated.services.chatgpt).toBeUndefined();
    expect(migrated.manga.enabled).toBe(true);
    expect(migrated.manga.concurrency).toBe(10);
    expect(migrated.promptPreset).toBe("auto");
  });

  it("defaults promptPreset to auto for legacy configs and persists explicit presets", () => {
    const legacy = { ...DEFAULT_CONFIG } as Record<string, unknown>;
    delete legacy.promptPreset;
    expect(migrateConfig(legacy).promptPreset).toBe("auto");
    expect(migrateConfig({ ...DEFAULT_CONFIG, promptPreset: "tech" }).promptPreset).toBe(
      "tech",
    );
  });

  it("removes deprecated free bing service and migrates active pointers to google", () => {
    const migrated = migrateConfig({
      ...DEFAULT_CONFIG,
      service: "bing",
      sidePanel: { service: "bing" },
      aiWriting: { service: "bing" },
      services: {
        ...DEFAULT_CONFIG.services,
        bing: { kind: "bing", enabled: true },
        "openai-compatible": {
          kind: "openai-compatible",
          enabled: true,
          fallbackService: "bing",
        },
      },
      userRules: [{ matches: ["example.com"], service: "bing" }],
    });

    expect(migrated.services.bing).toBeUndefined();
    expect(migrated.service).toBe("google");
    expect(migrated.sidePanel.service).toBe("google");
    expect(migrated.aiWriting.service).toBe("google");
    expect(migrated.services["openai-compatible"]?.fallbackService).toBe("google");
    expect(migrated.userRules[0]?.service).toBe("google");

    // When google is disabled and another provider is enabled, migrate bing to the enabled provider
    const migratedToClaude = migrateConfig({
      ...DEFAULT_CONFIG,
      service: "bing",
      services: {
        ...DEFAULT_CONFIG.services,
        google: { kind: "google", enabled: false },
        bing: { kind: "bing", enabled: true },
        claude: { kind: "claude", enabled: true, apiKey: "sk-ant-test" },
      },
    });
    expect(migratedToClaude.services.bing).toBeUndefined();
    expect(migratedToClaude.service).toBe("claude");
  });
});
