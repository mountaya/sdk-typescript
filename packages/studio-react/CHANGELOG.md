# Changelog

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this
package follows [semantic versioning](https://semver.org/spec/v2.0.0.html).

The package version and the contract version are two different numbers. This file records
the first; `SCHEMA_VERSION` of `@mountaya/client` records the contract tag a release speaks,
and a contract change reaches this file only when it changes something a caller here can see.

The Mantine range is part of the contract, not an implementation detail: this is the one
package in the family that brings a design system, and a consumer already on Mantine
resolves one copy of it or gets two themes on one page. A change to that range is a
breaking change and is recorded as one.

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
- ffe3229: The calendar of a studio date field reads each day out as the host's
  `StudioFormatters.formatDateTime` writes a long date: "November 1, 2026" in English, "1er novembre
  2026" in French, where it read "1 November 2026" and "1 novembre 2026". Every instant a studio
  surface shows comes through the studio's formatters, so a French reader reads "1er" there too.
- 36204ef: The published MapLibre worker is built from maplibre-gl 6.20.0, so install `maplibre-gl@6.20.0`
  beside it. The peer range stays `^6.10.0`, and a map whose renderer is another release still says
  so once in development.
- 36204ef: `@mountaya/studio` depends on zustand 5.1.0, the release maplibre-gl 6.20.0 depends on, so an
  application holds one copy, and on suncalc 2.1.4. `@mountaya/studio-react` depends on
  `@react-pdf/renderer` 4.9.2.
- 36204ef: A map draws its tiles on the development server of Vite 8, which asked for the tile worker at an
  address nothing answers, so an application there removes the `optimizeDeps` or `setWorkerUrl` line it
  wrote for that. So does a map of the published files served from a CDN.
- Updated dependencies [ffe3229]
- Updated dependencies [36204ef]
- Updated dependencies [36204ef]
- Updated dependencies [36204ef]
- Updated dependencies [ffe3229]
- Updated dependencies [ffe3229]
- Updated dependencies [ffe3229]
- Updated dependencies [ffe3229]
- Updated dependencies [36204ef]
- Updated dependencies [36204ef]
- Updated dependencies [ffe3229]
- Updated dependencies [148e25b]
- Updated dependencies [ffe3229]
- Updated dependencies [36204ef]
  - @mountaya/client@0.2.0
  - @mountaya/client-react@0.2.0
  - @mountaya/elements@0.2.0
  - @mountaya/elements-react@0.2.0
  - @mountaya/studio@0.2.0

## [0.1.0]

Initial public release: the package root, and the entry points `./headless`, `./map`,
`./embed`, `./import`, `./video`, `./copilot`, `./testing`.

`MountayaStudioViewer` takes no watermark node: its map draws the Mountaya watermark itself, as
every map does.

`StudioTokenName` names the elements' `--mtya-focus-ring`, which colours the ring a control draws
under keyboard focus.

`MountayaStudio` and `MountayaStudioViewer` mount the dialog `studio.itinerary.directions.open`
opens: it prints the published itinerary's turn-by-turn directions as a PDF, draws its glyphs from
the host's icon sets, and hands the file to the host's save-file seam. The PDF renderer,
`@react-pdf/renderer`, is a dependency, loaded when a sheet is generated.

`MountayaStudio` docks the studio's own elevation profile, `ItineraryProfilePanel`, under the
itinerary in view where a host states no `MountayaStudioProps.elevationPanel`. A render prop of the
host's draws another in its place, and one that renders nothing leaves the dock empty.

`mountayaStudioTheme` states `cursorType: "pointer"`, as Mountaya's map studio does, and
`MountayaStudioHost` writes `--mantine-cursor-type` on the studio's root from the theme it
resolves. A button, a menu item, a checkbox or a switch shows the pointer under a design system
the host inherits as under one it provides, and a host's own `theme` still decides it.

`MountayaStudio` mounts the export-as-video wizard `studio.video.open` opens, drawing its preview
through the studio map's own client. Its preview asks the Tile API for each itinerary's published
snapshot (`surface=published`) under that client's credential, and `VideoExportWizard` mounted on
its own does the same where it is handed no `transformRequest`. `behavior.video` on
`MountayaStudioHost`, typed `StudioVideoConfig`, states the director's remedy for a failed call
(`behavior.video.recoveryAddendum`) and the preview's transform
(`behavior.video.transformRequest`); the director shares `behavior.invalidateAiConfig` with the
co-pilot. The wizard's layout carries the class `mtya-video-wizard`.
