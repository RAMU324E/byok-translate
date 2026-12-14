import type { ServiceConfig } from "../../shared/types";

/**
 * Filter translation services for user-facing dropdowns (Popup, Side Panel, PDF, EPUB, Subtitle).
 *
 * Strictly obeys `svc.enabled === true`, while keeping any currently active/selected service ID
 * so a `<select>` never renders an orphaned blank option. Falls back to `google` or the first
 * available entry only if every service is disabled and none of `activeIds` match.
 */
export function getSelectableServiceEntries(
  services: Record<string, ServiceConfig>,
  activeIds: ReadonlyArray<string | undefined> = [],
): Array<[string, ServiceConfig]> {
  const entries = Object.entries(services);
  if (entries.length === 0) return [];

  const activeSet = new Set<string>(
    activeIds.filter(
      (id): id is string => typeof id === "string" && id.trim().length > 0,
    ),
  );

  const selected = entries.filter(
    ([id, svc]) => svc.enabled === true || activeSet.has(id),
  );
  if (selected.length > 0) return selected;

  const google = entries.find(([id]) => id === "google");
  return google ? [google] : [entries[0]!];
}

/**
 * Choose a fallback enabled service ID when disabling or deleting the currently active service.
 * Returns `undefined` if no other service is currently enabled.
 */
export function pickFallbackEnabledService(
  services: Record<string, ServiceConfig>,
  excludeId: string,
): string | undefined {
  if (
    excludeId !== "google" &&
    services.google &&
    services.google.enabled === true
  ) {
    return "google";
  }
  const found = Object.entries(services).find(
    ([id, svc]) => id !== excludeId && svc.enabled === true,
  );
  return found?.[0];
}
