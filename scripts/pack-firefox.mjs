#!/usr/bin/env node
/**
 * Package a Firefox MV3 build (dist-firefox/) into a POSIX-path .xpi archive,
 * and optionally emit a clean reproducible source archive for Mozilla AMO review.
 */

import { Buffer } from "node:buffer";
import { execFileSync } from "node:child_process";
import console from "node:console";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import zlib from "node:zlib";

import { createPosixZipBuffer } from "./pack-crx.mjs";

const ROOT = path.resolve(import.meta.dirname, "..");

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

function createZipFromEntries(entries) {
  const sorted = [...entries].sort((a, b) => a.relPosix.localeCompare(b.relPosix));
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const { relPosix, data } of sorted) {
    const raw = Buffer.isBuffer(data) ? data : Buffer.from(data);
    const nameBuf = Buffer.from(relPosix, "utf8");
    const checksum = crc32(raw);

    const ext = path.extname(relPosix).toLowerCase();
    const shouldStore =
      raw.length < 64 ||
      [".png", ".jpg", ".jpeg", ".webp", ".woff2", ".gz", ".zip", ".xpi"].includes(ext);
    const deflated = shouldStore ? raw : zlib.deflateRawSync(raw, { level: 6 });
    const useStore = shouldStore || deflated.length >= raw.length;
    const method = useStore ? 0 : 8;
    const payload = useStore ? raw : deflated;

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0x0800, 6);
    localHeader.writeUInt16LE(method, 8);
    localHeader.writeUInt16LE(0, 10);
    localHeader.writeUInt16LE(0x5821, 12);
    localHeader.writeUInt32LE(checksum, 14);
    localHeader.writeUInt32LE(payload.length, 18);
    localHeader.writeUInt32LE(raw.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);
    localParts.push(localHeader, nameBuf, payload);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(0x0314, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0x0800, 8);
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
    centralHeader.writeUInt32LE((0o100644 << 16) >>> 0, 38);
    centralHeader.writeUInt32LE(offset, 42);
    centralParts.push(centralHeader, nameBuf);

    offset += localHeader.length + nameBuf.length + payload.length;
  }

  const centralSize = centralParts.reduce((sum, b) => sum + b.length, 0);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(sorted.length, 8);
  eocd.writeUInt16LE(sorted.length, 10);
  eocd.writeUInt32LE(centralSize, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, ...centralParts, eocd]);
}

const BUILD_INPUT_RE =
  /^(?:src\/|public\/|scripts\/|package\.json$|pnpm-lock\.yaml$|tsconfig\.json$|vite(?:\.firefox)?\.config\.ts$|[^/]+\.html$)/;

function listSourceFilesForAmo() {
  let trackedOut;
  let untrackedOut;
  try {
    trackedOut = execFileSync("git", ["ls-files", "--cached", "-z"], {
      cwd: ROOT,
      encoding: "utf8",
      maxBuffer: 32 * 1024 * 1024,
    });
    untrackedOut = execFileSync(
      "git",
      ["ls-files", "--others", "--exclude-standard", "-z"],
      { cwd: ROOT, encoding: "utf8", maxBuffer: 32 * 1024 * 1024 },
    );
  } catch {
    throw new Error(
      "git is required to collect clean tracked source files for AMO bundle.",
    );
  }

  const untrackedBuildInputs = untrackedOut
    .split("\0")
    .filter(Boolean)
    .map((rel) => rel.replace(/\\/g, "/"))
    .filter((rel) => BUILD_INPUT_RE.test(rel));

  if (untrackedBuildInputs.length > 0) {
    throw new Error(
      `Untracked build inputs would be missing from AMO source archive. Stage or commit them first:\n  ${untrackedBuildInputs.join("\n  ")}`,
    );
  }

  return trackedOut
    .split("\0")
    .filter(Boolean)
    .map((rel) => rel.replace(/\\/g, "/"))
    .filter((rel) => {
      if (rel.startsWith(".keys/")) return false;
      if (rel.endsWith(".zip") || rel.endsWith(".crx") || rel.endsWith(".xpi")) {
        return false;
      }
      return (
        fs.existsSync(path.join(ROOT, rel)) &&
        fs.statSync(path.join(ROOT, rel)).isFile()
      );
    });
}

function buildAmoInstructions(version) {
  return `# Reproducible Build Instructions for AMO Review (v${version})

## Environment
- OS: Linux / macOS / Windows
- Node.js: 20.x or 22.x (LTS)
- Package manager: pnpm 10.33.0 (via \`corepack enable\`)

## Build Steps
\`\`\`bash
corepack enable
pnpm install --frozen-lockfile
pnpm build:firefox
node scripts/pack-firefox.mjs
\`\`\`

## Output
- Unpacked Firefox MV3 extension: \`dist-firefox/\`
- Packaged archive: \`byok-translate-v${version}-firefox.xpi\`

## Notes for Reviewers
- All ONNX models (\`public/models/*.onnx\`) and ONNX Runtime Web WASM binaries (\`public/wasm/*.wasm\`, \`*.mjs\`) are bundled offline inside the extension; no executable code is fetched remotely.
- \`dist-firefox/manifest.json\` is generated from \`src/manifest.ts\` via \`vite.firefox.config.ts\`.
- \`pnpm lint:firefox\` runs \`web-ext lint --source-dir dist-firefox\`.
`;
}

function main() {
  const args = new Set(process.argv.slice(2));
  const withSource = args.has("--with-source");
  const distDir = path.join(ROOT, "dist-firefox");

  if (!fs.existsSync(path.join(distDir, "manifest.json"))) {
    console.error(`Missing manifest.json in ${distDir}. Run "npm run build:firefox" first.`);
    process.exit(1);
  }

  const manifest = JSON.parse(
    fs.readFileSync(path.join(distDir, "manifest.json"), "utf8"),
  );
  const version = manifest.version || "0.1.0";
  const geckoId = manifest.browser_specific_settings?.gecko?.id || "";

  const xpiPath = path.join(ROOT, `byok-translate-v${version}-firefox.xpi`);
  const xpiBuffer = createPosixZipBuffer(distDir);
  fs.writeFileSync(xpiPath, xpiBuffer);

  const summary = {
    version,
    geckoId,
    xpiPath,
    xpiBytes: xpiBuffer.length,
  };

  if (withSource) {
    const sourceFiles = listSourceFilesForAmo();
    const entries = sourceFiles.map((rel) => {
      const relPosix = rel.replace(/\\/g, "/");
      return {
        relPosix,
        data: fs.readFileSync(path.join(ROOT, relPosix)),
      };
    });
    entries.push({
      relPosix: "AMO_BUILD_INSTRUCTIONS.md",
      data: Buffer.from(buildAmoInstructions(version), "utf8"),
    });
    const sourceZipPath = path.join(
      ROOT,
      `byok-translate-v${version}-firefox-source.zip`,
    );
    const sourceZipBuffer = createZipFromEntries(entries);
    fs.writeFileSync(sourceZipPath, sourceZipBuffer);
    summary.sourceZipPath = sourceZipPath;
    summary.sourceZipBytes = sourceZipBuffer.length;
    summary.sourceFileCount = entries.length;
  }

  console.log(JSON.stringify(summary, null, 2));
}

if (
  import.meta.url === `file://${process.argv[1]?.replace(/\\/g, "/")}` ||
  process.argv[1]?.endsWith("pack-firefox.mjs")
) {
  main();
}
