// Publish an update to the existing listed add-on. Never create a new listing.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import console from "node:console";
import { JwtApiAuth, signAddon } from "web-ext/util/submit-addon";

const root = path.resolve(import.meta.dirname, "..");
const amoBaseUrl = "https://addons.mozilla.org/api/v5/";
const id = "byok-translate@ramu324e.github.io";
const readJson = (file) =>
  JSON.parse(
    readFileSync(path.join(root, file), "utf8").replace(/^\uFEFF/, ""),
  );

function readCredentials() {
  try {
    const { apiKey, apiSecret } = readJson(".keys/amo.json");
    if (/^user:\d+:\d+$/.test(apiKey) && apiSecret.trim()) {
      return { apiKey, apiSecret: apiSecret.trim() };
    }
  } catch {
    // A JSON parser error can include part of the secret.
  }
  throw new Error("Check apiKey and apiSecret in .keys/amo.json");
}

async function main() {
  const args = process.argv.slice(2);
  const check = args.length === 1 && args[0] === "--check";
  const [zh, en, reviewer] = args.map((arg) => arg.trim());
  if (!check && (!zh || !en || args.length > 3 || zh.startsWith("--"))) {
    throw new Error(
      'Usage: npm run publish:firefox -- "中文说明" "English notes" [reviewer-notes]',
    );
  }
  const { version } = readJson("package.json");
  if (!/^\d+\.\d+\.\d+$/.test(version))
    throw new Error("Invalid package version");
  const credentials = readCredentials();
  const auth = new JwtApiAuth(credentials);
  async function get(suffix = "") {
    const res = await globalThis.fetch(
      `${amoBaseUrl}addons/addon/${id}/${suffix}`,
      {
        headers: { Authorization: await auth.getAuthHeader() },
        redirect: "error",
        signal: globalThis.AbortSignal.timeout(20000),
      },
    );
    if (suffix && res.status === 404) return null;
    if (!res.ok) throw new Error(`AMO lookup failed: HTTP ${res.status}`);
    return res.json();
  }
  const addon = await get();
  const current = addon.current_version;
  if (addon.guid !== id || !current || !("approval_notes" in current)) {
    throw new Error("Cannot confirm AMO developer access for 译 BYOK");
  }
  console.log(
    `AMO: ${addon.slug}, public ${current.version}, local ${version}`,
  );
  const route = `versions/${version}/`;
  const existing = current.version === version ? current : await get(route);
  if (existing) {
    console.log(
      `${version}: ${existing.file.status}; already submitted, skipping upload.`,
    );
    if (!existing.source)
      throw new Error("Check the missing source archive in AMO.");
    return;
  }
  if (check) return;

  // The source packer reads tracked files from disk, including documentation.
  if (
    execFileSync("git", ["diff", "--name-only", "HEAD", "--"], { cwd: root })
      .length
  ) {
    throw new Error(
      "Run from a clean release commit to avoid uploading unrelated changes.",
    );
  }
  execFileSync(
    process.execPath,
    [process.env.npm_execpath, "run", "pack:firefox"],
    {
      cwd: root,
      stdio: "inherit",
    },
  );
  const manifest = readJson("dist-firefox/manifest.json");
  if (
    manifest.version !== version ||
    manifest.browser_specific_settings?.gecko?.id !== id
  ) {
    throw new Error("Firefox manifest ID or version mismatch");
  }
  const base = path.join(root, `byok-translate-v${version}-firefox`);
  await signAddon({
    ...credentials,
    amoBaseUrl,
    id,
    channel: "listed",
    xpiPath: base + ".xpi",
    submissionSource: base + "-source.zip",
    savedUploadUuidPath: path.join(root, ".keys", "amo-upload-uuid"),
    approvalCheckTimeout: 0,
    metaDataJson: {
      version: {
        release_notes: { "zh-CN": zh, "en-US": en },
        approval_notes: [
          reviewer,
          "Build instructions: AMO_BUILD_INSTRUCTIONS.md in the source archive.",
        ]
          .filter(Boolean)
          .join("\n\n"),
      },
    },
  });
  const submitted = await get(route);
  if (
    !submitted?.source ||
    submitted.channel !== "listed" ||
    !submitted.release_notes?.["zh-CN"] ||
    !submitted.release_notes?.["en-US"]
  ) {
    throw new Error(
      "Submission sent. Check the source and release notes in AMO before retrying.",
    );
  }
  console.log(
    `AMO ${version}: ${submitted.file.status} — source and both locales confirmed.`,
  );
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
