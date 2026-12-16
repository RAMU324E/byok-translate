import { afterEach, describe, expect, it, vi } from "vitest";

import {
  GoogleService,
  lookupGoogleDictionary,
} from "../../src/background/services/google";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("GoogleService", () => {
  it("builds the free endpoint URL and joins translated segments", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify([
          [
            ["你", "you"],
            ["好", "good"],
          ],
          null,
          "en",
        ]),
        {
          status: 200,
          headers: { "Content-Type": "application/json" },
        },
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    const result = await new GoogleService().translate(
      { texts: ["you & good"], from: "en", to: "zh-CN" },
      new AbortController().signal,
    );

    expect(result).toMatchObject({ texts: ["你好"], detectedLanguage: "en" });
    const url = new URL(String(fetchMock.mock.calls[0]?.[0]));
    expect(url.origin + url.pathname).toBe(
      "https://translate.googleapis.com/translate_a/single",
    );
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      client: "gtx",
      sl: "en",
      tl: "zh-CN",
      dt: "t",
      q: "you & good",
    });
    expect(new GoogleService().rateLimit.concurrency).toBe(4);
  });

  it("parses structured phonetic, localized POS, definitions, and examples via lookupGoogleDictionary", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify([
          [
            ["短暂的", "ephemeral", null, null, 3],
            [null, null, "Duǎnzàn de", "əˈfem(ə)rəl"],
          ],
          [
            ["adjective", ["短命的", "短暂的"], [], "ephemeral", 3],
            ["noun", ["无常的事物"], [], "ephemeral", 1],
          ],
          "en",
          null,
          null,
          null,
          1,
          [],
          [["en"]],
          null,
          null,
          null,
          null,
          [
            [
              ["fashions are <b>ephemeral</b>"],
              ["an <b>ephemeral</b> joy &amp; wonder"],
            ],
          ],
        ]),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    const result = await lookupGoogleDictionary(
      { text: "ephemeral", from: "en", to: "zh-CN" },
      new AbortController().signal,
    );
    expect(result.translation).toBe("短暂的");
    expect(result.json).toBeDefined();
    expect(JSON.parse(result.json!)).toEqual({
      word: "ephemeral",
      phonetic: "/əˈfem(ə)rəl/",
      parts: [
        {
          partOfSpeech: "形容词",
          definitions: ["短命的", "短暂的"],
          examples: ["fashions are ephemeral"],
        },
        {
          partOfSpeech: "名词",
          definitions: ["无常的事物"],
          examples: [],
        },
      ],
    });
  });

  it("returns plain translation fallback when Google dictionary has no POS entries", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify([[["测试词", "testword"]], null, "en"]),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    const result = await lookupGoogleDictionary(
      { text: "testword", from: "en", to: "zh-CN" },
      new AbortController().signal,
    );
    expect(result).toEqual({ translation: "测试词" });
  });
});
