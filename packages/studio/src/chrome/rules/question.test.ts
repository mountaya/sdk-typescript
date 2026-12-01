import { expect, test } from "vite-plus/test";

import { questionToolContracts } from "../contracts/question.js";
import {
  QUESTION_OPTION_DESCRIPTION_MAX,
  QUESTION_OPTION_LABEL_MAX,
  QUESTION_OPTIONS_MAX,
  QUESTION_OPTIONS_MIN,
  QUESTION_TEXT_MAX,
} from "./question.js";

/**
 * The question card's bounds, read by the one contract that states them. A bound written in
 * place in the schema is a number a second reader copies, and the copy is the one that stays
 * behind when the card changes.
 */

const { description, input } = questionToolContracts["studio.question.ask"];

/** A question that sits inside every bound, for a case to move one member of. */
const question = (overrides: {
  readonly description?: string;
  readonly label?: string;
  readonly options?: number;
  readonly question?: string;
}) => ({
  options: Array.from({ length: overrides.options ?? QUESTION_OPTIONS_MIN }, () => ({
    ...(overrides.description === undefined ? {} : { description: overrides.description }),
    label: overrides.label ?? "A label",
  })),
  question: overrides.question ?? "Which one?",
});

test("the card takes its fewest and its most options, and neither one fewer nor one more", () => {
  expect(input.safeParse(question({ options: QUESTION_OPTIONS_MIN })).success).toBe(true);
  expect(input.safeParse(question({ options: QUESTION_OPTIONS_MAX })).success).toBe(true);
  expect(input.safeParse(question({ options: QUESTION_OPTIONS_MIN - 1 })).success).toBe(false);
  expect(input.safeParse(question({ options: QUESTION_OPTIONS_MAX + 1 })).success).toBe(false);
});

test("a label, a description and the question each take exactly their bound", () => {
  const label = "a".repeat(QUESTION_OPTION_LABEL_MAX);
  const text = "a".repeat(QUESTION_OPTION_DESCRIPTION_MAX);
  const asked = "a".repeat(QUESTION_TEXT_MAX);

  expect(input.safeParse(question({ label })).success).toBe(true);
  expect(input.safeParse(question({ label: `${label}a` })).success).toBe(false);
  expect(input.safeParse(question({ description: text })).success).toBe(true);
  expect(input.safeParse(question({ description: `${text}a` })).success).toBe(false);
  expect(input.safeParse(question({ question: asked })).success).toBe(true);
  expect(input.safeParse(question({ question: `${asked}a` })).success).toBe(false);
});

test("the description the model reads states the option count the schema holds", () => {
  // The description is a sentence, so it writes the two numbers out. Moving a bound moves the
  // sentence with it, and this is what says so.
  expect(description).toContain(`${QUESTION_OPTIONS_MIN}-${QUESTION_OPTIONS_MAX} options`);
});

test("the description the model reads gives each instruction in plain punctuation", () => {
  // The model reads this string as it is written, and the house style writes no em dash. Each
  // instruction is held by its sentence, so a rewording that drops one fails here by name.
  expect(description).toContain(
    "Use it for EVERY choice you put to the user, and never write the options as a numbered list in your reply.",
  );
  expect(description).toContain("Do NOT use it to present route candidates:");
  expect(description).toContain(
    "Ask as your last action and end the turn: the choice arrives as the next user message.",
  );
  expect(description).not.toContain(String.fromCodePoint(0x2014));
});
