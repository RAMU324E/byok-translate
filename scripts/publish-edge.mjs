// Publish an update to the existing Microsoft Edge Add-ons listing via Publish API v1.1.
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import console from "node:console";

const root = path.resolve(import.meta.dirname, "..");
const edgeApiRoot = "https://api.addons.microsoftedge.microsoft.com/v1/products";
const edgeStoreDetailsRoot =
  "https://microsoftedge.microsoft.com/addons/getproductdetailsbycrxid";
const defaultStoreCrxId = "fgkeallddhfbbeieagfipgkamagbfgdb";
const lastOpFile = path.join(root, ".keys", "edge-last-op.json");

const readJson = (filePath) =>
  JSON.parse(readFileSync(filePath, "utf8").replace(/^\uFEFF/, ""));

function readCredentials() {
  try {
    const raw = readJson(path.join(root, ".keys", "edge.json"));
    const productId = String(raw.productId ?? "").trim();
    const clientId = String(raw.clientId ?? "").trim();
    const apiKey = String(raw.apiKey ?? "").trim();
    const expiresOn = raw.expiresOn ? String(raw.expiresOn).trim() : "";
    const storeCrxId =
      String(raw.storeCrxId ?? defaultStoreCrxId).trim() || defaultStoreCrxId;
    if (
      /^[0-9a-f-]{36}$/i.test(productId) &&
      /^[0-9a-f-]{36}$/i.test(clientId) &&
      apiKey.length >= 16
    ) {
      return { productId, clientId, apiKey, expiresOn, storeCrxId };
    }
  } catch {
    // Avoid surfacing raw file contents or secret fragments in parser errors.
  }
  throw new Error(
    "Check productId, clientId, and apiKey in .keys/edge.json",
  );
}

async function fetchPublicStoreDetails(storeCrxId) {
  try {
    const res = await globalThis.fetch(
      `${edgeStoreDetailsRoot}/${encodeURIComponent(storeCrxId)}`,
      {
        method: "GET",
        signal: globalThis.AbortSignal.timeout(15000),
      },
    );
    if (!res.ok) return null;
    const data = await res.json();
    return {
      name: String(data?.name ?? ""),
      version: String(data?.version ?? ""),
      lastUpdateDate: data?.lastUpdateDate ?? null,
    };
  } catch {
    return null;
  }
}

function warnIfExpiringSoon(expiresOn) {
  if (!expiresOn) return;
  const expiryMs = Date.parse(expiresOn);
  if (Number.isNaN(expiryMs)) return;
  const daysLeft = Math.floor((expiryMs - Date.now()) / (24 * 60 * 60 * 1000));
  if (daysLeft < 0) {
    console.warn(
      `Warning: Edge API key expired on ${expiresOn}; regenerate in Partner Center if requests fail.`,
    );
  } else if (daysLeft <= 10) {
    console.warn(
      `Warning: Edge API key expires in ${daysLeft} day(s) (${expiresOn}).`,
    );
  }
}

function extractOperationId(locationHeader) {
  const raw = String(locationHeader ?? "").trim();
  if (!raw) return "";
  const parts = raw.split("/").filter(Boolean);
  return parts[parts.length - 1] ?? "";
}

function authHeaders(creds, extra = {}) {
  return {
    Authorization: `ApiKey ${creds.apiKey}`,
    "X-ClientID": creds.clientId,
    ...extra,
  };
}

async function fetchOperationStatus(creds, kind, operationId) {
  const segment =
    kind === "upload"
      ? `submissions/draft/package/operations/${encodeURIComponent(operationId)}`
      : `submissions/operations/${encodeURIComponent(operationId)}`;
  const url = `${edgeApiRoot}/${encodeURIComponent(creds.productId)}/${segment}`;
  const res = await globalThis.fetch(url, {
    method: "GET",
    headers: authHeaders(creds),
    signal: globalThis.AbortSignal.timeout(30000),
  });
  const text = await res.text();
  let body;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = { raw: text };
  }
  if (!res.ok) {
    throw new Error(
      `Edge ${kind} status lookup failed: HTTP ${res.status} ${JSON.stringify(body)}`,
    );
  }
  return body;
}

async function pollOperation(creds, kind, operationId, maxWaitMs = 300000) {
  const startedAt = Date.now();
  while (true) {
    const result = await fetchOperationStatus(creds, kind, operationId);
    const status = String(result?.status ?? "Unknown");
    console.log(
      `Edge ${kind} operation ${operationId}: ${status}${result?.message ? ` — ${result.message}` : ""}`,
    );
    if (status !== "InProgress") {
      return result;
    }
    if (Date.now() - startedAt > maxWaitMs) {
      throw new Error(
        `Timed out waiting for Edge ${kind} operation ${operationId}`,
      );
    }
    await new Promise((resolve) => globalThis.setTimeout(resolve, 5000));
  }
}

function parseCliArgs(argv) {
  let check = false;
  let notes = "";
  let notesFile = "";
  let zipOverride = "";
  let opId = "";
  let opKind = "publish";

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--check") {
      check = true;
    } else if (arg === "--notes-file" && argv[i + 1]) {
      notesFile = argv[++i];
    } else if (arg === "--zip" && argv[i + 1]) {
      zipOverride = argv[++i];
    } else if (arg === "--operation" && argv[i + 1]) {
      opId = argv[++i];
    } else if (arg === "--kind" && argv[i + 1]) {
      opKind = argv[++i];
    } else if (!arg.startsWith("--") && !notes) {
      notes = arg;
    } else {
      throw new Error(
        'Usage: npm run publish:edge -- "Notes for certification" | --notes-file <path> [--zip <path>] | --check [--operation <id> --kind upload|publish]',
      );
    }
  }

  if (notesFile) {
    notes = readFileSync(notesFile, "utf8").replace(/^\uFEFF/, "").trim();
  } else {
    notes = notes.trim();
  }

  return { check, notes, zipOverride, opId, opKind };
}

async function main() {
  const opts = parseCliArgs(process.argv.slice(2));
  const { version } = readJson(path.join(root, "package.json"));
  if (!/^\d+\.\d+\.\d+$/.test(version)) {
    throw new Error("Invalid package version");
  }
  const creds = readCredentials();
  warnIfExpiringSoon(creds.expiresOn);

  const store = await fetchPublicStoreDetails(creds.storeCrxId);
  const liveVersion = store?.version || "unknown";
  console.log(
    `Edge Store: ${store?.name || "BYOK Translate"} (${creds.storeCrxId}), live ${liveVersion}, local ${version}`,
  );

  if (opts.check) {
    let targetOpId = opts.opId;
    let targetKind = opts.opKind;
    let savedMeta = null;
    if (!targetOpId) {
      try {
        savedMeta = readJson(lastOpFile);
        targetOpId = savedMeta.publishOpId || savedMeta.uploadOpId || "";
        targetKind = savedMeta.publishOpId ? "publish" : "upload";
      } catch {
        savedMeta = null;
      }
    }
    if (liveVersion === version) {
      console.log(`${version}: live on Microsoft Edge Add-ons Store.`);
    }
    if (!targetOpId) {
      return;
    }
    const result = await fetchOperationStatus(creds, targetKind, targetOpId);
    console.log(
      JSON.stringify(
        {
          productId: creds.productId,
          storeCrxId: creds.storeCrxId,
          liveStoreVersion: liveVersion,
          localVersion: version,
          submittedVersion: savedMeta?.version ?? null,
          kind: targetKind,
          operationId: targetOpId,
          result,
        },
        null,
        2,
      ),
    );
    return;
  }

  if (liveVersion === version) {
    console.log(
      `${version}: already live on Microsoft Edge Add-ons Store, skipping upload.`,
    );
    return;
  }

  if (!opts.notes) {
    throw new Error(
      'Provide certification/release notes: npm run publish:edge -- "Notes for certification" (or --notes-file <path>)',
    );
  }

  const zipPath = opts.zipOverride
    ? path.resolve(root, opts.zipOverride)
    : path.join(root, `byok-translate-v${version}.zip`);
  const zipBuffer = readFileSync(zipPath);
  console.log(
    `Uploading ${path.basename(zipPath)} (${zipBuffer.byteLength} bytes) for product ${creds.productId} (v${version})...`,
  );

  const uploadUrl = `${edgeApiRoot}/${encodeURIComponent(creds.productId)}/submissions/draft/package`;
  const uploadRes = await globalThis.fetch(uploadUrl, {
    method: "POST",
    headers: authHeaders(creds, { "Content-Type": "application/zip" }),
    body: zipBuffer,
    signal: globalThis.AbortSignal.timeout(120000),
  });
  const uploadBodyText = await uploadRes.text();
  if (uploadRes.status !== 202) {
    throw new Error(
      `Edge package upload failed: HTTP ${uploadRes.status} ${uploadBodyText}`,
    );
  }
  const uploadOpId = extractOperationId(uploadRes.headers.get("location"));
  if (!uploadOpId) {
    throw new Error("Edge package upload returned 202 without Location header");
  }
  writeFileSync(
    lastOpFile,
    `${JSON.stringify(
      {
        version,
        uploadOpId,
        publishOpId: null,
        submittedAt: new Date().toISOString(),
      },
      null,
      2,
    )}\n`,
    "utf8",
  );
  console.log(`Upload accepted; operationId=${uploadOpId}`);

  const uploadStatus = await pollOperation(creds, "upload", uploadOpId);
  if (uploadStatus?.status !== "Succeeded") {
    throw new Error(
      `Edge package validation did not succeed: ${JSON.stringify(uploadStatus)}`,
    );
  }

  const publishUrl = `${edgeApiRoot}/${encodeURIComponent(creds.productId)}/submissions`;
  console.log(`Submitting draft v${version} for Edge certification...`);
  const publishRes = await globalThis.fetch(publishUrl, {
    method: "POST",
    headers: authHeaders(creds, { "Content-Type": "application/json" }),
    body: JSON.stringify({ notes: opts.notes }),
    signal: globalThis.AbortSignal.timeout(60000),
  });
  const publishBodyText = await publishRes.text();
  if (publishRes.status !== 202) {
    throw new Error(
      `Edge publish request failed: HTTP ${publishRes.status} ${publishBodyText}`,
    );
  }
  const publishOpId = extractOperationId(publishRes.headers.get("location"));
  if (!publishOpId) {
    throw new Error("Edge publish returned 202 without Location header");
  }
  writeFileSync(
    lastOpFile,
    `${JSON.stringify(
      {
        version,
        uploadOpId,
        publishOpId,
        submittedAt: new Date().toISOString(),
      },
      null,
      2,
    )}\n`,
    "utf8",
  );
  console.log(`Publish accepted; operationId=${publishOpId}`);

  const publishStatus = await pollOperation(creds, "publish", publishOpId);
  if (publishStatus?.status !== "Succeeded") {
    throw new Error(
      `Edge publish did not succeed: ${JSON.stringify(publishStatus)}`,
    );
  }
  console.log(
    `Edge Add-ons v${version} submitted cleanly (publishOpId=${publishOpId}).`,
  );
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
