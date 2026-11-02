/**
 * Deciding which place names under the distance axis are drawn.
 *
 * Every dividing waypoint gets a label, positioned at the meter it names. On an itinerary with
 * a handful of places that is the whole design; on one with seventeen it is a row of names lying
 * on top of each other, which states nothing at all.
 *
 * So the labels are laid out in full and then thinned, rather than laid out differently. Their
 * positions carry the meaning (a name sits under the meter it belongs to), and every alternative
 * that fits more of them (staggering rows, rotating the text, elbowing neighbours aside) breaks
 * exactly that. Dropping the crowded ones keeps every remaining label truthful.
 *
 * Nothing is lost by dropping one. Each place is also a pin on the curve, carrying its own name,
 * and the pins are what a reader hovers and what a screen reader walks: the axis row is the
 * second statement of the same set, and the second statement is the one that can afford to thin.
 */

/** One laid-out label, in whatever unit the caller measured. */
export interface AxisLabelBox {
  readonly key: string;
  readonly left: number;
  readonly right: number;
}

/**
 * The clear space a kept label insists on, in the same unit as the boxes.
 *
 * Not zero: two labels a hair apart are legible as glyphs and unreadable as a row, because the
 * eye cannot tell which distance belongs to which name.
 */
const LABEL_GUTTER = 8;

/**
 * cullCrowdedLabels answers which labels to leave undrawn.
 *
 * The ends are kept whatever happens. They are the itinerary's own two extremities, they are
 * where a reader looks first, and a chart that dropped its finish to fit a col in the middle
 * would have thinned the wrong thing. Everything between them is greedy left to right: a label
 * is kept when it clears the last kept one AND clears the finish, so the walk cannot paint
 * itself into a collision at the far end.
 *
 * Boxes arrive in itinerary order, which is what makes "first" the start and "last" the finish
 * on a loop where both sit on the same meter: `resolveWaypoints` breaks that tie on the
 * authored order for this reason.
 *
 * @param boxes The laid-out labels, in itinerary order.
 * @param gutter The clear space a kept label keeps from its neighbours, in the boxes' unit.
 * @default gutter 8
 * @returns The keys of the labels to leave undrawn.
 */
export const cullCrowdedLabels = (
  boxes: readonly AxisLabelBox[],
  gutter: number = LABEL_GUTTER,
): ReadonlySet<string> => {
  const hidden = new Set<string>();
  if (boxes.length < 3) {
    return hidden;
  }

  const first = boxes[0];
  const last = boxes[boxes.length - 1];
  if (first === undefined || last === undefined) {
    return hidden;
  }

  let keptRight = first.right;

  for (let index = 1; index < boxes.length - 1; index += 1) {
    const box = boxes[index];
    if (box === undefined) {
      continue;
    }

    if (box.left >= keptRight + gutter && box.right + gutter <= last.left) {
      keptRight = box.right;
      continue;
    }

    hidden.add(box.key);
  }

  return hidden;
};
