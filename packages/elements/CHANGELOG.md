# Changelog

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this
package follows [semantic versioning](https://semver.org/spec/v2.0.0.html).

The package version and the contract version are two different numbers. This file records
the first; `SCHEMA_VERSION` of `@mountaya/client` records the contract tag a release speaks,
and a contract change reaches this file only when it changes something a caller here can see.

The `maplibre-gl` range is part of the contract, not an implementation detail: one copy is
what makes the workers answer and `instanceof` hold, so widening or moving it is a change
callers must read about.

The `@mountaya/*` packages are ONE release train. Each pins its siblings as an
EXACT peer rather than a range, so a version published on its own names siblings that do not
exist and fails at a consumer's install. They are versioned and published together: install
every `@mountaya/*` package at one version.

## [Unreleased]

## [0.2.0] - 2026-12-01

### Minor Changes

- ffe3229: `formatDate` and `formatDateRange` of `@mountaya/elements/i18n` write a date, or a range of two,
  through the bounded formatter cache of `@mountaya/elements/profile` in the language's typography.
  In French, the first of a month beside a month written as a word is "1er" ("1er janv. 2027",
  "vendredi 1er janvier 2027"), while a date in digits keeps its number ("01/01/2027", and "1/01/27"
  in Belgian French), the spaces inside a date are no-break spaces so it never breaks across two
  lines, and a range's ends
  are always separated by a spaced dash ("1er – 31 déc.", where `Intl.DateTimeFormat` writes
  "1–31 déc."). Every other language reads exactly as `Intl.DateTimeFormat` writes it. Both answer
  `null` for a value that names no instant or a time zone the runtime does not hold. `dateTimeFormat`
  is unchanged.

### Patch Changes

- 36204ef: The published JavaScript is smaller on disk, by a tenth to a third: it carries no doc comments,
  which the declarations hold. Every entry point publishes the same names and types, and weighs the
  same in a bundle.
- 36204ef: `MountayaMap.fitBounds` refuses a box that is not four finite numbers in canonical form, such as one
  with an edge that is no number, with a `MountayaElementsError` that names the call and quotes the
  box, and moves nothing. It used to throw the renderer's own error. `MapClient.fitBounds` moves
  nothing for one and `MapClient.cameraForBounds` answers null. SPEC `map.camera.fit-options`.
- 36204ef: The published MapLibre worker is built from maplibre-gl 6.20.0, so install `maplibre-gl@6.20.0`
  beside it. The peer range stays `^6.10.0`, and a map whose renderer is another release still says
  so once in development.
- 36204ef: A map draws its tiles on the development server of Vite 8, which asked for the tile worker at an
  address nothing answers, so an application there removes the `optimizeDeps` or `setWorkerUrl` line it
  wrote for that. So does a map of the published files served from a CDN.
- Updated dependencies [ffe3229]
- Updated dependencies [36204ef]
- Updated dependencies [ffe3229]
- Updated dependencies [ffe3229]
- Updated dependencies [148e25b]
- Updated dependencies [ffe3229]
  - @mountaya/client@0.2.0

## [0.1.0]

Initial public release: the package root, and the entry points `./agent`, `./camera`,
`./collab`, `./data`, `./editor`, `./errors`, `./geo`, `./i18n`, `./i18n/fr`, `./icons`,
`./layers`, `./map-client`, `./navigation`, `./profile`, `./seams`, `./search`, `./style`,
`./testing`, `./timezone`, `./units`, `./video`, `./view`.

A map reads the organization its client's publishable key belongs to: `MountayaMap.loadOrganization`
asks for it, once per key and shared with every map of that key through `OrganizationReadEngine` of
`./style`, and `MountayaMap.getOrganization` answers what it holds. `organizationWatermark` answers
whether a map draws the Mountaya watermark and where, which nothing but the organization's white
label and a top-level page of Mountaya's own removes. Nothing else a map shows follows its
organization. `watermarkArtwork` of `./icons` is the mark's drawing. `panelLayout`
lays a panel out as the embed lays out its own. `readoutRows` of `./layers` states what a map's
right-click readout holds, and `ReadoutEngine` opens it where it is pressed and reads the terrain
off the elevation tiles, by `elevationTilesAt`, `terrainFromElevationTiles` and `decodeElevation`
of `./geo`, which publishes `aspectCardinal` beside them. `formatSnowfall` writes centimeters and
inches in each language's own pattern, and a template of the words takes several values by name.
The added rules grow the entry points that publish them, and their bundle budgets with them.

A recording carries the Mountaya watermark unless the map's organization holds white label, and no
option takes it off: `VideoRunEngine` is built with the map's organization read, `recordPoses`
of `./video` takes it as `RecordPosesArgs.organization`, and a read that fails keeps the mark.
`VideoFlightEngine` takes no option on the mark and has no setter for it, the map client's
`recordPoses` takes none either, and neither `VideoRunEngine` nor `createCanvasSurface` reads the
mark from a file its host names: every recording carries `WATERMARK_URL`, the mark this package
holds.

A map's credit line takes the form its host states: `MountayaMapOptions.compactAttribution` set
to true draws it as the compact button, open as the map loads and closed at the reader's first
drag; set to "collapsed", the same button closed from the start, the credits one press away; set
to false, the credits in full, whatever the canvas's width. Left out, the form follows the width. `MountayaMap.getZoomLimits()` answers the zoom window the
camera is held to, and `MountayaMapEvents.zoomlimitschange` tells each window that moved, whether
`MountayaMap.setConstraints` moved it or `MapClient.setConstraints` on a client over the map.

`glyphPaint`, from `./icons`, answers how each shape of a glyph is painted: by its set, round caps
and joins under either paint, and what the shape states of its own in place of the set's.
`placeGlyph` there answers the glyph a place is marked with where its set cannot draw its own, and
`badgeFallback`, from `./profile`, the text an amenity's badge is written as in that case. A
`MountayaMap` draws the marker sprite each waypoint and point of interest of its style names, from
its own glyph set, with no editor mounted over it.

`MountayaMap.locate` frames the box a fix's accuracy spans, at zoom 16 at most. The map's point
queries (`MountayaMap.featuresAt`, `MountayaMap.poisAt`, `MountayaMap.zonesAt`,
`MountayaMap.itinerariesAt`) and its `MountayaMapEvents.featureclick` and
`MountayaMapEvents.featurehover` answer each feature as a `QueriedFeature`: a GeoJSON feature
naming the layer that drew it and the source layer it was read from, once for each layer that
drew it. `MountayaMap.isAccessRequired()` answers
whether a refusal of access stands, and `MountayaMapEvents.accessrestored` tells the end of the
last one. `cameraForBounds`, from `./camera`, answers the camera a fit lands on, and
`zoomLimitReached` there which end of its zoom window a camera stands at; `zoomIntoRange`, from
`./layers`, answers where a camera moves so that a window of zooms paints, and `hoveredItinerary`
there the leg and the place a pointer's features name. `MountayaMap.fitBounds`, with every fit a
drawing or `MountayaMap.locate` asks for, and `MapClient.fitBounds` land the camera the contract's
fit computes, `cameraForBounds`, which measures an uneven padding's shift of the centre at the
zoom the camera lands at.

A 401 or a 403 answering a tile, a sprite, a glyph or a style a `MountayaMap` asked for under a
session token its client has replaced since, or under the key alone before the client's first token
arrived, is told to nobody: neither `MountayaMapEvents.accessrequired` nor
`MountayaMapEvents.error` hears it, `MountayaMap.isAccessRequired()` holds no refusal for it, and
`MapClient.onTilesAccessRequired` does not call back. A style refused so is asked for again, once.
A 402, a refusal under the token the client sends, and a refusal of a request a `transformRequest`
of the host's own sent are told as they are. A share-link visitor's cookie is the browser's, which
the page cannot read, so a refusal of a cookie the visitor's session has changed since is told:
that is this SDK's divergence from the contract's rule that such a refusal is told to nobody.

A `MountayaMap` draws an itinerary's restricted stretches beside its line, the stripes of each
stretch's kind and its warning icon, shown until `MountayaMap.setAccessRestrictionsVisibility`
hides them, which `MountayaMap.isAccessRestrictionsVisible()` answers; it draws the stripe pattern
they name itself. Its highlight draws at `LayerRank.CHROME`, above every content band, and its
preview and emphasis at `LayerRank.ITINERARY_FOCUS`, a band of their own just above the itinerary
lines. A marker's position, `MarkerOptions.lngLat`, may carry an altitude after its longitude and
latitude, which the marker ignores, and `MountayaMap.editMarker` keeps the marker's place among the
others. A specification
whose source is of a kind the Tile API does not declare is refused by `tileSourceSpec` and
`applySpecification`, from `./style`, with nothing of it drawn.

`MountayaMap.editLayer` merges a `LayerPatch` onto the paint and the layout of a layer the map
places, one `MountayaMap.addLayer` added or one of a drawing of the map's own: each property the
edit states replaces the one held, one stated as undefined leaves it as it is, and one stated as
`null` goes back to MapLibre's default. A layer waiting for a style is placed with the edit, and one
the map held as its WebGL context was lost takes it as the context returns; an id the map places no
layer under, and a layout stating a visibility, which `MountayaMap.setLayerVisibility` holds, are
refused. `MountayaMap.getCredits()` answers
what the map credits: Mountaya first, then each source a layer draws at the camera's zoom, by the
credit it states and once each. `MountayaMap.getGeometry` answers what one geometry slot holds, its
geometry and its colour, the slot named by a `GeometrySlot`.

Units are written from the contract's table of CLDR patterns, a search result's distance among them,
so a measurement reads alike on every runtime: a language outside the table writes the English patterns around its own number, and
Spanish and Italian group a figure from ten thousand. `dateTimeFormat` writes the Gregorian calendar
whatever the language tag names, and answers null for a zone the runtime's data lacks. French
counts minus one as many (`SearchStrings.resultCount`), a template fills its first placeholder
whatever it is named, and `buildInfoBands` compares values as a route does, two slopes of no number
one value and zero apart from minus zero. A map's credential is held to printable ASCII, as the
client's is, by `createTransformRequest` and `MountayaMap`.

`MountayaMap.drawnLayerKeys()` lists no empty key, and `MountayaMap.layerIdsForKey("")` answers no
layer. A destroyed map's `MountayaMap.loadLayers()` answers the catalogue it held, and rejects where
it held none. `MountayaMap.setSearchHighlight` pins a point of interest of no category, which `SearchHighlight`
lets it leave out, and one whose category `poiCategoryStyles` does not hold, as a place. The
requests a map makes of the Tile API ask for its client's language, and for none in particular
(`Accept-Language: *`) where the client states none, while its labels follow the browser's. `SearchEngine` asks a branch its targets list twice
once, in the place it is first listed, and sends a round's requests once the task that started it
ends, so a round a later call in that task replaces sends nothing. `LayersSelectionEngine` asks a
map handed to it again for a catalogue whose read failed. The agent's and the collaboration's
sessions count a frame their stream passes over toward an open's progress, and a collaboration
session reads the user an open's session token names before the one it is told.

The rules the map's controls and panels follow are published beside the map:
`GeolocateControlEngine`, from `./seams`, holds a locate control's state, busy from a press until
every fix it asked for settles, live after a refusal, and blocked only while the latest read of the
standing permission of the map it stands over answers refused; `layersPanelSections` and
`layersPanelPress`, from `./layers`, list what a layers picker offers and what a press on it asks
for, and `poiPanelRows` and `poiPanelNoteZoom` there what a points-of-interest picker offers;
`preferenceChoices` and `preferencePress`, from `./units`, what a preferences picker offers, a held
language ticked as the map reads it, and what a press reports; and `scopeOf` and `inheritsWords`,
from `./i18n`, how a nested scope of the elements resolves from the one around it. The count of
`SearchStrings.resultCount` is written as its language writes a number, `1,234 results` in English
and `1 234 résultats` in French, and `TooltipStrings` tells a reader whose location stands refused
to allow it in their settings, naming no browser.

`MountayaMap.setSearchHighlight` draws the result a reader picked from a search above everything
else on the map, in the accent its container is drawn under, one at a time and again on every base
map a switch brings in: a place as the point-of-interest pin carrying a point, a point of interest
as its category's own pin, and a way as its line with its two ends, else its extent dashed across
the antimeridian where it crosses it, else a pin at its anchor. `SearchHighlight`, the result it
takes, is published from the package root and `./search` as well as from `./map-client` and
`./editor`, and the editor's client draws it by the same rule. `./search` publishes the rules a
search surface draws by: `pickTarget`, what a pick does to the camera and what it marks;
`searchListState`, what a result list shows under a filter; and `shownSearchSnapshot` and
`unansweredSearchSnapshot`, what a list shows for the query in its box while the search has not
answered it.

`./profile` publishes the rules the data elements draw by, each the model of what a part states
before any of it is written: `anchoredDomain` and `domainTicks`, the elevation range a chart is
drawn against by what its scale is anchored on and the elevations its scale is labelled at;
`placeSpans`, which stretches a chart draws under itself and where, a stretch of no length left out;
`statStripCells`, `profileReadout`, `sectionChipCells`, `sectionGrade` and `amenityStacks`, what the
stat strip, a cursor's readout, a section chip and a place's stack of services state;
`segmentRowCell` and `waypointRowCell`, what each cell of a segment table and of a waypoint table
states, beside `DEFAULT_SEGMENT_TABLE_COLUMNS` and `DEFAULT_WAYPOINT_TABLE_COLUMNS`; `amenityFilter`
and `toggleAmenity`, how a waypoint table filters by service; `waypointCard`, everything a card
about one place states; `rowStandsFor` and `rowAt`, the row a map's segment or a profile's cursor
points at; and `showCursorMarker`, `hideCursorMarker` and `writeLegEmphasis`, the writes an
element's cursor and the leg it lights make to a map. `classAt` and `curveSpans` read any stretch of
the distance axis, a table's rows among them.

`MapClient.setItineraryEmphasis` paints an itinerary's lines and its points in the frame it is
set, with no fade, under the 3D relief as on a flat map, and so do an edit's de-emphasis of the
segment under edit, the tint `MapClient.setItinerarySegmentColor` sets and a zone's base opacity. `STREETVIEW_MIN_ZOOM`, from `./layers`, answers the zoom a Street View
panorama is aimed from.

`createTransformRequest` names the SDK on every request it claims, as
`X-Mountaya-Client: mountaya-typescript/<version>` beside the credential it attaches and under no
credential as well, where the version is the one every `@mountaya/*` package is published at. So
a `MountayaMap` names it on every Tile API request MapLibre makes, and on no request bound
elsewhere. An application's own transform, chained in front of it, that states the same header
keeps its value, as it keeps a credential header's. The header is also what keeps a claimed raster
tile on `fetch`, where MapLibre reads the credentials mode the transform states.

`readItineraryRoute`, from `./navigation`, joins an itinerary's segments and its waypoints into the
one `NavigationRoute` a `NavigationEngine` follows: the lines laid end to end, each segment followed
by its own steps or as a departure and an arrival, and the arrival between two segments said as a
waypoint, named by the waypoint within 60 m of where its segment ends. `ManeuverType` holds the
waypoint, which no surface writes, so a waypoint a surface writes reads as unknown, and
`stepInstruction` says it with the two keys of a waypoint, which `NAVIGATION_INSTRUCTION_KEYS`
lists.

`formatLngLat` answers null for a position that names no place, and `haversineMeters`,
`distanceToSegmentMeters`, `pointAtMeters` and `normalizeBoundingBox` answer NaN for a position, a
line or a box that names none, a coordinate a position leaves out reading as no number. A boundary
whose box is not four numbers holds no center. `itineraryRow`, `collectionRow` and `zoneRow`, from
`./search`, answer null for a result that states no id, as `placeRow`, `poiRow` and `wayRow` do for
one that states no OpenStreetMap reference, and a section whose branch the API reported failed holds
the API's code beside its sentence. `itineraryCharacteristics`, from `./data`, answers the whole
`ProfileCharacteristics` of the chain and its waypoints, the planned stops and the difficulty range
included, and so does `ItineraryResource.characteristics`. `formatAltitudeRange` writes a
band in the contract's table of CLDR 48 range patterns, a language outside it in the English ones,
and `formatNumber` writes three fraction digits where its caller states none. A sprite id drops one
leading `#` and folds the ASCII capitals alone, as `omtCategoryToPoiEnum` and
`assignDistinctColors` read a category and a reserved colour. A per-language override whose entry
for a language is no object leaves that language out.

A layer added with `MountayaMap.addLayer` is carried over a base-map switch: the source it draws from
goes into the style `MountayaMap.setStyle` or `MountayaMap.setTerrain` brings in, where that style names none under its id
and the map does not draw it itself, and the layer is drawn again at its rank, hidden where it was
hidden, as the style before held it. A layer `MountayaMap.addLayer` places again at another rank is placed anew,
last in the order a point query names the map's layers; placed again at the rank it holds, it keeps
its place. `./profile` publishes what an itinerary's tables write to their map: `segmentRowCursor`
and `waypointRowCursor`, `litSegmentId` and `isSegmentRowLit`, with `TableCursor`.

The formatter `waypointSummary`, `waypointHeadline`, `waypointTimingRows`, `waypointCard`,
`waypointRowCell` and `waypointPropertyValue` take is handed the instant a cut-off or a date field
names, a `Date` read as the client reads a timestamp, never its text, and a value that names no
instant is written as it stands. `formattedInstant`, from `./profile`, is that reading.

A layers selection holds the instant its map shows: `LayersSelectionEngine.setInstant` pins one, or
none with null, `LayersSelectionSnapshot.instant` holds it through every other command until the map
is replaced, and the selection asks its map for it as for any command, through
`LayersSelectionTarget.setInstant`. `MountayaMap.setInstant` draws the classic overlay the server
stamps for the instant pinned, its tiles swapped in place and kept over a base-map switch, and the
manifest's own addresses with none pinned; `MountayaMap.getInstant` reads the pin. From `./layers`,
`overlayInstant` answers the moment a surface shows, `timestampedSources` the addresses a stamped
overlay asks again, with `TimestampedSource`, and `timeSliderWindow`, `timeSliderTicks`,
`timeSliderRelease` and `timeSliderReadout` the track, the ticks, the pin and the readout of a time
slider, with `TimeSliderWindow`, `TimeSliderTick`, `TIME_WINDOW_PAST_HOURS` and
`TIME_WINDOW_FUTURE_HOURS`. A `TimeSliderReadout` is flat: the instant a stop stands for, the word
its offset reads, the word of the clock's reading or a counted word, and that word's count, none
at the clock's reading. `LayersStrings` holds the slider's words, its offsets as counted words. `layersPanelSections` lists a picker's sections as the map studio's layers panel does: the
terrains, the enrichments but the points of interest (`POIS_OVERLAY_SLUG`), the classic overlays one
category at a time, opening on the reader's pick, and the time where the host offers it
(`LayersPanelInput.offersTime`), with `LayersPanelCategory`. The clock a surface reads the time from, `Clock`, with `systemClock`,
`manualClock` and `repeatEvery`, is published from `./seams`.
