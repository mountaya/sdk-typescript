import { describe, expect, expectTypeOf, test } from "vite-plus/test";

import type {
  CollabChangeKind,
  CollabEntityKind,
  CollabPosition,
  CollabSelectionKind,
  CollabStreamEvent,
} from "@mountaya/client";
import type { CollabStreamResource } from "@mountaya/client/events";
import type { PeerDraftKind } from "@mountaya/elements/editor";

import type { CollabChangeApplyInput } from "./collab/handlers/collab.js";
import { type CollabResource, collabLockKindSchema, collabResourceKindSchema } from "./index.js";

/**
 * The collaboration vocabulary is declared on both sides of a boundary neither may cross, and
 * it has to mean one thing.
 *
 * `@mountaya/client` generates it from the contract: the frame kinds, the entity and change
 * enums under them, and the `{ kind, id }` handle a stream is addressed by. This package
 * declares Zod twins of the leaf types, because the STORE validates them: a receive-side collab
 * tool takes a frame's entity as its input, and a tool input is parsed rather than cast. Two
 * declarations for two jobs, one describing the wire and one checking it, is the right shape.
 * Two declarations that can disagree about what the wire IS is not.
 *
 * The frames are TYPED by the generated union rather than re-validated against a local copy of
 * it, so the only things that could drift are the leaves the store parses, and nothing but
 * these assertions holds them.
 *
 * Structural typing is what makes the drift silent. A member added, removed or renamed on the
 * contract passes every cast at the seam and leaves a validator that refuses a value the server
 * legitimately sent, and a refused frame is not an error a reader can trace: presence simply
 * stops updating.
 */

/**
 * Equals resolves to `true` only when A and B are mutually assignable (identical, not merely
 * one-way assignable), using the conditional-type identity trick, so a widened or narrowed
 * member on either side breaks the match.
 */
type Equals<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;

/** expectTrue forces its argument to be the literal `true`, so a `false` fails to compile. */
const expectTrue = <T extends true>(): T => true as T;

/**
 * drawableEntityKinds mirrors the editor's `PeerDraftKind` union as an exhaustive record, so
 * the union gets a runtime list to compare against. The `Record` type pins it in BOTH
 * directions: a member added to `PeerDraftKind` leaves a missing key here and one removed
 * leaves an excess key, so either drift fails `tsc`.
 */
const drawableEntityKinds: Record<PeerDraftKind, true> = {
  segment: true,
  waypoint: true,
  zone: true,
};

describe("the collaboration wire twins track the generated contract", () => {
  test("pins the resource handle a stream is addressed by", () => {
    // The client names the path segment (`itineraries` and `zones` are URL, not model), and
    // this package names the same pair as a store vocabulary. A session passes one straight
    // into the other, so they are the same set or the session addresses a stream that is not
    // there.
    expectTrue<Equals<CollabResourceKindOf<CollabResource>, CollabStreamResource["kind"]>>();

    const resourceIsWire = (resource: CollabResource): CollabStreamResource => resource;
    const wireIsResource = (resource: CollabStreamResource): CollabResource => resource;

    expect([resourceIsWire, wireIsResource].every((fn) => typeof fn === "function")).toBe(true);
    expect([...collabResourceKindSchema.options].sort()).toEqual(["itineraries", "zones"]);
  });

  test("pins the lockable entity kinds to the contract's own enum", () => {
    // The store's lock registry is keyed on these strings and so is the backend's, with no
    // mapping layer between: the kind is spliced straight into a signal body and read straight
    // back off a frame. Which is why the group kind reads `segment-group` on both sides rather
    // than a shorter local spelling.
    expectTrue<Equals<CollabLockKind, CollabEntityKind>>();
    expect([...collabLockKindSchema.options].sort()).toEqual([
      "segment",
      "segment-group",
      "waypoint",
      "zone",
    ]);
  });

  test("keeps the drawable kinds a strict subset of the lockable ones", () => {
    // The identity conversion typechecks only while the editor's union stays a SUBSET, so a
    // kind the map can draw is always a kind a lock can name.
    const drawableIsLockable = (kind: PeerDraftKind): CollabEntityKind => kind;

    expect(typeof drawableIsLockable).toBe("function");

    // The lock vocabulary is wider by exactly the segment group: a peer holds its lock while
    // renaming or recolouring a group, but a group owns no geometry of its own (its members
    // keep theirs), so nothing ever paints a ghost for one. Pinning the difference keeps the
    // two sets from silently collapsing onto each other in either direction.
    expect([...collabLockKindSchema.options].sort()).toEqual(
      [...Object.keys(drawableEntityKinds), "segment-group"].sort(),
    );
  });

  test("pins the durable change kinds to the tool input they are dispatched into", () => {
    // A durable frame decoded off the contract's union is dispatched into the change-apply
    // tool, whose input enum is module-private (only the inferred type crosses), so the
    // parity is pinned at the type level.
    expectTypeOf<CollabChangeApplyInput["kind"]>().toEqualTypeOf<CollabChangeKind>();
  });

  test("keeps a collection out of the lock vocabulary and in the change vocabulary", () => {
    // A collection is deliberately in one set and not the other. It is a folder: no presence,
    // no cursor, no soft lock, so a lock frame naming one would address a registry key the
    // backend never writes. It does change, and a change is what the list stream carries.
    const collectionIsAChangeKind = (): CollabChangeKind => "collection";

    expect(collectionIsAChangeKind()).toBe("collection");
    expect([...collabLockKindSchema.options]).not.toContain("collection");
  });

  test("covers every frame kind, each narrowing to its own member", () => {
    // The runtime membership set lives with the decoder in `@mountaya/client/events`, and the
    // session's own switch is held exhaustive by an `event satisfies never` after it. What is
    // asserted here is the property both of those rest on: the discriminator gives each member
    // its own literal, so a `type` comparison NARROWS rather than merely compiling.
    //
    // Many members are byte-identical in shape to a sibling (the change frames, the lock and
    // draft frames, the presence frames), so without the per-variant literal a comparison would
    // leave the union as wide as it started, and every field access below would be an error.
    const kinds: CollabStreamEvent["type"][] = [
      "collection.changed",
      "cursor",
      "draft.clear",
      "draft.update",
      "itinerary.changed",
      "lock.acquired",
      "lock.released",
      "lock.snapshot",
      "presence.join",
      "presence.leave",
      "presence.snapshot",
      "reconnect",
      "segment.changed",
      "selection",
      "waypoint.changed",
      "zone.changed",
    ];

    expect(kinds).toHaveLength(16);
    expect(new Set(kinds).size).toBe(16);

    // The narrowing itself, one member per distinct payload shape. Each of these reads a field
    // that exists on that member and on no sibling of a different shape.
    const narrow = (event: CollabStreamEvent): string => {
      switch (event.type) {
        case "cursor":
          return `${event.position?.lat ?? "off"}`;
        case "selection":
          return event.selection?.kind ?? "none";
        case "presence.snapshot":
          return `${event.members.length}`;
        case "lock.snapshot":
          return `${event.locks.length}`;
        case "presence.join":
          return event.connected_at.toISOString();
        case "presence.leave":
          return event.user_id;
        case "draft.update":
          return Object.keys(event.draft).join(",");
        case "lock.acquired":
        case "lock.released":
        case "draft.clear":
          return event.entity.kind;
        case "reconnect":
          return event.reason;
        default:
          return `${event.kind}:${event.revision}`;
      }
    };

    expect(narrow({ position: { lat: 45.9, lng: 6.9 }, type: "cursor", user_id: "u1" })).toBe(
      "45.9",
    );
    expect(narrow({ type: "presence.leave", user_id: "u1" })).toBe("u1");
  });

  test("keeps the selection vocabulary narrower than the lock vocabulary", () => {
    // A selection is never a zone, and the two sets being different is the point of there
    // being two: one vocabulary would let a peer's cursor claim to select an area.
    const selectionIsLockable = (kind: CollabSelectionKind): CollabEntityKind => kind;

    expect(typeof selectionIsLockable).toBe("function");
    expectTrue<Equals<CollabSelectionKind, "segment" | "waypoint">>();
  });

  test("keeps a position lng-lat rather than lat-lng, which is the half a name cannot carry", () => {
    // Both fields are numbers, so a transposed pair typechecks and lands a peer's cursor in
    // the wrong hemisphere. The literal is what pins the field names.
    const position: CollabPosition = { lat: 45.9, lng: 6.87 };

    expect(position).toEqual({ lat: 45.9, lng: 6.87 });
  });
});

/** CollabLockKind is the store's lock vocabulary, read off its schema rather than restated. */
type CollabLockKind = (typeof collabLockKindSchema)["options"][number];

/** CollabResourceKindOf projects a resource handle's kind, so the twin reads as one relation. */
type CollabResourceKindOf<T extends { kind: string }> = T["kind"];
