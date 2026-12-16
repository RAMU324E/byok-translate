import type { RateLimit, TranslateRequest } from "../../shared/types";
import { normalizeLang } from "../../shared/lang";
import {
  BaseService,
  type ServiceTranslateResult,
  TranslateError,
  fetchWithTimeout,
  mapWithConcurrency,
  parseJsonResponse,
  responseError,
} from "./base";

export interface GoogleServiceOptions {
  id?: string;
  name?: string;
  endpoint?: string;
  timeoutMs?: number;
  maxBatchSize?: number;
  maxBatchChars?: number;
  rateLimit?: Partial<RateLimit>;
}

interface GoogleItemResult {
  text: string;
  detectedLanguage?: string;
}

/** Google free translation endpoint adapter. */
export class GoogleService extends BaseService {
  private readonly endpoint: string;
  private readonly timeoutMs: number;

  constructor(options: GoogleServiceOptions = {}) {
    super({
      id: options.id ?? "google",
      name: options.name ?? "Google",
      maxBatchSize: options.maxBatchSize ?? 1,
      maxBatchChars: options.maxBatchChars ?? 5_000,
      rateLimit: {
        rps: options.rateLimit?.rps ?? 5,
        concurrency: options.rateLimit?.concurrency ?? 4,
      },
      placeholder: { open: "<b>", close: "</b>" },
    });
    this.endpoint =
      options.endpoint ?? "https://translate.googleapis.com/translate_a/single";
    this.timeoutMs = options.timeoutMs ?? 30_000;
  }

  async translate(
    request: TranslateRequest,
    signal: AbortSignal,
  ): Promise<ServiceTranslateResult> {
    const results = await mapWithConcurrency(
      request.texts,
      4,
      async (text): Promise<GoogleItemResult> => {
        const url = new URL(this.endpoint);
        url.searchParams.set("client", "gtx");
        url.searchParams.set("sl", request.from);
        url.searchParams.set("tl", request.to);
        url.searchParams.set("dt", "t");
        url.searchParams.set("q", text);

        const response = await fetchWithTimeout(
          url.toString(),
          { method: "GET" },
          signal,
          this.timeoutMs,
          this.id,
        );
        if (!response.ok) throw await responseError(response, this.id);
        const data = await parseJsonResponse(response, this.id);
        if (!Array.isArray(data) || !Array.isArray(data[0])) {
          throw new TranslateError(
            "parse",
            "Google response has an invalid shape.",
            {
              serviceId: this.id,
              retryable: false,
            },
          );
        }
        const translated = data[0]
          .map((segment: unknown) =>
            Array.isArray(segment) && typeof segment[0] === "string"
              ? segment[0]
              : "",
          )
          .join("");
        if (!translated && text) {
          throw new TranslateError(
            "parse",
            "Google response has no translation.",
            {
              serviceId: this.id,
              retryable: false,
            },
          );
        }
        return {
          text: translated,
          detectedLanguage: typeof data[2] === "string" ? data[2] : undefined,
        };
      },
    );

    const detectedLanguage = results.find(
      (result) => result.detectedLanguage,
    )?.detectedLanguage;
    return {
      texts: results.map((result) => result.text),
      ...(detectedLanguage
        ? { detectedLanguage: normalizeLang(detectedLanguage) }
        : {}),
    };
  }
}

const POS_ZH_CN: Readonly<Record<string, string>> = {
  noun: "名词",
  verb: "动词",
  adjective: "形容词",
  adverb: "副词",
  pronoun: "代词",
  preposition: "介词",
  conjunction: "连词",
  interjection: "叹词",
  exclamation: "感叹词",
  abbreviation: "缩写",
  prefix: "前缀",
  suffix: "后缀",
  article: "冠词",
  "auxiliary verb": "助动词",
  "modal verb": "情态动词",
};

const POS_ZH_TW: Readonly<Record<string, string>> = {
  noun: "名詞",
  verb: "動詞",
  adjective: "形容詞",
  adverb: "副詞",
  pronoun: "代詞",
  preposition: "介詞",
  conjunction: "連詞",
  interjection: "嘆詞",
  exclamation: "感嘆詞",
  abbreviation: "縮寫",
  prefix: "前綴",
  suffix: "後綴",
  article: "冠詞",
  "auxiliary verb": "助動詞",
  "modal verb": "情態動詞",
};

const POS_JA: Readonly<Record<string, string>> = {
  noun: "名詞",
  verb: "動詞",
  adjective: "形容詞",
  adverb: "副詞",
  pronoun: "代名詞",
  preposition: "前置詞",
  conjunction: "接続詞",
  interjection: "間投詞",
  exclamation: "感嘆詞",
  abbreviation: "略語",
  prefix: "接頭辞",
  suffix: "接尾辞",
  article: "冠詞",
  "auxiliary verb": "助動詞",
};

function localizeGooglePos(rawPos: string, targetLang: string): string {
  const key = rawPos.trim().toLowerCase();
  if (!key) return "";
  const norm = targetLang.trim().toLowerCase();
  if (norm === "zh-tw" || norm === "zh-hant") {
    return POS_ZH_TW[key] ?? rawPos.trim();
  }
  if (norm === "zh" || norm === "zh-cn" || norm === "zh-hans" || norm.startsWith("zh-")) {
    return POS_ZH_CN[key] ?? rawPos.trim();
  }
  if (norm === "ja" || norm.startsWith("ja-")) {
    return POS_JA[key] ?? rawPos.trim();
  }
  return rawPos.trim();
}

function cleanGoogleExampleHtml(raw: string): string {
  return raw
    .replace(/<[^>]+>/g, "")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}

function formatGooglePhonetic(raw: string): string | undefined {
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  if (
    (trimmed.startsWith("/") && trimmed.endsWith("/")) ||
    (trimmed.startsWith("[") && trimmed.endsWith("]"))
  ) {
    return trimmed;
  }
  // Wrap IPA-style phonetics in slashes; keep CJK/kana readings unwrapped.
  if (/[\u3040-\u30ff\u4e00-\u9fff\uac00-\ud7af]/.test(trimmed)) {
    return trimmed;
  }
  return `/${trimmed}/`;
}

export interface GoogleDictionaryLookupResult {
  json?: string;
  translation?: string;
}

/**
 * Look up structured single-word dictionary data (phonetic, POS, definitions,
 * and examples) using Google's free `translate_a/single` endpoint.
 */
export async function lookupGoogleDictionary(
  request: { text: string; from?: string; to?: string },
  signal: AbortSignal,
  options: { endpoint?: string; timeoutMs?: number } = {},
): Promise<GoogleDictionaryLookupResult> {
  const word = request.text.trim();
  if (!word) return {};
  const from = request.from?.trim() || "auto";
  const to = request.to?.trim() || "zh-CN";
  const url = new URL(
    options.endpoint?.trim() ||
      "https://translate.googleapis.com/translate_a/single",
  );
  url.searchParams.set("client", "gtx");
  url.searchParams.set("sl", from);
  url.searchParams.set("tl", to);
  url.searchParams.append("dt", "t");
  url.searchParams.append("dt", "bd");
  url.searchParams.append("dt", "rm");
  url.searchParams.append("dt", "ex");
  url.searchParams.set("q", word);

  const response = await fetchWithTimeout(
    url.toString(),
    { method: "GET" },
    signal,
    options.timeoutMs ?? 15_000,
    "google",
  );
  if (!response.ok) throw await responseError(response, "google");
  const data = await parseJsonResponse(response, "google");
  if (!Array.isArray(data) || !Array.isArray(data[0])) {
    throw new TranslateError("parse", "Google dictionary response has an invalid shape.", {
      serviceId: "google",
      retryable: false,
    });
  }

  let translation = "";
  let phonetic: string | undefined;
  for (const segment of data[0]) {
    if (!Array.isArray(segment)) continue;
    if (typeof segment[0] === "string") {
      translation += segment[0];
    } else if (segment[0] === null && typeof segment[3] === "string" && !phonetic) {
      phonetic = formatGooglePhonetic(segment[3]);
    }
  }
  translation = translation.trim();

  const examples: string[] = [];
  if (Array.isArray(data[13]) && Array.isArray(data[13][0])) {
    for (const item of data[13][0]) {
      if (examples.length >= 2) break;
      if (Array.isArray(item) && typeof item[0] === "string") {
        const cleaned = cleanGoogleExampleHtml(item[0]);
        if (cleaned && !examples.includes(cleaned)) {
          examples.push(cleaned);
        }
      }
    }
  }

  const parts: Array<{
    partOfSpeech: string;
    definitions: string[];
    examples: string[];
  }> = [];
  if (Array.isArray(data[1])) {
    for (const entry of data[1]) {
      if (!Array.isArray(entry)) continue;
      const rawPos = typeof entry[0] === "string" ? entry[0] : "";
      const rawTerms = Array.isArray(entry[1]) ? entry[1] : [];
      const definitions: string[] = [];
      for (const term of rawTerms) {
        if (definitions.length >= 4) break;
        if (typeof term === "string") {
          const cleaned = term.trim();
          if (cleaned && !definitions.includes(cleaned)) {
            definitions.push(cleaned);
          }
        }
      }
      if (definitions.length === 0) continue;
      parts.push({
        partOfSpeech: localizeGooglePos(rawPos, to),
        definitions,
        examples: parts.length === 0 ? examples.slice(0, 1) : [],
      });
    }
  }

  if (parts.length === 0) {
    return translation ? { translation } : {};
  }

  return {
    json: JSON.stringify({
      word,
      ...(phonetic ? { phonetic } : {}),
      parts,
    }),
    ...(translation ? { translation } : {}),
  };
}
