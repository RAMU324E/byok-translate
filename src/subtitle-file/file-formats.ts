import type { BilingualSubtitleCue } from "../shared/subtitle-types";
import {
  parseAss,
  serializeAss,
  type AssDocument,
} from "../content/features/subtitle/ass";
import {
  parseSrt,
  parseWebVtt,
  serializeSrt,
  serializeWebVtt,
  type SubtitleExportMode,
} from "../content/features/subtitle/parsers";

export type SubtitleFileFormat = "srt" | "vtt" | "ass";

export interface SubtitleFileDocument {
  format: SubtitleFileFormat;
  name: string;
  cues: BilingualSubtitleCue[];
  ass?: AssDocument;
}

function extension(name: string): string {
  return name.split(".").pop()?.toLowerCase() ?? "";
}

/**
 * Normalizes any raw CR/LF or Unicode line-break characters inside a cue string
 * into ASS/SSA inline `\N` line breaks so `Dialogue:` records never split across lines.
 */
export function sanitizeAssDialogueText(value: string): string {
  return value.replace(/\r\n?/g, "\n").replace(/[\n\u2028\u2029]/g, "\\N");
}

function sanitizeBlockCueTranslation(value: string): string {
  return value
    .replace(/\r\n?/g, "\n")
    .replace(/[\u2028\u2029]/g, "\n")
    .replace(/\n{2,}/g, "\n");
}

export function parseSubtitleFile(
  name: string,
  contents: string,
): SubtitleFileDocument {
  const ext = extension(name);
  if (ext === "ass" || ext === "ssa") {
    const ass = parseAss(contents);
    return { format: "ass", name, cues: ass.cues, ass };
  }
  if (ext === "vtt" || contents.trimStart().startsWith("WEBVTT")) {
    return { format: "vtt", name, cues: parseWebVtt(contents) };
  }
  return { format: "srt", name, cues: parseSrt(contents) };
}

function stripEmptyCueTranslation(
  cue: BilingualSubtitleCue,
): BilingualSubtitleCue {
  const clean: BilingualSubtitleCue = {
    start: cue.start,
    end: cue.end,
    text: cue.text,
  };
  if (cue.id !== undefined) clean.id = cue.id;
  if (cue.settings !== undefined) clean.settings = cue.settings;
  return clean;
}

export function serializeSubtitleFile(
  document: SubtitleFileDocument,
  mode: SubtitleExportMode,
): string {
  if (document.format === "ass" && document.ass) {
    const safeAssCues: BilingualSubtitleCue[] = document.cues.map((cue) => {
      if (cue.translation === undefined) return cue;
      const trimmed = cue.translation.trim();
      if (!trimmed) {
        return stripEmptyCueTranslation(cue);
      }
      return {
        ...cue,
        translation: sanitizeAssDialogueText(trimmed),
      };
    });
    return serializeAss(document.ass, safeAssCues, mode);
  }

  const safeBlockCues: BilingualSubtitleCue[] = document.cues.map((cue) => {
    if (cue.translation === undefined) return cue;
    const trimmed = cue.translation.trim();
    if (!trimmed) {
      return stripEmptyCueTranslation(cue);
    }
    return {
      ...cue,
      translation: sanitizeBlockCueTranslation(trimmed),
    };
  });

  if (document.format === "vtt") return serializeWebVtt(safeBlockCues, mode);
  return serializeSrt(safeBlockCues, mode);
}

export function translatedFilename(
  document: SubtitleFileDocument,
  mode: SubtitleExportMode,
): string {
  const suffix = mode === "bilingual" ? "bilingual" : "translated";
  const dot = document.name.lastIndexOf(".");
  const base = dot > 0 ? document.name.slice(0, dot) : document.name;
  return `${base}.${suffix}.${document.format}`;
}
