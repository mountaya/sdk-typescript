/**
 * The refusals of access that stand on a map, and what ends each.
 *
 * A refusal of access is product state a host shows as a notice, and a notice raised has to come
 * down. So a refusal stands for the request that was refused until the same request is answered:
 * a source's refusal until a tile of that source loads, and a refusal that names no source (a
 * style, a sprite, the layers manifest, each requested once per style) until the next style
 * loads. A source that leaves the style can never load a tile again, so it takes its refusal with
 * it, which the next answer finds.
 *
 * One tile sent with a session token that had just expired is answered by the next tile sent with
 * the fresh one, while an agreement that does not include what a source draws keeps that source
 * refused however many tiles load beside it. Every surface that keeps a standing refusal reads it
 * here, so a map and a map client over it never disagree about whether one stands.
 */

/**
 * StandingRefusals are the refusals of access that stand, each by the id of the source it came
 * from, and null for one that names no source.
 */
export type StandingRefusals = ReadonlySet<string | null>;

/** AccessAnswer is what a map hears that a refusal of access stands or ends on. */
export type AccessAnswer =
  | {
      /** A request was refused access. */
      readonly kind: "refused";
      /** The source whose tile was refused, or null for a request that names none. */
      readonly source: string | null;
    }
  | {
      /** A tile of a source loaded. */
      readonly kind: "tile";
      /** The source the tile belongs to. */
      readonly source: string;
    }
  | {
      /** A style loaded. */
      readonly kind: "style";
    };

/**
 * accessStandingAfter answers the refusals that stand once a map hears one more answer, and
 * whether that answer ended the last of them, which is what is told.
 *
 * A refusal adds its source, or null, to those standing. A tile that loads ends its source's
 * refusal, and a style that loads ends the one that names no source, and each answer also ends the
 * refusal of every source the style no longer holds. An answer while nothing stands ends nothing,
 * so the end is told once, and again only after a later refusal has ended in turn.
 *
 * @param standing The refusals that stand before the answer.
 * @param answer What the map heard.
 * @param holdsSource Whether the style holds a source, by its id, as the answer arrives.
 * @returns The refusals that stand after the answer, and whether it ended the last of them.
 */
export const accessStandingAfter = (
  standing: StandingRefusals,
  answer: AccessAnswer,
  holdsSource: (id: string) => boolean,
): { readonly restored: boolean; readonly standing: StandingRefusals } => {
  if (answer.kind === "refused") {
    return { restored: false, standing: new Set(standing).add(answer.source) };
  }

  if (standing.size === 0) {
    return { restored: false, standing };
  }

  const answered = answer.kind === "tile" ? answer.source : null;
  const left = new Set(
    [...standing].filter((id) => id !== answered && (id === null || holdsSource(id))),
  );

  return { restored: left.size === 0, standing: left };
};
