import { expect, test, vi } from "vite-plus/test";

import { loadedAgentToolBus } from "../../../test/agentTestHelpers.js";
import { toolCapabilitySchema } from "../../bus/rules/types.js";
import { createUiStore } from "../../chrome/stores/uiStore.js";
import { inertStudioSaveFile } from "../../seams/rules/saveFile.js";
import { fakeViewer } from "../../testing/studio.js";
import type { StudioCapability } from "../../viewer/rules/capabilities.js";
import type { StudioToolContext } from "../../viewer/rules/context.js";
import { createStudioRouter, routerStateFrom } from "./router.js";
import { selectSurfaces, surfaceTools } from "./studioRouter.js";
import { SKILL_ROUTES, SURFACE_LOCKS, SURFACES } from "./surfaces.gen.js";

const allCapabilities = new Set<StudioCapability>(toolCapabilitySchema.options);

/** studioContext builds a tool context over real, empty stores. */
const studioContext = (): StudioToolContext => ({
  capabilities: allCapabilities,
  confirm: async () => true,
  map: null,
  saveFile: inertStudioSaveFile,
  ui: createUiStore(),
  viewer: fakeViewer(),
});

test("every manifest carries the always-on surface", () => {
  const always = SURFACES.filter((surface) => surface.always).map((surface) => surface.id);
  expect(always).toEqual(["core"]);

  for (const message of ["make it steeper", "", "show me the snow depth", "asdfgh"]) {
    expect(selectSurfaces(message).surfaces).toContain("core");
  }
});

test("live state leads the message without silencing it", () => {
  // A user mid-edit is editing, whatever their next message mentions, so the
  // lock leads and the tools that finish the edit stay. It SEEDS the selection
  // though: routing away from what they just asked for is the other way to
  // strand them.
  const decision = selectSurfaces("show me the snow depth overlay", { editSession: "segment" });

  expect(decision.reason).toBe("lock");
  expect(decision.surfaces).toContain("routing");
  expect(decision.surfaces).toContain("terrain");
});

test("a lock does not hide the surface the message asks for", () => {
  // An open edit session never short-circuits the router before the keyword table and
  // the skill intents are read. Someone mid-segment-edit who asks for route suggestions
  // needs the suggest tools their procedure calls, and the keyword table scores discovery
  // on target/ascent/plan/km and terrain on hillshade: a manifest without a single
  // suggest tool leaves the model guessing parameter names.
  const decision = selectSurfaces(
    "target 12km, 600m ascent, favorise hillshade. plan is for afternoon 3pm",
    { editSession: "segment" },
  );

  expect(decision.surfaces).toContain("routing");
  expect(decision.surfaces).toContain("discovery");
});

test("each kind of open draft forces its own surface", () => {
  expect(selectSurfaces("", { editSession: "zone" }).surfaces).toContain("zones");
  expect(selectSurfaces("", { editSession: "waypoint" }).surfaces).toContain("authoring");
  expect(selectSurfaces("", { importDraft: true }).surfaces).toContain("import");
  expect(selectSurfaces("", { suggestDraft: true }).surfaces).toContain("discovery");
  expect(selectSurfaces("", { videoOpen: true }).surfaces).toContain("video");
});

test("an open zone forces the zones surface even with no engine armed", () => {
  // A COMPUTED zone opens WITHOUT arming a draw engine: reshaping it by hand
  // would replace the reachability query it is generated from. The armed-session
  // lock alone would therefore leave a run about the zone the user is looking at
  // routed by keywords, and a message that mentions no zone vocabulary at all
  // ("make it thirty minutes") would never reach the zone tools.
  const decision = selectSurfaces("make it thirty minutes instead", {
    editSession: null,
    openResource: "zone",
  });

  expect(decision.reason).toBe("lock");
  expect(decision.surfaces).toContain("zones");
});

test("routerStateFrom reports an open zone with no session armed", () => {
  const ctx = studioContext();
  ctx.ui.getState().setActiveZone({
    created_at: new Date("2026-01-01T00:00:00Z"),
    created_by: { id: "user-1" },
    description: "45 min by hiking",
    end_at: null,
    etag: '"d1"',
    geojson: {
      geometry: { coordinates: [[]], type: "Polygon" },
      properties: {},
      type: "Feature",
    },
    has_unpublished_changes: false,
    id: "zone-1",
    is_private: true,
    level: "info",
    mode: "polygon",
    name: "Hut approach",
    organization_id: "org-1",
    published_at: null,
    revision: 1,
    source: null,
    start_at: null,
    status: "draft",
    updated_at: new Date("2026-01-01T00:00:00Z"),
  });

  const state = routerStateFrom(ctx);

  expect(state.editSession).toBeNull();
  expect(state.openResource).toBe("zone");
});

test("every state field the studio reports gates a surface, and every lock reads one", () => {
  // The lock table is generated from `surfaces.yaml`, so every lock the code runs is one the
  // source of truth declares. This holds the generated table against the state the studio
  // actually assembles, in BOTH directions: every lock reads a field the state reports, and
  // every field the state reports is read by a lock, since a field no lock reads is a slice
  // the router pays to build and never consults.
  const reported = Object.keys(routerStateFrom(studioContext()));
  const read = new Set<string>(SURFACE_LOCKS.map((lock) => lock.field));

  expect(reported.filter((field) => !read.has(field))).toEqual([]);
  expect([...read].filter((field) => !reported.includes(field))).toEqual([]);

  // Every surface a lock forces has to exist, or the lock narrows nothing.
  const known = new Set(SURFACES.map((surface) => surface.id));
  expect(SURFACE_LOCKS.filter((lock) => !known.has(lock.surface))).toEqual([]);
});

test("intent routes when nothing is locked", () => {
  // "how steep is this" is ALSO an authored skill intent, so the skill signal
  // outranks the bare keyword one: same surfaces, better-attributed reason.
  const terrain = selectSurfaces("how steep is this and which way does it face");
  expect(terrain.reason).toBe("skill");
  expect(terrain.surfaces).toContain("terrain");

  // A keyword-only message (no authored intent phrase) still routes as intent.
  const keywordOnly = selectSurfaces("what does the hillshade look like here");
  expect(keywordOnly.reason).toBe("intent");
  expect(keywordOnly.surfaces).toContain("terrain");

  const zones = selectSurfaces("draw a zone over the hazard area");
  expect(zones.surfaces).toContain("zones");
});

test("a matched skill routes its whole procedure, past the keyword pair cap", () => {
  // The generation ask's card spans discovery (generate, commit) AND authoring
  // (openForEdit); the keyword table alone heard only "dénivelé" (terrain) and
  // handed a mutation task a read-only manifest. The skill's surfaces lead, and
  // the keyword surface fills the remaining slot rather than evicting one.
  const decision = selectSurfaces(
    "génère des itinéraires de 12 km avec 600 m de dénivelé positif depuis mon point de départ",
  );

  expect(decision.reason).toBe("skill");
  expect(decision.surfaces).toContain("discovery");
  expect(decision.surfaces).toContain("authoring");
  expect(decision.surfaces).toContain("terrain");

  const tools = surfaceTools(decision.surfaces);
  expect(tools.has("studio.itinerary.suggest.generate")).toBe(true);
  expect(tools.has("studio.itinerary.suggest.commit")).toBe(true);
  expect(tools.has("studio.itinerary.openForEdit")).toBe(true);
});

test("skill matching folds the typographic apostrophe, exactly like retrieval", () => {
  // A phone keyboard types U+2019; the intent is authored with the ASCII
  // apostrophe. The router and the gateway's skill retrieval fold identically, so
  // the surfaces routed and the card retrieved can never disagree over a quote.
  const decision = selectSurfaces("C’est raide, non ?");

  expect(decision.reason).toBe("skill");
  expect(decision.surfaces).toContain("terrain");
});

test("every authored match phrase routes the same whichever apostrophe was typed", () => {
  // The fold happens once, at the entry, so the keyword table reads the same text
  // the skill intents do. `surfaces.yaml` permits an apostrophe in a keyword exactly as
  // it does in an intent, so a keyword column folded apart from the intents would match a
  // French "point d'eau" typed on a laptop and never one typed on a phone.
  //
  // Asserted over the authored phrases themselves rather than a fixed sentence, so
  // the first keyword to carry an apostrophe is covered the day it is authored.
  const authored = [
    ...SURFACES.flatMap((surface) => surface.keywords),
    ...SKILL_ROUTES.flatMap((route) => route.intents),
  ].filter((phrase) => phrase.includes("'"));

  expect(authored.length, "no authored phrase carries an apostrophe").toBeGreaterThan(0);

  for (const phrase of authored) {
    expect(selectSurfaces(`montre-moi ${phrase.replace(/'/g, "’")}`), phrase).toEqual(
      selectSurfaces(`montre-moi ${phrase}`),
    );
  }
});

test("a routed manifest stays small", () => {
  // The point of routing: the model chooses among a coherent handful, not the
  // whole registry. A selection that grew back toward the full surface would be
  // strictly worse than not routing at all.
  const decision = selectSurfaces("make this route steeper");
  const routed = surfaceTools(decision.surfaces);

  const bus = loadedAgentToolBus();
  const full = bus.manifest(allCapabilities).length;
  const narrowed = bus.manifest(allCapabilities, routed).length;

  expect(narrowed).toBeGreaterThan(0);
  expect(narrowed).toBeLessThan(full / 2);
});

test("the previous selection is kept when the message still fits it", () => {
  // Every surface change invalidates the provider's cached prompt prefix, so a
  // router that flips freely costs more than it saves. Re-affirming what is
  // already loaded must not churn.
  const decision = selectSurfaces("and how steep is the next bit", {}, ["terrain"]);

  expect(decision.reason).toBe("sticky");
  expect(decision.surfaces).toContain("terrain");
});

test("an unmatched message keeps the previous selection rather than resetting", () => {
  const decision = selectSurfaces("thanks, that looks good", {}, ["zones"]);

  expect(decision.reason).toBe("sticky");
  expect(decision.surfaces).toContain("zones");
});

test("an unmatched message with no history falls back WIDE, not to core alone", () => {
  // Core alone is the one answer that is certainly wrong: not a narrower guess but a
  // manifest with nothing in it that could answer, so the run fails having never seen
  // the tool it needed. Width is the safe direction for ignorance.
  const decision = selectSurfaces("thanks, that looks good");

  expect(decision.reason).toBe("wide");
  expect(decision.surfaces).toContain("core");
  expect(decision.surfaces).toContain("routing");
  expect(decision.surfaces).toContain("terrain");

  // Width is a fallback, not a licence. The raw-GraphQL escape hatch stays off,
  // and the camera verbs are reached by their own lock or by name.
  expect(decision.surfaces).not.toContain("advanced");
  expect(decision.surfaces).not.toContain("video");
});

test("routing switches when the message points somewhere with no overlap", () => {
  const decision = selectSurfaces("now draw a zone around the summit", {}, ["terrain"]);

  expect(decision.reason).toBe("intent");
  expect(decision.surfaces).toContain("zones");
  expect(decision.surfaces).not.toContain("terrain");
});

test("keywords match whole words only", () => {
  // A short keyword matching inside a longer word would route on noise. "zone"
  // must not fire on "ozone". Asserted on the REASON rather than on the absence
  // of the surface: an unmatched message falls back wide, which contains every
  // surface, so "zones is missing" would not distinguish a non-match from a
  // match.
  expect(selectSurfaces("what is the ozone layer like up there").reason).toBe("wide");

  // The same word on its own does match, so the test above is about word
  // boundaries rather than about the keyword being absent from the table.
  expect(selectSurfaces("draw a zone here").reason).toBe("intent");
});

test("routing narrows what the model sees, never what may run", () => {
  const bus = loadedAgentToolBus();

  const routed = surfaceTools(["core"]);
  const narrowed = new Set(bus.manifest(allCapabilities, routed).map((entry) => entry.name));

  // A tool outside the routed surface is absent from the manifest and still
  // registered and dispatchable, exactly as agentHidden behaves.
  const outside = bus.registered().find((tool) => !narrowed.has(tool.name));
  expect(outside).toBeDefined();
  expect(bus.registered().some((tool) => tool.name === outside?.name)).toBe(true);
});

test("an unknown surface id narrows rather than throwing", () => {
  // Routing is advisory. A stale id should cost tools, never a run.
  expect(() => surfaceTools(["core", "not-a-real-surface"])).not.toThrow();
  expect(surfaceTools(["not-a-real-surface"]).size).toBe(0);
});

test("every non-hidden tool belongs to at least one surface", () => {
  // The coverage invariant: a tool nobody assigned is a tool the model can never
  // be routed to, which is a silent capability loss rather than a visible error.
  const bus = loadedAgentToolBus();

  const covered = surfaceTools(SURFACES.map((surface) => surface.id));
  const visible = bus.manifest(allCapabilities).map((entry) => entry.name);

  const orphaned = visible.filter((name) => !covered.has(name));
  expect(orphaned).toEqual([]);
});

test("an idle studio locks nothing", () => {
  expect(routerStateFrom(studioContext())).toEqual({
    editSession: null,
    importDraft: false,
    openResource: null,
    suggestDraft: false,
    videoOpen: false,
  });
});

test("an armed zone edit reads through to the router as a lock", () => {
  // The whole point of the state locks: what the user is in the middle of beats
  // whatever their next message happens to mention.
  const ctx = studioContext();
  ctx.ui.getState().beginZoneEdit({
    intent: "create",
    level: "danger",
    mode: "polygon",
    zoneId: "zone-1",
  });

  expect(routerStateFrom(ctx).editSession).toBe("zone");
  expect(selectSurfaces("show me the snow depth", routerStateFrom(ctx)).surfaces).toContain(
    "zones",
  );
});

test("an open import shell reads through as its own lock", () => {
  const ctx = studioContext();
  ctx.ui.getState().openImport("gpx");

  expect(routerStateFrom(ctx).importDraft).toBe(true);
  expect(selectSurfaces("", routerStateFrom(ctx)).surfaces).toContain("import");
});

test("a wide previous selection never sticks", () => {
  // Otherwise one vague message pins the thread wide for life: the wide set fed back as
  // `previous` overlaps almost any later match, so the sticky test never lets go. A wide
  // previous is ignored, so the next understood message routes fresh and the next vague one
  // simply goes wide again.
  const wide = selectSurfaces("hmm ok");
  expect(wide.reason).toBe("wide");

  const next = selectSurfaces("draw a zone around the summit", {}, wide.surfaces);
  expect(next.reason).toBe("intent");
  expect(next.surfaces).toContain("zones");
  expect(next.surfaces.length).toBeLessThan(wide.surfaces.length);
});

test("a message asking for something new escapes stickiness", () => {
  // "export a video" matches sharing (carried) AND video (not carried). Returning the
  // carried set on any overlap would leave out the video tools the user asked for by
  // name. What the message asks for beats the cache.
  const decision = selectSurfaces("export a video", {}, ["core", "sharing"]);

  expect(decision.reason).toBe("intent");
  expect(decision.surfaces).toContain("video");
});

test("a message covered by the carried set stays sticky", () => {
  // The cache-preserving half holds: asking for more of what is already loaded
  // re-affirms it rather than rebuilding the manifest.
  const decision = selectSurfaces("share this route", {}, ["core", "sharing"]);

  expect(decision.reason).toBe("sticky");
  expect(decision.surfaces).toEqual(["core", "sharing"]);
});

test("the raw Data API surface is reachable by explicit ask and stays out of wide", () => {
  // A surface with no keywords at all is unreachable by EVERY path (no lock, no intent
  // match, excluded from wide) while the prompt still teaches data.query as the fallback:
  // instructions about a tool the model could never see. "Off by default" means off until
  // asked for, not removed.
  const asked = selectSurfaces("run a raw query against the data api");
  expect(asked.reason).toBe("intent");
  expect(asked.surfaces).toContain("advanced");

  // A vague message must still never be handed the raw-GraphQL escape hatch.
  const vague = selectSurfaces("hmm ok");
  expect(vague.reason).toBe("wide");
  expect(vague.surfaces).not.toContain("advanced");
});

test("the wide fallback is the authored table, not a list in the router", () => {
  // The fallback's membership is a property of surfaces.yaml. A list of ids spelled out
  // in router.ts would reopen a surface renamed in the YAML to every message the router
  // failed to understand.
  const decision = selectSurfaces("thanks, that looks good");

  expect(decision.reason).toBe("wide");
  expect([...decision.surfaces].sort()).toEqual(
    SURFACES.filter((surface) => surface.wideFallback)
      .map((surface) => surface.id)
      .sort(),
  );
});

test("every surface is reachable by some router path", () => {
  // A surface withheld from the wide fallback needs another way in: a lock or a
  // keyword. With neither it is unreachable by EVERY path while its tools are still
  // taught by the prompt, a surface the model is told to use and can never see.
  const locked = new Set(SURFACE_LOCKS.map((lock) => lock.surface));

  for (const surface of SURFACES) {
    if (surface.always || surface.wideFallback) {
      continue;
    }

    const reachable = locked.has(surface.id) || surface.keywords.length > 0;
    expect(reachable, `${surface.id} is reachable by no router path`).toBe(true);
  }
});

test("a router routes the tables it was handed, not the ones this application compiles", () => {
  // The negative control for the injection. Every assertion above runs against the compiled
  // tables through `./studioRouter`, and every one of them would keep passing if the router
  // imported those tables directly and ignored its argument, which is the failure the
  // argument exists to prevent. So: a table set that shares no id with the real one.
  const router = createStudioRouter({
    playbook: [{ id: "fake.tool", recovery: [{ code: "conflict", do: "reload the fixture" }] }],
    skillRoutes: [],
    surfaceLocks: [{ equals: true, field: "videoOpen", surface: "fixture-locked" }],
    surfaces: [
      { always: true, id: "fixture-core", keywords: [], members: ["a"], wideFallback: false },
      {
        always: false,
        id: "fixture-locked",
        keywords: ["telescope"],
        members: ["b"],
        wideFallback: false,
      },
    ],
  });

  expect(router.selectSurfaces("telescope")).toEqual({
    reason: "intent",
    surfaces: ["fixture-core", "fixture-locked"],
  });
  expect(router.selectSurfaces("", { videoOpen: true }).reason).toBe("lock");
  expect(router.surfaceTools(["fixture-locked"])).toEqual(new Set(["b"]));
  expect(router.recoveryFor("fake.tool", "conflict")).toBe("reload the fixture");

  // And the real tools are invisible to it, which is the half that proves nothing leaked.
  expect(router.surfaceTools(SURFACES.map((surface) => surface.id))).toEqual(new Set());
});

/**
 * A router over three task surfaces that tie on one keyword each, and three skill routes that
 * tie on one intent each, with ids a collation orders differently from their code units: in
 * Estonian, `z` sorts before `t`.
 */
const tiedRouter = () =>
  createStudioRouter({
    playbook: [],
    skillRoutes: [
      { id: "terrain-read", intents: ["compare"], surfaces: ["terrain"] },
      { id: "video-shoot", intents: ["compare"], surfaces: ["video"] },
      { id: "zones-draw", intents: ["compare"], surfaces: ["zones"] },
      // A fourth route, so the tie is cut: three are kept.
      { id: "another", intents: ["compare"], surfaces: ["another"] },
    ],
    surfaceLocks: [],
    surfaces: [
      { always: true, id: "core", keywords: [], members: [], wideFallback: false },
      { always: false, id: "another", keywords: [], members: [], wideFallback: false },
      { always: false, id: "terrain", keywords: ["snow"], members: [], wideFallback: false },
      { always: false, id: "video", keywords: ["film"], members: [], wideFallback: false },
      { always: false, id: "zones", keywords: ["hazard"], members: [], wideFallback: false },
    ],
  });

/** estonianCollation makes the runtime's own collation Estonian's, as a browser set to it has. */
const estonianCollation = () => {
  const collator = new Intl.Collator("et");

  vi.spyOn(String.prototype, "localeCompare").mockImplementation(function (
    this: string,
    that: string,
  ) {
    return collator.compare(this, that);
  });
};

test("a tie between keyword surfaces is cut by the ids' code units, whatever the runtime's language", () => {
  const message = "snow on the hazard, film it";
  const elsewhere = tiedRouter().selectSurfaces(message).surfaces;

  estonianCollation();
  const inEstonian = tiedRouter().selectSurfaces(message).surfaces;

  // Two surfaces ride on keywords, and three tied: `terrain` and `video` come first by code
  // unit, where Estonian's alphabet puts `zones` ahead of both.
  expect(elsewhere).toEqual(["core", "terrain", "video"]);
  expect(inEstonian).toEqual(elsewhere);
});

test("a tie between skill routes is cut by the ids' code units, whatever the runtime's language", () => {
  const message = "compare them";
  const elsewhere = tiedRouter().selectSurfaces(message).surfaces;

  estonianCollation();
  const inEstonian = tiedRouter().selectSurfaces(message).surfaces;

  // Three routes are kept of the four that tied: `another`, `terrain-read` and `video-shoot`
  // by code unit, where Estonian would keep `zones-draw` over `video-shoot`.
  expect(elsewhere).toEqual(["core", "another", "terrain", "video"]);
  expect(inEstonian).toEqual(elsewhere);
});
