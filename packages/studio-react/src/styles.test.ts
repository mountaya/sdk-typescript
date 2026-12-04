// @vitest-environment happy-dom

import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { expect, test } from "vite-plus/test";

/**
 * What the studio's stylesheet has to hold as a whole, read off its rules.
 *
 * Each case here is a property no single rule states: that the dark scheme reaches the element
 * the scheme is written on, that a surface painted in a fixed light colour has a dark answer,
 * that a variable the sheet reads is one something declares, and that a rule is written once.
 * A rule that breaks one of them still parses and still paints, in the wrong colour or at the
 * wrong size, so nothing else fails.
 *
 * The sheet is read as rules, never as text: a selector is matched against an element, and a
 * declaration is compared by property and value.
 */
const SHEET = readFileSync(resolve(import.meta.dirname, "styles.css"), "utf8");

/** The attribute selector every dark rule of the sheet is written under. */
const DARK = '[data-mtya-color-scheme="dark"]';

/** One style rule: its selectors, its declarations, and the at-rules it sits inside. */
interface SheetRule {
  /** The at-rule preludes around the rule, outermost first. Empty at the top level. */
  readonly conditions: readonly string[];
  /** Each declaration as `[property, value]`, in the order the rule states them. */
  readonly declarations: readonly (readonly [string, string])[];
  /** The selector list, split at its top-level commas. */
  readonly selectors: readonly string[];
}

/** splitTopLevel splits `text` at each `separator` that sits inside no parenthesis. */
const splitTopLevel = (text: string, separator: string): string[] => {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;

  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    if (character === "(") {
      depth += 1;
    } else if (character === ")") {
      depth -= 1;
    } else if (character === separator && depth === 0) {
      parts.push(text.slice(start, index));
      start = index + 1;
    }
  }
  parts.push(text.slice(start));

  return parts.map((part) => part.trim().replace(/\s+/g, " ")).filter((part) => part !== "");
};

/**
 * readRules reads every style rule of `css`, the ones inside a conditional at-rule included.
 * A `@keyframes` block holds keyframes and no style rule, so it is left out.
 */
const readRules = (css: string, conditions: readonly string[] = []): SheetRule[] => {
  const rules: SheetRule[] = [];
  let cursor = 0;

  for (;;) {
    const open = css.indexOf("{", cursor);
    if (open === -1) {
      return rules;
    }

    let depth = 1;
    let close = open + 1;
    while (depth > 0 && close < css.length) {
      if (css[close] === "{") {
        depth += 1;
      } else if (css[close] === "}") {
        depth -= 1;
      }
      close += 1;
    }

    const prelude = css.slice(cursor, open).trim().replace(/\s+/g, " ");
    const body = css.slice(open + 1, close - 1);
    cursor = close;

    if (prelude.startsWith("@keyframes")) {
      continue;
    }

    if (prelude.startsWith("@")) {
      rules.push(...readRules(body, [...conditions, prelude]));
      continue;
    }

    rules.push({
      conditions,
      declarations: splitTopLevel(body, ";").map((declaration) => {
        const colon = declaration.indexOf(":");

        return [declaration.slice(0, colon).trim(), declaration.slice(colon + 1).trim()] as const;
      }),
      selectors: splitTopLevel(prelude, ","),
    });
  }
};

const RULES = readRules(SHEET.replace(/\/\*[\s\S]*?\*\//g, ""));

/** declaredValue answers the value `rule` declares for `property`, or undefined where it states none. */
const declaredValue = (rule: SheetRule, property: string): string | undefined =>
  rule.declarations.find(([name]) => name === property)?.[1];

/** A studio root as the host renders it: the class and the scheme on one element. */
const studioRoot = (scheme: "dark" | "light"): HTMLElement => {
  const root = document.createElement("div");
  root.className = "mtya-studio";
  root.setAttribute("data-mtya-color-scheme", scheme);

  return root;
};

/** The rule that declares the studio's tokens for `root`, by the first token of the block. */
const tokenRulesFor = (root: HTMLElement): SheetRule[] =>
  RULES.filter(
    (rule) =>
      declaredValue(rule, "--mtya-control-bg") !== undefined &&
      rule.selectors.some((selector) => root.matches(selector)),
  );

test("the reader finds the sheet's rules, the conditional ones among them", () => {
  // The control for every case below: a reader that stopped matching would pass them all.
  expect(RULES.length).toBeGreaterThan(200);
  expect(RULES.some((rule) => rule.conditions.length > 0)).toBe(true);
  expect(tokenRulesFor(studioRoot("light"))).toHaveLength(1);
});

test("the dark scheme's tokens reach the root that carries the scheme attribute", () => {
  // The host writes the class and the attribute on ONE element, and a descendant selector never
  // matches an element that is both of its halves.
  const root = studioRoot("dark");
  const applied = tokenRulesFor(root);

  expect(applied).toHaveLength(2);
  expect(applied.map((rule) => declaredValue(rule, "--mtya-control-bg"))).toContain("#25262b");
});

test("the dark scheme's tokens still reach a studio under a page that states the scheme", () => {
  const page = document.createElement("div");
  page.setAttribute("data-mtya-color-scheme", "dark");
  const root = document.createElement("div");
  root.className = "mtya-studio";
  page.append(root);

  expect(tokenRulesFor(root).map((rule) => declaredValue(rule, "--mtya-control-bg"))).toContain(
    "#25262b",
  );
});

test("a light studio takes no dark token", () => {
  expect(
    tokenRulesFor(studioRoot("light")).map((rule) => declaredValue(rule, "--mtya-control-bg")),
  ).toEqual(["#ffffff"]);
});

/** Mantine's lightest grey fill, which holds one value in both schemes. */
const LIGHT_GREY = "var(--mantine-color-gray-1)";

test("every surface painted Mantine's fixed light grey has a dark answer", () => {
  // The palette shades do not follow the scheme, so a grey hover with no dark rule is a
  // near-white row under the dark scheme's light text.
  const painted = RULES.filter(
    (rule) =>
      declaredValue(rule, "background-color") === LIGHT_GREY &&
      !rule.selectors.some((selector) => selector.includes(DARK)),
  );
  expect(painted.length).toBeGreaterThan(0);

  const unanswered = painted.flatMap((rule) =>
    rule.selectors.filter(
      (selector) =>
        !RULES.some(
          (twin) =>
            (twin.selectors.includes(`${DARK} ${selector}`) ||
              twin.selectors.includes(`:where(${DARK}) ${selector}`)) &&
            declaredValue(twin, "background-color") !== undefined &&
            declaredValue(twin, "background-color") !== LIGHT_GREY,
        ),
    ),
  );

  expect(unanswered, "painted light grey with no rule under the dark scheme").toEqual([]);
});

test("every token that defaults to the fixed light grey has a dark value", () => {
  const [light] = tokenRulesFor(studioRoot("light"));
  const dark = tokenRulesFor(studioRoot("dark")).find((rule) => rule !== light);
  const tokens = (light?.declarations ?? []).filter(([, value]) => value === LIGHT_GREY);
  expect(tokens.length).toBeGreaterThan(0);

  // Two spellings stand in the sheet: the dark block states the token again, or the light
  // block declares a `-dark` twin that a rule under the dark scheme reads.
  const unanswered = tokens
    .map(([name]) => name)
    .filter(
      (name) =>
        (dark === undefined || declaredValue(dark, name) === undefined) &&
        (light === undefined || declaredValue(light, `${name}-dark`) === undefined),
    );

  expect(unanswered, "defaults to the light grey in both schemes").toEqual([]);
});

/** The font sizes Mantine's own scale carries. */
const MANTINE_FONT_SIZES = ["xs", "sm", "md", "lg", "xl"];

test("every Mantine font size the sheet reads is one Mantine carries or the sheet declares", () => {
  // A `var()` that names nothing makes the declaration invalid at computed-value time, and
  // `font-size` then inherits: the text is drawn at its parent's size with nothing said.
  const declared = RULES.filter((rule) => rule.selectors.includes(":root")).flatMap((rule) =>
    rule.declarations.map(([name]) => name),
  );
  const read = new Set(
    [...SHEET.matchAll(/var\(--mantine-font-size-([a-z0-9]+)/g)].map((match) => match[1] ?? ""),
  );
  expect(read.size).toBeGreaterThan(0);

  const undeclared = [...read].filter(
    (key) => !MANTINE_FONT_SIZES.includes(key) && !declared.includes(`--mantine-font-size-${key}`),
  );

  expect(undeclared, "read by the sheet and declared by nothing").toEqual([]);
});

test("no rule is written twice", () => {
  // Two copies of one rule are two places to make one change, and the copy that was missed
  // goes on painting what the other no longer says.
  const seen = new Map<string, number>();
  for (const rule of RULES) {
    const key = JSON.stringify([rule.conditions, rule.selectors, rule.declarations]);
    seen.set(key, (seen.get(key) ?? 0) + 1);
  }

  const repeated = [...seen].filter(([, count]) => count > 1).map(([key]) => key);

  expect(repeated).toEqual([]);
});

/** The rule whose only selector is `selector`, or undefined where the sheet writes none. */
const ruleFor = (selector: string): SheetRule | undefined =>
  RULES.find((rule) => rule.conditions.length === 0 && rule.selectors.includes(selector));

test("a dialog's root, which fills the studio even when closed, takes no click of its own", () => {
  // Mantine keeps a closed dialog's root mounted and empty. Stretched over the studio, a root
  // that took clicks would swallow every click on the studio below it.
  const root = ruleFor(".mtya-studio .mtya-modal");
  expect(root && declaredValue(root, "inset")).toBe("0");
  expect(root && declaredValue(root, "pointer-events")).toBe("none");

  // The overlay inherits that, and has to take its clicks back: a click outside an open dialog
  // closes it through the overlay. Mantine's sheet gives the content box its own.
  const overlay = ruleFor(".mtya-studio .mtya-modal-overlay");
  expect(overlay && declaredValue(overlay, "pointer-events")).toBe("auto");
});
