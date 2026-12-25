import browser from "webextension-polyfill";

import { setUiLocaleOverride, t } from "../i18n-content";
import type { FeatureContext } from "./context";

const ARXIV_CONTAINER_SELECTOR = ".extra-services .full-text ul";
const ARXIV_OFFICIAL_HTML_SELECTOR = "#latexml-download-link";
const ARXIV_ACTIONS_MARKER = "arxiv-actions";

/** Return true when the hostname belongs to arXiv (root or subdomain). */
export function isArxivHostname(hostname: string): boolean {
  const normalized = hostname.trim().toLowerCase();
  return normalized === "arxiv.org" || normalized.endsWith(".arxiv.org");
}

/** Extract the arXiv paper identifier from an `/abs/...` pathname. */
export function extractArxivPaperId(pathname: string): string | null {
  const match = pathname.match(/^\/abs\/([^?#]+)/);
  if (!match) return null;
  const paperId = match[1]!.replace(/\/+$/, "");
  if (!paperId) return null;
  if (paperId.includes("..") || /[\s\u0000-\u001f\u007f]/.test(paperId)) {
    return null;
  }
  try {
    const decoded = decodeURIComponent(paperId);
    if (decoded.includes("..") || /[\s\u0000-\u001f\u007f]/.test(decoded)) {
      return null;
    }
  } catch {
    return null;
  }
  return paperId;
}

/** Resolve the best HTML reading URL for an arXiv abstract page. */
export function resolveArxivHtmlUrl(
  paperId: string,
  doc: Document = document,
): string {
  const official = doc.querySelector<HTMLAnchorElement>(
    ARXIV_OFFICIAL_HTML_SELECTOR,
  );
  const rawHref = official?.getAttribute("href")?.trim();
  if (rawHref) {
    try {
      const parsed = new URL(rawHref, "https://arxiv.org");
      if (parsed.protocol === "https:" || parsed.protocol === "http:") {
        return parsed.href;
      }
    } catch {
      // Fall back to ar5iv below when href is malformed.
    }
  }
  return `https://ar5iv.labs.arxiv.org/html/${paperId}`;
}

/** Build the extension's built-in bilingual PDF reader URL for an arXiv paper. */
export function resolveArxivPdfReaderUrl(paperId: string): string {
  const cleanId = paperId.replace(/\.pdf$/i, "");
  const pdfUrl = `https://arxiv.org/pdf/${cleanId}.pdf`;
  return browser.runtime.getURL(
    `src/pdf/index.html?file=${encodeURIComponent(pdfUrl)}`,
  );
}

function createActionItem(label: string, href: string): HTMLLIElement {
  const item = document.createElement("li");
  item.dataset.byok = ARXIV_ACTIONS_MARKER;
  item.setAttribute("data-imt", "arxiv-action");
  item.setAttribute("translate", "no");
  item.style.cssText = "margin-top:4px;list-style:none;";

  const link = document.createElement("a");
  link.href = href;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  link.style.cssText = [
    "display:inline-flex",
    "align-items:center",
    "gap:6px",
    "color:#b44726",
    "font-weight:600",
    "text-decoration:none",
  ].join(";");

  const dot = document.createElement("span");
  dot.setAttribute("aria-hidden", "true");
  dot.style.cssText = [
    "display:inline-block",
    "width:6px",
    "height:6px",
    "border-radius:999px",
    "background:#c85a38",
    "flex:none",
  ].join(";");

  const text = document.createElement("span");
  text.textContent = label;

  link.append(dot, text);
  item.append(link);
  return item;
}

/** Inject one-click bilingual HTML & PDF reading links on arXiv `/abs/*` pages. */
export function init(ctx?: FeatureContext): () => void {
  setUiLocaleOverride(ctx?.config?.uiLanguage);
  if (window !== window.top) return () => undefined;
  if (!isArxivHostname(window.location.hostname)) return () => undefined;
  if (!window.location.pathname.startsWith("/abs/")) return () => undefined;

  const paperId = extractArxivPaperId(window.location.pathname);
  if (!paperId) return () => undefined;

  const container = document.querySelector(ARXIV_CONTAINER_SELECTOR);
  if (!container) return () => undefined;

  for (const existing of container.querySelectorAll(
    `[data-byok="${ARXIV_ACTIONS_MARKER}"]`,
  )) {
    existing.remove();
  }

  const htmlItem = createActionItem(
    t("arxiv.bilingualHtml"),
    resolveArxivHtmlUrl(paperId, document),
  );
  const pdfItem = createActionItem(
    t("arxiv.bilingualPdf"),
    resolveArxivPdfReaderUrl(paperId),
  );

  container.append(htmlItem, pdfItem);

  return () => {
    htmlItem.remove();
    pdfItem.remove();
  };
}
