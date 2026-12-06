import base, { ignorePatterns } from "@hasparus/oxlint-config";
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
  settings: {
    "better-tailwindcss": { entryPoint: "src/global-styles/base.css" },
  },
  rules: { "unicorn/consistent-function-scoping": "off" },
});
