import base, { ignorePatterns } from "@hasparus/oxlint-config";
import solid from "eslint-plugin-solid/configs/typescript";
import { defineConfig } from "oxlint";

const solidBase = {
  ...base,
  plugins: base.plugins.filter((plugin) => plugin !== "react"),
  rules: Object.fromEntries(
    Object.entries(base.rules).filter(([id]) => !id.startsWith("react/")),
  ),
};

export default defineConfig({
  extends: [solidBase],
  ignorePatterns: [...ignorePatterns, "**/*.gitignored.*"],
  jsPlugins: ["eslint-plugin-solid", "eslint-plugin-check-file"],
  overrides: [
    { files: ["**/*.tsx"], rules: solid.rules },
    {
      files: ["**/*.{tsx,jsx}"],
      rules: {
        "better-tailwindcss/no-unknown-classes": [
          "error",
          {
            ignore: ["^zaduma-", "^te-", "^rm-arrow$", "^contains-task-list$"],
          },
        ],
      },
    },
    {
      files: ["src/**/*.ts"],
      rules: {
        "check-file/filename-blocklist": ["error", { "**/*.ts": "*.tsx" }],
      },
    },
    {
      files: ["src/**/*.{d,xml,txt,md}.ts"],
      rules: { "check-file/filename-blocklist": "off" },
    },
  ],
  settings: {
    "better-tailwindcss": { entryPoint: "src/global-styles/base.css" },
  },
  rules: {
    "unicorn/consistent-function-scoping": "off",
    "unicorn/prefer-global-this": "off",
  },
});
