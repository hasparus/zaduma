# Oxlint migration

Zaduma uses the published `@hasparus/oxlint-config` base preset with Oxlint and
TSRS. Sorting stays off. The local preset drops React-only rules because Solid
uses a different JSX and reactivity model. `pnpm lint` runs Oxlint first and
then the ESLint fallback; CI runs both with `--quiet`.

## What Oxlint covers

| Check                     | How it runs                                                                                                                                     |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| TypeScript and JavaScript | Oxlint’s native rules and the TSRS type-aware backend. `pnpm typecheck` still runs Astro’s checker and `tsc`.                                   |
| Solid TSX                 | `eslint-plugin-solid` runs as an Oxlint JS plugin. This includes `solid/reactivity` and `solid/no-destructure`.                                 |
| Source filenames          | `eslint-plugin-check-file` runs in Oxlint. Plain `.ts` files in `src` are rejected; `.d.ts`, `.xml.ts`, `.txt.ts`, and `.md.ts` remain allowed. |
| Tailwind in JSX/TSX       | Better Tailwind CSS uses `src/global-styles/base.css` and retains Zaduma’s custom class-name exceptions.                                        |
| Astro script code         | Oxlint reads the frontmatter and `<script>` blocks.                                                                                             |
| JSX accessibility         | 31 rules that were errors in ESLint stay errors in Oxlint, with the shared preset's rule options.                                               |
| SonarJS correctness       | Nine checks run as errors in Oxlint, including duplicate conditions, identical expressions, and element overwrites.                             |

## Why ESLint remains

Oxlint doesn’t lint Astro template markup or its embedded JavaScript
expressions. In a fixture, Oxlint reported `debugger` in both script regions,
while only ESLint reported an unknown Tailwind class on an Astro element. The
existing Astro parser also lets ESLint check expressions inside the template. An
Oxlint JS rule gets the extracted script, not the Astro template AST, so adding
a rule wouldn’t close this gap. Keep the Astro ESLint pass until a
template-aware replacement covers the same cases.

## Remaining rule differences

Before the port, the effective ESLint configs had the following error rules,
excluding Solid, Tailwind, and filename policy. Counts are configured rule IDs,
not findings. A native mapping is not proof of identical behavior.

| File                           | ESLint errors | Native error | Native warning | Native off | Sonar warning / unset | No full native counterpart |
| ------------------------------ | ------------: | -----------: | -------------: | ---------: | --------------------: | -------------------------: |
| `src/pages/robots.txt.ts`      |           210 |           52 |            139 |          2 |                 5 / 5 |                          7 |
| `src/lib/prose/Paragraph.tsx`  |           241 |           52 |            170 |          2 |                 5 / 5 |                          7 |
| `src/layouts/BaseLayout.astro` |           214 |           42 |            137 |         17 |                 5 / 5 |                          8 |

- **Same rule, different behavior or severity.** The fallback still runs on
  TS/TSX while these differences remain. In particular, keep the typed ESLint
  `sonarjs/no-collection-size-mischeck`: the JS-plugin version in Oxlint also
  flagged a valid negative value on an ordinary object’s `length` property.
- **No full native counterpart.** These include legacy `no-octal` and Unicorn’s
  `expiring-todo-comments`, `no-for-loop`, `no-named-default`,
  `no-unnecessary-polyfills`, `prefer-switch`, and `template-indent`. Oxlint’s
  `import/no-named-default` covers imports, not re-exports. Astro also lacks a
  native `no-dupe-args` rule, though Oxlint’s parser rejected duplicate
  parameters in a fixture. TypeScript rejects legacy octal syntax in `.ts` and
  `.tsx`, so there’s no need to write a second check for it.
- **Available but deliberately off.** `no-unexpected-multiline` and
  `unicorn/no-await-expression-member` aren't missing from Oxlint. The shared
  preset turns them off, so the migration doesn’t turn them back on.

Fixtures confirmed the port catches destructured Solid props, untracked signal
reads, unknown JSX utility classes, and plain `.ts` filenames. Valid `zaduma-`
classes and all four filename exceptions pass their respective checks.
