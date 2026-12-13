import type { GlossaryEntry, TranslationContext } from "../../shared/types";

function firstWords(text: string, limit: number): string {
  const normalized = text.replace(/\s+/g, " ").trim();
  if (!normalized || limit <= 0) return "";

  if (typeof Intl.Segmenter === "function") {
    const segmenter = new Intl.Segmenter(undefined, { granularity: "word" });
    const segments = [...segmenter.segment(normalized)];
    let words = 0;
    let end = 0;
    for (const segment of segments) {
      end = segment.index + segment.segment.length;
      if (segment.isWordLike && ++words >= limit) break;
    }
    return normalized.slice(0, end).trim();
  }

  return normalized.split(" ").slice(0, limit).join(" ");
}

/** Build stable prompt context from title and the first N source words. */
export function buildPageContext(
  doc: Document,
  sourceTexts: readonly string[],
  wordLimit = 80,
): TranslationContext {
  const title = doc.title.trim();
  const summary = firstWords(sourceTexts.join(" "), wordLimit);
  return {
    ...(title ? { title } : {}),
    ...(summary ? { summary } : {}),
  };
}

const ASCII_SHORT_TERM_RE = /^[A-Za-z0-9][A-Za-z0-9._+-]{0,3}$/;

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function termAppearsInCorpus(term: string, corpus: string): boolean {
  const trimmed = term.trim();
  if (!trimmed || !corpus) return false;
  if (ASCII_SHORT_TERM_RE.test(trimmed)) {
    const pattern = new RegExp(
      `(?<![A-Za-z0-9])${escapeRegExp(trimmed)}(?![A-Za-z0-9])`,
      "i",
    );
    return pattern.test(corpus);
  }
  return corpus.toLowerCase().includes(trimmed.toLowerCase());
}

/** Filter a glossary down to entries whose source key actually appears in the supplied texts. */
export function filterGlossaryForTexts(
  glossary: readonly GlossaryEntry[] | undefined,
  texts: readonly string[],
): GlossaryEntry[] {
  if (!glossary?.length || !texts.length) return [];
  const haystack = texts.join("\n");
  const matched: GlossaryEntry[] = [];
  const seen = new Set<string>();
  for (const entry of glossary) {
    const key = entry.k.trim();
    if (!key) continue;
    const lower = key.toLowerCase();
    if (seen.has(lower)) continue;
    if (termAppearsInCorpus(key, haystack)) {
      seen.add(lower);
      matched.push(entry);
    }
  }
  return matched;
}

/**
 * Merge newly extracted dynamic glossary terms into the page term table with dual-side
 * evidence verification (source appears in batchInputs, target appears in batchOutputs,
 * source !== target, not already in staticGlossary or existing terms, capped at maxTerms).
 */
export function mergeDynamicTerms(
  existing: readonly GlossaryEntry[],
  incoming: readonly GlossaryEntry[],
  batchInputs: readonly string[],
  batchOutputs: readonly string[],
  staticGlossary: readonly GlossaryEntry[] = [],
  maxTerms = 200,
): GlossaryEntry[] {
  const cap = Math.max(0, Math.floor(maxTerms));
  const merged = existing.slice(0, cap);
  if (!incoming.length || merged.length >= cap) return merged;
  if (!batchInputs.length || !batchOutputs.length) return merged;

  const inputCorpus = batchInputs.join("\n");
  const outputCorpus = batchOutputs.join("\n");
  const knownKeys = new Set<string>();
  for (const entry of staticGlossary) {
    const key = entry.k.trim().toLowerCase();
    if (key) knownKeys.add(key);
  }
  for (const entry of merged) {
    const key = entry.k.trim().toLowerCase();
    if (key) knownKeys.add(key);
  }

  for (const candidate of incoming) {
    if (merged.length >= cap) break;
    const k = candidate.k.trim();
    const v = candidate.v.trim();
    if (k.length < 2 || k.length > 80 || v.length < 1 || v.length > 80) {
      continue;
    }
    const lowerK = k.toLowerCase();
    const lowerV = v.toLowerCase();
    if (lowerK === lowerV) continue;
    if (knownKeys.has(lowerK)) continue;
    if (!termAppearsInCorpus(k, inputCorpus)) continue;
    if (!termAppearsInCorpus(v, outputCorpus)) continue;
    knownKeys.add(lowerK);
    merged.push({ k, v });
  }
  return merged;
}
