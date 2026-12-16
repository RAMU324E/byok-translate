import type {
  BilingualSubtitleCue,
  SubtitleCue,
  SubtitleNetworkFormat,
} from "../../../shared/subtitle-types";
import { parseAss } from "./ass";

const TIMING_SEPARATOR = /\s+-->\s+/;
const STORYBOARD_CUE_RE = /\.(?:jpe?g|png|webp|gif)(?:[?#]|$)|#xywh=/i;
const VTT_TIMESTAMP_TAG_RE = /<\d{1,2}:\d{2}(?:[:.]\d{2,3})?(?:\.\d{1,3})?>/g;
const BR_TAG_RE = /<br\s*\/?>/gi;
const KNOWN_CUE_TAG_RE =
  /<\/?(?:c|i|b|u|v|s|lang|ruby|rt|rb|rp|font|span|div|p|tt|em|strong|small|mark|sup|sub|style)(?:[\s.\/][^<>]*)?>/gi;
const KNOWN_CAPTION_NS_TAG_RE =
  /<\/?(?:tt|tts|ttp|ebutts|ebuttm):[a-zA-Z][a-zA-Z0-9._-]*(?:[\s\/][^<>]*)?>/gi;
const ATTR_TAG_RE =
  /<[a-zA-Z][a-zA-Z0-9._:-]*\s+[a-zA-Z_:][a-zA-Z0-9._:-]*\s*=\s*[^<>]*\/?>/g;
const PAIRED_CUSTOM_TAG_RE =
  /<([a-zA-Z][a-zA-Z0-9]*-[a-zA-Z0-9._-]*)>([\s\S]*?)<\/\1\s*>/g;
const CLOSING_TAG_RE = /<\/[a-zA-Z][a-zA-Z0-9._:-]*\s*>/g;
const ASS_OVERRIDE_TAG_RE = /\{\\[^}]*\}/g;
const HTML_ENTITY_RE =
  /&(?:amp|lt|gt|quot|apos|nbsp|#\d+|#x[\da-f]+);/gi;
const HTML_ENTITIES: Readonly<Record<string, string>> = {
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&apos;": "'",
  "&nbsp;": " ",
};

function normalizeLines(value: string): string {
  return value.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
}

function decodeHtmlEntities(value: string): string {
  return value.replace(HTML_ENTITY_RE, (entity) => {
    const lower = entity.toLowerCase();
    const named = HTML_ENTITIES[lower];
    if (named !== undefined) return named;
    if (lower.startsWith("&#x")) {
      const cp = Number.parseInt(lower.slice(3, -1), 16);
      if (Number.isInteger(cp) && cp >= 0x20 && cp <= 0x10ffff) {
        return cp === 0xa0 ? " " : String.fromCodePoint(cp);
      }
      return entity;
    }
    if (lower.startsWith("&#")) {
      const cp = Number.parseInt(lower.slice(2, -1), 10);
      if (Number.isInteger(cp) && cp >= 0x20 && cp <= 0x10ffff) {
        return cp === 0xa0 ? " " : String.fromCodePoint(cp);
      }
      return entity;
    }
    return entity;
  });
}

function stripSubtitleMarkup(value: string): string {
  return value
    .replace(BR_TAG_RE, "\n")
    .replace(VTT_TIMESTAMP_TAG_RE, "")
    .replace(KNOWN_CUE_TAG_RE, "")
    .replace(KNOWN_CAPTION_NS_TAG_RE, "")
    .replace(ATTR_TAG_RE, "")
    .replace(PAIRED_CUSTOM_TAG_RE, "$2")
    .replace(CLOSING_TAG_RE, "")
    .replace(ASS_OVERRIDE_TAG_RE, "");
}

/** Strip inline WebVTT/HTML/vendor/ASS cue markup tags and decode HTML entities safely. */
export function cleanSubtitleText(value: string): string {
  let cleaned = stripSubtitleMarkup(normalizeLines(value));
  if (cleaned.includes("&")) {
    cleaned = decodeHtmlEntities(cleaned);
    // Second pass strips tags that arrived HTML-escaped (e.g. &lt;font ...&gt;, &lt;X-word-ms ...&gt;).
    if (cleaned.includes("<") || cleaned.includes("{\\")) {
      cleaned = stripSubtitleMarkup(cleaned);
    }
  }
  return cleaned
    .split("\n")
    .map((line) => line.replace(/[ \t]+/g, " ").trim())
    .filter((line) => line.length > 0)
    .join("\n");
}

/** Parse WebVTT, SRT, and TTML clock values into seconds. */
export function parseTimestamp(
  value: string,
  frameRate = 30,
  tickRate = 10_000_000,
): number | null {
  const input = value.trim();
  const safeFrameRate =
    Number.isFinite(frameRate) && frameRate > 0 ? frameRate : 30;
  const safeTickRate =
    Number.isFinite(tickRate) && tickRate > 0 ? tickRate : 10_000_000;
  const offset = /^(-?\d+(?:\.\d+)?)(h|m|s|ms|f|t)$/.exec(input);
  if (offset) {
    const amount = Number(offset[1]);
    const factor =
      offset[2] === "h"
        ? 3600
        : offset[2] === "m"
          ? 60
          : offset[2] === "ms"
            ? 0.001
            : offset[2] === "f"
              ? 1 / safeFrameRate
              : offset[2] === "t"
                ? 1 / safeTickRate
                : 1;
    return amount * factor;
  }

  const clock = /^(?:(\d+):)?(\d{1,2}):(\d{2})(?:[.,](\d{1,3}))?$/.exec(input);
  if (clock) {
    const hours = Number(clock[1] ?? 0);
    const minutes = Number(clock[2]);
    const seconds = Number(clock[3]);
    const milliseconds = Number((clock[4] ?? "0").padEnd(3, "0"));
    return hours * 3600 + minutes * 60 + seconds + milliseconds / 1000;
  }

  const frameClock = /^(\d+):(\d{2}):(\d{2}):(\d{2})$/.exec(input);
  if (frameClock) {
    return (
      Number(frameClock[1]) * 3600 +
      Number(frameClock[2]) * 60 +
      Number(frameClock[3]) +
      Number(frameClock[4]) / safeFrameRate
    );
  }
  return null;
}

function parseCueBlocks(input: string, format: "srt" | "vtt"): SubtitleCue[] {
  const blocks = normalizeLines(input).split(/\n{2,}/);
  const cues: SubtitleCue[] = [];

  for (const block of blocks) {
    const lines = block.split("\n");
    if (!lines.length || /^WEBVTT(?:\s|$)/.test(lines[0])) continue;
    if (/^(NOTE|STYLE|REGION)(?:\s|$)/.test(lines[0])) continue;

    const timingIndex = lines.findIndex((line) => TIMING_SEPARATOR.test(line));
    if (timingIndex < 0) continue;
    const [rawStart, rawEndAndSettings] = lines[timingIndex].split(
      TIMING_SEPARATOR,
      2,
    );
    const endMatch = /^(\S+)(?:\s+(.*))?$/.exec(rawEndAndSettings ?? "");
    const start = parseTimestamp(rawStart ?? "");
    const end = parseTimestamp(endMatch?.[1] ?? "");
    if (start === null || end === null || end <= start) continue;

    const id = timingIndex > 0 ? lines[timingIndex - 1].trim() : undefined;
    const text = cleanSubtitleText(lines.slice(timingIndex + 1).join("\n"));
    if (!text) continue;
    cues.push({
      id: id || (format === "srt" ? String(cues.length + 1) : undefined),
      start,
      end,
      text,
      settings: endMatch?.[2],
    });
  }

  if (format === "vtt" && cues.length > 0) {
    let storyboardCount = 0;
    for (const cue of cues) {
      if (STORYBOARD_CUE_RE.test(cue.text)) storyboardCount += 1;
    }
    if (storyboardCount / cues.length > 0.5) return [];
  }

  return cues;
}

export function parseWebVtt(input: string): SubtitleCue[] {
  return parseCueBlocks(input, "vtt");
}

export function parseSrt(input: string): SubtitleCue[] {
  return parseCueBlocks(input, "srt");
}

function nodeText(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) return node.nodeValue ?? "";
  if (node instanceof Element && node.localName.toLowerCase() === "br") {
    return "\n";
  }
  return Array.from(node.childNodes, nodeText).join("");
}

/** Parse TTML and DFXP paragraph cues. */
export function parseTtml(input: string): SubtitleCue[] {
  const document = new DOMParser().parseFromString(input, "application/xml");
  if (document.querySelector("parsererror")) return [];
  const root = document.documentElement;
  const rawFrameRate = Number(
    root.getAttribute("ttp:frameRate") ?? root.getAttribute("frameRate") ?? 30,
  );
  const frameRate =
    Number.isFinite(rawFrameRate) && rawFrameRate > 0 ? rawFrameRate : 30;
  const rawTickRate = Number(
    root.getAttribute("ttp:tickRate") ??
      root.getAttribute("tickRate") ??
      10_000_000,
  );
  const tickRate =
    Number.isFinite(rawTickRate) && rawTickRate > 0 ? rawTickRate : 10_000_000;
  const paragraphs = Array.from(document.getElementsByTagNameNS("*", "p"));

  return paragraphs.flatMap((paragraph, index) => {
    const start = parseTimestamp(
      paragraph.getAttribute("begin") ?? "",
      frameRate,
      tickRate,
    );
    const explicitEnd = parseTimestamp(
      paragraph.getAttribute("end") ?? "",
      frameRate,
      tickRate,
    );
    const duration = parseTimestamp(
      paragraph.getAttribute("dur") ?? "",
      frameRate,
      tickRate,
    );
    const end =
      explicitEnd ??
      (start === null || duration === null ? null : start + duration);
    const text = cleanSubtitleText(nodeText(paragraph));
    if (start === null || end === null || end <= start || !text) return [];
    return [{ id: paragraph.id || String(index + 1), start, end, text }];
  });
}

interface YouTubeSegment {
  utf8?: unknown;
}

interface YouTubeEvent {
  tStartMs?: unknown;
  dDurationMs?: unknown;
  segs?: YouTubeSegment[];
}

function jsonValue(input: string | unknown): unknown {
  if (typeof input !== "string") return input;
  try {
    return JSON.parse(input) as unknown;
  } catch {
    return undefined;
  }
}

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

/** Parse YouTube json3 timed-text responses. */
export function parseYouTubeJson3(input: string | unknown): SubtitleCue[] {
  const value = record(jsonValue(input));
  const events = Array.isArray(value?.events)
    ? (value.events as YouTubeEvent[])
    : [];
  const rawCues: Array<{
    id: string;
    startMs: number;
    durationMs?: number;
    text: string;
  }> = [];

  for (let index = 0; index < events.length; index += 1) {
    const event = events[index]!;
    const startMs = Number(event.tStartMs);
    const text = Array.isArray(event.segs)
      ? cleanSubtitleText(
          event.segs
            .map((segment) =>
              typeof segment.utf8 === "string" ? segment.utf8 : "",
            )
            .join(""),
        )
      : "";
    if (!Number.isFinite(startMs) || !text) continue;
    const rawDuration =
      event.dDurationMs !== undefined && event.dDurationMs !== null
        ? Number(event.dDurationMs)
        : Number.NaN;
    const durationMs =
      Number.isFinite(rawDuration) && rawDuration > 0 ? rawDuration : undefined;
    rawCues.push({ id: String(index + 1), startMs, durationMs, text });
  }

  return rawCues.map((cue, index) => {
    const next = rawCues[index + 1];
    const start = cue.startMs / 1000;
    const fallbackDurationMs =
      next && next.startMs > cue.startMs
        ? Math.min(5_000, Math.max(500, next.startMs - cue.startMs))
        : 2_000;
    const durationMs = cue.durationMs ?? fallbackDurationMs;
    let end = (cue.startMs + Math.max(durationMs, 1)) / 1000;
    if (next && next.startMs / 1000 > start) {
      end = Math.min(end, next.startMs / 1000);
    }
    return {
      id: cue.id,
      start,
      end,
      text: cue.text,
    };
  });
}

interface BilibiliCue {
  from?: unknown;
  to?: unknown;
  content?: unknown;
}

/** Parse Bilibili subtitle JSON responses. */
export function parseBilibiliJson(input: string | unknown): SubtitleCue[] {
  const value = record(jsonValue(input));
  const data = record(value?.data);
  const rawBody = value?.body ?? data?.body;
  const body = Array.isArray(rawBody) ? (rawBody as BilibiliCue[]) : [];
  return body.flatMap((cue, index) => {
    const start = Number(cue.from);
    const end = Number(cue.to);
    const text =
      typeof cue.content === "string" ? cleanSubtitleText(cue.content) : "";
    return Number.isFinite(start) && Number.isFinite(end) && end > start && text
      ? [{ id: String(index + 1), start, end, text }]
      : [];
  });
}

function parseAssCaptured(body: string): SubtitleCue[] {
  const direct = parseAss(body).cues;
  if (direct.length) return direct;
  if (!/^\s*\[Events\]\s*$/im.test(body)) {
    return parseAss(`[Events]\n${body}`).cues;
  }
  return [];
}

/** Parse YouTube XML timedtext responses (`srv3` `<p t d>` and `srv1` `<text start dur>`). */
export function parseYouTubeXml(input: string): SubtitleCue[] {
  const doc = new DOMParser().parseFromString(input, "application/xml");
  if (doc.querySelector("parsererror")) return [];

  const srv3 = Array.from(doc.getElementsByTagNameNS("*", "p")).filter((el) =>
    el.hasAttribute("t"),
  );
  if (srv3.length) {
    return srv3.flatMap((paragraph, index) => {
      const startMs = Number(paragraph.getAttribute("t"));
      const rawDuration = paragraph.getAttribute("d");
      const durationMs = rawDuration !== null ? Number(rawDuration) : 2_000;
      const text = cleanSubtitleText(nodeText(paragraph));
      if (!Number.isFinite(startMs) || !Number.isFinite(durationMs) || !text) {
        return [];
      }
      return [
        {
          id: paragraph.id || String(index + 1),
          start: startMs / 1000,
          end: (startMs + Math.max(durationMs, 1)) / 1000,
          text,
        },
      ];
    });
  }

  const srv1 = Array.from(doc.getElementsByTagNameNS("*", "text")).filter(
    (el) => el.hasAttribute("start"),
  );
  return srv1.flatMap((node, index) => {
    const start = Number(node.getAttribute("start"));
    const rawDur = node.getAttribute("dur");
    const dur = rawDur !== null ? Number(rawDur) : 2;
    const text = cleanSubtitleText(nodeText(node));
    if (!Number.isFinite(start) || !Number.isFinite(dur) || !text) return [];
    return [
      {
        id: node.id || String(index + 1),
        start,
        end: start + Math.max(dur, 0.001),
        text,
      },
    ];
  });
}

function parseAutoSubtitle(body: string): SubtitleCue[] {
  const trimmed = body.replace(/^\uFEFF/, "").trimStart();
  if (trimmed.startsWith("WEBVTT")) return parseWebVtt(body);
  if (
    /^\[Script Info\]/i.test(trimmed) ||
    /(?:^|\r?\n)\s*Dialogue\s*:/i.test(trimmed)
  ) {
    const ass = parseAssCaptured(body);
    if (ass.length) return ass;
  }
  if (
    /\d{2}:\d{2}:\d{2}[,.]\d{3}\s*-->\s*\d{2}:\d{2}:\d{2}[,.]\d{3}/.test(
      trimmed,
    )
  ) {
    return parseSrt(body);
  }
  if (trimmed.startsWith("<")) {
    const ttml = parseTtml(body);
    return ttml.length ? ttml : parseYouTubeXml(body);
  }
  const youtube = parseYouTubeJson3(body);
  return youtube.length ? youtube : parseBilibiliJson(body);
}

export function parseCapturedSubtitle(
  format: SubtitleNetworkFormat | "srt" | "ass",
  body: string,
): SubtitleCue[] {
  if (format === "webvtt") return parseWebVtt(body);
  if (format === "srt") return parseSrt(body);
  if (format === "ass") return parseAssCaptured(body);
  if (format === "ttml") return parseTtml(body);
  if (format === "youtube-json3") {
    const parsed = parseYouTubeJson3(body);
    return parsed.length ? parsed : parseAutoSubtitle(body);
  }
  if (format === "bilibili-json") return parseBilibiliJson(body);

  return parseAutoSubtitle(body);
}

function timestamp(value: number, separator: "." | ","): string {
  const milliseconds = Math.max(0, Math.round(value * 1000));
  const hours = Math.floor(milliseconds / 3_600_000);
  const minutes = Math.floor((milliseconds % 3_600_000) / 60_000);
  const seconds = Math.floor((milliseconds % 60_000) / 1000);
  const fraction = milliseconds % 1000;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}${separator}${String(fraction).padStart(3, "0")}`;
}

export type SubtitleExportMode = "bilingual" | "translation-only";

function outputText(
  cue: BilingualSubtitleCue,
  mode: SubtitleExportMode,
  separator: string,
): string {
  if (mode === "translation-only") return cue.translation || cue.text;
  return cue.translation
    ? `${cue.text}${separator}${cue.translation}`
    : cue.text;
}

export function serializeSrt(
  cues: readonly BilingualSubtitleCue[],
  mode: SubtitleExportMode,
): string {
  return `${cues
    .map(
      (cue, index) =>
        `${index + 1}\n${timestamp(cue.start, ",")} --> ${timestamp(cue.end, ",")}\n${outputText(cue, mode, "\n")}`,
    )
    .join("\n\n")}\n`;
}

export function serializeWebVtt(
  cues: readonly BilingualSubtitleCue[],
  mode: SubtitleExportMode,
): string {
  const blocks = cues.map((cue) => {
    const id = cue.id ? `${cue.id}\n` : "";
    const settings = cue.settings ? ` ${cue.settings}` : "";
    return `${id}${timestamp(cue.start, ".")} --> ${timestamp(cue.end, ".")}${settings}\n${outputText(cue, mode, "\n")}`;
  });
  return `WEBVTT\n\n${blocks.join("\n\n")}\n`;
}
