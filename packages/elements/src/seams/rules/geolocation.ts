/**
 * Where a device fix comes from, and what happens when there is none.
 *
 * A seam rather than a call to `navigator.geolocation`, for three reasons that are not about
 * testing. A consumer embedding a map inside a native shell HAS a fix and it does not come from
 * the browser's API. A consumer rendering server-side, or in a worker, has no `navigator` at all
 * and would get a thrown reference where a refusal belongs. And a Dart or Swift port has to
 * implement exactly this (one method that answers a coordinate or a REASON, and one that says
 * what asking would do), so the shape is the contract rather than the browser's.
 *
 * The two methods are deliberately not one. `locate` prompts: calling it is a user-visible act
 * in every browser, so a surface that merely wants to know whether the affordance is worth
 * offering cannot use it. `permission` is the question that costs nothing, and it answers
 * `"unknown"` rather than guessing when the environment will not say.
 *
 * **Every failure is a resolved value.** A denied permission, a dead sensor and an absent API
 * are three things a surface answers differently, and a rejected promise collapses them into one
 * `catch` that has to parse a message to tell them apart.
 */

/**
 * GeolocationFix is what asking for the device's position produced: a coordinate and how
 * precise it is, or the reason there is none.
 *
 * `accuracyMeters` travels with the position because framing a camera on a fix needs both: a
 * coarse network fix that filled the viewport at street zoom would claim a precision it does not
 * have.
 */
export type GeolocationFix =
  | { readonly accuracyMeters: number; readonly ok: true; readonly position: [number, number] }
  | { readonly ok: false; readonly reason: "denied" | "no_api" | "unavailable" };

/**
 * GeolocationPermission is what asking WOULD do, when that can be known without asking.
 *
 * `"unknown"` is a fourth answer rather than a stand-in for `"prompt"`, and the difference is
 * what a surface does with it: a studio that means to front the browser's prompt with its own
 * explanation shows that explanation for `"prompt"` AND for `"unknown"`, where a surface
 * deciding whether to draw the control at all treats them differently.
 */
export type GeolocationPermission = "denied" | "granted" | "prompt" | "unknown";

/** How long a fix may take, and how stale a cached one may be. */
export interface GeolocationFixOptions {
  /**
   * How old a cached fix may be and still be served, in milliseconds.
   *
   * @default 60000, a minute.
   */
  readonly maximumAgeMs?: number | undefined;
  /**
   * How long to wait for a fix before answering `unavailable`, in milliseconds.
   *
   * @default 10000, ten seconds.
   */
  readonly timeoutMs?: number | undefined;
}

/**
 * GeolocationSeam is the device-position capability, as everything above it sees it.
 *
 * Neither method rejects, and a seam of your own keeps that: every outcome is a resolved value,
 * so a surface reads the answer and writes no `catch`. {@link browserGeolocation} and
 * {@link inertGeolocation} both hold to it. A seam that rejects all the same is a defect of the
 * host's: `MountayaMap.locate` rejects with what it rejected with, and a surface that reads
 * `permission` treats the rejection as `"unknown"`.
 */
export interface GeolocationSeam {
  /**
   * Asks for the device's position. Prompts the user in a browser.
   *
   * Never rejects: a denied permission, a sensor that did not answer in time and an absent API
   * each resolve to a {@link GeolocationFix} whose `ok` is false, with the reason.
   */
  readonly locate: (options?: GeolocationFixOptions) => Promise<GeolocationFix>;
  /**
   * What asking would do, without asking. It prompts nobody.
   *
   * Never rejects: an environment that will not say, or that throws as it is asked, resolves to
   * `"unknown"`, never to a guess a surface would act on.
   */
  readonly permission: () => Promise<GeolocationPermission>;
}

/**
 * The defaults a fix is asked for with.
 *
 * A coarse network or wifi fix is enough to frame a camera and arrives in seconds; the
 * high-accuracy GPS fallback would slow the move with no visible benefit. The cache absorbs a
 * second press within one session, and the timeout bounds how long the camera waits on a sensor
 * that may never answer.
 */
const DEFAULT_MAXIMUM_AGE_MS = 60_000;
const DEFAULT_TIMEOUT_MS = 10_000;

/**
 * browserGeolocation reads the browser's own APIs, and answers a refusal where they are absent.
 *
 * It is the default every map and every studio gets, and it is safe in an environment with no
 * `navigator`: the absence resolves to `no_api`, which is exactly what a browser that has the
 * object and refuses the capability would say. Nothing here throws.
 */
export const browserGeolocation = (): GeolocationSeam => ({
  locate: async (options = {}) =>
    new Promise<GeolocationFix>((resolve) => {
      const geolocation = globalThis.navigator?.geolocation;
      if (geolocation === undefined) {
        resolve({ ok: false, reason: "no_api" });

        return;
      }

      geolocation.getCurrentPosition(
        (position) =>
          resolve({
            accuracyMeters: position.coords.accuracy,
            ok: true,
            position: [position.coords.longitude, position.coords.latitude],
          }),
        // PERMISSION_DENIED is the viewer refusing the prompt; every other code
        // (POSITION_UNAVAILABLE, TIMEOUT) is a sensor that did not answer, which a surface
        // reports as transient where a refusal is not.
        (error) =>
          resolve({
            ok: false,
            reason: error.code === error.PERMISSION_DENIED ? "denied" : "unavailable",
          }),
        {
          enableHighAccuracy: false,
          maximumAge: options.maximumAgeMs ?? DEFAULT_MAXIMUM_AGE_MS,
          timeout: options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
        },
      );
    }),
  permission: async () => {
    // The Permissions API is read best-effort. An older browser has none; one that has it may
    // still refuse the "geolocation" descriptor (some mobile browsers throw on certain names),
    // and both answer `"unknown"` rather than a guess a surface would act on.
    const permissions = globalThis.navigator?.permissions;
    if (permissions === undefined) {
      return "unknown";
    }

    try {
      return (await permissions.query({ name: "geolocation" })).state;
    } catch {
      return "unknown";
    }
  },
});

/**
 * inertGeolocation is the seam turned off: `locate` answers as a browser with no geolocation API
 * does, and `permission` answers `denied`, so a surface reads a seam that will never locate
 * rather than one still to be asked.
 *
 * A stated absence rather than an omitted prop, because "this product does not locate people"
 * is a decision a consumer makes and a surface has to be able to see. Answering `no_api` reuses
 * a state every surface already handles (the control renders disabled, the tool refuses with a
 * reason), so switching it off needs no new branch anywhere.
 */
export const inertGeolocation: GeolocationSeam = {
  locate: async () => ({ ok: false, reason: "no_api" }),
  permission: async () => "denied",
};
