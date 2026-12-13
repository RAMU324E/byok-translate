import type {
  Config,
  GlossaryEntry,
  Paragraph,
  Rule,
  TranslationMode,
} from "./types";

export interface DomainGlossaryEntry extends GlossaryEntry {
  domain?: string;
}

export interface TranslationModePattern {
  dualMatches: string[];
  translationMatches: string[];
}

export type AdvancedPageConfig = Config;

export type AdvancedPageRule = Rule;

export const PAGE_COMMAND_IDS = [
  "toggleTranslatePage",
  "toggleTranslateTheWholePage",
  "toggleTranslateTheMainPage",
  "toggleOnlyTranslation",
  "toggleTranslateToThePageEndImmediately",
  "toggleTranslationMask",
  "toggleMouseHoverTranslateDirectly",
  "toggleVideoSubtitlePreTranslation",
  "retryAllFailed",
  "translateWithGoogle",
  "translateWithBing",
  "translateWithDeepL",
  "translateWithOpenAI",
  "translateWithClaude",
  "translateWithGemini",
  "translateWithCustom1",
  "translateWithCustom2",
  "translateWithCustom3",
] as const;

export type PageCommandId = (typeof PAGE_COMMAND_IDS)[number];

export type PageTranslationStatus = "idle" | "translating" | "done" | "error";

export interface PageTranslationState {
  status: PageTranslationStatus;
  total: number;
  pending: number;
  translated: number;
  errors: number;
}

export interface ControllerCommandMessage {
  type: "pageControllerCommand";
  command: PageCommandId;
}

export interface PageTranslationStateMessage {
  type: "pageTranslationState";
  state: PageTranslationState;
}

export interface AdvancedParagraphMetadata {
  preformatted?: boolean;
}

export type AdvancedParagraph = Paragraph & AdvancedParagraphMetadata;

export interface ResolvedPageBehavior {
  autoTranslate: boolean;
  mode: TranslationMode;
  theme: string;
}

declare module "./types" {
  interface TranslationUsage {
    cachedTokens?: number;
  }
}

export type UsageScene =
  | "web"
  | "manga"
  | "subtitle"
  | "pdf"
  | "epub"
  | "assistant";

export interface UsageBucket {
  requests: number;
  inputTokens: number;
  cachedTokens: number;
  outputTokens: number;
  localCacheHits: number;
}

export interface DailyUsageStats {
  total: UsageBucket;
  byService: Record<string, UsageBucket>;
  byScene: Partial<Record<UsageScene, UsageBucket>>;
}

export type UsageStatsMap = Record<string, DailyUsageStats>;
