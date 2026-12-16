import { normalizeLang } from "../../../shared/lang";
import type {
  BilingualSubtitleCue,
  SubtitleCue,
} from "../../../shared/subtitle-types";
import { isParagraphTargetLanguage } from "../../extract/language";
import type { FeatureContext } from "../context";

export const MAX_CUES_PER_BATCH = 50;
export const MAX_CHARS_PER_BATCH = 4_000;
export const MAX_UNPUNCTUATED_CUES = 3;
export const MAX_UNPUNCTUATED_DURATION_SECONDS = 10;
export const MAX_UNPUNCTUATED_CHARS = 120;
export const MAX_CUE_GAP_SECONDS = 1.5;
export const MAX_CONCURRENT_TRANSLATIONS = 4;
export const DEFAULT_ROLLING_WINDOW_SECONDS = 60;
export const PLAYHEAD_LOOKBACK_SECONDS = 5;
export const PROGRESSIVE_EMIT_BATCH_SIZE = 3;
export const FAILED_CUE_COOLDOWN_MS = 15_000;
export const MAX_RETRIES_PER_CUE = 2;

const SENTENCE_END = /[.!?。！？…][\]})"'”’]*$/;
const CJK_TAIL =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}。！？，、；：」』】）]$/u;
const CJK_HEAD =
  /^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}「『【（]/u;

function joinCueTexts(texts: readonly string[]): string {
  let result = "";
  for (const raw of texts) {
    const part = raw.trim();
    if (!part) continue;
    if (!result) {
      result = part;
    } else if (CJK_TAIL.test(result) && CJK_HEAD.test(part)) {
      result += part;
    } else {
      result += ` ${part}`;
    }
  }
  return result;
}

function validCue(cue: SubtitleCue): boolean {
  return (
    Number.isFinite(cue.start) &&
    Number.isFinite(cue.end) &&
    cue.end > cue.start &&
    cue.text.trim().length > 0
  );
}

function splitLongCue(cue: SubtitleCue, maxChars: number): SubtitleCue[] {
  const text = cue.text.trim();
  if (text.length <= maxChars) return [{ ...cue, text }];
  const pieces: SubtitleCue[] = [];
  const count = Math.ceil(text.length / maxChars);
  const duration = cue.end - cue.start;
  for (let start = 0; start < text.length; start += maxChars) {
    const index = pieces.length;
    pieces.push({
      ...cue,
      id: undefined,
      start: cue.start + (duration * index) / count,
      end: cue.start + (duration * (index + 1)) / count,
      text: text.slice(start, start + maxChars),
    });
  }
  return pieces;
}

/** Join short source cues into sentence-level translation batches. */
export function batchCueSentences(
  input: readonly SubtitleCue[],
  maxCues = MAX_CUES_PER_BATCH,
  maxChars = MAX_CHARS_PER_BATCH,
): SubtitleCue[] {
  const cues = input
    .filter(validCue)
    .sort((a, b) => a.start - b.start || a.end - b.end)
    .flatMap((cue) => splitLongCue(cue, maxChars));
  const batches: SubtitleCue[] = [];
  let current: SubtitleCue[] = [];
  let chars = 0;

  const effectiveMaxCues = Math.min(maxCues, MAX_UNPUNCTUATED_CUES);
  const effectiveMaxChars = Math.min(maxChars, MAX_UNPUNCTUATED_CHARS);

  const flush = (): void => {
    if (!current.length) return;
    batches.push({
      id: current.length === 1 ? current[0].id : undefined,
      start: current[0].start,
      end: current[current.length - 1].end,
      text: joinCueTexts(current.map((cue) => cue.text)),
    });
    current = [];
    chars = 0;
  };

  // Simultaneous captions (e.g. a sign and dialogue) need independent display
  // intervals. A long caption can overlap several shorter ones, not just its neighbor.
  let latestEnd = -Infinity;
  for (const [index, cue] of cues.entries()) {
    const next = cues[index + 1];
    const overlaps = cue.start < latestEnd || (next && next.start < cue.end);
    latestEnd = Math.max(latestEnd, cue.end);
    if (overlaps) {
      flush();
      batches.push(cue);
      continue;
    }

    const trimmed = cue.text.trim();
    const prevText = current.length ? current[current.length - 1]!.text.trim() : "";
    const sepLen =
      current.length && !(CJK_TAIL.test(prevText) && CJK_HEAD.test(trimmed))
        ? 1
        : 0;
    const nextChars = chars + sepLen + trimmed.length;
    const nextDuration = current.length
      ? cue.end - current[0]!.start
      : cue.end - cue.start;
    const silenceGap = current.length
      ? cue.start - current[current.length - 1]!.end
      : 0;

    if (
      current.length &&
      (silenceGap > MAX_CUE_GAP_SECONDS ||
        current.length >= effectiveMaxCues ||
        nextChars > effectiveMaxChars ||
        nextDuration > MAX_UNPUNCTUATED_DURATION_SECONDS)
    ) {
      flush();
    }
    const addedSep =
      current.length &&
      !(CJK_TAIL.test(current[current.length - 1]!.text.trim()) && CJK_HEAD.test(trimmed))
        ? 1
        : 0;
    current.push(cue);
    chars += addedSep + trimmed.length;
    if (SENTENCE_END.test(trimmed)) flush();
  }
  flush();
  return batches;
}

const DIALOGUE_LINE_START = /^[-–—―♪♫]\s*\S/;
const SPEAKER_LABEL_START =
  /^(?:[^\s:：]{1,12}：\s*\S|[^\s:：]{1,20}(?:\s+[^\s:：]{1,20}){0,2}:\s+\S)/;

/**
 * Flatten artificial mid-sentence line breaks inside a single cue while
 * preserving intentional multi-speaker dialogue lines (e.g. `- A\n- B`).
 */
export function flattenNonDialogueCueText(text: string): string {
  if (!text.includes("\n")) return text.trim();
  const lines = text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  if (lines.length <= 1) return lines[0] ?? "";
  if (lines.some((line) => DIALOGUE_LINE_START.test(line))) {
    return lines.join("\n");
  }
  const speakerLines = lines.filter((line) => SPEAKER_LABEL_START.test(line));
  if (speakerLines.length >= 2) {
    return lines.join("\n");
  }
  return joinCueTexts(lines);
}

function normalizeSourceCues(input: readonly SubtitleCue[]): SubtitleCue[] {
  return input
    .map((cue) => ({
      ...cue,
      text: flattenNonDialogueCueText(cue.text),
    }))
    .filter(validCue);
}

function prepareCues(
  input: readonly SubtitleCue[],
  mergeCues: boolean,
): SubtitleCue[] {
  const normalized = normalizeSourceCues(input);
  if (mergeCues) {
    return batchCueSentences(normalized);
  }
  return normalized
    .sort((a, b) => a.start - b.start || a.end - b.end)
    .flatMap((cue) => splitLongCue(cue, MAX_CHARS_PER_BATCH));
}

export interface SubtitleEngineOptions {
  preTranslation?: boolean;
  mergeCues?: boolean;
  rollingWindowSeconds?: number;
  cache?: Map<string, string>;
}

function cueDedupeKey(cue: Pick<SubtitleCue, "start" | "end" | "text">): string {
  return `${Math.round(cue.start * 100)}|${Math.round(cue.end * 100)}|${cue.text.trim()}`;
}

/** Translate and cache a timed cue stream for live rendering. */
export class SubtitleEngine {
  private readonly cache: Map<string, string>;
  private readonly inFlight = new Map<string, Promise<string>>();
  private readonly skipped = new WeakSet<BilingualSubtitleCue>();
  private readonly translating = new WeakSet<BilingualSubtitleCue>();
  private readonly failedUntil = new WeakMap<BilingualSubtitleCue, number>();
  private readonly failureCount = new WeakMap<BilingualSubtitleCue, number>();
  private readonly listeners = new Set<
    (cues: readonly BilingualSubtitleCue[]) => void
  >();
  private cues: BilingualSubtitleCue[] = [];
  private rawCues: SubtitleCue[] = [];
  private generation = 0;
  private nextCueId = 1;
  private currentPlayheadSec = 0;
  private activeWorkers = 0;
  private activeRunPromise: Promise<void> | null = null;
  private completedSinceEmit = 0;
  private hasEmittedTranslation = false;
  private preTranslation: boolean;
  private mergeCues: boolean;
  private readonly rollingWindowSeconds: number;

  constructor(
    private readonly ctx: Pick<FeatureContext, "config" | "translateText">,
    options: SubtitleEngineOptions = {},
  ) {
    this.preTranslation = options.preTranslation ?? true;
    this.mergeCues = options.mergeCues ?? false;
    this.rollingWindowSeconds =
      options.rollingWindowSeconds ?? DEFAULT_ROLLING_WINDOW_SECONDS;
    this.cache = options.cache ?? new Map();
  }

  get bilingualCues(): readonly BilingualSubtitleCue[] {
    return this.cues.map((cue) => ({ ...cue }));
  }

  get isPreTranslationEnabled(): boolean {
    return this.preTranslation;
  }

  subscribe(
    listener: (cues: readonly BilingualSubtitleCue[]) => void,
  ): () => void {
    this.listeners.add(listener);
    listener(this.bilingualCues);
    return () => this.listeners.delete(listener);
  }

  async load(input: readonly SubtitleCue[]): Promise<void> {
    const generation = ++this.generation;
    this.nextCueId = 1;
    this.completedSinceEmit = 0;
    this.hasEmittedTranslation = false;
    this.rawCues = input.map((cue) => ({ ...cue }));
    this.cues = prepareCues(this.rawCues, this.mergeCues).map((cue) => ({
      ...cue,
      id: cue.id ?? `subtitle-${this.nextCueId++}`,
    }));
    this.emit();
    if (this.preTranslation) {
      await this.runWorkers(generation, true);
    }
  }

  async appendCues(input: readonly SubtitleCue[]): Promise<void> {
    if (!input.length) return;
    const generation = this.generation;
    const existingRawKeys = new Set(this.rawCues.map(cueDedupeKey));
    const existingKeys = new Set(this.cues.map(cueDedupeKey));
    const freshRaw: SubtitleCue[] = [];
    for (const cue of input) {
      const key = cueDedupeKey(cue);
      if (existingRawKeys.has(key) || existingKeys.has(key)) continue;
      const normalizedText = flattenNonDialogueCueText(cue.text);
      const nearDuplicateRaw =
        this.rawCues.some(
          (existing) =>
            flattenNonDialogueCueText(existing.text) === normalizedText &&
            Math.abs(existing.start - cue.start) <= 0.05,
        ) ||
        freshRaw.some(
          (existing) =>
            flattenNonDialogueCueText(existing.text) === normalizedText &&
            Math.abs(existing.start - cue.start) <= 0.05,
        );
      if (nearDuplicateRaw) continue;
      existingRawKeys.add(key);
      freshRaw.push(cue);
    }
    if (!freshRaw.length) return;
    this.rawCues.push(...freshRaw.map((cue) => ({ ...cue })));

    // HLS segments can repeat the last cue. Remove it before it can become
    // part of a new sentence, and still check the prepared cues below.
    const incoming = prepareCues(freshRaw, this.mergeCues);
    const added: BilingualSubtitleCue[] = [];
    for (const cue of incoming) {
      const key = cueDedupeKey(cue);
      if (existingKeys.has(key)) continue;
      const trimmedText = cue.text.trim();
      const nearDuplicate = this.cues.some(
        (existing) =>
          existing.text.trim() === trimmedText &&
          Math.abs(existing.start - cue.start) <= 0.05,
      );
      if (nearDuplicate) continue;
      existingKeys.add(key);
      added.push({
        ...cue,
        id: cue.id ?? `subtitle-${this.nextCueId++}`,
      });
    }
    if (!added.length) return;

    this.cues.push(...added);
    this.cues.sort((a, b) => a.start - b.start || a.end - b.end);
    this.emit();
    await this.runWorkers(generation, this.preTranslation);
  }

  async setPreTranslation(enabled: boolean): Promise<void> {
    this.preTranslation = enabled;
    if (enabled) {
      await this.runWorkers(this.generation, true);
    }
  }

  async setMergeCues(enabled: boolean): Promise<void> {
    if (this.mergeCues === enabled) return;
    this.mergeCues = enabled;
    if (this.rawCues.length) {
      await this.load(this.rawCues);
      if (!this.preTranslation) {
        await this.updateCurrentTime(this.currentPlayheadSec);
      }
    }
  }

  async updateCurrentTime(currentTime: number): Promise<void> {
    if (Number.isFinite(currentTime)) {
      this.currentPlayheadSec = Math.max(0, currentTime);
    }
    if (this.preTranslation) {
      if (this.activeWorkers === 0) {
        await this.runWorkers(this.generation, true);
      }
      return;
    }
    await this.runWorkers(this.generation, false);
  }

  dispose(): void {
    this.generation += 1;
    this.completedSinceEmit = 0;
    this.hasEmittedTranslation = false;
    this.listeners.clear();
    this.cues = [];
    this.rawCues = [];
  }

  activeCue(currentTime: number): BilingualSubtitleCue | undefined {
    const cue = this.cues.find(
      (item) => item.start <= currentTime && currentTime < item.end,
    );
    return cue ? { ...cue } : undefined;
  }

  private shouldSkipTranslation(text: string): boolean {
    const to = normalizeLang(this.ctx.config.targetLanguage);
    if (to === "auto") return true;
    return isParagraphTargetLanguage(
      text,
      to,
      this.ctx.config.translationLanguagePairs ?? [],
    );
  }

  private isEligible(
    cue: BilingualSubtitleCue | undefined,
    failedInPass?: WeakSet<BilingualSubtitleCue>,
    now = Date.now(),
  ): cue is BilingualSubtitleCue {
    if (
      cue === undefined ||
      cue.translation !== undefined ||
      this.skipped.has(cue) ||
      this.translating.has(cue)
    ) {
      return false;
    }
    if (failedInPass?.has(cue)) return false;
    if ((this.failureCount.get(cue) ?? 0) >= MAX_RETRIES_PER_CUE) return false;
    if ((this.failedUntil.get(cue) ?? 0) > now) return false;
    return true;
  }

  private pickNextIndex(
    includeOutsideWindow: boolean,
    failedInPass?: WeakSet<BilingualSubtitleCue>,
  ): number {
    const now = Date.now();
    const t = this.currentPlayheadSec;
    const windowStart = Math.max(0, t - PLAYHEAD_LOOKBACK_SECONDS);
    const windowEnd = t + this.rollingWindowSeconds;

    // 1. Prioritize cues at or immediately ahead of playhead within [t, t + rollingWindow].
    for (let i = 0; i < this.cues.length; i += 1) {
      const cue = this.cues[i];
      if (!this.isEligible(cue, failedInPass, now)) continue;
      if (cue.end >= t && cue.start <= windowEnd) return i;
    }

    // 2. Prioritize cues in the recent lookback window [t - 5s, t), closest first.
    for (let i = this.cues.length - 1; i >= 0; i -= 1) {
      const cue = this.cues[i];
      if (!this.isEligible(cue, failedInPass, now)) continue;
      if (cue.end >= windowStart && cue.end < t) return i;
    }

    if (!includeOutsideWindow) return -1;

    // 3. Backfill cues after the priority window in chronological order.
    for (let i = 0; i < this.cues.length; i += 1) {
      const cue = this.cues[i];
      if (!this.isEligible(cue, failedInPass, now)) continue;
      if (cue.start > windowEnd) return i;
    }

    // 4. Backfill earlier cues before the lookback window.
    for (let i = 0; i < this.cues.length; i += 1) {
      const cue = this.cues[i];
      if (!this.isEligible(cue, failedInPass, now)) continue;
      if (cue.end < windowStart) return i;
    }

    return -1;
  }

  private async runWorkers(
    generation: number,
    includeOutsideWindow: boolean,
  ): Promise<void> {
    if (generation !== this.generation) return;

    while (this.activeWorkers >= MAX_CONCURRENT_TRANSLATIONS) {
      if (includeOutsideWindow) return;
      if (!this.activeRunPromise) return;
      await this.activeRunPromise;
      if (generation !== this.generation) return;
    }

    const availableSlots = MAX_CONCURRENT_TRANSLATIONS - this.activeWorkers;
    if (availableSlots <= 0) return;

    const failedInPass = new WeakSet<BilingualSubtitleCue>();
    const now = Date.now();
    let eligibleCount = 0;
    for (const cue of this.cues) {
      if (this.isEligible(cue, failedInPass, now)) eligibleCount += 1;
    }
    if (eligibleCount === 0) return;

    const workerCount = Math.min(availableSlots, eligibleCount);
    const runWorker = async (): Promise<void> => {
      this.activeWorkers += 1;
      try {
        while (generation === this.generation) {
          const allowBackfill = includeOutsideWindow && this.preTranslation;
          const index = this.pickNextIndex(allowBackfill, failedInPass);
          if (index < 0) return;
          const cue = this.cues[index];
          if (!cue) return;
          if (this.shouldSkipTranslation(cue.text)) {
            this.skipped.add(cue);
            continue;
          }
          this.translating.add(cue);
          try {
            const translation = await this.translate(cue.text);
            if (generation === this.generation && this.cues.includes(cue)) {
              cue.translation = translation;
              this.completedSinceEmit += 1;
              const isNearPlayhead =
                cue.end >= this.currentPlayheadSec - 1 &&
                cue.start <= this.currentPlayheadSec + 3;
              if (
                !this.hasEmittedTranslation ||
                isNearPlayhead ||
                this.completedSinceEmit >= PROGRESSIVE_EMIT_BATCH_SIZE
              ) {
                this.hasEmittedTranslation = true;
                this.completedSinceEmit = 0;
                this.emit();
              }
            }
          } catch {
            // Back off failed cues for this pass and enforce cooldown + retry cap
            // to prevent tight retry loops while allowing bounded recovery on later windows.
            failedInPass.add(cue);
            const failures = (this.failureCount.get(cue) ?? 0) + 1;
            this.failureCount.set(cue, failures);
            this.failedUntil.set(cue, Date.now() + FAILED_CUE_COOLDOWN_MS);
          } finally {
            this.translating.delete(cue);
          }
        }
      } finally {
        this.activeWorkers -= 1;
      }
    };

    const runPromise = Promise.all(
      Array.from({ length: workerCount }, () => runWorker()),
    ).then(() => {
      if (generation === this.generation && this.completedSinceEmit > 0) {
        this.completedSinceEmit = 0;
        this.emit();
      }
    });
    this.activeRunPromise = runPromise;
    try {
      await runPromise;
    } finally {
      if (this.activeRunPromise === runPromise) {
        this.activeRunPromise = null;
      }
    }
  }

  private translate(text: string): Promise<string> {
    if (this.shouldSkipTranslation(text)) return Promise.resolve("");
    const from = this.ctx.config.sourceLanguage;
    const to = this.ctx.config.targetLanguage;
    const key = `${from}\u0000${to}\u0000${text}`;
    const cached = this.cache.get(key);
    if (cached !== undefined) return Promise.resolve(cached);
    const pending = this.inFlight.get(key);
    if (pending) return pending;

    const request = this.ctx
      .translateText(text, from, to)
      .then((translation) => {
        this.cache.set(key, translation);
        return translation;
      })
      .finally(() => this.inFlight.delete(key));
    this.inFlight.set(key, request);
    return request;
  }

  private emit(): void {
    const snapshot = this.bilingualCues;
    for (const listener of this.listeners) listener(snapshot);
  }
}
