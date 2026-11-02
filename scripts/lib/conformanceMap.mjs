// The conformance runners for the rendering engines' own behaviour: how a patch merges onto what a
// map holds, and where an edit's magnet places a point.
//
// `scripts/conformance.test.mjs` spreads this object into its `RUNNERS`, so a capability whose
// runner lives here is covered exactly as one written there: an id the registry declares and no
// runner answers fails that suite, and a runner here for an id the registry dropped fails it too.
//
// A runner takes `{ fixtureBody, input, name }` (the whole fixture, one case's input, that case's
// name) and returns what the case expects, rebuilt from `input` alone: a runner that ignored its
// input would pass against any file. It imports the rule an engine applies inside its own body,
// so a case that fails names the rule and not a module that failed to load. A rule here is the
// engine's own and no entry point publishes it, so it is read from the package's source.
import { expect } from "vitest";

/** One runner per capability id, keyed as `sdk/registry.yaml` in `mountayaapp/schemas` spells it. */
export const mapRunners = {
  "map.engine.patch": async ({ input }) => {
    const { statedMembers } = await import("../../packages/elements/src/compose/rules/patch.ts");
    // The patch as a caller writes it, the members it carries as undefined included: JSON writes
    // none, so the case names them.
    const patch = { ...input.patch };
    for (const member of input.unstated ?? []) {
      patch[member] = undefined;
    }

    return { ...input.held, ...statedMembers(patch) };
  },

  "map.edit.snap": async ({ fixtureBody, input }) => {
    const { SNAP_THRESHOLD_PX, snapToActiveSegments } = await import(
      "../../packages/elements/src/draw/rules/snap.ts"
    );

    expect(SNAP_THRESHOLD_PX, "the magnet's radius").toBe(fixtureBody.constants.snapThresholdPx);

    // The projection the fixture states: a longitude is an x and a latitude a y, one degree one
    // pixel, so a case's distances are the pixels the magnet measures.
    const identity = {
      project: ({ lat, lng }) => ({ x: lng, y: lat }),
      unproject: ([x, y]) => ({ lat: y, lng: x }),
    };

    return snapToActiveSegments({
      lngLat: input.cursor,
      map: identity,
      segments: input.segments,
      thresholdPx: SNAP_THRESHOLD_PX,
    });
  },
};
