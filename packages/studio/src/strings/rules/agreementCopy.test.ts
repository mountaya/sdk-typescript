import { expect, test } from "vite-plus/test";

import { frStudioStrings } from "../fr/rules/fr.js";
import { enStrings } from "./en.js";

/**
 * The studio states a limit or a lock as a fact and asks nothing of its reader.
 *
 * Mountaya is sold on a signed agreement, so no step a reader takes inside the studio lifts a
 * limit or unlocks a feature: creating an organization buys nothing, and a payment method is the
 * host's to ask for. The host adds its own words to a refusal (`StudioBillingGate` in
 * `@mountaya/studio-react` beside a create, a `RecoveryAddendum` for the agent); the studio's
 * sentence says what holds and links nowhere.
 */

/** Every leaf, as the dotted path that reaches it paired with one text it produces. */
const leaves = (node: unknown, path: string): [string, string][] => {
  if (typeof node === "string") {
    return [[path, node]];
  }

  // A function leaf is a sentence with a hole: called with placeholders, it yields the words
  // around the hole, which are what is read here.
  if (typeof node === "function") {
    const probe = node as (...args: unknown[]) => unknown;
    const produced = (() => {
      try {
        return probe(2, 2, 2);
      } catch {
        return undefined;
      }
    })();

    return typeof produced === "string" ? [[path, produced]] : [];
  }

  if (typeof node !== "object" || node === null) {
    return [];
  }

  return Object.entries(node).flatMap(([key, child]) =>
    leaves(child, path === "" ? key : `${path}.${key}`),
  );
};

/** The words that ask a reader to buy, create or add something to lift a limit. */
const CALLS_TO_ACTION = [
  /\bunlock/i,
  /\blift this limit\b/i,
  /\bcreate or join\b/i,
  /\bor create one\b/i,
  /\badd a payment method\b/i,
  /débloqu/i,
  /\blever cette limite\b/i,
  /\bcréez ou rejoignez\b/i,
  /\bcréez-en une\b/i,
  /\bajoutez un moyen de paiement\b/i,
];

test.each([
  ["en", enStrings],
  ["fr", frStudioStrings],
])("no %s sentence asks its reader to create, join, unlock or pay", (_language, bundle) => {
  const asking = leaves(bundle, "")
    .filter(([, text]) => CALLS_TO_ACTION.some((pattern) => pattern.test(text)))
    .map(([path]) => path);

  expect(asking).toEqual([]);
});

test("a limit and a lock read as the fact alone, in every language", () => {
  expect(enStrings.itineraryForm.limit.guard(3)).toBe("You've reached the limit of 3 itineraries.");
  expect(frStudioStrings.itineraryForm.limit.guard(3)).toBe(
    "Vous avez atteint la limite de 3 itinéraires.",
  );
  expect(enStrings.import.dropzone.blockedLimit).toBe("You've reached the itinerary limit");
  expect(frStudioStrings.import.dropzone.blockedLimit).toBe(
    "Vous avez atteint la limite d'itinéraires",
  );
  expect(enStrings.organizationSelect.helpDescription).toBe(
    "Keeps your maps private to your organization. The co-pilot, real-time collaboration and Map Publishing work on an organization's itineraries.",
  );
  expect(frStudioStrings.organizationSelect.helpDescription).toBe(
    "Garde vos cartes privées au sein de votre organisation. Le copilote, la collaboration en temps réel et la Publication de cartes fonctionnent sur les itinéraires d'une organisation.",
  );
  expect(enStrings.publish.personal.description).toBe(
    "Only an organization's itineraries can be published, and this one is personal.",
  );
  expect(frStudioStrings.publish.personal.description).toBe(
    "Seuls les itinéraires d'une organisation peuvent être publiés, et celui-ci est personnel.",
  );

  // No failure says a payment method is missing: no studio write asks for one, the Data API's
  // card gate being the only one, and it answers a plain 402.
  for (const bundle of [
    enStrings.failure,
    enStrings.formError,
    frStudioStrings.failure,
    frStudioStrings.formError,
  ]) {
    for (const sentence of Object.values(bundle)) {
      if (typeof sentence === "string") {
        expect(sentence).not.toMatch(/payment method|moyen de paiement/i);
      }
    }
  }
});
