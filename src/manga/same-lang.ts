/**
 * Local page-level target-language detector for manga OCR output.
 *
 * Prevents auto-translation from overwriting pages that are already in the
 * user's target language (e.g. Simplified/Traditional Chinese scanlations when
 * targeting Chinese, or English comics when targeting English), while staying
 * strictly conservative against false positives on Japanese (including pure-Kanji
 * captions/titles), Korean, European non-English languages, or short SFX pages.
 */

export interface SameLangTextBox {
  originalText?: unknown;
  text?: unknown;
  untranslatedFallback?: boolean;
}

const TARGET_CHINESE_RE = /^zh(?:[-_]|$)|中文|漢語|汉语/i;
const TARGET_ENGLISH_RE = /^en(?:[-_]|$)|english|英文|英语/i;

const BR_TAG_RE = /<br\s*\/?>/gi;
const NORMALIZE_IDENTITY_STRIP_RE = /[\s\p{P}\p{S}]+/gu;
const PLACEHOLDER_TEXT_RE =
  /^(?:无|無|none|null|empty|blank|n\/a|\(无.*?\)|（无.*?）|-+)$/i;

// Hiragana (3040-309F) and Japanese iteration mark 々 (3005): strict immediate veto
const JAPANESE_HIRAGANA_OR_ITER_RE = /[\u3040-\u309F\u3005]/;
// Katakana excluding ・ (30FB), ー (30FC), and ･ (FF65), including extensions & halfwidth
const JAPANESE_KATAKANA_RE =
  /[\u30A1-\u30FA\u30FD-\u30FF\u31F0-\u31FF\uFF66-\uFF9F]/g;
// Combined Japanese script regex (used for strict English veto)
const JAPANESE_SCRIPT_RE =
  /[\u3040-\u309F\u30A1-\u30FA\u30FD-\u30FF\u31F0-\u31FF\uFF66-\uFF9F\u3005]/;
// Korean Hangul syllables, Jamo, and Compatibility Jamo
const HANGUL_SCRIPT_RE = /[\uAC00-\uD7AF\u1100-\u11FF\u3130-\u318F]/;
// Non-Latin scripts that immediately disqualify English detection
const NON_LATIN_SCRIPT_RE =
  /[\u4E00-\u9FFF\p{Script=Cyrillic}\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Thai}\p{Script=Devanagari}\p{Script=Greek}]/u;

const CJK_IDEOGRAPH_RE = /[\u4E00-\u9FFF]/g;
const LATIN_WORD_3_RE = /[A-Za-z]{3,}/g;
const LATIN_CHAR_RE = /[A-Za-z]/g;
const UNICODE_LETTER_RE = /\p{L}/gu;
const UNICODE_WORD_RE = /[\p{L}]+(?:['’][\p{L}]+)*/gu;
const ASCII_ENGLISH_WORD_RE = /^[A-Za-z]{2,}(?:['’][A-Za-z]+)*$/;

/**
 * Chinese-exclusive characters (ZERO Japanese Joyo Kanji):
 * 1) Shared SC+TC colloquial/dialogue characters absent from Japanese Joyo Kanji
 * 2) Simplified-only characters whose codepoints differ from Japanese Joyo Kanji
 * 3) Traditional-only characters absent from Japanese Joyo Kanji (distinct from JP Shinjitai)
 */
const CHINESE_EXCLUSIVE_CHAR_RE =
  /[呢吧呀啦哇嘛哪怎啥咱爸奶傻笨懂扔跑踢怕猜拿喊疼找搞伙够吃喂喔这们说还让给么为个对长风飞电书认请谢买钱错难离欢妈爷师习觉现经办战伤坏烂脏疯穷饿骂捡尝骗帮护愿该须应谁吗呗时问开关东车马鸟鱼见话语读听头脸爱亲过进连远运结绝终记论试诉讲许设证评译误调谈两从传备复实卖处极标树汉灵热种紧获计讨议责质贵费资选邻钟银镜闭队阳阴阶际顺领顾预题颜饭饮馆验龙边样间门无痒妳這們沒說讓麼裡嗎媽幫撿嚐壞髒瘋癢夠臉對會來覺樣點邊應當聽歡錢兩從經發變實關總學聲與處寫讀賣氣國體畫圖數戰轉傳單滿斷絕續擔嚴團獨樂藥靈驗亂險殘寶條萬號廣裝雙歸證惡]/g;

/**
 * Simplified + Traditional Chinese multi-character dialogue/grammar phrases
 * that do not occur as normal Japanese Kanji-only captions or HUD labels.
 */
const CHINESE_COLLOQUIAL_BIGRAM_RE =
  /为什么|為什麼|干什么|幹什麼|怎麼辦|怎么办|想像中|什么|什麼|怎么|怎麼|这个|這個|那个|那個|我们|我們|你们|你們|他们|他們|她们|她們|妳們|因为|因為|但是|可是|虽然|雖然|如果|已经|已經|还是|還是|应该|應該|这样|這樣|那样|那樣|觉得|覺得|是不是|不是|有没有|有沒有|没有|沒有|真的|太好了|好了|没事|沒事|对不起|對不起|谢谢|謝謝|拜托|拜託|好吧|算了|干嘛|幹嘛|哪里|哪裡|哪裏|哪儿|哪兒|这里|這裡|這裏|那里|那裡|那裏|现在|刚才|剛才|时候|時候|东西|的话|的話|能不能|会不会|會不會|不会|不會|够了|夠了|快点|快點|終於|终于|可惡|可恶|出來|過來|起來|下去|出去|進去|到底|都在|太多|我的|你的|妳的|他的|她的|它的|咱的/g;

const CHINESE_PARTICLE_RE =
  /[的了吗嗎呢吧啊呀啦哇嘛呗唄哦喔嗯把被给給让讓没沒还還这這那们們谁誰怎哪]/g;

const ENGLISH_STOPWORDS = new Set([
  "the",
  "and",
  "that",
  "have",
  "for",
  "not",
  "with",
  "you",
  "this",
  "from",
  "they",
  "what",
  "just",
  "your",
  "here",
  "there",
  "don't",
  "can't",
  "won't",
  "i'm",
  "it's",
  "didn't",
  "doesn't",
  "isn't",
  "aren't",
  "would",
  "could",
  "should",
  "about",
  "because",
  "really",
  "think",
  "know",
  "right",
  "going",
  "want",
]);

function normalizeBoxField(val: unknown): string {
  if (typeof val !== "string") return "";
  return val.replace(BR_TAG_RE, " ").trim();
}

function normalizeForIdentity(val: unknown): string {
  if (typeof val !== "string") return "";
  return val
    .replace(BR_TAG_RE, "")
    .replace(NORMALIZE_IDENTITY_STRIP_RE, "")
    .toLowerCase();
}

export function isIdenticalNormalizedText(
  orig: unknown,
  translated: unknown,
): boolean {
  const normOrig = normalizeForIdentity(orig);
  if (!normOrig) return false;
  return normOrig === normalizeForIdentity(translated);
}

function collectPageText(boxes: ReadonlyArray<SameLangTextBox>): string {
  const parts: string[] = [];
  for (const box of boxes) {
    if (!box || typeof box !== "object" || box.untranslatedFallback) continue;
    const orig = normalizeBoxField(box.originalText);
    const fallback = normalizeBoxField(box.text);
    const raw = orig || fallback;
    if (!raw || PLACEHOLDER_TEXT_RE.test(raw)) continue;
    parts.push(raw);
  }
  return parts.join(" ");
}

function isPageChinese(text: string): boolean {
  // Strict immediate veto: Hiragana, Japanese iteration mark 々, or Korean Hangul
  if (JAPANESE_HIRAGANA_OR_ITER_RE.test(text) || HANGUL_SCRIPT_RE.test(text)) {
    return false;
  }

  const cjkChars = text.match(CJK_IDEOGRAPH_RE)?.length ?? 0;
  const latinWords = text.match(LATIN_WORD_3_RE)?.length ?? 0;
  const latinChars = text.match(LATIN_CHAR_RE)?.length ?? 0;

  if (
    latinWords >= 3 &&
    latinChars / Math.max(1, cjkChars + latinChars) >= 0.25
  ) {
    return false;
  }

  // Minimum sample size protects short titles/SFX like "女神敗北" or "第14話"
  if (cjkChars < 10) {
    return false;
  }

  const exclusiveCount = text.match(CHINESE_EXCLUSIVE_CHAR_RE)?.length ?? 0;
  const bigramHits = text.match(CHINESE_COLLOQUIAL_BIGRAM_RE)?.length ?? 0;
  const particleCount = text.match(CHINESE_PARTICLE_RE)?.length ?? 0;
  const katakanaCount = text.match(JAPANESE_KATAKANA_RE)?.length ?? 0;

  if (katakanaCount > 0) {
    // Allow tiny uncleaned Katakana SFX (e.g. サァァァァ / ドキッ) on strongly Chinese scanlation pages
    return (
      cjkChars >= 20 &&
      (exclusiveCount >= 5 || bigramHits >= 3) &&
      katakanaCount <= 8 &&
      katakanaCount / cjkChars < 0.12
    );
  }

  return (
    exclusiveCount >= 3 ||
    bigramHits >= 2 ||
    (exclusiveCount >= 2 && bigramHits >= 1) ||
    (exclusiveCount >= 1 && particleCount >= 4)
  );
}

function isPageEnglish(text: string): boolean {
  // Reject any CJK, Kana/々, Hangul, Cyrillic, Arabic, Hebrew, Thai, Devanagari, or Greek
  if (
    JAPANESE_SCRIPT_RE.test(text) ||
    HANGUL_SCRIPT_RE.test(text) ||
    NON_LATIN_SCRIPT_RE.test(text)
  ) {
    return false;
  }

  const allLetters = text.match(UNICODE_LETTER_RE) ?? [];
  if (allLetters.length === 0) {
    return false;
  }

  let nonAsciiLetters = 0;
  for (const ch of allLetters) {
    if (ch.charCodeAt(0) > 0x7f) {
      nonAsciiLetters++;
    }
  }
  if (
    nonAsciiLetters >= 2 ||
    nonAsciiLetters / Math.max(1, allLetters.length) >= 0.05
  ) {
    return false;
  }

  const tokens = text.match(UNICODE_WORD_RE) ?? [];
  let asciiWordCount = 0;
  const distinctStopwords = new Set<string>();

  for (const token of tokens) {
    if (ASCII_ENGLISH_WORD_RE.test(token)) {
      asciiWordCount++;
    }
    const norm = token.toLowerCase().replace(/’/g, "'");
    if (ENGLISH_STOPWORDS.has(norm)) {
      distinctStopwords.add(norm);
    }
  }

  return asciiWordCount >= 6 && distinctStopwords.size >= 3;
}

export function isPageAlreadyTargetLanguage(
  boxes: ReadonlyArray<SameLangTextBox>,
  targetLang: string,
): boolean {
  if (!Array.isArray(boxes) || boxes.length === 0) {
    return false;
  }
  // Conservative guard: if VLM omitted `|||` on any box, originalText may hold target-language text
  if (
    boxes.some(
      (box) => Boolean(box && typeof box === "object" && box.untranslatedFallback),
    )
  ) {
    return false;
  }

  const normalizedTarget = String(targetLang || "").trim();
  if (!normalizedTarget) {
    return false;
  }

  const isZhTarget = TARGET_CHINESE_RE.test(normalizedTarget);
  const isEnTarget = !isZhTarget && TARGET_ENGLISH_RE.test(normalizedTarget);
  if (!isZhTarget && !isEnTarget) {
    return false;
  }

  const text = collectPageText(boxes);
  if (!text) {
    return false;
  }

  if (isZhTarget) {
    return isPageChinese(text);
  }
  return isPageEnglish(text);
}
