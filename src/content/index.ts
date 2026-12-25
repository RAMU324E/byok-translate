import { isBlockedSiteUrl, resolveEffectiveFrameUrl } from "./bailout";
import { init } from "./controller";
import { installEarlySubtitleCapture } from "./features/subtitle/capture-bridge";
import { collectEarlySubtitleCapturePatterns } from "./features/subtitle/early-patterns";

const CONTENT_BOOTSTRAPPED_KEY = "__byokTranslateContentBootstrapped";
const contentGlobal = globalThis as Record<string, unknown>;

if (
  !contentGlobal[CONTENT_BOOTSTRAPPED_KEY] &&
  !isBlockedSiteUrl(resolveEffectiveFrameUrl(window, document))
) {
  contentGlobal[CONTENT_BOOTSTRAPPED_KEY] = true;

  const earlyPatterns = collectEarlySubtitleCapturePatterns(
    window.location.href,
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
