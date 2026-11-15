import type { StudioToolDefinition } from "../../viewer/rules/context.js";

/**
 * setFormUnsaved records whether a form whose fields the editor draws holds something unsaved: the
 * itinerary's form or a waypoint's details. The store answers "would leaving lose work" from it
 * beside the edits it holds itself, so the in-app prompt and the close-tab prompt ask about the
 * same thing. ctx is the first positional parameter.
 *
 * Hidden from the LLM manifest: it echoes what a reader typed into a form, which the agent never
 * types into.
 */
export const setFormUnsaved: StudioToolDefinition<"studio.edit.formUnsaved.set"> = {
  agentHidden: true,
  handler: (ctx, input) => {
    ctx.ui.getState().setFormUnsaved(input.form, input.unsaved);

    return {
      ok: true,
      summary: input.unsaved
        ? `The ${input.form} form holds unsaved changes.`
        : `The ${input.form} form holds nothing unsaved.`,
    };
  },
};
