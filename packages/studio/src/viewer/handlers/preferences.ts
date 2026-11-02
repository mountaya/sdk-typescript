import type { ViewerPreferences } from "../../bus/rules/types.js";
import type { StudioToolDefinition } from "../rules/context.js";
import { inertPreferencesWrite } from "../rules/viewer.js";

/**
 * setPreferences updates the viewer's display preferences (units, language)
 * client-side, merging only the supplied fields through the viewer seam.
 * Durable backend persistence is the host's account-settings flow; this tool
 * drives the in-session display state, writing only the seam and never
 * server-persisted state. ctx is the first positional parameter.
 *
 * The two fields carry different hazards, so the tool splits rather than
 * hides. The studio disables its own preferences control for the whole time
 * a run streams, so mid-turn the agent holds a surface the user is locked
 * out of. Units survive that scrutiny ("switch to miles" is exactly the
 * kind of ask the co-pilot exists for) and are allowed on both paths. The
 * LANGUAGE does not: the run is seeded once with the viewer's language and
 * every fact the model is carrying is phrased in it, so flipping it
 * mid-conversation desyncs the model from the snapshot it was given. An
 * agent-origin dispatch (ctx.origin === "agent") carrying `language` is
 * therefore refused before any write (the same shape as the freehand
 * segment-create refusal), while a human dispatch (ctx.origin unset) changes
 * either field.
 *
 * A viewer whose write drops what it is handed ({@link inertPreferencesWrite}: the inert viewer,
 * and `createStaticViewer` with no `setPreferences` of the host's) answers `unavailable` before
 * any write, so a control and the model never read a change that did not land. A host's own
 * write is trusted to keep the value, whenever its `getPreferences` comes to answer it.
 */
export const setPreferences: StudioToolDefinition<"studio.preferences.set"> = {
  handler: (ctx, input) => {
    // Refuse a language change on the agent path before touching the store: the
    // run's world view was seeded in one language, and a partial write that
    // landed the units and rejected the language would leave the caller unsure
    // which half applied.
    if (ctx.origin === "agent" && input.language !== undefined) {
      return {
        code: "forbidden",
        error:
          "the display language is chosen by the user in the studio, not by the agent: this run was seeded with the viewer's language and switching it mid-conversation desyncs that seed; units (length, pace, slope, temperature) can be changed here",
        ok: false,
      };
    }

    const partial: ViewerPreferences = {};
    if (input.language !== undefined) {
      partial.language = input.language;
    }

    if (input.length !== undefined) {
      partial.length = input.length;
    }

    if (input.pace !== undefined) {
      partial.pace = input.pace;
    }

    if (input.slope !== undefined) {
      partial.slope = input.slope;
    }

    if (input.temperature !== undefined) {
      partial.temperature = input.temperature;
    }

    // A viewer that keeps no preferences (a static one, or the inert one) drops the write, and an
    // `ok` here would tell the control and the model a change landed that did not. A host's own
    // write is trusted, since its store may settle after the write returns.
    if (ctx.viewer.setPreferences === inertPreferencesWrite) {
      return {
        code: "unavailable",
        error: "set preferences: this studio's viewer keeps no preferences, so nothing changed",
        ok: false,
      };
    }

    ctx.viewer.setPreferences(partial);
    // Name the resulting units back to the caller. A model is seeded with the viewer's units at
    // the start of the run and has no other way to learn the change landed, so a generic
    // "updated" leaves it converting against the stale snapshot it started with and quoting the
    // old unit to the user. The units asked for are folded over the read-back, since a host's
    // store may settle after the write returns. The summary is model-facing English read by the
    // LLM, never rendered as UI copy, so it carries no i18n key.
    const merged = { ...ctx.viewer.getPreferences(), ...partial };

    return {
      ok: true,
      summary: `Updated display preferences. Units are now length: ${merged.length ?? "unset"}, pace: ${merged.pace ?? "unset"}, slope: ${merged.slope ?? "unset"}, temperature: ${merged.temperature ?? "unset"}.`,
    };
  },
};
