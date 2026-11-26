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
