#!/usr/bin/env node
/**
 * Build POSIX-path .zip and signed CRX3 (.crx) packages from a Vite build.
 *
 * Uses strictly forward-slash ("/") ZIP entry names so both desktop and
 * Android Chromium browsers (Edge Canary, Mises, Lemur) unpack cleanly.
 * Private RSA-2048 key is persisted locally at .keys/byok-translate.pem
 * (gitignored) so future upgrades keep a stable Chrome Extension ID.
 */

import { Buffer } from "node:buffer";
import console from "node:console";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import zlib from "node:zlib";

const ROOT = path.resolve(import.meta.dirname, "..");
const KEY_DIR = path.join(ROOT, ".keys");
const KEY_PATH = path.join(KEY_DIR, "byok-translate.pem");

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = CRC32_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

const EXCLUDED_DIRS = new Set(["_metadata"]);
const EXCLUDED_FILES = new Set([".DS_Store", "Thumbs.db"]);

function collectFiles(dir, baseDir = dir) {
  const entries = [];
  for (const dirent of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, dirent.name);
    if (dirent.isDirectory()) {
      if (EXCLUDED_DIRS.has(dirent.name)) continue;
      entries.push(...collectFiles(fullPath, baseDir));
    } else if (dirent.isFile()) {
      if (EXCLUDED_FILES.has(dirent.name)) continue;
      const relPosix = path
        .relative(baseDir, fullPath)
        .split(path.sep)
        .join("/");
      entries.push({ fullPath, relPosix });
    }
  }
  entries.sort((a, b) => a.relPosix.localeCompare(b.relPosix));
  return entries;
}

export function createPosixZipBuffer(sourceDir) {
  const files = collectFiles(sourceDir);
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const { fullPath, relPosix } of files) {
    const raw = fs.readFileSync(fullPath);
    const nameBuf = Buffer.from(relPosix, "utf8");
    const checksum = crc32(raw);

    // Store already-compressed assets (png/webp/woff2/onnx) without re-deflating for faster mobile unpack
    const ext = path.extname(relPosix).toLowerCase();
    const shouldStore =
      raw.length < 64 ||
      [".png", ".jpg", ".jpeg", ".webp", ".woff2", ".gz", ".zip"].includes(ext);
    const deflated = shouldStore ? raw : zlib.deflateRawSync(raw, { level: 6 });
    const useStore = shouldStore || deflated.length >= raw.length;
    const method = useStore ? 0 : 8;
    const payload = useStore ? raw : deflated;

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0); // Local file header signature
    localHeader.writeUInt16LE(20, 4); // Version needed (2.0)
    localHeader.writeUInt16LE(0x0800, 6); // UTF-8 flag
    localHeader.writeUInt16LE(method, 8);
    localHeader.writeUInt16LE(0, 10); // Mod time
    localHeader.writeUInt16LE(0x5821, 12); // Mod date (deterministic)
    localHeader.writeUInt32LE(checksum, 14);
    localHeader.writeUInt32LE(payload.length, 18);
    localHeader.writeUInt32LE(raw.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);

    localParts.push(localHeader, nameBuf, payload);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0); // Central directory header signature
    centralHeader.writeUInt16LE(0x0314, 4); // Version made by: Unix (3), ZIP 2.0
    centralHeader.writeUInt16LE(20, 6); // Version needed
    centralHeader.writeUInt16LE(0x0800, 8); // UTF-8 flag
    centralHeader.writeUInt16LE(method, 10);
    centralHeader.writeUInt16LE(0, 12);
    centralHeader.writeUInt16LE(0x5821, 14);
    centralHeader.writeUInt32LE(checksum, 16);
    centralHeader.writeUInt32LE(payload.length, 20);
    centralHeader.writeUInt32LE(raw.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE((0o100644 << 16) >>> 0, 38); // Unix file permissions 0644
    centralHeader.writeUInt32LE(offset, 42);

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + payload.length;
  }

  const centralSize = centralParts.reduce((sum, b) => sum + b.length, 0);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(centralSize, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, ...centralParts, eocd]);
}

function encodeVarint(num) {
  const bytes = [];
  let n = num >>> 0;
  while (n >= 0x80) {
    bytes.push((n & 0x7f) | 0x80);
    n >>>= 7;
  }
  bytes.push(n);
  return Buffer.from(bytes);
}

function encodeLengthDelimitedField(fieldNumber, payload) {
  const tag = encodeVarint((fieldNumber << 3) | 2);
  const len = encodeVarint(payload.length);
  return Buffer.concat([tag, len, payload]);
}

export function crxIdToExtensionId(crxIdBytes) {
  let id = "";
  for (const byte of crxIdBytes) {
    id += String.fromCharCode(97 + ((byte >> 4) & 0x0f));
    id += String.fromCharCode(97 + (byte & 0x0f));
  }
  return id;
}

export function loadOrCreatePrivateKey(keyPath = KEY_PATH) {
  if (fs.existsSync(keyPath)) {
    return crypto.createPrivateKey(fs.readFileSync(keyPath, "utf8"));
  }
  fs.mkdirSync(path.dirname(keyPath), { recursive: true });
  const { privateKey } = crypto.generateKeyPairSync("rsa", {
    modulusLength: 2048,
  });
  const pem = privateKey.export({ type: "pkcs8", format: "pem" });
  fs.writeFileSync(keyPath, pem, { mode: 0o600 });
  return privateKey;
}

export function createCrx3Buffer(zipBuffer, privateKey) {
  const publicKeyDer = crypto
    .createPublicKey(privateKey)
    .export({ type: "spki", format: "der" });
  const crxId = crypto.createHash("sha256").update(publicKeyDer).digest().subarray(0, 16);

  // SignedData { bytes crx_id = 1; }
  const signedHeaderData = encodeLengthDelimitedField(1, crxId);

  // Signature payload: "CRX3 SignedData\0" + uint32le(signedHeaderData.length) + signedHeaderData + zipBuffer
  const prefix = Buffer.from("CRX3 SignedData\0", "ascii");
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32LE(signedHeaderData.length, 0);

  const signer = crypto.createSign("RSA-SHA256");
  signer.update(prefix);
  signer.update(lenBuf);
  signer.update(signedHeaderData);
  signer.update(zipBuffer);
  const signature = signer.sign(privateKey);

  // AsymmetricKeyProof { bytes public_key = 1; bytes signature = 2; }
  const proof = Buffer.concat([
    encodeLengthDelimitedField(1, publicKeyDer),
    encodeLengthDelimitedField(2, signature),
  ]);

  // CrxFileHeader { repeated AsymmetricKeyProof sha256_with_rsa = 2; bytes signed_header_data = 10000; }
  const crxHeader = Buffer.concat([
    encodeLengthDelimitedField(2, proof),
    encodeLengthDelimitedField(10000, signedHeaderData),
  ]);

  const preamble = Buffer.alloc(12);
  preamble.write("Cr24", 0, "ascii");
  preamble.writeUInt32LE(3, 4);
  preamble.writeUInt32LE(crxHeader.length, 8);

  return {
    crxBuffer: Buffer.concat([preamble, crxHeader, zipBuffer]),
    extensionId: crxIdToExtensionId(crxId),
  };
}

function main() {
  // Keep release builds separate from dist/ loaded by a running browser.
  const release = process.argv[2] === "--release";
  const distDir = path.join(ROOT, release ? "dist-release" : "dist");
  const output = process.argv[release ? 3 : 2];
  if (!fs.existsSync(path.join(distDir, "manifest.json"))) {
    console.error(`Missing manifest.json in ${distDir}. Build the extension first.`);
    process.exit(1);
  }
  const manifest = JSON.parse(
    fs.readFileSync(path.join(distDir, "manifest.json"), "utf8"),
  );
  const version = manifest.version || "0.1.0";
  const outDir = output ? path.resolve(output) : ROOT;
  fs.mkdirSync(outDir, { recursive: true });

  const zipPath = path.join(outDir, `byok-translate-v${version}.zip`);
  const crxPath = path.join(outDir, `byok-translate-v${version}.crx`);

  const zipBuffer = createPosixZipBuffer(distDir);
  fs.writeFileSync(zipPath, zipBuffer);

  const privateKey = loadOrCreatePrivateKey();
  const { crxBuffer, extensionId } = createCrx3Buffer(zipBuffer, privateKey);
  fs.writeFileSync(crxPath, crxBuffer);

  console.log(
    JSON.stringify(
      {
        version,
        extensionId,
        zipPath,
        zipBytes: zipBuffer.length,
        crxPath,
        crxBytes: crxBuffer.length,
      },
      null,
      2,
    ),
  );
}

if (import.meta.url === `file://${process.argv[1]?.replace(/\\/g, "/")}` ||
    process.argv[1]?.endsWith("pack-crx.mjs")) {
  main();
}
