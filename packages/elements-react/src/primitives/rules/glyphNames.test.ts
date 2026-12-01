import fs from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vite-plus/test";

import { lucideIconProvider, lucideUiIconProvider, UI_GLYPHS } from "@mountaya/elements/icons";

/**
 * Every glyph this package names has to exist.
 *
 * `UI_GLYPHS` calls itself the contract between a control and whoever supplies its icons, and a
 * check against the bundled table alone leaves out the call sites, which is the half that can
 * drift. `<Glyph>` renders nothing at all for a name no set answers: no error, no warning,
 * no gap in the layout, because a glyph beside a label is `aria-hidden` and a missing one is
 * indistinguishable from a decorative flourish somebody chose not to draw.
 *
 * A name absent from the table is silent for as long as it is written: the section chips under
 * an elevation chart ask for `arrow-up` and `arrow-down`, and a chip that cannot resolve them
 * shows its ascent and its descent as two bare numbers with nothing to tell them apart.
 */

const SOURCE_ROOT = path.join(import.meta.dirname, "..", "..");

/** Every literal `<Glyph name="…">` in the package, with the file that writes it. */
const glyphCallSites = (): { readonly file: string; readonly name: string }[] => {
  const found: { file: string; name: string }[] = [];

  const walk = (dir: string): void => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);

      if (entry.isDirectory()) {
        walk(full);
        continue;
      }

      if (!entry.name.endsWith(".tsx") || entry.name.endsWith(".test.tsx")) {
        continue;
      }

      const source = fs.readFileSync(full, "utf8");
      for (const match of source.matchAll(/<Glyph\s[^>]*name="([^"]+)"/g)) {
        const name = match[1];
        if (name !== undefined) {
          found.push({ file: path.relative(SOURCE_ROOT, full), name });
        }
      }
    }
  };

  walk(SOURCE_ROOT);

  return found;
};

describe("glyph names", () => {
  const callSites = glyphCallSites();

  it("finds the call sites it is scanning", () => {
    // A scan that matched nothing would pass every assertion below while checking none of them.
    // The floor is the CONTROL glyphs alone: the studio's call sites are
    // `@mountaya/studio-react`'s, with the surfaces that draw them, and are held by that package's
    // copy of this rule against the same two vocabularies.
    expect(callSites.length).toBeGreaterThan(10);
  });

  it("names only roles the control vocabulary declares", () => {
    const roles = new Set<string>(UI_GLYPHS);
    const unknown = callSites.filter((site) => !roles.has(site.name));

    expect(unknown.map((site) => `${site.name} (${site.file})`)).toEqual([]);
  });

  it("names only roles the bundled sets can draw", () => {
    const undrawable = callSites.filter(
      (site) => !(lucideUiIconProvider.has(site.name) || lucideIconProvider.has(site.name)),
    );

    expect(undrawable.map((site) => `${site.name} (${site.file})`)).toEqual([]);
  });
});
