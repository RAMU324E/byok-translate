import { realpathSync } from "node:fs";
import { configDefaults, defineConfig } from "vitest/config";

export default defineConfig({
  define: {
    __TARGET_BROWSER__: JSON.stringify("chrome"),
  },
  // The test server also needs the physical checkout path when launched via an NTFS junction.
  server: { fs: { allow: [realpathSync.native(import.meta.dirname)] } },
  test: {
    environment: "jsdom",
    exclude: [...configDefaults.exclude, "tests/e2e/**"],
  },
});
