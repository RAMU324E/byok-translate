import {
  PAGE_COMMAND_IDS,
  type PageCommandId,
} from "../../shared/j-types";
import type { ServiceConfig } from "../../shared/types";

export interface PageControllerActions {
  togglePage(): void;
  toggleWholePage(): void;
  toggleMainPage(): void;
  toggleOnlyTranslation(): void;
  togglePageEndImmediately(): void;
  toggleMask(): void;
  toggleHoverDirectly(): void;
  toggleVideoSubtitlePreTranslation(): void;
  retryAllFailed(): void;
  translateWithService(serviceId: string): void;
}

const SERVICE_COMMANDS: Readonly<Partial<Record<PageCommandId, string>>> = {
  translateWithGoogle: "google",
  translateWithBing: "bing",
  translateWithDeepL: "deepl",
  translateWithOpenAI: "openai-compatible",
  translateWithClaude: "claude",
  translateWithGemini: "gemini",
  translateWithCustom1: "custom1",
  translateWithCustom2: "custom2",
  translateWithCustom3: "custom3",
};

/**
 * Resolve dynamic shortcut service aliases (`custom1`..`custom3`, `deepl`)
 * against the user's configured services map.
 */
export function resolveServiceCommandId(
  serviceId: string,
  services?: Readonly<Record<string, ServiceConfig>>,
): string {
  if (!services) return serviceId;
  if (serviceId in services) return serviceId;

  const customMatch = /^custom([1-3])$/.exec(serviceId);
  if (customMatch) {
    const slotIndex = Number(customMatch[1]) - 1;
    const customKeys = Object.entries(services)
      .filter(
        ([key, cfg]) =>
          key.startsWith("custom-") ||
          key === "custom-http" ||
          cfg?.kind === "custom-http",
      )
      .map(([key]) => key);
    if (customKeys[slotIndex]) {
      return customKeys[slotIndex];
    }
    return serviceId;
  }

  if (serviceId === "deepl") {
    if (services["deepl-pro"]?.enabled) return "deepl-pro";
    if (services.deeplx?.enabled) return "deeplx";
  }

  return serviceId;
}

export function isPageCommandId(value: unknown): value is PageCommandId {
  return typeof value === "string" && PAGE_COMMAND_IDS.includes(value as PageCommandId);
}

/** Map every manifest page command to one controller action. */
export function runPageCommand(
  command: PageCommandId,
  actions: PageControllerActions,
): void {
  const service = SERVICE_COMMANDS[command];
  if (service) {
    actions.translateWithService(service);
    return;
  }
  switch (command) {
    case "toggleTranslatePage":
      actions.togglePage();
      break;
    case "toggleTranslateTheWholePage":
      actions.toggleWholePage();
      break;
    case "toggleTranslateTheMainPage":
      actions.toggleMainPage();
      break;
    case "toggleOnlyTranslation":
      actions.toggleOnlyTranslation();
      break;
    case "toggleTranslateToThePageEndImmediately":
      actions.togglePageEndImmediately();
      break;
    case "toggleTranslationMask":
      actions.toggleMask();
      break;
    case "toggleMouseHoverTranslateDirectly":
      actions.toggleHoverDirectly();
      break;
    case "toggleVideoSubtitlePreTranslation":
      actions.toggleVideoSubtitlePreTranslation();
      break;
    case "retryAllFailed":
      actions.retryAllFailed();
      break;
  }
}
