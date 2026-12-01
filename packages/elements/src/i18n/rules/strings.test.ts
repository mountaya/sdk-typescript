import { readFileSync } from "node:fs";
import { join } from "node:path";

import ts from "@typescript/typescript6";
import { describe, expect, it } from "vite-plus/test";

import { MountayaElementsError } from "../../errors/rules/errors.js";
import { frElementsStrings } from "../fr/rules/fr.js";
import { frenchWords } from "../fr/rules/words.gen.js";
import {
  type ElementsStrings,
  type ElementsStringsOverrides,
  elementsStrings,
  elementsStringsPartial,
  resolveElementsStrings,
} from "./strings.js";
import { videoOverlayStrings, videoOverlayStringsFor } from "./videoOverlay.js";
import { englishWords } from "./words.gen.js";

/** The languages Mountaya translates the elements into: English built in, French imported. */
const TRANSLATED = ["en", "fr"] as const;

/** Each translation, keyed by its language. */
const translated = { en: elementsStrings.en, fr: frElementsStrings } as const;

/** The translations a host that reads French hands over. */
const french = { fr: frElementsStrings } as const;

/** Every leaf path in a bundle, so two languages can be compared by SHAPE rather than by value. */
const leafPaths = (value: object, prefix = ""): string[] =>
  Object.entries(value)
    .flatMap(([key, entry]) =>
      typeof entry === "object" && entry !== null
        ? leafPaths(entry as object, `${prefix}${key}.`)
        : [`${prefix}${key}`],
    )
    .sort();

describe("the elements' shipped copy", () => {
  it("is complete in every language it ships", () => {
    // The promise the override contract rests on. A partial override is only a PARTIAL override
    // if the base underneath it is whole: a missing leaf in one language renders as an empty
    // button rather than as an error, in the language nobody on the team reads.
    const english = leafPaths(elementsStrings.en);

    expect(english.length).toBeGreaterThan(100);
    for (const language of TRANSLATED) {
      expect(leafPaths(translated[language]), language).toEqual(english);
    }
  });

  it("returns the shipped object itself when nothing is layered on it", () => {
    // Identity, not equality. The provider hands this object to every control below it, so a
    // resolver that rebuilt it per call would change identity on every render and re-render the
    // whole tree. That is the reason `resolveBundle` returns the base when it has no layers,
    // and the reason a `partial` entry for a shipped language would be a mistake.
    expect(resolveElementsStrings("en")).toBe(elementsStrings.en);
    expect(resolveElementsStrings("fr", undefined, french)).toBe(frElementsStrings);
  });

  it("gives an untranslated language English chrome and its own overlay labels", () => {
    // The `partial` layer, which exists for one section and for a real reason: the words burnt
    // into a video frame travel to whoever is sent the file, while the chrome around them is read
    // by the person who chose the language. So German resolves to English controls and German
    // labels rather than to one or the other.
    const german = resolveElementsStrings("de");

    expect(german.controls).toEqual(elementsStrings.en.controls);
    expect(german.videoOverlay.altitude).toBe("Höhe");
    // And the base is untouched by the layering: the merge copies rather than writes through.
    expect(elementsStrings.en.videoOverlay.altitude).toBe("Altitude");
  });

  it("layers an override over the language it resolved", () => {
    const overridden = resolveElementsStrings("fr", { controls: { zoomIn: "Agrandir" } }, french);

    expect(overridden.controls.zoomIn).toBe("Agrandir");
    // Its siblings survive, which is the whole difference between a deep merge and an assignment.
    expect(overridden.controls.zoomOut).toBe(frElementsStrings.controls.zoomOut);
  });

  it("refuses an override that names a language and a section together, as its docblock states", () => {
    // The mix compiles, since each key belongs to one arm of the union. Read by one key, its
    // sections would be folded in no language, and the copy would not change.
    const mixed: ElementsStringsOverrides = {
      controls: { zoomIn: "Closer" },
      fr: { controls: { zoomIn: "Plus près" } },
    };

    for (const language of ["en", "fr", "de"] as const) {
      const resolve = () => resolveElementsStrings(language, mixed, french);

      expect(resolve, language).toThrow(MountayaElementsError);
      expect(resolve, language).toThrow(
        'the override names a language ("fr") and a section ("controls") together',
      );
    }
  });

  it("carries a partial entry for every language it does not build in, and no other", () => {
    // The two halves of one decision, asserted together because either alone is satisfiable by
    // an empty table. A language with no partial entry that is asked for without its translation
    // would burn English labels into that reader's export, which is the failure the layer exists
    // to prevent; French imported keeps its identity above, since the layer stands in only for a
    // language that falls back.
    const layered = Object.keys(elementsStringsPartial).sort();

    expect(layered).toEqual(
      Object.keys(videoOverlayStrings)
        .filter((language) => language !== "en")
        .sort(),
    );
    for (const language of layered) {
      expect(Object.keys(elementsStringsPartial[language as "de"] ?? {}), language).toEqual([
        "videoOverlay",
      ]);
    }
  });
});

describe("a string shown for one state", () => {
  /** The word each language asks its reader to zoom with. */
  const zoomVerbs = { en: /^Zoom in\b/, fr: /^Zoomez\b/ } as const;

  it("tells a reader under the points of interest's zoom to zoom in, in every language", () => {
    // The panel draws it only while the map is too far out to show a point. A sentence about
    // filters sends the reader to rows that are not the cause.
    for (const language of TRANSLATED) {
      const { zoomWarning } = resolveElementsStrings(language, undefined, french).pois;

      expect(zoomWarning, language).toMatch(zoomVerbs[language]);
      expect(zoomWarning, language).not.toMatch(/filt(?:er|re)/i);
    }
  });

  it("tells a reader under the Street View zoom to zoom in, in every language", () => {
    // The control draws it only while the map is too far out to aim a drop. A sentence about
    // coverage says there is nothing to see where zooming in enables the handle.
    for (const language of TRANSLATED) {
      const { unavailableDescription } = resolveElementsStrings(language, undefined, french)
        .tooltips.streetView;

      expect(unavailableDescription, language).toMatch(zoomVerbs[language]);
      expect(unavailableDescription, language).not.toMatch(/coverage|couverture/i);
    }
  });

  it("states the waypoint table's two empty cases in its own words, in every language", () => {
    // A table of waypoints that says the itinerary has no segments tells a reader who filtered
    // every waypoint out that the route itself is empty.
    const places = { en: /\bwaypoint/i, fr: /\bemplacement/i } as const;
    const services = { en: /\bservice/i, fr: /\bservice/i } as const;

    for (const language of TRANSLATED) {
      const { empty, waypointEmpty, waypointFilterEmpty } = resolveElementsStrings(
        language,
        undefined,
        french,
      ).table;

      expect(waypointEmpty, language).toMatch(places[language]);
      expect(waypointEmpty, language).not.toMatch(/segment/i);
      expect(waypointFilterEmpty, language).toMatch(places[language]);
      expect(waypointFilterEmpty, language).toMatch(services[language]);
      expect(new Set([empty, waypointEmpty, waypointFilterEmpty]).size, language).toBe(3);
      for (const sentence of [waypointEmpty, waypointFilterEmpty]) {
        expect(sentence, language).toMatch(/\.$/);
      }
    }
  });

  it("names one action for the directions control, in every language", () => {
    // The control reports a press and the application answers it. Neither a printer nor the
    // route's start is something the control knows, so no language promises one.
    for (const language of TRANSLATED) {
      const { controls, tooltips } = resolveElementsStrings(language, undefined, french);

      expect(tooltips.directions.title, language).toBe(controls.directions);
      expect(tooltips.directions.description, language).not.toMatch(
        /print|imprim|to the start|au départ/i,
      );
    }

    expect(resolveElementsStrings("en").tooltips.directions.description).toBe(
      "Open turn-by-turn directions for this itinerary.",
    );
    expect(resolveElementsStrings("fr", undefined, french).tooltips.directions.description).toBe(
      "Ouvrir les indications détaillées de cet itinéraire.",
    );
  });
});

describe("a tooltip of a control that reports a press", () => {
  it("says what the points of interest control opens, and asks for no zoom", () => {
    // The tooltip is drawn at every zoom. A hint to zoom in is the panel's own note, shown
    // there while it applies.
    for (const language of TRANSLATED) {
      expect(
        resolveElementsStrings(language, undefined, french).tooltips.pois.description,
        language,
      ).not.toMatch(/zoom/i);
    }
  });

  it("names no file format for the download control, which only reports the press", () => {
    for (const language of TRANSLATED) {
      expect(
        resolveElementsStrings(language, undefined, french).tooltips.download.description,
        language,
      ).not.toMatch(/gpx|geojson|kml/i);
    }
  });

  it("says where a refused location is allowed again, in every language", () => {
    // The member's own contract: the tooltip explains the recovery. It names the settings and
    // no browser, since a native device's settings are no browser's.
    const settings = { en: /settings/, fr: /réglages/ } as const;

    for (const language of TRANSLATED) {
      const sentence = resolveElementsStrings(language, undefined, french).tooltips.geolocate
        .deniedDescription;

      expect(sentence, language).toMatch(settings[language]);
      expect(sentence, language).not.toMatch(/browser|navigateur/i);
    }
  });
});

describe("a tooltip's description", () => {
  it("is a sentence that ends with a full stop, in every language", () => {
    // A description reads under its title as a sentence of its own. Left open in one language
    // and closed in another, two tooltips of one surface end two ways.
    for (const language of TRANSLATED) {
      const descriptions = Object.entries(translated[language].tooltips).flatMap(
        ([control, words]) =>
          Object.entries(words).flatMap(([slot, text]) =>
            slot.toLowerCase().endsWith("description") && typeof text === "string"
              ? [{ path: `${language}.tooltips.${control}.${slot}`, text }]
              : [],
          ),
      );

      expect(descriptions.length).toBeGreaterThanOrEqual(
        Object.keys(translated[language].tooltips).length,
      );
      for (const { path, text } of descriptions) {
        expect(text.endsWith("."), `${path}: ${text}`).toBe(true);
        expect(text.endsWith(".."), `${path}: ${text}`).toBe(false);
      }
    }
  });
});

describe("the name each section of the copy is typed by", () => {
  /** Reads a module of this directory's topic as syntax, which is all a name needs. */
  const parsed = (relative: string): ts.SourceFile => {
    const path = join(import.meta.dirname, relative);

    return ts.createSourceFile(path, readFileSync(path, "utf8"), ts.ScriptTarget.ESNext, true);
  };

  /** The name of the type each member of `ElementsStrings` is declared with, by member. */
  const sectionTypes = (): Record<string, string> => {
    const declared = parsed("strings.ts").statements.find(
      (statement): statement is ts.InterfaceDeclaration =>
        ts.isInterfaceDeclaration(statement) && statement.name.text === "ElementsStrings",
    );

    return Object.fromEntries(
      (declared?.members ?? []).flatMap((member) =>
        ts.isPropertySignature(member) &&
        ts.isIdentifier(member.name) &&
        member.type !== undefined &&
        ts.isTypeReferenceNode(member.type) &&
        ts.isIdentifier(member.type.typeName)
          ? [[member.name.text, member.type.typeName.text]]
          : [],
      ),
    );
  };

  /** Every name the i18n entry publishes out of the copy's module. */
  const published = (): string[] =>
    parsed("../index.ts").statements.flatMap((statement) =>
      ts.isExportDeclaration(statement) &&
      statement.moduleSpecifier !== undefined &&
      ts.isStringLiteral(statement.moduleSpecifier) &&
      statement.moduleSpecifier.text === "./rules/strings.js" &&
      statement.exportClause !== undefined &&
      ts.isNamedExports(statement.exportClause)
        ? statement.exportClause.elements.map((element) => element.name.text)
        : [],
    );

  it("names the words of a card by its widget, as the table's and the profile's are named", () => {
    // `WaypointCardStrings` is the name of the override the card element of
    // `@mountaya/elements-react` takes, the form every element's override has. The section it
    // overrides is another type, so it takes another name: one name is one type across the two
    // packages, and an import an editor completes finds one.
    expect(sectionTypes()).toMatchObject({
      profile: "ProfileStrings",
      table: "TableStrings",
      waypointCard: "CardStrings",
    });
    expect(published()).toContain("CardStrings");
    expect(published()).not.toContain("WaypointCardStrings");
  });

  it("publishes the type of every section from the i18n entry", () => {
    const names = Object.values(sectionTypes());

    expect(names.length).toBe(Object.keys(elementsStrings.en).length);
    // The video overlay's labels are published from their own module of the same entry.
    expect([...published(), "VideoOverlayStrings"]).toEqual(expect.arrayContaining(names));
  });
});

describe("the video overlay's labels", () => {
  it("reads a BCP 47 tag by its base language", () => {
    expect(videoOverlayStringsFor("fr-CA").gradient).toBe("Pente");
    expect(videoOverlayStringsFor("DE").altitude).toBe("Höhe");
  });

  it("falls back to English for anything the base map does not render", () => {
    expect(videoOverlayStringsFor("cy")).toBe(videoOverlayStrings.en);
    expect(videoOverlayStringsFor("")).toBe(videoOverlayStrings.en);
  });

  it("is the same object the bundle carries", () => {
    // One table, two readers. The recorder resolves it through this function and a consumer
    // overriding the labels resolves it through the bundle; a second copy would mean a frame
    // and a preview disagreeing about a word.
    const section: keyof ElementsStrings = "videoOverlay";

    expect(elementsStrings.en[section]).toBe(videoOverlayStrings.en);
    expect(resolveElementsStrings("ja").videoOverlay).toEqual(videoOverlayStrings.ja);
  });
});

it("the French table names a waypoint by one word, as its empty states do", () => {
  const { table } = frElementsStrings;

  expect(table.waypoint).toBe("Emplacement");
  expect(table.waypointTitle).toBe("Emplacements le long de l'itinéraire");
  expect(table.waypointEmpty).toContain("emplacement");
});

it("the English table names a waypoint a waypoint, as the studio's waypoint list does", () => {
  const { table } = elementsStrings.en;

  expect(table.waypoint).toBe("Waypoint");
  expect(table.waypointTitle).toBe("Waypoints along the itinerary");
  expect(table.waypointEmpty).toBe("This itinerary has no waypoints to state.");
  expect(table.waypointFilterEmpty).toBe("No waypoint offers every service you picked.");
});

describe("the words the contract's table prints", () => {
  /** The table each translation's printed words come from. */
  const printed = { en: englishWords, fr: frenchWords } as const;

  /**
   * The words only this SDK draws, which the contract's table does not hold: Street View, the
   * video overlay and the editing menu, as whole sections and as the Street View entries of two.
   */
  const OWN_SECTIONS = ["streetView", "videoOverlay", "waypoints"];
  const ownEntries: Readonly<Record<string, readonly string[]>> = {
    controls: ["streetView"],
    tooltips: ["streetView"],
  };

  /**
   * What a section holds, by key: `word` for a string, a counted word and a function alike (the
   * copy turns each of the table's counted words and templates into a function), and a group's
   * own shape under it. A counted word is the mapping that names `other`.
   */
  const shapeOf = (value: unknown): unknown =>
    typeof value === "object" && value !== null && !("other" in value)
      ? Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, shapeOf(entry)]))
      : "word";

  it.each(TRANSLATED)(
    "are every section and word of the %s copy but this SDK's own",
    (language) => {
      // The section types stay hand-written, so this is what holds them to the table's keys: a word
      // the table gains, or a key the copy keeps after the table dropped it, fails here by path.
      const copy: Readonly<Record<string, object>> = Object.fromEntries(
        Object.entries(translated[language]),
      );
      const table: Readonly<Record<string, object>> = printed[language];

      expect(
        Object.keys(copy)
          .filter((section) => !OWN_SECTIONS.includes(section))
          .sort(),
      ).toEqual(Object.keys(table).sort());

      for (const [section, words] of Object.entries(table)) {
        const own = ownEntries[section] ?? [];
        const held = Object.fromEntries(
          Object.entries(copy[section] ?? {}).filter(([key]) => !own.includes(key)),
        );

        expect(shapeOf(held), section).toEqual(shapeOf(words));
      }
    },
  );

  it.each(TRANSLATED)(
    "say in %s what each counted word and clause of the table says",
    (language) => {
      const copy = translated[language];
      const words = printed[language];
      const summary = words.waypointCard.summary;

      expect(copy.search.resultCount(1)).toBe(words.search.resultCount.one.replace("{count}", "1"));
      expect(copy.search.resultCount(2)).toBe(
        words.search.resultCount.other.replace("{count}", "2"),
      );
      // The time slider's offsets, each a counted word of the layers section.
      for (const key of [
        "timeDaysAgo",
        "timeDaysAhead",
        "timeHoursAgo",
        "timeHoursAhead",
      ] as const) {
        expect(copy.layers[key](1), key).toBe(words.layers[key].one.replace("{count}", "1"));
        expect(copy.layers[key](2), key).toBe(words.layers[key].other.replace("{count}", "2"));
      }
      expect(copy.waypointCard.summary.cutoffAt("21:30")).toBe(
        summary.cutoffAt.replace("{moment}", "21:30"),
      );
      expect(copy.waypointCard.summary.openingHours("7:00-19:00")).toBe(
        summary.openingHours.replace("{hours}", "7:00-19:00"),
      );
      expect(copy.waypointCard.summary.stop("15 min")).toBe(
        summary.stop.replace("{elapsed}", "15 min"),
      );
    },
  );

  it("counts zero as English and French each do", () => {
    // The one count the two languages read apart, and the reason the table states forms rather
    // than a function: French names the singular for zero.
    expect(translated.en.search.resultCount(0)).toBe("0 results");
    expect(translated.fr.search.resultCount(0)).toBe("0 résultat");
  });

  it("counts below zero in the other form in both languages", () => {
    // The contract's rule reads a count with its sign: French names the singular for zero and
    // one alone, where CLDR's rule reads a count without its sign and names it for -1 too.
    expect(translated.en.search.resultCount(-1)).toBe("-1 results");
    expect(translated.fr.search.resultCount(-1)).toBe("-1 résultats");
  });
});
