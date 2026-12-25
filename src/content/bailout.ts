import { isBlockedSiteUrl as isSharedBlockedSiteUrl } from "../shared/blocked-sites";

const BAILOUT_HOSTS: readonly string[] = [
  "challenges.cloudflare.com",
  "login.dingtalk.com",
  "open.weixin.qq.com",
  "js.stripe.com",
  "checkout.stripe.com",
  "hooks.stripe.com",
  "m.stripe.network",
  "doubleclick.net",
  "googlesyndication.com",
  "pubmatic.com",
  "criteo.com",
  "taboola.com",
  "outbrain.com",
  "imasdk.googleapis.com",
];

const BLOCKED_INTERNAL_PROTOCOLS = new Set<string>([
  "chrome:",
  "chrome-extension:",
  "moz-extension:",
  "safari-web-extension:",
  "edge:",
  "brave:",
  "opera:",
  "vivaldi:",
  "devtools:",
  "view-source:",
  "chrome-error:",
  "chrome-search:",
  "chrome-untrusted:",
]);

function hostMatchesDomain(hostname: string, domain: string): boolean {
  const lower = hostname.toLowerCase();
  return lower === domain || lower.endsWith(`.${domain}`);
}

/**
 * Pure URL/host/path check shared by `document_start` bailout and `shouldBailoutFrame`.
 * Never inspects window dimensions or DOM state.
 */
export function isBailoutHostOrPath(
  hostname: string,
  pathname: string,
): boolean {
  if (
    pathname.startsWith("/cdn-cgi/challenge-platform/") ||
    pathname.toLowerCase().startsWith("/cdn-cgi/challenge-platform/")
  ) {
    return true;
  }
  if (hostname) {
    for (const domain of BAILOUT_HOSTS) {
      if (hostMatchesDomain(hostname, domain)) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Zero-DOM URL hard-block check safe for `document_start`:
 * blocks Cloudflare challenge frames, payment/OAuth/ad iframes, sensitive bank
 * & translator portals, and browser/extension internal URLs while allowing
 * normal web/video/manga pages and `about:blank` / `about:srcdoc` fallback URLs.
 */
export function isBlockedSiteUrl(url: string): boolean {
  if (!url) return false;
  const trimmed = url.trim();
  if (!trimmed) return false;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return false;
  }

  const protocol = parsed.protocol.toLowerCase();
  if (protocol === "about:") {
    return !/^about:(?:blank|srcdoc)(?:[?#]|$)/i.test(trimmed);
  }
  if (protocol === "blob:") {
    const inner = trimmed.slice(5);
    return inner ? isBlockedSiteUrl(inner) : false;
  }
  if (BLOCKED_INTERNAL_PROTOCOLS.has(protocol)) {
    return true;
  }
  if (protocol !== "http:" && protocol !== "https:") {
    return false;
  }

  if (isSharedBlockedSiteUrl(trimmed)) {
    return true;
  }

  return isBailoutHostOrPath(parsed.hostname, parsed.pathname);
}

/**
 * Resolve the effective document URL for `about:blank`, `about:srcdoc`, or
 * `blob:` child frames so rule lookup and blocked-site checks inherit parent origin.
 */
export function resolveEffectiveFrameUrl(
  win: Window = window,
  doc: Document = document,
): string {
  let href: string;
  try {
    href = win.location?.href ?? "";
  } catch {
    return "";
  }

  if (
    href &&
    href !== "about:blank" &&
    href !== "about:srcdoc" &&
    !href.startsWith("about:") &&
    !href.startsWith("blob:")
  ) {
    return href;
  }

  try {
    const ancestorOrigin = win.location?.ancestorOrigins?.[0];
    if (ancestorOrigin && ancestorOrigin !== "null") {
      try {
        const parentHref = win.parent?.location?.href;
        if (
          parentHref &&
          !parentHref.startsWith("about:") &&
          !parentHref.startsWith("blob:")
        ) {
          return parentHref;
        }
      } catch {
        // Cross-origin parent; fall back to ancestorOrigin below.
      }
      return `${ancestorOrigin}/`;
    }
  } catch {
    // ancestorOrigins unavailable.
  }

  try {
    const parentHref = win.parent?.location?.href;
    if (
      parentHref &&
      !parentHref.startsWith("about:") &&
      !parentHref.startsWith("blob:")
    ) {
      return parentHref;
    }
  } catch {
    // Cross-origin parent.
  }

  try {
    if (
      doc?.referrer &&
      !doc.referrer.startsWith("about:") &&
      !doc.referrer.startsWith("blob:")
    ) {
      return doc.referrer;
    }
  } catch {
    // Referrer unavailable.
  }

  return href;
}
