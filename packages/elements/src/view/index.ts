/**
 * `@mountaya/elements/view`: the map client of a host that shows a map and never edits one.
 *
 * `MapLibreViewClient` is the `MapClient` of `@mountaya/elements/map-client` over a
 * `MountayaMap`: it draws an itinerary and the tile layers, moves the camera, answers the
 * queries a tool asks of a map and drives a recording through a `VideoSeam`, and it refuses an
 * edit. A studio's viewer, an embed and a fly-through are such hosts.
 *
 * **An entry of its own, because of what it leaves out.** `@mountaya/elements/editor` publishes
 * the same client with its edit engines built in, and that entry loads `terra-draw`, its MapLibre
 * adapter and `@maplibre/maplibre-gl-directions` as it is imported. This one loads none of them,
 * in a bundle, on a server or in a test runner alike, and it carries no video encoder:
 * `@mountaya/elements/video` holds the recorder a host hands the client as its `video`. The
 * client draws, so this entry brings `maplibre-gl`, as the package root does.
 *
 * `./video` publishes the same class beside the flight that drives it, so a fly-through takes
 * both from one entry.
 */

export { type MapLibreClientOptions, MapLibreViewClient } from "./engines/viewClient.js";
