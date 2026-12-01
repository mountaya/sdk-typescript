import { readFileSync } from "node:fs";
import { join } from "node:path";

import { expect, test } from "vite-plus/test";

/**
 * This package's stylesheet and `@mountaya/elements-react`'s ship as ONE file, so a class name
 * they happen to share is not a namespace clash a bundler reports: it is two rules of equal
 * specificity landing on the same element, and whichever declarations only ONE of them makes
 * apply unconditionally.
 *
 * Each such clash reads as a styling bug rather than as a name:
 *
 *   - `.mtya-search-input`: elements-react strips `background` and `border` from the bare input
 *     inside its own `.mtya-search-field` wrapper, which carries the surface instead. Landing on
 *     this package's Mantine `TextInput`, which IS the field, it would leave the studio's search
 *     bar transparent and frameless over the map.
 *   - `.mtya-panel`: it would dress this package's `Paper` in the whole elements-react panel
 *     skin: a 12px flex `gap` between the title and the body, and an `overflow-y: auto` that
 *     makes the shell a second scroll container around the `ScrollArea` already inside it.
 *   - `.mtya-panel-anchor`: the two anchors are different boxes (a control button's wrapper
 *     there, an absolutely positioned panel slot here), benign only while an inline `position`
 *     outranks the leaked one.
 *
 * The rule this pins is therefore a naming one: every class this package declares carries the
 * `mtya-studio-` prefix, or at minimum is a name elements-react does not also declare. The
 * custom properties are deliberately NOT covered: `--mtya-panel-radius` and friends are the
 * published theming contract, and sharing those names is how a host themes both packages at
 * once.
 *
 * The sibling is read by PATH rather than through `require.resolve`. Its `./styles.css` export
 * maps to `dist/`, so resolution would compare this package's source against a BUILT artifact:
 * green whenever the build is stale, and a hard `MODULE_NOT_FOUND` on a clean checkout with no
 * `dist/` yet. Both packages live in this repo, so the source path is deterministic and needs
 * no build to be correct.
 */
const ELEMENTS_STYLES = join(
  import.meta.dirname,
  "..",
  "..",
  "elements-react",
  "src",
  "styles.css",
);

/**
 * Every class name a stylesheet DECLARES, at any nesting depth.
 *
 * The selector pattern deliberately does not anchor on a preceding `}`. Anchoring is the obvious
 * way to find the start of a rule and it silently skips every selector nested inside an at-rule:
 * within `@container … { .foo { … } }` the only available `}` is the inner rule's own, so the
 * nested selector is never captured. Both stylesheets carry `@container` and `@media` blocks,
 * including variants of the very classes named above. A brace-free run immediately before a `{`
 * is a selector wherever it sits.
 *
 * The ident pattern must not start with a digit, or `transition: all .3s` reads as a class named
 * `3s` should CSS nesting ever put a declaration where a selector can appear.
 */
const classNames = (css: string): Set<string> => {
  const withoutComments = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const found = new Set<string>();

  for (const rule of withoutComments.matchAll(/([^{}]+)\{/g)) {
    const selector = rule[1];
    if (selector === undefined || selector.trimStart().startsWith("@")) {
      continue;
    }

    for (const declared of selector.matchAll(/\.(-?[A-Za-z_][\w-]*)/g)) {
      const name = declared[1];
      if (name !== undefined) {
        found.add(name);
      }
    }
  }

  return found;
};

test("a class declared only inside an at-rule is still seen", () => {
  // The blind spot this parser had, as a fixture rather than as a comment: `nested-only` appears
  // nowhere but inside the container query, which is exactly where a collision would hide.
  const css = `
    .top-level { color: red; }

    @container mtya-studio (max-width: 36em) {
      .nested-only { width: 100%; }
    }

    @media (prefers-reduced-motion: reduce) {
      .also-nested { transition: none; }
    }
  `;

  expect([...classNames(css)].sort()).toEqual(["also-nested", "nested-only", "top-level"]);
});

test("no class name is declared by both this package and @mountaya/elements-react", () => {
  const ours = classNames(readFileSync(join(import.meta.dirname, "styles.css"), "utf8"));
  const theirs = classNames(readFileSync(ELEMENTS_STYLES, "utf8"));

  // A positive control: a regex that matched nothing would pass this test vacuously, and the
  // whole point is that the two sets are normally large and disjoint.
  expect(ours.size).toBeGreaterThan(50);
  expect(theirs.size).toBeGreaterThan(50);

  expect([...ours].filter((name) => theirs.has(name))).toEqual([]);
});
