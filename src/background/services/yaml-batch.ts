function yamlScalar(value: string): string {
  return JSON.stringify(value);
}

/** Encode an ordered request as a YAML list with stable one-based ids. */
export function buildYamlBatch(texts: readonly string[]): string {
  return texts
    .map((text, index) => `- id: ${index + 1}\n  text: ${yamlScalar(text)}`)
    .join("\n");
}

function stripInlineYamlComment(value: string): string {
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < value.length; i += 1) {
    const ch = value[i];
    if (ch === "\\" && inDouble) {
      i += 1;
      continue;
    }
    if (ch === "'" && !inDouble) {
      if (inSingle && value[i + 1] === "'") {
        i += 1;
        continue;
      }
      inSingle = !inSingle;
      continue;
    }
    if (ch === '"' && !inSingle) {
      inDouble = !inDouble;
      continue;
    }
    if (
      ch === "#" &&
      !inSingle &&
      !inDouble &&
      (i === 0 || /\s/.test(value[i - 1]))
    ) {
      return value.slice(0, i).trimEnd();
    }
  }
  return value;
}

function parseInlineValue(value: string): string {
  const trimmed = stripInlineYamlComment(value).trim();
  if (trimmed.startsWith('"') && trimmed.endsWith('"')) {
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (typeof parsed === "string") return parsed;
    } catch {
      return trimmed.slice(1, -1);
    }
  }
  if (trimmed.startsWith("'") && trimmed.endsWith("'")) {
    return trimmed.slice(1, -1).replace(/''/g, "'");
  }
  return trimmed;
}

function stripIndent(lines: string[]): string[] {
  const nonEmpty = lines.filter((line) => line.trim());
  const indent = nonEmpty.length
    ? Math.min(...nonEmpty.map((line) => line.match(/^\s*/)?.[0].length ?? 0))
    : 0;
  return lines.map((line) => line.slice(Math.min(indent, line.length)));
}

export interface ParsedYamlBatchResult {
  items: Map<number, string>;
  duplicates: Set<number>;
}

/** Parse the small YAML subset requested from LLM adapters, also tracking duplicate ids. */
export function parseYamlBatchDetailed(content: string): ParsedYamlBatchResult {
  const lines = content
    .replace(/^\s*```(?:ya?ml)?\s*\r?\n?/i, "")
    .replace(/\r?\n?\s*```\s*$/i, "")
    .split(/\r?\n/);
  const items: Array<{ id: number; body: string[] }> = [];

  for (const line of lines) {
    const item = line.match(/^\s*-\s*id\s*:\s*["']?(\d+)["']?\s*(?:#.*)?$/i);
    if (item) {
      items.push({ id: Number(item[1]), body: [] });
    } else if (items.length) {
      items.at(-1)?.body.push(line);
    }
  }

  const parsed = new Map<number, string>();
  const duplicates = new Set<number>();
  for (const item of items) {
    const textLine = item.body.findIndex((line) => /^\s*text\s*:/i.test(line));
    if (textLine < 0) continue;
    if (parsed.has(item.id)) {
      duplicates.add(item.id);
      continue;
    }

    const match = item.body[textLine]?.match(/^\s*text\s*:\s*(.*)$/i);
    if (!match) continue;
    const marker = stripInlineYamlComment(match[1]).trim();
    if (/^[>|][+-]?$/.test(marker)) {
      const textIndent = item.body[textLine]?.match(/^\s*/)?.[0].length ?? 0;
      const rawBlock = item.body.slice(textLine + 1);
      while (rawBlock.length) {
        const tail = rawBlock.at(-1) ?? "";
        if (!tail.trim()) {
          rawBlock.pop();
          continue;
        }
        const tailIndent = tail.match(/^\s*/)?.[0].length ?? 0;
        if (tailIndent <= textIndent && tail.trimStart().startsWith("#")) {
          rawBlock.pop();
          continue;
        }
        break;
      }
      const block = stripIndent(rawBlock);
      parsed.set(
        item.id,
        marker.startsWith(">")
          ? block.join(" ").replace(/\s+/g, " ").trim()
          : block.join("\n").replace(/\n+$/, ""),
      );
      continue;
    }

    const rawContinuation = item.body.slice(textLine + 1);
    while (
      rawContinuation.length &&
      (!rawContinuation.at(-1)?.trim() ||
        /^\s*#/.test(rawContinuation.at(-1) ?? ""))
    ) {
      rawContinuation.pop();
    }
    const continuation = stripIndent(rawContinuation);
    const first = parseInlineValue(marker);
    parsed.set(
      item.id,
      continuation.length ? [first, ...continuation].join("\n") : first,
    );
  }
  return { items: parsed, duplicates };
}

/** Parse the small YAML subset requested from LLM adapters. */
export function parseYamlBatch(content: string): Map<number, string> {
  return parseYamlBatchDetailed(content).items;
}
