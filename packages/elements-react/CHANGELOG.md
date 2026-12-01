# Changelog

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this
package follows [semantic versioning](https://semver.org/spec/v2.0.0.html).

The package version and the contract version are two different numbers. This file records
the first; `SCHEMA_VERSION` of `@mountaya/client` records the contract tag a release speaks,
and a contract change reaches this file only when it changes something a caller here can see.

The `@mountaya/*` packages are ONE release train. Each pins its siblings as an
EXACT peer rather than a range, so a version published on its own names siblings that do not
exist and fails at a consumer's install. They are versioned and published together: install
every `@mountaya/*` package at one version.

## [Unreleased]

## [0.2.0] - 2026-12-01

### Patch Changes

- 36204ef: The published JavaScript is smaller on disk, by a tenth to a third: it carries no doc comments,
  which the declarations hold. Every entry point publishes the same names and types, and weighs the
  same in a bundle.
- 36204ef: The map's credit line stands as far from the map's edges as the controls do, `--mtya-edge-inset`, in
  the button it is on a narrow map and in the line it is on a wide one, so its end is in line with
  theirs. It stood 10 pixels away as a button and against the corner as a line. A provider's own
  `--mtya-edge-inset` moves both.
- ffe3229: The point readout of `MapView` and the time readout of `LayersPanel` write their moment through
  `formatDate` of `@mountaya/elements/i18n`, so a French reader reads "sam. 1er nov., 09:13" where
  they read "sam. 1 nov., 09:13", and the moment never breaks across two lines. English reads as
  before.
- 36204ef: The published MapLibre worker is built from maplibre-gl 6.20.0, so install `maplibre-gl@6.20.0`
  beside it. The peer range stays `^6.10.0`, and a map whose renderer is another release still says
  so once in development.
- 36204ef: A map draws its tiles on the development server of Vite 8, which asked for the tile worker at an
  address nothing answers, so an application there removes the `optimizeDeps` or `setWorkerUrl` line it
  wrote for that. So does a map of the published files served from a CDN.
- Updated dependencies [36204ef]
- Updated dependencies [36204ef]
- Updated dependencies [ffe3229]
- Updated dependencies [36204ef]
- Updated dependencies [36204ef]
  - @mountaya/elements@0.2.0

## [0.1.0]

Initial public release: the package root, and the entry points `./editor`, `./elements`,
`./headless`.

`MapView`, and the studio's `EditorMapView` and `ViewerMapView`, draw the Mountaya watermark over
the map, linking Mountaya's site in the reader's language, unless the map's organization holds
white label or the page is a top-level page of Mountaya's own. No prop removes it.

Nothing a map shows follows its organization but the watermark: every other setting is its
host's, else the elements' own. `MapControls` shows the zoom, the compass, the layers and the
preferences unless its host turns one off (`MapControlsProps.zoom`, `MapControlsProps.compass`,
`MapControlsProps.layers` and `MapControlsProps.preferences` default to true), and the locate and
points-of-interest controls only where its host turns them on. `MapViewProps.readout`, on by default, opens
the readout of the point a right-click or a long press lands on, as the embed's: the point of
interest there, an overlay's reading, the terrain's altitude, slope and aspect, the coordinates
with a copy button and the zone there, in the elements' default units, closed by a camera move, a
click or Escape. The readout grows the package root, whose bundle budget is 31 KB, and the
readout's and the preference cards' rules grow the stylesheet.

`MapView`, `EditorMapView` and `ViewerMapView` take the credit line's form as a seed
(`MapViewProps.compactAttribution`, `EditorMapViewProps.compactAttribution`,
`ViewerMapViewProps.compactAttribution`): true draws the compact button, "collapsed" the same
button closed from the start, and false the credits in full at every width, so two maps of
different widths show their credits alike. `ZoomControl`
follows the zoom window of the map in context: zoom in is disabled while the camera stands at the
ceiling and zoom out while it stands at the floor, through a pinch and a window that moves with
the camera standing still, and `ZoomControlProps.disabled` still disables both.

`Glyph` paints a glyph as its set paints it, by `glyphPaint` from `@mountaya/elements/icons`:
round caps and joins under either paint, the set's stroke width, SVG's miter limit and the
non-zero fill rule, so `GlyphProps` takes no fill rule or miter limit of its own. A
badge whose amenity the set cannot draw is written as `badgeFallback` from
`@mountaya/elements/profile` answers, its name or the name's first grapheme in capitals.

`GeolocateControl`, `LayersPanel`, `PoiPanel` and `PreferencesPanel` follow the rules
`@mountaya/elements` publishes for them: `GeolocateControl` is busy until every fix it asked for
settles, and says nothing is blocked over a map that stands in for another until that map's
permission is read; `PreferencesPanel` ticks the language a held tag reads as, so a set holding
`fr-CA` ticks French. `MountayaElementsProvider` resolves a nested provider by `scopeOf` from
`@mountaya/elements/i18n`.

`LayersPanel` lists its sections in the map studio's order: each base map as a card, its picture
above its name and the selected one outlined, then each enrichment as a switch, then the classic
overlays as cards one category at a time behind a category switch, and the time where the host
offers it (`LayersPanelProps.offersTime`). The time is a slider by the hour over the Tile API's
window, whose release pins the instant on the layers selection, or none on now, and whose readout
states the moment and its offset in the reader's words. `LayersPanelProps.thumbnail` answers a
card's picture from the catalogue its layer belongs to and its slug, and `MapControls` hands the
panel it opens the props `MapControlsProps.layersPanel` states. A card with no picture, or whose picture fails to load,
draws a neutral placeholder.

A panel `PanelControl` opens is laid out as the embed lays out its own, by `panelLayout` of
`@mountaya/elements/style`: `LayersPanel`, `PreferencesPanel` and `PoiPanel` show the control's
label as a title above their rows, held at the top while the rows scroll; the panel rests 340
wide (`--mtya-panel-width`), grows to the map's bottom edge rather than to a share of the window,
and on a map no wider than 576 fills the width its corner leaves, with smaller layer pictures. A
panel mounted on its own draws no title. `PreferencesPanel` lays each preference's options out as
cards, two to a row.

`SearchControl` draws the result a reader picks with `MountayaMap.setSearchHighlight`, in the
accent, once it has framed or flown to it as `pickTarget` from `@mountaya/elements/search`
answers, and takes the mark down as it unmounts. Its list follows `searchListState`, and
`useSearch` shows the snapshot `shownSearchSnapshot` answers, both from
`@mountaya/elements/search`.

`ItineraryProfile` lights on the map the leg its hover card names, the later of two at the meter
they share, as `rowAt` from `@mountaya/elements/profile` reads it. `ItineraryProfile.Bands` draws
no band of no length, as the section chips draw no chip of none, both by `placeSpans`.
`ItineraryProfile.Stats` states the cursor's own grade while a scrub stands, and no grade where
none reads there. The profile's parts, both tables, `WaypointCard`, `useWaypointCard`,
`useProfileMarker` and `useSegmentEmphasis` follow the rules `@mountaya/elements/profile`
publishes for them, `anchoredDomain`, `statStripCells`, `profileReadout`, `sectionChipCells`,
`amenityStacks`, `segmentRowCell`, `waypointRowCell`, `amenityFilter`, `waypointCard`,
`showCursorMarker` and `writeLegEmphasis` among them, and their default figures, columns, stack
size and marker ids are the ones it publishes.

`useOpenerFocus` from `./headless` (and the root) hands the focus back to the control that opened
a dialog once the dialog closes, whether the dialog is mounted while it is open or kept mounted
and toggled: to the menu's own button when an item of a menu opened it, outermost first when
dialogs close together, and left where the page has moved it of its own accord. The dialog shells
of `@mountaya/studio-react` call it.

`--mtya-focus-ring` colours the ring a control draws under keyboard focus, never a pointer's, apart
from `--mtya-accent`, and an option row of a picker rings on keyboard focus alone.
`ItineraryProfileProps.onSegmentClick` is handed the id of the leg whose chip under the chart is
pressed, the id the segment table's rows hand, and `ItineraryProfileSectionsProps` takes the same
handler and whether the part is disabled: a press writes nothing to the map, and a disabled profile
presses nothing. `useSearch` and `SearchControl`
send one round where a mount and a change of their props, or a strict mode's second mount, fall in
one task.

`ItineraryProfileProps.formatCutoffAt`, `ItineraryWaypointTableProps.formatCutoffAt`,
`WaypointCardProps.formatCutoffAt` and `UseWaypointCardOptions.formatCutoffAt` are handed the
instant a cut-off names, a `Date`, and a cut-off that names no instant is written as it stands.

`MountayaElementsProviderProps.clock` hands the elements the clock they read the time from, inherited
as every other field is and the platform's by default, and `useMountayaClock` reads it.
`useMountayaLayers` answers the instant the selection pins, and the command that pins it.
