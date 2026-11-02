import type { StudioToolDefinition } from "../../viewer/rules/context.js";

/**
 * questionAsk presents a structured question in the chat transcript: the
 * question with its options rendered as buttons the user picks from, instead
 * of a prose question they have to answer by typing. The chosen option's label
 * arrives as the user's next message through the ordinary input path, so the
 * run needs no new wire shape: the model asks as its LAST action, ends the
 * turn, and the answer starts the next one.
 *
 * The handler itself only validates and acknowledges: the card is rendered by the host
 * from the tool CALL (the transcript is host-owned chat state, like the message bubbles
 * themselves), and there is no studio state to mutate. The host re-parses that raw call
 * with the published contract's own schema, so one schema serves both readers and
 * neither holds a copy. ctx is the first positional parameter.
 */
export const questionAsk: StudioToolDefinition<"studio.question.ask"> = {
  handler: (_ctx, input) => {
    return {
      ok: true,
      summary: `Presented ${input.options.length} options to the user; their choice arrives as the next message.`,
    };
  },
};
