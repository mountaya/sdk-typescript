/**
 * MAX_TOOL_INPUT_CHARS bounds the pretty-printed tool input captured on an
 * activity row, so a large payload never bloats the transcript store or the
 * expanded details block. A run touches many tools; keeping each captured input
 * small keeps the whole conversation cheap to hold and render.
 */
export const MAX_TOOL_INPUT_CHARS = 2000;

/** HIGH_SURROGATE_FIRST is the first UTF-16 unit that opens a surrogate pair. */
const HIGH_SURROGATE_FIRST = 0xd800;

/** HIGH_SURROGATE_LAST is the last UTF-16 unit that opens a surrogate pair. */
const HIGH_SURROGATE_LAST = 0xdbff;

/**
 * boundedInputJson pretty-prints a tool call's raw input for an activity row's
 * expandable details, bounded to {@link MAX_TOOL_INPUT_CHARS} with a trailing
 * ellipsis when it overflows. The bound counts UTF-16 units of the JSON, the ellipsis
 * follows it, and a character the bound would split in two is left out whole.
 *
 * The input arrives as `unknown` off the wire (the model's tool arguments), so this
 * stays defensive by design: the row omits the input block rather than throwing on a
 * pathological payload.
 *
 * @returns The bounded JSON, or null when the value cannot be serialized: a cyclic
 * object or a bigint throws, and a bare `undefined`, function or symbol serializes to
 * nothing.
 */
export const boundedInputJson = (input: unknown): string | null => {
  let json: string | undefined;
  try {
    json = JSON.stringify(input, null, 2);
  } catch {
    // A cycle or a bigint throws; the row shows no input rather than crashing.
    return null;
  }

  if (json === undefined) {
    return null;
  }

  if (json.length <= MAX_TOOL_INPUT_CHARS) {
    return json;
  }

  // The bound counts UTF-16 units, and a character outside the basic plane is two of them. A
  // cut between the two leaves a lone surrogate before the ellipsis, so it falls before the
  // pair instead.
  const last = json.charCodeAt(MAX_TOOL_INPUT_CHARS - 1);
  const splitsPair = last >= HIGH_SURROGATE_FIRST && last <= HIGH_SURROGATE_LAST;

  return `${json.slice(0, splitsPair ? MAX_TOOL_INPUT_CHARS - 1 : MAX_TOOL_INPUT_CHARS)}…`;
};
