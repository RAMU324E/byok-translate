import { init } from "./controller";
import { matchingSubtitleAdapters } from "./features/subtitle/adapters";
import { installEarlySubtitleCapture } from "./features/subtitle/capture-bridge";

const CONTENT_BOOTSTRAPPED_KEY = "__byokTranslateContentBootstrapped";
const contentGlobal = globalThis as Record<string, unknown>;

if (!contentGlobal[CONTENT_BOOTSTRAPPED_KEY]) {
  contentGlobal[CONTENT_BOOTSTRAPPED_KEY] = true;

  const earlyPatterns = matchingSubtitleAdapters(window.location.href).flatMap(
    (adapter) => adapter.capturePatterns,
  );
  installEarlySubtitleCapture(earlyPatterns);

  const bootstrap = (): void => {
    void init();
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", bootstrap, { once: true });
  } else {
    bootstrap();
  }
}
