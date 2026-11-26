/**
 * How a panel the controls open is laid out over a map, as the hosted embed lays out its own: the
 * layers, points-of-interest and preferences panels alike.
 */
import { elementsLayout } from "./layout.gen.js";

/** Where a panel stands over its map, in logical pixels. */
export interface PanelFrame {
  /** The map's width. */
  readonly mapWidth: number;
  /** The map's height. */
  readonly mapHeight: number;
  /** The distance from the map's top edge to the panel's, which follows the controls it opens beside. */
  readonly topInset: number;
}

/** A panel's layout. */
export interface PanelLayout {
  /** The panel's width, or `null` where it fills the width its corner leaves. */
  readonly width: number | null;
  /** Whether the panel fills the width its corner leaves, as it does on a narrow map. */
  readonly fill: boolean;
  /** The greatest height the panel grows to before its body scrolls under its title. */
  readonly maxHeight: number;
  /** The height of a layer card's picture. */
  readonly pictureHeight: number;
}

/**
 * panelLayout answers how a panel the controls open is laid out: 340 wide, or filling the width
 * its corner leaves on a map no wider than 576; its height capped at the map's less its top inset,
 * and on that narrow map less 16 more, the room the embed keeps under it there, never below 0; and
 * a layer card's picture 52 tall, 40 on the narrow map. Every measure is `layout` of the contract's
 * tokens table.
 *
 * @param frame The map's size and the panel's top inset.
 * @returns The panel's layout.
 */
export const panelLayout = ({ mapHeight, mapWidth, topInset }: PanelFrame): PanelLayout => {
  const narrow = mapWidth <= elementsLayout["panel-narrow-map-width"];
  const bottom = narrow ? elementsLayout["panel-narrow-bottom-inset"] : 0;

  return {
    fill: narrow,
    maxHeight: Math.max(0, mapHeight - topInset - bottom),
    pictureHeight: narrow
      ? elementsLayout["panel-picture-height-narrow"]
      : elementsLayout["panel-picture-height"],
    width: narrow ? null : elementsLayout["panel-width"],
  };
};
