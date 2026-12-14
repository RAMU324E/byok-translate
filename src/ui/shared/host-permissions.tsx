import { useEffect, useState } from "preact/hooks";
import browser from "webextension-polyfill";

import { Button } from "./components";
import { t } from "./i18n";

const ALL_URLS_ORIGINS = ["<all_urls>"];

export function isFirefoxHostPermissionsEnv(): boolean {
  if (typeof __TARGET_BROWSER__ !== "undefined" && __TARGET_BROWSER__ === "firefox") {
    return true;
  }
  try {
    const baseUrl = browser.runtime?.getURL?.("") ?? "";
    return baseUrl.startsWith("moz-extension://");
  } catch {
    return false;
  }
}

export async function hasAllUrlsHostPermission(): Promise<boolean> {
  if (!isFirefoxHostPermissionsEnv()) return true;
  const perms = browser.permissions;
  if (!perms?.contains) return true;
  try {
    return Boolean(await perms.contains({ origins: ALL_URLS_ORIGINS }));
  } catch {
    return true;
  }
}

export async function requestAllUrlsHostPermission(): Promise<boolean> {
  const perms = browser.permissions;
  if (!perms?.request) return false;
  try {
    return Boolean(await perms.request({ origins: ALL_URLS_ORIGINS }));
  } catch {
    return false;
  }
}

export function HostPermissionBanner({
  compact = false,
  onGranted,
}: {
  compact?: boolean;
  onGranted?: () => void;
}): preact.JSX.Element | null {
  const firefoxEnv = isFirefoxHostPermissionsEnv();
  const [missing, setMissing] = useState(false);
  const [requesting, setRequesting] = useState(false);
  const [denied, setDenied] = useState(false);

  useEffect(() => {
    if (!firefoxEnv) return;
    let active = true;
    const refresh = (): void => {
      void hasAllUrlsHostPermission().then((granted) => {
        if (!active) return;
        setMissing(!granted);
        if (granted) setDenied(false);
      });
    };
    refresh();
    const perms = browser.permissions;
    const onAdded = (): void => refresh();
    const onRemoved = (): void => refresh();
    perms?.onAdded?.addListener?.(onAdded);
    perms?.onRemoved?.addListener?.(onRemoved);
    return () => {
      active = false;
      perms?.onAdded?.removeListener?.(onAdded);
      perms?.onRemoved?.removeListener?.(onRemoved);
    };
  }, [firefoxEnv]);

  if (!firefoxEnv || !missing) return null;

  const handleGrant = (): void => {
    setRequesting(true);
    setDenied(false);
    // Call browser.permissions.request directly in the click handler to satisfy
    // Firefox's strict user-gesture requirement.
    void requestAllUrlsHostPermission()
      .then((granted) => {
        setRequesting(false);
        if (granted) {
          setMissing(false);
          setDenied(false);
          onGranted?.();
        } else {
          setDenied(true);
        }
      })
      .catch(() => {
        setRequesting(false);
        setDenied(true);
      });
  };

  return (
    <section
      role="region"
      aria-label={t("permissions.hostBannerTitle")}
      class={`host-perm-banner${compact ? " host-perm-banner-compact" : ""}`}
    >
      <div class="host-perm-banner-copy">
        <strong>{t("permissions.hostBannerTitle")}</strong>
        <p>{t("permissions.hostBannerDesc")}</p>
        {denied && (
          <p role="alert" class="ui-status ui-status-error">
            {t("permissions.grantFailed")}
          </p>
        )}
      </div>
      <Button
        variant="primary"
        disabled={requesting}
        onClick={handleGrant}
      >
        {t("permissions.grantNow")}
      </Button>
    </section>
  );
}
