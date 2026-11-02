import type { DataSchema } from "@mountaya/client";

import type { ToolFailure, ToolResult } from "../../bus/rules/types.js";
import { requireData } from "../../data/handlers/graphql.js";
import type { StudioToolDefinition } from "../../viewer/rules/context.js";

/**
 * runTarget runs the unified full-text search for one target (places, pois,
 * ways, itineraries, zones, or collections) and returns the result. The
 * search tab fans out one call per target in parallel so fast targets paint
 * while slow targets keep their skeleton. Each call asks for its one target,
 * so a target that fails fails its own call and no other: the Data API answers
 * a search whose every target failed with an error rather than a result
 * holding nothing but its errors, which this verb answers as its refusal. It
 * needs the api seam ({@link requireData}). agentHidden: this is the search
 * TAB's UI fan-out; the co-pilot's search surface is the `studio.data.*` tools
 * (geocode, search, pois, reverseGeocode), so this duplicate is withheld from
 * the LLM manifest while staying dispatchable for the UI.
 */
export const runTarget: StudioToolDefinition<"studio.search.run"> = {
  agentHidden: true,
  handler: async (ctx, input) => {
    const resolved = requireData(ctx);
    if ("ok" in resolved) {
      return resolved;
    }

    const queryInput: DataSchema.SearchInput = {
      bbox: input.bbox ? [...input.bbox] : undefined,
      focus: input.focus ? [...input.focus] : undefined,
      language: input.language,
      limit: input.limit,
      query: input.query,
      targets: {
        collections: input.target === "collections",
        itineraries: input.target === "itineraries",
        places: input.target === "places",
        pois: input.target === "pois",
        ways: input.target === "ways",
        zones: input.target === "zones",
      },
    };

    const result = await resolved.client.data.search(queryInput);

    return {
      data: result,
      ok: true,
      summary: `Searched ${input.target} for “${input.query}”.`,
    };
  },
};

/**
 * highlight paints the transient search-result overlay on the map. It is
 * render-only and stays on screen until clearHighlight tears it down or the
 * search tab activates another result. The parsed value is forwarded unchanged to
 * setSearchHighlight, whose union it mirrors. Returns a structured failure when no
 * map is mounted so any caller still receives an outcome. agentHidden: it paints
 * the search TAB's result overlay (selectResult dispatches it); the co-pilot's
 * search surface is the `studio.data.*` tools, so this UI overlay is withheld from
 * the LLM manifest while staying dispatchable for the UI.
 */
export const highlight: StudioToolDefinition<"studio.search.highlight"> = {
  agentHidden: true,
  handler: (ctx, input) => {
    if (!ctx.map) {
      return { code: "no-map", error: "no map is currently mounted", ok: false };
    }

    ctx.map.setSearchHighlight(input);

    return { ok: true, summary: `Highlighted a ${input.kind}.` };
  },
};

/**
 * clearHighlight removes the transient search-result overlay from the map. It is
 * idempotent (a clear with nothing on screen is a no-op), so the search tab can
 * call it on every result-list close without checking what is current. A
 * structured failure when no map is mounted matches the highlight tool's contract.
 * agentHidden: it tears down the search TAB's result overlay; the co-pilot's
 * search surface is the `studio.data.*` tools, so this UI overlay is withheld from
 * the LLM manifest while staying dispatchable for the UI.
 */
export const clearHighlight: StudioToolDefinition<"studio.search.clearHighlight"> = {
  agentHidden: true,
  handler: (ctx) => {
    if (!ctx.map) {
      return { code: "no-map", error: "no map is currently mounted", ok: false };
    }

    ctx.map.setSearchHighlight(null);

    return { ok: true, summary: "Cleared the search highlight." };
  },
};

/**
 * firstRefusal runs the steps of a chain in order and answers the first refusal, or null when
 * every step answered ok. A step after a refusal is not run.
 *
 * A bus's dispatch never rejects: a refusal is a result whose `ok` is false, so a chain that
 * awaits a step and drops what it answered reports a success whatever happened.
 */
const firstRefusal = async (
  steps: ReadonlyArray<() => Promise<ToolResult>>,
): Promise<ToolFailure | null> => {
  for (const step of steps) {
    const result = await step();
    if (!result.ok) {
      return result;
    }
  }

  return null;
};

/**
 * selectResult is the single activation entry point a search result row hits. It
 * is a thin orchestrator: it never touches ctx.map or ctx.ui directly, instead
 * re-dispatching through the bus so the camera move, the highlight, and the
 * editor open each stay one tool. The shell wires ctx.bus at provider
 * construction; absent (a render-free context), this tool returns a structured
 * failure rather than throwing.
 *
 * Per-kind chain:
 * - place / poi / way → fitBoundsOrFly (prefer bounds, fall back to the anchor)
 *   + highlight (the transient overlay).
 * - itinerary → clearHighlight + studio.itinerary.openForEdit (loads + frames the
 *   itinerary in the editor).
 * - collection → clearHighlight + studio.collection.editOpen (opens the edit-
 *   collection dialog seeded with the collection's name, description, and privacy).
 * - zone → clearHighlight + studio.zone.openForEdit.
 *
 * The result is the chain's: a refusal of the camera move, of the highlight or of the open is
 * answered as it came, with its code and its detail, so the row that asked can say why nothing
 * opened (an itinerary deleted since the search ran, a zone the reader may not open, no map
 * mounted). The one result not read is the clear's before an open: a context with no map holds
 * no highlight to clear, and that is no reason to report the open as failed.
 * An itinerary open or a zone open that a newer open overtook is answered as it came too: `ok`,
 * with `data.opened: false` and the summary that says nothing was opened.
 *
 * agentHidden: it activates a human search-result row (the search TAB's own
 * chain); the co-pilot reaches a place through `studio.data.*` and opens an
 * entity through its own open/edit verbs, so this UI orchestrator is withheld
 * from the LLM manifest while staying dispatchable for the UI.
 */
export const selectResult: StudioToolDefinition<"studio.search.selectResult"> = {
  agentHidden: true,
  handler: async (ctx, input) => {
    if (!ctx.bus) {
      return { code: "internal", error: "no tool bus available", ok: false };
    }

    const bus = ctx.bus;

    if (input.kind === "place") {
      const refusal = await firstRefusal([
        () =>
          bus.dispatch(ctx, "studio.map.fitBoundsOrFly", {
            bounds: input.bounds,
            point: input.point,
          }),
        () => bus.dispatch(ctx, "studio.search.highlight", { kind: "place", point: input.point }),
      ]);

      return refusal ?? { ok: true, summary: "Activated a place result." };
    }

    if (input.kind === "poi") {
      const refusal = await firstRefusal([
        () => bus.dispatch(ctx, "studio.map.fitBoundsOrFly", { point: input.point }),
        () =>
          bus.dispatch(ctx, "studio.search.highlight", {
            category: input.category,
            kind: "poi",
            point: input.point,
          }),
      ]);

      return refusal ?? { ok: true, summary: "Activated a POI result." };
    }

    if (input.kind === "way") {
      const refusal = await firstRefusal([
        () =>
          bus.dispatch(ctx, "studio.map.fitBoundsOrFly", {
            bounds: input.bounds,
            point: input.anchor,
          }),
        () =>
          bus.dispatch(ctx, "studio.search.highlight", {
            anchor: input.anchor,
            bounds: input.bounds,
            coordinates: input.coordinates,
            kind: "way",
          }),
      ]);

      return refusal ?? { ok: true, summary: "Activated a way result." };
    }

    // The clear before an open is housekeeping, and its result is not read: see the header.
    await bus.dispatch(ctx, "studio.search.clearHighlight", {});

    if (input.kind === "itinerary") {
      const opened = await bus.dispatch(ctx, "studio.itinerary.openForEdit", {
        itineraryId: input.itineraryId,
      });

      // An open that a newer open overtook answers `ok` and opened nothing. Its own answer
      // says so, and saying "opened" over it would tell the row a lie.
      return opened.ok && opened.data.opened
        ? { ok: true, summary: "Opened an itinerary for edit." }
        : opened;
    }

    if (input.kind === "collection") {
      const opened = await bus.dispatch(ctx, "studio.collection.editOpen", {
        description: input.description,
        id: input.collectionId,
        isPrivate: input.isPrivate,
        name: input.name,
      });

      return opened.ok ? { ok: true, summary: "Opened a collection for edit." } : opened;
    }

    // The zone is the remaining variant of the union.
    const opened = await bus.dispatch(ctx, "studio.zone.openForEdit", {
      bounds: input.bounds,
      point: input.point,
      zoneId: input.zoneId,
    });

    // As for an itinerary: an overtaken open answers `ok` and bound no zone, and is answered
    // as it came.
    return opened.ok && opened.data.opened ? { ok: true, summary: "Opened a zone." } : opened;
  },
};

/**
 * querySet writes the search box value into the UI store so a human keystroke
 * and an agent-issued query share one source of truth. The search effect
 * subscribes to that field and re-runs the debounced fan-out when it changes,
 * so the tool is the seam, not a fetch trigger. agentHidden: it writes the human
 * search box; the co-pilot searches through the `studio.data.*` tools, so this
 * UI-store writer is withheld from the LLM manifest while staying dispatchable
 * for the input.
 */
export const querySet: StudioToolDefinition<"studio.search.query.set"> = {
  agentHidden: true,
  handler: (ctx, input) => {
    ctx.ui.getState().setSearchQuery(input.query);

    return { ok: true, summary: `Set the search query to “${input.query}”.` };
  },
};

/**
 * viewportScopeSet flips whether the search restricts to the current map
 * viewport. Routing the toggle through the bus keeps the input checkbox and any
 * programmatic scope change on one path, and the search effect picks up the
 * new flag on its next debounced round. agentHidden: it flips the human search
 * viewport-scope checkbox; the co-pilot searches through the `studio.data.*`
 * tools, so this UI-store writer is withheld from the LLM manifest while staying
 * dispatchable for the checkbox.
 */
export const viewportScopeSet: StudioToolDefinition<"studio.search.viewportScope.set"> = {
  agentHidden: true,
  handler: (ctx, input) => {
    ctx.ui.getState().setSearchViewportScope(input.scoped);

    return {
      ok: true,
      summary: input.scoped ? "Scoped the search to the viewport." : "Unscoped the search.",
    };
  },
};
