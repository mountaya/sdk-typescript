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
- Updated dependencies [ffe3229]
- Updated dependencies [36204ef]
- Updated dependencies [ffe3229]
- Updated dependencies [ffe3229]
- Updated dependencies [148e25b]
- Updated dependencies [ffe3229]
  - @mountaya/client@0.2.0

## [0.1.0]

Initial public release: the package root, and the entry point `./query`.

`useSessionToken` hands the mint it is given the abort controller the mint runs under, as
`SessionTokenEngine` does: aborting it cancels the mint, whatever reason it gives.

`mountayaQueryOptions`, `mountayaInfiniteQueryOptions` and `mountayaKeys` name an operation of the
Map Studio API by its operation id whichever unit of `@mountaya/client` publishes it: the core's,
and the admin unit's of `@mountaya/client/admin`, read through the client's transport as
`MountayaAdmin` reads them.
