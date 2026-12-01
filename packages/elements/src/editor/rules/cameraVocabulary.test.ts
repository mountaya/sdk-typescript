import { describe, expect, it } from "vite-plus/test";

import type { Camera as LiveCamera } from "../../compose/rules/types.js";
import type { RecordingCamera } from "./camera.js";
import type { MapViewportChange } from "./contract.js";

/**
 * The passive viewport readout, pinned to the camera it is a subset of.
 *
 * `MapViewportChange` carries three of `Camera`'s four channels, and dropping pitch is the
 * decision: a compass or a scale bar re-rendering on a tilt would be re-rendering for nothing.
 * A subset has to be held against the thing it is a subset of, or it is not a subset: it is a
 * smaller object that happens to use the same words, and the moment one of those words means
 * something else the two drift without a single call site changing.
 *
 * Per CHANNEL rather than on the object, because that is the failure worth catching. A `center`
 * turned into a `LngLat`, a `zoom` turned into a branded number, a `bearing` widened by a
 * `| null`: each is silently assignable somewhere, none of them is what the overlay is
 * reading, and an object-level relation would keep passing through all three.
 *
 * The second relation here is the other pair of cameras the package publishes: the
 * `RecordingCamera` a director composes and the `Camera` a live map stands at. They are kept apart
 * by name and used interchangeably in practice, which is a combination nothing else checks.
 */

/**
 * Equals resolves to `true` only when A and B are mutually assignable in BOTH directions.
 *
 * One-way assignability is why this needs the identity trick: a channel that widened on the
 * published side stays assignable from the readout, and an ordinary `extends` check goes on
 * passing while the two have stopped describing the same value.
 */
type Equals<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;

/** held refuses anything but the literal `true`, so a broken relation fails to compile. */
const held = <T extends true>(_probe: T): void => undefined;

describe("the viewport readout tracks the published camera", () => {
  it("carries the published type of every channel it does carry", () => {
    held<Equals<MapViewportChange["bearing"], LiveCamera["bearing"]>>(true);
    held<Equals<MapViewportChange["center"], LiveCamera["center"]>>(true);
    held<Equals<MapViewportChange["zoom"], LiveCamera["zoom"]>>(true);

    // The compile-time relations above are the test; this names the channels at runtime so a
    // reader of the failure sees WHICH three are pinned rather than only that something is.
    const readout: MapViewportChange = { bearing: 12, center: [6.86, 45.83], zoom: 9 };

    expect(Object.keys(readout).sort()).toEqual(["bearing", "center", "zoom"]);
  });

  it("names no channel the published camera does not have", () => {
    // One-way containment, deliberately. A field added here that the camera does not know
    // about is a second vocabulary rather than a narrowing of the first, and the overlay
    // reading it would be reading something no camera ever resolves.
    held<MapViewportChange extends Record<keyof LiveCamera, unknown> ? false : true>(true);
    held<keyof MapViewportChange extends keyof LiveCamera ? true : false>(true);

    // And pitch is the one it leaves out, which is the whole reason it is its own name. Stated
    // so a future widening that quietly adopted pitch fails here rather than passing as "still
    // a subset": it would be, and it would also be a second camera.
    held<"pitch" extends keyof MapViewportChange ? false : true>(true);

    // The other end of the containment, at runtime: the published camera's channels, named, so
    // a reader of a failure here sees which set the readout is being held inside.
    const camera: LiveCamera = { bearing: 0, center: [0, 0], pitch: 0, zoom: 0 };

    expect(Object.keys(camera).sort()).toEqual(["bearing", "center", "pitch", "zoom"]);
  });

  it("keeps a recording camera interchangeable with a live one", () => {
    // Two cameras under two names: `RecordingCamera` is the pose a director composes, and the
    // `Camera` of `@mountaya/elements` is a live renderer's current pose.
    // Both are readonly, so a consumer holding either cannot believe writing to it moves
    // anything, and a memoized track handed to several callers cannot be edited by one of them.
    //
    // A consumer relies on them staying interchangeable, in both directions and neither of them
    // at a call site that would fail loudly: a live camera is read off the map to seed a plan,
    // and a planned pose is handed back to the map to fly to. A channel added to one and not the
    // other breaks a round trip nobody wrote down, and so does one of them turning writable.
    held<Equals<RecordingCamera, LiveCamera>>(true);

    // The round trip at runtime, which is what the relations above exist to keep possible: a
    // live pose read off a map, handed to a plan, and handed back.
    const live: LiveCamera = { bearing: 12, center: [6.86, 45.83], pitch: 45, zoom: 9 };
    const composed: RecordingCamera = { ...live };
    const flown: LiveCamera = composed;

    expect(flown).toEqual(live);
  });
});
