import { describe, expect, expectTypeOf, it } from "vite-plus/test";

import type { Surface } from "@mountaya/client";

import {
  mountayaKeys,
  type OperationArgsOf,
  type OperationIdOf,
  type OperationSelectionOf,
} from "./mountayaKeys.js";

/** Refuses anything but `false`, so a probe that stopped being false fails to compile. */
const refuted = <T extends false>(_probe: T): void => {};

/** Requires `true`, so a positive control cannot go vacuous. */
const held = <T extends true>(_probe: T): void => {};

describe("mountayaKeys", () => {
  it("namespaces every key so an application can invalidate all of them at once", () => {
    // And so an SDK key can never collide with the application's own.
    expect(mountayaKeys.all()).toEqual(["mountaya"]);
    expect(mountayaKeys.scope("cookie")).toEqual(["mountaya", "cookie"]);
    expect(mountayaKeys.surface("cookie", "rest")).toEqual(["mountaya", "cookie", "rest"]);
    expect(mountayaKeys.operation("cookie", "rest", "getItinerary")).toEqual([
      "mountaya",
      "cookie",
      "rest",
      "getItinerary",
    ]);
  });

  it("keeps a narrowed key a prefix-extension of its operation key", () => {
    // TanStack Query invalidates by key PREFIX, so an operation key must be a prefix of
    // every argument-narrowed key beneath it. Appending args rather than folding them
    // into the operation segment is what makes "invalidate all getItinerary" work.
    const operation = mountayaKeys.operation("cookie", "rest", "getItinerary");
    const narrowed = mountayaKeys.operation("cookie", "rest", "getItinerary", {
      itinerary_id: "i1",
    });

    expect(narrowed.slice(0, operation.length)).toEqual(operation);
    expect(narrowed).toHaveLength(operation.length + 1);
  });

  it("gives two credentials different keys for the same read", () => {
    // The entry this separates is the one a share link probes its own token with. Sharing a
    // key across credentials lets a rotated or foreign token resolve out of the cache the
    // previous one seeded, without ever reaching the API, so this is an access
    // boundary, not a freshness detail.
    const signedIn = mountayaKeys.operation("cookie", "rest", "getItinerary", {
      itinerary_id: "i1",
    });
    const visitor = mountayaKeys.operation("share:share_1", "rest", "getItinerary", {
      itinerary_id: "i1",
    });

    expect(signedIn).not.toEqual(visitor);
  });

  it("keeps every credential under the one prefix an application can drop wholesale", () => {
    // Scoping must not cost the blanket invalidation, which is what an application reaches
    // for when it has no idea what it cached.
    const all = mountayaKeys.all();

    for (const scope of ["cookie", "share:share_1", "key:pk_1", "secret"]) {
      const key = mountayaKeys.operation(scope, "rest", "getItinerary");

      expect(key.slice(0, all.length)).toEqual(all);
    }
  });

  it("makes one credential's reads separately droppable, for sign-out and rotation", () => {
    // Signing out must drop that session's reads and leave a share visitor's alone; a
    // rotated share token must drop the old token's and leave the session's.
    const scope = mountayaKeys.scope("share:share_1");
    const operation = mountayaKeys.operation("share:share_1", "rest", "getItinerary", {
      itinerary_id: "i1",
    });
    const other = mountayaKeys.operation("cookie", "rest", "getItinerary", { itinerary_id: "i1" });

    expect(operation.slice(0, scope.length)).toEqual(scope);
    expect(other.slice(0, scope.length)).not.toEqual(scope);
  });

  it("keeps an operation key under the surface key that invalidates it", () => {
    // The segment is the TRANSPORT surface, and the whole point of it being one is this
    // prefix: `surface("rest")` has to reach every operation read over REST. Keying an
    // operation by the client namespace it was written through instead, "studio" for a
    // `studio.itineraries.getItinerary` call, puts it outside that prefix, and the read a
    // sign-out was supposed to drop goes on being served.
    //
    // One real operation per surface rather than one name reused across all three, because
    // the operation id is typed against the surface's own generated module: `getItinerary`
    // is a REST operation, and naming it under "tiles" does not compile.
    expect(mountayaKeys.operation("cookie", "rest", "getItinerary").slice(0, 3)).toEqual(
      mountayaKeys.surface("cookie", "rest"),
    );
    expect(
      mountayaKeys.operation("cookie", "tiles", "getItinerarySpecification").slice(0, 3),
    ).toEqual(mountayaKeys.surface("cookie", "tiles"));
    expect(mountayaKeys.operation("cookie", "data", "directions").slice(0, 3)).toEqual(
      mountayaKeys.surface("cookie", "data"),
    );
  });

  it("takes the operation id and its arguments from the surface's generated module", () => {
    // Both mistakes this catches are silent at runtime, which is why they are worth a type
    // error. A misspelled id writes a key nothing else ever reads: an entry that can never
    // be hit and can never be invalidated. Arguments under the wrong field name write a
    // DIFFERENT key from the one the hook reading that operation writes, so an invalidation
    // aimed at it does nothing at all.
    //
    // Written as probes over the two published helpers rather than as suppressed calls. A
    // suppression says only that the next line does not compile, and every one of these lines
    // would also stop compiling if `mountayaKeys` were renamed, which is not the claim.

    // The positive controls, so a helper that resolved to `never` cannot refute everything
    // below while reading exactly like one that resolved correctly.
    held<"getItinerary" extends OperationIdOf<"rest"> ? true : false>(true);
    held<"getItinerarySpecification" extends OperationIdOf<"tiles"> ? true : false>(true);

    // There is no `getItinerry` operation on any surface.
    refuted<"getItinerry" extends OperationIdOf<"rest"> ? true : false>(false);

    // And an operation belongs to ONE surface: `getItinerarySpecification` is a tiles
    // operation, so naming it under rest is a key no reader of either surface would write.
    refuted<"getItinerarySpecification" extends OperationIdOf<"rest"> ? true : false>(false);

    // getItinerary takes `itinerary_id`, not `id`. This is the pair that matters most: both
    // spellings are plausible, both produce a key, and only one of them is the key the hook
    // reading that operation writes.
    held<"itinerary_id" extends keyof OperationArgsOf<"rest", "getItinerary"> ? true : false>(true);
    refuted<"id" extends keyof OperationArgsOf<"rest", "getItinerary"> ? true : false>(false);

    // And the right spelling compiles and produces the key, so the probes above are about the
    // names rather than about the call shape.
    expect(
      mountayaKeys.operation("cookie", "rest", "getItinerary", { itinerary_id: "i1" }),
    ).toEqual(["mountaya", "cookie", "rest", "getItinerary", { itinerary_id: "i1" }]);
  });

  it("keeps two selections of one input apart, each under the unselected key", () => {
    // A Data API answer is shaped by its field selection, so a map reading the geometry and a
    // sidebar reading the distance of one route read two different answers. Under one key the
    // second to land would read fields its selection never asked for, typed as present.
    const input: OperationArgsOf<"data", "geocode"> = { query: "Chamonix" };
    const unselected = mountayaKeys.operation("cookie", "data", "geocode", input);
    const counted = mountayaKeys.operation("cookie", "data", "geocode", input, { count: true });
    const named = mountayaKeys.operation("cookie", "data", "geocode", input, {
      places: { name: true },
    });

    expect(counted).not.toEqual(named);
    expect(counted.slice(0, unselected.length)).toEqual(unselected);
    expect(named.slice(0, unselected.length)).toEqual(unselected);
    // An unselected read is the key of the whole answer, with no segment after its input.
    expect(mountayaKeys.operation("cookie", "data", "geocode", input, undefined)).toEqual(
      unselected,
    );
    // A selection belongs to the Data API alone.
    held<[OperationSelectionOf<"rest", "getItinerary">] extends [never] ? true : false>(true);
  });

  it("takes the surface as the client's own union rather than any string", () => {
    // Typed `string`, the namespace-for-surface mistake above compiles, ships, and is
    // invisible to every gate. Pinned to `Surface`, it is a type error at the call.
    expectTypeOf(mountayaKeys.surface).parameter(1).toEqualTypeOf<Surface>();
    expectTypeOf(mountayaKeys.operation).parameter(1).toEqualTypeOf<Surface>();

    // "studio" is a client NAMESPACE, not a transport surface, and the two are easy to confuse
    // because a caller reaches both off the same client. The control beside it is what makes
    // this a statement about the union rather than about the spelling.
    held<"rest" extends Surface ? true : false>(true);
    refuted<"studio" extends Surface ? true : false>(false);
  });
});
