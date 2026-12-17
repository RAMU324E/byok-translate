import { isSameLang, normalizeLang } from "../../shared/lang";
import type { LangCode, TranslationLanguagePair } from "../../shared/types";

type DetectableLanguage = Exclude<LangCode, "auto" | "zh-TW">;

const STOPWORDS: Readonly<Record<DetectableLanguage, readonly string[]>> = {
  en: [
    "the", "and", "is", "are", "of", "to", "in", "that", "with", "for",
    "this", "from", "was", "on", "as", "by", "be", "which", "or", "an",
  ],
  fr: [
    "le", "la", "les", "des", "une", "un", "et", "est", "dans", "pour",
    "que", "qui", "avec", "sur", "du", "au", "aux", "ce", "cette", "sont",
  ],
  de: [
    "der", "die", "das", "und", "ist", "ein", "eine", "mit", "zu", "den",
    "dem", "des", "für", "auf", "nicht", "sich", "von", "im", "auch", "wird",
  ],
  es: [
    "el", "la", "los", "las", "una", "un", "y", "es", "en", "de", "del",
    "que", "para", "con", "por", "se", "como", "su", "al", "esta",
  ],
  it: [
    "il", "lo", "la", "gli", "le", "un", "una", "e", "è", "di", "del",
    "della", "che", "per", "con", "nel", "non", "sono", "come", "questa",
  ],
  pt: [
    "o", "a", "os", "as", "um", "uma", "e", "é", "de", "do", "da", "dos",
    "das", "que", "para", "com", "em", "não", "no", "na", "esta",
  ],
  vi: [
    "và", "là", "của", "có", "trong", "cho", "với", "một", "những", "các",
    "được", "không", "này", "từ", "khi", "để", "người", "đã", "sẽ", "về",
  ],
  ru: [
    "и", "в", "не", "на", "что", "с", "это", "как", "по", "из", "для",
    "к", "его", "она", "они", "был", "есть", "но", "от", "за", "так",
  ],
  ja: [
    "これ", "それ", "この", "その", "です", "ます", "から", "まで", "として",
    "について", "には", "では", "こと", "もの", "ため", "いる", "ある",
  ],
  ko: [
    "이", "그", "저", "것", "수", "있다", "합니다", "에서", "으로", "하고",
    "그리고", "하지만", "대한", "위해", "있는", "없는", "입니다",
  ],
  "zh-CN": [
    "的", "了", "在", "是", "和", "与", "对", "这", "那", "有", "为", "从",
    "我们", "你们", "他们", "一个", "可以", "进行", "以及", "但是",
  ],
  ar: [
    "في", "من", "على", "إلى", "عن", "هذا", "هذه", "هو", "هي", "التي",
    "الذي", "مع", "كان", "كانت", "أن", "لا", "ما", "كما", "بين", "بعد",
  ],
  th: [
    "ที่", "และ", "ใน", "ของ", "เป็น", "มี", "ได้", "ให้", "จาก", "กับ", "ว่า",
    "ไม่", "นี้", "นั้น", "เพื่อ", "โดย", "หรือ", "เรา", "คุณ", "การ",
  ],
};

const LATIN_LANGUAGES = ["en", "fr", "de", "es", "it", "pt", "vi"] as const;

const TRADITIONAL_ONLY_CHARS = new Set(
  Array.from(
    "這為說時會來國們經對開關點學體發與從進過還後機業實動當頭問見長應義無間書記電總結話產圖題場讓認區網組員類氣廣報導變數處現術環節選購覽際軟資檔畫設計測試顯譯語瀏視錯誤載尋歷專門傳統維護權證據條規則標準確議論評價質優勢態響聯繫號碼鍵盤頁籤錄訊儲續斷僅雖卻並樣種該給覺聽讀寫講談聲樂歡謝請幫辦務館廠鐵銀錢幣費稅賣買貨運輸遠離邊飛鳥魚龍馬車東華臺灣歲舊齊雙單獨衆眾兩萬億筆紙習練驗識藝醫藥農漁軍戰勝敗競爭賽獎勵譽責嚴肅緊難簡複雜亂穩衛療養營銷創築構裝備觸隱刪補擴縮壓釋執於個裡",
  ),
);

const SIMPLIFIED_ONLY_CHARS = new Set(
  Array.from(
    "这为说时会来国们经对开关点学体发与从进过还机业实动当头问见长应义无间书记电总结话产图题场让认区网组员类气广报导变数处现术环节选购览际软资档画设计测试显译语浏视错误载寻历专门传统维护权证据条规则标确议论评价质优势态响联号码键盘页签录讯储续断仅虽却样种该给觉听读写讲谈声乐欢谢请帮办务馆厂铁银钱币费税买卖货运输远离边飞鸟鱼龙马车东华湾岁旧齐双单独众两万亿笔纸习练验识艺医药农渔军战胜败竞争赛奖励誉责严肃紧难简复杂乱稳卫疗养营销创筑构装备触隐删补扩缩压释执个",
  ),
);

interface ScriptCounts {
  latin: number;
  han: number;
  kana: number;
  hangul: number;
  cyrillic: number;
  arabic: number;
  thai: number;
}

/** Strip URLs, emails, and Markdown link targets before language detection. */
export function stripNoiseForDetection(text: string): string {
  return text
    .replace(/\]\([^)\s]+\)/g, "]")
    .replace(/https?:\/\/\S+/gi, " ")
    .replace(/\bwww\.\S+/gi, " ")
    .replace(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g, " ");
}

function countScripts(text: string): ScriptCounts {
  const counts: ScriptCounts = {
    latin: 0,
    han: 0,
    kana: 0,
    hangul: 0,
    cyrillic: 0,
    arabic: 0,
    thai: 0,
  };
  for (const character of text) {
    if (/\p{Script=Hiragana}|\p{Script=Katakana}/u.test(character)) counts.kana += 1;
    else if (/\p{Script=Hangul}/u.test(character)) counts.hangul += 1;
    else if (/\p{Script=Han}/u.test(character)) counts.han += 1;
    else if (/\p{Script=Cyrillic}/u.test(character)) counts.cyrillic += 1;
    else if (/\p{Script=Arabic}/u.test(character)) counts.arabic += 1;
    else if (/\p{Script=Thai}/u.test(character)) counts.thai += 1;
    else if (/\p{Script=Latin}/u.test(character)) counts.latin += 1;
  }
  return counts;
}

function detectChineseVariant(text: string): "zh-CN" | "zh-TW" {
  let tradCount = 0;
  let simpCount = 0;
  for (const ch of text) {
    if (TRADITIONAL_ONLY_CHARS.has(ch)) tradCount += 1;
    else if (SIMPLIFIED_ONLY_CHARS.has(ch)) simpCount += 1;
  }
  return tradCount > simpCount ? "zh-TW" : "zh-CN";
}

function countStopwords(text: string, language: DetectableLanguage): number {
  const lower = text.toLocaleLowerCase();
  if (["zh-CN", "ja", "ko", "th"].includes(language)) {
    return STOPWORDS[language].reduce(
      (score, word) => score + (lower.includes(word) ? 1 : 0),
      0,
    );
  }
  const words = lower.match(/[\p{L}\p{M}]+/gu) ?? [];
  const stopwords = new Set(STOPWORDS[language]);
  return words.reduce((score, word) => score + (stopwords.has(word) ? 1 : 0), 0);
}

function scriptLanguage(
  text: string,
  counts: ScriptCounts,
  total: number,
): LangCode | null {
  if (counts.kana >= 1 && counts.kana / total >= 0.03) return "ja";
  if (counts.hangul / total >= 0.2) return "ko";
  if (counts.han / total >= 0.35) return detectChineseVariant(text);
  if (counts.cyrillic / total >= 0.45) return "ru";
  if (counts.arabic / total >= 0.45) return "ar";
  if (counts.thai / total >= 0.45) return "th";
  return null;
}

function detectLatinStopwords(text: string): LangCode {
  const scores = LATIN_LANGUAGES.map((language) => ({
    language,
    score: countStopwords(text, language),
  })).sort((left, right) => right.score - left.score);
  const best = scores[0];
  const next = scores[1];
  if (!best || best.score < 2 || best.score === next?.score) return "auto";
  return best.language;
}

/** Detect the supported source languages without sending page text off-device. */
export function detectTextLanguage(text: string): LangCode {
  const cleaned = stripNoiseForDetection(text);
  const counts = countScripts(cleaned);
  const total = Object.values(counts).reduce((sum, count) => sum + count, 0);
  if (total < 2) return "auto";

  const scripted = scriptLanguage(cleaned, counts, total);
  if (scripted) return scripted;
  if (counts.latin / total < 0.6) return "auto";

  return detectLatinStopwords(cleaned);
}

interface ChromeLanguageDetectorInstance {
  detect(
    input: string,
  ): Promise<Array<{ detectedLanguage: string; confidence: number }>>;
}

interface ChromeLanguageDetectorStatic {
  availability?: () => Promise<string>;
  create?: () => Promise<ChromeLanguageDetectorInstance>;
}

const ENHANCED_DETECT_TIMEOUT_MS = 1_000;

function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), timeoutMs);
  });
  return Promise.race([promise, timeout]).finally(() => {
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
    }
  });
}

let cachedDetectorApi: ChromeLanguageDetectorStatic | undefined;
let cachedDetectorPromise:
  | Promise<ChromeLanguageDetectorInstance | null>
  | undefined;

async function getBuiltInLanguageDetector(): Promise<ChromeLanguageDetectorInstance | null> {
  const api = (
    globalThis as unknown as {
      LanguageDetector?: ChromeLanguageDetectorStatic;
    }
  ).LanguageDetector;
  if (!api || typeof api.create !== "function") return null;

  if (api !== cachedDetectorApi) {
    cachedDetectorApi = api;
    cachedDetectorPromise = (async () => {
      try {
        if (typeof api.availability === "function") {
          const status = await withTimeout(
            api.availability(),
            ENHANCED_DETECT_TIMEOUT_MS,
          );
          if (status !== "available" && status !== "readily") {
            return null;
          }
        }
        return await withTimeout(api.create!(), ENHANCED_DETECT_TIMEOUT_MS);
      } catch {
        return null;
      }
    })();
  }
  return (await cachedDetectorPromise) ?? null;
}

async function sendDetectLanguageToBackground(
  text: string,
): Promise<{ lang?: string; reliable?: boolean } | null> {
  const rt = globalThis as unknown as {
    browser?: {
      runtime?: {
        sendMessage?: (msg: unknown) => Promise<unknown>;
      };
    };
    chrome?: {
      runtime?: {
        lastError?: unknown;
        sendMessage?: (
          msg: unknown,
          callback?: (response: unknown) => void,
        ) => Promise<unknown> | void;
      };
    };
  };
  const message = { type: "detectLanguage", text };
  try {
    if (typeof rt.browser?.runtime?.sendMessage === "function") {
      const res = await withTimeout(
        Promise.resolve(rt.browser.runtime.sendMessage(message)),
        ENHANCED_DETECT_TIMEOUT_MS,
      );
      return (res as { lang?: string; reliable?: boolean }) ?? null;
    }
    if (typeof rt.chrome?.runtime?.sendMessage === "function") {
      const request = new Promise<{ lang?: string; reliable?: boolean } | null>(
        (resolve) => {
          let settled = false;
          const finish = (value: unknown): void => {
            if (settled) return;
            settled = true;
            resolve((value as { lang?: string; reliable?: boolean }) ?? null);
          };
          try {
            const maybePromise = rt.chrome!.runtime!.sendMessage!(
              message,
              (response) => {
                if (rt.chrome?.runtime?.lastError) {
                  finish(null);
                  return;
                }
                finish(response);
              },
            );
            if (
              maybePromise &&
              typeof (maybePromise as Promise<unknown>).then === "function"
            ) {
              void (maybePromise as Promise<unknown>).then(finish, () =>
                finish(null),
              );
            }
          } catch {
            finish(null);
          }
        },
      );
      return await withTimeout(request, ENHANCED_DETECT_TIMEOUT_MS);
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * Enhanced async language detector:
 * 1. Fast local script + zh-CN/zh-TW check (instant for non-Latin scripts),
 * 2. Chrome built-in `LanguageDetector` API when available,
 * 3. Background `detectLanguage` (`chrome.i18n.detectLanguage` CLD3),
 * 4. Local stopword fallback.
 */
export async function detectLanguageEnhanced(text: string): Promise<LangCode> {
  const cleaned = stripNoiseForDetection(text).trim();
  const counts = countScripts(cleaned);
  const total = Object.values(counts).reduce((sum, count) => sum + count, 0);
  if (total < 2) return "auto";

  const scripted = scriptLanguage(cleaned, counts, total);
  if (scripted) return scripted;

  const sample = cleaned.slice(0, 1000);

  if ("LanguageDetector" in globalThis) {
    try {
      const detector = await getBuiltInLanguageDetector();
      if (detector) {
        const results = await withTimeout(
          detector.detect(sample),
          ENHANCED_DETECT_TIMEOUT_MS,
        );
        const top = results?.[0];
        if (top && top.confidence >= 0.5) {
          const normalized = normalizeLang(top.detectedLanguage);
          if (normalized !== "auto") return normalized;
        }
      }
    } catch {
      // Fall through to background CLD3 / local stopwords.
    }
  }

  const bgResult = await sendDetectLanguageToBackground(sample);
  if (bgResult?.reliable && bgResult.lang) {
    const normalized = normalizeLang(bgResult.lang);
    if (normalized !== "auto") return normalized;
  }

  if (counts.latin / total < 0.6) return "auto";
  return detectLatinStopwords(cleaned);
}

const IGNORED_SAMPLE_TAGS = new Set([
  "SCRIPT",
  "STYLE",
  "NOSCRIPT",
  "TEMPLATE",
  "SVG",
]);
const PAGE_SAMPLE_MIN_CHARS = 80;

function extractVisibleText(root: Element | null, limit: number): string {
  if (!root || limit <= 0) return "";
  const chunks: string[] = [];
  let length = 0;

  const visit = (node: Node): void => {
    if (length >= limit) return;
    if (node.nodeType === 3) {
      const value = (node.nodeValue ?? "").replace(/\s+/g, " ").trim();
      if (!value) return;
      const remaining = limit - length;
      const piece = value.length > remaining ? value.slice(0, remaining) : value;
      chunks.push(piece);
      length += piece.length + 1;
      return;
    }
    if (node.nodeType !== 1) return;
    const element = node as Element;
    const imtAttr = element.getAttribute("data-imt");
    if (
      IGNORED_SAMPLE_TAGS.has(element.tagName) ||
      element.hasAttribute("hidden") ||
      element.getAttribute("aria-hidden") === "true" ||
      (imtAttr !== null && imtAttr !== "source") ||
      element.hasAttribute("data-byok") ||
      element.hasAttribute("data-byok-spinner")
    ) {
      return;
    }
    if (element instanceof HTMLElement) {
      const inline = element.style;
      if (
        inline.display === "none" ||
        inline.visibility === "hidden" ||
        inline.visibility === "collapse" ||
        inline.opacity === "0" ||
        inline.contentVisibility === "hidden"
      ) {
        return;
      }
      try {
        const computed = element.ownerDocument.defaultView?.getComputedStyle(element);
        if (
          computed &&
          (computed.display === "none" ||
            computed.visibility === "hidden" ||
            computed.visibility === "collapse" ||
            computed.opacity === "0" ||
            computed.contentVisibility === "hidden")
        ) {
          return;
        }
      } catch {
        // Detached jsdom nodes may not have a usable Window.
      }
    }
    for (const child of element.childNodes) {
      visit(child);
      if (length >= limit) return;
    }
  };

  visit(root);
  return chunks.join(" ").trim().slice(0, limit);
}

function isElementHiddenForSampling(element: Element): boolean {
  if (
    IGNORED_SAMPLE_TAGS.has(element.tagName) ||
    element.hasAttribute("hidden") ||
    element.getAttribute("aria-hidden") === "true"
  ) {
    return true;
  }
  if (element instanceof HTMLElement) {
    const inline = element.style;
    if (
      inline.display === "none" ||
      inline.visibility === "hidden" ||
      inline.visibility === "collapse" ||
      inline.opacity === "0" ||
      inline.contentVisibility === "hidden"
    ) {
      return true;
    }
    try {
      const computed =
        element.ownerDocument.defaultView?.getComputedStyle(element);
      if (
        computed &&
        (computed.display === "none" ||
          computed.visibility === "hidden" ||
          computed.visibility === "collapse" ||
          computed.opacity === "0" ||
          computed.contentVisibility === "hidden")
      ) {
        return true;
      }
    } catch {
      // Detached jsdom nodes may not have a usable Window.
    }
  }
  return false;
}

function isLandmarkOrAncestorHidden(landmark: Element): boolean {
  let current: Element | null = landmark;
  while (current && current !== landmark.ownerDocument.documentElement) {
    if (isElementHiddenForSampling(current)) return true;
    current = current.parentElement;
  }
  return false;
}

function extractPrimaryLandmarkSample(doc: Document, sampleLimit: number): string {
  const landmarks = doc.querySelectorAll("main, article, [role='main']");
  let bestShort = "";
  for (const landmark of Array.from(landmarks)) {
    if (isLandmarkOrAncestorHidden(landmark)) continue;
    const sample = extractVisibleText(landmark, sampleLimit);
    if (sample.length >= PAGE_SAMPLE_MIN_CHARS) return sample;
    if (sample.length > bestShort.length) bestShort = sample;
  }
  return bestShort;
}

/**
 * Detect page language without blindly short-circuiting on `<html lang>`
 * when substantial visible main/article/body text (>= 80 chars) clearly
 * detects as a different language (e.g. Chinese UI browsing English/Japanese
 * feeds on X, Reddit, GitHub, or Pixiv).
 */
export function detectPageLanguage(doc: Document, sampleLimit = 4000): LangCode {
  const declared = normalizeLang(doc.documentElement.lang);
  const primarySample = extractPrimaryLandmarkSample(doc, sampleLimit);
  if (primarySample.length >= PAGE_SAMPLE_MIN_CHARS) {
    const primaryDetected = detectTextLanguage(primarySample);
    if (primaryDetected !== "auto") return primaryDetected;
  }

  const bodySample = extractVisibleText(doc.body, sampleLimit);
  if (bodySample.length >= PAGE_SAMPLE_MIN_CHARS) {
    const bodyDetected = detectTextLanguage(bodySample);
    if (bodyDetected !== "auto") return bodyDetected;
  }

  if (declared !== "auto") return declared;
  return detectTextLanguage(primarySample || bodySample);
}

/** Async enhanced page-level language detection for controller startup & state reporting. */
export async function detectPageLanguageEnhanced(
  doc: Document,
  sampleLimit = 4000,
): Promise<LangCode> {
  const declared = normalizeLang(doc.documentElement.lang);
  const primarySample = extractPrimaryLandmarkSample(doc, sampleLimit);
  if (primarySample.length >= PAGE_SAMPLE_MIN_CHARS) {
    const primaryDetected = await detectLanguageEnhanced(primarySample);
    if (primaryDetected !== "auto") return primaryDetected;
  }

  const bodySample = extractVisibleText(doc.body, sampleLimit);
  if (bodySample.length >= PAGE_SAMPLE_MIN_CHARS) {
    const bodyDetected = await detectLanguageEnhanced(bodySample);
    if (bodyDetected !== "auto") return bodyDetected;
  }

  if (declared !== "auto") return declared;
  const fallbackSample = primarySample || bodySample;
  return fallbackSample ? detectLanguageEnhanced(fallbackSample) : "auto";
}

const STRONG_CHINESE_PROSE_RE =
  /[的了吗呢吧啊哦呀这那们请您咱啥嘛沒這們請]/u;

export interface TargetLanguageCheckContext {
  sourceLanguage?: LangCode;
  pageLanguage?: LangCode;
}

/** Decide whether a paragraph already uses the configured target language. */
export function isParagraphTargetLanguage(
  text: string,
  target: LangCode,
  configuredPairs: readonly TranslationLanguagePair[] = [],
  context?: TargetLanguageCheckContext,
): boolean {
  const detected = detectTextLanguage(text);
  if (detected === "auto" || !isSameLang(detected, target, configuredPairs)) {
    return false;
  }
  const isChineseTarget =
    target === "zh-CN" ||
    target === "zh-TW" ||
    isSameLang(detected, "zh-CN", configuredPairs);
  if (isChineseTarget) {
    const cleaned = stripNoiseForDetection(text);
    const counts = countScripts(cleaned);
    const isHanOnlyWithoutKana =
      counts.han > 0 && counts.kana === 0 && counts.hangul === 0;
    if (isHanOnlyWithoutKana) {
      if (context?.sourceLanguage === "ja") {
        return false;
      }
      if (
        context?.sourceLanguage !== "zh-CN" &&
        context?.sourceLanguage !== "zh-TW" &&
        context?.pageLanguage === "ja" &&
        counts.han <= 16 &&
        !STRONG_CHINESE_PROSE_RE.test(cleaned)
      ) {
        return false;
      }
    }
  }
  return true;
}
