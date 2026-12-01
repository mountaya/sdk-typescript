import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vite-plus/test";

import { PROFILE_LABEL_COLUMN } from "@mountaya/elements/profile";

import { tokenColors } from "./theme/rules/tokens.gen.js";
import { elementsTokens } from "./theme/rules/tokens.js";

/**
 * The element token blocks are copies on purpose, and this is what makes that safe.
 *
 * `.mtya-controls`, `.mtya-search` and `.mtya-profile` each ASSIGN their own `--mtya-*` block
 * rather than reading an inherited one. `styles.css` records why, at `.mtya-profile`: the
 * search bar and the profile mount outside the control stack (a dashboard card, a sidebar, a
 * print view), so there is no `.mtya-controls` ancestor to inherit from, and a `var()` with no
 * declaration and no fallback does not degrade, it drops the whole declaration at
 * computed-value time and the surface loses its background entirely. Hoisting the block to
 * `:root` would fix that and introduce a worse thing: a published package writing to `:root`
 * restyles an application that never asked it to.
 *
 * So the copies stay, and what has to hold instead is that they AGREE. A shared token given
 * two values is the failure this refuses, and it is invisible in review: nothing errors, the
 * two surfaces simply render in different greys, and which one a reader is looking at decides
 * whether they think it is correct.
 *
 * Tokens unique to one block are fine and expected: `--mtya-profile-*` belongs to the profile
 * and to nothing else. Only the OVERLAP is pinned.
 */

/**
 * The stylesheet with its comments removed, which has to happen BEFORE any rule is matched.
 *
 * Every rule here is preceded by its own doc comment, so a selector captured as "everything
 * between the previous brace and this one" is mostly prose. Stripping afterwards is not the
 * same thing: the file header quotes `[data-mtya-color-scheme="dark"]` while explaining why the
 * dark scheme is written that way, so a light rule whose captured selector still carried the
 * header would read as a DARK one, and the comparison below would then hold light values
 * against dark ones and fail on every colour.
 */
const STYLES = readFileSync(join(import.meta.dirname, "styles.css"), "utf8").replace(
  /\/\*[\s\S]*?\*\//g,
  "",
);

/**
 * Every rule that assigns at least one `--mtya-*` token, as selector → token → value.
 *
 * Read from the stylesheet rather than listed, so an element's block joins this check by
 * existing.
 */
const tokenBlocks = (): ReadonlyMap<string, ReadonlyMap<string, string>> => {
  const blocks = new Map<string, ReadonlyMap<string, string>>();

  for (const match of STYLES.matchAll(/([^{}]+)\{([^}]*)\}/g)) {
    const declarations = new Map<string, string>();
    for (const declaration of (match[2] ?? "").matchAll(/(--mtya-[a-z0-9-]+)\s*:\s*([^;]+);/g)) {
      declarations.set(declaration[1] as string, (declaration[2] as string).trim());
    }

    if (declarations.size === 0) {
      continue;
    }

    blocks.set((match[1] ?? "").trim().replace(/\s+/g, " "), declarations);
  }

  return blocks;
};

/**
 * Tokens a shared name is allowed to give two defaults, each with the reason it must.
 *
 * The rule below is about the PALETTE (two surfaces rendering in different greys), which is
 * always a mistake and never visible in review. A dimension is a different question: the same
 * token can mean "as wide as this element wants to be" and have two right answers, and a
 * consumer overriding it still gets one value on both.
 */
const differentByDesign: Record<string, string> = {
  "--mtya-panel-width":
    "A control panel rests at 340px, the width the contract lays every panel at " +
    "(`geo.panels.layout`); the search dropdown holds result titles with secondary lines under " +
    "them and rests at 320px. Same token because a consumer narrowing their chrome wants both " +
    "to follow, different defaults because the content is not the same shape.",
};

describe("element token blocks", () => {
  const blocks = tokenBlocks();

  // Split by scheme: a dark block is SUPPOSED to disagree with its light counterpart, so
  // comparing across the two would assert the opposite of what is wanted.
  const light = [...blocks].filter(([selector]) => !selector.includes("color-scheme"));
  const dark = [...blocks].filter(([selector]) => selector.includes("color-scheme"));

  it("declares exactly the published token list", () => {
    // The CONTRACT half: `elementsTokens` is the published list of what a consumer of this
    // package can restyle, so the answer to "what does `@mountaya/elements-react` let me theme"
    // lives here and not in `@mountaya/studio-react`'s `studioTokens`, and no test keeping the
    // two in step reaches across the workspace by relative path.
    //
    // Exactly, in both directions. A name in the list that no root declares is one a consumer can
    // set that reaches nothing; a token a root declares that is not in the list is a decision this
    // package made and did not publish, discoverable only by reading the whole stylesheet.
    const declared = new Set(light.flatMap(([, tokens]) => [...tokens.keys()]));

    expect([...declared].sort()).toEqual(Object.keys(elementsTokens).sort());
  });

  it("publishes a default each root actually assigns", () => {
    // The values, held one step more loosely than the names, because a token is allowed two
    // defaults where the roots legitimately disagree (`differentByDesign` above), and forcing
    // one answer in the published map would make it wrong for one of the two surfaces.
    //
    // So each published value has to be a value SOME root assigns, rather than the only one. That
    // still catches the failure that matters: a default edited in the map and not in the sheet,
    // which would document a colour the package does not paint.
    const offenders: string[] = [];

    for (const [name, value] of Object.entries(elementsTokens)) {
      const assigned = light
        .map(([, tokens]) => tokens.get(name))
        .filter((found): found is string => found !== undefined);

      if (!assigned.includes(value)) {
        offenders.push(
          `${name}: published ${value}, sheet says ${assigned.join(" / ") || "nothing"}`,
        );
      }
    }

    expect(offenders).toEqual([]);
  });

  it("keeps the axis gutter the elevation maths lays out to in step with the sheet", () => {
    // The one token with a TypeScript twin, and the only reason it is singled out here.
    //
    // `PROFILE_LABEL_COLUMN` is published from `@mountaya/elements/profile` because the analysis
    // bars beneath the chart are laid out against it: a band has to start exactly where the
    // curve does, or it stops describing the stretch of route above it. The chart's own axis
    // gutter is this CSS variable. CSS cannot import a constant, so the number is written twice,
    // and a change to either alone is invisible at every layer that would normally catch one:
    // both files compile, both render, and a band sits a few pixels off what it labels, which
    // reads as a rendering imprecision rather than as a bug.
    //
    // Checked against the published map rather than the sheet directly, because the two
    // assertions above already hold the map to the sheet in both directions, so one comparison
    // covers a constant in a package that must never read this one's stylesheet.
    expect(elementsTokens["--mtya-profile-axis-size"]).toBe(`${PROFILE_LABEL_COLUMN}px`);
  });

  it("found the blocks it is comparing", () => {
    // The positive control. Every assertion below is "no pair disagrees", which a parser that
    // matched nothing satisfies perfectly. The floors are the roots each scheme declares, so a
    // parser that matched fewer fails here and an element added to the sheet touches nothing.
    expect(light.length).toBeGreaterThanOrEqual(4);
    expect(dark.length).toBeGreaterThanOrEqual(4);
    expect([...blocks.values()].every((tokens) => tokens.size > 0)).toBe(true);
  });

  it("assigns the dark scheme the contract's dark colours, and every one of them", () => {
    // The light values reach the sheet through `elementsTokens`, which the cases above hold to it.
    // The dark ones are the sheet's own overrides, so they are held to the contract's tokens table
    // here: every dark value a root assigns is the table's, and every colour the table darkens is
    // assigned by some root. The waypoint line is a border, so its colour is read inside it.
    const expected = new Map(
      Object.entries(tokenColors).flatMap(([name, schemes]): [string, string][] =>
        "dark" in schemes
          ? [
              [
                `--mtya-${name}`,
                name === "profile-waypoint-line" ? `1px dashed ${schemes.dark}` : schemes.dark,
              ],
            ]
          : [],
      ),
    );
    const offenders: string[] = [];

    for (const [selector, tokens] of dark) {
      for (const [name, value] of tokens) {
        if (expected.get(name) !== value) {
          offenders.push(`${selector}: ${name} is ${value}, the table says ${expected.get(name)}`);
        }
      }
    }

    const assigned = new Set(dark.flatMap(([, tokens]) => [...tokens.keys()]));

    expect(offenders).toEqual([]);
    expect([...expected.keys()].filter((name) => !assigned.has(name))).toEqual([]);
  });

  it("publishes every colour of the contract's table, at its light value", () => {
    // The other direction of the case above, for the light scheme: a colour the table gains is
    // one the elements draw in, so the published list names it, and the sheet with it through
    // the cases that hold the list to the sheet. The waypoint line is a border, so its colour is
    // read inside it.
    const published: Readonly<Record<string, string>> = elementsTokens;
    const offenders = Object.entries(tokenColors).flatMap(([name, schemes]) => {
      const expected =
        name === "profile-waypoint-line" ? `1px dashed ${schemes.light}` : schemes.light;
      const value = published[`--mtya-${name}`];

      return value === expected
        ? []
        : [`--mtya-${name}: published ${value}, the table says ${expected}`];
    });

    expect(offenders).toEqual([]);
  });

  it("draws every keyboard focus ring in the focus-ring token, and no ring a press would leave", () => {
    // A control the keyboard moved the focus to draws a ring 2px wide in `--mtya-focus-ring`, a
    // colour of its own that a consumer's accent leaves where the table puts it. One a press
    // focused draws none: a ring under `:focus` or `:focus-within` would follow the pointer.
    const rules = [...STYLES.matchAll(/([^{}]+)\{([^}]*)\}/g)].map((match) => ({
      body: match[2] ?? "",
      selector: (match[1] ?? "").trim().replace(/\s+/g, " "),
    }));
    const keyboard = rules.filter(({ selector }) => selector.includes(":focus-visible"));
    const pressed = rules.filter(({ selector }) => /:focus(?!-visible)/.test(selector));

    // The positive control: the parser reads the control button's ring, the first in the sheet.
    expect(keyboard.map(({ selector }) => selector)).toContain(
      ".mtya-control-button:focus-visible",
    );
    expect(
      keyboard
        .filter(({ body }) => !/outline:\s*2px solid var\(--mtya-focus-ring\);/.test(body))
        .map(({ selector }) => selector),
    ).toEqual([]);
    expect(pressed.map(({ selector }) => selector)).toEqual([]);
  });

  for (const scheme of ["light", "dark"] as const) {
    it(`gives every shared ${scheme} token one value across the element roots`, () => {
      const entries = scheme === "light" ? light : dark;
      const conflicts: string[] = [];

      for (const [selector, tokens] of entries) {
        for (const [other, otherTokens] of entries) {
          if (selector === other) {
            continue;
          }

          for (const [token, value] of tokens) {
            const rival = otherTokens.get(token);
            if (rival !== undefined && rival !== value && differentByDesign[token] === undefined) {
              conflicts.push(`${token}: ${selector} = ${value} / ${other} = ${rival}`);
            }
          }
        }
      }

      expect(
        [...new Set(conflicts)].sort(),
        "The element roots each declare their own token block on purpose — see styles.css — " +
          "which only works while the shared ones agree. Two surfaces rendering in different " +
          "greys is the symptom, and nothing errors.",
      ).toEqual([]);
    });
  }

  for (const scheme of ["light", "dark"] as const) {
    it(`gives a component mounted on its own every ${scheme} token of the roots it stands in for`, () => {
      // The block an outermost control, panel or part takes when no root stands above it is a
      // copy too, of three roots at once: a stack's controls and panels, a profile's parts and
      // a table's. A token one of those roots declares and this block lacks is a declaration
      // that part drops when it is mounted alone, which is the failure the block exists to end.
      const entries = scheme === "light" ? light : dark;
      const standalone = entries.filter(([selector]) => selector.includes(":where("));
      const declared = new Set(standalone.flatMap(([, tokens]) => [...tokens.keys()]));
      const owed = entries
        .filter(([selector]) => /\.mtya-(?:controls|profile|table)$/.test(selector))
        .flatMap(([, tokens]) => [...tokens.keys()]);

      expect(standalone).toHaveLength(1);
      expect(owed.length).toBeGreaterThan(10);
      expect([...new Set(owed)].filter((token) => !declared.has(token)).sort()).toEqual([]);
    });
  }

  it("keeps every by-design exception live", () => {
    // An allowlist that outlives its conflict is how a gate narrows without anyone noticing:
    // the entry stays, the values converge, and the next real divergence on that token is
    // waved through by a reason that stopped applying. Each entry has to still BE a
    // disagreement, or it has to go.
    const divergent = new Set<string>();
    for (const [selector, tokens] of blocks) {
      for (const [other, otherTokens] of blocks) {
        if (
          selector === other ||
          selector.includes("color-scheme") !== other.includes("color-scheme")
        ) {
          continue;
        }

        for (const [token, value] of tokens) {
          const rival = otherTokens.get(token);
          if (rival !== undefined && rival !== value) {
            divergent.add(token);
          }
        }
      }
    }

    const stale = Object.keys(differentByDesign).filter((token) => !divergent.has(token));

    expect(stale.sort(), "These tokens now agree everywhere — drop the exception.").toEqual([]);
  });

  it("compares a real overlap rather than disjoint blocks", () => {
    // The other control, and the one that matters more: if the blocks stopped sharing tokens
    // the rule above would pass by having nothing to compare, which is exactly the state an
    // element copying the block WRONG would produce.
    //
    // The LARGEST PAIR rather than the intersection of every block, because the two shapes are
    // both legitimate. The chrome roots copy the whole palette, because they mount where there is
    // no ancestor to inherit it from. An element like the waypoint card declares only the tokens
    // that are its own and reads the palette through `var(…, fallback)`, so it overlaps with
    // nothing BY DESIGN, and an intersection across every block would forbid that shape rather
    // than check the copies.
    const sets = light.map(([, tokens]) => new Set(tokens.keys()));
    const overlaps = sets.flatMap((tokens, index) =>
      sets.slice(index + 1).map((other) => [...tokens].filter((token) => other.has(token)).length),
    );

    expect(Math.max(0, ...overlaps)).toBeGreaterThan(5);
  });
});
