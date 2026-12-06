import astro from "@hasparus/eslint-config/astro";

export default [
  { ignores: ["**/*.mdx", "**/*.md", "**/*.gitignored.*"] },

  ...astro,

  {
    settings: {
      "better-tailwindcss": { entryPoint: "src/global-styles/base.css" },
    },
  },

  {
    rules: { "unicorn/consistent-function-scoping": "off" },
  },
  {
    files: ["**/*.tsx"],
    rules: { "react/no-unstable-nested-components": "off" },
  },
];
