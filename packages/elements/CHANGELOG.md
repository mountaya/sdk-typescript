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

## [0.1.0]

Initial public release: the package root, and the entry points `./agent`, `./camera`,
`./collab`, `./data`, `./editor`, `./errors`, `./geo`, `./i18n`, `./i18n/fr`, `./icons`,
`./layers`, `./map-client`, `./navigation`, `./profile`, `./seams`, `./search`, `./style`,
`./testing`, `./timezone`, `./units`, `./video`, `./view`.
