/**
 * What a consumer compiling with `exactOptionalPropertyTypes` writes against
 * `@mountaya/elements`.
 *
 * Nothing here runs. `scripts/check/source/optional-members.test.mjs` compiles this module with the
 * flag on, against source, and it must report nothing. Each `undefined` below stands for a value a
 * caller forwards without knowing whether it holds one.
 *
 * `oxc.config.mjs` excuses it from the undeclared-dependency rule, as a consumer's module with no
 * manifest of its own. The workspace links every `@mountaya/*` package at the root, as it does
 * for the suites beside this directory, which the rule's override for tests covers by name.
 */

import type { Mountaya } from "@mountaya/client";
import type { MountayaMapOptions } from "@mountaya/elements";
import type { CameraPlanInput } from "@mountaya/elements/camera";
import type {
  ElementsStringsOverrides,
  MountayaI18n,
  PartialElementsStrings,
} from "@mountaya/elements/i18n";

/** A map's options, forwarded member by member from a page's own configuration. */
export const mapOptions = (client: Mountaya): MountayaMapOptions => ({
  bearing: undefined,
  center: undefined,
  client,
  constraints: undefined,
  container: "map",
  credential: undefined,
  geolocation: undefined,
  icons: undefined,
  language: undefined,
  maplibre: undefined,
  paint: undefined,
  pitch: undefined,
  style: undefined,
  terrain: undefined,
  terrainVariant: undefined,
  transformRequest: undefined,
  zoom: undefined,
});

/**
 * The two shapes a strings override takes: one bundle per language, and one partial bundle for
 * every language. A page forwards a translation it may not hold, and a label it may not have.
 */
export const stringsOverrides = (
  german: PartialElementsStrings | undefined,
  zoomIn: string | undefined,
): readonly ElementsStringsOverrides[] => [
  { de: german, fr: undefined },
  { controls: { zoomIn }, tooltips: undefined },
];

/** A map's wording, forwarded member by member from a page's own configuration. */
export const i18n = (strings: ElementsStringsOverrides | undefined): MountayaI18n => ({
  language: undefined,
  locale: undefined,
  strings,
});

/**
 * A camera plan's parts, as `createCameraPlan` takes them: a page forwards the output, the shots
 * and the duration of a plan it may hold in part.
 */
export const cameraPlanInput = (): CameraPlanInput => ({
  mode: "director",
  output: undefined,
  shots: undefined,
  targetDurationMs: undefined,
  version: undefined,
});
