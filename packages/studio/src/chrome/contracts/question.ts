/**
 * Asking the reader something the studio cannot decide alone.
 *
 * One namespace per module, assembled in `bus/contracts/studioTools.ts`. The split is not
 * filing: a namespace is the unit a consumer adopts and the unit a reviewer reads, and a single
 * table of every verb in the studio is neither.
 *
 * The card carries no route-candidate fields, deliberately. It renders what the MODEL echoed,
 * and a model that has to restate several routes' metrics gets some of them wrong, inventing
 * candidates outright when the real batch arrived as a payload it could not hold. Picking one
 * of those rows could do nothing either, since an answer is just text: there is no candidate
 * behind it to stage. Route candidates therefore have exactly one renderer, the suggestions
 * card, which a host appends from the LIVE suggest session: real metrics, real hover preview,
 * and a pick that stages the route.
 */

import * as z from "zod";

import { toolNoDataSchema } from "../../bus/contracts/shared.js";
import {
  QUESTION_OPTION_DESCRIPTION_MAX,
  QUESTION_OPTION_LABEL_MAX,
  QUESTION_OPTIONS_MAX,
  QUESTION_OPTIONS_MIN,
  QUESTION_TEXT_MAX,
} from "../rules/question.js";

/** Every `studio.question` verb a consumer can drive, keyed by the name the bus dispatches. */
export const questionToolContracts = {
  "studio.question.ask": {
    capability: "authenticated",
    description:
      "Ask the user to pick between 2-4 options, shown as buttons in the chat. Use it for EVERY choice you put to the user, and never write the options as a numbered list in your reply. Do NOT use it to present route candidates: generated routes render themselves as an interactive card in the conversation, and repeating them here would show the user numbers you retyped instead of the ones the routes actually have. Ask as your last action and end the turn: the choice arrives as the next user message.",
    // Each option is a short label the reader clicks plus an optional one-line description of
    // what picking it means. The bounds keep the card scannable: an option that needs a
    // paragraph is a sign the question should be explained in prose first and asked tighter.
    input: z.object({
      options: z
        .array(
          z.object({
            description: z.string().min(1).max(QUESTION_OPTION_DESCRIPTION_MAX).optional(),
            label: z.string().min(1).max(QUESTION_OPTION_LABEL_MAX),
          }),
        )
        .min(QUESTION_OPTIONS_MIN)
        .max(QUESTION_OPTIONS_MAX),
      question: z.string().min(1).max(QUESTION_TEXT_MAX),
    }),
    // The reader's choice is no answer of this verb: it arrives as the next user message.
    output: toolNoDataSchema,
  },
} as const;
