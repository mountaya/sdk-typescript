/// <reference types="google.maps" />

/**
 * The one bootstrap of Google's Maps JS API this repository makes.
 *
 * Two surfaces ask Google about Street View and neither can be the other's. `StreetViewControl`
 * asks as part of a DROP: the pegman is over a point, the corridor gate has already passed, and
 * the answer decides whether the handle opens or bounces. The studio's map context menu asks with
 * no handle attached, at an arbitrary right-click, to decide whether to offer "Open in Street
 * View" at all. Same question, same radius, different moment.
 *
 * What they share is the bootstrap. Google's `setOptions` is PROCESS-GLOBAL and takes effect
 * once: whichever surface runs first sets the key for the page, and a second declaration lands on
 * an API that has already loaded. So there is one `optionsConfigured` flag, in one module, and it
 * is the reason the loader and the coverage check live together rather than in the packages that
 * happen to render them.
 *
 * It lives in `@mountaya/elements-react` rather than in `@mountaya/studio-react` because the
 * control that needs it is here: `@googlemaps/js-api-loader` is an optional peer of this package,
 * and the studio reaches this module through the published entry like any other consumer.
 *
 * **No declaration this package ships names the `google` namespace.** `loadStreetViewLibrary`
 * resolves with no value and the caller takes the library from `importLibrary("streetView")`, so
 * the reference directive above serves this source alone: it is dropped from the emitted
 * declarations, where it would put a global `google` namespace into every consumer's program.
 * `@types/google.maps` is an optional peer for the same reason, needed only by a consumer who
 * compiles this source under the `@mountaya/source` condition.
 *
 * The loader is imported DYNAMICALLY, and that is load-bearing rather than a style: an application
 * that never mounts a Street View surface never resolves the peer, and a bundler that saw a static
 * import would hoist the Maps JS API into every consumer's graph. the build emits one file per entry
 * over the whole reachable graph, so a static import here is an `import … from
 * "@googlemaps/js-api-loader"` at the top of the root bundle whether or not the consumer holds a
 * key. `boundary.test.ts` holds that shape ("reaches the Maps JS API loader only through a dynamic
 * import").
 */

import { inDevelopment, MountayaElementsError } from "@mountaya/elements";
import { errorFrom } from "@mountaya/elements/errors";

/**
 * PANORAMA_RADIUS_METERS is how far from the asked-for point Google may answer with, in meters.
 *
 * It matches a drop's aim tolerance: a pegman released near a covered road resolves to the
 * nearest panorama rather than refusing because the release was a few meters off the centreline.
 * The context menu inherits the same number so the menu offering Street View and the drop
 * opening it can never disagree about whether a point is covered.
 */
const PANORAMA_RADIUS_METERS = 50;

/**
 * The one-time Maps JS API configuration guard.
 *
 * The first `importLibrary` triggers the script load, so the key and version have to be in
 * place before it and must not be re-declared after.
 */
let optionsConfigured = false;

/**
 * Every error {@link mapsLoader} throws for a missing peer, so a caller tells one from any other.
 */
const missingPeerErrors = new WeakSet<Error>();

/** Whether the missing peer has been written to the console of this page. */
let missingPeerWritten = false;

/**
 * mapsLoader resolves the optional peer, or explains which install is missing.
 *
 * The `import()` sits inside a `try` block, and that is load-bearing. webpack and Turbopack
 * resolve its specifier as they build and fail the build where the package is absent, unless
 * the import is inside a `try`, which both read as optional. A `.catch()` on the promise is the
 * same program at run time and a failed `next build` for an application that never opens Street
 * View. `boundary.test.ts` holds that shape ("asks for the Maps JS API loader inside a try
 * block").
 *
 * @throws {MountayaElementsError} When `@googlemaps/js-api-loader` is not installed. A bare
 * module-resolution failure at this point reads as a bundler error in a file the consumer has
 * never seen; naming the install is the difference between a dead end and a next step.
 */
const mapsLoader = async () => {
  try {
    return await import("@googlemaps/js-api-loader");
  } catch {
    const missing = new MountayaElementsError(
      "Street View needs the optional peer @googlemaps/js-api-loader. Install it, or take the drop yourself with onDrop.",
    );
    missingPeerErrors.add(missing);

    throw missing;
  }
};

/**
 * streetViewLibrary configures the Maps JS API on its first call and resolves the Street View
 * library.
 *
 * Module-private, so the library's type stays out of every declaration this package ships; the
 * published {@link loadStreetViewLibrary} resolves the same load with no value.
 *
 * @throws {MountayaElementsError} When `@googlemaps/js-api-loader` is not installed, as
 * {@link mapsLoader} says.
 */
const streetViewLibrary = async (apiKey: string): Promise<google.maps.StreetViewLibrary> => {
  const loader = await mapsLoader();

  if (!optionsConfigured) {
    loader.setOptions({ key: apiKey, v: "weekly" });
    optionsConfigured = true;
  }

  return loader.importLibrary("streetView");
};

/**
 * loadStreetViewLibrary configures the Maps JS API with the key on its first call and resolves,
 * with no value, once the Street View library has loaded.
 *
 * The caller takes the library itself from `importLibrary("streetView")` in
 * `@googlemaps/js-api-loader`, which answers at once after this resolves:
 *
 * ```ts
 * await loadStreetViewLibrary(apiKey);
 * const { StreetViewPanorama } = await importLibrary("streetView");
 * ```
 *
 * The key arrives as an argument rather than off a module constant. Google's `setOptions` is
 * process-global and takes effect once, so whoever calls first decides the key for the page,
 * which makes the caller the only honest place to name it. Every later call, and every coverage
 * check through {@link checkStreetViewCoverage}, reuses that configuration.
 *
 * @throws {MountayaElementsError} When `@googlemaps/js-api-loader` is not installed. A failed load
 * of Google's script rejects with Google's own error, unchanged.
 */
export const loadStreetViewLibrary = async (apiKey: string): Promise<void> => {
  await streetViewLibrary(apiKey);
};

/** What a coverage question was answered with, and why it reached nobody when it did not. */
interface StreetViewCoverageAnswer {
  /** Whether Google holds a panorama within {@link PANORAMA_RADIUS_METERS} of the point. */
  readonly covered: boolean;
  /**
   * The error that kept the question from reaching Google's service: the optional peer is not
   * installed, or Google's own library failed to load. Absent when Google was asked, whatever it
   * answered, and when no key was given.
   */
  readonly loadFailure?: Error | undefined;
  /**
   * Whether `loadFailure` is the optional peer not being installed, the one failure here that
   * an install fixes and nothing a reader does.
   */
  readonly peerMissing: boolean;
  /**
   * The error Google's service answered the question with, when it was no "nothing here": a key
   * it refuses, a quota, a network failure. Absent when it found a panorama or found none.
   */
  readonly requestFailure?: Error | undefined;
}

/** The status Google's service rejects with for a point it holds no panorama near. */
const NO_PANORAMA = "ZERO_RESULTS";

/** Whether a rejection of Google's service says the point has no panorama near it. */
const isNoPanorama = (cause: unknown): boolean =>
  typeof cause === "object" && cause !== null && "code" in cause && cause.code === NO_PANORAMA;

/**
 * askStreetViewCoverage asks Google whether it holds a panorama near a point, and keeps apart
 * the ways the answer is "no": Google said so, or Google was never reached.
 *
 * Never rejects. {@link checkStreetViewCoverage} is this answer's `covered`, for a caller that
 * only decides whether to offer something. `<StreetViewControl>` reads the rest, so a developer
 * who forgot the peer is told so instead of watching every drop bounce.
 */
export const askStreetViewCoverage = async (
  [lng, lat]: readonly [number, number],
  apiKey: string | undefined,
): Promise<StreetViewCoverageAnswer> => {
  if (apiKey === undefined || apiKey === "") {
    return { covered: false, peerMissing: false };
  }

  let library: google.maps.StreetViewLibrary;
  try {
    library = await streetViewLibrary(apiKey);
  } catch (cause) {
    const loadFailure = errorFrom(cause, "Google's Street View library failed to load.");

    return { covered: false, loadFailure, peerMissing: missingPeerErrors.has(loadFailure) };
  }

  try {
    await new library.StreetViewService().getPanorama({
      location: { lat, lng },
      radius: PANORAMA_RADIUS_METERS,
    });

    return { covered: true, peerMissing: false };
  } catch (cause) {
    // A point with no panorama within the radius REJECTS. That is an answer, not a failure,
    // and it is the answer every caller is asking for. Any other rejection is Google refusing
    // the question, which a reporting caller is told apart.
    return isNoPanorama(cause)
      ? { covered: false, peerMissing: false }
      : {
          covered: false,
          peerMissing: false,
          requestFailure: errorFrom(
            cause,
            "Google's Street View service refused the coverage check.",
          ),
        };
  }
};

/**
 * writeMissingPeerOnce writes the missing-peer error to the console, once for the page and in a
 * development build alone.
 *
 * For a control whose host gave it no `onError`: without a line here, a forgotten install reads
 * as Street View having no imagery anywhere, with nothing to say otherwise.
 */
export const writeMissingPeerOnce = (missing: Error): void => {
  if (missingPeerWritten || !inDevelopment()) {
    return;
  }

  missingPeerWritten = true;
  console.error(`[@mountaya/elements-react] ${missing.message}`);
};

/**
 * checkStreetViewCoverage reports whether Google holds a panorama within
 * {@link PANORAMA_RADIUS_METERS} of a point.
 *
 * Answers `false` on every failure path (an empty key, no panorama within the radius, a request
 * Google refuses, a missing peer) rather than throwing. A caller is deciding whether to OFFER
 * something, and a coverage check that throws into a drop handler or a context-menu render turns
 * "we cannot tell" into a broken surface. "We cannot tell" and "there is nothing there" lead to
 * the same affordance, so they get the same answer. `<StreetViewControl>` reports the failures
 * apart through its `onError`.
 *
 * @param lngLat The point, as `[longitude, latitude]` like every position the family publishes.
 * @param apiKey The Google Maps JavaScript API key. The first key a page names is the one it
 *   keeps; see {@link loadStreetViewLibrary}.
 * @returns Whether a panorama stands within the radius of the point.
 *
 * @example
 * ```ts
 * import { checkStreetViewCoverage } from "@mountaya/elements-react";
 *
 * declare const googleMapsKey: string;
 *
 * const offersStreetView = await checkStreetViewCoverage([6.86, 45.83], googleMapsKey);
 * ```
 */
export const checkStreetViewCoverage = async (
  lngLat: readonly [number, number],
  apiKey: string,
): Promise<boolean> => (await askStreetViewCoverage(lngLat, apiKey)).covered;
