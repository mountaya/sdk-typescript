import { describe, expect, test } from "vite-plus/test";

import { displayNameSchema } from "../../edit/rules/draftMetadata.js";
import { frStudioStrings } from "../fr/rules/fr.js";
import { studioStrings } from "./studioCopy.js";

/** The languages Mountaya translates the studio into: English built in, French imported. */
const TRANSLATED = ["en", "fr"] as const;

/** Each translation, keyed by its language. */
const translated = { en: studioStrings.en, fr: frStudioStrings } as const;

/**
 * The name each language writes out of one adjective and one noun of its banks.
 *
 * `itineraryForm.friendlyName` is where a language states which word comes first and how the
 * adjective agrees with the noun. The rule that draws the two words holds no language, so what a
 * generated name reads as is decided here and nowhere else.
 */

/**
 * The gender of every noun of the French bank, stated here a second time on purpose: the case
 * below fails for a noun the bundle holds and this table does not, so a noun cannot join the bank
 * without its gender being written down and checked.
 */
const frenchNounGenders: Readonly<Record<string, "feminine" | "masculine">> = {
  Arête: "feminine",
  Ascension: "feminine",
  Boucle: "feminine",
  Col: "masculine",
  Crête: "feminine",
  Gorge: "feminine",
  Passage: "masculine",
  Prairie: "feminine",
  Sentier: "masculine",
  Sommet: "masculine",
  Traversée: "feminine",
  Vallée: "feminine",
};

/** What each adjective of the French bank reads as beside a feminine noun. */
const frenchFeminineForms: Readonly<Record<string, string>> = {
  Altier: "Altière",
  Brumeux: "Brumeuse",
  Caché: "Cachée",
  Doré: "Dorée",
  Émeraude: "Émeraude",
  Ensoleillé: "Ensoleillée",
  Escarpé: "Escarpée",
  Givré: "Givrée",
  Sauvage: "Sauvage",
  Silencieux: "Silencieuse",
  Vallonné: "Vallonnée",
  Venteux: "Venteuse",
};

describe("itineraryForm.friendlyName", () => {
  test("an English name reads adjective then noun", () => {
    const { friendlyName } = studioStrings.en.itineraryForm;

    expect(friendlyName("Misty", "Valley")).toBe("Misty Valley");
  });

  test("a French name reads noun then adjective, agreed with the noun, for every noun of the bank", () => {
    const { friendlyName, nameAdjectives, nameNouns } = frStudioStrings.itineraryForm;

    // Every word of the bank is one this suite states the gender or the feminine of.
    expect([...nameNouns].sort()).toEqual(Object.keys(frenchNounGenders).sort());
    expect([...nameAdjectives].sort()).toEqual(Object.keys(frenchFeminineForms).sort());

    const written = nameNouns.flatMap((noun) =>
      nameAdjectives.map((adjective) => friendlyName(adjective, noun)),
    );
    const expected = nameNouns.flatMap((noun) =>
      nameAdjectives.map((adjective) =>
        frenchNounGenders[noun] === "feminine"
          ? `${noun} ${frenchFeminineForms[adjective]}`
          : `${noun} ${adjective}`,
      ),
    );

    expect(written).toEqual(expected);
    expect(written).toContain("Vallée Brumeuse");
    expect(written).toContain("Sommet Brumeux");
  });

  test("a French word the bundle does not hold is written as it was given, after its noun", () => {
    // A host that overrides a bank with words of its own gets them in French order. Their
    // agreement is the host's to state, by overriding `friendlyName` beside the bank.
    const { friendlyName } = frStudioStrings.itineraryForm;

    expect(friendlyName("Lointain", "Refuge")).toBe("Refuge Lointain");
    expect(friendlyName("Lointain", "Vallée")).toBe("Vallée Lointain");
    expect(friendlyName("Doré", "Refuge")).toBe("Refuge Doré");
  });

  test.each(TRANSLATED)("every %s name is a valid itinerary name", (language) => {
    const { friendlyName, nameAdjectives, nameNouns } = translated[language].itineraryForm;

    // A new itinerary opens with a name the create form accepts, so every pair a shipped bank
    // can produce is held to the display-name rule itself, in the form the language writes it.
    const refused = nameAdjectives
      .flatMap((adjective) => nameNouns.map((noun) => friendlyName(adjective, noun)))
      .filter((name) => !displayNameSchema.safeParse(name).success);

    expect(nameAdjectives.length).toBeGreaterThan(1);
    expect(nameNouns.length).toBeGreaterThan(1);
    expect(refused).toEqual([]);
  });
});
