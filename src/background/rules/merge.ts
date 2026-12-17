import type { Rule } from "../../shared/types";

const ADDITIONAL_FIELDS = {
  additionalSelectors: "selectors",
  additionalExcludeSelectors: "excludeSelectors",
  additionalStayOriginalSelectors: "stayOriginalSelectors",
  additionalAtomicBlockSelectors: "atomicBlockSelectors",
  additionalExtraInlineSelectors: "extraInlineSelectors",
  additionalExtraBlockSelectors: "extraBlockSelectors",
  additionalShadowRootSelectors: "shadowRootSelectors",
  additionalMutationExcludeSelectors: "mutationExcludeSelectors",
  additionalInjectedCss: "injectedCss",
  additionalGlossaries: "glossaries",
} as const satisfies Partial<Record<keyof Rule, keyof Rule>>;

/**
 * Safety-critical protection, layout, and CSS arrays append & deduplicate onto
 * the inherited baseline instead of replacing it, so site rules never wipe
 * `generalRule` protections (`.notranslate`, `[translate='no']`, code blocks,
 * icon fonts, MathML/LaTeX). Explicit removal remains available via `*Remove`.
 */
const ADDITIVE_ARRAY_FIELDS = new Set<keyof Rule>([
  "excludeSelectors",
  "excludeTags",
  "mutationExcludeSelectors",
  "stayOriginalTags",
  "stayOriginalSelectors",
  "extraBlockSelectors",
  "extraInlineSelectors",
  "injectedCss",
  "excludeRegexps",
  "atomicBlockSelectors",
  "shadowRootSelectors",
  "translationOnlySelectors",
  "aiStreamingSelectors",
]);

const CASE_INSENSITIVE_TAG_FIELDS = new Set<keyof Rule>([
  "excludeTags",
  "stayOriginalTags",
]);

const REMOVE_FIELDS = {
  excludeTagsRemove: { target: "excludeTags", caseInsensitive: true },
  stayOriginalTagsRemove: { target: "stayOriginalTags", caseInsensitive: true },
  excludeSelectorsRemove: {
    target: "excludeSelectors",
    caseInsensitive: false,
  },
} as const satisfies Partial<
  Record<keyof Rule, { target: keyof Rule; caseInsensitive: boolean }>
>;

/** Internal keys attached by background `matchRule` for content-side selector evaluation. */
const INTERNAL_SELECTOR_KEYS = new Set(["__selectorPlan"]);

export interface SelectorRulePlan {
  base: Rule;
  orderedRules: Rule[];
  /** Indices in `orderedRules` that already matched via URL and stay active regardless of DOM selectors. */
  alwaysActiveIndices?: number[];
}

export interface RuleWithSelectorCandidates extends Rule {
  __selectorPlan?: SelectorRulePlan;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function cloneValue(value: unknown): unknown {
  if (Array.isArray(value)) return [...value];
  if (isPlainObject(value)) {
    const cloned: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value)) {
      cloned[key] = cloneValue(entry);
    }
    return cloned;
  }
  return value;
}

function mergeRegexMap(
  existing: Record<string, unknown>,
  incoming: Record<string, unknown>,
): Record<string, string[]> {
  const merged: Record<string, string[]> = {};
  for (const [selector, patterns] of Object.entries(existing)) {
    if (Array.isArray(patterns)) merged[selector] = [...(patterns as string[])];
  }
  for (const [selector, patterns] of Object.entries(incoming)) {
    if (!Array.isArray(patterns)) continue;
    const current = merged[selector] ?? [];
    const seen = new Set(current);
    for (const pattern of patterns as string[]) {
      if (!seen.has(pattern)) {
        current.push(pattern);
        seen.add(pattern);
      }
    }
    merged[selector] = current;
  }
  return merged;
}

function normalizeExcludeSelector(selector: string): string {
  return selector
    .trim()
    .replace(
      /\[\s*translate\s*=\s*(?:(['"])no\1|no)(?:\s+i)?\s*\]/gi,
      "[translate='no']",
    );
}

function mergeGlobalAttributes(
  existing: Record<string, unknown>,
  incoming: Record<string, unknown>,
): Record<string, Record<string, string>> {
  const merged: Record<string, Record<string, string>> = {};
  for (const [selector, attrs] of Object.entries(existing)) {
    if (isPlainObject(attrs)) {
      merged[selector] = { ...(attrs as Record<string, string>) };
    }
  }
  for (const [selector, attrs] of Object.entries(incoming)) {
    if (!isPlainObject(attrs)) continue;
    merged[selector] = {
      ...(merged[selector] ?? {}),
      ...(attrs as Record<string, string>),
    };
  }
  return merged;
}

function appendUniqueArray(
  existing: unknown,
  incoming: readonly unknown[],
  caseInsensitive: boolean,
): unknown[] {
  const merged = Array.isArray(existing) ? [...existing] : [];
  const seen = new Set<string>();
  for (const item of merged) {
    if (typeof item === "string") {
      seen.add(caseInsensitive ? item.toUpperCase() : item);
    }
  }
  for (const item of incoming) {
    if (typeof item === "string") {
      const key = caseInsensitive ? item.toUpperCase() : item;
      if (seen.has(key)) continue;
      seen.add(key);
    }
    merged.push(item);
  }
  return merged;
}

/**
 * Merge rules from lowest to highest priority.
 * Safety/protection/CSS/behavior arrays (`excludeSelectors`, `excludeTags`,
 * `mutationExcludeSelectors`, `stayOriginalTags`, `stayOriginalSelectors`,
 * `extraBlockSelectors`, `extraInlineSelectors`, `injectedCss`,
 * `excludeRegexps`, `atomicBlockSelectors`, `shadowRootSelectors`,
 * `translationOnlySelectors`, `aiStreamingSelectors`) append and deduplicate
 * onto the baseline; `additional*` arrays append to their target field;
 * `*Remove` arrays filter matching entries out of their target field; other
 * arrays (such as `selectors` and `likePreSelectors`) replace; and
 * object-valued fields merge cleanly.
 */
export function mergeRules(base: Rule, ...overrides: Partial<Rule>[]): Rule {
  const result: Record<string, unknown> = {};

  for (const rule of [base, ...overrides]) {
    for (const [rawKey, value] of Object.entries(rule)) {
      if (
        value === undefined ||
        rawKey in ADDITIONAL_FIELDS ||
        rawKey in REMOVE_FIELDS ||
        INTERNAL_SELECTOR_KEYS.has(rawKey)
      ) {
        continue;
      }

      const existing = result[rawKey];
      if (
        ADDITIVE_ARRAY_FIELDS.has(rawKey as keyof Rule) &&
        Array.isArray(value)
      ) {
        result[rawKey] = appendUniqueArray(
          existing,
          value,
          CASE_INSENSITIVE_TAG_FIELDS.has(rawKey as keyof Rule),
        );
      } else if (
        rawKey === "excludeSelectorsRegexes" &&
        isPlainObject(existing) &&
        isPlainObject(value)
      ) {
        result[rawKey] = mergeRegexMap(existing, value);
      } else if (
        rawKey === "globalAttributes" &&
        isPlainObject(existing) &&
        isPlainObject(value)
      ) {
        result[rawKey] = mergeGlobalAttributes(existing, value);
      } else if (isPlainObject(existing) && isPlainObject(value)) {
        result[rawKey] = Object.assign({}, existing, value);
      } else {
        result[rawKey] = cloneValue(value);
      }
    }

    for (const [rawKey, value] of Object.entries(rule)) {
      const target =
        ADDITIONAL_FIELDS[rawKey as keyof typeof ADDITIONAL_FIELDS];
      if (!target || !Array.isArray(value)) continue;

      const existing = result[target];
      result[target] =
        target === "glossaries"
          ? Array.isArray(existing)
            ? [...existing, ...value]
            : [...value]
          : appendUniqueArray(
              existing,
              value,
              CASE_INSENSITIVE_TAG_FIELDS.has(target),
            );
    }

    for (const [rawKey, value] of Object.entries(rule)) {
      const spec = REMOVE_FIELDS[rawKey as keyof typeof REMOVE_FIELDS];
      if (!spec || !Array.isArray(value) || value.length === 0) continue;

      const existing = result[spec.target];
      if (!Array.isArray(existing)) continue;

      if (spec.caseInsensitive) {
        const toRemove = new Set(
          (value as string[]).map((item) => item.toUpperCase()),
        );
        result[spec.target] = (existing as string[]).filter(
          (item) => !toRemove.has(item.toUpperCase()),
        );
      } else if (rawKey === "excludeSelectorsRemove") {
        const toRemove = new Set(
          (value as string[]).map((item) => normalizeExcludeSelector(item)),
        );
        result[spec.target] = (existing as string[]).filter(
          (item) => !toRemove.has(normalizeExcludeSelector(item)),
        );
      } else {
        const toRemove = new Set(value as string[]);
        result[spec.target] = (existing as string[]).filter(
          (item) => !toRemove.has(item),
        );
      }
    }
  }

  return result as unknown as Rule;
}

function documentHasSelector(doc: Document, selector: string): boolean {
  try {
    return doc.querySelector(selector) !== null;
  } catch {
    return false;
  }
}

/** Report whether a background-returned rule carries pending selector-gated rules. */
export function hasSelectorCandidates(rule: Rule): boolean {
  const plan = (rule as RuleWithSelectorCandidates).__selectorPlan;
  if (!plan) return false;
  const alwaysActive = new Set(plan.alwaysActiveIndices ?? []);
  return plan.orderedRules.some(
    (candidate, index) =>
      !alwaysActive.has(index) && Boolean(candidate.selectorMatches?.length),
  );
}

/**
 * Evaluate any pending `selectorMatches` candidate rules carried from the
 * background against the live content-script DOM without bundling `builtinRules`,
 * preserving strict builtin < remote < user and within-tier precedence with zero
 * double-merging of `additional*` fields.
 */
export function applySelectorCandidates(
  rawRule: Rule,
  doc: Document,
): Rule {
  const plan = (rawRule as RuleWithSelectorCandidates).__selectorPlan;
  if (!plan) {
    return mergeRules(rawRule);
  }

  const alwaysActive = new Set(plan.alwaysActiveIndices ?? []);
  const active = plan.orderedRules.filter(
    (candidate, index) =>
      alwaysActive.has(index) ||
      !candidate.selectorMatches?.length ||
      candidate.selectorMatches.some((selector) =>
        documentHasSelector(doc, selector),
      ),
  );
  return mergeRules(plan.base, ...active);
}
