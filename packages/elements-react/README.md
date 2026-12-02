# @mountaya/elements-react

React elements for Mountaya: the map, its controls, and the surfaces that read Mountaya data
without one.

```bash
npm install @mountaya/elements-react @mountaya/elements @mountaya/client maplibre-gl@6.20.0 react
```

`@mountaya/elements` and `react` are required peers of this package, so npm installs them whether
or not you type them. `maplibre-gl` is an optional peer, and a map needs it: every entry that
draws one imports it, so it is on the line. An application that renders only the canvas-free
elements of `@mountaya/elements-react/elements` (a profile in a dashboard, a roadbook table)
leaves it out. `@mountaya/client` is an optional peer of `@mountaya/elements`, which reads it for
its types alone, and a map needs one all the same: `MapView` requires a `client`, which carries
the credential every tile request is sent with. So it is on the line too.

`maplibre-gl` is named at the release `@mountaya/elements` builds its map worker from, so the
renderer and the worker agree. The peer range is `^6.10.0`, for an application that already
holds a renderer; the elements warn on the first map where the two differ.

You never construct `maplibre-gl`: `@mountaya/elements` does, and authenticates every request it
makes. Peer rather than dependency is what guarantees there is one copy of it on the page, since
npm must resolve a single version satisfying every constraint in the tree or fail outright. Its
own README covers reaching past the façade, for the rare surface that has to.

## A map

```tsx
import { Mountaya } from "@mountaya/client";
import { MapView } from "@mountaya/elements-react";
import "@mountaya/elements-react/styles.css";

const client = new Mountaya({ credential: { publishableKey: "pk_…" } });

export const Map = () => <MapView center={[6.86, 45.83]} client={client} zoom={12} />;
```

Three lines of markup and a client. `MapView` constructs the renderer, authenticates every tile
request the style makes, and sizes itself to whatever you put it in: there is no provider to
mount and no imperative setup, because a map with nothing on it needs neither.

The client's publishable key carries the `tiles` scope, which reads the layers manifest, the Tile
API's own catalog at `GET /v1/tile-layers`, and every tile the map draws. The `fit` of
`setItinerary` reads the itinerary's geometry, and takes the `publishing` scope as well.

## A map with controls

Controls placed inside `MapView` sit on the map, and read it with nothing else to write:

```tsx
import { Mountaya } from "@mountaya/client";
import { MapControls, MapView } from "@mountaya/elements-react";
import "@mountaya/elements-react/styles.css";

const client = new Mountaya({ credential: { publishableKey: "pk_…" } });

export const Map = () => (
  <MapView center={[6.86, 45.83]} client={client} zoom={12}>
    <MapControls compass geolocate layers preferences zoom />
  </MapView>
);
```

`MapView` renders its children inside its own container once the map is ready, under a
`MountayaElementsProvider` that states the map, and the `client` where no enclosing provider
states one, so an `<ItineraryProfile itineraryId>` among them resolves through it too. Every
other seam (glyphs, words, tokens) is the enclosing provider's.

A control placed outside the map, in a sidebar or a toolbar of your own, reads the map from a
provider you mount, handed the map `onReady` gives back. The stack is positioned against the
nearest positioned ancestor, so where the stack sits beside the map, the two share one, sized and
`position: relative`:

```tsx
import { useState } from "react";

import { Mountaya } from "@mountaya/client";
import type { MountayaMap } from "@mountaya/elements";
import { MapControls, MapView, MountayaElementsProvider } from "@mountaya/elements-react";
import "@mountaya/elements-react/styles.css";

const client = new Mountaya({ credential: { publishableKey: "pk_…" } });

export const Map = () => {
  const [map, setMap] = useState<MountayaMap | null>(null);

  return (
    <MountayaElementsProvider map={map}>
      <div style={{ height: 480, position: "relative" }}>
        <MapView center={[6.86, 45.83]} client={client} onReady={setMap} zoom={12} />
        <MapControls compass geolocate layers preferences zoom />
      </div>
    </MountayaElementsProvider>
  );
};
```

`@mountaya/elements-react/styles.css` is the one stylesheet, and every snippet above imports it.
It carries the renderer's rules and then the elements' own, in cascade order, so
`@mountaya/elements/styles.css` is not a second import. Without it the canvas, the attribution
and the popups are laid out wrongly and every control renders unstyled, which looks like a
broken build and is a missing import. In development the map says so once in the console.

Every chunk this package ships is marked `"use client"`, so a React Server Components
application can import from any entry point inside a server tree without writing a wrapper
module first. The elements still render on the client (a WebGL canvas has nowhere
else to go), and the directive is how the bundler is told that, instead of reporting it
against your file.

## An itinerary on the map, under a session token

An organization's own draft itineraries are read with a session token naming a member beside the
key; a token minted without `user_id` reads what the key alone does, the published ones. A token
lives minutes. So the client an application builds over its own data takes `useSessionToken`'s
`session` as its session token: the map mounts at once, a request made before the first token
waits for it, and a token that rotates reaches the next request with nothing rebuilt:

<!-- example: examples/elements-react-map/src/ItineraryMap.tsx -->
```tsx
import { useEffect, useState } from "react";

import { useSessionToken } from "@mountaya/client-react";
import { Mountaya } from "@mountaya/client/browser";
import { MapControls, MapView, useMountayaMap } from "@mountaya/elements-react";

/**
 * Mints the session token. Minting takes the secret key, so your server does it: this endpoint
 * calls `POST /v1/sessions` with `{ publishable_key }` and returns the
 * `{ token, expires_at, user_id }` it receives. The hook asks again before the token expires, and after a mint that rejects.
 */
const mintSession = async () => {
  const response = await fetch("/api/mountaya-session");
  if (!response.ok) {
    throw new Error(`The session endpoint answered ${response.status}.`);
  }

  return response.json();
};

/** What a rejected call says, as a sentence the page can show. */
const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/** A call for one itinerary that rejected, and what it said. */
interface Rejection {
  readonly itineraryId: string;
  readonly message: string;
}

interface DrawnItineraryProps {
  readonly itineraryId: string;
  /** Hears the call for `itineraryId` reject. */
  readonly onError: (rejection: Rejection) => void;
}

/** Draws the itinerary on the map it is placed in, and frames it. */
const DrawnItinerary = ({ itineraryId, onError }: DrawnItineraryProps) => {
  const map = useMountayaMap();

  useEffect(() => {
    if (map === null) {
      return;
    }

    // One call draws the itinerary and frames it: no closer than `maxZoom` however short it is,
    // and with no ease, since this is where the itinerary opens and not a move a reader asked
    // for. The call is yours and rejects as calls do: `onError` and `onAccessRequired` on the map
    // carry only what no call of yours could reject.
    const drawing = new AbortController();
    map
      .setItinerary(itineraryId, {
        fit: { duration: 0, maxZoom: 15, padding: 48 },
        signal: drawing.signal,
      })
      .catch((error: unknown) => {
        // Aborting withdraws the call, which then rejects with the abort: an itinerary that is
        // not the one on screen is neither drawn nor framed, and says nothing about this one.
        if (!drawing.signal.aborted) {
          onError({ itineraryId, message: messageOf(error) });
        }
      });

    return () => drawing.abort();
  }, [itineraryId, map, onError]);

  return null;
};

interface ItineraryMapProps {
  readonly itineraryId: string;
  readonly publishableKey: string;
}

/**
 * The itinerary's map, under a session token that rotates.
 *
 * One client for the component's life, built over `session`: a request made before the first
 * token waits for it, so the itinerary's first read is the token's: the draft for a token naming
 * a member, and the last publication for one minted without `user_id`. A refresh reaches the next
 * tile and the next read with no client and no map rebuilt. The map mounts at once, and its
 * children render on it once it is ready, under a provider that states it.
 */
export const ItineraryMap = ({ itineraryId, publishableKey }: ItineraryMapProps) => {
  const { error, session } = useSessionToken({ mint: mintSession });
  const [mountaya] = useState(
    () => new Mountaya({ credential: { publishableKey, sessionToken: session } }),
  );
  // A call for the itinerary on screen rejects, and the map reports a request of its own. The
  // first is about one itinerary and goes with it; the second stays until the map reports again.
  const [rejection, setRejection] = useState<Rejection | null>(null);
  const [report, setReport] = useState<string | null>(null);

  // A mint that fails is tried again on a schedule, and says so until one lands.
  const problem =
    (rejection?.itineraryId === itineraryId ? rejection.message : null) ??
    report ??
    (error === undefined ? null : messageOf(error));

  return (
    <>
      <MapView
        client={mountaya}
        onAccessRequired={({ status, url }) => setReport(`The API answered ${status} for ${url}.`)}
        onError={(failure) => setReport(failure.message)}
      >
        <MapControls compass geolocate layers preferences zoom />
        <DrawnItinerary itineraryId={itineraryId} onError={setRejection} />
      </MapView>
      {problem === null ? null : <p role="alert">{problem}</p>}
    </>
  );
};
```

That block is `examples/elements-react-map/src/ItineraryMap.tsx`, byte for byte, and
`npm run dev --workspace @mountaya/example-elements-react-map` runs it. `useSessionToken` is
`@mountaya/client-react`'s, which this package does not install: a page that mints takes
`@mountaya/client-react` and `@tanstack/react-query` beside the install line above.

`setItinerary` draws the itinerary from its tiles and leaves the camera where it is unless
`fit` asks: with it, the map reads the itinerary's geometry through the client beside the
tiles and frames the camera as the drawing reaches the map, with the padding, zoom ceiling and
duration `fit` states. When the id changes, the component aborts the call it made for the
previous itinerary. The map withdraws that call, so it draws and frames nothing, and the call
rejects with the abort. A rejection is kept with the itinerary id it was for, so the page shows
one only for the itinerary on screen.
[State moves one way](#state-moves-one-way) says why the map lives through
every refresh, and [What the map reports](#what-the-map-reports) what reaches `onError` and
`onAccessRequired`.

## Search and Street View compose into the stack

`SearchControl` and `StreetViewControl` are published, and neither is a flag on
`<MapControls>`: the stack's flags are square chips, and neither of these is one. Search is a
panel-width bar with its results under it, and the pegman is dragged onto the map. Compose each
into the stack's children, as `MapControls.Search` and `MapControls.StreetView` (the same
components under the stack's name): each takes the stack's corner, and reads the map out of
context like everything else.

```tsx
<MountayaElementsProvider map={map}>
  <MapView center={[6.86, 45.83]} client={client} onReady={setMap} zoom={12} />
  <MapControls compass layers position="top-left" zoom>
    <MapControls.Search />
    <MapControls.StreetView googleMapsApiKey="AIza…" onOpen={setPanorama} />
  </MapControls>
</MountayaElementsProvider>;
```

Outside a stack neither positions itself. `SearchControl` takes a `className` for your layout,
and `StreetViewControl` is positioned by whatever wraps it.

A control, a panel or a profile part mounted outside its element root declares the `--mtya-*`
block itself, with the root's values, so it is sized and coloured wherever it is placed. Its own
`style` and `className` theme it, as they theme a root. The stack opens its tooltips and panels
over the map from whichever corner `position` names: toward the map's centre line from a
`top-left` or `bottom-left` stack, and upward from a bottom one.

`<SearchControl>` needs no other prop. With a map in context it routes each round through the
map's own `search`, then moves the camera onto the result you pick and draws it with the map's
`setSearchHighlight`, in your accent; `onSelect` suppresses both and `onSearch` replaces the
transport, on the same terms as every other `on*`.
`query` and `viewportScope` are each controlled by their value: supplied, the application owns
it and `onQueryChange` or `onViewportScopeChange` asks for the change, and with the handler
alone the control keeps its own state and the handler observes.

A result's second line is worded for the reader. `units` states every figure in the list, an
itinerary's length as much as the distance to a hut, and `wording` takes the `SearchWording` of
`@mountaya/elements/search`: its `resolveLabel` answers the word a category or a way's tag
reads as in your language, and a value it has no word for reads as its English title.
`useSearch` takes the same `wording`.

```tsx
<SearchControl
  units={units}
  wording={{
    resolveLabel: ({ kind, value }) =>
      kind === "poiCategory" && value === "HUT" ? "Refuge" : null,
  }}
/>;
```

`useSearch` is exported beside it for an application rendering the rows through its own
components. It is a binding rather than an implementation: the debounce, the abort discipline, the
live area refresh and the widen-once fallback are `SearchEngine` in
`@mountaya/elements/search`, which is also where `SearchFetch` and `SearchViewport` are declared.

`<StreetViewControl>` takes exactly one of `onOpen` and `onDrop`, and the Maps key is yours
rather than ours: Street View is Google's product, billed to whoever asks for it. The handle is
dragged onto the map, and a press that does not drag, or Enter or Space on the focused handle,
opens Street View at the map's centre through the same corridor gate and coverage check. Escape
while the handle is held ends the drag with no drop. Given
neither a key nor an `onDrop` it renders nothing at all, because a handle whose every drop must
fail is worse than an absent one. Its loader is an **optional** peer reached through a dynamic
import, so an application that never mounts this control never installs Google's SDK. Vite and
both of Next.js's bundlers build with the loader absent, and
[Troubleshooting](#troubleshooting) has the warning webpack prints.

A drop made with a key and without the loader installed is refused like a drop where Google
holds no imagery, since nothing can be opened. `onError` is where the two are told apart: it is
called with the error that names the install, with Google's own when its library fails to load,
and with Google's own when its service refuses the coverage check (a key it does not accept, a
quota). Without it, the missing peer is written once to the console of a development build.

`checkStreetViewCoverage([lng, lat], key)` asks the same question for a surface of your own, a
context menu offering Street View at a point, and answers `false` where it cannot tell.

A surface of your own that shows a panorama calls `loadStreetViewLibrary(key)` first. It
configures the Maps JavaScript API with your key once for the page, the same configuration the
control's coverage check uses, and resolves with no value once the library has loaded; you take
the library from `@googlemaps/js-api-loader`:

```ts
/// <reference types="google.maps" />

import { importLibrary } from "@googlemaps/js-api-loader";
import { loadStreetViewLibrary } from "@mountaya/elements-react";

export const openPanorama = async (apiKey: string, node: HTMLElement) => {
  await loadStreetViewLibrary(apiKey);
  const { StreetViewPanorama } = await importLibrary("streetView");

  return new StreetViewPanorama(node, { position: { lat: 45.85, lng: 6.88 } });
};
```

No declaration this package ships names the `google` namespace, so importing it adds no global
`google` to your program: the reference above is yours, in the file that draws the panorama.
`@types/google.maps` is an optional peer, needed only there and to compile this package's source
rather than its declarations.

## An elevation profile, with no map anywhere

`map` on the provider is optional, and this is what it is optional for. Give
`<ItineraryProfile>` an itinerary id and it draws that itinerary's elevation in a dashboard
card, a sidebar, a report, a print view. Nothing here needs a canvas, a WebGL context or a tile
request, and the two imports below say so, because neither entry point brings a renderer.
`./headless` is where the provider comes from when you are not drawing a map through it.

```tsx
import { ItineraryProfile } from "@mountaya/elements-react/elements";
import { MountayaElementsProvider } from "@mountaya/elements-react/headless";
import "@mountaya/elements-react/styles.css";

<MountayaElementsProvider client={client}>
  <ItineraryProfile
    itineraryId="itin_abc"
    stats={["distance", "ascent", "descent", "elevation"]}
    units={{
      language: "fr",
      length: "metric",
      pace: "per-time",
      slope: "percentage",
      temperature: "celsius",
    }}
  />
</MountayaElementsProvider>;
```

**`itineraryId` is how data reaches the element**, and one request answers all of it: the
geometry, the server's own figures, the authored legs and the itinerary's places arrive together.
A caller already holding the chain passes `segments` instead, as it does to the segment table,
and that chain is also the curve. No prop carries a curve of its own, since it could only
disagree with the chain.

Elevation is the third coordinate of each position, so **an itinerary that carries one already
carries its own profile**: nothing is requested for the curve itself. The geometry it walks may
be a `LineString`, a `MultiLineString`, a `GeometryCollection` at any depth, a `Feature` or a
`FeatureCollection`: every line lands on one distance axis, and anything that is not a line is
ignored, which is what lets a directions segment profile correctly without being unwrapped
first.

A vertex with no third coordinate advances the distance but draws no point, so a partially 3D
itinerary bridges its gap rather than breaking in two. A fully 2D itinerary still states its length
beside an empty chart. So does an id still resolving, and an element given no id at all: a
surface waiting on a fetch keeps its layout.

### Everything beyond the curve is opt-in

A distance axis, per-section stat chips, a hover card, computed colouring and a zoom navigator
all ship, and every one of them is off until you ask.

```tsx
<ItineraryProfile
  axis={{ x: { ticks: 8 }, y: true }}   // distance scale with place names; elevation gridlines
  curveColors={{ mode: "slope" }}       // or { mode: "classify", classes } or your own spans
  itineraryId="itin_abc"
  navigator                             // a range strip with two handles, under the chart
  sections                              // one chip per leg, positioned over the stretch it states
  tooltip                               // a card at the cursor: class, grade, cumulative climb
/>
```

`axis={true}` means `{ y: true }` and nothing else: an x-axis is a layout decision, so it is
never turned on for you.

**Zooming is a projection, not a slice.** `range` (or `defaultRange`) narrows what is drawn by
re-projecting the same samples, so the curve keeps its resolution, sample indices stay stable,
and the totals above it still describe the whole itinerary. `onRangeChange` is additive: it reports
the drag, it does not suppress it.

**A chip is pressable where you listen.** `onSegmentClick` is handed the id of the leg a chip
stands for, the group's own id for a collapsed run of legs, as the segment table's rows hand it,
so handing it back as `highlighted` lights that leg. The press writes nothing to the map, and a
`disabled` profile presses nothing. Left unset, the chips are text.

### The itinerary's places, doing two jobs

An itinerary carries places, and they are not all the same kind of place. A named one ends a
section: it labels the axis, bounds a chip, and makes a table row. An unnamed one is a pin on
the curve and nothing more. That is the default, from the name alone:

```tsx
const places = [
  { id: "col", lngLat: [6.9, 45.9], name: "Col de la Seigne" }, // divides AND pins
  { id: "water-1", lngLat: [6.88, 45.87] },                     // pins only
  { id: "start", distance: 0, name: "Chamonix", pin: false },   // divides only
];
```

`divides` and `pin` override that per entry, and `metrics` on a waypoint states authoritative
figures for the section ending there (a published cut-off distance or an official climb),
which the derived numbers give way to, field by field. The elements read their places off the
resolved itinerary, so the three overrides are reachable through `placeOnCurve` and the parts
below rather than as a prop.

Coordinates are projected onto the itinerary, so a hut beside the path rather than exactly on it
still finds its place, and an itinerary that doubles back past one gets a row **per pass**. A
`distance` is taken as given, for a place that is exact by construction: an official kilometer
marker is a distance, not a coordinate.

## An itinerary as a roadbook

**A row is a segment.** `<ItinerarySegmentTable>` states each of the itinerary's authored legs, in
the order it runs: the name someone gave the leg, the figures the server computed for it, the
cumulative over the leg's own, and a sparkline of the whole itinerary with this leg's stretch
lit. A collapsed segment group is one row, as it is in Mountaya's own editor.

```tsx
import { ItinerarySegmentTable } from "@mountaya/elements-react/elements";

<ItinerarySegmentTable
  columns={[
    "segment",
    "profile",
    "distance",
    "elevation",
    { align: "end", cell: (row) => cutoffAt(row.id), header: "Cut-off time", id: "cutoff" },
  ]}
  itineraryId="itin_abc"
/>;
```

**A row is a place** in its companion. `<ItineraryWaypointTable>` states the same itinerary as the
waypoints it passes: one row per place per pass, with the services each offers, when it closes,
and the arrival band it publishes. The two answer different questions rather than one question
twice, which is why they are two elements and not a mode:

```tsx
import { ItineraryWaypointTable } from "@mountaya/elements-react/elements";

const cutoffTime = new Intl.DateTimeFormat("en", { timeStyle: "short", timeZone: "Europe/Paris" });
const formatCutoffAt = (instant: Date): string => cutoffTime.format(instant);

<ItineraryWaypointTable
  columns={["waypoint", "distance", "elevation", "amenities", "cutoff"]}
  formatCutoffAt={formatCutoffAt}
  itineraryId="itin_abc"
/>;
```

A cut-off is an instant, and stating one needs a time zone, which is the application's.
`formatCutoffAt` is handed the instant the cut-off names, and a cut-off that names none is written
as it stands. Without `formatCutoffAt` no cut-off is shown, in this table, in `<ItineraryProfile>`
and on `<WaypointCard>` alike.

`segment`, `profile`, `distance` and `elevation` are the defaults. `altitude` (a band, not a
point), `duration` and `difficulty` ship and are off, because each is empty on an itinerary that
does not carry it and three blank columns read as a broken table.

**Custom columns are the point.** They go in the same ordered list the built-in ones do, so you
reorder, drop and interleave rather than being handed ours followed by yours. A cell callback
receives the whole row and the units the built-in cells are drawing in, so a pace you compute
cannot contradict a distance beside it.

**Nothing here is projected.** Each row's stretch is measured from its own leg's geometry, so the
legs tile the curve exactly and its figures are the server's rather than a re-derived estimate.
Give it an `itineraryId` and it resolves the chain itself; a caller already holding one passes
`segments` instead.

Below about 44rem **of the element's own width**, not the viewport's, each row becomes a
stacked card, custom columns included. An embeddable element does not know the page it lands
in, and a table in a 360px sidebar on a large monitor is exactly the case a viewport query gets
wrong.

The table and the chart derive their rows through one function, off one continuous walk of
the elevation series. That is what makes the last row's cumulative climb equal the figure the
profile states above it: two renderings of one derivation rather than two derivations that
usually agree.

It does not sort, and that is a decision: an itinerary table is ordered by distance along the
itinerary, and reordering it makes both the distance delta and the lit sparkline lie.

## One prop instead of a fetch

Give the provider a client and every element resolves an itinerary itself (geometry, figures and
waypoints) in a single round trip, shared between them:

```tsx
<MountayaElementsProvider client={client}>
  <ItineraryProfile itineraryId="itin_abc" sections tooltip />
  <ItinerarySegmentTable itineraryId="itin_abc" />
  <ItineraryWaypointTable itineraryId="itin_abc" />
</MountayaElementsProvider>;
```

One request, however many of them name it: the resource is resolved once per id and shared.
`<ItinerarySegmentTable>` still accepts `segments` for a caller already holding the chain, and
that wins over an id, as `waypoints` does on the waypoint table; `<ItineraryProfile>` takes the
id and nothing else. `onError` reports a failure and the element renders its empty state.

`useItineraryResource` is the hook behind these elements, exported from
`@mountaya/elements-react/elements` for an element of your own. It binds
`ItineraryResourceEngine` from `@mountaya/elements/data`, which owns the shared cache and the
resolve lifecycle, so a binding in another framework resolves an itinerary by the same rules. A
new id, surface or client reaches the engine in an effect, a commit after the render that
carries it, so the hook answers that render itself: it reads as resolving, as does every render
after it until the new itinerary lands, never as the previous one. The render that drops the id
is idle at once.

## An element's parts are published on the element

An element composed of named parts hangs them off itself, and publishes each part's props type flat:
`<ItineraryProfile.XAxis>` is how you place a part, `ItineraryProfileXAxisProps` is how you name it
in a type position.

```tsx
const { series } = useElevationSeries(itinerary.geojson);
const domain = profileDomain(series);
const range = { from: 0, to: series.totalDistance };
const { dividers } = placeOnCurve({ domain, geojson: itinerary.geojson, range, series, waypoints: places });

<div className="my-own-layout">
  <ItineraryProfile.XAxis
    dividers={dividers}
    options={{ ticks: 8 }}
    range={range}
    totalDistance={series.totalDistance}
    units={units}
  />
</div>;
```

Every part takes fully-derived inputs, because the element resolves them once and hands each
part its slice. `useElevationSeries`, `useItinerarySegmentRows` and `placeOnCurve` are the same
three derivations the element itself uses, published so a reassembled profile reads one
projection rather than a second one that agrees until it does not.

This is also where geometry you hold yourself belongs: the element resolves its own, the parts
take whatever you hand them. **Hold it somewhere stable**: the series is memoized on the
value's identity, and a fresh object literal every render turns a hover into a rebuild of the
whole curve.

`<ItineraryProfile.Bands>` is a part for the same reason: it paints `from` to `to` in `color` and
names the span to assistive technology, and never learns whether you meant surface, way type,
slope class or avalanche exposure. An itinerary does not carry that reading, so the element does
not guess it.

Parts take `className` and `style` on the same terms the elements do. `MapControls` keeps its
parts' flat exports as well, since `MapControls.Zoom` and `ZoomControl` are the same component,
and everything else has exactly one spelling.

## Every element takes an optional `on*`, and setting it suppresses the default

Left unset, an element drives the map directly. Set, it becomes presentational and your
handler decides. They never both fire, which is how Mountaya's own studio routes every one of its
actions through its own mutation surface while rendering these exact components.

Setting one also keeps that element live with **no map in context**, because a handler that
replaces the default has nothing left to wait for. `<StreetViewControl>` is the exception worth
knowing: a drop has to be unprojected against a canvas, so its presentational mode is the
`onDragStart`/`onDragEnd` pair and the drop never resolves without a map.

```tsx
<ZoomControl />;                         // zooms the map
<ZoomControl onZoomIn={bus.zoomIn} />;   // calls you, and does not zoom

<ItineraryProfile itineraryId="itin_abc" />;                    // pins a cursor on the map
<ItineraryProfile itineraryId="itin_abc" onHover={setCursor} />; // calls you, map untouched
```

`<ItineraryProfile>`'s default is a subscription rather than a one-shot call: with a map in
context it pins a marker at the hovered coordinate through the façade and moves it as the
cursor sweeps, then takes it down on leave, on unmount and when the itinerary changes. With no map
in context there is nothing to drive and nothing happens.

### The controls that require their handler instead

`<DownloadControl>` and `<DirectionsControl>` take a **required** `onClick`, because they have
nothing to drive. Every other control's default is the map; exporting an itinerary and opening
directions both end in a surface that belongs to your application (a dialog, a panel, a
download) and cannot be guessed. Rendering one without a handler would be a button that looks
live and does nothing.

```tsx
<MapControls zoom compass>
  <DownloadControl onClick={() => setExportOpen(true)} />
  <DirectionsControl onClick={() => setDirectionsOpen(true)} />
</MapControls>
```

They compose through `<MapControls>`'s `children`, so they join the same stack, spacing and
focus order as the rest, and they stay live while the map is still loading: what they act on
is an itinerary you already hold, not something read off the canvas.

Two `on*` props are additive rather than suppressive, and are named so: `GeolocateControl`'s
`onError` and `LayersPanel`'s `onLockedClick`.

### The handler names are a vocabulary

Learn one control's props and you have the set. Verb-first, always, one word per meaning:
`onClick` and `on<Noun>Click` are pointer activation; `on<Verb>` is an imperative override of
the default (`onZoomIn`, `onResetNorth`, `onLocate`); `onToggle` and `onToggle<Scope>` are a
flip and hand you whatever you cannot derive (the NEXT boolean where there is one, the target
where the scope is a set of mutually exclusive members); `on<Noun>Change(next)` reports a value
whole (`onQueryChange`, `onPreferencesChange`); `onSelect(item)` commits a choice out of a
collection, which is not the same event as moving through one. Lifecycle keeps its own words
(`onReady`, `onDestroy`, `onError`, `onAccessRequired`, `onUnavailable`), and those are the
additive ones: they report and replace nothing. `onHover` reads like one of them and is not: on
the profile and the segment table it takes the cursor, and the map marker with it.

Every element also takes `className` and `style`. Both land on its outermost node and merge
with the `mtya-*` classes rather than replacing them, so a utility class or a one-off offset
is a prop rather than a selector fight.

## The seams that make the elements yours as well as ours

**Icons.** Every glyph resolves through an `IconProvider`, defaulting to bundled Lucide (ISC,
with MIT for the icons it derives from Feather, redistributable). The provider takes three, one
per family: `controlIcons` for the map controls, `uiIcons` for the studio's menus and panels,
and `markerIcons` for the places an element marks, read through `useMountayaControlIcons`,
`useMountayaUiIcons` and `useMountayaMarkerIcons`. If you
hold a Nucleo licence, supply your own tables keyed by the same roles from `UI_GLYPHS` and the
places from `WAYPOINT_GLYPHS`, and get pixel parity with Mountaya's studio: the path data stays
in your tree, where your licence covers it. A role a table leaves out draws nothing, with no error.

**Layer pictures.** The layers panel offers each base map and overlay as a card, its picture above
its name, and the package ships no picture: what a layer looks like is a raster you serve. The
panel's `thumbnail` answers a layer's picture from the catalogue it belongs to and its slug, and
`<MapControls>` hands its `layersPanel` props to the panel it opens:

```tsx
const thumbnail = (kind: "overlay" | "terrain", slug: string) =>
  `https://assets.example.com/layers/${kind}/${slug}.webp`;

<MapControls layers layersPanel={{ thumbnail }} />;
```

A layer it answers `undefined` for, or whose picture fails to load, draws a neutral placeholder
above its name, so a partial set of pictures is a working panel.

**The time.** `offersTime` adds a slider under the overlays, as the map studio's panel has: one stop
an hour from three days back to six days ahead, a tick each day, and a readout of the moment in the
device's time zone with its offset from now. Letting go pins that hour on the layers selection, and
the map draws the overlays the Tile API stamps for it; letting go on now pins none, so the map
follows the clock again. Offer it where your organization holds the Tile API's time control:
without it the API refuses a tile asked for more than 15 minutes from now. The slider reads the
provider's `clock`, so a host that replays a past moment hands the provider a `manualClock` from
`@mountaya/elements/seams`.

```tsx
<MapControls layers layersPanel={{ offersTime: true }} />;
```

**Strings, in a language.** `language` picks the copy; `strings` overrides it per key,
deep-merged so a partial override is a partial override rather than a set of blank labels.
English is built in. Import a language Mountaya translates from its entry (`frElementsStrings`
from `@mountaya/elements/i18n/fr`) and pass it in `translations`, once, where its identity holds:

<!-- typecheck:skip an opening tag with no children, which cannot parse and cannot be closed here -->

```tsx
import { frElementsStrings } from "@mountaya/elements/i18n/fr";

const translations = { fr: frElementsStrings };

<MountayaElementsProvider language="fr" translations={translations}>
```

A language asked for and not handed over reads in English and says so once in development. Every
other `MAP_LANGUAGES` code is accepted and falls back to English, so you can select the same
language here as you do for the map's labels and fill the gap yourself:

<!-- typecheck:skip an opening tag with no children, which cannot parse and cannot be closed here -->

```tsx
const strings = { de: { profile: { ascent: "Aufstieg" } } };

<MountayaElementsProvider language="de" strings={strings}>
```

A flat override applies whatever the language, which is what you want for a single-language
product:

<!-- typecheck:skip an opening tag with no children, which cannot parse and cannot be closed here -->

```tsx
const strings = { profile: { ascent: "Dénivelé positif" } };

<MountayaElementsProvider strings={strings}>
```

No i18n runtime ships. Selecting a language reads one key out of a record you already
installed; making a translation engine a hard dependency of drawing a zoom button would force
a second instance on every application that already has one.

Write the override inline if that reads best. The provider compares overrides by CONTENT, so a
fresh object literal saying the same thing resolves to the same bundle and re-renders nothing,
unlike `units` and `curveColors`, which are compared by identity and do want a module constant
or a `useMemo`.

**Or override one element, without the provider.** Every element that renders copy takes a
`strings` prop of its own, scoped to the sections that element actually draws:

```tsx
<ZoomControl strings={{ controls: { zoomIn: "Closer" } }} />;
```

`ZoomControlStrings` names `controls` and `tooltips` and nothing else, so an override aimed at
a section the control never renders is a type error rather than a key that compiles and does
nothing. It folds onto whatever the provider resolved, so the rest of the surface is untouched,
and an element that mounts other elements (`<ItineraryProfile>`, `<ItinerarySegmentTable>`,
`<MapControls>`) carries its override down to the parts it draws.

That is the answer for a page whose root you do not own, and for two of the same element on one
screen that must not say the same thing. Building your own surface out of these parts?
`useMountayaScopedStrings(sections, overrides)` and `<ElementStringsScope>` are the same two pieces
the elements themselves are written with.

Units are the deliberate exception and are not in that table. `Intl.NumberFormat` localizes a
number and its unit together, so a `km` key would be a second, worse translation of something
the platform already knows in every locale.

**Theme.** The whole surface reads `--mtya-*` custom properties: a flat list of tokens rather
than a selector fight. Set the ones you care about; the rest keep their defaults:

```css
.mtya-controls,
.mtya-search,
.mtya-profile {
  --mtya-accent: #e9501e;
  --mtya-panel-radius: 4px;
  --mtya-control-size: 32px;
}
```

`--mtya-focus-ring` colours the ring a control draws under keyboard focus, never under a pointer's,
apart from the accent: an accent you restate leaves the ring as the contract states it, a colour
that reads against a light and a dark surface alike.

Set them **on the element roots**, as above, and not on an ancestor. Each root declares its own
token block (a published package that wrote to `:root` would restyle an application that never
asked it to), and a declaration on the element wins over anything it would otherwise inherit, so
a `--mtya-accent` on a wrapper `div` is shadowed and does nothing at all.

Which is why there is a `tokens` prop on the provider, and why it is the answer rather than a
stylesheet when you want to say something once:

```tsx
<MountayaElementsProvider map={map} tokens={{ "--mtya-accent": "#e9501e" }}>
  <MapControls />
</MountayaElementsProvider>
```

The provider compares `tokens` and `paint` by content, as it compares `strings`, so the inline
form above re-renders nothing below it while it says the same thing. It hands them to every
element root under it, and each root merges them into its own `style`: the one place that
outranks the block it assigns itself. A control, a panel or a part
mounted outside a root merges them the same way, on its outermost element, so a `tokens` set once
themes a `<StreetViewControl>` beside the map as it themes the stack. `elementsTokens` is the full
list with every default, and `ElementTokens` is the type, so a typo is a compile error rather
than a declaration that lands and paints nothing.

Per instance, the `style` prop lands on the same element and outranks the stylesheet. Every
element types it as `ElementStyle`, React's `CSSProperties` widened to admit the `--mtya-*`
half, so this needs no cast, and a plain `CSSProperties` you already hold still fits:

```tsx
<MapControls style={{ "--mtya-accent": "#e9501e" }} />
```

`mtya` is short for Mountaya, not for map, and renaming it would break every consumer's theme to
no end.

For the dark scheme, set `data-mtya-color-scheme="dark"` on an ancestor. The stylesheet
expresses it as an attribute selector and never as `light-dark()`, deliberately: LightningCSS
lowers `light-dark()` into a toggle polyfill and drops the companion definition from a
code-split chunk, producing controls that are correct in development and invisible in
production, on the dark scheme only.

**There is deliberately no `colorScheme` prop beside `tokens`.** The attribute is an INPUT this
package reads and never writes (`boundary.test.ts` asserts that nothing here sets it), because
the scheme is the host application's fact and two sources for one fact is a bug at the render
where they disagree. An element inside a page that has just gone dark would otherwise be
carrying last week's answer. The intent a `colorScheme` prop would serve, theming once rather
than per element, is what `tokens` is for.

## State moves one way

`MapView` constructs the map once and hands it back through `onReady`. The camera is no prop it
follows: a pan the reader makes would otherwise fight the value a host renders. `terrain`,
`terrainVariant`, `language` and `constraints` are followed after mount through the map's
setters, since the map never moves them on its own, and a render that omits one changes
nothing. `terrainVariant` is the terrain's own light or dark rendition, set apart from
`data-mtya-color-scheme`, so a dark interface may sit over a light terrain.

Every other option is a seed, read once as the map is built: the camera, the client, the
credential's key, share token and cookie flag, `mapStyle`, `paint`, `markerIcons`, `geolocation`
and `maplibre`. A seed that changes after mount warns once in development, a seed written inline
with the same members (a seam or a callback included) is no change, and a map built from another
seed takes a new `key`.

A session token that rotates is not a different credential. A client built over `useSessionToken`'s
`session` (a `SessionTokenSource`, the form every example uses) hands the map the token current at
each request, its own reads and its tiles alike, and a `credential` override is read for its session
token when each tile is requested. So the map lives through every refresh, and so do
`<EditorMapView>` and `<ViewerMapView>`. Each also reads the `transformRequest` they are handed at
each request: a transform rebuilt when a token rotates reaches the next tile. Whether there is one
at all is the mount's to say: a transform first supplied on a later render is ignored, and a render
that omits the prop keeps the last one supplied.

Among the options `MapView` hands to `new MountayaMap({ … })`, `transformRequest` and `maplibre`
reach MapLibre itself: the first replaces the transform the map derives from its client, and the
second is MapLibre's own options, applied before the map's so they add to them and replace none.
The camera is not among them: `center`, `zoom`, `bearing` and `pitch` are `MapView`'s own props.

Every handler a map component takes is read when it fires: `onReady` and `onDestroy` on `MapView`,
`onClientReady`, `onMapReady` and `onClientDestroy` on `<EditorMapView>` and `<ViewerMapView>`, and
`onError` and `onAccessRequired` on each. A handler written inline rebuilds nothing, and the one of
the latest render is the one called.

`MapView`, `<EditorMapView>` and `<ViewerMapView>` each draw their own credit line: MapLibre's
attribution control, holding the Mountaya credit beside what each tile source declares. A map that
shows tiles and credits nobody breaks their licence, so the control is on unless you say you draw
the same credits yourself, with `maplibre={{ attributionControl: false }}` on `MapView` and
`withAttribution={false}` on the editor's views. Neither editor view writes to the page's address
unless it is asked to: `withUrlHash` keeps the camera in a `#view` hash, for the one map of a page
whose view a link shares.

### What the map reports

```tsx
<MapView
  client={client}
  onAccessRequired={({ status, url }) => console.warn(`The API refused ${url} with a ${status}.`)}
  onError={(error) => console.error(error)}
  onReady={setMap}
/>
```

`onError` and `onAccessRequired` are attached as the map is built, before it makes its first
request. A map reads its layers manifest before its style loads, so a manifest that cannot be
read, and a 401, 402 or 403 on it or on any tile, sprite, glyph or style the map asks for
afterwards, reach your component where a listener attached at `onReady` would be too late. A
refusal goes to `onAccessRequired` with its status and address, every other failure to
`onError`, and a map that cannot be built at all (no WebGL context) throws to the nearest error
boundary.

`<EditorMapView>` takes `onError` and `onAccessRequired` too, attached the same way. A base
style the API refuses is refused before the style loads, so `onClientReady` may never be called
for that map, and `onAccessRequired` is where a host hears why.

`onDestroy` is paired with `onReady`: it is called for a map `onReady` handed out, just before
that map is destroyed, and not for one torn down before its style loaded. React StrictMode builds
and tears down such a map on every development mount, so an application hears of the map it
keeps and of no other. `<EditorMapView>` pairs `onClientDestroy` with `onClientReady` the same
way.

`useMountayaMap()` returns `MountayaMap | null`: null until the style has loaded, and null
when there is no map at all. Every control renders disabled until it resolves, rather than
being handed a half-built map.

A control of your own reads the camera through `useCamera()`, the whole pose once the map
settles, or through `useBearing()` and `useZoom()`, one number on every frame it changes. A
control that reads the zoom to decide one thing takes `useZoomAtLeast(threshold)`: it renders
again when the comparison flips and for no frame between, where `useZoom()` redraws it through
a whole pinch to arrive at the answer it had.

`useMountayaLayers()` is the selection behind `<LayersPanel>`, for a picker of your own: the
manifest split into the overlays that replace one another and the ones that stack, what is
selected, the instant pinned, and the commands that change them. It binds `LayersSelectionEngine` from
`@mountaya/elements/layers`. What is selected is what was asked for and never a copy of what the
map draws, so a slot the map refuses keeps its selection with the refusal in `error`, and a
replaced map starts a fresh selection.

## Almost nothing here fetches

Elements read the map, and the map reads the client. A tile specification reaches the map
through the `MountayaMap` façade, never through a hook this package exports. That boundary is
what lets the same rendering code serve data you fetched, cached, or rendered on a server,
and it is asserted by a source scan, not merely intended.

The one exception is named above and is opt-in twice over: a `client` on the provider, and an
`itineraryId` on the element. Nothing else in this package makes a request, and an element
without both of them never does.

## The entry points, and what each one costs you

The package splits along the one thing a consumer might not want: a renderer. Each entry point
is proven against its own built chunk graph, so what follows is a description of the artifacts
rather than an intention.

| Import from | Brings | Take it when |
| --- | --- | --- |
| `@mountaya/elements-react` | MapLibre, through `@mountaya/elements` | You are rendering a map: `MapView`, the controls, the panels. |
| `@mountaya/elements-react/editor` | MapLibre, through `@mountaya/elements`, and the drawing engines, which a bundle keeps for `<EditorMapView>` alone | You drive a map through the imperative `MapClient` a tool bus issues commands against. `<ViewerMapView>` hands back one that draws, moves and records and refuses every edit, and a bundle that mounts it alone keeps no drawing engine. `<EditorMapView>` hands back one that edits too. Either way, install `terra-draw`, `terra-draw-maplibre-gl-adapter` and `@maplibre/maplibre-gl-directions` beside the entry: a bundler resolves every module it names before it drops what the application does not mount. |
| `@mountaya/elements-react/elements` | Neither | You want `<ItineraryProfile>` or either itinerary table: a chart in a dashboard, a roadbook in a report. |
| `@mountaya/elements-react/headless` | Neither | You are supplying the context rather than drawing through it: `MountayaElementsProvider`, the `use*` accessors over it, and the lifecycle primitives this package is built on. A studio panel beside somebody else's canvas mounts a provider and no renderer. A dialog of your own takes `useOpenerFocus` from here, which hands the focus back to the control that opened it once it closes. |

Testing these bindings needs a `MapClient` stand-in, and it comes from the package that declares
the interface: `createMapClientStub` and `createMapClientSpy` on `@mountaya/elements/testing`.
Neither names a test runner: the spy factory is a parameter, so `vi.fn` and `jest.fn` both
satisfy it.

The studio's own sentences are not here. They are data rather than rendering, so they ship from
`@mountaya/studio/strings`, which is what lets a render-free rule read them without this package
in its graph.

**This package brings no design system at all.** It has no `@mantine/*` in any manifest field
and no `@mantine/` specifier anywhere in its built graph, and both are asserted rather than
intended.

**The studio's hooks are not here either.** `@mountaya/studio-react/headless` holds the rules a
studio surface obeys (what a segment row may do, which verbs a lock forbids, how a rename
commits), and `@mountaya/studio-react/map` holds the hooks that bind those rules to a map. They
sit beside the components that render them, and they are the SAME implementation those
components are built on, which is the only version of that promise worth making: a drop-in built
on different logic than the hooks it advertises diverges on its first bug fix.

Every one of them reads a tool bus or a studio's store, the tile layers a studio draws among
them. What is here is the half that does not: a map, the controls on it, and the language and
access hooks a host of a map client reads. A consumer drawing their own itinerary needs exactly
that and nothing above it.

## Troubleshooting

### Nothing appears where the map should be

`MapView`, `EditorMapView` and `ViewerMapView` fill their parent: the container is `height: 100%`
and `width: 100%`, so a parent with no height of its own gives the map none. Give the parent a
height (a fixed size, `100vh`, a flex or grid track), or pass a `className` that names a class, or
`style`, either of which replaces the fill, and size the container yourself.

### The canvas is misplaced, or the controls are unstyled

`@mountaya/elements-react/styles.css` is not imported. It is the one stylesheet of this package
and it contains the renderer's, so the canvas, the attribution, the popups and every control
depend on it. Import it once, beside the application's root. In development the map says so
once in the console.

### The map mounts and stays empty, with nothing thrown

A map's own requests reject no call of yours, so the cause is reported and not thrown. Pass
`onAccessRequired` and `onError` ([What the map reports](#what-the-map-reports)): a `401` is a
session token that expired or a key the API does not know, a `402` or a `403` is something the
account or the credential may not read, and every other failure reaches `onError`. Where both
stay silent, read the development console: a tile worker whose address no bundler resolved is
named there, and the Troubleshooting section of `@mountaya/elements`' README has the fix. Vite
resolves it, as `examples/elements-react-map` builds, and so do both of Next.js's bundlers, as
`examples/next-app` builds.

### Every control stays disabled

No map reaches the controls. They read it from `MountayaElementsProvider`, and
`useMountayaMap()` answers `null` until the style has loaded and for as long as the provider is
handed none. Place the controls inside `MapView`, or keep the map `onReady` hands back in state
and pass it as the provider's `map`, as [A map with controls](#a-map-with-controls) shows. A
control mounted outside both reads `null` the same way.

### The controls sit in a corner of the page, not of the map

`<MapControls>` is positioned absolutely, against the nearest ancestor that is positioned. Placed
inside `MapView`, that is the map's own container. Placed beside it with every ancestor static,
it is the page. Place the stack inside `MapView`, or wrap the map and the stack in one element
that is sized and `position: relative`, as [A map with controls](#a-map-with-controls) shows.

### A build cannot resolve `maplibre-gl`

The application imports this package's root or `@mountaya/elements-react/editor`, and both draw a
map. `maplibre-gl` is an optional peer, which npm does not fetch unasked: install it beside this
package, as the install line at the top does. An application that draws no map imports
`@mountaya/elements-react/elements` or `@mountaya/elements-react/headless`, which reach no
renderer.

### An element handed an `itineraryId` renders its empty state

No client reaches it. An element resolves an id through the `client` of the
`MountayaElementsProvider` above it. An element rendered as a child of `MapView` reads the `client`
`MapView` takes where no enclosing provider states one; anywhere else the `client` is a prop of the
provider, and not the one `MapView` takes. Its `onError` reports a `MountayaElementsError` saying
the itinerary needs a client to read it through. Pass `client` to the provider ([One prop instead of
a fetch](#one-prop-instead-of-a-fetch)).

### webpack warns that it cannot resolve `@googlemaps/js-api-loader`

`next build --webpack` prints `Module not found: Can't resolve '@googlemaps/js-api-loader'`
under "Compiled with warnings", and the build passes. The root entry of this package reaches
Street View's loader through a dynamic import inside a `try` block, which webpack reads as
optional and reports. The loader is an optional peer, which npm does not fetch unasked. An
application that mounts `<StreetViewControl>` with a Maps key installs
`@googlemaps/js-api-loader` beside this package, and the warning goes. One that mounts none
leaves it out: the import runs when a Maps key is first used, and nothing else asks for it.
Turbopack and Vite build with the peer absent and print no warning, and `examples/next-app`
builds under both of Next.js's bundlers with no loader in its manifest.

### A build cannot resolve `terra-draw`, its adapter or `@maplibre/maplibre-gl-directions`

The application imports `@mountaya/elements-react/editor`, whose `<EditorMapView>` builds its map
client from `@mountaya/elements/editor`, and that entry names each of them. They are optional
peers of this package and of `@mountaya/elements`, at one range each, and npm does not fetch an
optional peer unasked: install them beside any import of `./editor`, `<ViewerMapView>` alone
included. A bundler resolves every module an entry names before it drops what the application
does not mount, so a bundle of the viewer keeps none of their code and its build still reads
them. No other entry of this package reaches a drawing engine.

### A type-check rejects `import "@mountaya/elements-react/styles.css"` with `TS2882`

TypeScript checks a side-effect import, and has no declaration for a stylesheet. Vite and Next.js
declare one for the application; an application bundled by esbuild alone, or by another bundler
that ships no such declaration, states it in a `.d.ts` file of its own:
`declare module "*.css";`.

## Exports

<!-- exports:start -->

<!-- Generated by scripts/generate/generate-readme-exports.mjs. Run `npm run generate:readme`. -->

#### `@mountaya/elements-react`

The root also publishes every export of `@mountaya/elements-react/headless`, listed under its own heading.

| Declared under | Values | Types |
| --- | --- | --- |
| components | `CompassControl`, `CompassRose`, `ControlButton`, `controlGlyphIcon`, `ControlGroup`, `ControlTooltip`, `DirectionsControl`, `DownloadControl`, `GeolocateControl`, `Glyph`, `LayersPanel`, `MapControls`, `MapView`, `markerGlyphIcon`, `markerGlyphTable`, `OptionRow`, `PanelControl`, `PoiPanel`, `PreferencesPanel`, `SearchControl`, `StreetViewControl`, `uiGlyphIcon`, `ZoomControl` | `ActionControlProps`, `ActionControlStrings`, `CompassControlProps`, `CompassControlStrings`, `CompassRoseProps`, `ControlButtonProps`, `ControlGroupProps`, `ControlTooltipProps`, `GeolocateControlProps`, `GeolocateControlStrings`, `GlyphProps`, `LayersPanelProps`, `LayersPanelStrings`, `MapControlsProps`, `MapControlsStrings`, `MapViewProps`, `OptionRowProps`, `PanelControlProps`, `PanelName`, `PoiPanelGroup`, `PoiPanelProps`, `PoiPanelStrings`, `PreferencesPanelProps`, `PreferencesPanelStrings`, `SearchControlProps`, `SearchControlStrings`, `StreetViewControlProps`, `StreetViewControlStrings`, `StreetViewMiss`, `ZoomControlProps`, `ZoomControlStrings` |
| hooks | `ElementStringsScope`, `useBearing`, `useCamera`, `useMountayaLayers`, `useMountayaLayersManifest`, `useMountayaScopedStrings`, `useSearch`, `useSearchKeyboard`, `useZoom`, `useZoomAtLeast` | `ElementStringsScopeProps`, `LayersState`, `ScopedElementStrings`, `UseMountayaLayersManifestResult`, `UseSearchKeyboardOptions`, `UseSearchKeyboardResult`, `UseSearchOptions`, `UseSearchResult` |
| rules | `checkStreetViewCoverage`, `cx`, `elementsTokens`, `elementTokenStyle`, `loadStreetViewLibrary` | `ElementStyle`, `ElementTokenName`, `ElementTokens`, `GlyphComponent`, `GlyphComponentProps`, `StreetViewBounds` |
| `@mountaya/elements/i18n` | none | `ControlStrings`, `ElementsStrings`, `ElementsStringsOverrides`, `LayersStrings`, `PartialElementsStrings`, `PoiStrings`, `PreferencesStrings`, `ProfileStrings`, `SearchStrings`, `StreetViewStrings`, `TableStrings`, `TooltipStrings`, `Translations` |

#### `@mountaya/elements-react/editor`

| Declared under | Values | Types |
| --- | --- | --- |
| components | `EditorMapView`, `ViewerMapView` | `EditorMapViewProps`, `ViewerMapViewProps` |
| hooks | `useMapLanguage`, `useTilesAccessRequired` | none |

#### `@mountaya/elements-react/elements`

| Declared under | Values | Types |
| --- | --- | --- |
| components | `DEFAULT_PROFILE_AMENITY_MAX`, `DEFAULT_PROFILE_SECTION_STATS`, `DEFAULT_PROFILE_STATS`, `DEFAULT_PROFILE_TOOLTIP_STATS`, `ITINERARY_SEGMENT_TABLE_MARKER_ID`, `ITINERARY_WAYPOINT_TABLE_MARKER_ID`, `ItineraryProfile`, `ItinerarySegmentTable`, `ItineraryWaypointTable`, `PROFILE_AMENITY_CLAMP`, `WaypointCard` | `ItineraryProfileAmenitiesOptions`, `ItineraryProfileAmenitiesProps`, `ItineraryProfileAmenitiesStrings`, `ItineraryProfileBandsProps`, `ItineraryProfileBandsStrings`, `ItineraryProfileChartProps`, `ItineraryProfileCutoffsProps`, `ItineraryProfileCutoffsStrings`, `ItineraryProfileDropLinesProps`, `ItineraryProfileNavigatorOptions`, `ItineraryProfileNavigatorProps`, `ItineraryProfileNavigatorStrings`, `ItineraryProfileProps`, `ItineraryProfileSectionsOptions`, `ItineraryProfileSectionsProps`, `ItineraryProfileSectionsStrings`, `ItineraryProfileStatsProps`, `ItineraryProfileStatsStrings`, `ItineraryProfileStrings`, `ItineraryProfileTooltipOptions`, `ItineraryProfileTooltipProps`, `ItineraryProfileTooltipStrings`, `ItineraryProfileWaypointsProps`, `ItineraryProfileWaypointsStrings`, `ItineraryProfileXAxisOptions`, `ItineraryProfileXAxisProps`, `ItineraryProfileXAxisStrings`, `ItinerarySegmentTableProps`, `ItinerarySegmentTableRowProps`, `ItinerarySegmentTableRowStrings`, `ItinerarySegmentTableStrings`, `ItinerarySegmentTableToolbarProps`, `ItinerarySparklineProps`, `ItineraryWaypointTableProps`, `ItineraryWaypointTableRowProps`, `ItineraryWaypointTableRowStrings`, `ItineraryWaypointTableStrings`, `ItineraryWaypointTableToolbarProps`, `ItineraryWaypointTableToolbarStrings`, `ProfileAxes`, `ProfileBand`, `ProfileClassifierColoring`, `ProfileColoring`, `ProfileSectionStatKey`, `ProfileSlopeColoring`, `ProfileStatKey`, `ProfileTooltipStatKey`, `WaypointCardProps`, `WaypointCardStrings` |
| hooks | `PROFILE_CURSOR_MARKER_ID`, `useElevationSeries`, `useItineraryResource`, `useItinerarySegmentRows`, `useMapFeatureHover`, `useProfileMarker`, `useProfileRange`, `useSegmentEmphasis`, `useWaypointCard` | `MapFeatureHover`, `ProfileSeries`, `UseItineraryResourceOptions`, `UseItinerarySegmentRowsOptions`, `UseItinerarySegmentRowsResult`, `UseProfileMarkerOptions`, `UseProfileRangeOptions`, `UseProfileRangeResult`, `UseSegmentEmphasisOptions`, `UseWaypointCardOptions`, `UseWaypointCardResult`, `WaypointCardAmenity`, `WaypointCardLink`, `WaypointCardProperty` |
| providers | `useProfilePlot` | `PlotPosition`, `ProfilePlot` |
| rules | `DEFAULT_ITINERARY_SEGMENT_TABLE_COLUMNS`, `DEFAULT_ITINERARY_WAYPOINT_TABLE_COLUMNS` | `ElementStyle`, `ItinerarySegmentTableColumn`, `ItinerarySegmentTableColumnKey`, `ItinerarySegmentTableColumnSpec`, `ItineraryWaypointTableColumn`, `ItineraryWaypointTableColumnKey`, `ItineraryWaypointTableColumnSpec` |
| `@mountaya/elements/data` | none | `ItineraryResource` |

#### `@mountaya/elements-react/headless`

| Declared under | Values | Types |
| --- | --- | --- |
| hooks | `sameOverrides`, `sameWording`, `useLatestRef`, `useOpenerFocus`, `useSettledBundle`, `useStableBundle` | none |
| providers | `MountayaElementsProvider`, `useMountayaClient`, `useMountayaClock`, `useMountayaControlIcons`, `useMountayaLanguage`, `useMountayaLocale`, `useMountayaMap`, `useMountayaMarkerIcons`, `useMountayaPaint`, `useMountayaStrings`, `useMountayaTokens`, `useMountayaUiIcons` | `MountayaElementsProviderProps` |

<!-- exports:end -->

`MapControls` renders its children below the built-in controls, which is the extension point
for your own. `SearchControl` and `StreetViewControl` are deliberately not among them, for the
reasons above.

A stack holds what it is not handed. With `preferences` and no `preferencesPanel` it keeps the
preference set itself, so the panel's rows respond, and the set reaches nothing else: pass
`preferencesPanel` with a value of your own for the profile and the tables to read the same
units. With no `openPanel` it keeps the open panel too. `openPanel` names one of the built-in
panels or the `kind` of a `<PanelControl>` composed in `children`, and a press inside the open
panel, or on its toggle, never dismisses it.

## Contributing

Published from
[`packages/elements-react`](https://github.com/mountaya/sdk-typescript/tree/main/packages/elements-react)
in `mountaya/sdk-typescript`. The imperative half is
[`packages/elements`](https://github.com/mountaya/sdk-typescript/tree/main/packages/elements) in the
same repository, so a change spanning both is one commit.

[CONTRIBUTING.md](../../CONTRIBUTING.md) covers the setup,
the gates `npm run lint` runs, and the seams a new element has to join.
[CHANGELOG.md](CHANGELOG.md) is what changed. A security issue goes to the address in
[SECURITY.md](../../SECURITY.md), not to an issue.

## Licence

Published under the Mountaya SDK License: source-available, for use with the Mountaya services
while an agreement with Mountaya is in force. The terms are in [LICENSE.txt](LICENSE.txt), with a
French translation in [LICENCE.fr.txt](LICENCE.fr.txt).

The work this package bundles from other projects is listed, with each project's licence, in
[THIRD-PARTY-NOTICES.txt](THIRD-PARTY-NOTICES.txt).
