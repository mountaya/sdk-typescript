/**
 * The geometry slots a map draws from data: a preview of an itinerary being planned, a
 * highlight of what a search picked, and an emphasis of the leg a reader points at.
 *
 * Each holds one geometry in a colour, apart from the others, so writing one never clears
 * another: a hover lighting a leg leaves the search result lit. What each slot holds is a reducer
 * over the writes a caller makes ({@link geometrySlotsAfter}), and what it draws is a descriptor of
 * its own ({@link geometrySlotLayers}), so a map and a second language read the same rules.
 */

import type { Geometry } from "geojson";
import type { AddLayerObject } from "maplibre-gl";

import { MountayaElementsError } from "../../errors/rules/errors.js";
import { printValue } from "../../errors/rules/print.js";
import { LayerRank } from "../../layers/rules/order.js";
import type { MapPaint } from "../../style/rules/paint.js";
import { geoJsonLayers } from "./geoJsonSlot.js";

/**
 * GeometrySlot names one of the geometry slots a map draws from data: `"preview"`, the itinerary
 * being planned; `"highlight"`, the feature a reader chose; `"emphasis"`, the leg a reader points
 * at. Each holds one geometry in a colour of its own, apart from the other two.
 */
export type GeometrySlot = "emphasis" | "highlight" | "preview";

/** The slots, in the order a refusal names them. */
const GEOMETRY_SLOTS: readonly GeometrySlot[] = ["preview", "highlight", "emphasis"];

/**
 * readGeometrySlot reads the slot a caller names.
 *
 * @param slot The slot as the caller wrote it.
 * @param operation The call it was handed to, which a refusal names first.
 * @returns The slot.
 * @throws {MountayaElementsError} When `slot` is none of `"preview"`, `"highlight"` and
 *   `"emphasis"`.
 */
export const readGeometrySlot = (slot: unknown, operation: string): GeometrySlot => {
  const found = GEOMETRY_SLOTS.find((known) => known === slot);
  if (found === undefined) {
    throw new MountayaElementsError(
      `${operation}: slot is ${printValue(slot)}; pass "preview", "highlight" or "emphasis".`,
    );
  }

  return found;
};

/**
 * Each slot's source, the band it draws at and the colour it draws in where a call names none.
 *
 * The highlight is what the user is doing, a result picked from a list, so it draws at the chrome
 * band above every content band. The preview and the emphasis draw over the itinerary lines they
 * accompany, in a band of their own just above them, so the order the calls arrive in never stacks
 * one under the route it lights.
 */
const geometrySlots: Readonly<
  Record<
    GeometrySlot,
    { readonly color: string; readonly rank: LayerRank; readonly sourceId: string }
  >
> = {
  emphasis: { color: "#e9501e", rank: LayerRank.ITINERARY_FOCUS, sourceId: "mountaya-emphasis" },
  highlight: { color: "#f59f00", rank: LayerRank.CHROME, sourceId: "mountaya-highlight" },
  preview: { color: "#2b8a3e", rank: LayerRank.ITINERARY_FOCUS, sourceId: "mountaya-preview" },
};

/**
 * geometrySlotLayers answers what a slot draws its geometry with: the itinerary's cased line in
 * the map's paint and in the slot's colour, from a source of its own, at the slot's band, the
 * highlight alone adding a circle drawn only for a point, since a picked place is a point.
 *
 * @param slot The slot drawn.
 * @param color The colour it draws in.
 * @param paint The map's resolved paint.
 * @returns The slot's source id, its band and its layers, in the order they stack.
 */
export const geometrySlotLayers = (
  slot: GeometrySlot,
  color: string,
  paint: MapPaint,
): { readonly layers: AddLayerObject[]; readonly rank: LayerRank; readonly sourceId: string } => {
  const { rank, sourceId } = geometrySlots[slot];

  return { layers: geoJsonLayers(sourceId, color, paint, slot === "highlight"), rank, sourceId };
};

/** SlotGeometry is what one slot holds: its geometry, null where it draws none, and its colour. */
interface SlotGeometry {
  readonly color: string;
  readonly geometry: Geometry | null;
}

/** HeldGeometrySlots is what the slots hold. */
export type HeldGeometrySlots = Readonly<Record<GeometrySlot, SlotGeometry>>;

/** The slots as a map starts: each drawing nothing, in its own colour. */
export const emptyGeometrySlots: HeldGeometrySlots = {
  emphasis: { color: geometrySlots.emphasis.color, geometry: null },
  highlight: { color: geometrySlots.highlight.color, geometry: null },
  preview: { color: geometrySlots.preview.color, geometry: null },
};

/**
 * GeometrySlotWrite is one write a caller makes of a slot: a `set`, which states the geometry, null
 * to draw none, and the colour where it names one; an `edit`, which states either or both and
 * keeps the other; or a `clear`.
 */
export type GeometrySlotWrite =
  | {
      readonly change: "set";
      readonly color?: string | undefined;
      readonly geometry: Geometry | null;
      readonly slot: GeometrySlot;
    }
  | {
      readonly change: "edit";
      readonly color?: string | undefined;
      readonly geometry?: Geometry | null | undefined;
      readonly slot: GeometrySlot;
    }
  | { readonly change: "clear"; readonly slot: GeometrySlot };

/** slotAfter answers what one slot holds after a write of it. */
const slotAfter = (before: SlotGeometry, write: GeometrySlotWrite): SlotGeometry => {
  const own = geometrySlots[write.slot].color;
  if (write.change === "clear") {
    return { color: own, geometry: null };
  }

  if (write.change === "set") {
    return { color: write.color ?? own, geometry: write.geometry };
  }

  return {
    color: write.color ?? before.color,
    geometry: write.geometry === undefined ? before.geometry : write.geometry,
  };
};

/**
 * geometrySlotsAfter answers what the slots hold after one write, which touches its own slot
 * alone. A set takes the geometry and the colour it states, the slot's own where it names none;
 * an edit keeps the geometry or the colour it does not state; a clear draws nothing and gives the
 * slot back its own colour.
 *
 * @param held What the slots hold before the write.
 * @param write The write.
 * @returns What they hold after it.
 */
export const geometrySlotsAfter = (
  held: HeldGeometrySlots,
  write: GeometrySlotWrite,
): HeldGeometrySlots => ({ ...held, [write.slot]: slotAfter(held[write.slot], write) });
