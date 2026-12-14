import { crx, type ManifestV3Export } from "@crxjs/vite-plugin";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build as viteBuild, defineConfig, type ConfigEnv, type Plugin } from "vite";

import chromeManifest from "./src/manifest.ts";

/**
 * onnxruntime-web loads its WASM from public/wasm/ via ort.env.wasm.wasmPaths;
 * drop the duplicate hashed WASM asset that Vite's bundler emits under assets/.
 */
function dedupeOrtWasmPlugin(): Plugin {
  return {
    name: "dedupe-ort-wasm",
    generateBundle(_options, bundle) {
      for (const fileName of Object.keys(bundle)) {
        if (/^assets\/ort-wasm-simd-threaded.*\.wasm$/i.test(fileName)) {
          delete bundle[fileName];
        }
      }
    },
  };
}

export const FIREFOX_EXTENSION_ID = "byok-translate@ramu324e.github.io";
export const FIREFOX_MIN_VERSION = "140.0";
export const FIREFOX_ANDROID_MIN_VERSION = "142.0";

interface ExtensionManifestLike {
  manifest_version: number;
  name: string;
  version: string;
  [key: string]: unknown;
}

interface FirefoxBackground {
  scripts: string[];
  persistent: false;
}

interface FirefoxSidebarAction {
  default_panel: string;
  default_title: string;
}

export interface FirefoxManifest extends ExtensionManifestLike {
  background?: FirefoxBackground;
  browser_specific_settings: {
    gecko: {
      id: string;
      [key: string]: unknown;
    };
    [key: string]: unknown;
  };
  sidebar_action?: FirefoxSidebarAction;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stringArray(value: unknown): string[] | undefined {
  if (
    !Array.isArray(value) ||
    !value.every((item) => typeof item === "string")
  ) {
    return undefined;
  }
  return [...value];
}

function firefoxBackground(value: unknown): FirefoxBackground | undefined {
  if (value === undefined) return undefined;
  if (!isRecord(value))
    throw new TypeError("Manifest background must be an object");

  const serviceWorker = value.service_worker;
  const scripts = stringArray(value.scripts);
  if (typeof serviceWorker === "string") {
    return { scripts: [serviceWorker], persistent: false };
  }
  if (scripts && scripts.length > 0) {
    return { scripts, persistent: false };
  }

  throw new TypeError("Manifest background needs a service_worker or scripts");
}

export function getSidePanelPath(
  manifest: ExtensionManifestLike,
): string | undefined {
  const sidePanel = manifest.side_panel;
  if (!isRecord(sidePanel)) return undefined;
  return typeof sidePanel.default_path === "string" &&
    sidePanel.default_path.length > 0
    ? sidePanel.default_path
    : undefined;
}

export function transformFirefoxManifest(
  manifest: ExtensionManifestLike,
): FirefoxManifest {
  const background = manifest.background;
  const browserSpecificSettings = manifest.browser_specific_settings;
  const rest = { ...manifest };
  delete rest.background;
  delete rest.browser_specific_settings;
  delete rest.side_panel;
  delete rest.sidebar_action;
  if (Array.isArray(rest.permissions)) {
    rest.permissions = rest.permissions.filter(
      (permission) => permission !== "sidePanel" && permission !== "offscreen",
    );
  }
  if (Array.isArray(rest.optional_permissions)) {
    const filteredOptional = rest.optional_permissions.filter(
      (permission) => permission !== "sidePanel" && permission !== "offscreen",
    );
    if (filteredOptional.length > 0) {
      rest.optional_permissions = filteredOptional;
    } else {
      delete rest.optional_permissions;
    }
  }
  const currentSettings = isRecord(browserSpecificSettings)
    ? browserSpecificSettings
    : {};
  const currentGecko = isRecord(currentSettings.gecko)
    ? currentSettings.gecko
    : {};
  const currentGeckoAndroid = isRecord(currentSettings.gecko_android)
    ? currentSettings.gecko_android
    : {};
  const sidePanelPath = getSidePanelPath(manifest);
  const convertedBackground = firefoxBackground(background);

  return {
    ...rest,
    ...(convertedBackground ? { background: convertedBackground } : {}),
    browser_specific_settings: {
      ...currentSettings,
      gecko: {
        strict_min_version: FIREFOX_MIN_VERSION,
        ...currentGecko,
        id: FIREFOX_EXTENSION_ID,
        data_collection_permissions: {
          required: ["websiteContent"],
        },
      },
      gecko_android: {
        strict_min_version: FIREFOX_ANDROID_MIN_VERSION,
        ...currentGeckoAndroid,
      },
    },
    ...(sidePanelPath
      ? {
          sidebar_action: {
            default_panel: sidePanelPath,
            default_title: manifest.name,
          },
        }
      : {}),
  };
}

async function resolveChromeManifest(
  env: ConfigEnv,
): Promise<ExtensionManifestLike> {
  const resolved = await (typeof chromeManifest === "function"
    ? chromeManifest(env)
    : chromeManifest);
  return resolved as unknown as ExtensionManifestLike;
}

/**
 * CRXJS emits an async dynamic `import(chrome.runtime.getURL(...))` loader for
 * content scripts, which Firefox 162+ blocks on strict CSP / Trusted Types pages
 * (e.g. YouTube). Build `src/content/index.ts` as a self-contained classic IIFE
 * in `dist-firefox/content-script.js` and point the Firefox manifest directly at it.
 */
function firefoxStandaloneContentPlugin(): Plugin {
  const rootDir = fileURLToPath(new URL(".", import.meta.url));
  let outDir = path.join(rootDir, "dist-firefox");
  const entryPath = path.join(rootDir, "src/content/index.ts");

  return {
    name: "firefox-standalone-content-iife",
    configResolved(resolved) {
      outDir = path.resolve(resolved.root, resolved.build.outDir);
    },
    async closeBundle() {
      const manifestPath = path.join(outDir, "manifest.json");
      if (!fs.existsSync(manifestPath)) return;

      const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8")) as {
        content_scripts?: Array<{ js?: string[] }>;
        web_accessible_resources?: Array<{ matches: string[]; resources: string[] }>;
      };

      const oldLoaderFiles = new Set<string>();
      for (const cs of manifest.content_scripts ?? []) {
        for (const jsFile of cs.js ?? []) {
          if (jsFile.includes("index.ts-loader")) {
            oldLoaderFiles.add(jsFile);
          }
        }
      }

      await viteBuild({
        configFile: false,
        root: rootDir,
        logLevel: "warn",
        define: {
          __TARGET_BROWSER__: JSON.stringify("firefox"),
        },
        plugins: [
          {
            name: "resolve-main-world-script-path",
            enforce: "pre",
            resolveId(id) {
              if (
                id.endsWith("main-world?script&iife") ||
                id.endsWith("main-world.ts?script&iife")
              ) {
                return "\0byok-main-world-path";
              }
              return null;
            },
            load(id) {
              if (id === "\0byok-main-world-path") {
                return 'export default "src/content/features/subtitle/main-world.js";';
              }
              return null;
            },
          },
        ],
        build: {
          outDir,
          emptyOutDir: false,
          copyPublicDir: false,
          minify: true,
          lib: {
            entry: entryPath,
            formats: ["iife"],
            name: "ByokContentScript",
            fileName: () => "content-script.js",
          },
          rollupOptions: {
            output: {
              inlineDynamicImports: true,
            },
          },
        },
      });

      for (const cs of manifest.content_scripts ?? []) {
        if (cs.js?.some((f) => f.includes("index.ts-loader"))) {
          cs.js = ["content-script.js"];
        }
      }

      if (Array.isArray(manifest.web_accessible_resources)) {
        const keepPatterns = new Set([
          "src/pdf/index.html",
          "icons/*",
          "src/content/features/subtitle/main-world.js",
        ]);
        manifest.web_accessible_resources = manifest.web_accessible_resources
          .map((entry) => ({
            ...entry,
            resources: entry.resources.filter((r) => keepPatterns.has(r)),
          }))
          .filter((entry) => entry.resources.length > 0);
      }

      fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");

      for (const rel of oldLoaderFiles) {
        const full = path.join(outDir, rel);
        if (fs.existsSync(full)) fs.rmSync(full, { force: true });
      }
      const assetsDir = path.join(outDir, "assets");
      if (fs.existsSync(assetsDir)) {
        for (const name of fs.readdirSync(assetsDir)) {
          if (/^index\.ts-[A-Za-z0-9_-]+\.js$/.test(name)) {
            fs.rmSync(path.join(assetsDir, name), { force: true });
          }
        }
      }
    },
  };
}

export default defineConfig(async (env) => {
  const sourceManifest = await resolveChromeManifest(env);
  const sidePanelPath = getSidePanelPath(sourceManifest);
  const manifest = transformFirefoxManifest(sourceManifest);

  return {
    define: {
      __TARGET_BROWSER__: JSON.stringify("firefox"),
    },
    plugins: [
      crx({
        browser: "firefox",
        manifest: manifest as unknown as ManifestV3Export,
      }),
      dedupeOrtWasmPlugin(),
      firefoxStandaloneContentPlugin(),
    ],
    build: {
      outDir: "dist-firefox",
      emptyOutDir: true,
      rollupOptions: {
        input: {
          pdf: fileURLToPath(new URL("./src/pdf/index.html", import.meta.url)),
          subtitleFile: fileURLToPath(
            new URL("./src/subtitle-file/index.html", import.meta.url),
          ),
          mangaStudio: fileURLToPath(
            new URL("./src/manga-studio/index.html", import.meta.url),
          ),
          epub: fileURLToPath(
            new URL("./src/epub/index.html", import.meta.url),
          ),
          ...(sidePanelPath
            ? {
                sidePanel: fileURLToPath(
                  new URL(`./${sidePanelPath}`, import.meta.url),
                ),
              }
            : {}),
        },
      },
    },
  };
});
