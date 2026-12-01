import { expect, expectTypeOf, test } from "vite-plus/test";

import {
  NAVIGATION_INSTRUCTION_KEYS,
  type NavigationInstructionKey,
} from "@mountaya/elements/navigation";

import type { ManeuverType } from "../../index.js";
import { frStudioStrings } from "../fr/rules/fr.js";
import { type ManeuverCopy, maneuverIcon, maneuverText } from "./maneuvers.js";
import { studioStrings } from "./studioCopy.js";

/** The languages Mountaya translates the studio into: English built in, French imported. */
const TRANSLATED = ["en", "fr"] as const;

/** Each translation, keyed by its language. */
const translated = { en: studioStrings.en, fr: frStudioStrings } as const;

/** The published English maneuver copy every case below reads. */
const en = studioStrings.en.maneuver;

// Every ManeuverType the REST maneuver enum can return. The icon map and the studio
// locale keys must both cover all of them; the drift check below fails if this list
// falls out of sync with maneuverIcon.
const ALL_MANEUVERS: ManeuverType[] = [
  "continue",
  "depart",
  "enter-roundabout",
  "exit-roundabout",
  "goal",
  "keep-left",
  "keep-right",
  "sharp-left",
  "sharp-right",
  "slight-left",
  "slight-right",
  "turn-left",
  "turn-right",
  "unknown",
  "uturn",
];

test("maneuverIcon covers exactly the known maneuver types", () => {
  expect(Object.keys(maneuverIcon).sort()).toEqual([...ALL_MANEUVERS].sort());
});

test("maneuverIcon has a non-empty glyph for every maneuver type", () => {
  for (const type of ALL_MANEUVERS) {
    const glyph = maneuverIcon[type];
    expect(glyph.paths.length).toBeGreaterThan(0);
    for (const d of glyph.paths) {
      expect(d.length).toBeGreaterThan(0);
    }
  }
});

test("maneuverText uses the with-name template when the step names a way", () => {
  expect(maneuverText(en, "turn-left", "Rue du Dr Paccard")).toBe(
    "Turn left onto Rue du Dr Paccard",
  );
});

test("maneuverText uses the nameless variant for an empty or placeholder name", () => {
  // The router writes "-" for an unnamed way; an empty string is the other nameless case.
  expect(maneuverText(en, "turn-right", "")).toBe("Turn right");
  expect(maneuverText(en, "turn-right", "-")).toBe("Turn right");
});

test("maneuverText localizes into French", () => {
  const fr = frStudioStrings.maneuver;

  expect(maneuverText(fr, "turn-left", "Rue X")).toBe("Tournez à gauche sur Rue X");
  expect(maneuverText(fr, "uturn", "")).toBe("Faites demi-tour");
});

test("maneuverText surfaces the roundabout exit number when ORS provides one", () => {
  expect(maneuverText(en, "enter-roundabout", "Route des Alpes", 2)).toBe(
    "At the roundabout, take exit 2 onto Route des Alpes",
  );
  expect(maneuverText(en, "enter-roundabout", "", 3)).toBe("At the roundabout, take exit 3");
  // Exit 0 (no exit, or not a roundabout) falls back to the plain maneuver text.
  expect(maneuverText(en, "enter-roundabout", "", 0)).toBe("Enter the roundabout");
});

test("every maneuver type resolves both a named and a nameless instruction in every language", () => {
  for (const language of TRANSLATED) {
    const copy = translated[language].maneuver;
    for (const type of ALL_MANEUVERS) {
      // A type missing an entry is a compile error, since the copy type is derived, so
      // what is worth asserting at runtime is that BOTH forms carry a sentence: a `Plain`
      // twin left empty would render a blank step rather than a missing one.
      expect(maneuverText(copy, type, "Main Street")).not.toBe("");
      expect(maneuverText(copy, type, "")).not.toBe("");
    }
  }
});

test("the maneuver copy holds a sentence for every instruction key and for no other", () => {
  // Which key a step is said with is the geo layer's rule, so the copy resolves its keys as they
  // are: a key the copy lacks would be an instruction said in no language, and a key the rule
  // never answers a sentence nobody meets.
  expectTypeOf<keyof ManeuverCopy>().toEqualTypeOf<NavigationInstructionKey>();
  for (const language of TRANSLATED) {
    expect(Object.keys(translated[language].maneuver).sort(), language).toEqual(
      [...NAVIGATION_INSTRUCTION_KEYS].sort(),
    );
  }
});
