import { expect, test } from "vitest";

import { frStudioStrings } from "../fr/rules/fr.js";
import { studioStrings } from "./studioCopy.js";

/**
 * The French copy keeps one word for each of three things a reader meets on one screen.
 *
 * An itinerary's waypoint is an `emplacement`, a point of interest of the map is a
 * `point d'intérêt`, and a via point a routed segment passes through is a `point de passage`.
 * The English keeps the three apart (waypoint, point of interest or POI, via point), and a
 * French that borrowed one's word for another would show a reader two different lists under
 * one title: the waypoint editor's list and the map's layer would both read
 * "Points d'intérêt".
 *
 * Each rule below reads the two bundles leaf by leaf and pairs a French sentence with the English
 * one under the same key, so it holds for a sentence nobody has written yet.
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
        return probe("x", "y", "z");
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

const english = new Map(leaves(studioStrings.en, ""));

/** Every French sentence beside the English one under its key. */
const PAIRS = leaves(frStudioStrings, "").map(([path, french]) => ({
  english: english.get(path) ?? "",
  french,
  path,
}));

const namesWaypoint = /\bwaypoints?\b/i;
const namesPointOfInterest = /\bpoints? of interest\b|\bPOIs?\b/i;
const namesViaPoint = /\bvia points?\b/i;
const namesPlace = /\bplaces?\b/i;

const saysEmplacement = /\bemplacements?\b/i;
const saysPointDInteret = /\bpoints? d['’]intérêt\b/i;
const saysPointDePassage = /\bpoints? de passage\b/i;
const saysLieu = /\blieux?\b/i;

/** The paths of the pairs a predicate holds for, sorted. */
const pathsWhere = (holds: (pair: (typeof PAIRS)[number]) => boolean): string[] =>
  PAIRS.filter(holds)
    .map((pair) => pair.path)
    .sort();

test("a French sentence says « point d'intérêt » only where the English names a point of interest", () => {
  expect(
    pathsWhere(
      (pair) => saysPointDInteret.test(pair.french) && !namesPointOfInterest.test(pair.english),
    ),
  ).toEqual([]);
});

test("a French sentence says « point de passage » only where the English names a via point", () => {
  expect(
    pathsWhere((pair) => saysPointDePassage.test(pair.french) && !namesViaPoint.test(pair.english)),
  ).toEqual([]);
});

test("a French sentence names a waypoint an « emplacement », or names nothing", () => {
  // Some hints and labels stand beside the waypoint they act on and name nothing: "Cliquez pour
  // le déposer". Every other sentence whose English names a waypoint says the word.
  expect(
    pathsWhere((pair) => namesWaypoint.test(pair.english) && !saysEmplacement.test(pair.french)),
  ).toEqual([
    "editing.waypointClickToDrop",
    "editing.waypointClickToMove",
    "segments.saveWaypoint",
    "waypointEditor.iconCircleLabel",
  ]);
});

test("the waypoint's own editors call it an « emplacement » where the English names it", () => {
  const editors = PAIRS.filter(
    (pair) =>
      (pair.path.startsWith("waypointDetails.") || pair.path.startsWith("placeEditor.")) &&
      (namesPlace.test(pair.english) || namesWaypoint.test(pair.english)),
  );

  expect(editors.length).toBeGreaterThan(10);
  // Some sentences say "sur place", on the spot, and name no thing at all.
  expect(
    editors
      .filter((pair) => !saysEmplacement.test(pair.french))
      .map((pair) => pair.path)
      .sort(),
  ).toEqual([
    "waypointDetails.amenitiesHelp",
    "waypointDetails.arrivalHelp",
    "waypointDetails.stopHelp",
  ]);
});

test("« lieu » is a place a search finds, never a waypoint", () => {
  expect(pathsWhere((pair) => saysLieu.test(pair.french))).toEqual([
    "search.category.places",
    "search.placeholder",
  ]);
});

test("no French sentence abbreviates a point of interest", () => {
  expect(pathsWhere((pair) => /\bPOIs?\b/.test(pair.french))).toEqual([]);
});

test("the three words are each in use, so the rules above read a bundle that holds them", () => {
  expect(pathsWhere((pair) => saysEmplacement.test(pair.french)).length).toBeGreaterThan(20);
  expect(pathsWhere((pair) => saysPointDInteret.test(pair.french)).length).toBeGreaterThan(5);
  expect(pathsWhere((pair) => saysPointDePassage.test(pair.french)).length).toBeGreaterThan(2);
  expect(PAIRS.length).toBeGreaterThan(1000);
});

test("the waypoint's editors name it a waypoint in English, and a place only on the ground", () => {
  // The waypoint list, its add button and its empty state say "waypoint", so the editor that
  // opens from a row says it too. "Place" stays only where a sentence means the location on the
  // ground: the services found there, the time spent there, how to reach it, when to leave it,
  // its pictures.
  const editors = [...english]
    .filter(
      ([path, text]) =>
        (path.startsWith("waypointDetails.") || path.startsWith("placeEditor.")) &&
        namesPlace.test(text),
    )
    .map(([path]) => path)
    .sort();

  expect(editors).toEqual([
    "waypointDetails.amenitiesHelp",
    "waypointDetails.arrivalHelp",
    "waypointDetails.contactHelp",
    "waypointDetails.cutoffHelp",
    "waypointDetails.stopHelp",
  ]);
  expect(english.get("waypointDetails.title")).toBe("Edit waypoint details");
  expect(english.get("waypointDetails.saveFailed")).toBe("Could not save this waypoint's details.");
});
