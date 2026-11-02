import type { CSSProperties } from "react";

import type { ElementStyle } from "./elementStyle.js";

/**
 * The size of a map container nobody sized: it fills its parent. One object, so a container
 * left unsized is handed the same style at every render.
 */
const fillStyle: CSSProperties = { height: "100%", width: "100%" };

/**
 * mapContainerStyle answers the inline style of the element a map attaches its canvas to.
 *
 * The one rule `<MapView>`, `<EditorMapView>` and `<ViewerMapView>` size their container by. A
 * MapLibre mount point with no height is a map that renders nothing, so a container nobody sized
 * fills its parent. A class or a style is the caller sizing it, and an inline fill would outrank
 * every rule the class carries. A string that names no class sizes nothing:
 * `className={tall ? "map-tall" : ""}` is a container with no class on its second branch, and
 * one left without the fill has no height.
 *
 * @param className The class the caller gave the container, if any.
 * @param style The style the caller gave the container, if any.
 * @returns `style` as given, which replaces the fill and is never merged with it. With no
 *   `style`: nothing for a `className` that names a class, and
 *   `{ height: "100%", width: "100%" }` for one that is absent, empty or blank.
 */
export const mapContainerStyle = (
  className: string | undefined,
  style: ElementStyle | undefined,
): ElementStyle | undefined => {
  if (style !== undefined) {
    return style;
  }

  return className !== undefined && className.trim() !== "" ? undefined : fillStyle;
};
