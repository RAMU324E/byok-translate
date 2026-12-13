import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("webextension-polyfill", () => ({ default: {} }));

import { AzureOpenAIService } from "../../../src/background/services/azure-openai";
import { responseError } from "../../../src/background/services/base";
import { ClaudeService } from "../../../src/background/services/claude";
import {
  CustomHttpService,
  renderBodyTemplate,
} from "../../../src/background/services/custom-http";
import { GeminiService } from "../../../src/background/services/gemini";
import { createService } from "../../../src/background/services";
import {
  OpenAICompatibleService,
  isOpenAiReasoningModel,
  parseYamlBatch,
} from "../../../src/background/services/openai-compatible";
import { OpenAIResponsesService } from "../../../src/background/services/openai-responses";
import { createPresetService } from "../../../src/background/services/presets";
import { readSse } from "../../../src/background/services/stream";

const request = {
  texts: ["hello"],
  from: "en" as const,
  to: "zh-CN" as const,
  context: { title: "Example", summary: "Greeting" },
};

function sse(...events: unknown[]): Response {
  return new Response(
    events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join("") +
      "data: [DONE]\n\n",
    { status: 200, headers: { "Content-Type": "text/event-stream" } },
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("phase-3 AI services", () => {
  it("runs free-form assistant prompts through each native AI adapter", async () => {
    const fetchMock = vi.fn().mockImplementation((url: string) => {
      const payload = url.includes("anthropic")
        ? { content: [{ type: "text", text: "Claude answer" }] }
        : url.includes("generativelanguage")
          ? {
              candidates: [{ content: { parts: [{ text: "Gemini answer" }] } }],
            }
          : { choices: [{ message: { content: "OpenAI answer" } }] };
      return Promise.resolve(
        new Response(JSON.stringify(payload), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );
    });
    vi.stubGlobal("fetch", fetchMock);
    const assistantRequest = {
      kind: "writing" as const,
      text: "source text",
      instruction: "Rewrite precisely",
      service: "test",
      history: [{ role: "user" as const, content: "Earlier request" }],
    };

    const output = await Promise.all([
      new OpenAICompatibleService().completePrompt(
        assistantRequest,
        new AbortController().signal,
      ),
      new ClaudeService().completePrompt(
        assistantRequest,
        new AbortController().signal,
      ),
      new GeminiService().completePrompt(
        assistantRequest,
        new AbortController().signal,
      ),
    ]);

    expect(output).toEqual(["OpenAI answer", "Claude answer", "Gemini answer"]);
    for (const [, init] of fetchMock.mock.calls as Array<
      [string, RequestInit]
    >) {
      expect(String(init.body)).toContain("Rewrite precisely");
      expect(String(init.body)).toContain("Earlier request");
      expect(String(init.body)).toContain("source text");
    }
  });

  it("exposes always-available interactive onPartial streaming across OpenAI, Claude, and Gemini even when batch stream is false", async () => {
    const fetchMock = vi.fn().mockImplementation((url: string) => {
      if (url.includes("anthropic")) {
        return Promise.resolve(
          sse(
            {
              type: "content_block_delta",
              delta: { type: "thinking_delta", thinking: "hmm..." },
            },
            {
              type: "content_block_delta",
              delta: { type: "text_delta", text: "Claude " },
            },
            {
              type: "content_block_delta",
              delta: { type: "text_delta", text: "live" },
            },
          ),
        );
      }
      if (url.includes("generativelanguage")) {
        return Promise.resolve(
          sse(
            {
              candidates: [
                {
                  content: {
                    parts: [{ text: "thought", thought: true }, { text: "Gemini " }],
                  },
                },
              ],
            },
            {
              candidates: [{ content: { parts: [{ text: "live" }] } }],
            },
          ),
        );
      }
      return Promise.resolve(
        sse(
          { choices: [{ delta: { content: "partial " } }] },
          { choices: [{ delta: { content: "answer" } }] },
        ),
      );
    });
    vi.stubGlobal("fetch", fetchMock);

    const openai = new OpenAICompatibleService({ stream: false });
    const claude = new ClaudeService({ stream: false });
    const gemini = new GeminiService({ stream: false });

    expect(typeof openai.onPartial).toBe("function");
    expect(typeof claude.onPartial).toBe("function");
    expect(typeof gemini.onPartial).toBe("function");

    const openaiPartials: string[] = [];
    const claudePartials: string[] = [];
    const geminiPartials: string[] = [];

    const openaiOut = await openai.onPartial!(
      { kind: "chat", text: "Question", service: "openai-compatible" },
      (text) => openaiPartials.push(text),
      new AbortController().signal,
    );
    const claudeOut = await claude.onPartial!(
      { kind: "chat", text: "Question", service: "claude" },
      (text) => claudePartials.push(text),
      new AbortController().signal,
    );
    const geminiOut = await gemini.onPartial!(
      { kind: "chat", text: "Question", service: "gemini" },
      (text) => geminiPartials.push(text),
      new AbortController().signal,
    );

    expect(openaiPartials).toEqual(["partial ", "partial answer"]);
    expect(openaiOut).toBe("partial answer");
    expect(claudePartials).toEqual(["Claude ", "Claude live"]);
    expect(claudeOut).toBe("Claude live");
    expect(geminiPartials).toEqual(["Gemini ", "Gemini live"]);
    expect(geminiOut).toBe("Gemini live");

    const claudeBody = JSON.parse(
      String((fetchMock.mock.calls[1] as [string, RequestInit])[1].body),
    ) as Record<string, unknown>;
    expect(claudeBody.stream).toBe(true);
    expect((fetchMock.mock.calls[2] as [string, RequestInit])[0]).toContain(
      ":streamGenerateContent?alt=sse",
    );
  });

  it("calls Gemini generateContent with a system_instruction and YAML batch", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          candidates: [
            { content: { parts: [{ text: "- id: 1\n  text: 你好" }] } },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    const result = await new GeminiService({
      apiKey: "gemini-key",
      model: "gemini-test",
      headers: { "X-Custom": "1" },
    }).translate(request, new AbortController().signal);

    expect(result.texts).toEqual(["你好"]);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toContain("/models/gemini-test:generateContent");
    expect(url).not.toContain("key=");
    expect(init.headers).toMatchObject({
      "x-goog-api-key": "gemini-key",
      "X-Custom": "1",
    });
    const body = JSON.parse(init.body as string) as Record<string, unknown>;
    expect(body).toHaveProperty("system_instruction");
    expect(JSON.stringify(body)).toContain("hello");
    expect(JSON.stringify(body)).toContain("Greeting");
  });

  it("strips trailing /models from Gemini baseUrl to prevent /models/models duplication", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          candidates: [
            { content: { parts: [{ text: "- id: 1\n  text: 你好" }] } },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    await new GeminiService({
      apiKey: "gemini-key",
      baseUrl: "https://proxy.example.com/v1beta/models/",
      model: "gemini-2.5-flash",
    }).translate(request, new AbortController().signal);

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(
      "https://proxy.example.com/v1beta/models/gemini-2.5-flash:generateContent",
    );
    expect(init.headers).toMatchObject({ "x-goog-api-key": "gemini-key" });
  });

  it("streams OpenAI-compatible deltas through onPartial and returns aligned YAML", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(
          sse(
            { choices: [{ delta: { content: "- id: 1\n" } }] },
            { choices: [{ delta: { content: "  text: 你好" } }] },
          ),
        ),
    );
    const partials: string[] = [];
    const service = new OpenAICompatibleService({ stream: true });

    const result = await service.translate(
      request,
      new AbortController().signal,
      {
        onPartial: (text) => {
          partials.push(text);
        },
      },
    );

    expect(partials).toEqual(["- id: 1\n", "- id: 1\n  text: 你好"]);
    expect(result.texts).toEqual(["你好"]);
  });

  it("streams Claude text_delta events", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        sse(
          {
            type: "content_block_delta",
            delta: { type: "text_delta", text: "- id: 1\n" },
          },
          {
            type: "content_block_delta",
            delta: { type: "text_delta", text: "  text: 你好" },
          },
        ),
      ),
    );
    const partials: string[] = [];

    const result = await new ClaudeService({ stream: true }).translate(
      request,
      new AbortController().signal,
      {
        onPartial: (text) => {
          partials.push(text);
        },
      },
    );

    expect(partials.at(-1)).toBe("- id: 1\n  text: 你好");
    expect(result.texts).toEqual(["你好"]);
  });

  it("streams Gemini SSE chunks", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        sse(
          { candidates: [{ content: { parts: [{ text: "- id: 1\n" }] } }] },
          { candidates: [{ content: { parts: [{ text: "  text: 你好" }] } }] },
        ),
      );
    vi.stubGlobal("fetch", fetchMock);
    const partials: string[] = [];

    const result = await new GeminiService({ stream: true }).translate(
      request,
      new AbortController().signal,
      {
        onPartial: (text) => {
          partials.push(text);
        },
      },
    );

    expect(fetchMock.mock.calls[0]?.[0] as string).toContain(
      ":streamGenerateContent?alt=sse",
    );
    expect(partials.at(-1)).toContain("text: 你好");
    expect(result.texts).toEqual(["你好"]);
  });

  it("uses Azure's deployment URL, api-version, and api-key header", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          choices: [{ message: { content: "- id: 1\n  text: 你好" } }],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    const result = await new AzureOpenAIService({
      apiKey: "azure-key",
      baseUrl: "https://resource.openai.azure.com",
      deployment: "translator",
      apiVersion: "2025-01-01-preview",
    }).translate(request, new AbortController().signal);

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(
      "https://resource.openai.azure.com/openai/deployments/translator/chat/completions?api-version=2025-01-01-preview",
    );
    expect(init.headers).toMatchObject({ "api-key": "azure-key" });
    expect(init.headers).not.toHaveProperty("Authorization");
    expect(result.texts).toEqual(["你好"]);
  });

  it("creates registered presets as fetch-backed OpenAI-compatible services", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          choices: [{ message: { content: "- id: 1\n  text: 你好" } }],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );
    vi.stubGlobal("fetch", fetchMock);
    const service = createPresetService("deepseek", { apiKey: "key" });

    const result = await service?.translate(
      request,
      new AbortController().signal,
    );

    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      "https://api.deepseek.com/v1/chat/completions",
    );
    expect(result?.texts).toEqual(["你好"]);
  });

  it("enables Anthropic ephemeral Prompt Caching, extended thinking budgets, and HTTP 400 fallback on Claude", async () => {
    const calls: Array<Record<string, unknown>> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body ?? "{}")) as Record<
          string,
          unknown
        >;
        calls.push(body);
        if (calls.length === 2) {
          return new Response(
            JSON.stringify({ error: "cache_control or thinking not supported" }),
            { status: 400 },
          );
        }
        return new Response(
          JSON.stringify({
            content: [
              { type: "thinking", thinking: "analyzing terminology..." },
              { type: "text", text: "- id: 1\n  text: 你好" },
            ],
            usage: {
              input_tokens: 12,
              cache_creation_input_tokens: 0,
              cache_read_input_tokens: 400,
              output_tokens: 8,
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }),
    );

    // 1) Extended thinking enabled via createService
    const thinkingClaude = createService("claude", {
      kind: "claude",
      apiKey: "sk-ant",
      temperature: 0.3,
      maxTokens: 4096,
      reasoningEffort: "high",
    });
    const res1 = await thinkingClaude.translate(
      request,
      new AbortController().signal,
    );
    expect(res1.texts).toEqual(["你好"]);
    expect(res1.usage).toEqual({
      inputTokens: 412,
      cachedTokens: 400,
      outputTokens: 8,
    });
    expect(calls[0]).toMatchObject({
      model: "claude-sonnet-4-6",
      max_tokens: 6144,
      thinking: { type: "enabled", budget_tokens: 4096 },
    });
    expect(calls[0]?.temperature).toBeUndefined();
    expect(Array.isArray(calls[0]?.system)).toBe(true);
    expect((calls[0]?.system as Array<Record<string, unknown>>)[0]).toMatchObject({
      type: "text",
      cache_control: { type: "ephemeral" },
    });

    // 2) HTTP 400 fallback strips cache_control + thinking and restores plain string system + temperature
    const res2 = await thinkingClaude.translate(
      request,
      new AbortController().signal,
    );
    expect(res2.texts).toEqual(["你好"]);
    expect(calls).toHaveLength(3);
    expect(typeof calls[2]?.system).toBe("string");
    expect(calls[2]?.thinking).toBeUndefined();
    expect(calls[2]?.max_tokens).toBe(4096);
    expect(calls[2]?.temperature).toBe(0.3);
  });

  it("matches modern Gemini batch/rate defaults and maps thinkingLevel for Gemini 3/4 vs thinkingBudget for Gemini 2.5", async () => {
    const defaultGemini = new GeminiService();
    expect(defaultGemini.maxBatchSize).toBe(20);
    expect(defaultGemini.maxBatchChars).toBe(12_000);
    expect(defaultGemini.rateLimit).toEqual({ rps: 2, concurrency: 2 });

    const bodies: Array<Record<string, unknown>> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) => {
        bodies.push(
          JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>,
        );
        return new Response(
          JSON.stringify({
            candidates: [
              { content: { parts: [{ text: "- id: 1\n  text: 你好" }] } },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }),
    );

    await new GeminiService({
      model: "gemini-3-flash-preview",
      reasoningEffort: "none",
    }).translate(request, new AbortController().signal);

    await new GeminiService({
      model: "gemini-3.1-pro-preview",
      reasoningEffort: "high",
    }).translate(request, new AbortController().signal);

    await new GeminiService({
      model: "gemini-2.5-pro",
      reasoningEffort: "none",
    }).translate(request, new AbortController().signal);

    await new GeminiService({
      model: "gemini-2.5-flash",
      reasoningEffort: "none",
    }).translate(request, new AbortController().signal);

    expect(
      (bodies[0]?.generationConfig as Record<string, unknown>).thinkingConfig,
    ).toEqual({ thinkingLevel: "MINIMAL" });
    expect(
      (bodies[1]?.generationConfig as Record<string, unknown>).thinkingConfig,
    ).toEqual({ thinkingLevel: "HIGH" });
    expect(
      (bodies[2]?.generationConfig as Record<string, unknown>).thinkingConfig,
    ).toEqual({ thinkingBudget: 128 });
    expect(
      (bodies[3]?.generationConfig as Record<string, unknown>).thinkingConfig,
    ).toEqual({ thinkingBudget: 0 });
  });

  it("uses max_completion_tokens and omits non-1 temperature for OpenAI gpt-5/o-series models while preserving fallback", async () => {
    expect(isOpenAiReasoningModel("gpt-5-mini")).toBe(true);
    expect(isOpenAiReasoningModel("gpt-5.4")).toBe(true);
    expect(isOpenAiReasoningModel("o4-mini")).toBe(true);
    expect(isOpenAiReasoningModel("openai/o3")).toBe(true);
    expect(isOpenAiReasoningModel("gpt-4o-mini")).toBe(false);
    expect(isOpenAiReasoningModel("gpt-4.1-mini")).toBe(false);
    expect(isOpenAiReasoningModel("deepseek-chat")).toBe(false);

    const calls: Array<Record<string, unknown>> = [];
    let failNextWith400 = false;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body ?? "{}")) as Record<
          string,
          unknown
        >;
        calls.push(body);
        if (failNextWith400) {
          failNextWith400 = false;
          return new Response(JSON.stringify({ error: "bad param" }), {
            status: 400,
          });
        }
        return new Response(
          JSON.stringify({
            choices: [{ message: { content: "- id: 1\n  text: 你好" } }],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }),
    );

    // 1) gpt-5-mini succeeds on first request with max_completion_tokens and no invalid temperature
    await new OpenAICompatibleService({
      model: "gpt-5-mini",
      maxTokens: 2048,
      temperature: 0.2,
      reasoningEffort: "medium",
    }).translate(request, new AbortController().signal);

    expect(calls[0]).toMatchObject({
      model: "gpt-5-mini",
      max_completion_tokens: 2048,
      reasoning_effort: "medium",
    });
    expect(calls[0]).not.toHaveProperty("max_tokens");
    expect(calls[0]).not.toHaveProperty("temperature");

    // 2) gpt-4o-mini with reasoningEffort falls back on HTTP 400 by stripping reasoning_effort while keeping max_tokens
    failNextWith400 = true;
    await new OpenAICompatibleService({
      baseUrl: "https://relay.example.com/v1",
      model: "gpt-4o-mini",
      maxTokens: 1024,
      temperature: 0.4,
      reasoningEffort: "medium",
    }).translate(request, new AbortController().signal);

    expect(calls[1]).toMatchObject({
      model: "gpt-4o-mini",
      max_tokens: 1024,
      temperature: 0.4,
      reasoning_effort: "medium",
    });
    expect(calls[2]).toMatchObject({
      model: "gpt-4o-mini",
      max_tokens: 1024,
    });
    expect(calls[2]).not.toHaveProperty("reasoning_effort");
    expect(calls[2]).not.toHaveProperty("temperature");
  });

  it("applies Gemini 3 Pro thinking/temperature guards and parses safety/mid-stream errors", async () => {
    const bodies: Array<Record<string, unknown>> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) => {
        bodies.push(
          JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>,
        );
        return new Response(
          JSON.stringify({
            candidates: [
              { content: { parts: [{ text: "- id: 1\n  text: 你好" }] } },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }),
    );

    // Non-thinking Gemini 2.0 omits thinkingConfig and uses default temperature 0
    await new GeminiService({
      model: "gemini-2.0-flash",
      reasoningEffort: "high",
    }).translate(request, new AbortController().signal);
    const cfg0 = bodies[0]?.generationConfig as Record<string, unknown>;
    expect(cfg0.thinkingConfig).toBeUndefined();
    expect(cfg0.temperature).toBe(0);

    // Gemini 3 Pro maps minimal/none to LOW and does not force temperature: 0
    await new GeminiService({
      model: "gemini-3.1-pro-preview",
      reasoningEffort: "minimal",
    }).translate(request, new AbortController().signal);
    const cfg1 = bodies[1]?.generationConfig as Record<string, unknown>;
    expect(cfg1.thinkingConfig).toEqual({ thinkingLevel: "LOW" });
    expect(cfg1.temperature).toBeUndefined();

    // finishReason SAFETY -> refused
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            candidates: [{ finishReason: "SAFETY" }],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      ),
    );
    await expect(
      new GeminiService().translate(request, new AbortController().signal),
    ).rejects.toMatchObject({ kind: "refused", code: "CONTENT_BLOCKED" });

    // promptFeedback.blockReason -> refused
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            promptFeedback: { blockReason: "PROHIBITED_CONTENT" },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
      ),
    );
    await expect(
      new GeminiService().translate(request, new AbortController().signal),
    ).rejects.toMatchObject({ kind: "refused", code: "CONTENT_BLOCKED" });

    // Mid-stream { error } -> throws TranslateError
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        sse({ error: { code: 429, message: "quota exceeded" } }),
      ),
    );
    await expect(
      new GeminiService({ stream: true }).translate(
        request,
        new AbortController().signal,
      ),
    ).rejects.toMatchObject({ kind: "rate_limit", code: "RATE_LIMIT" });
  });

  it("fixes OpenAI-compatible max->high mapping, max_completion_tokens fallback with reasoning_effort, 400 inspection, and YAML parsing", async () => {
    const parsed = parseYamlBatch(
      '- id: 1 # first\n  text: "你好 # 保留" # inline note\n\n- id: 2\n  text: 世界 # comment\n\n',
    );
    expect(parsed.get(1)).toBe("你好 # 保留");
    expect(parsed.get(2)).toBe("世界");

    const parsedBlock = parseYamlBatch(
      [
        "- id: 1",
        "  text: |",
        "    第一行",
        "    第二行",
        "",
        "# trailing unindented comment between items",
        "- id: 2",
        "  text: |",
        "    # 块内标题应保留",
        "    正文内容",
        "  # key-level comment",
        "- id: 3",
        "  text: >",
        "    folded",
        "    paragraph",
        "# end comment",
      ].join("\n"),
    );
    expect(parsedBlock.get(1)).toBe("第一行\n第二行");
    expect(parsedBlock.get(2)).toBe("# 块内标题应保留\n正文内容");
    expect(parsedBlock.get(3)).toBe("folded paragraph");

    const calls: Array<Record<string, unknown>> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body ?? "{}")) as Record<
          string,
          unknown
        >;
        calls.push(body);
        if (calls.length === 1) {
          return new Response(
            JSON.stringify({
              error: { message: "unknown parameter max_completion_tokens" },
            }),
            { status: 400 },
          );
        }
        return new Response(
          JSON.stringify({
            choices: [{ message: { content: "- id: 1\n  text: 你好" } }],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }),
    );

    await new OpenAICompatibleService({
      baseUrl: "https://relay.example.com/v1",
      model: "gpt-5-mini",
      maxTokens: 1024,
      reasoningEffort: "max",
    }).translate(request, new AbortController().signal);

    expect(calls[0]).toMatchObject({
      reasoning_effort: "high",
      max_completion_tokens: 1024,
    });
    expect(calls[1]).toMatchObject({ max_tokens: 1024 });
    expect(calls[1]).not.toHaveProperty("max_completion_tokens");
    expect(calls[1]).not.toHaveProperty("reasoning_effort");

    // Non-parameter 400 (context_length_exceeded) must not blindly retry
    const noRetryFetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          error: {
            code: "context_length_exceeded",
            message: "maximum context length exceeded",
          },
        }),
        { status: 400 },
      ),
    );
    vi.stubGlobal("fetch", noRetryFetch);
    await expect(
      new OpenAICompatibleService({
        model: "gpt-5-mini",
        reasoningEffort: "low",
      }).translate(request, new AbortController().signal),
    ).rejects.toMatchObject({ code: "NETWORK" });
    expect(noRetryFetch).toHaveBeenCalledTimes(1);
  });

  it("hardens OpenAI Responses reasoning/temperature mapping and SSE error/refusal events", async () => {
    const bodies: Array<Record<string, unknown>> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) => {
        bodies.push(
          JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>,
        );
        return new Response(
          JSON.stringify({ output_text: '- id: 1\n  text: "你好"' }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }),
    );

    // Reasoning model with default effort still omits temperature
    await new OpenAIResponsesService({
      model: "gpt-5-mini",
      temperature: 0.3,
      reasoningEffort: "default",
    }).translate(request, new AbortController().signal);
    expect(bodies[0]).not.toHaveProperty("temperature");
    expect(bodies[0]).not.toHaveProperty("reasoning");

    // Non-reasoning model with reasoningEffort="none" keeps temperature and omits reasoning
    await new OpenAIResponsesService({
      model: "gpt-4.1-mini",
      temperature: 0.3,
      reasoningEffort: "none",
    }).translate(request, new AbortController().signal);
    expect(bodies[1]?.temperature).toBe(0.3);
    expect(bodies[1]).not.toHaveProperty("reasoning");

    // "max" maps to "high"
    await new OpenAIResponsesService({
      model: "o3",
      reasoningEffort: "max",
    }).translate(request, new AbortController().signal);
    expect(bodies[2]?.reasoning).toEqual({ effort: "high" });

    // SSE refusal & failed events
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        sse({ type: "response.refusal.delta", delta: "Cannot comply" }),
      ),
    );
    await expect(
      new OpenAIResponsesService({ stream: true }).translate(
        request,
        new AbortController().signal,
      ),
    ).rejects.toMatchObject({ kind: "refused", code: "CONTENT_BLOCKED" });

    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        sse({
          type: "response.failed",
          response: { error: { message: "server error" } },
        }),
      ),
    );
    await expect(
      new OpenAIResponsesService({ stream: true }).translate(
        request,
        new AbortController().signal,
      ),
    ).rejects.toMatchObject({ kind: "network" });
  });

  it("clamps Claude 8K model max_tokens for effort=max and handles mid-stream error SSE", async () => {
    let capturedBody: Record<string, unknown> = {};
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) => {
        capturedBody = JSON.parse(String(init?.body ?? "{}")) as Record<
          string,
          unknown
        >;
        return new Response(
          JSON.stringify({
            content: [{ type: "text", text: "- id: 1\n  text: 你好" }],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }),
    );

    await new ClaudeService({
      model: "claude-3-5-sonnet-20241022",
      reasoningEffort: "max",
      maxTokens: 4096,
    }).translate(request, new AbortController().signal);

    expect(capturedBody.max_tokens).toBe(8192);
    expect(
      (capturedBody.thinking as { budget_tokens: number }).budget_tokens,
    ).toBeLessThan(8192);

    // Mid-stream Claude error event
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        sse({
          type: "error",
          error: { type: "overloaded_error", message: "Overloaded" },
        }),
      ),
    );
    await expect(
      new ClaudeService({ stream: true }).translate(
        request,
        new AbortController().signal,
      ),
    ).rejects.toMatchObject({ kind: "rate_limit", retryable: true });
  });

  it("enforces readSse AbortSignal, idle timeout, lock release, and parses Retry-After", async () => {
    const err = await responseError(
      new Response("slow", { status: 429, headers: { "Retry-After": "12" } }),
      "svc",
    );
    expect(err.retryAfterMs).toBe(12_000);

    // Idle timeout test
    const hangingStream = new ReadableStream<Uint8Array>({
      start() {
        // intentionally never enqueues
      },
    });
    const hangingResp = new Response(hangingStream, { status: 200 });
    await expect(
      readSse(hangingResp, "svc", (d) => d, { idleTimeoutMs: 25 }),
    ).rejects.toMatchObject({ kind: "timeout", code: "TIMEOUT" });
    expect(hangingStream.locked).toBe(false);

    // AbortSignal test
    const abortController = new AbortController();
    const abortableStream = new ReadableStream<Uint8Array>({
      start() {
        setTimeout(() => abortController.abort(), 15);
      },
    });
    const abortableResp = new Response(abortableStream, { status: 200 });
    await expect(
      readSse(abortableResp, "svc", (d) => d, {
        signal: abortController.signal,
      }),
    ).rejects.toMatchObject({ kind: "aborted", code: "ABORTED" });
    expect(abortableStream.locked).toBe(false);
  });

  it("validates CustomHttpService URL scheme, quoted template interpolation, and omits Content-Type on GET", async () => {
    const rendered = renderBodyTemplate(
      '{"prompt":"Translate {{from}}->{{to}}: {{text}}"}',
      { text: 'say "hi"\nnow', from: "en", to: "zh-CN" },
    );
    expect(JSON.parse(rendered)).toEqual({
      prompt: 'Translate en->zh-CN: say "hi"\nnow',
    });

    await expect(
      new CustomHttpService({
        url: "file:///etc/passwd",
        responseJsonPath: "text",
      }).translate(request, new AbortController().signal),
    ).rejects.toMatchObject({ kind: "invalid_config" });

    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ translated: "你好" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const res = await new CustomHttpService({
      url: "https://api.example.com/t?q={{text}}",
      method: "GET",
      responseJsonPath: "translated",
    }).translate(request, new AbortController().signal);
    expect(res.texts).toEqual(["你好"]);
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(init.headers).not.toHaveProperty("Content-Type");
  });
});
