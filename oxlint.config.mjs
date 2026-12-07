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

const jsxAccessibilityErrors = Object.fromEntries(
  Object.entries(base.rules)
    .filter(([id, rule]) => {
      const severity = Array.isArray(rule) ? rule[0] : rule;
      return (
        id.startsWith("jsx-a11y/") &&
        id !== "jsx-a11y/control-has-associated-label" &&
        severity === "warn"
      );
    })
    .map(([id, rule]) => [
      id,
      Array.isArray(rule) ? ["error", ...rule.slice(1)] : "error",
    ]),
);

export default defineConfig({
  extends: [solidBase],
  ignorePatterns: [...ignorePatterns, "**/*.gitignored.*"],
  jsPlugins: ["eslint-plugin-solid", "eslint-plugin-check-file"],
  overrides: [
    { files: ["**/*.tsx"], rules: solid.rules },
    {
      files: ["**/*.{tsx,jsx}"],
      rules: {
        ...jsxAccessibilityErrors,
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
    "no-constant-binary-expression": [
      "error",
      { checkRelationalComparisons: false },
    ],
    "sonarjs/no-all-duplicated-branches": "error",
    "sonarjs/no-duplicated-branches": "error",
    "sonarjs/no-element-overwrite": "error",
    "sonarjs/no-gratuitous-expressions": "error",
    "sonarjs/no-identical-conditions": "error",
    "sonarjs/no-identical-expressions": "error",
    "sonarjs/no-nested-switch": "error",
    "sonarjs/no-unused-collection": "error",
    "sonarjs/no-use-of-empty-return-value": "error",
    "unicorn/consistent-function-scoping": "off",
    "unicorn/prefer-export-from": ["warn", { checkUsedVariables: false }],
    "unicorn/prefer-global-this": "off",
  },
});
