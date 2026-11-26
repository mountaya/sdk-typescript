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
