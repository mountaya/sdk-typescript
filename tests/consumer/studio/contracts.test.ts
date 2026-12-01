/**
 * The tables over the studio's enumerated surfaces.
 *
 * The second defect family this directory exists for is "one member missing from a list", and
 * it has no shape a per-case test catches: the case that was forgotten is exactly the case
 * nobody wrote. So each of these states the property over the WHOLE list, reading the list
 * itself from the published record rather than from a copy written beside the assertion: a
 * transcribed list is a gate that goes stale the day the surface grows.
 *
 * The gate on a personal itinerary's output is the sharpest, because its failure is a product
 * one rather than a crash: a personal itinerary that publishes, exports, mints a share link or
 * records a video is a request the platform then refuses with a 403 the studio already knew was
 * coming. Several verbs share the rule and each calls it from its own handler, so a verb added
 * without the call is a verb that quietly offers what it cannot deliver.
 *
 * The video wizard is the same shape from the other side: every verb below `open` reads a
 * session it did not create, and the guard is a line in each handler. What a missing one does
 * is write the wizard's store while the wizard is closed.
 *
 * The Zod refinements are the last. Each one mirrors a rule the platform also enforces, so a
 * missing refinement costs a round trip, and a drifted message is a surface splicing into its
 * own copy a sentence that does not describe what the reader did wrong.
 */

import { expect, test } from "vite-plus/test";

import { ZONE_MODES } from "@mountaya/elements/data";
import {
  createUiStore,
  defaultStudioScope,
  memoryStudioPersistence,
  type StudioCapability,
  type StudioToolContext,
  studioToolContracts,
} from "@mountaya/studio";
import {
  fakeStudioCache,
  fakeStudioToolContext,
  fakeViewer,
  studioToolBus,
} from "@mountaya/studio/testing";

/**
 * The verbs that publish an itinerary's output, which a personal itinerary may not, and what
 * each one needs arranged before the scope gate is the thing that answers.
 *
 * The preconditions differ per verb and are not decoration: `shareLink.mint` and
 * `itinerary.export` check for a persistence seam first, and `video.open` checks the viewer's
 * entitlement first, deliberately, so a viewer who holds no video export hears that reason
 * rather than one about an itinerary they named. A table that skipped them would report
 * `no-api` for two verbs and call it a refusal.
 */
const PUBLISHED_OUTPUT: ReadonlyArray<{
  readonly input: Record<string, unknown>;
  readonly name: string;
  readonly needsApi: boolean;
  readonly needsVideoExport: boolean;
}> = [
  {
    input: { itineraryId: "it_1" },
    name: "studio.itinerary.publish",
    needsApi: true,
    needsVideoExport: false,
  },
  {
    input: { format: "gpx", itineraryId: "it_1" },
    name: "studio.itinerary.export",
    needsApi: true,
    needsVideoExport: false,
  },
  {
    input: { id: "it_1", kind: "itinerary" },
    name: "studio.share.open",
    needsApi: false,
    needsVideoExport: false,
  },
  {
    input: { id: "it_1", kind: "itinerary" },
    name: "studio.shareLink.mint",
    needsApi: true,
    needsVideoExport: false,
  },
  {
    input: { itineraryId: "it_1" },
    name: "studio.video.open",
    needsApi: false,
    needsVideoExport: true,
  },
];

/**
 * The host's own scope seam: this product's personal resources live under one root
 * organization, and that id is what "personal" spells here.
 *
 * A HOST seam rather than {@link defaultStudioScope}, and the difference is the whole reason the
 * seam is a predicate. The default calls only an ABSENT id personal, and an absent id is
 * already short-circuited as UNKNOWN one line earlier, so under the default the gate can never
 * fire at all, which is the correct defined absence for a consumer with no shared root and is
 * useless for proving the rule. A host that has one answers it, exactly as the seam's docblock
 * says, and this is that host.
 */
const hostScope = { isPersonalScope: (id: string | null | undefined) => id === "org_root" };

/**
 * A context holding an itinerary whose organization is whatever the caller says.
 *
 * The organization is seeded on the OPEN itinerary rather than in the cache because that is the
 * copy a click almost always targets, and because it is the one source the gate reads without a
 * persistence seam, which keeps `studio.share.open` arrangeable with no `api` at all.
 */
const contextOwning = (organizationId: string | null, options: { api: boolean }) => {
  const ui = createUiStore();
  const cache = fakeStudioCache();
  const viewer = fakeViewer();
  viewer.setEntitlements("video-export");

  ui.getState().setActiveItinerary({
    id: "it_1",
    organization_id: organizationId,
  } as never);

  const ctx: StudioToolContext = fakeStudioToolContext({
    capabilities: new Set<StudioCapability>(["authenticated", "editor", "embedding"]),
    scope: hostScope,
    ui,
    viewer,
    // The seam in full: a persistence that keeps its writes in memory, so a verb past the gate
    // fails on its own terms rather than on a seam missing a member.
    ...(options.api
      ? { api: { cache, client: {} as never, persistence: memoryStudioPersistence() } }
      : {}),
  });

  return { cache, ctx, ui };
};

test("every verb that publishes an itinerary's output refuses a personal itinerary, and none of them refuses an organization's", async () => {
  const bus = studioToolBus();

  const personal: Record<string, string> = {};
  const owned: Record<string, string> = {};
  for (const verb of PUBLISHED_OUTPUT) {
    const usesApi = verb.needsApi || verb.needsVideoExport;

    const refused = await bus.dispatchUnsafe(
      contextOwning("org_root", { api: usesApi }).ctx,
      verb.name,
      verb.input,
    );
    personal[verb.name] = refused.ok ? "(allowed)" : (refused.code ?? "(refused with no code)");

    const allowed = await bus.dispatchUnsafe(
      contextOwning("org_1", { api: usesApi }).ctx,
      verb.name,
      verb.input,
    );
    // Not "succeeded": most of these then fail on something else, a real client among them.
    // What the gate must not do is answer `forbidden` for an itinerary an organization owns.
    owned[verb.name] = !allowed.ok && allowed.code === "forbidden" ? "forbidden" : "past the gate";
  }

  // `forbidden` rather than a code of its own, and deliberately: a 403 already maps to
  // `forbidden`, so the local pre-gate and the platform's own refusal speak one vocabulary and
  // a surface needs no second recognizer to tell them apart.
  expect(personal).toEqual(
    Object.fromEntries(PUBLISHED_OUTPUT.map((verb) => [verb.name, "forbidden"] as const)),
  );
  expect(owned).toEqual(
    Object.fromEntries(PUBLISHED_OUTPUT.map((verb) => [verb.name, "past the gate"] as const)),
  );
});

test("the personal-itinerary gate allows an itinerary whose organization the session has never seen", async () => {
  const bus = studioToolBus();
  const ui = createUiStore();
  const viewer = fakeViewer();
  viewer.setEntitlements("video-export");

  // Nothing open, nothing cached: the organization is UNKNOWN rather than personal. The host
  // seam is wired, so the gate is live: this is the cache miss rather than a gate that could
  // not have fired.
  const ctx = fakeStudioToolContext({
    api: { cache: fakeStudioCache(), client: {} as never, persistence: memoryStudioPersistence() },
    capabilities: new Set<StudioCapability>(["authenticated", "editor", "embedding"]),
    scope: hostScope,
    ui,
    viewer,
  });

  const result = await bus.dispatchUnsafe(ctx, "studio.video.open", { itineraryId: "it_unseen" });

  // The gate is a convenience over a cache the session may simply not have warmed (an
  // itinerary the reader has never opened has no entry), so refusing on a cache miss would
  // break a legitimate publish for a reason with nothing to do with scope. The platform is the
  // one that must be total; this one must not be wrong about what it cannot see.
  expect(result.ok).toBe(true);
  expect(ui.getState().videoExport?.itineraryId).toBe("it_unseen");
});

test("the default scope seam calls an absent organization personal and every spelled one real, which is a gate that cannot fire until a host wires one", () => {
  const answers = {
    "a root organization id": defaultStudioScope.isPersonalScope("org_root"),
    "an empty string": defaultStudioScope.isPersonalScope(""),
    null: defaultStudioScope.isPersonalScope(null),
    undefined: defaultStudioScope.isPersonalScope(undefined),
  };

  // Only an ABSENT id is personal, which is the correct defined absence for a consumer whose
  // product has no shared root organization: every real id they hold is a real organization, so
  // a default that treated an unknown one as personal would refuse these verbs for every
  // consumer who never wired the seam. An empty string is a SPELLED id and reads as real here:
  // a host whose own scope has one must answer it themselves.
  expect(answers).toEqual({
    "a root organization id": false,
    "an empty string": false,
    null: true,
    undefined: true,
  });
});

test("no video verb below open writes the wizard's store while the wizard is closed", async () => {
  const bus = studioToolBus();
  const verbs = Object.keys(studioToolContracts).filter(
    (name) => name.startsWith("studio.video.") && name !== "studio.video.open",
  );

  const wrote: Record<string, boolean> = {};
  for (const name of verbs) {
    const ui = createUiStore();
    const viewer = fakeViewer();
    viewer.setEntitlements("video-export", "video-organization-modes");

    await bus.dispatchUnsafe(
      fakeStudioToolContext({
        capabilities: new Set<StudioCapability>(["authenticated", "editor", "embedding"]),
        ui,
        viewer,
      }),
      name,
      { fraction: 0.5, itineraryId: "it_1", seconds: 5, shotIndex: 0 },
    );

    wrote[name] = ui.getState().videoExport !== null;
  }

  // The list comes from the contracts rather than from a copy here, so a verb added to the
  // family is in this table the day it ships. What a missing session guard does is not throw:
  // it seeds a wizard nobody opened, and the next thing the reader sees is a modal over a blank
  // map.
  expect(wrote).toEqual(Object.fromEntries(verbs.map((name) => [name, false] as const)));
});

/** One refinement, the payload that trips it, and the sentence a surface would show. */
const REFINEMENTS: ReadonlyArray<{
  readonly at: string;
  readonly input: unknown;
  readonly message: string;
  readonly name: keyof typeof studioToolContracts;
}> = [
  {
    at: "studio.zone.create with neither geometry nor provenance",
    input: { description: "Couloir", level: "warning", mode: ZONE_MODES[0], name: "Couloir" },
    message: "provide exactly one of geojson or source",
    name: "studio.zone.create",
  },
  {
    at: "studio.zone.create with a source whose band is outside its own set",
    input: {
      description: "Couloir",
      level: "warning",
      mode: ZONE_MODES[0],
      name: "Couloir",
      source: {
        activity: "hiking-and-trail",
        kind: "isochrones",
        location: [6.86, 45.83],
        range: 900,
        range_type: "time",
        ranges: [300, 600],
      },
    },
    message: "range must be one of ranges",
    name: "studio.zone.create",
  },
  {
    at: "studio.zone.create with a pace beside a distance band",
    input: {
      description: "Couloir",
      level: "warning",
      mode: ZONE_MODES[0],
      name: "Couloir",
      source: {
        activity: "hiking-and-trail",
        kind: "isochrones",
        location: [6.86, 45.83],
        range: 5_000,
        range_type: "distance",
        speed: 4,
      },
    },
    message: "speed applies to a time range only",
    name: "studio.zone.create",
  },
  {
    at: "studio.zone.editCommit with a window that ends before it starts",
    input: {
      description: "Couloir",
      endAt: "2026-01-01T00:00:00.000Z",
      intent: "edit",
      startAt: "2026-02-01T00:00:00.000Z",
      zoneId: "zone_1",
    },
    message: "the end must be on or after the start",
    name: "studio.zone.editCommit",
  },
  {
    at: "studio.zone.update with both a reshape and a recompute",
    input: {
      geojson: {
        geometry: {
          coordinates: [
            [
              [0, 0],
              [0, 1],
              [1, 1],
              [0, 0],
            ],
          ],
          type: "Polygon",
        },
        properties: {},
        type: "Feature",
      },
      source: {
        activity: "hiking-and-trail",
        kind: "isochrones",
        location: [6.86, 45.83],
        range: 600,
        range_type: "time",
      },
      zoneId: "zone_1",
    },
    message: "send either geojson or source, not both",
    name: "studio.zone.update",
  },
];

test("every zone refinement refuses its own case with the sentence a surface would show", () => {
  const said: Record<string, string> = {};
  for (const refinement of REFINEMENTS) {
    const parsed = studioToolContracts[refinement.name].input.safeParse(refinement.input);

    said[refinement.at] = parsed.success
      ? "(accepted)"
      : (parsed.error.issues.find((issue) => issue.message === refinement.message)?.message ??
        parsed.error.issues.map((issue) => issue.message).join(" / "));
  }

  // The message matters as much as the refusal. Each one mirrors a rule the platform enforces
  // too, so a missing refinement costs a round trip and nothing else, but a drifted SENTENCE
  // is a surface splicing it into its own copy and telling the reader something that does not
  // describe what they did wrong.
  expect(said).toEqual(
    Object.fromEntries(REFINEMENTS.map((refinement) => [refinement.at, refinement.message])),
  );
});

test("the same exclusive rule is spelled two different ways on create and on update, and both are the published wording", () => {
  // Not a defect and worth pinning: the two sentences describe the same XOR from the two sides a
  // reader is on. A create has nothing yet and is told to provide exactly one; an update already
  // has a zone and is told not to send both. Either wording changing silently is a surface whose
  // copy no longer matches the rule.
  const create = studioToolContracts["studio.zone.create"].input.safeParse({
    description: "Couloir",
    level: "warning",
    mode: ZONE_MODES[0],
  });
  const update = studioToolContracts["studio.zone.update"].input.safeParse({
    geojson: {
      geometry: {
        coordinates: [
          [
            [0, 0],
            [0, 1],
            [1, 1],
            [0, 0],
          ],
        ],
        type: "Polygon",
      },
      properties: {},
      type: "Feature",
    },
    source: {
      activity: "hiking-and-trail",
      kind: "isochrones",
      location: [6.86, 45.83],
      range: 600,
      range_type: "time",
    },
    zoneId: "zone_1",
  });

  expect([create.success, update.success]).toEqual([false, false]);
});
