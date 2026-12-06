import type { RehypePlugins, RemarkPlugins } from "@astrojs/markdown-remark";
import { resolve } from "node:path";
import remarkSupersub from "remark-supersub";
import type { Pluggable } from "unified";

import { titleCase } from "../lib/titleCase";

import { asidesPlugin } from "./asidesPlugin";
import { derivedTitleAndDatePlugin } from "./derivedTitleAndDatePlugin";
import { markLinkedImagesPlugin } from "./markLinkedImagesPlugin";
import {
  readingTimePlugin,
  remarkMdxReadingTimePlugin,
} from "./readingTimePlugin";
import { unwrapFigcaptionPlugin } from "./unwrapFigcaptionPlugin";
import { urlOutsideOfPagesDirPlugin } from "./urlOutsideOfPagesDirPlugin";
import { xeetPlugin } from "./xeetPlugin";

export const remarkPlugins = (projectDir: string): RemarkPlugins => {
  return checkOptions(
    [
      urlOutsideOfPagesDirPlugin,
      { absoluteDirPath: resolve(projectDir, "./posts") },
    ],
    [derivedTitleAndDatePlugin, { title: titleCase }],
    remarkSupersub,
    readingTimePlugin,
    remarkMdxReadingTimePlugin,
    [
      xeetPlugin,
      {
        snapshotsDir: resolve(projectDir, "./xeets"),
        rendersDir: resolve(projectDir, "./node_modules/.cache/xeet"),
        component: resolve(projectDir, "./src/lib/prose/Xeet.astro"),
      },
    ],
  ) as RemarkPlugins;
};

export const rehypePlugins: RehypePlugins = [
  [asidesPlugin, {}],
  unwrapFigcaptionPlugin,
  markLinkedImagesPlugin,
];

/**
 * Adds autocomplete and typechecking to plugin tuples.
 */
function checkOptions<TPlugins extends Pluggable[]>(
  ...p: {
    [I in keyof TPlugins]: TPlugins[I] extends [
      infer TPlugin extends (...args: never[]) => unknown,
      unknown,
    ]
      ? [TPlugin, ...Parameters<TPlugin>]
      : TPlugins[I];
  }
) {
  return p;
}
