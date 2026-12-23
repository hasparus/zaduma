import { unified } from "@astrojs/markdown-remark";
import mdx from "@astrojs/mdx";
import sitemap from "@astrojs/sitemap";
import solidJs from "@astrojs/solid-js";
import { transformerTwoslash } from "@shikijs/twoslash";
import { defineConfig, envField } from "astro/config";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { loadEnv } from "vite";
import type { ShikiTransformer } from "shiki";

import { rehypePlugins, remarkPlugins } from "./src/build-time";
import { getHiddenPostPaths } from "./src/build-time/hiddenPostPaths";
import { SITE_URL } from "./src/lib/siteMeta";

const __filename = fileURLToPath(import.meta.url);

const __dirname = dirname(__filename);
const commentsEnv = loadEnv(
  process.env.NODE_ENV ?? "development",
  __dirname,
  "COMMENTS_DATABASE_",
);
const commentsConfigured = Boolean(
  commentsEnv.COMMENTS_DATABASE_URL && commentsEnv.COMMENTS_DATABASE_AUTH_TOKEN,
);

const site = SITE_URL;
const { hostname } = new URL(site);

const stripTrailingSlash = (path: string) => path.replace(/\/+$/, "") || "/";

const isProd = process.env.NODE_ENV === "production";
const hiddenPaths = getHiddenPostPaths(resolve(__dirname, "./posts"), {
  isProd,
});

export default defineConfig({
  site,
  env: {
    schema: {
      COMMENTS_DATABASE_URL: envField.string({
        context: "server",
        access: "secret",
        optional: true,
      }),
      COMMENTS_DATABASE_AUTH_TOKEN: envField.string({
        context: "server",
        access: "secret",
        optional: true,
      }),
      OG_IMAGE_SECRET: envField.string({
        context: "server",
        access: "secret",
      }),
    },
  },
  markdown: {
    syntaxHighlight: "shiki",
    shikiConfig: {
      themes: {
        light: "github-light",
        dark: "github-dark",
      },
      transformers: [
        transformerTwoslash({
          explicitTrigger: true,
          twoslashOptions: {
            compilerOptions: {
              strict: true,
              module: 199,
              moduleResolution: 99,
              target: 99,
              types: ["node"],
            },
          },
          // @shikijs/twoslash still resolves its own @shikijs/types, so its
          // ShikiTransformer is structurally identical to but nominally
          // distinct from the one this project's shiki version expects.
        }) as unknown as ShikiTransformer,
      ],
    },
    processor: unified({
      remarkPlugins: remarkPlugins(__dirname),
      rehypePlugins: rehypePlugins,
      gfm: true,
    }),
  },
  integrations: [
    mdx({
      extendMarkdownConfig: true,
    }),
    solidJs(),
    sitemap({
      filter: (page) => {
        const pathname = stripTrailingSlash(new URL(page).pathname);
        return !hiddenPaths.has(pathname) && !pathname.startsWith("/og/");
      },
    }),
  ],
  vite: {
    ssr: {
      noExternal: [
        "@fontsource-variable/inter",
        "@fontsource-variable/brygada-1918",
      ],
    },
    define: {
      __COMMENTS_CONFIGURED__: JSON.stringify(commentsConfigured),
      "import.meta.env.PUBLIC_URL": JSON.stringify(makePublicURL()),
    },
  },
});

function makePublicURL() {
  const VERCEL_URL = process.env.VERCEL_URL;
  const DEPLOYMENT_ALIAS = process.env.DEPLOYMENT_ALIAS;

  // Prod build on CI: DEPLOYMENT_ALIAS isn't written to the env until *after*
  // `vercel build` runs, so detect the main-branch CI build directly and return
  // the canonical URL. Without this, OG image URLs fall through to localhost.
  if (process.env.CI && process.env.GITHUB_REF === "refs/heads/main") {
    return site;
  }

  // If the site is built on vercel, we can just use VERCEL_URL.
  if (VERCEL_URL) return `https://${VERCEL_URL}/`;

  if (!DEPLOYMENT_ALIAS) {
    // If there's no DEPLOYMENT_ALIAS nor VERCEL_URL, we assume we're building locally.
    return "http://localhost:3000/";
  }

  // Otherwise, we build on GitHub Actions (and get access to Git History).
  // If DEPLOYMENT_ALIAS is set to `main--${hostname}`, we're on the main branch,
  // and we return the canonical URL.
  if (DEPLOYMENT_ALIAS === `main--${hostname}`) return site;

  // Otherwise, we're building a preview deployment, and set the deployment alias
  // in `import.meta.env.PUBLIC_URL`.
  return `https://${DEPLOYMENT_ALIAS}`;
}
