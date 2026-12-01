/**
 * The tool bus, dispatched the way a consumer dispatches it.
 *
 * `studioToolBus`, `fakeStudioToolContext`, `fakeViewer` and `fakeStudioCache` are published
 * from `@mountaya/studio/testing` for exactly this reader: a host writing tests for their own
 * surfaces against the studio's verbs. They name no test runner, so they are speakable from
 * any, and this suite drives them from outside the package, where the fixtures a consumer's
 * whole suite stands on are proven as a consumer meets them.
 *
 * The capability table and the publishing table exist because of the same defect family the
 * client's acting-user table exists for: one member missing from a list. A capability the
 * contract declares and the gate does not read is a verb an anonymous embed can drive; a verb
 * missing from the list of verbs a personal itinerary may not publish through is a personal
 * itinerary that publishes. Neither throws, neither logs, and both are invisible to a suite
 * that names the verbs it checks.
 *
 * The narrowing on `ToolBusDispatch` is held at run time as well as in the types. A plugin
 * written in plain JavaScript, or a handler that casts, would otherwise reach `unregister`
 * through the context's own `bus` and take a verb off for the rest of the session, and what
 * that looks like is a studio that silently stops saving.
 */

import { afterEach, expect, test, vi } from "vite-plus/test";

import {
  type StudioCapability,
  type StudioToolContext,
  studioToolContracts,
  type ToolDispatchEvent,
} from "@mountaya/studio";
import { fakeStudioToolContext, fakeViewer, studioToolBus } from "@mountaya/studio/testing";

/** Every contract, as `[name, capability]`, read off the published record rather than listed. */
const CONTRACTS: ReadonlyArray<readonly [string, StudioCapability]> = Object.entries(
  studioToolContracts,
).map(([name, contract]) => [name, contract.capability] as const);

/** A context granted exactly the capabilities named, and nothing else. */
const contextWith = (...capabilities: readonly StudioCapability[]): StudioToolContext =>
  fakeStudioToolContext({
    capabilities: new Set<StudioCapability>(capabilities),
    viewer: fakeViewer(),
  });

test("every studio verb refuses uniformly when the context holds no capability at all", async () => {
  const bus = studioToolBus();
  const ctx = contextWith();

  const refusals: Record<string, string | undefined> = {};
  for (const [name] of CONTRACTS) {
    const result = await bus.dispatchUnsafe(ctx, name, {});
    refusals[name] = result.ok ? "(allowed)" : result.code;
  }

  // One code for every verb, and the comparison is whole-table so a member that slipped the
  // gate reads as itself. A verb registered with no capability at all (or with one the
  // context is given for free) would show here as `(allowed)` or as `invalid-input`, which is
  // a verb that got past the gate and was only stopped by its own schema.
  expect(refusals).toEqual(
    Object.fromEntries(CONTRACTS.map(([name]) => [name, "capability-denied"] as const)),
  );
});

test("every studio verb gets past the gate under the capability its own contract declares", async () => {
  const bus = studioToolBus();

  const past: Record<string, boolean> = {};
  for (const [name, capability] of CONTRACTS) {
    const result = await bus.dispatchUnsafe(contextWith(capability), name, {});
    past[name] = result.ok || result.code !== "capability-denied";
  }

  // The inverse of the table above, and the half that catches the opposite mistake. A contract
  // declaring `authenticated` for a verb the gate reads as `editor` is a display verb an
  // anonymous iframe visitor cannot drive: the published contract says they may, the bus says
  // they may not, and the consumer who granted `embed` sees an inert map.
  expect(past).toEqual(Object.fromEntries(CONTRACTS.map(([name]) => [name, true] as const)));
});

test("every studio contract carries a parsing schema that refuses a payload of the wrong shape", () => {
  const refused: Record<string, string> = {};
  for (const [name, contract] of Object.entries(studioToolContracts)) {
    // A string where an object belongs is off-contract for every one of them, which is what
    // makes it a table rather than a per-verb fixture: the property is that a schema is present
    // and runs, not what any single verb accepts.
    const parsed = contract.input.safeParse("not an object at all");
    refused[name] = parsed.success ? "(accepted)" : "refused";
  }

  expect(refused).toEqual(
    Object.fromEntries(Object.keys(studioToolContracts).map((name) => [name, "refused"])),
  );
});

test("a dispatch reports itself to an observer with the capability and the code that refused it", async () => {
  const bus = studioToolBus();
  const seen: ToolDispatchEvent[] = [];
  const detach = bus.observe((event) => {
    seen.push(event);
  });

  await bus.dispatchUnsafe(contextWith(), "studio.itinerary.publish", {});
  detach();
  await bus.dispatchUnsafe(contextWith(), "studio.itinerary.publish", {});

  // One event, because `detach` is the caller's own cleanup and the second dispatch happened
  // after it. An observer that stayed attached would keep a torn-down surface's telemetry sink
  // alive for the life of the bus.
  expect(
    seen.map((event) => ({
      capability: event.capability,
      errorClass: event.errorClass,
      errorCode: event.errorCode,
      name: event.name,
      ok: event.ok,
    })),
  ).toEqual([
    {
      capability: studioToolContracts["studio.itinerary.publish"].capability,
      errorClass: "capability-denied",
      errorCode: "capability-denied",
      name: "studio.itinerary.publish",
      ok: false,
    },
  ]);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

test("an observer that throws loses its own event and takes no dispatch down with it", async () => {
  // The bus hands the observer's fault to the runtime on a microtask, where a program's own
  // uncaught-error handling reads it. Held here, so the case states the one fault it expects.
  const surfaced: (() => void)[] = [];
  vi.stubGlobal("queueMicrotask", (task: () => void) => {
    surfaced.push(task);
  });
  const bus = studioToolBus();
  const fault = new Error("the telemetry sink is down");
  const seen: string[] = [];
  bus.observe(() => {
    throw fault;
  });
  bus.observe((event) => {
    seen.push(event.name);
  });

  const result = await bus.dispatchUnsafe(contextWith(), "studio.itinerary.publish", {});

  // The dispatch still answered, and the observer registered after the broken one still ran.
  // A sink failure that surfaced as a tool failure would be a studio that stops working
  // because its metrics endpoint did.
  expect(result.ok).toBe(false);
  expect(seen).toEqual(["studio.itinerary.publish"]);
  expect(surfaced).toHaveLength(1);
  expect(surfaced[0]).toThrow(fault);
});

test("a bus's dispatcher carries the dispatch surface and nothing else, in plain JavaScript as well as in TypeScript", async () => {
  const bus = studioToolBus();

  // A narrowing in the types holds only for readers the compiler serves. A plugin written in
  // plain JavaScript, or a handler that casts, would otherwise reach `unregister` through the
  // context's own bus and take a verb off the studio for the rest of the session, and what
  // that looks like from the outside is a studio that silently stops saving.
  expect(Object.keys(bus.dispatcher).sort()).toEqual(["dispatch", "dispatchUnsafe"]);

  expect("unregister" in bus.dispatcher).toBe(false);

  // It dispatches on the bus it was built from: the gate that refuses below is the bus's own.
  // What a context carries of it is read where a context is built: the composition suite reads
  // the one `MountayaStudioHost` builds, and the examples' suites the one each example builds.
  const result = await bus.dispatcher.dispatchUnsafe(contextWith(), "studio.itinerary.publish", {});

  expect(result.ok ? "(allowed)" : result.code).toBe("capability-denied");
});
