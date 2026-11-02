/**
 * Every capability the studio needs from the world around it, in one place.
 *
 * Each of these is something the studio cannot do for itself and a host can do differently: where
 * a device fix comes from, what time it is, where a preference is kept, and whether there is
 * anywhere outside the product to send someone. They are gathered into one interface for the
 * reason a Dart or Swift port exists at all: the list IS the port's checklist, and a port that
 * reads one file per seam has a chance to miss one in each.
 *
 * Three properties hold for every member, and they are what makes this a seam rather than a bag
 * of options:
 *
 *  - **Framework-free.** Nothing here names React, a hook, a component or the DOM. A binding
 *    lives one level up, in `@mountaya/studio-react`, and a port writes its own.
 *  - **A defined absence.** Every seam has a shipped implementation that does nothing, and doing
 *    nothing is a STATE every surface already renders: a geolocation that answers `no_api`, a
 *    storage that forgets, a link provider that offers nowhere. Turning one off needs no new
 *    branch anywhere. {@link CameraPlanner} is the one member this reads differently for, and
 *    its own docblock says why: what a host varies there is where the work runs, not whether.
 *  - **Total.** No method throws. A private-mode browser refusing storage, a blocked permissions
 *    descriptor, a quota that is full: each is an answer, never an exception a surface has to
 *    wrap.
 */

import { type CameraPlanner, synchronousCameraPlanner } from "@mountaya/elements/camera";
import {
  browserGeolocation,
  type GeolocationSeam,
  inertGeolocation,
} from "@mountaya/elements/seams";

import { type Clock, systemClock } from "./clock.js";
import { createIntlFormatters, type StudioFormatters } from "./formatters.js";
import { type StudioIds, systemStudioIds } from "./ids.js";
import { googleMapsLinks, inertStudioLinks, type StudioLinks } from "./links.js";
import { browserSaveFile, inertStudioSaveFile, type StudioSaveFile } from "./saveFile.js";
import { localStudioStorage, memoryStudioStorage, type StudioStorage } from "./storage.js";

/** StudioSeams is every capability the studio takes from its host. */
export interface StudioSeams {
  /** Where a Camera Plan is resolved into per-frame poses, and therefore on which thread. */
  readonly cameraPlanner: CameraPlanner;
  /** Where a product-meaningful moment or delay comes from. */
  readonly clock: Clock;
  /** How a number, a date and a relative moment reach a screen. */
  readonly formatters: StudioFormatters;
  /** Where a device fix comes from, and whether asking would prompt. */
  readonly geolocation: GeolocationSeam;
  /** Where a client-side id comes from, for a draft that has no resource to name yet. */
  readonly ids: StudioIds;
  /** Where a link to somewhere outside the product goes, or that there is none. */
  readonly links: StudioLinks;
  /** Where a file the studio produced goes: a disk, a share sheet, or nowhere. */
  readonly saveFile: StudioSaveFile;
  /** Where a preference that outlives a session is kept. */
  readonly storage: StudioStorage;
}

/**
 * createDefaultStudioSeams is the studio wired to the browser it is running in.
 *
 * What an application mounting the studio in a page gets without asking for anything, and the
 * baseline a host overrides one member of rather than every one.
 *
 * `locale` is separate from the map's `language`, and `StudioProvider` of
 * `@mountaya/studio-react` defaults it to that language, which is the right default and not the
 * same decision: see {@link StudioFormatters}.
 *
 * @param locale - The BCP 47 locale the formatters write in. Defaults to `"en"`.
 */
export const createDefaultStudioSeams = (locale = "en"): StudioSeams => ({
  cameraPlanner: synchronousCameraPlanner(),
  clock: systemClock(),
  formatters: createIntlFormatters(locale),
  geolocation: browserGeolocation(),
  ids: systemStudioIds,
  links: googleMapsLinks,
  saveFile: browserSaveFile,
  storage: localStudioStorage(),
});

/**
 * createInertStudioSeams is the studio with every capability switched off, and it still renders.
 *
 * Not a test fixture, though a test is welcome to it. It is the shape of a studio rendered
 * somewhere with no browser to ask (a server-side frame render, a print export, a preview
 * worker), and it is the honest answer for a deployment that must not locate people, must not
 * remember them, and must not link out. Its clock still moves, because a studio whose timers
 * never fire is a studio whose alerts never clear.
 *
 * Its ids are the platform's own, as in the default assembly. A host that needs the same ids on
 * every run names `sequentialStudioIds()` beside it.
 *
 * @param locale - The BCP 47 locale the formatters write in. Defaults to `"en"`.
 */
export const createInertStudioSeams = (locale = "en"): StudioSeams => ({
  // The synchronous one in both assemblies, and it is not an oversight that there is no inert
  // twin. "Do not resolve a flight" is not a state any surface renders (a preview with no poses
  // is a blank canvas, not a switched-off capability), so the defined absence this seam has is
  // the default itself. What a host varies here is the THREAD, never whether the work happens.
  cameraPlanner: synchronousCameraPlanner(),
  clock: systemClock(),
  formatters: createIntlFormatters(locale),
  geolocation: inertGeolocation,
  // The platform's generator in both assemblies, for the reason the camera planner above has no
  // inert twin: "do not mint an id" is no state a surface renders, because a draft with no
  // handle is a draft nothing can address. A predictable id is a choice a replay, a frame render
  // or a test makes by naming `sequentialStudioIds`, and never a default: two sessions that
  // counted from one would mint the same handles.
  ids: systemStudioIds,
  links: inertStudioLinks,
  saveFile: inertStudioSaveFile,
  storage: memoryStudioStorage(),
});

/**
 * StudioSeamAbsences is every seam a `StudioToolContext` may leave out, each with its absence.
 *
 * A tool context names `saveFile` and may name these, so each handler that reads one needs an
 * answer for the context that did not. The answers are members of this interface and of nothing
 * else: a handler reads {@link studioSeamAbsences} and never chooses an implementation itself.
 */
export interface StudioSeamAbsences {
  /** Resolves a flight on the calling thread, which is where it runs with no seam at all. */
  readonly cameraPlanner: CameraPlanner;
  /** The system clock. Time is no capability a host declines, so the absence still moves. */
  readonly clock: Clock;
  /**
   * The inert form: `locate` answers `no_api` and asking never prompts. A host that named no
   * geolocation is located through no page, so a headless host needs no branch to decline.
   */
  readonly geolocation: GeolocationSeam;
  /**
   * The platform's UUID. Never a counter: a predictable id is chosen by the host that needs one
   * (`sequentialStudioIds`), and a default that counted would repeat across sessions.
   */
  readonly ids: StudioIds;
}

/**
 * studioSeamAbsences is what a tool context that names no seam is answered with, stated once.
 *
 * Each member is the one {@link createInertStudioSeams} assembles for the same seam, so a context
 * that leaves a seam out and a host that passed the inert assembly behave alike. A handler writes
 * `ctx.clock ?? studioSeamAbsences.clock` and imports no implementation: which implementation
 * stands for an absent seam is decided here, for every handler at once.
 *
 * Frozen and built once. Every member is stateless, so one instance serves every dispatch.
 */
export const studioSeamAbsences: StudioSeamAbsences = /*#__PURE__*/ Object.freeze({
  cameraPlanner: /*#__PURE__*/ synchronousCameraPlanner(),
  clock: /*#__PURE__*/ systemClock(),
  geolocation: inertGeolocation,
  ids: systemStudioIds,
});
