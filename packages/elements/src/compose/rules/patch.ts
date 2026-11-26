/**
 * How a patch is read before it is merged onto what a map holds.
 *
 * An `edit` takes a partial and keeps whatever the partial does not name. A member written as
 * `undefined` names nothing: it is what a caller forwards when it may not have a value
 * (`{ color: props.color }`), and a spread of the patch as written would put that `undefined`
 * over the member held, pinning a marker nowhere or sending a query without its range. So a
 * patch is read through {@link statedMembers} first, and a member is cleared by the value its
 * own type gives for that.
 *
 * An edit of a layer is read the same way, its paint and its layout each member by member
 * ({@link statedLayerPatch}), and a property it clears takes `null`, which MapLibre reads as its
 * default.
 */

import type { AllLayoutProperties, AllPaintProperties } from "maplibre-gl";

import { MountayaElementsError } from "../../errors/rules/errors.js";
import { printValue } from "../../errors/rules/print.js";

/**
 * statedMembers answers the members of a patch that state a value.
 *
 * A member written as `undefined` is left out, so the answer spread over what is held overwrites
 * nothing with it. Every other value is kept as written, `null`, `false`, `0` and the empty
 * string included: each is a value a member's type may give a meaning of its own.
 *
 * @param patch The patch as the caller wrote it. Its own members alone are read.
 * @returns A new object holding each own member of `patch` whose value is not `undefined`.
 */
export const statedMembers = <T extends object>(patch: T): Partial<T> => {
  const stated: Partial<T> = {};
  for (const key in patch) {
    if (Object.hasOwn(patch, key) && patch[key] !== undefined) {
      stated[key] = patch[key];
    }
  }

  return stated;
};

/**
 * LayerPatch is an edit of one layer: the paint properties and the layout properties it changes,
 * by the names and the values MapLibre gives them.
 *
 * A property stated as `undefined` names nothing, and the layer keeps the value it holds. One
 * stated as `null` goes back to MapLibre's default for it. `false`, `0` and the empty string are
 * values like any other. A layer is shown or hidden with `MountayaMap.setLayerVisibility`, which
 * the map keeps across a base-map switch, so the layout's `visibility` is no member of an edit.
 */
export interface LayerPatch {
  /** The layout properties the edit changes, `visibility` apart. */
  readonly layout?:
    | {
        readonly [K in Exclude<keyof AllLayoutProperties, "visibility">]?:
          | AllLayoutProperties[K]
          | null
          | undefined;
      }
    | undefined;
  /** The paint properties the edit changes. */
  readonly paint?:
    | {
        readonly [K in keyof AllPaintProperties]?: AllPaintProperties[K] | null | undefined;
      }
    | undefined;
}

/**
 * StatedLayerPatch is an edit of one layer as {@link statedLayerPatch} reads it: the paint and the
 * layout members it states, each a value or `null`.
 */
export interface StatedLayerPatch {
  readonly layout: NonNullable<LayerPatch["layout"]>;
  readonly paint: NonNullable<LayerPatch["paint"]>;
}

/**
 * statedLayerPatch reads an edit of a layer: the members its paint and its layout state, each
 * read through {@link statedMembers}.
 *
 * @param patch The edit as the caller wrote it.
 * @param operation The call it was handed to, which a refusal names first.
 * @returns The members it states.
 * @throws {MountayaElementsError} When its layout states a `visibility`, which the map holds as
 *   its own and the edit would write past.
 */
export const statedLayerPatch = (patch: LayerPatch, operation: string): StatedLayerPatch => {
  const layout = statedMembers(patch.layout ?? {});
  // Read as written, since the type leaves the member out and a caller in JavaScript need not.
  const visibility: unknown = Reflect.get(layout, "visibility");
  if (visibility !== undefined) {
    throw new MountayaElementsError(
      `${operation}: layout.visibility is ${printValue(visibility)}; show or hide a layer with ` +
        "setLayerVisibility, which the map keeps across a base-map switch.",
    );
  }

  return { layout, paint: statedMembers(patch.paint ?? {}) };
};

/**
 * layerPatchesMerged answers the edit two edits of one layer make, made in turn: each member the
 * later states replaces the one the earlier states, and every other member of either stands.
 *
 * @param earlier The edit made first.
 * @param later The edit made after it.
 * @returns The two as one edit.
 */
export const layerPatchesMerged = (
  earlier: StatedLayerPatch,
  later: StatedLayerPatch,
): StatedLayerPatch => ({
  layout: { ...earlier.layout, ...later.layout },
  paint: { ...earlier.paint, ...later.paint },
});

/**
 * patchedProperties lists the properties a paint or a layout of an edit states. `Object.keys`
 * answers `string[]` for any object, and these are the keys of an object typed by MapLibre's own
 * property names.
 */
export const patchedProperties = <T extends object>(members: T): (keyof T & string)[] =>
  Object.keys(members) as (keyof T & string)[];
