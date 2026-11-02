import { type ReactNode, useLayoutEffect } from "react";

/**
 * The probe that sees the commit between a prop change and an engine's configure.
 *
 * A binding holds one engine for a surface's life and configures it in a passive effect, since
 * a render must write to nothing. So the render that carries new props still reads the snapshot
 * the engine holds for the previous ones, and what that render shows is the binding's to guard:
 * the previous target's link, the previous itinerary's cover, the previous zone's fields. No
 * query after the render sees that commit. By then the effect has run and the engine has
 * answered for the new props.
 *
 * A layout effect does see it: it runs once the commit's DOM is written and before the commit's
 * passive effects. {@link recordCommits} hands a suite a probe that reads a frame there.
 */

/** A recorder of the commits a caller's render produces, as {@link recordCommits} builds it. */
interface CommitRecorder<TFrame, TProps> {
  /**
   * Every frame read since the recorder was built, in commit order. A case empties it
   * (`frames.length = 0`) before the render whose commit it asserts on.
   */
  readonly frames: TFrame[];
  /**
   * The probe: an element of it reads one frame in each commit that renders it.
   *
   * Mounted as an element the CALLER builds (a child, a slot, a description), it is rendered
   * again by a caller's render alone. A render the engine's own change causes hands the subject
   * the same element, React skips it, and nothing is recorded: the frames are the commits that
   * carried props.
   */
  readonly Probe: (props: TProps) => ReactNode;
}

/**
 * recordCommits builds a probe that reads one frame per commit, before the commit's effects.
 *
 * @param read - Reads what the commit shows: the document, or the props the probe was handed.
 *   It runs in a layout effect, so the DOM it queries is the commit's own.
 * @returns The probe and the frames it has read.
 */
export const recordCommits = <TFrame, TProps extends object = Record<string, never>>(
  read: (props: TProps) => TFrame,
): CommitRecorder<TFrame, TProps> => {
  const frames: TFrame[] = [];

  const Probe = (props: TProps): ReactNode => {
    useLayoutEffect(() => {
      frames.push(read(props));
    });

    return null;
  };

  return { frames, Probe };
};
