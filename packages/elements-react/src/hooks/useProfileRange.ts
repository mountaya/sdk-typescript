import { useCallback, useMemo, useState } from "react";

import { clampRange, type ProfileRange } from "@mountaya/elements/profile";

/** The window {@link useProfileRange} holds, controlled or not, and where it reports. */
export interface UseProfileRangeOptions {
  /**
   * The window in force.
   *
   * Omit for an uncontrolled one the element moves itself. `null` is a controlled whole itinerary:
   * the value a controlled caller writes to zoom out without having to know how long the
   * itinerary is.
   */
  readonly range?: ProfileRange | null | undefined;
  /** Where an uncontrolled window starts. Omitted, it starts as the whole itinerary. */
  readonly defaultRange?: ProfileRange | undefined;
  readonly totalDistance: number;
  /** Reported after every change, controlled or not. Additive: it does not suppress the drag. */
  readonly onRangeChange?: ((next: ProfileRange) => void) | undefined;
}

/**
 * What {@link useProfileRange} answers: the window to draw, clamped, and the setter a drag
 * moves it through.
 */
export interface UseProfileRangeResult {
  readonly range: ProfileRange;
  readonly setRange: (next: ProfileRange) => void;
}

/**
 * useProfileRange holds the stretch of itinerary a chart is drawn over.
 *
 * Controlled and uncontrolled through one hook, because a window is a value a caller either
 * owns or does not, and two hooks would be two places for the clamping to disagree.
 *
 * **Every value passes `clampRange` on the way in and on the way out.** A controlled caller
 * therefore cannot hold a window the element would not draw (a zero-width one divides by zero
 * in every projection downstream and renders an empty chart with nothing to explain it), and
 * what `onRangeChange` reports is exactly what was drawn, so writing it straight back into
 * state is a fixed point rather than a loop.
 *
 * `onRangeChange` is `on<Noun>Change`, which reports; it is not one of the `on*` handlers that
 * suppress a default. Supplying it does not stop the element moving its own window, because a
 * caller who wants that says so by controlling `range`.
 */
export const useProfileRange = ({
  range,
  defaultRange,
  totalDistance,
  onRangeChange,
}: UseProfileRangeOptions): UseProfileRangeResult => {
  const whole = useMemo<ProfileRange>(() => ({ from: 0, to: totalDistance }), [totalDistance]);
  const [uncontrolled, setUncontrolled] = useState<ProfileRange | null>(defaultRange ?? null);

  // `undefined` is uncontrolled and `null` is a controlled whole itinerary, so the two cannot be
  // collapsed: `range ?? internal` would make an explicit null read as "not controlled".
  const controlled = range !== undefined;
  const requested = controlled ? (range ?? whole) : (uncontrolled ?? whole);

  // Keyed on the two ends, never on the object that states them: a controlled caller that writes
  // `range={{ from, to }}` inline hands over a new object at every render, and what a chart
  // memoizes on the answer would be rebuilt by a render that changed nothing.
  const { from, to } = requested;
  const resolved = useMemo(
    () => clampRange({ from, to }, totalDistance),
    [from, to, totalDistance],
  );

  const setRange = useCallback(
    (next: ProfileRange) => {
      const clamped = clampRange(next, totalDistance);
      if (!controlled) {
        setUncontrolled(clamped);
      }

      onRangeChange?.(clamped);
    },
    [controlled, onRangeChange, totalDistance],
  );

  return { range: resolved, setRange };
};
