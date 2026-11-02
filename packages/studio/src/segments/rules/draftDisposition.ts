/**
 * DraftChangeDisposition is what an editing surface does with one change its map reports to a
 * draft (a segment's vias, a zone's shape, a waypoint's placement).
 *
 * - `drop`: nothing is recorded, previewed or sent to a collaborator.
 * - `preview`: the change is shown (a live profile, a collaborator's ghost) and never recorded.
 * - `record`: the change is recorded, by its phase where the family has one, and shown.
 */
export type DraftChangeDisposition = "drop" | "preview" | "record";

/**
 * draftChangeDisposition decides what an editing surface does with one change its map reports,
 * from whether the co-pilot is driving and whether the change is programmatic.
 *
 * | `agentDriving` | `programmatic` | disposition |
 * | --- | --- | --- |
 * | false | false | `record` |
 * | false | true | `preview` |
 * | true | false | `drop` |
 * | true | true | `preview` |
 *
 * A programmatic change is the echo of a write the store already holds (an undo, a redo, an
 * applied draft, the agent's own proposal), so recording it would loop it back into the history.
 * A person's change while the co-pilot drives would move the agent's in-flight edit. A family whose
 * map reports no origin passes `programmatic: false`.
 *
 * @example
 * ```ts
 * draftChangeDisposition({ agentDriving: true, programmatic: false }); // "drop"
 * ```
 */
export const draftChangeDisposition = (change: {
  /** Whether the co-pilot is running a turn that drives the studio. */
  readonly agentDriving: boolean;
  /** Whether the change is the echo of a programmatic write rather than a person's gesture. */
  readonly programmatic: boolean;
}): DraftChangeDisposition => {
  if (change.programmatic) {
    return "preview";
  }

  return change.agentDriving ? "drop" : "record";
};
