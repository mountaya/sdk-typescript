/**
 * A drawing of the contract's glyph table, as a map draws its watermark: shapes with solid or
 * linear-gradient fills, under one opacity and one drop shadow, in a view box.
 */

/** A colour stop of a linear gradient, at its offset from 0 to 1 along the gradient. */
interface ArtworkStop {
  readonly offset: number;
  readonly hex: string;
  /** The stop's opacity, 1 where the table states none. */
  readonly opacity?: number | undefined;
}

/** How a shape is filled: one colour, or a linear gradient between two points of the view box. */
type ArtworkFill =
  | { readonly hex: string; readonly linear?: undefined }
  | {
      readonly hex?: undefined;
      readonly linear: {
        readonly from: readonly [number, number];
        readonly to: readonly [number, number];
        readonly stops: readonly ArtworkStop[];
      };
    };

/** One shape of a drawing: its markup, which `parseGlyph` reads, and its fill. */
interface ArtworkShape {
  readonly markup: string;
  readonly fill: ArtworkFill;
}

/** A drawing of the contract's glyph table. */
export interface Artwork {
  /** `[x, y, width, height]`, as an SVG `viewBox` states it. */
  readonly viewBox: readonly [number, number, number, number];
  /** The opacity the whole drawing is drawn at. */
  readonly opacity: number;
  /** The drop shadow under the whole drawing. */
  readonly shadow: {
    readonly blur: number;
    readonly dx: number;
    readonly dy: number;
    readonly hex: string;
    readonly opacity: number;
  };
  readonly shapes: readonly ArtworkShape[];
}
