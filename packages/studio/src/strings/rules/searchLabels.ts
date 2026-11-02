import type { StudioStrings } from "./en.js";

/**
 * SearchLabelCopy is the `search.labels` section this module reads: the word each wire value of
 * a search result reads as, by the kind of value it is.
 */
export type SearchLabelCopy = StudioStrings["search"]["labels"];

/**
 * searchLabelWord answers the word a reader reads for one wire value of a search result, in the
 * language `copy` is in, or `undefined` for a value the copy has no word for.
 *
 * It is the body of the `resolveLabel` a `SearchWording` of `@mountaya/elements/search` takes: a
 * surface that mounts a search hands over `(label) => searchLabelWord(copy, label)` beside the
 * viewer's units, and every row's category and way tags read in the language of the studio
 * instead of as English titles of the wire values.
 *
 * A place's and a POI's category always have a word, since the copy holds every member of both
 * vocabularies. A way's `highway`, `sac_scale` and `surface` tags are open, so a tag the copy
 * does not hold answers `undefined` and the describer words the tag itself. The value is read as
 * an own property of the copy, so a tag spelled like a member every object inherits
 * (`constructor`) answers `undefined` too.
 *
 * The label is stated by the copy's own kinds, and every `SearchLabel` of
 * `@mountaya/elements/search` is one. That type is not named here: the declarations of the
 * search entry reach the map's shared types, and with them the DOM library, which a program
 * that reads this entry for its words does not name.
 *
 * @param copy The `search.labels` section of the language the row reads in.
 * @param label The wire value to word, with the kind of value it is.
 * @returns The word, or `undefined` when the copy holds none for the value.
 *
 * @example
 * ```ts
 * import { frStudioStrings } from "@mountaya/studio/strings/fr";
 *
 * const labels = frStudioStrings.search.labels;
 *
 * searchLabelWord(labels, { kind: "poiCategory", value: "HUT" }); // "Refuge"
 * searchLabelWord(labels, { kind: "highway", value: "corridor" }); // undefined
 * ```
 */
export const searchLabelWord = (
  copy: SearchLabelCopy,
  label: { readonly kind: keyof SearchLabelCopy; readonly value: string },
): string | undefined => {
  const words: Readonly<Record<string, string>> = copy[label.kind];

  return Object.hasOwn(words, label.value) ? words[label.value] : undefined;
};
