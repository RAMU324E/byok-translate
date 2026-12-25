import eslint from "@eslint/js";
import tseslint from "typescript-eslint";

export default tseslint.config(
  {
    ignores: [
      "dist/**",
      "dist-firefox/**",
      "dist-userscript/**",
      "node_modules/**",
      ".vite/**",
    ],
  },
  eslint.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ["**/*.ts", "**/*.tsx"],
    rules: {
      "@typescript-eslint/consistent-type-imports": "error",
    },
  },
  {
    files: ["src/content/**/*.{ts,tsx}"],
    ignores: ["src/content/**/*.test.{ts,tsx}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: [
                "**/ui/shared/i18n*",
                "../**/ui/shared/i18n*",
                "../../**/ui/shared/i18n*",
                "../../../**/ui/shared/i18n*",
              ],
              message:
                "Do not import src/ui/shared/i18n into content scripts; import from src/content/i18n-content instead.",
            },
          ],
        },
      ],
    },
  },
);
