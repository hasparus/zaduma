import { copyFileSync, readFileSync, unlinkSync } from "node:fs";
import { join } from "node:path";

import { build } from "esbuild";

// Use the catalog emitted by the same Astro build as the deployed pages.
const output = ".vercel/output";
const catalog = join(output, "static", "comments-catalog.json");

await Promise.all(
  ["comment", "comments", "webmention"].map(async (name) => {
    const bundle = join(output, "functions", "api", name + ".func");
    const { handler } = JSON.parse(
      readFileSync(join(bundle, ".vc-config.json"), "utf8"),
    );

    // Vercel's default emitter leaves extensionless ESM imports in our handlers.
    // Bundle their dependency trees into Node-loadable entry points.
    await build({
      entryPoints: [`api/${name}.ts`],
      outfile: join(bundle, handler),
      bundle: true,
      platform: "node",
      format: "esm",
      target: "node22",
      sourcemap: "linked",
      banner: {
        js: 'import { createRequire } from "node:module"; const require = createRequire(import.meta.url);',
      },
    });
    copyFileSync(catalog, join(bundle, ".comments-catalog.json"));
  }),
);

unlinkSync(catalog);
