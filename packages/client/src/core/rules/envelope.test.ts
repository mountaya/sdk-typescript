import { describe, expect, it } from "vite-plus/test";

import type * as Browser from "../../browser.js";
import type * as Root from "../../index.js";
import type * as rest from "../../rest/operations.gen.js";
import type * as tiles from "../../tiles/operations.gen.js";
import type { MountayaResponse } from "./envelope.js";
import type { PagedResponse } from "./paginate.js";
import type { BinaryBody } from "./transport.js";

/**
 * `MountayaResponse` claims to be what every Map Studio API and Tile API method resolves to. The
 * probes hold that claim against the generated methods themselves, so an operation whose answer
 * the envelope does not describe fails to compile here rather than in a consumer's annotation.
 */

/** Refuses anything but `false`, so a probe that stopped being false fails to compile. */
const refuted = <T extends false>(_probe: T): void => {};

/** Requires `true`, so a positive control cannot go vacuous. */
const held = <T extends true>(_probe: T): void => {};

/** Whether two types are each assignable to the other. */
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;

/** What each export of a generated module resolves to, by its name, and `never` for one that is no call. */
type Answers<M> = {
  readonly [K in keyof M]: M[K] extends (...args: never[]) => Promise<infer A> ? A : never;
};

/** Every answer of a generated module's methods but the bytes a download answers with. */
type JsonAnswer<M> = Exclude<Answers<M>[keyof M], BinaryBody>;

describe("MountayaResponse", () => {
  it("describes the answer of every Map Studio API and Tile API method that answers JSON", () => {
    held<[JsonAnswer<typeof rest>] extends [MountayaResponse] ? true : false>(true);
    held<[JsonAnswer<typeof tiles>] extends [MountayaResponse] ? true : false>(true);
    // The positive control on the walk: it read the methods, so its answers are no empty union.
    refuted<[JsonAnswer<typeof rest>] extends [never] ? true : false>(false);
    refuted<[JsonAnswer<typeof tiles>] extends [never] ? true : false>(false);
  });

  it("types `data` as the operation's own payload", () => {
    type Itinerary = Answers<typeof rest>["getItinerary"];
    type Specification = Answers<typeof tiles>["getItinerarySpecification"];

    held<Itinerary extends MountayaResponse<Root.ItineraryWithDetails> ? true : false>(true);
    held<Same<Itinerary["data"], Root.ItineraryWithDetails>>(true);
    held<Specification extends MountayaResponse<Root.TileSchema.TileSpecification> ? true : false>(
      true,
    );
    // A payload of another shape is no envelope of this one.
    refuted<Itinerary extends MountayaResponse<Root.Zone> ? true : false>(false);
  });

  it("is a page of a listing too, and nothing without a payload", () => {
    held<PagedResponse<Root.Zone> extends MountayaResponse<readonly Root.Zone[]> ? true : false>(
      true,
    );
    refuted<
      { readonly extensions: { readonly metadata: object } } extends MountayaResponse ? true : false
    >(false);
  });

  it("is the type both entries publish under the name", () => {
    held<Same<Root.MountayaResponse<number>, MountayaResponse<number>>>(true);
    held<Same<Browser.MountayaResponse<number>, MountayaResponse<number>>>(true);

    const payloadOf = <T>(response: MountayaResponse<T>): T => response.data;

    expect(payloadOf({ data: 1, extensions: { metadata: {} } })).toBe(1);
  });
});
