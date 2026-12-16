/** One timed subtitle cue, measured in seconds. */
export interface SubtitleCue {
  id?: string;
  start: number;
  end: number;
  text: string;
  settings?: string;
}

/** A cue after translation. Translation is absent while work is pending. */
export interface BilingualSubtitleCue extends SubtitleCue {
  translation?: string;
}

export type SubtitleDisplayMode = "dual" | "translation-only" | "source-only";
export type SubtitlePosition = "top" | "center" | "bottom";

export const SUBTITLE_FONT_SIZE_MIN = 10;
export const SUBTITLE_FONT_SIZE_MAX = 72;
export const SUBTITLE_MAX_WIDTH_MIN = 40;
export const SUBTITLE_MAX_WIDTH_MAX = 100;
export const DEFAULT_SUBTITLE_MAX_WIDTH = 90;
export const SUBTITLE_VERTICAL_MARGIN_MIN = 0;
export const SUBTITLE_VERTICAL_MARGIN_MAX = 45;
export const DEFAULT_SUBTITLE_VERTICAL_MARGIN = 8;

/** Persisted subtitle settings requested by workstream H. */
export interface SubtitleConfig {
  enabled: boolean;
  youtube: boolean;
  preTranslation: boolean;
  mergeCues: boolean;
  fontSize: number;
  autoScaleFont: boolean;
  maxWidth: number;
  verticalMargin: number;
  sourceColor: string;
  translationColor: string;
  backgroundColor: string;
  backgroundOpacity: number;
  position: SubtitlePosition;
  mode: SubtitleDisplayMode;
  offsetX: number;
  offsetY: number;
  asrEnabled: boolean;
  asrApiUrl: string;
  asrApiKey: string;
  asrModel: string;
  asrLanguage: string;
  /** Non-secret runtime flag populated by `redactConfigForContent`; never persisted. */
  asrConfigured?: boolean;
}

export const DEFAULT_SUBTITLE_CONFIG: SubtitleConfig = {
  enabled: true,
  youtube: true,
  preTranslation: true,
  mergeCues: false,
  fontSize: 24,
  autoScaleFont: true,
  maxWidth: DEFAULT_SUBTITLE_MAX_WIDTH,
  verticalMargin: DEFAULT_SUBTITLE_VERTICAL_MARGIN,
  sourceColor: "#ffffff",
  translationColor: "#ffffff",
  backgroundColor: "#080808",
  backgroundOpacity: 0.75,
  position: "bottom",
  mode: "dual",
  offsetX: 0,
  offsetY: 0,
  asrEnabled: true,
  asrApiUrl: "https://api.groq.com/openai/v1/audio/transcriptions",
  asrApiKey: "",
  asrModel: "whisper-large-v3-turbo",
  asrLanguage: "auto",
};

export type SubtitleNetworkFormat =
  "auto" | "webvtt" | "ttml" | "youtube-json3" | "bilibili-json";

/** Serializable matcher sent to the MAIN-world request interceptor. */
export interface SubtitleCapturePattern {
  adapterId: string;
  urlPattern: string;
  format: SubtitleNetworkFormat;
}

/** A subtitle response copied from the page world without changing it. */
export interface SubtitleCapture {
  adapterId: string;
  format: SubtitleNetworkFormat;
  url: string;
  body: string;
}
