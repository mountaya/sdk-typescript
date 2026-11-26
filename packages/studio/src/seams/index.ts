/**
 * `@mountaya/studio/seams`: every capability the studio takes from the world around it.
 *
 * Each seam ships with the implementation that reads the platform and the one that does nothing,
 * plus {@link StudioSeams}, which is all of them together, and the two assemblies a host starts
 * from. The camera planner (`StudioSeams.cameraPlanner`) is the exception on both counts: it
 * wraps work the studio can do for itself, and what a host changes about it is the thread rather
 * than whether it happens.
 *
 * Three of them are NOT members of {@link StudioSeams}, and the difference is who reads them.
 * The clock, the storage and the formatters are read by RULES, which take a seams object. The
 * notifier and the navigation blocker are read by SURFACES (a toast raised by a row inside a
 * panel, a departure held by a guard), and a surface reaches those through whatever its
 * framework gives it rather than through an object threaded down by hand. The persistence
 * drawer is read by the local persistence a host builds over it (`localStudioPersistence`). They
 * are stated here anyway, because the checklist is the point: a port that reads this file has
 * the full list of what a host must answer, where these declared beside a React provider or a
 * persistence are ones a port would never find.
 *
 * An entry of its own rather than names on the root barrel, for the reason the root is kept
 * narrow: a consumer who takes the tool contracts should not type-check a storage implementation
 * to reach them, and a host wiring seams wants exactly this list and nothing else in it. It is
 * also the file a Dart or Swift port is written FROM: the whole checklist, in one place, with
 * the absence of each stated beside it.
 *
 * ```ts
 * import { createDefaultStudioSeams, memoryStudioStorage } from "@mountaya/studio/seams";
 *
 * const seams = { ...createDefaultStudioSeams("fr-CH"), storage: memoryStudioStorage() };
 * ```
 */

// The clock seam is the elements' own, so a host hands one clock to the studio and to the elements.
export { type Clock, manualClock, repeatEvery, systemClock } from "@mountaya/elements/seams";

export {
  createIntlFormatters,
  type StudioFormatters,
  type StudioRelativeUnit,
} from "./rules/formatters.js";
export { type StudioIds, sequentialStudioIds, systemStudioIds } from "./rules/ids.js";
export {
  googleMapsLinks,
  inertStudioLinks,
  openStreetMapLinks,
  type StudioLinks,
} from "./rules/links.js";
export {
  inertNavigationBlocker,
  inertNavigationHold,
  isStudioOwnNavigation,
  type StudioNavigationAttempt,
  type StudioNavigationBlocker,
  type StudioNavigationHold,
  type StudioNavigationTarget,
} from "./rules/navigation.js";
export { inertStudioNotify, type StudioNotify } from "./rules/notify.js";
export {
  localPersistenceDrawer,
  memoryPersistenceDrawer,
  type StudioPersistenceDrawer,
} from "./rules/persistenceDrawer.js";
export {
  browserSaveFile,
  inertStudioSaveFile,
  type StudioFile,
  type StudioSaveFile,
} from "./rules/saveFile.js";
export {
  createDefaultStudioSeams,
  createInertStudioSeams,
  type StudioSeams,
} from "./rules/seams.js";
export {
  localStudioStorage,
  memoryStudioStorage,
  type StudioStorage,
  type StudioStorageKey,
} from "./rules/storage.js";
