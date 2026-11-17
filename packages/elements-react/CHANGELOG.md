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

## [0.1.0]

Initial public release: the package root, and the entry points `./editor`, `./elements`,
`./headless`.

`MapView`, `EditorMapView` and `ViewerMapView` take the credit line's form as a seed
(`MapViewProps.compactAttribution`, `EditorMapViewProps.compactAttribution`,
`ViewerMapViewProps.compactAttribution`): true draws the compact button, "collapsed" the same
button closed from the start, and false the credits in full at every width, so two maps of
different widths show their credits alike. `ZoomControl`
follows the zoom window of the map in context: zoom in is disabled while the camera stands at the
ceiling and zoom out while it stands at the floor, through a pinch and a window that moves with
the camera standing still, and `ZoomControlProps.disabled` still disables both.
