/**
 * The bounds of the question card `studio.question.ask` presents.
 *
 * They keep the card scannable: an option that needs a paragraph is a sign the question should
 * be explained in prose first and asked tighter. Each is stated here once and read by the tool's
 * input schema, which a host parses a raw call against before it renders the card.
 */

/** QUESTION_OPTIONS_MIN is the fewest options a question offers: a choice needs two. */
export const QUESTION_OPTIONS_MIN = 2;

/** QUESTION_OPTIONS_MAX is the most options a question offers, as buttons on one card. */
export const QUESTION_OPTIONS_MAX = 4;

/** QUESTION_OPTION_LABEL_MAX is the longest label an option's button carries, in characters. */
export const QUESTION_OPTION_LABEL_MAX = 60;

/**
 * QUESTION_OPTION_DESCRIPTION_MAX is the longest line that says what picking an option means, in
 * characters.
 */
export const QUESTION_OPTION_DESCRIPTION_MAX = 200;

/** QUESTION_TEXT_MAX is the longest question the card asks, in characters. */
export const QUESTION_TEXT_MAX = 300;
