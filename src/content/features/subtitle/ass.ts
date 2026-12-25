import type {
  BilingualSubtitleCue,
  SubtitleCue,
} from "../../../shared/subtitle-types";
import type { SubtitleExportMode } from "./parsers";

interface AssDialogueLine {
  type: "dialogue";
  cueIndex: number;
  fields: string[];
  textIndex: number;
  rawText: string;
  cleanText: string;
  leadingTags: string;
}

const ASS_LEADING_TAGS_RE = /^(?:\{[^}]*\})+/;
const ASS_TRAILING_TAGS_RE = /(?:\{[^}]*\})+$/;
const ASS_ANY_TAG_RE = /\{[^}]*\}/;
const ASS_OVERRIDE_TAG_RE = /\{[^}]*\}/g;
const ASS_VECTOR_DRAWING_RE = /\{[^}]*\\p[1-9]\d*/;

function extractAssText(rawText: string): {
  leadingTags: string;
  cleanText: string;
} {
  const leadingMatch = ASS_LEADING_TAGS_RE.exec(rawText);
  const leadingTags = leadingMatch ? leadingMatch[0] : "";
  const cleanText = rawText
    .replace(ASS_OVERRIDE_TAG_RE, "")
    .replace(/\\[Nn]/g, "\n")
    .replace(/\\h/g, " ");
  return { leadingTags, cleanText };
}

function escapeAssText(value: string): string {
  return value.replace(/\r\n?/g, "\n").replace(/\n/g, "\\N");
}

function hasOpenFormattingInTagBlock(tagBlock: string): boolean {
  if (!tagBlock) return false;
  // \r resets all inline style overrides opened prior to it.
  const segments = tagBlock.split(/\\r(?=[\\}])/i);
  const effective = segments[segments.length - 1] ?? "";
  if (
    /\\i1\b/i.test(effective) &&
    effective.lastIndexOf("\\i1") > effective.lastIndexOf("\\i0")
  ) {
    return true;
  }
  if (/\\b[1-9]\d*\b/i.test(effective)) {
    const lastOpen = Math.max(
      ...Array.from(
        effective.matchAll(/\\b[1-9]\d*\b/gi),
        (match) => match.index ?? -1,
      ),
    );
    if (lastOpen > effective.lastIndexOf("\\b0")) return true;
  }
  if (
    /\\u1\b/i.test(effective) &&
    effective.lastIndexOf("\\u1") > effective.lastIndexOf("\\u0")
  ) {
    return true;
  }
  if (
    /\\s1\b/i.test(effective) &&
    effective.lastIndexOf("\\s1") > effective.lastIndexOf("\\s0")
  ) {
    return true;
  }
  return /\\(?:fn|fs(?:\d|[+-])|fsc[xy]|fsp|fe|c&|[1-4]c&|alpha&|[1-4]a&|bord|shad|be|blur|fr[xyz]?|fa[xy])/i.test(
    effective,
  );
}

function restoreAssTranslationOnlyTags(
  rawText: string,
  leadingTags: string,
  translatedAss: string,
): string {
  const rawLines = rawText.split(/\\[Nn]/);
  const transLines = translatedAss.split(/\\[Nn]/);

  if (rawLines.length === transLines.length) {
    let earlierOpenedFormatting = false;
    return transLines
      .map((tLine, idx) => {
        const rLine = rawLines[idx] ?? "";
        const lead = ASS_LEADING_TAGS_RE.exec(rLine)?.[0] ?? "";
        const afterLead = rLine.slice(lead.length);
        const rawTrail = ASS_TRAILING_TAGS_RE.exec(afterLead)?.[0] ?? "";
        const middle = rawTrail
          ? afterLead.slice(0, afterLead.length - rawTrail.length)
          : afterLead;

        const canKeepTrail =
          Boolean(rawTrail) &&
          !ASS_ANY_TAG_RE.test(middle) &&
          (Boolean(lead) || earlierOpenedFormatting);
        const trail = canKeepTrail ? rawTrail : "";

        let out = lead && !tLine.startsWith(lead) ? `${lead}${tLine}` : tLine;
        if (trail && !out.endsWith(trail)) {
          out = `${out}${trail}`;
        }

        if (hasOpenFormattingInTagBlock(lead)) {
          earlierOpenedFormatting = true;
        }
        return out;
      })
      .join("\\N");
  }

  let out =
    leadingTags && !translatedAss.startsWith(leadingTags)
      ? `${leadingTags}${translatedAss}`
      : translatedAss;

  if (hasOpenFormattingInTagBlock(leadingTags)) {
    const lastRawLine = rawLines[rawLines.length - 1] ?? "";
    const lastLead =
      rawLines.length === 1
        ? leadingTags
        : (ASS_LEADING_TAGS_RE.exec(lastRawLine)?.[0] ?? "");
    const lastAfterLead = lastRawLine.slice(lastLead.length);
    const lastTrail = ASS_TRAILING_TAGS_RE.exec(lastAfterLead)?.[0] ?? "";
    const lastMiddle = lastTrail
      ? lastAfterLead.slice(0, lastAfterLead.length - lastTrail.length)
      : lastAfterLead;
    if (lastTrail && !ASS_ANY_TAG_RE.test(lastMiddle) && !out.endsWith(lastTrail)) {
      out = `${out}${lastTrail}`;
    }
  }

  return out;
}

interface AssRawLine {
  type: "raw";
  value: string;
}

type AssLine = AssDialogueLine | AssRawLine;

export interface AssDocument {
  cues: SubtitleCue[];
  lines: AssLine[];
  newline: "\n" | "\r\n";
  trailingNewline: boolean;
}

function parseAssTimestamp(value: string): number | null {
  const match = /^(\d+):(\d{2}):(\d{2})[.](\d{1,2})$/.exec(value.trim());
  if (!match) return null;
  return (
    Number(match[1]) * 3600 +
    Number(match[2]) * 60 +
    Number(match[3]) +
    Number(match[4].padEnd(2, "0")) / 100
  );
}

function splitFields(value: string, count: number): string[] {
  const fields: string[] = [];
  let remaining = value;
  for (let index = 1; index < count; index += 1) {
    const comma = remaining.indexOf(",");
    if (comma < 0) break;
    fields.push(remaining.slice(0, comma));
    remaining = remaining.slice(comma + 1);
  }
  fields.push(remaining);
  return fields;
}

/** Parse ASS dialogue lines while retaining every non-dialogue line verbatim. */
export function parseAss(input: string): AssDocument {
  const newline = input.includes("\r\n") ? "\r\n" : "\n";
  const trailingNewline = /\r?\n$/.test(input);
  const rawLines = input.replace(/\r\n?/g, "\n").split("\n");
  if (trailingNewline) rawLines.pop();

  const cues: SubtitleCue[] = [];
  const lines: AssLine[] = [];
  let inEvents = false;
  let format = [
    "Layer",
    "Start",
    "End",
    "Style",
    "Name",
    "MarginL",
    "MarginR",
    "MarginV",
    "Effect",
    "Text",
  ];

  for (const line of rawLines) {
    const section = /^\s*\[([^\]]+)\]\s*$/.exec(line);
    if (section) inEvents = section[1].toLowerCase() === "events";
    const formatMatch = inEvents ? /^\s*Format\s*:\s*(.*)$/i.exec(line) : null;
    if (formatMatch) {
      format = formatMatch[1].split(",").map((field) => field.trim());
      lines.push({ type: "raw", value: line });
      continue;
    }

    const dialogue = inEvents ? /^(\s*Dialogue\s*:\s*)(.*)$/i.exec(line) : null;
    const startIndex = format.findIndex(
      (field) => field.toLowerCase() === "start",
    );
    const endIndex = format.findIndex((field) => field.toLowerCase() === "end");
    const textIndex = format.findIndex(
      (field) => field.toLowerCase() === "text",
    );
    if (!dialogue || startIndex < 0 || endIndex < 0 || textIndex < 0) {
      lines.push({ type: "raw", value: line });
      continue;
    }

    const fields = splitFields(dialogue[2], format.length);
    const start = parseAssTimestamp(fields[startIndex] ?? "");
    const end = parseAssTimestamp(fields[endIndex] ?? "");
    const rawText = fields[textIndex] ?? "";
    if (ASS_VECTOR_DRAWING_RE.test(rawText)) {
      lines.push({ type: "raw", value: line });
      continue;
    }
    const { leadingTags, cleanText } = extractAssText(rawText);
    if (start === null || end === null || end <= start || !cleanText.trim()) {
      lines.push({ type: "raw", value: line });
      continue;
    }
    const cueIndex = cues.length;
    cues.push({ id: String(cueIndex + 1), start, end, text: cleanText });
    fields[0] = `${dialogue[1]}${fields[0] ?? ""}`;
    lines.push({
      type: "dialogue",
      cueIndex,
      fields,
      textIndex,
      rawText,
      cleanText,
      leadingTags,
    });
  }
  return { cues, lines, newline, trailingNewline };
}

/** Serialize translated ASS cues without changing the script/style headers. */
export function serializeAss(
  document: AssDocument,
  cues: readonly BilingualSubtitleCue[],
  mode: SubtitleExportMode,
): string {
  const output = document.lines.map((line) => {
    if (line.type === "raw") return line.value;
    const fields = [...line.fields];
    const cue = cues[line.cueIndex] ?? document.cues[line.cueIndex];
    const sourceAss =
      cue.text === line.cleanText ? line.rawText : escapeAssText(cue.text);
    const translatedAss = cue.translation
      ? escapeAssText(cue.translation)
      : undefined;
    const restoredTranslation =
      translatedAss !== undefined
        ? restoreAssTranslationOnlyTags(
            line.rawText,
            line.leadingTags,
            translatedAss,
          )
        : sourceAss;
    const text =
      mode === "translation-only"
        ? restoredTranslation
        : translatedAss
          ? `${sourceAss}\\N${translatedAss}`
          : sourceAss;
    fields[line.textIndex] = text;
    return fields.join(",");
  });
  const result = output.join(document.newline);
  return document.trailingNewline ? `${result}${document.newline}` : result;
}
