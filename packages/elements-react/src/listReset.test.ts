import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vite-plus/test";

/**
 * Every list this package renders resets the user agent's list styling.
 *
 * The package ships no global reset, deliberately: a published stylesheet that wrote bare
 * `ul` rules would restyle lists in an application that never asked it to. The cost of that
 * decision is that each list has to carry its own reset, and a list that forgets one does not
 * look subtly wrong: `list-style: disc` paints a column of bullets, `padding-inline-start:
 * 40px` indents the content 40 pixels, and on an absolutely-positioned layer the default
 * `margin-block: 1em` resolves `inset: 0` to a box inset by a whole line, moving everything
 * inside it off whatever it was positioned against.
 *
 * On `.mtya-profile-waypoint-layer` that is all three at once: bullets down the side of the
 * elevation chart and every waypoint pin displaced from the curve it marks.
 *
 * The class list is READ from the components rather than written here. A hand-kept list would
 * still pass on the day another list is added, which is the failure it exists to catch.
 */

const SRC = import.meta.dirname;

/** Every `.tsx` under `src/`, excluding the tests, so the components are the source of truth. */
const componentFiles = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name);

    if (entry.isDirectory()) {
      return componentFiles(full);
    }

    return entry.name.endsWith(".tsx") && !entry.name.includes(".test.") ? [full] : [];
  });

/**
 * The `mtya-` class every `<ul>` in the package roots on.
 *
 * A list's class reaches its element two ways (`className="mtya-x"`, and `cx("mtya-x", …)`
 * for the parts that accept a caller's own), so the match is on the first `mtya-` token
 * anywhere in the opening tag rather than on either spelling of the attribute.
 */
const listClasses = (): readonly string[] => {
  const found = new Set<string>();

  for (const file of componentFiles(SRC)) {
    const source = readFileSync(file, "utf8");

    for (const [tag] of source.matchAll(/<ul[\s>][\s\S]*?>/g)) {
      const [name] = /mtya-[a-z-]+/.exec(tag) ?? [];

      if (name !== undefined) {
        found.add(name);
      }
    }
  }

  return [...found].sort();
};

/** The stylesheet with its comments removed, so prose about a rule is never read as one. */
const STYLES = readFileSync(join(SRC, "styles.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

/** The declaration block of a class rule, or null when the stylesheet has no such rule. */
const ruleFor = (className: string): string | null => {
  const match = new RegExp(`\\.${className}\\s*\\{([^}]*)\\}`).exec(STYLES);

  return match?.[1] ?? null;
};

describe("every rendered list resets the user agent's list styling", () => {
  it("finds the lists to check", () => {
    // A positive control on the derivation itself. If the regex above stops matching, every
    // assertion below passes over an empty set and this file becomes a gate that cannot fail.
    const classes = listClasses();

    expect(classes.length).toBeGreaterThanOrEqual(5);
    expect(classes).toContain("mtya-profile-waypoint-layer");
  });

  it.each(listClasses())("%s resets list-style, padding and margin", (className) => {
    const rule = ruleFor(className);

    expect(rule, `styles.css has no .${className} rule`).not.toBeNull();
    expect(rule).toMatch(/list-style:\s*none/);
    expect(rule).toMatch(/padding:\s*0/);
    expect(rule).toMatch(/margin:\s*0/);
  });
});
