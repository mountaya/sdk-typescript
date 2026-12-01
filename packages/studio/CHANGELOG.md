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
- ffe3229: `createIntlFormatters` writes `StudioFormatters.formatDateTime` through `formatDate` of
  `@mountaya/elements/i18n`, so every instant the studio shows a French reader is set in French
  typography: the first of a month beside a month written as a word is "1er", a date in digits
  keeps its number, and the date never breaks across two lines. English
  reads as before. The waypoint table code `buildEmbedTableCode` writes for a cut-off or a custom
  field writes its instants with `formatDate` too, imported from `@mountaya/elements/i18n`,
  rather than with `Intl.DateTimeFormat`.
- 36204ef: `@mountaya/studio` depends on zustand 5.1.0, the release maplibre-gl 6.20.0 depends on, so an
  application holds one copy, and on suncalc 2.1.4. `@mountaya/studio-react` depends on
  `@react-pdf/renderer` 4.9.2.
- Updated dependencies [ffe3229]
- Updated dependencies [36204ef]
- Updated dependencies [36204ef]
- Updated dependencies [ffe3229]
- Updated dependencies [ffe3229]
- Updated dependencies [36204ef]
- Updated dependencies [ffe3229]
- Updated dependencies [148e25b]
- Updated dependencies [ffe3229]
- Updated dependencies [36204ef]
  - @mountaya/client@0.2.0
  - @mountaya/elements@0.2.0

## [0.1.0]

Initial public release: the package root, and the entry points `./agent`, `./engines`,
`./handlers`, `./plugins`, `./seams`, `./strings`, `./strings/fr`, `./testing`, `./time`.

`studio.video.record` states nothing of the Mountaya watermark: the wizard map's organization
answers it, so a recording carries the mark unless that organization holds white label, whatever
entitlement the viewer holds.

`StudioFormatters.formatDateTime` from `createIntlFormatters` writes the Gregorian calendar whatever
the language tag names, and an empty string for a zone the runtime's data lacks.

The maneuver copy holds a sentence for every key `stepInstruction` answers, the two of a waypoint
among them, in English and in French.
`buildEmbedTableCode` writes a cut-off formatter that takes the instant a cut-off names, a `Date`.

The studio's copy holds the words of the turn-by-turn directions dialog and of the sheet it
prints, in English and in French, in a section of their own.

The clock seam of `@mountaya/studio/seams`, `Clock` with `systemClock`, `manualClock` and
`repeatEvery`, is the elements' own, so a host hands one clock to the studio and to the elements.
`overlayInstant`, `timeSliderWindow` and `timestampedSources` are the elements' rules: a pinned
instant is a `Date`, and only a classic overlay the server stamps asks again for an instant.
