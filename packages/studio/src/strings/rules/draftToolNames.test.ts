import { describe, expect, test } from "vite-plus/test";

import { refuted } from "../../../test/typeProbes.js";
import { studioToolContracts } from "../../bus/contracts/studioTools.js";
import { frStudioStrings } from "../fr/rules/fr.js";
import { EMPTY_STRINGS, toolNamesFor } from "./draftToolNames.js";
import { studioStrings } from "./studioCopy.js";

/** The languages Mountaya translates the studio into: English built in, French imported. */
const TRANSLATED = ["en", "fr"] as const;

/** Each translation, keyed by its language. */
const translated = { en: studioStrings.en, fr: frStudioStrings } as const;

describe("EMPTY_STRINGS", () => {
  test("refuses a write, so one reader's push reaches no other reader", () => {
    // Every selector with no list to read answers this one array. A push that landed would be
    // read by all of them as a collection id or a warning nobody stated.
    expect(() => Reflect.apply(Array.prototype.push, EMPTY_STRINGS, ["stray"])).toThrow(TypeError);
    expect(EMPTY_STRINGS).toHaveLength(0);
    expect(Object.isFrozen(EMPTY_STRINGS)).toBe(true);
  });

  test("is typed as an array no caller may write to", () => {
    refuted<typeof EMPTY_STRINGS extends string[] ? true : false>(false);

    expect(Array.isArray(EMPTY_STRINGS)).toBe(true);
  });
});

describe("toolNamesFor", () => {
  test("names each flow's own tools, and the label its commit button reads", () => {
    const imported = toolNamesFor("import");
    const suggested = toolNamesFor("suggest");

    expect(imported.commit).toBe("studio.itinerary.import.confirm");
    expect(imported.commitLabel).toBe("createDraft");
    expect(suggested.commit).toBe("studio.itinerary.suggest.commit");
    expect(suggested.commitLabel).toBe("createFromSuggestion");

    // Every other verb is the flow's namespace over one shared name.
    for (const verb of [
      "setActivity",
      "setCollections",
      "setName",
      "setOrganization",
      "setPrivate",
    ] as const) {
      expect(imported[verb]).toBe(`studio.itinerary.import.${verb}`);
      expect(suggested[verb]).toBe(`studio.itinerary.suggest.${verb}`);
    }
  });

  test.each(["import", "suggest"] as const)(
    "every verb the %s flow is handed is a tool the studio's contracts state",
    (flow) => {
      const { commitLabel: _commitLabel, ...verbs } = toolNamesFor(flow);
      const stated = new Set<string>(Object.keys(studioToolContracts));

      // A name the contracts dropped would dispatch into `unknown-tool` from a mounted form.
      expect(Object.values(verbs).filter((name) => !stated.has(name))).toEqual([]);
      expect(Object.values(verbs).length).toBeGreaterThan(5);
    },
  );

  test.each(["import", "suggest"] as const)(
    "the label of the %s flow's commit is a sentence of the form's copy, in every language",
    (flow) => {
      const { commitLabel } = toolNamesFor(flow);

      for (const language of TRANSLATED) {
        expect(translated[language].itineraryForm[commitLabel], language).toMatch(/\S/);
      }
    },
  );

  test("the flows share no tool between them", () => {
    const imported = Object.values(toolNamesFor("import"));
    const suggested = Object.values(toolNamesFor("suggest"));

    expect(imported.filter((name) => suggested.includes(name))).toEqual([]);
  });

  test("answers a table of its own each time, so a caller that edits one leaves the next as written", () => {
    expect(toolNamesFor("import")).not.toBe(toolNamesFor("import"));
    expect(toolNamesFor("import")).toEqual(toolNamesFor("import"));
  });
});
