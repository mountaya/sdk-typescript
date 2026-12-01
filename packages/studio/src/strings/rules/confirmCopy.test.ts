import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

import { expect, test } from "vite-plus/test";

import { frStudioStrings } from "../fr/rules/fr.js";
import { CONFIRM_COPY_LABELS, confirmSentence } from "./confirmCopy.js";
import { studioStrings } from "./studioCopy.js";

/** Each translation, keyed by its language. */
const translated = { en: studioStrings.en, fr: frStudioStrings } as const;

/**
 * The table and the handlers are two halves of one contract, and nothing else holds them
 * together: a tool names its wording as a string, so a tool that names a wording the table does
 * not answer compiles, ships, and shows a generic prompt where a specific one was written.
 *
 * So the labels are read out of the handlers' own source rather than restated. That is the only
 * form of this assertion that survives someone adding a destructive tool without reading this
 * file, which is the case it exists for.
 *
 * The labels are read as SOURCE rather than through a barrel: they are string literals inside
 * definition objects and inline `ctx.confirm` calls, so there is no exported value to read them
 * from, and the scan is the only way to ask what the code actually declares.
 */
/**
 * Every module that can NAME a wording, gathered by kind.
 *
 * Both packages are walked whole. A tool's confirmation policy is the common way to name wording,
 * and those live in this package's `handlers/` directories, but it is not the only way: a prompt
 * whose necessity depends on a computed result rather than on which tool ran is raised through
 * `ctx.confirm` directly. The route-hazard prompt is one, built by `routeHazardConfirmation` in
 * `segments/rules/` and raised by `SegmentDraftEngine`, and a scan scoped to `handlers/` cannot
 * see its three labels, so `confirmSentence` would answer undefined and the dialog would fall back
 * to the generic "Confirm?" over a body that is specific. The sibling is walked whole for the same
 * reason: a hook, a provider or a component there may raise a prompt of its own.
 *
 * `strings/` is the one directory left out. It is where the words live rather than where a
 * wording is named, and its bundles carry `descriptionLabel` as ordinary copy keys.
 */
const SRC = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const REACT_SRC = join(SRC, "..", "..", "studio-react", "src");

const sourceModules = (dir: string): string[] =>
  readdirSync(dir).flatMap((entry) => {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      return sourceModules(full);
    }

    return entry.endsWith(".ts") || entry.endsWith(".tsx") ? [full] : [];
  });

const labelField =
  /\b(?:acknowledgeLabel|cancelLabel|confirmLabel|descriptionLabel|titleLabel):\s*"([^"]+)"/g;

const registryLabels = (): string[] => {
  const files = [
    ...sourceModules(SRC).filter((file) => !relative(SRC, file).startsWith(`strings${sep}`)),
    ...sourceModules(REACT_SRC),
  ].filter((file) => !file.includes(".test."));

  expect(files.length).toBeGreaterThan(30);

  const found = files.flatMap((file) => [...readFileSync(file, "utf8").matchAll(labelField)]);

  return [...new Set(found.map(([, label]) => label ?? ""))].sort();
};

test("every wording a tool names is one the table answers", () => {
  const labels = registryLabels();

  // The extractor's own control: a pattern that stopped matching would report an empty set,
  // which every containment below would then satisfy.
  expect(labels.length).toBeGreaterThan(30);

  // The control for everything outside `handlers/`: these three labels are named only by the
  // route-hazard prompt's rule, so a walk that stopped reaching past `handlers/` (a move, a
  // rename) fails here rather than quietly narrowing the gate.
  expect(labels).toContain("editing.routeHazardTitle");
  expect(labels).toContain("editing.routeHazardConfirm");
  expect(labels).toContain("editing.routeHazardDescription");

  expect(labels.filter((label) => !CONFIRM_COPY_LABELS.includes(label))).toEqual([]);
});

test("the table answers nothing the registry stopped naming", () => {
  const labels = registryLabels();

  expect([...CONFIRM_COPY_LABELS].filter((label) => !labels.includes(label)).sort()).toEqual([]);
});

test("every wording resolves to a sentence in both languages", () => {
  for (const language of ["en", "fr"] as const) {
    const copy = translated[language];

    for (const label of CONFIRM_COPY_LABELS) {
      const sentence = confirmSentence(copy, label, {
        distance: "1.2 km",
        first: "Approach",
        name: "Summit ridge",
        second: "Summit ridge",
      });

      expect(sentence, `${language}: ${label}`).toBeTruthy();
    }
  }
});

test("the two sentences that take values read them", () => {
  const merge = confirmSentence(studioStrings.en, "confirm.mergeSegments.body", {
    first: "Approach",
    second: "Summit ridge",
  });

  expect(merge).toContain("Approach");
  expect(merge).toContain("Summit ridge");

  const split = confirmSentence(studioStrings.en, "confirm.splitSegment.body", {
    distance: "1.2 km",
    name: "Summit ridge",
  });

  expect(split).toContain("Summit ridge");
  expect(split).toContain("1.2 km");
});

test("an absent label asks for the generic prompt rather than failing", () => {
  expect(confirmSentence(studioStrings.en, undefined)).toBeUndefined();
  expect(confirmSentence(studioStrings.en, "confirm.notAWording")).toBeUndefined();
});

test("the route-hazard prompt names the kind of way it asks about, in the reader's language", () => {
  const privateWay = { hazards: "private" };

  expect(confirmSentence(studioStrings.en, "editing.routeHazardTitle", privateWay)).toBe(
    "Route through private land",
  );
  expect(confirmSentence(frStudioStrings, "editing.routeHazardTitle", privateWay)).toBe(
    "Passage par une voie privée",
  );
  expect(confirmSentence(frStudioStrings, "editing.routeHazardDescription", privateWay)).toBe(
    `${frStudioStrings.editing.routeHazards.private.sentence} ${frStudioStrings.editing.routeHazardClosing}`,
  );
});

test("a route-hazard prompt about several kinds takes the title for several and tells each", () => {
  const several = { hazards: "forbidden,tollway" };

  expect(confirmSentence(studioStrings.en, "editing.routeHazardTitle", several)).toBe(
    "Route through restricted ways",
  );
  expect(confirmSentence(frStudioStrings, "editing.routeHazardTitle", several)).toBe(
    "Passage par des voies réglementées",
  );
  expect(confirmSentence(studioStrings.en, "editing.routeHazardDescription", several)).toBe(
    [
      studioStrings.en.editing.routeHazards.forbidden.sentence,
      studioStrings.en.editing.routeHazards.tollway.sentence,
      studioStrings.en.editing.routeHazardClosing,
    ].join(" "),
  );
});

test("every kind of hazard has its own title and sentence in both languages", () => {
  for (const language of ["en", "fr"] as const) {
    const told = Object.values(translated[language].editing.routeHazards);

    expect(new Set(told.map((hazard) => hazard.title)).size, language).toBe(told.length);
    expect(new Set(told.map((hazard) => hazard.sentence)).size, language).toBe(told.length);
  }
});

test("a hazard code no language tells is left out of the prompt rather than echoed", () => {
  const values = { hazards: "military,private" };

  expect(confirmSentence(studioStrings.en, "editing.routeHazardTitle", values)).toBe(
    "Route through private land",
  );
  expect(confirmSentence(studioStrings.en, "editing.routeHazardDescription", values)).not.toContain(
    "military",
  );
});
