// oxlint-disable-next-line no-unused-vars -- named by a {@link} below, which an editor follows.
import type { VideoFlightEngine } from "../engines/videoFlight.js";
import type { RouteGeometry } from "./plan.js";

/**
 * What a route held when it was read: every vertex, every elevation and every jump, copied.
 *
 * A copy, because `RouteGeometry`'s arrays are the caller's own and stay writable: a track that
 * grows by a push is one object whose content moved, and only a copy can say so.
 */
export interface RouteContent {
  /** The elevations in order, none for a route that states none. */
  readonly elevations: readonly (number | undefined)[];
  /** The jumps in order, none for a route that states none. */
  readonly jumps: readonly (number | undefined)[];
  /** Each vertex's longitude then its latitude, in order: two values a vertex. */
  readonly line: readonly (number | undefined)[];
}

/**
 * routeContentOf copies what a route holds now, value for value: a vertex or a coordinate a
 * caller left out is kept as left out, so a route no flight can follow is still compared as it is.
 */
export const routeContentOf = (route: RouteGeometry): RouteContent => {
  const line: (number | undefined)[] = [];
  for (let index = 0; index < route.line.length; index += 1) {
    const vertex = route.line[index];
    line.push(vertex?.[0], vertex?.[1]);
  }

  return { elevations: [...(route.elevations ?? [])], jumps: [...(route.jumps ?? [])], line };
};

/**
 * holdsRouteContent answers whether a route still holds the content read off a route before:
 * every vertex, every elevation and every jump, in order, each compared with `Object.is`.
 *
 * By content and not by object identity, both ways. A caller can hand over a fresh but identical
 * route object (an effect running again, a late activity glyph arriving alongside it), and an
 * identity guard would read it as another route. And a caller can edit the object it handed over,
 * which an identity guard would read as the route it was.
 *
 * Every value is read, because two routes that share a vertex count, both ends and an elevation
 * count are still two routes: a dragged middle vertex, a loop edited away from its trailhead, new
 * elevations for one line. The jumps are read with them: they move no pose, and they move the
 * distance the elevation overlay reads at every frame past one. The walk ends at the first
 * difference.
 */
export const holdsRouteContent = (route: RouteGeometry, content: RouteContent): boolean => {
  const elevations = route.elevations ?? [];
  const jumps = route.jumps ?? [];
  if (
    route.line.length * 2 !== content.line.length ||
    elevations.length !== content.elevations.length ||
    jumps.length !== content.jumps.length
  ) {
    return false;
  }

  for (let index = 0; index < jumps.length; index += 1) {
    if (!Object.is(jumps[index], content.jumps[index])) {
      return false;
    }
  }

  for (let index = 0; index < route.line.length; index += 1) {
    const vertex = route.line[index];
    if (
      !Object.is(vertex?.[0], content.line[index * 2]) ||
      !Object.is(vertex?.[1], content.line[index * 2 + 1])
    ) {
      return false;
    }
  }

  for (let index = 0; index < elevations.length; index += 1) {
    if (!Object.is(elevations[index], content.elevations[index])) {
      return false;
    }
  }

  return true;
};

/**
 * sameRouteContent answers whether two routes hold the same content: every vertex, every
 * elevation and every jump, in order, by the rule {@link holdsRouteContent} states.
 *
 * It is the rule {@link VideoFlightEngine.setRoute} reads to tell a route handed over again from
 * another one, published so a host that keeps its own copy of the route decides the same way.
 *
 * @example
 * ```ts
 * import { sameRouteContent, type RouteGeometry } from "@mountaya/elements/camera";
 *
 * declare const held: RouteGeometry;
 * declare const handed: RouteGeometry;
 *
 * if (!sameRouteContent(held, handed)) {
 *   console.log("another route: its flights resolve again");
 * }
 * ```
 */
export const sameRouteContent = (a: RouteGeometry, b: RouteGeometry): boolean =>
  holdsRouteContent(a, routeContentOf(b));
