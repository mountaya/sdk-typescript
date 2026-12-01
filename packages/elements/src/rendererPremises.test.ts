import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

import { describe, expect, it } from "vite-plus/test";

import { MAP_ZOOM_DEFAULT_CEILING, MAP_ZOOM_FLOOR } from "./compose/rules/viewOptions.js";

/**
 * What this package assumes of the renderer it brings, held against the renderer installed.
 *
 * `maplibre-gl` is a ranged peer, so the release a consumer installs is one this repository may
 * never have run. Each rule named below rests on a fact of MapLibre's that no type states and no
 * test of ours exercises, since a suite with no WebGL context never builds a real map. The fact
 * is read off the installed package, so a release that changes it fails this suite on the
 * upgrade, where the rule that rests on it would otherwise fail in a consumer's browser with
 * nothing thrown.
 *
 * A failure here is a change in MapLibre, never a defect in the assertion's subject. Read the
 * comment above the assertion: it names the rule to revisit.
 */

/** Where the installed renderer is, found through its manifest, which its `exports` publish. */
const RENDERER = dirname(createRequire(import.meta.url).resolve("maplibre-gl/package.json"));

/** Reads one file of the installed renderer, by its path inside the package. */
const rendererFile = (path: string): string => readFileSync(join(RENDERER, path), "utf8");

describe("the renderer this package brings", () => {
  it("positions the map's canvas absolutely, in its own stylesheet", () => {
    // `warnOnMissingStylesheet` (compose/rules/developmentWarnings.ts) reads one fact to tell a
    // page with the stylesheet from one without: the canvas is placed absolutely. A release
    // that places it another way makes the probe warn on every page with the sheet loaded.
    const rules = rendererFile("dist/maplibre-gl.css").match(/\.maplibregl-canvas\{[^}]*\}/g);

    expect(rules?.some((rule) => /[{;]position:absolute[;}]/.test(rule))).toBe(true);
  });

  it("hands a request's `credentials` to fetch as the transform wrote it", () => {
    // `createTransformRequest` (auth/rules/transformRequest.ts) states `credentials: "omit"` on
    // a request it claims without the cookie flag. MapLibre's type names `"same-origin"` and
    // `"include"` alone, and the value reaches `fetch` only because MapLibre forwards the member
    // unread. A release that validates it, or maps it, sends the page's cookies beside a
    // publishable key again where the tile base is the page's own origin.
    const ajax = rendererFile("src/util/ajax.ts");

    expect(ajax).toMatch(
      /new Request\(requestParameters\.url, \{[^}]*\bcredentials: requestParameters\.credentials,/,
    );
  });

  it("builds a map with the zoom window this package reads a first window against", () => {
    // `readZoomLimits` (compose/rules/viewOptions.ts) refuses a floor under `MAP_ZOOM_FLOOR` in
    // words of its own, since MapLibre's `setMinZoom` throws under its lowest zoom, and a map
    // given no window is read as holding `MAP_ZOOM_FLOOR` to `MAP_ZOOM_DEFAULT_CEILING`. Both
    // mirror constants MapLibre keeps to itself. A release that moves either one makes the rule
    // refuse a window MapLibre takes, or pass one it throws on.
    const map = rendererFile("src/ui/map.ts");

    expect(map).toContain(`const defaultMinZoom = ${MAP_ZOOM_FLOOR};`);
    expect(map).toContain(`const defaultMaxZoom = ${MAP_ZOOM_DEFAULT_CEILING};`);
    expect(map).toMatch(/\bminZoom: defaultMinZoom,\s*maxZoom: defaultMaxZoom,/);
  });

  it("reads a bearing and a pitch stated as `undefined` as absent, where `jumpTo` is handed one", () => {
    // The map's constructor (compose/engines/mountayaMap.ts) spreads a camera key only when it
    // holds one, since MapLibre merges its options over its defaults and keeps a key whose
    // value is `undefined`, which then reaches `jumpTo`. `jumpTo` leaves the view alone
    // for a bearing and a pitch that are `undefined`, so a key stated that way faces north and
    // looks straight down like a key left out. A release that drops either guard coerces
    // `+undefined` to NaN, and the spread is then what keeps the canvas from going blank.
    const camera = rendererFile("src/ui/camera.ts");

    expect(camera).toMatch(
      /const bearingChanged = options\.bearing !== undefined && getBearing\(view\) !== \+options\.bearing;/,
    );
    expect(camera).toMatch(/if \(bearingChanged\) view = setBearing\(view, \+options\.bearing\);/);
    expect(camera).toMatch(
      /const pitchChanged = options\.pitch !== undefined && getPitch\(view\) !== \+options\.pitch;/,
    );
    expect(camera).toMatch(/if \(pitchChanged\) view = setPitch\(view, \+options\.pitch\);/);
  });

  it("loads an image through fetch once its request states a header beyond `accept`", () => {
    // `createTransformRequest` (auth/rules/transformRequest.ts) states one header on a claimed
    // request of the page's own origin that would state none, since an image element reads no
    // `credentials: "omit"` and sends the page's cookies there. MapLibre takes the image element
    // only for a request whose every header is named `accept`, in lower case. A release that
    // reads the names another way, or takes the element whatever the headers, sends a page's
    // session beside a raster tile claimed under no credential.
    const imageRequest = rendererFile("src/util/image_request.ts");

    expect(imageRequest).toMatch(
      /\(!requestParameters\.headers \|\|\s*Object\.keys\(requestParameters\.headers\)\.reduce\(\(acc, item\) => acc && item === 'accept', true\)\)/,
    );
    expect(imageRequest).toMatch(
      /canUseHTMLImageElement \?\s*getImageUsingHtmlImage\(requestParameters, abortController\) :\s*makeRequest\(requestParameters, abortController\)/,
    );
  });

  it("suppresses the browser's context menu itself while a `contextmenu` listener stands", () => {
    // The map client's `onContextMenu` (editor/engines/client.ts) and the map's own
    // `contextmenu` event (compose/engines/mountayaMap.ts) call no `preventDefault`: a mark of
    // their own would read as another listener having taken the gesture, which is what
    // `event.defaultPrevented` says. The browser's menu stays closed only because MapLibre
    // prevents the DOM event while anything listens for `contextmenu`. The handler asks itself,
    // and a listener on the map answers because `listens` climbs the evented parents: the
    // handler's parent is the handler manager, and the manager's is the map. A release that
    // stops preventing the event, or breaks a link of that chain, opens the browser's menu over
    // the application's.
    const handler = rendererFile("src/ui/handler/map_event.ts");

    expect(handler).toMatch(/export class BlockableMapEventHandler extends Evented</);
    expect(handler).toMatch(
      /if \(this\.listens\('contextmenu'\)\) \{\s*e\.preventDefault\(\);\s*\}/,
    );
    expect(rendererFile("src/ui/handler/create_map_handlers.ts")).toMatch(
      /add\('blockableMapEvent', new BlockableMapEventHandler\(/,
    );
    expect(rendererFile("src/ui/handler_manager.ts")).toMatch(
      /if \(handler instanceof Evented\) handler\.setEventedParent\(this\);/,
    );
    expect(rendererFile("src/ui/map.ts")).toMatch(
      /this\._handlerManager = new HandlerManager\(\{[^}]*\}\)\.setEventedParent\(this\);/,
    );
    expect(rendererFile("src/util/evented.ts")).toMatch(
      /listens\(type: [^)]*\): boolean \{\s*return Boolean\([^;]*this\._eventedParent\?\.listens\(type\)/,
    );
  });

  it("follows its container itself, and fires `resize` once it has resized the canvas", () => {
    // The map views (elements-react's `useMapSurface`) observe no container of their own: the
    // renderer's observer resizes the canvas, on by default. `MapClient.onResize`
    // (editor/engines/viewClient.ts) is the renderer's `resize`, which the studio's embed frames a
    // fit by. A release that stops observing the container, or fires `resize` before the canvas
    // holds its size, leaves a map drawn at a stale size or a fit framed for one.
    const map = rendererFile("src/ui/map.ts");

    expect(map).toMatch(/\btrackResize: true,/);
    expect(map).toMatch(/this\._resizeObserver\.observe\(this\._container\);/);
    expect(map).toMatch(
      /this\._resizeInternal\(constrainView\);[\s\S]*?this\.fire\(new MapLibreEvent\('resize', eventData\)\);/,
    );
  });

  it("follows its container only under `trackResize`, sizing the canvas from the client box", () => {
    // `MapEventEngine.whenSettled` (compose/engines/events.ts) holds a wait while a resize is on
    // its way: it reads `_trackResize` for whether the renderer follows its container, compares
    // the canvas with the container's client size (an axis with no extent takes a default), and
    // dates the last resize by the container's content box, which the observer, observing with
    // its default box, watches. A release that renames the field, sizes the canvas from another
    // box or observes another box leaves every readiness wait settling early or parked. A floor
    // over the client size changes nothing, since `clientWidth` and `clientHeight` are whole pixels.
    const map = rendererFile("src/ui/map.ts");

    expect(map).toMatch(/this\._trackResize = resolvedOptions\.trackResize === true;/);
    expect(map).toMatch(
      /if \(this\._trackResize && !this\._removed\) \{\s*this\.resize\(entries\);/,
    );
    expect(map).toMatch(/width = (?:Math\.floor\()?this\._container\.clientWidth\)? \|\| 400;/);
    expect(map).toMatch(/height = (?:Math\.floor\()?this\._container\.clientHeight\)? \|\| 300;/);
    expect(map).toMatch(/this\._resizeObserver\.observe\(this\._container\);/);
  });

  it("fires `remove` as the last step of removing a map", () => {
    // `whenSettled` (compose/engines/events.ts) settles a wait on the renderer's `remove`, so a
    // wait over a map another owner removed, a client's over a destroyed `MountayaMap` included,
    // does not park on a renderer that never goes idle again. A release that stops firing it, or
    // fires it before the renderer is torn down, leaves those waits pending for good.
    const map = rendererFile("src/ui/map.ts");

    expect(map).toMatch(
      /this\._removed = true;\s*this\.fire\(new MapLibreEvent\('remove'\)\);\s*\}/,
    );
  });
});
