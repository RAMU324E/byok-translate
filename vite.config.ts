import { crx } from "@crxjs/vite-plugin";
import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin } from "vite";

import manifest from "./src/manifest.ts";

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

export default defineConfig({
  define: {
    __TARGET_BROWSER__: JSON.stringify("chrome"),
  },
  plugins: [crx({ manifest }), dedupeOrtWasmPlugin()],
  build: {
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
        offscreen: fileURLToPath(
          new URL("./src/offscreen/offscreen.html", import.meta.url),
        ),
      },
    },
  },
});
