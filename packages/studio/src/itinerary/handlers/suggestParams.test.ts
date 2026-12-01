import { beforeEach, expect, test } from "vite-plus/test";

import {
  catalogFixture,
  makeApi,
  makeCtx,
  openSession,
  suggestDataSpies,
  suggestionsResult,
} from "../../../test/suggestTestHelpers.js";
import { studioToolBus } from "../../testing/studio.js";
import { fakeStudioUrlSeam } from "../../testing/urlSeam.js";

beforeEach(() => {
  suggestDataSpies.suggestions.mockReset();
});

test("studio.itinerary.suggestOpen seeds a fresh session and writes nothing to the url", async () => {
  const bus = studioToolBus();
  const url = fakeStudioUrlSeam();
  const ctx = makeCtx({ url });

  const result = await bus.dispatch(ctx, "studio.itinerary.suggestOpen", {});

  expect(result.ok).toBe(true);
  expect(ctx.ui.getState().suggestSession).not.toBeNull();
  // A human entering the flow places the start with the next map click, so the
  // session opens with the start pick armed (the agent's headless open does not).
  expect(ctx.ui.getState().suggestSession?.picking).toBe("start");
  expect(ctx.ui.getState().openContent).toBe("suggest");
  // The suggest surface mounts off the store slot, and the detail keys stand behind it.
  expect(url.written).toEqual([]);
});

test("the setters reject invalid input at the Zod boundary", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();
  await bus.dispatch(ctx, "studio.itinerary.suggestOpen", {});

  // A non-positive distance, a non-number speed, a malformed coordinate, an
  // unknown route type, a wrong pick target, and a non-integer seed are all
  // rejected before the handler runs.
  expect(
    (await bus.dispatch(ctx, "studio.itinerary.suggest.setDistance", { distanceMeters: 0 })).ok,
  ).toBe(false);
  expect((await bus.dispatch(ctx, "studio.itinerary.suggest.setSpeed", { speedKmh: 0 })).ok).toBe(
    false,
  );
  expect((await bus.dispatch(ctx, "studio.itinerary.suggest.setStart", { lngLat: [1] })).ok).toBe(
    false,
  );
  expect(
    (await bus.dispatch(ctx, "studio.itinerary.suggest.setRouteType", { routeType: "circuit" })).ok,
  ).toBe(false);
  expect(
    (await bus.dispatch(ctx, "studio.itinerary.suggest.beginPick", { target: "middle" })).ok,
  ).toBe(false);
  expect((await bus.dispatch(ctx, "studio.itinerary.suggest.select", { seed: 1.5 })).ok).toBe(
    false,
  );
});

test("studio.itinerary.suggest.setDistance clears the candidates and the previewed selection", async () => {
  suggestDataSpies.suggestions.mockResolvedValueOnce(suggestionsResult([1, 2, 3, 4, 5]));
  const bus = studioToolBus();
  const { api } = makeApi(catalogFixture());
  const ctx = makeCtx({ api });
  await openSession(bus, ctx);
  await bus.dispatch(ctx, "studio.itinerary.suggest.generate", {});
  await bus.dispatch(ctx, "studio.itinerary.suggest.select", { seed: 2 });
  expect(ctx.ui.getState().suggestSession?.candidates).toHaveLength(5);
  expect(ctx.ui.getState().suggestSession?.selectedSeed).toBe(2);

  await bus.dispatch(ctx, "studio.itinerary.suggest.setDistance", { distanceMeters: 30000 });

  expect(ctx.ui.getState().suggestSession?.candidates).toHaveLength(0);
  expect(ctx.ui.getState().suggestSession?.seenSeeds).toHaveLength(0);
  expect(ctx.ui.getState().suggestSession?.selectedSeed).toBeNull();
});

test("studio.itinerary.suggest.setStart clears the candidates and the pick", async () => {
  suggestDataSpies.suggestions.mockResolvedValueOnce(suggestionsResult([1, 2, 3, 4, 5]));
  const bus = studioToolBus();
  const { api } = makeApi(catalogFixture());
  const ctx = makeCtx({ api });
  await openSession(bus, ctx);
  await bus.dispatch(ctx, "studio.itinerary.suggest.generate", {});
  // Arm a pick, then a placement both writes the start and disarms the pick.
  await bus.dispatch(ctx, "studio.itinerary.suggest.beginPick", { target: "start" });
  expect(ctx.ui.getState().suggestSession?.picking).toBe("start");

  await bus.dispatch(ctx, "studio.itinerary.suggest.setStart", { lngLat: [7, 46] });

  expect(ctx.ui.getState().suggestSession?.start).toEqual([7, 46]);
  expect(ctx.ui.getState().suggestSession?.picking).toBeNull();
  expect(ctx.ui.getState().suggestSession?.candidates).toHaveLength(0);
});

test("studio.itinerary.suggest.setStart resets a ready status back to idle", async () => {
  suggestDataSpies.suggestions.mockResolvedValueOnce(suggestionsResult([1, 2, 3, 4, 5]));
  const bus = studioToolBus();
  const { api } = makeApi(catalogFixture());
  const ctx = makeCtx({ api });
  await openSession(bus, ctx);
  await bus.dispatch(ctx, "studio.itinerary.suggest.generate", {});
  // A successful generate left the flow "ready".
  expect(ctx.ui.getState().suggestSession?.status).toEqual({ kind: "ready" });

  await bus.dispatch(ctx, "studio.itinerary.suggest.setStart", { lngLat: [7, 46] });

  // Changing the start drops the stale candidates and resets the status so the
  // generate button + banner do not linger on a result that no longer matches.
  expect(ctx.ui.getState().suggestSession?.status).toEqual({ kind: "idle" });
});

test("studio.itinerary.suggest.setEnd resets a ready status back to idle", async () => {
  suggestDataSpies.suggestions.mockResolvedValueOnce(suggestionsResult([1, 2, 3, 4, 5]));
  const bus = studioToolBus();
  const { api } = makeApi(catalogFixture());
  const ctx = makeCtx({ api });
  await openSession(bus, ctx);
  await bus.dispatch(ctx, "studio.itinerary.suggest.generate", {});
  expect(ctx.ui.getState().suggestSession?.status).toEqual({ kind: "ready" });

  await bus.dispatch(ctx, "studio.itinerary.suggest.setEnd", { lngLat: [6.91, 45.92] });

  expect(ctx.ui.getState().suggestSession?.status).toEqual({ kind: "idle" });
});

test("studio.itinerary.suggest.setActivity resolves a Data-API enum, a slug, and an id", async () => {
  // A caller that sets the activity to "HIKING_AND_TRAIL" (the enum it reads off an
  // itinerary and the directions schema) is refused at the write. A write that reported
  // success would leave generate to fail turns later with
  // "the selected activity is not in the catalog", naming a different tool than the one
  // that took the bad value.
  const bus = studioToolBus();
  const { api } = makeApi(catalogFixture());
  const ctx = makeCtx({ api });
  await bus.dispatch(ctx, "studio.itinerary.suggestOpen", {});

  for (const value of ["HIKING_AND_TRAIL", "hiking-and-trail", "act-hike"]) {
    const result = await bus.dispatch(ctx, "studio.itinerary.suggest.setActivity", {
      activityId: value,
    });

    expect(result.ok).toBe(true);
    expect(ctx.ui.getState().suggestSession?.activityId).toBe("act-hike");
  }
});

test("studio.itinerary.suggest.setActivity refuses an unknown activity and names the valid ones", async () => {
  const bus = studioToolBus();
  const { api } = makeApi(catalogFixture());
  const ctx = makeCtx({ api });
  await bus.dispatch(ctx, "studio.itinerary.suggestOpen", {});

  const result = await bus.dispatch(ctx, "studio.itinerary.suggest.setActivity", {
    activityId: "PARAGLIDING",
  });

  expect(result.ok).toBe(false);
  expect(result.ok ? "" : result.code).toBe("invalid-input");
  // No tool enumerates activities, so an error that only said "unknown" would
  // leave a caller nothing to try next. It names what the catalog holds.
  expect(result.ok ? "" : result.error).toContain("hiking-and-trail");
  // The failed write left the session's activity untouched.
  expect(ctx.ui.getState().suggestSession?.activityId).toBeNull();
});

test("a suggestion parameter refuses to write when the surface is not open", async () => {
  // The store's setters are no-ops while no suggest session is open. Reporting ok for
  // them would tell a caller its start, distance, ascent and activity had all landed,
  // and it would learn otherwise only from generate ("no activity selected"), three
  // tools and four calls away from the write that went nowhere.
  const bus = studioToolBus();
  const { api } = makeApi(catalogFixture());
  const ctx = makeCtx({ api });

  const result = await bus.dispatch(ctx, "studio.itinerary.suggest.setStart", {
    lngLat: [6.14, 45.9],
  });

  expect(result.ok).toBe(false);
  expect(result.ok ? "" : result.code).toBe("no-session");
  // It names the tool that fixes it: the ordering is not guessable from the
  // tool names, and an error that only says "closed" leaves nothing to try.
  expect(result.ok ? "" : result.error).toContain("studio.itinerary.suggestOpen");
  // It names what was asked as well, as every other refusal of the family does.
  expect(result.ok ? "" : result.error).toBe(
    "set suggestion start: the suggest surface is not open; open it with studio.itinerary.suggestOpen first",
  );
});

test("re-opening the suggest surface keeps the parameters already set", async () => {
  // A caller that opens, sets its parameters, then opens again (a retry, or a
  // second pass at the same task) must not silently lose them, and the second
  // open must not clear the studio's detail keys again, which would tear the
  // open itinerary out of the editor mid-task.
  const bus = studioToolBus();
  const { api } = makeApi(catalogFixture());
  const url = fakeStudioUrlSeam();
  const ctx = makeCtx({ api, url });

  await bus.dispatch(ctx, "studio.itinerary.suggestOpen", {});
  await bus.dispatch(ctx, "studio.itinerary.suggest.setDistance", { distanceMeters: 12000 });
  await bus.dispatch(ctx, "studio.itinerary.suggest.setActivity", {
    activityId: "HIKING_AND_TRAIL",
  });
  url.written.length = 0;

  const again = await bus.dispatch(ctx, "studio.itinerary.suggestOpen", {});

  expect(again.ok).toBe(true);
  expect(ctx.ui.getState().suggestSession?.distanceMeters).toBe(12000);
  expect(ctx.ui.getState().suggestSession?.activityId).toBe("act-hike");
  expect(url.written).toEqual([]);
});

test("an agent-origin suggestOpen seeds a headless session: no panel, no navigation, no armed pick", async () => {
  // The co-pilot's candidates render as a card in the conversation, so its open
  // must not surface the panel (the sidenav slot stays as it was), must not
  // clear the detail keys (the user's open route stays in the editor), and must
  // not arm the start pick: the run supplies coordinates, and an armed pick
  // would lock the map cursor on a click nobody makes.
  const bus = studioToolBus();
  const url = fakeStudioUrlSeam();
  const ctx = makeCtx({ url });
  ctx.origin = "agent";

  const result = await bus.dispatch(ctx, "studio.itinerary.suggestOpen", {});

  expect(result.ok).toBe(true);
  const session = ctx.ui.getState().suggestSession;
  expect(session).not.toBeNull();
  expect(session?.picking).toBeNull();
  expect(ctx.ui.getState().openContent).toBeNull();
  expect(url.written).toEqual([]);
});

test("a human re-open over an agent-seeded session reveals the surface and keeps the parameters", async () => {
  // The suggestions card's pick chain ends on a human-origin suggestOpen: the
  // session the run seeded (with the staged draft on it) must survive, and the
  // sidenav slot must flip so the staging step shows (the re-open branch, not a
  // fresh seed).
  const bus = studioToolBus();
  const { api } = makeApi(catalogFixture());
  const url = fakeStudioUrlSeam();
  const agentCtx = makeCtx({ api, url });
  agentCtx.origin = "agent";

  await bus.dispatch(agentCtx, "studio.itinerary.suggestOpen", {});
  await bus.dispatch(agentCtx, "studio.itinerary.suggest.setDistance", { distanceMeters: 12000 });
  expect(agentCtx.ui.getState().openContent).toBeNull();

  // The human dispatch shares the same ui store; only the origin differs.
  const { origin: _origin, ...humanCtx } = agentCtx;
  const revealed = await bus.dispatch(humanCtx, "studio.itinerary.suggestOpen", {});

  expect(revealed.ok).toBe(true);
  expect(agentCtx.ui.getState().openContent).toBe("suggest");
  expect(agentCtx.ui.getState().suggestSession?.distanceMeters).toBe(12000);
});

test("an agent re-open of an already-open session stays headless", async () => {
  // A run that calls suggestOpen twice (a retry, a second pass) must not
  // surface the panel on the second call any more than the first.
  const bus = studioToolBus();
  const ctx = makeCtx();
  ctx.origin = "agent";

  await bus.dispatch(ctx, "studio.itinerary.suggestOpen", {});
  const again = await bus.dispatch(ctx, "studio.itinerary.suggestOpen", {});

  expect(again.ok).toBe(true);
  expect(ctx.ui.getState().openContent).toBeNull();
});

test("a human suggestOpen over the session a run seeded shows it, and one after a back seeds a fresh session", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();

  // Seeded headless by a run: a session and no surface.
  await bus.dispatch({ ...ctx, origin: "agent" }, "studio.itinerary.suggestOpen", {});
  expect(ctx.ui.getState().openContent).toBeNull();

  expect(await bus.dispatch(ctx, "studio.itinerary.suggestOpen", {})).toEqual({
    data: { seeded: false, shown: true },
    ok: true,
    summary: "Showed the suggest-itineraries surface over the session the co-pilot prepared.",
  });
  expect(ctx.ui.getState().openContent).toBe("suggest");

  // The sidenav's back ends the session with its surface.
  await bus.dispatch(ctx, "studio.sidenav.back", {});
  expect(ctx.ui.getState().openContent).toBeNull();
  expect(ctx.ui.getState().suggestSession).toBeNull();

  expect(await bus.dispatch(ctx, "studio.itinerary.suggestOpen", {})).toMatchObject({
    data: { seeded: true, shown: true },
    ok: true,
  });
});

test("a suggestOpen over a surface that is showing, or a headless one over its own session, says it is already open", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();
  await bus.dispatch(ctx, "studio.itinerary.suggestOpen", {});

  expect(await bus.dispatch(ctx, "studio.itinerary.suggestOpen", {})).toEqual({
    data: { seeded: false, shown: false },
    ok: true,
    summary: "The suggest-itineraries surface is already open.",
  });

  // The co-pilot's re-open shows nothing, so it never says a surface was shown.
  const headless = makeCtx();
  headless.origin = "agent";
  await bus.dispatch(headless, "studio.itinerary.suggestOpen", {});

  expect(await bus.dispatch(headless, "studio.itinerary.suggestOpen", {})).toEqual({
    data: { seeded: false, shown: false },
    ok: true,
    summary: "The suggest-itineraries surface is already open.",
  });
  expect(headless.ui.getState().openContent).toBeNull();
});

test("a human suggestOpen keeps the open itinerary behind the surface, as the co-pilot's does", async () => {
  // The surface is mounted over the route the reader was on: the detail keys stand, so a
  // discard shows that route again.
  const bus = studioToolBus();
  const url = fakeStudioUrlSeam();
  const ctx = makeCtx({ url });

  await bus.dispatch(ctx, "studio.itinerary.suggestOpen", {});

  expect(ctx.ui.getState().openContent).toBe("suggest");
  expect(url.written).toEqual([]);
});

test("the map-pick verbs answer no-session when the surface is not open", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();

  expect(
    await bus.dispatch(ctx, "studio.itinerary.suggest.beginPick", { target: "start" }),
  ).toMatchObject({ code: "no-session", ok: false });
  // A verb that sets no parameter is told to open the surface, and nothing about parameters.
  expect(await bus.dispatch(ctx, "studio.itinerary.suggest.cancelPick", {})).toEqual({
    code: "no-session",
    error:
      "cancel suggestion pick: the suggest surface is not open; open it with studio.itinerary.suggestOpen first",
    ok: false,
  });
});

test("every verb the suggest gate closes names itself in the refusal", async () => {
  const bus = studioToolBus();
  const ctx = makeCtx();

  const gated = [
    ["studio.itinerary.suggest.setActivity", { activityId: null }],
    ["studio.itinerary.suggest.setRouteType", { routeType: "loop" }],
    ["studio.itinerary.suggest.setDistance", { distanceMeters: 5000 }],
    ["studio.itinerary.suggest.setAscent", { ascentMeters: null }],
    ["studio.itinerary.suggest.setSpeed", { speedKmh: null }],
    ["studio.itinerary.suggest.setStart", { lngLat: [6.14, 45.9] }],
    ["studio.itinerary.suggest.setEnd", { lngLat: null }],
    ["studio.itinerary.suggest.beginPick", { target: "start" }],
    ["studio.itinerary.suggest.cancelPick", {}],
  ] as const;

  const refusals = new Set<string>();
  for (const [name, input] of gated) {
    const result = await bus.dispatchUnsafe(ctx, name, input);

    expect(result, name).toMatchObject({ code: "no-session", ok: false });
    const error = result.ok ? "" : result.error;
    expect(error, name).toMatch(
      /^[a-z ]+: the suggest surface is not open; open it with studio\.itinerary\.suggestOpen first$/,
    );
    refusals.add(error);
  }

  // One sentence per verb: no two of them are told the same thing was asked.
  expect(refusals.size).toBe(gated.length);
});
