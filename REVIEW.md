# REVIEW.md

What a failure looks like in this repository. A reviewer, an agent's or a person's, reads it before
a diff. Style is not a finding here: Oxfmt, Oxlint, Stylelint and the prose gates, all inside
`npm run lint`, own it.

## What breaks a consumer

- **A boundary crossed.** A client module that reaches a renderer, an element that calls `fetch`, a
  studio module that names React, a core module that imports the admin unit: each package's
  `src/boundary.test.ts` states the line, and `AGENTS.md` says where the shared thing goes instead.
- **A renderer-free entry that names the renderer through a type.** One re-export from a shared
  types module puts `maplibre-gl` into every renderer-free declaration chunk:
  `scripts/check/packaging/declaration-graph.test.mjs`.
- **A declaration that imports an optional peer it reads nothing from**, which fails the
  type-check of a consumer without that peer: `scripts/check/packaging/external-effects.test.mjs`,
  and `npm run test:install` behind it.
- **An export nobody listed, or one nobody needs.** `barrelParity.test.ts`, the README's generated
  table, `scripts/check/packaging/bundle-budgets.json` and
  `scripts/check/source/no-surplus-exports.test.mjs` each enumerate the surface.
- **A published name changed without the contract's column.** The registry lists each name at its
  entry point: `scripts/check/contract/published-names.test.mjs`.
- **An optional member a strict consumer cannot forward**, written `?: T` without `| undefined`:
  `scripts/check/source/optional-members.test.mjs`.
- **The renderer's own error escaping a published call**, where the package's refusal names the
  value and what to do: `packages/elements/src/errors/rules/print.ts`.
- **An address only one bundler resolves.** The map worker stays a bare self-reference
  (`packages/elements/src/compose/rules/workerUrl.ts`), proven on the built package by
  `tests/browser/specs/built-map`.
- **A module that assumes a browser.** The client and the studio run in Node, a worker and React
  Native: `examples/client-node` and `examples/studio-node` import them as Node does.
- **A peer or a dependency range that differs between packages, or from an example**:
  `scripts/check/packaging/packaging.test.mjs` and the legs of `scripts/check/consumer-install.mjs`.

## What breaks the contract

- **A capability without a runner, or a runner without its registry entry**:
  `scripts/check/contract/conformance.test.mjs`. A capability out of scope says so in the registry.
- **A fixture edited to pass.** A disagreement is a defect here, or in `../schemas` under a new
  tag (the `mountaya-sdk-parity` skill).
- **A printed file edited by hand.** A `*.gen.ts` names what it is printed from, and the next print
  reverts the edit: `scripts/check/contract/contract-checkout.test.mjs`.
- **A runtime schema narrower than the contract.** A member the contract makes nullable, or an enum
  value it adds, fails a hard parse while the type check stays clean:
  `packages/studio/src/itinerary/handlers/restItineraryImport.ts` needs a test of the wider shape.
- **A hot path without its budget test**: `scripts/check/packaging/hot-path-budgets.test.mjs`.

## What breaks the renderer

- **A renderer premise rewritten to pass.** `packages/elements/src/rendererPremises.test.ts` pins
  the internals the package leans on; a new release of the renderer is proved again, not matched.
- **A rendering change with no browser spec.** happy-dom has no GL context, so a map that paints
  nothing passes every package suite: `tests/browser`, run by `mise run ci:browser`.
- **A style write outside `afterStyleLoad`.** A base-map switch can leave the style unable to take
  a source until the next frame: `MapEventEngine` in
  `packages/elements/src/compose/engines/events.ts`.

## What breaks the gate

- **A test that reads the machine**: a wall clock, the network, the host's locale or its 12-hour
  clock. `scripts/check/vitest-hygiene.mjs` and the deterministic-tests rule of `AGENTS.md`.
- **A change reported done on a package-scoped loop.** Root gates run from the root only:
  `npm run verify`, held by `scripts/check/verified-tree.mjs`.
- **A root file a task reads and `ROOT_INPUTS` leaves out**, which replays a cached pass:
  `scripts/check/gateTasks.test.mjs`.
- **An exemption without its reason, or one kept after its subject left.** Every list is valued by
  the sentence that excuses each entry, and a stale entry fails its gate.
- **A suppression**, tests included: `scripts/check/source/no-suppressions.test.mjs`.

## What breaks a release

- **A changeset naming what no package publishes.** CI reads no pending changeset, and
  `scripts/release/changelogNames.mjs` stops the release at `mise run version`.
- **A released CHANGELOG section edited**: `.changeset/README.md` and
  `scripts/release/changelog.test.mjs`.
- **A published docblock naming what a consumer cannot see**: an unpublished symbol, or anything
  of the service's internals. `scripts/check/prose/dangling-references.test.mjs` and `AGENTS.md`.
