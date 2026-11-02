import { DISPLAY_NAME_MAX_LENGTH } from "../../edit/rules/draftMetadata.js";

/**
 * defaultNamePattern matches `Segment #N` where N is a positive integer with
 * no leading zeros. Renaming auto-derives from this match so a user-customised
 * name like "Golden Ridge" survives every reorder.
 */
const defaultNamePattern = /^Segment #([1-9]\d*)$/;

/**
 * defaultSegmentName returns the auto-name assigned when a segment is created.
 * The index is 0-based so the first segment reads as "Segment #1". The single
 * source of the convention: an editor's add-segment control, an import draft's
 * projection, and the renumber pass all read it, so a segment's positional label
 * is identical wherever it is born.
 */
export const defaultSegmentName = (index: number): string => `Segment #${index + 1}`;

/**
 * isDefaultSegmentName tells whether a name was assigned by the auto-namer (so
 * a reorder may rewrite it) or is a user-customised label (which stays put).
 */
export const isDefaultSegmentName = (name: string): boolean => defaultNamePattern.test(name);

/**
 * partSuffixPattern matches the ` - Part N` a previous split appended, so
 * splitting a half again replaces that suffix instead of stacking a second one.
 */
const partSuffixPattern = / - Part [1-9]\d*$/;

/**
 * partName is one half's name: the base with ` - Part N` behind it, the base clipped so the whole
 * name holds at most `maxLength` code points. A clip never ends on a space.
 */
const partName = (base: string, part: number, maxLength: number): string => {
  const suffix = ` - Part ${part}`;
  const room = Math.max(0, maxLength - suffix.length);
  const characters = Array.from(base);
  const clipped = characters.length <= room ? base : characters.slice(0, room).join("").trimEnd();

  return `${clipped}${suffix}`;
};

/**
 * splitSegmentNames derives the two names a split's halves take from the name of
 * the segment being cut: `Climb` becomes `Climb - Part 1` and `Climb - Part 2`.
 * Without it a split leaves two identically-named rows, since the API copies the
 * name onto both halves verbatim. A name that already ends in ` - Part N` has that
 * suffix replaced rather than extended, so re-splitting a half never nests a second one.
 *
 * The halves take the two lowest part numbers `siblingNames` leave free, in order, so no two rows
 * of the chain share a name. The second half of an earlier split, cut beside its first half,
 * becomes `Climb - Part 2` and `Climb - Part 3`. The first half cut beside the second becomes
 * `Climb - Part 1` and `Climb - Part 3`: a sibling keeps the name it has, since renaming it would
 * be a second write to a segment nobody cut.
 *
 * Both names fit a `maxLength` that holds the suffix: the name is clipped, in code points as the
 * API counts them, to leave room for the suffix, so a segment whose name runs to the bound can
 * still be split. A bound shorter than the suffix leaves the suffix alone: the name is clipped to
 * nothing and each half is its ` - Part N` whole, past the bound.
 *
 * It applies to auto-named segments too: the renumber pass runs only on the delete
 * path and is never persisted, so nothing else would tell two `Segment #3` rows
 * apart.
 *
 * The wording is English regardless of the viewer's language, matching
 * {@link defaultSegmentName}'s `Segment #N`. A segment name is stored, shared, and
 * exported, so it cannot depend on who happened to create it; localising `Part`
 * while auto-names stay English would be the inconsistent half-step, and moving
 * both is its own change.
 *
 * @param name The name of the segment being cut.
 * @param siblingNames The names the chain's other segments carry. Left out, the halves are
 * `Part 1` and `Part 2`.
 * @param maxLength The most code points a segment name holds. Defaults to
 * {@link DISPLAY_NAME_MAX_LENGTH}, the bound the API holds a segment name to and the ceiling
 * `displayNameSchema` enforces.
 * @returns The first half's name, then the second half's.
 *
 * @example
 * ```ts
 * splitSegmentNames("Climb"); // ["Climb - Part 1", "Climb - Part 2"]
 * splitSegmentNames("Climb - Part 2", ["Climb - Part 1"]); // ["Climb - Part 2", "Climb - Part 3"]
 * ```
 */
export const splitSegmentNames = (
  name: string,
  siblingNames: readonly string[] = [],
  maxLength: number = DISPLAY_NAME_MAX_LENGTH,
): [string, string] => {
  const base = name.replace(partSuffixPattern, "");
  const taken = new Set(siblingNames);

  // Two free numbers always exist among the first `taken.size + 2`: each sibling holds one name.
  const free: string[] = [];
  for (let part = 1; free.length < 2 && part <= taken.size + 2; part += 1) {
    const candidate = partName(base, part, maxLength);
    if (!taken.has(candidate)) {
      free.push(candidate);
    }
  }

  return [free[0] ?? partName(base, 1, maxLength), free[1] ?? partName(base, 2, maxLength)];
};

/**
 * defaultSegmentGroupName derives the name proposed when a run of segments is grouped: the run
 * reads `First - Last`, which is what the user is looking at.
 *
 * The length rule is the whole reason this is a function. A group name is bound by the same 2–30
 * limit every other name is, and two real segment names joined by a separator pass it constantly:
 * "Col du Galibier" and "Refuge des Écrins" are 33 characters together. Composing blindly opens a
 * dialog with its confirm already disabled and an error under a field the user never touched, which
 * reads as the form being broken rather than as a suggestion that did not fit.
 *
 * So it degrades instead: the pair when the pair fits, otherwise the head segment alone, which is
 * bound by the same limit and so always does. A head longer than the limit can only come from a
 * caller passing something that is not a segment name, and is clipped rather than trusted.
 *
 * `maxLength` is a parameter rather than a constant because the limit is declared by the API schema
 * and enforced at the mutation boundary. Taking it in keeps one source of the number (the schema)
 * rather than a second copy of 30 down here that would drift the first time the API widened the
 * field.
 *
 * Lengths are counted, and a head clipped, in code points, which is how the schema's `maxLength`
 * counts them: an emoji in a segment name is one character to the API and two UTF-16 units to
 * `.length`, and clipping at a unit could split it in half.
 */
export const defaultSegmentGroupName = (first: string, last: string, maxLength: number): string => {
  const head = first.trim();
  const tail = last.trim();

  if (head === "") {
    return "";
  }

  const paired = tail === "" || tail === head ? head : `${head} - ${tail}`;
  if (Array.from(paired).length <= maxLength) {
    return paired;
  }

  const headCharacters = Array.from(head);

  return headCharacters.length <= maxLength
    ? head
    : headCharacters.slice(0, maxLength).join("").trimEnd();
};

/**
 * SegmentLike is the slice of a segment the renumberer reads: the persisted segment type carries
 * more, but only `id` and `name` participate here.
 */
export interface SegmentLike {
  id: string;
  name: string;
}

/**
 * renumberDefaultSegments walks the segments in order and rewrites any default-named entry so its
 * number matches its 1-based position. Segments whose names don't match the default pattern are
 * left untouched, so a user's "Golden Ridge" survives a reorder while a sibling "Segment #4"
 * becomes "Segment #2" when it moves up. The function is pure: callers feed in the desired order
 * and apply the returned list themselves.
 */
export const renumberDefaultSegments = <T extends SegmentLike>(segments: readonly T[]): T[] =>
  segments.map((segment, index) =>
    isDefaultSegmentName(segment.name) ? { ...segment, name: defaultSegmentName(index) } : segment,
  );
