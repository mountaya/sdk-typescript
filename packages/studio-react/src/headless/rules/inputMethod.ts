/**
 * The key code a browser reports for a key an input method consumed. Safari reports the Enter
 * that accepts a candidate under it once the composition has ended, where `isComposing` already
 * reads false.
 */
const INPUT_METHOD_KEY_CODE = 229;

/**
 * pressedInComposition reports whether a key press belongs to an input method's composition: the
 * press arrives while one is in progress, or under the key code a browser gives a key the input
 * method consumed. Such a press confirms or cancels a candidate, and is never the reader's own
 * Enter or Escape.
 *
 * @param event - The native keyboard event; a React handler passes `event.nativeEvent`.
 * @returns Whether the press is the input method's.
 */
export const pressedInComposition = (
  event: Pick<KeyboardEvent, "isComposing" | "keyCode">,
): boolean => event.isComposing || event.keyCode === INPUT_METHOD_KEY_CODE;
