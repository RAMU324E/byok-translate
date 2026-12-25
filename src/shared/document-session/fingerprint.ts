import type { DocumentKind } from "./types";

const textEncoder = new TextEncoder();

const HEX_TABLE: readonly string[] = Array.from({ length: 256 }, (_, index) =>
  index.toString(16).padStart(2, "0"),
);

function bufferToHex(buffer: ArrayBuffer): string {
  const view = new Uint8Array(buffer);
  let out = "";
  for (let i = 0; i < view.length; i += 1) {
    out += HEX_TABLE[view[i]!];
  }
  return out;
}

function isSharedArrayBuffer(buffer: ArrayBufferLike): boolean {
  return (
    (typeof SharedArrayBuffer !== "undefined" &&
      buffer instanceof SharedArrayBuffer) ||
    Object.prototype.toString.call(buffer) === "[object SharedArrayBuffer]"
  );
}

/**
 * Computes a lowercase 64-character SHA-256 hex digest over binary bytes.
 * Avoids copying large buffers by passing an exact typed-array view over
 * `[byteOffset, byteOffset + byteLength)` directly to WebCrypto.
 */
export async function computeBytesSha256(
  bytes: Uint8Array | ArrayBuffer,
): Promise<string> {
  let source: BufferSource;
  if (ArrayBuffer.isView(bytes)) {
    if (isSharedArrayBuffer(bytes.buffer)) {
      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      source = copy;
    } else {
      source = new Uint8Array(
        bytes.buffer as ArrayBuffer,
        bytes.byteOffset,
        bytes.byteLength,
      );
    }
  } else {
    source = bytes;
  }

  const digest = await globalThis.crypto.subtle.digest("SHA-256", source);
  return bufferToHex(digest);
}

/** UTF-8 encodes a string and computes its lowercase 64-character SHA-256 hex digest. */
export async function computeStringSha256(text: string): Promise<string> {
  return computeBytesSha256(textEncoder.encode(text));
}

/** Collapses contiguous whitespace into a single ASCII space and trims leading/trailing whitespace. */
export function normalizeAnchorText(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

/**
 * Computes a deterministic 8-character lowercase hex 32-bit FNV-1a hash
 * over the UTF-8 bytes of `normalizeAnchorText(text)`.
 */
export function fnv1aHex(text: string): string {
  const normalized = normalizeAnchorText(text);
  const bytes = textEncoder.encode(normalized);
  let hash = 0x811c9dc5;
  for (let i = 0; i < bytes.length; i += 1) {
    hash ^= bytes[i]!;
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

/**
 * Strips query parameters, hash fragments, and embedded credentials from `http:`/`https:` URLs
 * so temporary presigned tokens (e.g. S3/CloudFront query strings) are never persisted.
 * Non-HTTP(S) or malformed URLs are dropped (`undefined`).
 */
export function sanitizeDocumentSourceUrl(
  rawUrl?: string,
): string | undefined {
  if (typeof rawUrl !== "string") return undefined;
  const trimmed = rawUrl.trim();
  if (!trimmed) return undefined;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return undefined;
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return undefined;
  }

  parsed.username = "";
  parsed.password = "";
  parsed.search = "";
  parsed.hash = "";
  return parsed.toString();
}

/** Formats the canonical composite primary key for a document session record. */
export function buildDocumentSessionKey(
  docType: DocumentKind,
  docHash: string,
  targetLanguage: string,
): string {
  return `${docType}:${docHash}:${targetLanguage}`;
}
