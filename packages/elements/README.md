# @mountaya/elements

Render Mountaya data on [MapLibre GL JS](https://maplibre.org/): the map, and the pure maths the
elements around it share. It never calls `fetch`: it reads through the client you hand it.

```bash
npm install @mountaya/elements maplibre-gl@6.20.0 @mountaya/client
```

`maplibre-gl` is named at the release `@mountaya/elements` builds its map worker from, so the
renderer and the worker agree. The peer range is `^6.10.0`, for an application that already
holds a renderer; the elements warn on the first map where the two differ.

A map needs a container with a size of its own, the stylesheet, and a client whose publishable
key carries the `tiles` scope, which reads the layers manifest and every tile, and the
`publishing` scope as well for `fit` alone, which reads the itinerary's geometry:

```html
<div id="map" style="height: 400px"></div>
```

```ts
import { Mountaya } from "@mountaya/client";
import { MountayaMap } from "@mountaya/elements";
import "@mountaya/elements/styles.css";

const client = new Mountaya({ credential: { publishableKey: "pk_…" } });
const map = new MountayaMap({ container: "map", client });

await map.setItinerary("itin_…", { fit: true }); // drawn, and framed
```

A container with no height draws nothing and throws nothing, and in development the map says so
on the console. For React, use
[`@mountaya/elements-react`](https://www.npmjs.com/package/@mountaya/elements-react).

The base map, the overlays and the enrichments come from the layers manifest, the Tile API's own
catalog (`client.tiles.getTileLayers`), by slug:

```ts
await map.setTerrainVariant("dark"); // the terrain's own dark rendition, apart from any UI theme
map.setOverlay("aspectslope"); // exclusive: replaces the overlay drawn before
map.addEnrichment("hillshade"); // additive: stacks, and lands underneath

// One layer of a drawn overlay, by its manifest id. The choice survives a base-map switch.
map.setLayerVisibility("poi_food", false);
```

`map.raw` is the MapLibre instance and the `maplibregl` export is the namespace, for anything the
façade does not wrap.

The map is one element, not the whole package: `@mountaya/elements/profile` reads an itinerary's
elevations with no canvas at all, and is published beside the map rather than behind it. The
package holds the client you hand it and lets it fetch, which is what lets the same rendering code
serve data you fetched, cached or rendered on a server.

## Drawing a specification you already hold

`setItinerary(id)` fetches. An application that reads through its own cache (a query
client, a store, a payload rendered on a server) holds the specification before the map
asks for it, and `setSpecification` draws it under a name of your choosing with no second
request:

```ts
// However you already read it. The map does not read it again.
const { data: specification } = await mountaya.tiles.getItinerarySpecification({ itinerary_id });
if (specification === undefined) {
  return;   // every envelope's `data` is optional: no body, nothing to draw
}

await map.setSpecification("itinerary", specification);
map.easeIntoZoomRange(specification);   // only when a user asked to see it: it moves the camera

map.removeSpecification("itinerary");
```

The name is yours and cannot collide with anything the façade draws: the slot above is
called `itinerary` and `setItinerary`'s own is untouched. Mounting the same name again
replaces what it held rather than stacking a second copy, so this is safe to call on every
render. `getSpecifications()` lists what is drawn, `clearSpecifications()` removes all of it.

**This is not `applySpecification` with extra steps.** The two things you would otherwise
write yourself are the two that are easy to miss. Every layer lands at its `LayerRank`, so
an overlay draws beneath the itinerary rather than over it whichever arrived first. And the
intent is remembered rather than only the layers, so `setTerrain` replays it, where a
specification applied directly is destroyed by the next base-map switch and never comes
back, silently, because nothing errors when a layer simply is not there any more.

`easeIntoZoomRange` is separate because it moves the camera, and a map following your own
camera should not be overruled by a layer arriving. Reach for it when a user switched
something on: a layer draws over a zoom window and renders **nothing** outside it (no error,
no empty tile), so an overlay mounted from too far out reads as a dead control rather than as a
zoom problem. The window is the layers' own, which `paintZoomRange` reads: a source's
`zoom_max` is only where its tiles stop being served, and the map overzooms past it, so the
points of interest served to 15 still paint at 18.

### An overlay you already hold keeps its slot

`setOverlay("aspectslope")` and `addEnrichment("hillshade")` read the `/v1/tile-layers` manifest
to resolve the slug. An application that already holds the manifest passes the resolved entry
instead, and nothing is fetched:

```ts
import { findOverlay } from "@mountaya/elements/layers";

const { data: layers } = await mountaya.tiles.getTileLayers();   // or your cache

const aspectSlope = findOverlay(layers, "aspectslope", "classic");
const hillshade = findOverlay(layers, "hillshade", "enrichment");

if (aspectSlope !== null) {
  await map.setOverlaySpecification(aspectSlope);    // exclusive, as setOverlay("aspectslope") is
}
if (hillshade !== null) {
  await map.addEnrichmentSpecification(hillshade);   // stacks, as addEnrichment does
}
```

`setSpecification` also draws bytes you hold and is the wrong tool for an overlay: it mounts
under a name of yours, beside the overlay slot rather than in it. What that costs is every
behaviour attached to the slot: `clearOverlay()` and `setOverlay(null)` stop clearing it, a
later overlay stacks instead of replacing it, and an enrichment mounted by name is invisible
to `removeEnrichment`, `getEnrichments` and `clearEnrichments`. These two keep all of it. The
slot is named from `overlay.slug`, so there is no slug to pass and no way for the two to
disagree.

### Finishing a mount, and keeping it finished

Layers you add yourself are not replayed across a base-map switch, because they draw from
sources this package did not create. `onMounted` is how the two are reconciled: it fires when
the slot's layers go live, and again every time a style swap replays them.

```ts
// The same options bag on setSpecification, setOverlaySpecification and
// addEnrichmentSpecification.
await map.setSpecification("aspectslope", specification, {
  onMounted: ({ layerIds }) => {
    for (const id of layerIds) {
      map.raw.setPaintProperty(id, "fill-opacity", 0.45);
    }
  },
});
```

The ids are the payload because you cannot spell them in advance: a manifest assigns them a
per-source prefix that is not stable. `onMounted` may return a promise, which is awaited, so
a swap resolves once the folds are back. Throwing at the call site rejects that `set`;
throwing during a replay is emitted on the map's `error` event instead, so one broken fold
cannot cost every other slot its own.

## Drawing your own layers into the same stack

`addLayer` puts a layer of yours at a Mountaya rank instead of on top of everything:

```ts
import { LayerRank } from "@mountaya/elements/layers";

map.addLayer({ id: "corridor", source: "my-src", type: "line" }, LayerRank.STREETVIEW_CORRIDOR);
map.editLayer("corridor", { paint: { "line-color": "#e64980", "line-opacity": 0.8 } });
map.removeLayer("corridor");
```

`map.raw.addLayer` also works, and appends above the itinerary, above the labels, above
everything. The reason to come through here is the **shared registry**. Anchoring reads the
ranks of the layers already placed and returns "on top" when it finds nothing ranked higher,
so a caller keeping its own registry orders correctly within its own set and wrongly against
this one. That renders as an itinerary drawn under its own overlay: a wrong-looking map, not an
error. Layers added here are also visible to `featuresAt` and to `setLayerVisibility`.

The source is yours, so the layer is **not replayed** across a style swap: re-add it once
the swap resolves. Adding an id that is already present re-ranks it rather than throwing,
which is what makes that re-add a single call. On a map whose style has loaded the layer is in
the style in the step of the call, whether or not that style's tiles have loaded. A layer added
before any style has loaded is placed as the first one loads, ahead of `styleload`, and
`removeLayer` withdraws it meanwhile.

`editLayer` merges an edit onto a layer's paint and layout in its place: a property the edit
states replaces the one the layer holds, one stated as `undefined` keeps it, and one stated as
`null` goes back to MapLibre's default. It edits a layer of yours and a layer of a drawing the map
makes, and throws `MountayaElementsNotFoundError` for an id the map places no layer under.

## Swapping the base style yourself

`setTerrain` covers the catalogue. `setStyle` covers everything else: your own cartography,
a third-party base map, or a catalogue style you need to amend as it arrives:

```ts
await map.setStyle("https://example.com/style.json", {
  transformStyle: (previous, next) => ({ ...next, sources: { ...next.sources, dem } }),
});
```

`transformStyle` is MapLibre's own hook. It runs after the style is
fetched and before it is committed, which is the only point at which a source can be added to
the style *document* rather than to the map on top of it. Injecting a DEM for 3D relief is
that case, and it cannot be done afterwards. Its `previous` is the style on the map as MapLibre
serializes it, less the one source the map marks a swap with. A hook that throws rejects the
call with what it threw, and the style on the map stays, with everything drawn on it.

Prefer this to `map.raw.setStyle`, which destroys every source and layer and leaves your
itinerary and overlays gone with nothing raised. This one announces the swap, waits for the
new style and replays what it drew.

A swap to the document already on the map resolves like any other. While a swap is fetching
its document the base map before it is still the one shown. A clear made then leaves it in the
same step. A slot set or added then, and a preview, a highlight or an emphasis set then, is
drawn on it at once when that base map reports loaded (`map.raw.isStyleLoaded()`), and waits
for the swap to end while its tiles are still loading. What is drawn is replayed onto the new
style as it lands. A terrain asked for after an earlier switch was given up on is the
one that stands: the map asks MapLibre for it again, which drops the document still on its way.

`map.events` is the map's `MapEvents`: MapLibre's own events, typed by their payload, and the
deferral the façade uses for its own work. `afterStyleLoad(fn)` runs `fn` at once when the map is
ready, and holds it until the new style lands while a swap is in flight. A second
`MapEventEngine` over the same map never learns of a swap the map announced, so work deferred on
it runs against the style being torn down.

## A layers picker, in any framework

A picker over the layers manifest follows the catalogue's rules rather than the caller's: a
classic overlay such as slope replaces the one drawn before it and a second press clears it,
while an enrichment such as hillshade stacks. `LayersSelectionEngine` holds those rules, reads
the manifest and drives the map's slots, and names no framework:

```ts
import { LayersSelectionEngine } from "@mountaya/elements/layers";

const picker = new LayersSelectionEngine({ map });

// Subscribing reads the manifest and states the terrain the map reports it shows, redrawing nothing.
const stop = picker.subscribe(() => {
  const { classicCategories, enrichmentCategories, error, overlay } = picker.getSnapshot();
});

picker.setOverlay("aspectslope");       // replaces the classic overlay drawn before it
picker.setOverlay("aspectslope");       // a second press clears it
picker.toggleEnrichment("hillshade");   // stacks on whatever is drawn
picker.setInstant(new Date("2026-03-14T09:00:00Z")); // the time the stamped overlays show
picker.setInstant(null);                // back to the server's present
stop();
```

The selection is what was asked for and the map is what is drawn, and the engine never copies
one into the other: a slot the map refuses keeps its selection, with the refusal in `error`. A
replaced map starts a fresh selection, because it draws nothing the previous one did, with no
instant pinned. A pin is a command like any other: the map draws the classic overlay the server
stamps for it, its tiles asked again in place, and `overlayInstant`, `timeSliderWindow` and the
slider rules beside them in `./layers` say what a time slider shows and pins. The map is
anything shaped like `LayersSelectionTarget`, which `MountayaMap` is, and `useMountayaLayers` in
`@mountaya/elements-react` is a binding over this engine rather than a second implementation.

## Driving a map you constructed yourself

The lower-level pieces the façade composes stay exported, for a consumer who wants their own
`maplibregl.Map` rather than one of ours:

```ts
import * as maplibregl from "maplibre-gl";
import { applySpecification, createTransformRequest, ensureMapLibreWorker } from "@mountaya/elements";

ensureMapLibreWorker();

const map = new maplibregl.Map({
  container,
  style: "https://demotiles.maplibre.org/style.json",
  transformRequest: createTransformRequest({ publishableKey: "pk_…" }),
});

map.on("load", () => applySpecification(map, specification));
```

This is the one path where you call MapLibre's own constructor. It needs `maplibre-gl` in your
tree, which the install line at the top of this page puts there: the renderer is an optional
peer of this package, so npm fetches it because you named it and not because this package did.
The instance is yours, and so is the ranking and the style-reload replay: `applySpecification`
registers sources and layers and stops there. On a `MountayaMap`, use `setSpecification`
instead: same bytes, both behaviours kept.

`ensureMapLibreWorker` is the one line a `MountayaMap` would have run for you: it points MapLibre
at the tile worker this package publishes, and does nothing if you have already chosen one. It is
idempotent and safe to call beside every map you build.

A pan lock on a map you build takes a rule that a `MountayaMap` applies for you. MapLibre's
`maxBounds` throws on a lock exactly a turn wide, because it wraps both edges into one world
before it measures the lock and the two meet. `maxBoundsLongitudes` writes the west and east
edges it takes: the lock's own while it is narrower than a turn, and the whole world a hair under
a turn wide, centred on the lock, from a turn up.

```ts
import * as maplibregl from "maplibre-gl";
import { maxBoundsLongitudes } from "@mountaya/elements/geo";

const [west, east] = maxBoundsLongitudes(-200, 200); // [-179.9999999999, 179.9999999999]

const map = new maplibregl.Map({
  container,
  maxBounds: [west, -60, east, 70],
  style: "https://demotiles.maplibre.org/style.json",
});
```

`setConstraints` on a `MountayaMap`, the editor client's `setConstraints` and `paddedMaxBounds`
write their locks through the same rule, so one lock reaches MapLibre with the same edges
whichever of them writes it.

## `transformRequest` is derived, not required

The Tile API takes its credentials as headers, and MapLibre fetches tiles itself, so a request
transform is where a credential is attached. A `MountayaMap` derives one from the client it
holds, so the credential is stated once:

```ts
const map = new MountayaMap({ client: mountaya, container });
```

The derived transform sends the client's credential to the client's own tile base, and to no
other origin, with the client's language. It reads a session token held as a function on every
request, so one map lives through every refresh, and a client built on a secret key projects no
map credential at all. Which requests count as Mountaya's, what a relative request resolves
against and when the page's cookies ride are `createTransformRequest`'s rules, stated on it.

`transformRequest` is an optional override, on the map and on every surface above it (`MapView`
in `@mountaya/elements-react`, `MountayaStudio` in `@mountaya/studio-react`), for what the
client's credential cannot know: an origin the client does not speak to, a published-surface
opt-in, a share token. It is an option of its own and never a key of `maplibre`, which adds to the
map's own options and cannot replace them.

```ts
const map = new MountayaMap({
  client: mountaya,
  container,
  transformRequest: createTransformRequest({
    publishableKey: "pk_…",
    origins: ["http://localhost:8083"], // a local stack, or your own proxy
  }),
});
```

A share-link visitor's share token replaces the key rather than accompanying it, and reaches every
tile a share view draws, its overlays and terrains included:

```ts
createTransformRequest({ shareToken: "share_…" });
```

## Reading the platform's geometry

An itinerary's geometry comes in more than one shape. A waypoint is a bare `Point`. A
linestring segment is a bare `LineString`, or a `GeometryCollection` of that line and a
`MultiPoint` of the vertices drawn when resampling added positions and the vertices drawn
number fewer than the line's sample budget (one position per 50 m of its distance, plus two,
between 400 and 4,000); a dense recorded track is a bare `LineString` even when resampling
filled a gap in it. A directions segment is a `GeometryCollection` of the routed `LineString`
and a `MultiPoint` of the vias it was routed through. Flatten before reading `geometry.type`, which differs from one segment to the next.

```ts
import { boundsOf, extractLineStrings, extractVias } from "@mountaya/elements/geo";

const lines = extractLineStrings(itinerary.geojson);   // what the itinerary looks like
const vias  = extractVias(itinerary.geojson);          // what was asked for

const bounds = boundsOf([itinerary.geojson]);          // BoundingBox is fitBounds' tuple
if (bounds !== null) {
  map.fitBounds(bounds);                               // null when there was nothing to bound
}
```

## Resolving an itinerary by id

An element handed an id rather than geometry reads the itinerary through a client you pass in.
`ItineraryResourceEngine` does that once per client, id and surface however many elements ask,
and projects the answer into what they draw: the geometry to profile, the server's own figures,
the authored chain and the waypoints.

```ts
import { ItineraryResourceEngine } from "@mountaya/elements/data";

const resource = new ItineraryResourceEngine({ itineraryId, source: mountaya });

const stop = resource.subscribe(() => {
  // The projections are null together while resolving, after a failure and with no id.
  const { characteristics, error, geojson, resolving, segments, waypoints } = resource.getSnapshot();
});

// A new id reads as resolving until it lands, and never shows the previous itinerary under it.
resource.configure({ itineraryId: "itin_def", source: mountaya });
stop();
```

Every engine in the page shares one cache, so a chart and a table over one itinerary make one
request. It keeps the answers each client read most recently and drops a failure at once, so the
next question asks again. Once your application has changed an itinerary,
`invalidateItineraryResource(mountaya, itineraryId)` drops its answers and every element over it
reads it again. `useItineraryResource` in `@mountaya/elements-react` is a binding over this
engine.

## Profiling an itinerary

`buildElevationSeries` walks any GeoJSON that carries lines and returns meters-from-start
against meters-above-sea-level, reading elevation from each position's third coordinate. It
takes `Feature`, `FeatureCollection` and bare `Geometry` alike, expands `MultiLineString`,
and ignores anything that is not a line, so a directions segment profiles correctly without
being unwrapped first.

```ts
import { buildElevationSeries, formatElevation, profileTotals } from "@mountaya/elements/profile";

const series = buildElevationSeries(itinerary.geojson);
const totals = profileTotals(series);

formatElevation(totals.ascent, { language: "fr", length: "metric" });
```

`profileTotals` applies a noise hysteresis, because ascent summed straight from
DEM-sampled coordinates counts every meter of sampling error twice. Treat it as an estimate
and prefer server-computed metrics when you hold them.

None of this touches MapLibre, which is the point: `@mountaya/elements-react` draws
`<ItineraryProfile>` on top of it with no map in sight.

## Converting units

Every unit factor and conversion the SDK makes lives in `@mountaya/elements/units`, which the
package root mirrors. A conversion runs through the exact value that defines each unit, so a mile
is 5,280 feet rather than whatever a rounded factor makes of it, and the unit ids are ECMA-402's,
so a value converted into a unit formats under the same id. An amount of data takes the decimal
prefixes ECMA-402 and every bit rate mean (a megabit is 1,000,000 bits, never 1,048,576), and a
proportion converts between the bare ratio a fraction is computed as and the percent a reader
reads.

`kibibyte` and `mebibyte` are the binary data units, 1,024 bytes and 1,024 kibibytes, and the
units the API states its body ceilings in. They are the IEC names (KiB, MiB) and the ids
ECMA-402 does not list, so `Intl.NumberFormat` throws a `RangeError` for either as a `unit`, and
a size in one is formatted as a plain number.

```ts
import {
  convertDataSize,
  convertLength,
  convertProportion,
  convertSlope,
  convertSpeed,
  convertTemperature,
} from "@mountaya/elements/units";

convertLength(1, "mile", "foot"); // 5280
convertSpeed(36, "kilometer-per-hour", "meter-per-second"); // 10
convertSpeed(4.5, "kilometer-per-hour", "minute-per-kilometer"); // 13.33…, a 13:20 pace
convertTemperature(-40, "celsius", "fahrenheit"); // -40
convertSlope(100, "percentage", "degrees"); // 45
convertDataSize(12 * 20, "megabit", "megabyte"); // 30, twenty seconds at 12 Mbps
convertDataSize(25, "mebibyte", "byte"); // 26214400, a ceiling stated as 25 MiB
convertProportion(0.585, "ratio", "percent"); // 58.5
```

A unit is checked and a value is not. An unknown unit throws `MountayaElementsError` naming the
conversion, the parameter and the units it accepts; a value converts as IEEE arithmetic does, so
NaN stays NaN and a rate of zero is an infinite pace. What a reader sees is `./profile`'s to
decide: `distanceUnitFor`, `elevationUnitFor` and `speedUnitFor` resolve the unit a reader's
preferences ask for, and every formatter states an absent value as an empty string and reads a
preference outside its union (a stale stored scale, say) as the member `defaultUnits` holds.

```ts
import { distanceUnitFor } from "@mountaya/elements/profile";
import { convertLength } from "@mountaya/elements/units";

const miles = convertLength(12_430, "meter", distanceUnitFor("imperial")); // 7.72…
```

## Words in a language

`@mountaya/elements/i18n` holds the elements' copy in English, built in. Every other language
Mountaya translates is an entry of its own, `@mountaya/elements/i18n/fr` for French, so a page
that reads in English loads no other language. Hand what you imported to
`resolveElementsStrings`, keyed by language; a language asked for and not handed over reads in
English and says so once in development. `translatedLanguages` answers what a language picker
offers: English, then each language handed over.

```ts
import { resolveElementsStrings, translatedLanguages } from "@mountaya/elements/i18n";
import { frElementsStrings } from "@mountaya/elements/i18n/fr";

const translations = { fr: frElementsStrings };
const words = resolveElementsStrings("fr", undefined, translations);
const offered = translatedLanguages(translations); // ["en", "fr"]
```

## Painting like the platform does

The layer constants are what the served tiles are drawn with, so an itinerary you render
yourself (a preview, a proposed alternative, an unsaved draft) looks like the itineraries the
platform serves rather than like a debug overlay.

```ts
import {
  ITINERARY_LINE_SOURCE_LAYER,   // the stable name to query features by
  ITINERARY_LINE_WIDTH_STOPS,    // the zoom-to-width ramp, as interpolate stops
  zoneLevelColors,               // the severity palette, exhaustive over the enum
  poiCategoryStyles,             // glyph + colour per POI category
} from "@mountaya/elements/layers";
```

Match on `source_layer`, never on a layer's `id`: the `/v1/tile-layers` manifest assigns
ids a per-source prefix that is not stable.

Analysis results have a palette of their own, and it is the one `isochronesToGeoJson` and its
siblings, the converters `@mountaya/elements/layers` publishes, already stamp onto the features
they hand back. Reach for it when you draw those
features from your own layer stack, or when you draw a legend beside them:

```ts
import {
  DIRECTIONS_LINE_COLOR,   // the computed-itinerary blue, distinct from a saved itinerary's
  ISOCHRONE_RAMP,          // the band scale, light to dark, nearest first
  isochroneColor,          // a stop by band index, cycling rather than inventing a colour
  matrixLineWidth,         // one cell's cost scaled onto the connector width range
} from "@mountaya/elements/layers";
```

Bands are coloured by their position in the requested sequence, not by their value, so three
bands read as three bands whether the ranges are seconds or meters.

For the camera, `effectiveZoomBounds` turns an organization's configured zoom range into
one MapLibre accepts. That is not a pass-through: MapLibre requires a maximum strictly
greater than the minimum, and a narrowly configured range would otherwise throw at
construction.

## Marker glyphs

Markers ship with **Lucide** glyphs (ISC, with MIT for the icons it derives from Feather;
bundled, no install). That is a licensing decision, not a design one: Mountaya's own studio
uses the Nucleo Core family, whose licence does not permit redistributing derived path data in a
public package.

If you hold a Nucleo licence and want pixel parity with the studio, supply your own set:
the path data stays in your tree, where your licence covers it:

<!-- typecheck:skip imports the reader's own licensed glyph table, which exists only in their tree -->

```ts
import { createIconProvider } from "@mountaya/elements/icons";
import { MARKER_ICON_MARKUP } from "./my-licensed-nucleo-glyphs";

const nucleo = createIconProvider({
  name: "nucleo",
  paint: "fill",        // Nucleo glyphs are filled shapes
  markup: MARKER_ICON_MARKUP,
});
```

`paint` is the field to get right. Lucide glyphs are open strokes with `fill="none"`;
Nucleo's are filled shapes. Painting one the other's way renders **nothing at all**, and
nothing throws, so the provider declares its mode rather than leaving the renderer to
guess.

What a set states is read once, where it is declared. `createIconProvider` throws a
`MountayaElementsError` naming the option it refuses: a `paint` that is neither `"fill"` nor
`"stroke"`, a `viewBox` that is not a number above 0, a `strokeWidth` no stroke can be drawn
with, a glyph whose markup is no string. `fallbackProvider` chains a partial set over another
when the two share a paint mode, a `viewBox` and, under `"stroke"`, a `strokeWidth`, because a
chain draws every glyph with the first set's. It refuses any other chain the same way.

Glyph names are Mountaya's semantic ones (`mountain`, `hut`, `camping`, `cutlery`, …), so
swapping sets changes nothing else. Third-party attribution is in `THIRD-PARTY-NOTICES.txt`.

## Searching

`map.search(input)` is the Data API's full-text search, passed straight through: places,
POIs and ways from OpenStreetMap, plus the itineraries, collections and zones your credential
may see. It draws nothing, so what you do with the answer is yours. Like every Data API call it
needs a session token beside the key, so the map's client is built with
`{ publishableKey, sessionToken }`, the token minted by your server and passed as a function
where it rotates (`@mountaya/client`'s README shows how); a client holding the key alone is
refused before anything is sent.

What is *not* yours to write is the mapping from six wire shapes to one list. That is here:

```ts
import { placeRow, SECTION_ORDER, splitByRanges } from "@mountaya/elements/search";

const result = await map.search({ query, targets: { places: true } }, { signal });
const rows = (result.places?.places ?? []).flatMap((place) => placeRow(place, query) ?? []);

// A row carries a stable id, a title, the ranges of it that matched, a one-line description
// and the payload picking it hands back, so a renderer draws it without knowing what a
// geocoded place is.
splitByRanges(rows[0].title, rows[0].matched ?? []);
```

A mapper returns `null` for a result whose centroid did not survive narrowing, because a row
with nowhere to fly to does nothing when clicked. No mapper takes copy: every kind of result
carries its own name, a zone's included, and a zone's description is its secondary line.

`@mountaya/elements-react` draws these rows as `<SearchControl>`. The mapping is the same one.

A title's matched ranges are found without regard to case or accents, and always index the title
as written: `evian` emphasizes `Évian`. The filters a result list offers are here as well:
`SEARCH_FILTERS` in the order a list shows them, `searchFilterTargets` for the branches each one
shows, and `sectionsForFilter` to apply one, which is what `<SearchControl>`'s filter chips run.
`searchListState` reads the rest of what a list shows under a filter: its rows, a line for each
branch that failed, whether to say nothing was found, the note that a round fell back from the
visible area, and what its status line announces.

### Showing what a reader picked

`pickTarget` answers what a pick does to the map: the camera frames the result's extent, or flies
to its point where it has none, and the map's search highlight marks it, above everything else
and in your accent. A collection has no place of its own and moves nothing.

```ts
import { pickTarget, placeRow } from "@mountaya/elements/search";

const result = await map.search({ query, targets: { places: true } }, { signal });
const [row] = (result.places?.places ?? []).flatMap((place) => placeRow(place, query) ?? []);

if (row !== undefined) {
  const { camera, mark } = pickTarget(row.payload);
  if (camera?.kind === "fit") {
    map.fitBounds(camera.bounds);
  } else if (camera?.kind === "fly") {
    map.flyTo({ center: camera.center, zoom: camera.zoom });
  }
  // One result is marked at a time, and `null` takes the mark down.
  map.setSearchHighlight(mark);
}
```

### The box, not just the rows

Above the rows sits a state machine, and it is the part a search surface gets subtly wrong: the
pause before a round fires, aborting the round a newer keystroke replaced, re-running as the map
pans but not while the list is closed, and widening to the whole world once when the visible area
came back with nothing. `SearchEngine` owns all of it and names no framework.

```ts
import { everySectionEmpty, SearchEngine } from "@mountaya/elements/search";

const search = new SearchEngine({
  fetch: (input, options) => map.search(input, options),
  viewport: {
    read: () => map.getCamera(),
    subscribe: (listener) => map.on("moveend", listener),
  },
});

// Subscribing is what starts the work, and the last unsubscribe is what stops it: the round is
// aborted and the camera listener released, so a surface that goes away takes its requests with it.
const stop = search.subscribe(() => {
  const snapshot = search.getSnapshot();
  // What "nothing found" is gated on, rather than the sections being empty: a scoped round that
  // finds nothing widens and asks again, and in between every section is settled and holding none.
  const nothingFound = everySectionEmpty(snapshot);
  // Through a typing pause the snapshot answers the query it settled on, not the text in the box.
  const answersTheBox = snapshot.query === query.trim();
});

search.setOpen(true);
search.setViewportScope(true);
search.setQuery(query);
stop();
```

`getSnapshot` and `subscribe` are React's `useSyncExternalStore` arguments exactly, which is why
`useSearch` in `@mountaya/elements-react` is a binding rather than a second implementation. A Vue
`shallowRef` or a Svelte store wraps the same pair. A snapshot names the query it answers
(`snapshot.query`, trimmed as a round asks it), so a binding that draws the typed text shows a
skeleton until the two agree, and nothing for a blank query or with no transport to ask through:
`shownSearchSnapshot` makes that choice, over the stand-in `unansweredSearchSnapshot` builds.
`fetch` is the seam: the default reaches `map.search`, and an application with its own mutation
surface supplies it instead and keeps everything above it.

`viewport` is the camera a scoped round reads its area from. It is written by hand above, over
the map's own events. A surface that holds a map client, the command surface an editor's tools
drive, builds it with `createSearchViewport(client)`: the client's live camera, and its move
stream with the values dropped, since the engine reads the camera when it acts.

A listener that throws stops neither the round nor the listeners after it. Every listener is
told, no command throws what a listener threw, and the first fault of a notification reaches
the runtime as an uncaught error on a microtask.

## Following a route

`@mountaya/elements/navigation` tells a traveller what to do next, how far and how long is left,
and when they have left the route. It draws nothing and calls no network: the route comes from
a source you write, and each position from wherever your application reads one.

```ts
import { extractLineStrings } from "@mountaya/elements/geo";
import {
  NavigationEngine,
  readDirectionsSteps,
  stepInstruction,
} from "@mountaya/elements/navigation";

const navigation = new NavigationEngine({
  // Your route source: one Data API request, its steps read into the one vocabulary the
  // navigation reads. The signal aborts when the navigation stops.
  route: async (waypoints: [number, number][], { signal }) => {
    const { routes } = await mountaya.data.directions(
      { activity: "HIKING_AND_TRAIL", waypoints },
      { signal },
    );
    const route = routes[0];
    if (route === undefined) {
      throw new Error("No route joins these waypoints.");
    }
    const line = extractLineStrings(route.geometry)[0]?.coordinates ?? [];

    return {
      duration: route.duration,
      line,
      steps: readDirectionsSteps(route.steps, line.length).steps,
    };
  },
});

const stop = navigation.subscribe(() => {
  const { progress, route, status } = navigation.getSnapshot();
  const ahead = progress === null || progress.next === null ? undefined : route?.steps[progress.next];
  // A copy key and its arguments, never a sentence: your strings say it in every language.
  const instruction = ahead === undefined ? null : stepInstruction(ahead);
  // How far and how long to that maneuver, and to the arrival.
  const remaining = progress?.toManeuver;
});

navigation.start([
  [6.8652, 45.9237],
  [6.9106, 45.901],
]);
navigation.setPosition([6.8655, 45.9239]); // each position your location source reports
stop();
```

A step list is read from the surface that wrote it: `readDirectionsSteps` for the Data API and
`readItineraryDirectionsSteps` for a REST directions segment. A maneuver this release does not
know reads as `unknown` rather than dropping the step, and a list whose vertex ranges do not cover
the route once, in order, is refused whole: the route is then followed as one with no steps, a
departure over the whole line and an arrival on its last vertex. A turn announced at the wrong
junction is worse than none.

An instruction is `stepInstruction(step)`: a key and the arguments it takes, `turn-left` with the
way's `name`, `turn-leftPlain` where no way is named, and `roundaboutExit` with the `exit` at a
roundabout. `NAVIGATION_INSTRUCTION_KEYS` is every key there is, so a test of your own strings
can hold a sentence for each.

The status moves through a closed set, `NAVIGATION_STATUSES`. A position more than 50 m from the
route is `off-route`, a fixed distance in every app and every SDK, and back within it is
`navigating`; a traveller on the route whose progress reaches its end has `arrived`. Off the route,
`navigation.reroute(request)` asks for a new route from where the traveller is, and does nothing in
any other status. At most one request is in flight: a start or a reroute made meanwhile waits for
its answer, and only the newest waits. A new route that fails leaves the traveller `off-route` on
the route they hold, with the reason in `error`.

The rules under the engine are published too, for a machine of your own: `followedRouteOf(route)`
answers the steps a route is followed by, and `navigationProgressAt(route, position, previous)`
where a traveller stands on it and what is left. Distances are measured along the route's own
geometry, a vertex that names no place measured across, and times are the steps' own durations,
prorated within the current step.

## Changing how it paints

Three layers of "make it ours", and they do not overlap. `--mtya-*` custom properties theme the
chrome in `@mountaya/elements-react`; a `strings` override renames what it says; and `paint`
changes what is drawn on the canvas:

```ts
const map = new MountayaMap({
  client: mountaya,
  container,
  paint: { itinerary: { casingColor: "#f8f9fa" } },
});
```

A PATCH, folded over the shipped defaults with the same merge a strings bundle resolves through.
The line above changes the halo under an itinerary and leaves every width stop, dash pattern and
stacking rank exactly where it was, which is the thing the other two routes could not do: replace
the style and you own the whole basemap, re-assemble the layer specifications from the published
constants and you own every number in them.

`paint.layerRanks` is the other half, and it answers what paints over what. Your own tiles carry
source-layer names this package has never heard of, and an unranked one draws in the generic
overlay band, under the itinerary line:

```ts
const map = new MountayaMap({
  client: mountaya,
  container,
  paint: { layerRanks: { acme_avalanche: LayerRank.ZONE } },
});
```

**A `--mtya-*` property can never be the answer here**, and it is worth knowing why rather than
discovering it. MapLibre evaluates paint expressions inside its own renderer, against no DOM
element, so `var(--mtya-accent)` reaches it as a string it cannot read and the layer draws in
MapLibre's fallback. `resolveMapPaint` and `defaultMapPaint` are exported for a caller
assembling a layer by hand with the same palette.

## Constructing a map

Everything `new MountayaMap({ … })` takes. A container and a client are the whole ask; every
other row is an absence with a behaviour, which is the same promise the studio above this
package makes: a line you did not write is not a line you have to go and find.

<!-- props:start -->

<!-- Generated by scripts/generate/generate-readme-props.mjs. Run `npm run generate:readme`. -->

#### `MountayaMapOptions`

| Prop | Type | |
| --- | --- | --- |
| `container` **(required)** | `string \| HTMLElement` | The element to render into, or its id. |
| `client` **(required)** | `Mountaya` | The client this map fetches its specifications through. |
| `credential` | `MapCredential` | Overrides the credential MapLibre attaches to its own tile, sprite and glyph requests. |
| `transformRequest` | `(url: string, resourceType?: string) => TransformedRequest \| undefined` | Replaces the transform the map derives from its client and its `credential`. |
| `center` | `[number, number]` | Where the camera opens, as `[longitude, latitude]`. |
| `zoom` | `number` | The zoom the camera opens at. |
| `bearing` | `number` | The compass bearing the camera opens at, in degrees clockwise from north. |
| `pitch` | `number` | The tilt the camera opens at, in degrees off vertical. |
| `terrain` | `string` | The slug of the catalogue terrain the base map starts on. |
| `terrainVariant` | `TerrainVariant` | The rendition of a catalogue terrain the base map draws, as the layers manifest lists it. |
| `language` | `MapLanguage` | The language labels are drawn in. |
| `geolocation` | `GeolocationSeam` | Where a device fix comes from. |
| `icons` | `IconProvider` | Glyphs for markers and, in `@mountaya/elements-react`, for controls. |
| `constraints` | `CameraConstraints` | The limits the camera may not leave: a zoom floor and ceiling, and a boundary. |
| `compactAttribution` | `boolean \| "collapsed"` | Whether the map's credit line is drawn in its compact form: a button at the canvas's corner that opens the credits. |
| `style` | `string \| StyleSpecification` | A complete style to start on, instead of a terrain from the manifest. |
| `paint` | `MapPaintOverrides` | Changes how the map PAINTS, without re-assembling a style. |
| `maplibre` | `MapLibreOptions` | MapLibre's own options, for anything this façade does not wrap. |

<!-- props:end -->

`setTerrain`, `setTerrainVariant`, `setConstraints`, `setStyle` and `setLanguage` change
afterwards what the matching rows seed at construction, and `jumpTo`, `easeTo` and `flyTo` move
the camera the pose rows open on. The rows with no setter beside them (`container`, `client`,
`credential`, `icons`, `geolocation`, `paint`, `transformRequest`, `maplibre`) are read once,
because the object they configure is built once.

`setStreetviewCoverage` draws Google's Street View coverage raster, read with no key from the
address `STREETVIEW_COVERAGE_TILES` names; showing it is subject to Google's terms, which are
yours to meet.

`getCredits()` answers what the map credits: Mountaya first, then each source a layer draws at the
camera's zoom, by the credit it states. A host that turns MapLibre's credit line off with
`maplibre: { attributionControl: false }` and draws its own reads the credits it owes there.

## What a map reports

`map.on(event, handler)` returns its own unsubscribe. `accessrequired` and `error` carry what no
call of yours could reject, because the request behind them was the map's own:

```ts
const map = new MountayaMap({ client: mountaya, container });

// Attached as soon as the map is built: the layers manifest is read before the style loads.
map.on("accessrequired", ({ status, url }) => {
  console.warn(`The API refused ${url} with a ${status}.`);
});
map.on("accessrestored", () => {
  console.info("Every refusal of access the map heard is over.");
});
map.on("error", ({ error }) => {
  console.error(error);
});
```

`accessrequired` is a 401, a 402 or a 403 on a tile, a sprite, a glyph, a style or the layers
manifest, with the address refused: a session token that expired, an entitlement the agreement
does not include ([talk to us](https://mountaya.com/en/contact/) to add one), a resource the
credential may not read, or a page the organization's allowed domains do not list. `error` is
every other failure MapLibre
raised or the base map not arriving. A refusal is never also an `error`, and an event emitted
while no handler is attached is not kept. `<MapView>` in `@mountaya/elements-react` attaches
both for you, as `onAccessRequired` and `onError`.

A 402 on the layers manifest (`GET /v1/tile-layers` on the Tile API) means the organization's
agreement does not include the Tile API, and a 403 that the key lacks `tiles`; the agreement is
asked first, so a key lacking both is told the 402. A page the organization's allowed domains do
not list is refused with a 403 before either is asked. Under a publishable key or a share token
the manifest lists only the overlays the organization's allowlist admits.

A refusal stands for the source it came from until a tile of that source loads, and a refusal of a
style, a sprite or the manifest until the next style loads, so a tile refused with a session token
that had just expired is answered by the next tile sent with the fresh one. `accessrestored` is
told once as the last standing refusal ends, which is when to lower a notice `accessrequired`
raised, and `isAccessRequired()` answers whether one stands now: read it as you attach, since the
first refusal can land before you do.

A 401 or a 403 answering a request that left with a session token your client has replaced since,
or under the key alone before its first token arrived, is told to nobody: neither `accessrequired`
nor `error` hears it, and no refusal stands for it, since the next request carries the token the
client sends now. A style refused that way is asked for again. The map holds a refusal against the
credential its own transform attached, so under a `transformRequest` of your own every refusal is
told. A share-link visitor's cookie is the browser's, and the page cannot read it, so a refusal of
a cookie the visitor's session has changed since is told too: that is this SDK's divergence from
the contract's rule that such a refusal is told to nobody.

`featurehover` reports the itinerary's features under the pointer, routed lines and waypoints,
at most once per animation frame, and an empty list while the pointer is off them and as it
leaves the map. `featureclick` reports every feature of ours a click landed on. Each feature is a
`QueriedFeature`, as `featuresAt` answers it: a GeoJSON feature naming the `layer` that drew it
and the `sourceLayer` it was read from, once for each layer that drew it. `click`,
`featureclick` and `contextmenu` are told once every listener of the gesture has run, and never
for a gesture an edit engine took with `preventDefault`.

`displaychange` says that what the map draws from its tile slots, or shows of it, changed: a
slot asked for, replaced or cleared, a layer of your own added, removed or placed at another
rank, a layer or a key hidden or shown. It is emitted once per change and never for a call that
changed nothing, and `drawnLayerKeys`, `getSpecifications`, `isLayerVisible` and their siblings
already answer the change as a handler hears of it. A base-map switch replays the same content
and is reported as `styleload` alone.

`getTerrain()` answers the slug of the catalogue terrain the base map is on, from the moment
`setTerrain` finds it in the manifest, and `null` before the first terrain is found and under a
style of your own. `setItinerary(itinerary, { fit, signal })` resolves `{ drawn }`: `true` when
this call's itinerary is the one on the map, and `false` when a later call or a clear superseded
it. `fit` frames the camera on the itinerary as this call's drawing reaches the map, and never
for a call that drew nothing: the map reads the itinerary's geometry through the client beside
its specification, and only when `fit` is asked for. `fit` takes the itinerary's id, and a
specification handed over with it is refused, since an itinerary's specification states no
bounds. A signal that aborts before the itinerary is drawn rejects the call with the signal's
reason as it aborts, whether or not the style the call waited on ever loads, and leaves the slot
as it was.

`setCollection(collection, { fit, signal })` resolves `{ drawn }` the same way. A collection's
specification carries `bbox`, the extent of the itineraries its tiles draw, so `fit` frames that
box as the drawing reaches the map, read off the specification it fetched or the one you hand
over, with no other read. One whose `bbox` is null, since its tiles draw no itinerary, is drawn
and frames nothing.

```ts
await map.setCollection("col_…", { fit: { duration: 0, padding: 48 } }); // opens on all of it
```

`addMatrix` takes the matrix's input, whose locations its connectors run between. A result you
already hold for that input rides in its options, `addMatrix(input, { result })`, and is drawn
with no query. An `edit`, of a marker or of a Data API result, keeps every member its patch
states as `undefined`, as it keeps the ones the patch leaves out: `{ color: props.color }`
forwards a value you may not have, and a member is cleared by the value its own type gives for
that.

A handler that throws stops neither the handlers after it nor the call that reported the event.
Every handler of the event is told, and the first error of that round is thrown again on a
microtask, where the page's own handling of an uncaught error sees it. It never becomes the
outcome of a `set`, an `add` or a base-map switch.

A lost WebGL context is reported on `error`, and the canvas is blank until the browser gives the
context back. What the map is asked to draw or to clear meanwhile is on the style once it is
back, and `styleload` says so. A layer of your own removed meanwhile stays off that style, and
one added meanwhile is yours to add again on that `styleload`, as after a base-map switch. An
`error` always carries an `Error`: a value a hook or a seam of your own threw, or one the
renderer reported, that is none arrives as a `MountayaElementsRejectionError`, with that value as
its `cause`.

A destroyed map is inert. No method reaches the renderer or is left pending, a call waiting on its
style settles, `setItinerary` resolves `{ drawn: false }`, and a getter keeps answering what the
map showed. `loadLayers` answers the catalogue the map held, and rejects where it held none, since
a destroyed map reads nothing.

## Driving a map by command, with no editor

`@mountaya/elements/view` publishes `MapLibreViewClient`, the `MapClient` that
`@mountaya/elements/map-client` types, over a `MountayaMap` you hold. It frames the camera,
answers clicks and queries, draws the tile layers and drives a recording, and it refuses an
edit. Its entry loads none of the editor's peers:

```ts
import { MapLibreViewClient } from "@mountaya/elements/view";

const client = new MapLibreViewClient(map);

client.fitBounds([6.8, 45.8, 6.9, 45.9], 40);
const stopListening = client.onMapClick(([longitude, latitude]) => {
  console.log(longitude, latitude);
});

stopListening();
client.dispose();
```

`dispose` removes the client's own listeners and leaves the map, so a new client over the same
map listens. A host that edits takes `MapLibreClient` from `@mountaya/elements/editor`, the same
class with its edit engines.

## Recording a fly-through

A camera plan flies over a route and records, with no studio and no framework. `VideoFlightEngine`,
from the renderer-free `@mountaya/elements/camera`, holds the flight: `getSnapshot` and `subscribe`
are what a UI reads, `preview`, `play`, `pause`, `seek`, `stop` and `record` are what it writes, and
`dispose` ends every run. The map it drives comes from `@mountaya/elements/video`, built for
recording, with a drawing buffer that survives the browser's present step, which MapLibre reads once
at construction:

```ts
import { MountayaMap } from "@mountaya/elements";
import {
  cameraPlanGenerators,
  type RouteGeometry,
  VideoFlightEngine,
} from "@mountaya/elements/camera";
import { MapLibreViewClient, VideoRunEngine } from "@mountaya/elements/video";

declare const route: RouteGeometry;

const recordingMap = new MountayaMap({
  client: mountaya,
  container,
  maplibre: { canvasContextAttributes: { preserveDrawingBuffer: true } },
});
const client = new MapLibreViewClient(recordingMap, {
  video: new VideoRunEngine(recordingMap.raw, recordingMap.events, () =>
    recordingMap.loadOrganization(),
  ),
});

const flight = new VideoFlightEngine({
  map: client,
  plan: cameraPlanGenerators.overview(route, { targetDurationMs: 20_000 }),
});
flight.setRoute(route);

const result = await flight.record();
if (result.ok) {
  console.log(`flight.${result.extension}`, result.blob.size);
}

flight.dispose();
client.dispose();
```

A recording loads the optional `mediabunny` peer as it starts, and answers an outcome rather than
rejecting. Every recording carries the Mountaya watermark unless the map's organization holds
white label: `VideoRunEngine` reads the organization it is built with as a recording starts, and
no option takes the mark off.
`examples/elements-video` is the same flight as a page.

## Following a collaboration stream

`CollabEngine` follows one itinerary's editor stream and hands every change to a dispatch of
yours, by the tool name `tools` states for it. Its transport is `createCollabTransport` of
`@mountaya/client/events`; a studio host passes `studioCollabTools` of `@mountaya/studio` as
`tools`:

```ts
import { createCollabTransport } from "@mountaya/client/events";
import { CollabEngine, type CollabDispatch, type CollabTools } from "@mountaya/elements/collab";

declare const tools: CollabTools;
declare const apply: (name: string, input: unknown) => void;
// Whether the signed-in member holds a write role in the organization that owns the itinerary.
declare const holdsWriteRole: () => boolean;

const bus: CollabDispatch<{ viewer: { getUserId(): string | null } }> = {
  dispatchUnsafe: (_context, name, input) => apply(name, input),
};

const session = new CollabEngine({
  bus,
  canEdit: holdsWriteRole,
  ctx: { viewer: { getUserId: () => "user_123" } },
  onError: (error) => console.error("The collaboration stream stopped.", error),
  resource: { id: "itinerary_123", kind: "itineraries" },
  tools,
  transport: createCollabTransport(mountaya.transport),
});

session.start();
// On the way out:
session.dispose();
```

The API re-checks an open stream's access. A stream it ends for a member who lost access reaches
`onError` once its reopen is refused, and the session reads no more. A member who only watches
is refused every signal with a 403, a selection as much as a lock, so `canEdit` answers whether
the member holds a write role, and while it answers false the session sends nothing and
`acquireLock` rejects without asking, with a `MountayaElementsForbiddenError`: report it as you
report the API's 403 for the same lock. A member who loses the write role mid-session keeps
watching: a lock or draft signal already on its way is refused, which reaches `onEditRefused`
with the entity the signal named, so you close the edit that can no longer be saved.

A release that rejects for want of an answer, or on a fault of the server's, is asked again in
the background until the API lets the lock go, so do not repeat a rejected `releaseLock`
yourself. An acquire that rejects the same way may have taken the lock, and is given back the
same way.

## Driving a co-pilot run

`AgentEngine` starts an agent run, reads its stream, and answers the tools the model calls
through a dispatcher of yours: `manifest` lists what the model may call and `dispatchFromModel`
runs one. Its transport is `createAgentTransport` of `@mountaya/client/events`:

```ts
import { createAgentTransport } from "@mountaya/client/events";
import { AgentEngine, type ToolDispatcher } from "@mountaya/elements/agent";

const tools: ToolDispatcher<{ capabilities: ReadonlySet<string> }> = {
  dispatchFromModel: async (_context, name) => ({ ok: true, summary: `Ran ${name}` }),
  manifest: () => [],
};

const engine = new AgentEngine({
  bus: tools,
  confirmServerTool: async ({ name }) => window.confirm(`Run ${name}?`),
  ctx: { capabilities: new Set<string>() },
  observer: {
    onMessage: (content) => console.log(content),
    onStateChange: (state) => console.log(state),
  },
  transport: createAgentTransport(mountaya.transport),
});

// A start rejects when the run fails for good, and a send when no run is open: both report.
const report = (error: unknown): void => console.error(error);

engine.start("Plan a loop around the lake", "org_123").catch(report);
// Later, on the user's next message, and on the way out:
engine.send("Make it shorter").catch(report);
void engine.close().finally(() => engine.dispose());
```

## Testing your own surfaces

`@mountaya/elements/testing` holds the doubles this package's own suites stand on.
`createMapClientSpy` builds a map client whose every command is a spy of your test runner's, so a
surface handed it is asserted by the commands it issued:

```ts
import { createMapClientSpy, createMountayaMapDouble } from "@mountaya/elements/testing";
import { vi } from "vitest";

declare const fakeMap: Parameters<typeof createMountayaMapDouble>[0];

const client = createMapClientSpy(vi.fn);
client.applyCursor("crosshair");
// expect(client.applyCursor).toHaveBeenCalledWith("crosshair");

const double = createMountayaMapDouble(fakeMap, { client: mountaya });
double.setLanguage("fr");
```

`createMountayaMapDouble` stands a `MountayaMap` over a fake MapLibre map: the layers, the
slots and the language it models read and write the fake, and a member outside that slice throws
a `MountayaElementsError` that names it. It models a map whose WebGL context is never lost: a
style switch is handed to the fake at once. A suite that holds a lost context holds it on a real
canvas.

## Installing and bundling

`maplibre-gl` and `@mountaya/client` are optional peers: npm fetches neither unless the install
line names it, and a map needs both. A peer is what keeps one copy of MapLibre in an
application, so its workers answer and its `instanceof` holds; two copies fail as a worker that
never answers rather than as an error.

The tile worker needs no configuration. MapLibre 6 loads its worker from an address it derives
from its own module, which after bundling names a file the build never wrote. This package
publishes the worker and points MapLibre at it unless `setWorkerUrl` was called first, which is
how you run your own copy.

The renderer stays out of every entry that does not draw: every subpath except `./editor`,
`./testing`, `./video` and `./view` is renderer-free, in its JavaScript and in its
declarations, so a worker computing bounds or a server deciding a layer's paint fetches no
WebGL. `./style` is the one exception in the declarations: its builders return MapLibre's style
objects, so type-checking it needs `maplibre-gl` installed. `./map-client`
publishes types alone. The other optional peers are reached by the entries that need them and by
no other:

| Optional peer | Reached by | Resolved |
| --- | --- | --- |
| `maplibre-gl` | the package root, `./editor`, `./testing`, `./video`, `./view` | when the entry is imported |
| `terra-draw`, `terra-draw-maplibre-gl-adapter` | `./editor` | when the entry is imported |
| `@maplibre/maplibre-gl-directions` | `./editor` | when the entry is imported |
| `mediabunny` | `./video` | when a recording starts |

"When the entry is imported" means the entry's bundle names the peer at its top, so the peer is
installed or the build fails. `./video` asks for `mediabunny` with `import()` as a recording
starts, and a recorder handed its own `encoderFactory` never asks. `./view` publishes
`MapLibreViewClient`, the map client with no edit engine, so a host that shows a map installs
none of the editor's peers, and `./video` publishes it again beside the flight it drives;
`./editor` publishes `MapLibreClient`, the same class with its edit engines.

In development the package warns once on the console for three setups that build, report ready and
throw nothing: a worker address no bundler resolved, a map whose stylesheet is not loaded, and a
container with no height or width. Each warning is a probe that reads a fact the browser holds and
makes no request, so it proves nothing about a setup it does not recognise: a worker address a
bundler rewrote that your server does not answer, a page that positions the map's canvas absolutely
by a rule of its own, a container hidden as the map loads (a closed dialog, a tab panel not shown)
and shown later with no size, and a production build served where no `process` exists and whose
bundler writes nothing over `process.env.NODE_ENV`, which is read as development. `inDevelopment` is
that reading, published for a package above this one.

## Troubleshooting

### The map mounts and draws no tile, with nothing thrown

MapLibre parses tiles in a worker, and this package points it at the worker file it publishes,
by an address a bundler is expected to resolve. Where nothing resolves it, the browser asks your
own server for an address it does not serve, and the map waits on a worker that never answers.
In development the console says so once and names the address. Vite resolves it, and so do
both of Next.js's bundlers, which is how `examples/studio-vite`, `examples/elements-video` and
`examples/next-app` build. The package's files served as they are published, from a CDN, need
nothing: the worker is beside them. For a build that does not resolve it, serve
`@mountaya/elements/maplibre-worker.mjs` from an address of your own and pass that address to
MapLibre's `setWorkerUrl` before the first map is built.

### The canvas, the attribution or a popup is laid out wrongly

The map's stylesheet is not loaded. It is what places the canvas inside its container, so
without it the canvas sits in the document's flow, the attribution is unstyled and a popup
renders as an unpositioned block. Import `@mountaya/elements/styles.css` once. The
`styles.css` of `@mountaya/elements-react` and of `@mountaya/studio-react` each contain it, so
an application that imports one of those imports nothing more. In development the console says
so once the map has loaded.

### The base map never arrives, or tiles stop arriving

The API refused one of the map's own requests, or one failed, and no call of yours rejects for
it. A refusal is an `accessrequired` event with the status and the address: a `401` for a
session token that expired or a key the API does not know, a `402` for an entitlement the
agreement does not include ([talk to us](https://mountaya.com/en/contact/) to add one), a `403`
for a resource the credential may not read. Every other failure is an `error` event. Attach both as
soon as the map is built ([What a map reports](#what-a-map-reports)): the layers manifest is
read before the style loads, and an event emitted while no handler is attached is not kept.
A 402 on the manifest (`GET /v1/tile-layers` on the Tile API) means the organization's agreement
does not include the Tile API, and a 403 that the key lacks `tiles`, or that the page is not one
of the organization's allowed domains. The API accepts a publishable key from a browser only on a
listed site, so a 403 on every request of a page names the page: list its host under
**Organization → Security** in the Mountaya app, and `localhost` with its port, such as
`localhost:5173`, while you develop. Under an agreement, Mountaya lists the sites, so
[tell us](https://mountaya.com/en/contact/) each host, and an owner or admin adds
`localhost` entries there themself.

### A build cannot resolve `terra-draw`, `@maplibre/maplibre-gl-directions` or `maplibre-gl`

The application imports an entry whose bundle names that package, and the package is an
optional peer, which npm does not fetch unasked. The table of optional peers under
[Installing and bundling](#installing-and-bundling) says which entry reaches which peer: install
the peers of the entries you import. An
application that draws nothing imports the renderer-free entries (`./geo`, `./profile`,
`./units` and the rest) and installs none of them. One that shows a map and never edits it takes
its map client from `./view` rather than `./editor`, and installs `maplibre-gl` alone.

### A type-check with `skipLibCheck: false` cannot find `@mountaya/client`

An entry whose declarations take wire types takes them from `@mountaya/client`: the itinerary
a profile reads, the locales a name is localized from, the shapes a search answers. The client
is an optional peer of this package, which npm does not fetch unasked, and with
`skipLibCheck: false` your compiler reads those declarations and reports the module it cannot
find. Install `@mountaya/client` at this package's version. Every one of those imports is
type-only, so none of the client reaches your bundle.

### A type-check with `skipLibCheck: false` cannot find `HTMLElement`

`./map-client`, the one renderer-free entry that reaches the map's shared types, names one DOM
type in its declarations: a marker's `render` answers the element a host builds, an
`HTMLElement`. With
`skipLibCheck: false` your compiler reads those declarations, and a program whose `lib` names
no DOM library, as a Node service's does, reports the name it cannot find. Add `"DOM"` to
`lib` in that program's `tsconfig.json`.

### A tile request leaves with no credential, or with one you did not expect

The transform attaches a credential to the requests it claims and to no other, and it claims by
origin and path, both parsed. A tile source on another host, or under a sibling path of the
tile-API base, is not claimed and leaves as MapLibre wrote it. Read the claim off the client:
`baseUrls.tiles` is the base the map hands the transform, and a map on a hand-built
`transformRequest` claims what its `origins` and `baseUrls` say. A claimed request that should
carry the page's session cookie needs a credential that asks for it, the client's cookie
credential or `cookie: true` on a hand-built transform: every other sends
`credentials: "omit"`, whatever a transform chained through `next` stated.

A base written as a path or as `""` claims requests on the page's own origin and no other. On a
page whose `<base>` element names another host, and in a frame at `about:blank`, a relative
request leaves for a host the page's address does not name: write the base as an absolute URL
there.

### A recording resolves with no `blob` and an `error` naming `mediabunny`

A recording never rejects: a run that fails resolves a result with `blob: null`,
`cancelled: false` and the `error` it stopped on, and here that `error` is a
`MountayaElementsError`. `./video` asks for its muxer as a recording starts, and `mediabunny`
is not installed. Install it, or pass the recorder an `encoderFactory` of your own.

### A recording resolves `cancelled: true` with `reason: "unavailable"`

Nobody cancelled it: the run could not start. A recording reads frames off the map's own
canvas, so it needs a pose to fly, a canvas of the minimum size, a 2D context to draw the
overlay on and a first frame that is not black. A black first frame is a map built without a
preserved drawing buffer: construct it with
`maplibre: { canvasContextAttributes: { preserveDrawingBuffer: true } }`. `recordPoses` states
the reason beside `cancelled: true`, `VideoFlightEngine.record()` answers
`{ ok: false, reason: "unavailable" }`, and a cancel states no reason.

### A recording goes out with no brand mark

The mark is an SVG `data:` URI, and a Content-Security-Policy whose `img-src` omits
`data:` blocks it: the recorder cannot load the image and records without it. Add `data:` to
`img-src`.

### A type-check rejects `import "@mountaya/elements/styles.css"` with `TS2882`

TypeScript checks a side-effect import, and has no declaration for a stylesheet. Vite and Next.js
declare one for the application; an application bundled by esbuild alone, or by another bundler
that ships no such declaration, states it in a `.d.ts` file of its own:
`declare module "*.css";`.

### A type-check rejects `placesToGeoJson` as a GeoJSON source's `data`

`placesToGeoJson`, `poisToGeoJson` and `matrixToGeoJson` answer a feature for every datum, and
one whose point names no place carries no geometry, as RFC 7946 allows, so the geometry they type
admits `null`. MapLibre's `GeoJSON.GeoJSON` type takes no feature without a geometry, and its
renderer draws nothing for one. Hand the source the features that have a geometry, each still
carrying its `mtyaIndex`: for places,
`features.filter((feature): feature is Feature<Point> => feature.geometry !== null)`.

### `npm install` fails with `ERESOLVE`

A peer cannot be satisfied by a single version. `@mountaya/client` is pinned to this package's
own version, since every `@mountaya/*` package is published together at one version: install
them all at the same one. `maplibre-gl` is a range, and a second package asking for a release
outside it (or a `maplibre-gl` you pinned yourself) fails the same way. That failure is the
guarantee working: two copies of the renderer would install cleanly and then fail as a worker
that never answers.

## Exports

Each table is one entry point, and every name in it is imported from that entry point; the first
column says where the package declares it, not a second import path. The subpaths the root does
not mirror are opt-in: the root publishes none of their names.

<!-- exports:start -->

<!-- Generated by scripts/generate/generate-readme-exports.mjs. Run `npm run generate:readme`. -->

#### `@mountaya/elements`

The root also publishes every export of `@mountaya/elements/data`, `@mountaya/elements/errors`, `@mountaya/elements/geo`, `@mountaya/elements/icons`, `@mountaya/elements/layers`, `@mountaya/elements/profile`, `@mountaya/elements/seams`, `@mountaya/elements/search`, `@mountaya/elements/style` and `@mountaya/elements/units`, listed under their own headings.

| Declared under | Values | Types |
| --- | --- | --- |
| engines | `CURSOR_LOCK_DATA_ATTRIBUTE`, `EDIT_CROSS_CURSOR`, `EDIT_GRAB_CURSOR`, `EDIT_GRABBING_CURSOR`, `EDIT_MOVE_CURSOR`, `MapEventEngine`, `MountayaMap`, `STREETVIEW_COVERAGE_LAYER`, `STREETVIEW_COVERAGE_SOURCE`, `STREETVIEW_COVERAGE_TILES`, `ZONE_CREATE_CURSOR`, `ZOOM_EASE_MS` | `MapEvents` |
| rules | `appendGlyph`, `beforeIdForRank`, `createTransformRequest`, `currentMapHash`, `ensureMapLibreWorker`, `inDevelopment` | `AnalysisHandle`, `AnalysisId`, `BoundaryDraft`, `BoundaryEditOptions`, `Camera`, `CameraConstraints`, `CameraPose`, `CategoryOverlays`, `CollectionDrawOptions`, `DataActivitySlug`, `DataLanguage`, `DataRangeType`, `DirectionsInput`, `DraftPhase`, `DrawOptions`, `FitBoundsOptions`, `GeocodeInput`, `GeometrySlot`, `IsochronesInput`, `ItineraryDrawOptions`, `LayerPatch`, `Layers`, `MapCredential`, `MapLibreOptions`, `MarkerOptions`, `MatrixDrawOptions`, `MatrixInput`, `MatrixMetric`, `MountayaMapEvent`, `MountayaMapEvents`, `MountayaMapOptions`, `MountedSpecification`, `MountOptions`, `Overlay`, `PoiCategory`, `PoisInput`, `QueriedFeature`, `RasterPaint`, `RawMap`, `Renderable`, `RequestTransform`, `RouteHazard`, `SearchInput`, `SearchTargetsInput`, `SegmentDraft`, `SegmentEditOptions`, `SegmentViaPromptEvent`, `SuggestionDrawOptions`, `SuggestionsInput`, `Terrain`, `TerrainVariant`, `TileLayer`, `TileSource`, `TileSourceType`, `TransformedRequest`, `TransformRequestOptions`, `Unsubscribe`, `WaypointDraftSnapshot`, `WaypointEditOptions`, `WaypointEngineDraftChange`, `WaypointPoiCapture`, `WaypointPoiSeed`, `ZoneDraft`, `ZoneEditOptions`, `ZoomRange` |
| `@mountaya/client` | none | `DirectionsResult`, `GeocodeResult`, `IsochronesResult`, `MatrixResult`, `PoisResult`, `SearchResult`, `SuggestionsResult` |
| `maplibre-gl` | `maplibregl` | none |

#### `@mountaya/elements/agent`

| Declared under | Values | Types |
| --- | --- | --- |
| engines | `AgentEngine` | `AgentEngineConfig`, `AgentEngineState`, `AgentObserver`, `AgentStreamPosition`, `ServerToolConfirmation`, `ToolActivityOutcome` |
| rules | `accumulateAssistant`, `answerQuestionEntry`, `appendActivityEntry`, `appendErrorEntry`, `appendQuestionEntry`, `appendSuggestionsEntry`, `appendUserEntry`, `appendWarningEntry`, `boundedInputJson`, `buildToolResultPayload`, `chooseSuggestionEntry`, `createAgentScriptedTransport`, `createConversationFaults`, `createConversationHost`, `isPinnedToBottom`, `MAX_TOOL_INPUT_CHARS`, `MAX_TOOL_RESULT_DATA_BYTES`, `mintEntryId`, `replaceAssistant`, `resolveAgentError`, `settleActivityEntry`, `settleOpenQuestionEntries`, `settleOpenSuggestionEntries`, `STICK_TO_BOTTOM_THRESHOLD_PX`, `toWireErrorCode` | `ActivityEntry`, `ActivityStatus`, `AgentBudgetCopy`, `AgentDraftWarning`, `AgentErrorCopy`, `AgentScriptedTransport`, `AgentToolContext`, `AssistantTurn`, `ConversationFaultCopy`, `ConversationFaults`, `ConversationFaultsConfig`, `ConversationHost`, `ConversationHostConfig`, `ConversationState`, `ConversationWriter`, `MessageEntry`, `PendingConfirmation`, `QuestionEntry`, `QuestionOption`, `RecoveryLookup`, `ScrollViewportGeometry`, `StateDelta`, `SuggestionCardCandidate`, `SuggestionsEntry`, `ToolDispatcher`, `ToolDispatchResult`, `ToolManifestEntry`, `ToolResultPayload`, `TranscriptEntry`, `TranscriptRole`, `WarningEntry` |

#### `@mountaya/elements/camera`

| Declared under | Values | Types |
| --- | --- | --- |
| engines | `defaultVideoFlightProfile`, `VideoFlightEngine` | `VideoFlight`, `VideoFlightMap`, `VideoFlightOptions`, `VideoFlightOutcome`, `VideoFlightProfile`, `VideoFlightRecording`, `VideoFlightStatus` |
| rules | `altitudeToZoom`, `aspectRatio`, `bearingDegBetween`, `BITRATE_MBPS_MAX`, `BITRATE_MBPS_MIN`, `bitrateForOutput`, `CAMERA_ASPECTS`, `CAMERA_BEARING_MODES`, `CAMERA_FPS`, `CAMERA_MODES`, `CAMERA_OUTPUT_FORMATS`, `CAMERA_RESOLUTIONS`, `cameraForBounds`, `cameraPlanGenerators`, `capturesSweptViewports`, `CINEMATIC_EYE_HEIGHT_METERS`, `clearanceStrideFor`, `createCameraPlan`, `cumulativeMeters`, `cursorAtFraction`, `DEFAULT_TARGET_DURATION_MS`, `DEFAULT_VIEWPORT_HEIGHT_PX`, `defaultCameraOutput`, `defaultCameraShot`, `elevationAtFraction`, `estimatedVideoSizeMb`, `generateChasePlan`, `generateCinematicPlan`, `generateDronePlan`, `generateHelicopterPlan`, `generateOverviewPlan`, `generateSmartPlan`, `groundMetersPerPixel`, `insertShotSorted`, `itineraryToRouteGeometry`, `measuredCameraPlanner`, `modeEyeHeightMeters`, `neutralDirectorPlan`, `planDurationMs`, `POINT_ZOOM`, `pointAtMeters`, `posePlanSignature`, `PROFILE_DESIGNS`, `QUALITY_TIERS`, `representativeStillFraction`, `resolveCameraTrack`, `resolveClearanceAdjustments`, `resolveFrameProgressions`, `resolveProfileSamples`, `resolveRouteMarkers`, `routeLengthMeters`, `sameRouteContent`, `slopeDegAtFraction`, `suggestVideoLengthMs`, `synchronousCameraPlanner`, `tangentBearingAtMeters`, `VIDEO_PRESETS_AVAILABLE`, `VIDEO_RECORDING_PHASES`, `videoPresets`, `viewportGroundSpanMeters`, `zoomControlsDisabled`, `zoomLimitReached`, `zoomToAltitude` | `BoundingBox`, `BoundsCamera`, `BoundsCameraOptions`, `CameraAspect`, `CameraBearingMode`, `CameraFps`, `CameraMode`, `CameraOutput`, `CameraOutputFormat`, `CameraPlan`, `CameraPlanGenerator`, `CameraPlanInput`, `CameraPlanner`, `CameraResolution`, `CameraShot`, `ClearanceAdjustment`, `ClearanceFrame`, `ClearanceOptions`, `GeneratorParams`, `LngLat`, `ProfileDesign`, `ProfileSample`, `ProfileSource`, `Quality`, `RecordingCamera`, `RecordOutput`, `RecordProfile`, `RouteCursor`, `RouteGeometry`, `SegmentSpan`, `ShotCamera`, `TerrainSampler`, `UnitFormatOptions`, `VideoPreset`, `VideoPresetTemplate`, `VideoProgress`, `VideoRecordingPhase`, `VideoRecordingResult`, `ZoomLimitReached` |

#### `@mountaya/elements/collab`

| Declared under | Values | Types |
| --- | --- | --- |
| engines | `CollabEngine`, `CollabListEngine`, `LIVE_SEGMENT_THROTTLE_MS`, `TrailingThrottle` | `CollabEngineConfig`, `CollabListEngineConfig`, `TrailingThrottleOptions` |
| rules | `COLLAB_RESOURCE_KINDS`, `createCollabScriptedTransport`, `emailLocalPart`, `peerDraftInitials` | `CollabApplyInput`, `CollabContext`, `CollabDispatch`, `CollabListTools`, `CollabResourceKind`, `CollabResourceRef`, `CollabScriptedTransport`, `CollabTools`, `PeerNameResolver`, `RecordedSignal`, `RecordedSubscribe`, `SignalResponder` |

#### `@mountaya/elements/data`

| Declared under | Values | Types |
| --- | --- | --- |
| engines | `invalidateItineraryResource`, `ItineraryResourceEngine` | `ItineraryResource`, `ItineraryResourceEngineOptions` |
| rules | `applySegmentGroups`, `fetchItinerary`, `groupIdForSegment`, `itineraryCharacteristics`, `itineraryGeometry`, `itinerarySegments`, `itineraryWaypoint`, `itineraryWaypoints`, `maxOrNull`, `minOrNull`, `ROAD_ACCESS_KINDS`, `roadAccessFeatures`, `roadAccessKindOf`, `SEGMENT_EDIT_MODES`, `SEGMENT_GROUP_ID_PREFIX`, `SEGMENT_GROUP_MIN_MEMBERS`, `segmentGeometries`, `segmentGroupOptionId`, `segmentIdsForOption`, `segmentsForSelection`, `sumOrNull`, `WAYPOINT_EDIT_MODES`, `waypointGeometries`, `waypointsForSelection`, `ZONE_LEVELS`, `ZONE_MODES` | `FetchItineraryOptions`, `ItineraryCharacteristics`, `ItinerarySegment`, `ItinerarySegmentGroup`, `ItinerarySegmentInput`, `ItinerarySource`, `ItineraryWaypoint`, `ItineraryWithDetails`, `ProfileCharacteristics`, `ProfileInput`, `RoadAccessKind`, `SegmentEditMode`, `Waypoint`, `WaypointEditMode`, `ZoneLevel`, `ZoneMode` |

#### `@mountaya/elements/editor`

| Declared under | Values | Types |
| --- | --- | --- |
| engines | `MapLibreClient` | `MapLibreClientOptions` |
| rules | `blankStyle`, `SEGMENT_ROUTE_REFUSED`, `ZONE_LEVELS`, `ZONE_MODES` | `BaseTerrainConfig`, `BoundaryDraft`, `BoundaryEditOptions`, `BoundingBox`, `ContextMenuZone`, `DraftPhase`, `FeatureHit`, `FeatureHoverHandlers`, `FeatureSubscriptionOptions`, `FitBoundsPadding`, `GeolocateResult`, `ItineraryEmphasis`, `ItineraryExclusions`, `ItineraryPreviewLine`, `ItineraryPreviewRender`, `ItineraryPreviewWaypoint`, `MapClient`, `MapConstraints`, `MapContextMenuEvent`, `MapPointerMove`, `MapViewport`, `MapViewportChange`, `OverlayFeature`, `OverlayZoomRange`, `PeerDraftEntity`, `PeerDraftKind`, `PoiInfo`, `PointPickChange`, `PointPickOptions`, `ProfileMarkerIcon`, `RecordingCamera`, `RecordOutput`, `RecordProfile`, `SearchHighlight`, `SegmentAnalyzeFn`, `SegmentDraft`, `SegmentEditMode`, `SegmentEditOptions`, `SegmentRoute`, `SegmentRouteAnalysis`, `SegmentRouteAnalysisEntry`, `SegmentRouteElevation`, `SegmentRouteFn`, `SegmentRouteOptions`, `SegmentRouteResult`, `SegmentViaPromptEvent`, `TileRequest`, `TileRequestTransform`, `VideoProgress`, `VideoRecordingPhase`, `VideoRecordingResult`, `VideoSeam`, `WaypointCursorOptions`, `WaypointDraftSnapshot`, `WaypointEditMode`, `WaypointEditOptions`, `WaypointEngineDraftChange`, `WaypointPoiCapture`, `ZoneDraft`, `ZoneEditOptions`, `ZoneLevel`, `ZoneMode` |

#### `@mountaya/elements/errors`

| Declared under | Values | Types |
| --- | --- | --- |
| rules | `errorFrom`, `MountayaElementsError`, `MountayaElementsForbiddenError`, `MountayaElementsNotFoundError`, `MountayaElementsRejectionError` | none |

#### `@mountaya/elements/geo`

| Declared under | Values | Types |
| --- | --- | --- |
| rules | `aspectCardinal`, `boundaryToBoundingBox`, `boundingBoxSpanMeters`, `boundingBoxToBoundary`, `boundingBoxToPolygon`, `boundsOf`, `boundsTuple`, `boundsWithPixelPadding`, `buildGeometryCollection`, `buildSegmentGeometry`, `decodeElevation`, `DIRECTIONS_VIA_COUNTER_THRESHOLD`, `DIRECTIONS_VIA_MAX`, `DIRECTIONS_VIA_MIN`, `distanceToSegmentMeters`, `EARTH_RADIUS_METERS`, `EFFECTIVE_MIN_ZOOM_FLOOR`, `EFFECTIVE_ZOOM_MIN_SPAN`, `effectiveZoomBounds`, `elevationTilesAt`, `extractLines`, `extractLineStrings`, `extractPoint`, `extractVias`, `flattenGeometries`, `formatLngLat`, `geometriesEqual`, `haversineMeters`, `LATITUDE_LIMIT`, `LONGITUDE_LIMIT`, `longitudeDelta`, `MAX_BOUNDS_MIN_PAD_DEG`, `MAX_BOUNDS_PAD_FRACTION`, `maxBoundsLongitudes`, `metersToRoute`, `normalizeBoundingBox`, `paddedMaxBounds`, `pointTuple`, `routeLines`, `SEARCH_LIMIT_MAX`, `SEGMENT_MIN_VIAS`, `segmentLineCoordinates`, `selectBoundary`, `slopeAspectFromNeighbours`, `specificationBounds`, `terrainFromElevationTiles`, `TILE_ZOOM_MAX`, `TILE_ZOOM_MIN`, `viewportBoundsFrom`, `WEB_MERCATOR_MAX_LAT`, `wrapLongitude`, `wrapLongitudePastRange`, `ZOOM_BUFFER` | `AspectCardinal`, `BoundingBox`, `ElevationEncoding`, `ElevationSource`, `ElevationTile`, `FitBoundsPadding`, `LngLat`, `MapViewport`, `SlopeAspect`, `TerrainNeighbours`, `TerrainReading`, `ZoomBounds` |

#### `@mountaya/elements/i18n`

| Declared under | Values | Types |
| --- | --- | --- |
| rules | `clampMapLanguage`, `dataLanguageFor`, `elementsStrings`, `elementsStringsPartial`, `formatDate`, `formatDateRange`, `inheritsWords`, `isPerLanguage`, `languageEndonym`, `localizedName`, `MAP_LANGUAGES`, `mergeSection`, `resolveBundle`, `resolveElementsStrings`, `scopeOf`, `translatedLanguages`, `videoOverlayStringsFor` | `AmenityStrings`, `Bundle`, `BundleLanguageOverrides`, `BundleOverrides`, `CardStrings`, `ControlStrings`, `DataLanguage`, `ElementsScope`, `ElementsScopeStatement`, `ElementsStrings`, `ElementsStringsOverrides`, `LayersStrings`, `MapLanguage`, `MountayaI18n`, `PartialDeep`, `PartialElementsStrings`, `PoiStrings`, `PreferencesStrings`, `ProfileStrings`, `ReadoutStrings`, `SearchStrings`, `StreetViewStrings`, `TableStrings`, `TooltipStrings`, `Translations`, `VideoOverlayStrings`, `WatermarkStrings`, `WaypointStrings` |

#### `@mountaya/elements/i18n/fr`

| Declared under | Values | Types |
| --- | --- | --- |
| rules | `frElementsStrings` | none |

#### `@mountaya/elements/icons`

| Declared under | Values | Types |
| --- | --- | --- |
| rules | `ACTIVITY_MARKER_PREFIX`, `activityMarkerIcon`, `allowedAttributes`, `AMENITY_GLYPHS`, `amenityGlyph`, `createIconProvider`, `DEFAULT_WAYPOINT_COLOR`, `DEFAULT_WAYPOINT_ICON`, `fallbackProvider`, `glyphPaint`, `lucideIconProvider`, `lucideUiIconProvider`, `parseGlyph`, `placeGlyph`, `UI_GLYPHS`, `USER_WAYPOINT_ICONS`, `watermarkArtwork`, `WAYPOINT_AMENITIES`, `WAYPOINT_AMENITY_GROUPS`, `WAYPOINT_FALLBACK_GLYPH`, `WAYPOINT_GLYPHS`, `WAYPOINT_ICON_GROUPS`, `WAYPOINT_ICON_PREFIX`, `WAYPOINT_PROPERTY_FORMATS`, `waypointIconImageId` | `AmenityGlyph`, `Artwork`, `GlyphElement`, `GlyphPaint`, `IconProvider`, `IconProviderOptions`, `ShapePaint`, `UiGlyph`, `UserWaypointIcon`, `WaypointAmenity`, `WaypointAmenityGroupId`, `WaypointGlyph`, `WaypointIconGroupId`, `WaypointPropertyFormat` |

#### `@mountaya/elements/layers`

| Declared under | Values | Types |
| --- | --- | --- |
| engines | `LayersSelectionEngine`, `ReadoutEngine` | `LayersSelectionEngineOptions`, `LayersSelectionSnapshot`, `LayersSelectionTarget`, `ReadoutEngineOptions`, `ReadoutOpen` |
| rules | `analysisProps`, `DIRECTIONS_LINE_COLOR`, `directionsToGeoJson`, `ENRICHMENT_CATEGORY_SLUG`, `findOverlay`, `hoveredItinerary`, `isEnrichmentCategory`, `isItineraryCasingLayer`, `ISOCHRONE_FILL_OPACITY`, `ISOCHRONE_LINE_COLOR`, `ISOCHRONE_LINE_WIDTH`, `ISOCHRONE_RAMP`, `isochroneColor`, `isochronesToGeoJson`, `ITINERARY_CASING_COLOR`, `ITINERARY_CASING_LAYER_SUFFIX`, `ITINERARY_CASING_OPACITY`, `ITINERARY_CASING_WIDTH_STOPS`, `ITINERARY_DASHED_OPACITY`, `ITINERARY_ENDPOINT_ICONS`, `ITINERARY_LINE_DASHARRAY`, `ITINERARY_LINE_SOURCE_LAYER`, `ITINERARY_LINE_WIDTH_STOPS`, `ITINERARY_POINT_SOURCE_LAYER`, `ITINERARY_RESTRICTION_SOURCE_LAYER`, `itineraryLineLayout`, `LayerRank`, `layersPanelPress`, `layersPanelSections`, `MATRIX_LINE_COLOR`, `MATRIX_LINE_MAX_WIDTH`, `MATRIX_LINE_MIN_WIDTH`, `MATRIX_LINE_OPACITY`, `matrixLineWidth`, `matrixToGeoJson`, `omtCategoryToPoiEnum`, `overlayInstant`, `paintZoomRange`, `PLACE_POINT_COLOR`, `placesToGeoJson`, `POI_RESULT_POINT_COLOR`, `POI_SOURCE_LAYER_NAMES`, `poiCategoryStyles`, `poiPanelNoteZoom`, `poiPanelRows`, `POIS_OVERLAY_SLUG`, `poiSourceLayers`, `poisToGeoJson`, `rankForTileLayer`, `readoutRows`, `RESULT_POINT_RADIUS`, `RESULT_POINT_STROKE_COLOR`, `RESULT_POINT_STROKE_WIDTH`, `roadAccessIconLayerIdOf`, `STREETVIEW_MIN_ZOOM`, `SUGGESTION_ALTERNATIVE_COLOR`, `SUGGESTION_ALTERNATIVE_DASHARRAY`, `SUGGESTION_ALTERNATIVE_OPACITY`, `SUGGESTION_CHOSEN_COLOR`, `suggestionsToGeoJson`, `tileSourceLayerRanks`, `TIME_WINDOW_FUTURE_HOURS`, `TIME_WINDOW_PAST_HOURS`, `timeSliderReadout`, `timeSliderRelease`, `timeSliderTicks`, `timeSliderWindow`, `timestampedSources`, `ZONE_DEFAULT_COLOR`, `ZONE_FILL_SOURCE_LAYER`, `zoneLevelColors`, `zoomIntoRange` | `HoveredItinerary`, `LayersPanelCategory`, `LayersPanelChoice`, `LayersPanelInput`, `LayersPanelPress`, `LayersPanelRow`, `LayersPanelSection`, `OverlayKind`, `PaintedLayers`, `PoiCategoryStyle`, `PoiPanelRow`, `PoiPanelRows`, `PoiPanelRowsInput`, `ReadoutCategoryLabel`, `ReadoutInput`, `ReadoutMeasure`, `ReadoutReading`, `ReadoutRow`, `TimeSliderReadout`, `TimeSliderTick`, `TimeSliderWindow`, `TimestampedSource` |

#### `@mountaya/elements/map-client`

| Declared under | Values | Types |
| --- | --- | --- |
| rules | none | `BaseTerrainConfig`, `BoundaryDraft`, `BoundaryEditOptions`, `BoundingBox`, `CameraPose`, `ContextMenuZone`, `DraftPhase`, `FeatureHit`, `FeatureHoverHandlers`, `FeatureSubscriptionOptions`, `FitBoundsPadding`, `GeolocateResult`, `ItineraryEmphasis`, `ItineraryExclusions`, `ItineraryPreviewLine`, `ItineraryPreviewRender`, `ItineraryPreviewWaypoint`, `MapClient`, `MapConstraints`, `MapContextMenuEvent`, `MapPointerMove`, `MapViewport`, `MapViewportChange`, `Overlay`, `OverlayFeature`, `OverlayZoomRange`, `PeerDraftEntity`, `PeerDraftKind`, `PoiInfo`, `PointPickChange`, `PointPickOptions`, `ProfileMarkerIcon`, `RecordingCamera`, `RecordOutput`, `RecordProfile`, `SearchHighlight`, `SegmentDraft`, `SegmentEditOptions`, `SegmentViaPromptEvent`, `TileRequest`, `TileRequestTransform`, `VideoProgress`, `VideoRecordingResult`, `VideoSeam`, `WaypointCursorOptions`, `WaypointDraftSnapshot`, `WaypointEditOptions`, `WaypointEngineDraftChange`, `ZoneDraft`, `ZoneEditOptions` |

#### `@mountaya/elements/navigation`

| Declared under | Values | Types |
| --- | --- | --- |
| engines | `NavigationEngine` | `NavigationEngineOptions`, `NavigationRouteSource`, `NavigationSnapshot` |
| rules | `followedRouteOf`, `NAVIGATION_INSTRUCTION_KEYS`, `NAVIGATION_STATUSES`, `navigationProgressAt`, `readDirectionsSteps`, `readItineraryDirectionsSteps`, `readItineraryRoute`, `stepInstruction` | `FollowedRoute`, `LngLat`, `ManeuverType`, `NavigationInstruction`, `NavigationInstructionKey`, `NavigationProgress`, `NavigationRemainder`, `NavigationRoute`, `NavigationStatus`, `NavigationStep`, `NavigationStepsReading` |

#### `@mountaya/elements/profile`

| Declared under | Values | Types |
| --- | --- | --- |
| rules | `activePointAt`, `amenityFilter`, `amenityName`, `amenityStacks`, `anchoredDomain`, `ASCENT_RAMP_STOPS`, `badgeFallback`, `bandValueAt`, `buildElevationPoints`, `buildElevationSeries`, `buildInfoBands`, `buildSlices`, `carriesElevation`, `chainGeometry`, `clampRange`, `classAt`, `classifySteepness`, `clearIntlCache`, `CLIMB_CATEGORIES`, `climbAt`, `climbCategoryFor`, `committedPaceOf`, `cullCrowdedLabels`, `cumulativeElevation`, `CURSOR_MARKER_GLYPH`, `cursorMarkerIds`, `curveSpans`, `curveStops`, `dateTimeFormat`, `DEFAULT_AMENITY_STACK_MAX`, `DEFAULT_READOUT_STATS`, `DEFAULT_SECTION_CHIP_STATS`, `DEFAULT_SEGMENT_TABLE_COLUMNS`, `DEFAULT_STAT_STRIP_STATS`, `DEFAULT_WAYPOINT_TABLE_COLUMNS`, `defaultUnits`, `DESCENT_RAMP_STOPS`, `detectClimbs`, `displayNames`, `displayToKilometersPerHour`, `distanceForSlice`, `distanceTicks`, `distanceToFraction`, `distanceUnitFor`, `dividesRoute`, `domainTicks`, `downsampleElevation`, `durationForSpeed`, `ELEVATION_NOISE_THRESHOLD_METERS`, `elevationAt`, `elevationUnitFor`, `EMBED_FIT_BASE_MARGIN`, `EMBED_PROFILE_ANALYSIS_HEIGHT`, `EMBED_PROFILE_ANCHOR_INSET`, `EMBED_PROFILE_CHARACTERISTICS_HEIGHT`, `EMBED_PROFILE_PANEL_CHROME`, `EMBED_PROFILE_SECTION_GAP`, `embedFitPadding`, `estimateProfileHeight`, `formatAltitudeRange`, `formatDistance`, `formatDuration`, `formatElevation`, `formatHumidity`, `formatNavDistance`, `formatNumber`, `formatPaceClock`, `formatProportion`, `formatSlope`, `formatSnowDepth`, `formatSnowfall`, `formatSpeed`, `formattedInstant`, `formatTemperature`, `GRADE_WINDOW_METERS`, `gradeAt`, `haversineMeters`, `hideCursorMarker`, `HIT_SLICES`, `isSegmentRowLit`, `isWebAddress`, `itinerarySegmentRows`, `itineraryWaypointRows`, `kilometersPerHourToDisplay`, `lineBetween`, `litSegmentId`, `MARKER_BELONGING_METERS`, `MARKER_PROXIMITY_METERS`, `MAX_PROFILE_POINTS`, `MIN_RANGE_SPAN_METERS`, `nearestPointIndexAt`, `nearestRoutePointIndexAt`, `numberFormat`, `paceClockNumberToMinutes`, `paceMinutesToClockNumber`, `parseAscentToMeters`, `parseDistanceToMeters`, `parsePaceClock`, `parseSpeedToKmh`, `placeOnCurve`, `placeSpans`, `PROFILE_BASELINE`, `PROFILE_BOTTOM_INSET`, `PROFILE_CHART_HEIGHT`, `PROFILE_LABEL_COLUMN`, `PROFILE_PANEL_MIN_GAP`, `PROFILE_PLOT_RIGHT_INSET`, `PROFILE_TOP_INSET`, `PROFILE_VIEWBOX`, `profileAreaPath`, `profileCharacteristics`, `profileDomain`, `profileLength`, `profileLines`, `profilePolyline`, `profileReadout`, `profileSpans`, `profileTotals`, `profileX`, `profileY`, `projectMarkers`, `projectWaypoints`, `rangeTotals`, `relativeTimeFormat`, `resolveCharacteristics`, `resolveProfileVisibility`, `resolveSpeedKmh`, `resolveWaypoints`, `rowAt`, `rowStandsFor`, `sectionChipCells`, `sectionGrade`, `segmentRowCell`, `segmentRowCursor`, `showCursorMarker`, `SLICE_WIDTH`, `SLOPE_COLOR_STOPS`, `slopeColors`, `slopeRampColor`, `speedUnitFor`, `splitDuration`, `statStripCells`, `STEEPNESS_OVERLAY_SLUG`, `STEEPNESS_THRESHOLDS`, `surfaceColors`, `toggleAmenity`, `trailDifficultyRank`, `WAYPOINT_PROXIMITY_METERS`, `waypointCard`, `waypointContactRows`, `waypointDeclaresNothing`, `waypointHeadline`, `waypointMediaLinkIsLink`, `waypointMediaLinks`, `waypointMediaPhotos`, `waypointPropertyIsLink`, `waypointPropertyValue`, `waypointRowCell`, `waypointRowCursor`, `waypointSummary`, `waypointTimingRows`, `wayTypeColors`, `writeLegEmphasis` | `AmenityFilter`, `AmenityStack`, `AxisLabelBox`, `BadgeSurface`, `ClimbCategory`, `ClimbSpan`, `CumulativeElevation`, `CursorMarkerMap`, `CursorMarkerPin`, `CursorMarkerPoint`, `CurveColor`, `CurveStop`, `DistanceTick`, `DurationForSpeedInput`, `ElevationDomain`, `ElevationPoint`, `ElevationSeries`, `EmbedProfileSections`, `FitBoundsPadding`, `HitSlice`, `IndexedInfo`, `InfoBand`, `ItineraryCharacteristics`, `ItinerarySegmentInput`, `ItinerarySegmentRow`, `ItinerarySegmentRowMetrics`, `ItinerarySegmentRowOverride`, `ItineraryWaypointRow`, `ItineraryWaypointRowMetrics`, `LegEmphasisMap`, `MarkerToProject`, `MeasurementFormatOptions`, `PlacedCutoff`, `PlacedDivider`, `PlacedSpan`, `PlacedWaypoint`, `PlacedWaypointMark`, `PlaceOnCurveInput`, `PlaceOnCurveValue`, `ProfileAnchor`, `ProfileCharacteristics`, `ProfileClass`, `ProfileInput`, `ProfileRange`, `ProfileReadout`, `ProfileReadoutOptions`, `ProfileSpan`, `ProfileTotals`, `ProfileVisibility`, `ProfileVisibilityInput`, `ProjectedMarker`, `ReadoutCell`, `ReadoutStat`, `ResolvedCharacteristics`, `RouteProfilePoint`, `SectionChipCell`, `SectionChipStat`, `SegmentRowCell`, `SegmentTableColumn`, `SlopeColorStop`, `SlopeRampStop`, `StatStripCell`, `StatStripCursor`, `StatStripStat`, `SteepnessClass`, `TableCursor`, `UnitFormatOptions`, `Waypoint`, `WaypointAt`, `WaypointCardFacts`, `WaypointCardField`, `WaypointCardRow`, `WaypointCardService`, `WaypointCardStringsLike`, `WaypointContactDetail`, `WaypointContactRow`, `WaypointDetails`, `WaypointLinkDetail`, `WaypointMediaDetail`, `WaypointMediaLink`, `WaypointOn`, `WaypointPhotoDetail`, `WaypointProjection`, `WaypointPropertyDetail`, `WaypointPropertyFormatDetail`, `WaypointRowCell`, `WaypointRowCellOptions`, `WaypointTableColumn`, `WaypointTimingDetail` |

#### `@mountaya/elements/seams`

| Declared under | Values | Types |
| --- | --- | --- |
| engines | `GeolocateControlEngine` | `GeolocateControlEngineOptions`, `GeolocateControlSnapshot`, `GeolocateControlTarget` |
| rules | `browserGeolocation`, `inertGeolocation`, `manualClock`, `repeatEvery`, `SEGMENT_ROUTE_REFUSED`, `systemClock` | `Clock`, `GeolocationFix`, `GeolocationFixOptions`, `GeolocationPermission`, `GeolocationSeam`, `SegmentAnalyzeFn`, `SegmentRoute`, `SegmentRouteAnalysis`, `SegmentRouteAnalysisEntry`, `SegmentRouteElevation`, `SegmentRouteFn`, `SegmentRouteOptions`, `SegmentRouteResult` |

#### `@mountaya/elements/search`

| Declared under | Values | Types |
| --- | --- | --- |
| engines | `SEARCH_DEBOUNCE_MS`, `SEARCH_TARGETS`, `SEARCH_VIEWPORT_REFRESH_MS`, `SearchEngine` | `SearchConfig`, `SearchEngineOptions`, `SearchFetch`, `SearchUnsubscribe`, `SearchViewport` |
| rules | `collectionRow`, `createSearchViewport`, `describePlace`, `describePoi`, `describeWay`, `describeZone`, `everySectionEmpty`, `firstActiveSection`, `highlightRanges`, `itineraryRow`, `pickTarget`, `placeRow`, `placeTitle`, `poiRow`, `poiTitle`, `SEARCH_FILTERS`, `SEARCH_LIMIT_MAX`, `searchFilterTargets`, `searchListState`, `SECTION_ORDER`, `sectionHasRows`, `sectionsForFilter`, `shownSearchSnapshot`, `splitByRanges`, `unansweredSearchSnapshot`, `wayRow`, `wayTitle`, `zoneRow` | `BoundingBox`, `CollectionRow`, `DataZoneLevel`, `FailedSearchSection`, `HighlightPart`, `ItineraryRow`, `MapViewport`, `MatchedRange`, `PlaceRow`, `PoiRow`, `SearchCameraSource`, `SearchFilter`, `SearchHighlight`, `SearchLabel`, `SearchLabelResolver`, `SearchListState`, `SearchListStatus`, `SearchOwed`, `SearchPick`, `SearchPickCamera`, `SearchRow`, `SearchRowPayload`, `SearchRowPayloadCollection`, `SearchRowPayloadItinerary`, `SearchRowPayloadPlace`, `SearchRowPayloadPoi`, `SearchRowPayloadWay`, `SearchRowPayloadZone`, `SearchRowSecondary`, `SearchSection`, `SearchSectionState`, `SearchSnapshot`, `SearchTargetName`, `SearchWording`, `UnitFormatOptions`, `WayRow`, `ZoneRow` |

#### `@mountaya/elements/style`

| Declared under | Values | Types |
| --- | --- | --- |
| engines | `OrganizationReadEngine` | none |
| rules | `applyLanguageToStyle`, `applySpecification`, `assignDistinctColors`, `BASEMAP_ATTRIBUTION`, `clampMapLanguage`, `DEFAULT_SEGMENT_COLOR`, `defaultMapPaint`, `itineraryCasingSpec`, `itineraryDashedLineSpec`, `itineraryLineSpec`, `languageEndonym`, `LIVELY_PALETTE`, `MAP_LANGUAGES`, `organizationWatermark`, `panelLayout`, `pickLivelyColor`, `removeSpecification`, `resolveMapPaint`, `roadAccessColors`, `roadAccessGlyph`, `segmentColorAt`, `tileLayerSpec`, `tileSourceSpec`, `zoomInterpolatedWidth` | `ApplySpecificationOptions`, `ItineraryLineOptions`, `LanguageStyleTarget`, `MapLanguage`, `MapPaint`, `MapPaintOverrides`, `OrganizationReadState`, `PanelFrame`, `PanelLayout`, `StyleTarget`, `TileSpecification`, `WatermarkPage`, `WatermarkPlacement` |

#### `@mountaya/elements/testing`

| Declared under | Values | Types |
| --- | --- | --- |
| testing | `activityCatalog`, `createMapClientSpy`, `createMapClientStub`, `createMountayaMapDouble`, `emptyLocales` | `ActivityCatalogEntry`, `MapFeatureHit`, `MountayaMapDoubleOptions`, `SpyFactory` |

#### `@mountaya/elements/timezone`

| Declared under | Values | Types |
| --- | --- | --- |
| rules | `timezoneViewport` | `MapViewport` |

#### `@mountaya/elements/units`

| Declared under | Values | Types |
| --- | --- | --- |
| rules | `convertDataSize`, `convertDuration`, `convertLength`, `convertProportion`, `convertSlope`, `convertSpeed`, `convertTemperature`, `DEGREES_PER_TURN`, `DEGREES_TO_RADIANS`, `isPaceUnit`, `METERS_PER_KILOMETER`, `MILLISECONDS_PER_SECOND`, `MINUTES_PER_HOUR`, `preferenceChoices`, `preferencePress`, `RADIANS_TO_DEGREES`, `SECONDS_PER_HOUR`, `SECONDS_PER_MINUTE`, `UNIT_LENGTHS`, `UNIT_PACES`, `UNIT_SLOPES`, `UNIT_TEMPERATURES` | `DataSizeUnit`, `DurationUnit`, `LengthUnit`, `PreferenceChoice`, `PreferenceField`, `PreferenceOption`, `PreferencePress`, `ProportionUnit`, `SlopeUnit`, `SpeedUnit`, `UnitLength`, `UnitPace`, `UnitSlope`, `UnitTemperature` |

#### `@mountaya/elements/video`

| Declared under | Values | Types |
| --- | --- | --- |
| engines | `buildVideoFocusMarkerElement`, `MapLibreViewClient`, `VideoRunEngine` | `MapLibreClientOptions` |
| rules | `alongFlight`, `buildProfileCurve`, `createCanvasFrameCapture`, `createCanvasSurface`, `ensureOverlayFonts`, `MAX_TILE_CACHE_SIZE`, `OVERLAY_FONT_FAMILY`, `previewPoses`, `profileOverlayDesigns`, `recordPoses`, `resolveBitrateBps`, `resolveDimensions`, `videoOverlayStringsFor`, `WATERMARK_INSET_PX`, `WATERMARK_REFERENCE_SHORT_SIDE`, `WATERMARK_URL`, `WATERMARK_WIDTH_PX` | `CanvasSurfaceOptions`, `FrameCapture`, `MarkerPixel`, `NormalizedPoint`, `PreviewMap`, `PreviewPosesArgs`, `ProfileCurve`, `ProfileRenderer`, `RecorderSeams`, `RecorderSurface`, `RecordingMap`, `RecordPosesArgs`, `VideoDimensions`, `VideoOverlayStrings` |

#### `@mountaya/elements/view`

| Declared under | Values | Types |
| --- | --- | --- |
| engines | `MapLibreViewClient` | `MapLibreClientOptions` |

<!-- exports:end -->

## Contributing

Published from
[`mountaya/sdk-typescript`](https://github.com/mountaya/sdk-typescript).
`src/icons/rules/lucideMarkers.gen.ts`, `src/icons/rules/lucideUi.gen.ts` and the exports table
above are generated: run
`npm run generate:glyphs` and `npm run generate:readme` rather than editing them. Both are
checked by `npm run lint`.

[CONTRIBUTING.md](../../CONTRIBUTING.md) covers the setup, the rest
of the gates, and what the guard tests are guarding. [CHANGELOG.md](CHANGELOG.md) is what
changed. A security issue goes to the address in [SECURITY.md](../../SECURITY.md), not to an
issue.

## Licence

Published under the Mountaya SDK License: source-available, for use with the Mountaya services
while an agreement with Mountaya is in force. The terms are in [LICENSE.txt](LICENSE.txt), with a
French translation in [LICENCE.fr.txt](LICENCE.fr.txt).

The work this package bundles from other projects is listed, with each project's licence, in
[THIRD-PARTY-NOTICES.txt](THIRD-PARTY-NOTICES.txt).
