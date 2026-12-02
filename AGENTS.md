# AGENTS.md

The `@mountaya/*` packages for TypeScript and JavaScript. This file is the working agreement for
every contributor, human or agent: the rules a change is held to and where each one is checked.
`README.md` and each package's README are for consumers; `CONTRIBUTING.md` is the setup, the
build and the release. Where two of them overlap they must agree: fix the mismatch rather than
picking a side.

Read it before changing anything. A change is done when `npm run verify` passes; a push is ready
when `mise run ci` passes, which runs `npm run ci` on the Node floor and then on the pinned Node.
In Claude Code a Stop hook holds a turn to the first: a turn that changed the tree and ends on one
`verify` has not passed on is sent back once to run it or say why it cannot pass
(`scripts/check/verified-tree.mjs`). A `*.gen.ts` file and anything under `dist/` is never edited by
hand. Claude Code reaches this file through `CLAUDE.md`, which imports it and adds nothing.

## Tech stack

TypeScript 7 (`strict`, `noUncheckedIndexedAccess`, `verbatimModuleSyntax`, `types: []`) and
Vite+ (`vp`): `vp pack` for builds (tsdown over Rolldown), `vp test` for tests (Vitest), `vp check`
for lint and format (Oxlint and Oxfmt), `vp run` for the task graph. Stylelint for the stylesheets,
which Oxlint does not read, Changesets for the release train, npm workspaces. React 19 in every
`*-react` package, MapLibre GL JS 6 in the rendering family, Mantine 9 in `studio-react` only.

Vite+ is one version: `vite-plus` is exact in the root manifest, `vite` is the core it publishes,
under an alias, and `vitest`, its coverage provider and `tsrs` are the versions it names.
`scripts/check/source/toolchain-pins.test.mjs` holds them to its manifest and the lockfile to one of
each, so moving it is the edits that test names. There is no `vite` command: `vp dev`, `vp build`
and `vp preview` are. The examples are consumers, and keep the Vite a consumer installs.

TypeScript 7 is a native compiler and ships no compiler API. Type-checking runs `tsrs`, which
answers as its `tsc` does; a module that reads a program, a source file or a checker imports
`@typescript/typescript6`, the API companion, never `typescript`. The declaration bundler imports
`typescript`, so each package's `build` and `dev` preload `scripts/pack/typescriptApi.mjs`, which
resolves that specifier to the companion, checked whole before it emits: a type error stops a build.
They also give Node a 4 GB heap: the declarations reach about 3 GB in `elements` and 2.6 GB in
`studio`, past the 2 GB Node takes by default on a machine with 8 GB of memory, which CI's runner is.

The gate runs on two Node versions. The floor is the root manifest's `engines.node`, and every
package's `engines.node` is the same `>=` range; the ceiling is the Node `mise.toml` pins. The `ci`
task of `mise.toml` names the floor a second time, as `mise exec node@<floor>`, because a task that
read it from the manifest would need a template mise asks to trust.
`scripts/check/packaging/packaging.test.mjs` holds every package's floor and the task's to the
root's, and the pin at or above it, so moving the floor is the edits that test names. `mise.toml`
also pins npm, which `packageManager` quotes. The header of `scripts/check/ci.mjs` gives the reasons
for both ends, the floor's release among them.

## Commands

```bash
npm run lint        # per package: both type-checks, the README generators, the snippet gate
                    # (and the glyph and worker checks of elements); then, once at the root:
                    # lint:structure, lint:naming, lint:code (vp check), lint:css (Stylelint),
                    # the type-checks of tests/consumer, tests/browser and the root's
                    # configurations, and lint:gates, every scripts/**/*.test.mjs that
                    # needs no build
npm run format      # the repair half of lint: run it when lint reports formatting
npm test            # every package suite, then the root gates that read a build
                    # (scripts/check/gatePhases.mjs names them), then tests/consumer
npm run build       # vp pack, in dependency order
npm run publint     # the published package layout
npm run attw        # the published types, as each module system resolves them
npm run verify      # lint, test, build, publint and attw: a change is done when it passes

mise run ci         # the gate, which CI runs on every push: clean, the disk check, then npm run ci on the Node floor, then on the pinned Node
mise run ci:quick   # the pre-commit check: npm run lint, root gates that need no build included
mise run clean      # delete what the runs left behind that nothing uses; `-- --all` every build output, `-- --dry-run` only lists
mise run disk:check # refuse to start the gate where the disk lacks room for it
npm run ci          # one run, on the Node it is started on: npm ci, verify, the examples, then
                    # test:install on the ceiling Node. `mise run ci:browser` runs Playwright

npm run typecheck                         # the two type-checks alone, the tight loop
npm run test:watch -w @mountaya/elements  # one package's suite, on save (a package script)
npm run dev -w @mountaya/elements         # vp pack --watch, for a package a sibling type-checks against
npx vp test run scripts/<folder>/<file>   # one root gate, whichever project collects it
npm run lint:structure                    # the layout law, once at the root
npm run lint:naming                       # the naming law, once at the root
npm run generate:readme -w <package>      # rewrite a README's generated tables
npm run generate:webhooks                 # rewrite the client's webhook event types from ../schemas
npm run generate:web-addresses            # rewrite where the client's request bodies hold web addresses, from ../schemas
npm run generate:null-masks               # rewrite which members of the contract's values read null where left out, from ../schemas
npm run generate:units                    # rewrite which unit, the core or the admin unit, publishes each Map Studio operation and schema, from ../schemas

npm run lint:examples      # the examples type-check (examples/next-app against dist)
npm run build:examples     # a real bundler builds each example
npm run test:install       # pack, install each leg from a README's install line, build it (reaches the registry)
npm run test:browser       # the Playwright suites under tests/browser: whether the renderer draws (built-map reads dist: build first)
npm run conformance        # the contract fixtures alone; writes the contract report into ../schemas
npm run test:coverage      # each package's coverage of its own source; reports, never fails (mise run test:coverage)
npm run clean              # every build output: dist/, .next/, the task cache, coverage/ and the Playwright output (`mise run clean -- --all`)
```

Scope a package command with `-w @mountaya/<name>`. It runs that script alone, so what it depends on
is built first: `npm run build`, which answers from the cache what did not change.
Releasing is described in `.changeset/README.md`: `mise run version <X.Y.Z>`, which an agent may
run, then the person's commit and push, CI, and the person's `mise run release <X.Y.Z>`.

`mise run ci` is the gate, and Depot CI runs it on every push (`.depot/workflows/ci.yml`), against
the `../ai` and `../schemas` commits `siblings.lock` pins (`sh .agents/siblings pin` moves one). It
runs `npm run ci` on the floor through `mise exec node@<floor>`, then on the pin, and a failure on
the floor stops it before the ceiling runs. A release does not run it again:
`scripts/release/release.mjs` tags only a commit CI finished green on, the browser job included.
Before either run it deletes what the runs left behind that nothing uses
(`scripts/upkeep/clean.mjs`: the task cache once it holds over 1 GB or nothing was written to it for
a week, since the runner never evicts from it, and the directory a failed or kept `test:install` leg
left, an hour after anything last wrote to it), then stops where the disk has less than 15 GB free
(`scripts/upkeep/check-disk.mjs`; `MOUNTAYA_MIN_FREE_GB` asks for another figure, and CI is not
checked): a run that fills the disk fails part-way and stops every other program on the machine that
writes.

`npm run ci` alone is one run, on the Node it is started on. It refuses a Node that is neither the
floor nor the pin, a missing `../schemas` checkout and a missing `../ai` checkout before it
starts, and runs every step under `CI=true` (the contract and skill gates then refuse a missing
checkout instead of tolerating it) and `GATE_CACHE=off` (no task is
answered from an earlier pass). It is not `npm ci`, npm's clean install, which is its first step. Its header gives the
reason for each step.

`verify` covers `packages/*` and nothing else. The examples under `examples/` are workspaces, so npm
links the packages into them, and they answer a different question: whether a real bundler builds an
application out of the packages. `test:install` is outside `verify` because it reaches the npm
registry; the header of `scripts/check/consumer-install.mjs` names its legs and the lists that
excuse a known refusal, and `scripts/check/consumer-install.test.mjs` fails an entry point, a README
or an example no leg takes.

`lint` and `format` are two commands on purpose: a gate reports and never repairs, since a gate
that applied fixes would exit 0 with the violation still on the branch. `vp check`, Stylelint,
`lint:structure` and `lint:naming` run once at the root and never per package: a per-package scope
reaches nothing outside `packages/*`, and the naming law compares names across packages. Every rule
is named in `scripts/lint/rules.mjs` and every one is an error; `scripts/lint/plugin.mjs` holds the
rules Oxlint has no rule of its own for. There is no ESLint and no Prettier.

## One kind of file per directory

A directory says what KIND of thing is in it; the topic is the directory above. So
`itinerary/rules/`, `itinerary/handlers/`, `itinerary/components/`, never `itinerary/` holding
all three. The kinds are closed: `components`, `contracts`, `engines`, `handlers`, `hooks`,
`providers`, `rules`, `stores`, `testing`. `rules` is the default for anything that decides
something; `engines` is a stateful machine with a lifecycle a binding drives (`SearchEngine`,
`VideoFlightEngine`, `SessionTokenEngine`). A component is `PascalCase.tsx`, everything else
`camelCase.ts`, a test sits beside what it tests, and an `index.ts` exists only where
`package.json#exports` names one.

`scripts/check/source/lint-file-structure.mjs` enforces the layout and
`scripts/check/source/kind-contents.test.mjs` what each kind holds. The layout lint is a deliberate
twin of `frontend/scripts/check/lint-file-structure.mjs` in `mountaya/platform`, recorded as such in
`scripts/check/source/vendoring.test.mjs`. The reason is the ports: a Dart, Swift or Kotlin SDK
finds every rule by listing directories rather than by reading the tree.

## Naming

A published name says what it is FOR. `scripts/check/source/lint-naming.mjs` enforces the law below
once at the root, and its header gives the reasons and the exemptions; it prints
`N checked, M exempt` on every run.

- **A published component is `<Subject><Widget>`.** The widget is the last token, what it is on
  screen. The subject is the domain entity its props ACCEPT, not what it emits or plots, and a
  component whose props name no entity takes none (`MapView`, `ZoomControl`, `EmptyState`).
  `Itinerary` is ambient in `@mountaya/studio-react` and imposes no subject there.
- **One subject, one spelling, for hooks.** A hook reading a package's own context leads with that
  package's subject: `Mountaya` in the client and elements families, `Studio` in the studio's.
- **A controlled pair is noun-symmetric, and a handler verb is never a synonym.** Prop `x` pairs
  with `onXChange`, matched on the type as well as the name. Every `on*` member a `*-react` package
  declares is a name `scripts/check/source/handlerVocabulary.mjs` holds, and the list holds no name
  the tree stopped declaring. A domain verb (`onSearch`, `onMerge`) is fine; a second word for a
  verb already in the set is not, which is what `onDismissPanel` was.
- **A machine in `engines/` ends in `Engine`; a null-object seam leads with `inert`.** `Controller`,
  `Manager`, `Session`, `Service` and `Coordinator` mean `Engine` inside `engines/` and nothing
  outside it. null, noop, nop, dummy, never, silent and a bare no never stand where `inert` does,
  and `memory` is an implementation that forgets, not an inert seam. No type ends in `Helper` or
  `Util`. These read every exported name, published or not (`sdk/SPEC.md` §9 in `schemas`).
- **A CONSTANT_CASE name is bound to a primitive or an array, judged by its value.** The gate asks
  the type checker what each binding holds, in every hand-written TypeScript module; an object, a
  `Set`, a `Map`, a regular expression, a function and a component are named like any other value.
- **The law stops at the generated boundary.** The names in a `*.gen.ts` are the contract's; a
  defect in one is fixed in `mountaya/schemas`, and every walk skips those files.

## The packages, and the two questions that separate them

```
@mountaya/client          transport            calls fetch, renders nothing
@mountaya/client-react    React over transport calls fetch, renders nothing
@mountaya/elements        renderer + maths     renders, never calls fetch
@mountaya/elements-react  React over renderer  renders, never calls fetch
@mountaya/studio          the studio's rules   renders nothing, calls no fetch
@mountaya/studio-react    the assembled studio renders, brings a design system
```

Two families, divided by **who calls `fetch`**, not by layer: a headless consumer takes the client
and never installs a renderer, and a consumer drawing their own GeoJSON takes the elements and
never installs a transport. Each family has one React binding.

`@mountaya/studio` belongs to neither family: what a studio DOES (a tool's contract, its handler,
the store it writes, the words it shows, the capability it is gated on), with no framework and no
renderer. It is TypeScript-only: the contract (`sdk/SPEC.md` §8 in `mountaya/schemas`) has
every other SDK report each `studio.*` capability as scoped, and a rule a native surface needs
from it moves down into the geo layer of every SDK at once.

`@mountaya/studio-react` is divided from the rest by a second question: **who brings a design
system.** It depends on Mantine rather than peer-depending on it, because installing a design
system is not a step a consumer of an assembled studio takes, and only a package boundary can
decide what an installer fetches.

These boundaries are asserted, not described: each package's `src/boundary.test.ts` fails a change
that crosses one. Wanting to reach across almost always means the shared thing belongs one level
down. Before reaching for a new package, ask whether the boundary is an INSTALL or a BUNDLE: most
are a bundle, and a subpath entry in `exports` draws it.

### This shape is the template for every SDK

Decide where something belongs in terms a second language can copy:

- **Wire shapes and operations** are generated from `mountaya/schemas`, never hand-written.
- **Geometry, projection, elevation, units, formatting, style constants, layer ordering** live in
  the renderer-free subpaths of `@mountaya/elements` (every subpath but those
  `RENDERER_BOUND_ENTRIES` in its `boundary.test.ts` names), stated as data and pure functions.
- **What a studio does** lives in `@mountaya/studio`, which names no framework.
- **Anything that names React, a hook or JSX** lives in a `*-react` package, and nothing shared
  depends on it. If a port would need it, it must not live in a `*-react` package.

The test is STATE, not size. A long component that draws `useMemo`s over shared functions is
fine; a component that holds a machine (a debounce, an abort discipline, a refresh window) moves
the machine into an engine of the shared package, as `useSearch` did into `SearchEngine`, and the
hook becomes `useSyncExternalStore` over it. What stays in a binding is its own framework state: a
pointer drag, a focus ring, an open menu.

The behaviour every SDK shares is made checkable in `mountaya/schemas`: `sdk/registry.yaml` names
each capability, `sdk/fixtures/**.json` holds its golden cases and `sdk/SPEC.md` states it.
`scripts/check/contract/conformance.test.mjs` runs every fixture here, with a module of runners per
layer beside it, and fails on an entry with no runner or a runner with no entry. A new shared rule
gets a registry entry and a fixture; a disagreement with a fixture is fixed here, or in `schemas`
under a new tag, and **a fixture is never edited to make a test pass.**

## Where a change belongs

- **`packages/client`**: credentials, retries, the error taxonomy, date decoding, field selection,
  and the generated operation and schema surfaces. It runs in Node, a worker, a browser and React
  Native, so a hook never belongs here. It ships as the contract's two units: the core, at the
  package root and `./browser`, and the admin unit, `./admin`, which holds the organization's
  operations, minting a session token and webhook receiving, and which no core module imports
  (`src/boundary.test.ts`).
- **`packages/client-react`**: the provider, the session lifecycle, the query hooks. No geometry.
- **`packages/elements`**: the renderer and the shared maths. It takes the client as a type-only
  peer and never calls `fetch` itself.
- **`packages/elements-react`**: React over the renderer, plus the elements that need no map. It
  brings no design system.
- **`packages/studio`**: the tool contracts and handlers, the stores, the copy, the viewer's
  entitlements and the seams a host answers. No React, no renderer.
- **`packages/studio-react`**: the assembled editor and the one host a consumer mounts.

A fix to the *shape* the operations speak (a field, an enum, a namespace, a scope) belongs in
`mountaya/schemas`. A fact about one module belongs in that module's docblock, and a fact a
gate holds belongs in the gate's header: this file names neither.

Rules that hold across modules:

- **An engine tells its listeners through `rules/listeners.ts`** (the elements' and the studio's
  are twins): every listener is told, and a listener's fault is surfaced on a microtask.
- **A dispatch nobody awaits holds its rejection.** An engine or a rule that does not await a
  dispatch catches it, so a host's bus that rejects leaves nothing unhandled.
- **A seam a host answers is a function that reads and a function that subscribes and returns
  its release**, never a member shaped as a hook (`viewer/rules/url.test.ts` refuses one). A
  handler imports no implementation of a seam; a seam a context leaves out falls back to its inert
  form.
- **A studio verb's contract states its `output`** beside its `input`, in the topic of its default
  handler; the handler's return is typed by it and the testing bus holds every answer to it. A
  refusal the handler would answer before asking anything is the contract's `precondition`.
- **A refusal names the value it refuses and what to do**, printed through the package's own
  printer (`packages/elements/src/errors/rules/print.ts` in the elements).
- **An inline style that sets a `--mtya-*` property goes through `elementStyle`**, never a cast.
- **A key of the studio's copy exists because a surface reads it**
  (`scripts/check/prose/studio-strings.test.mjs`).

### How a consumer overrides a behaviour

Which mechanism a new surface takes is decided by its package:

- **An element takes per-component `on*` props.** A host places an element itself, one at a time,
  so the handler belongs at the call site; no context above an element is reliably the host's.
  Lifecycle is reported bare, except where a map view hands back two objects and names which.
- **The studio takes host-level seams.** A studio assembles surfaces the host never names, so the
  answer arrives on `MountayaStudioHost` and is read through context: `handlers`, `confirm`,
  `notify`, `navigationBlocker`, `seams`. `overrideStudioHandler` is how one verb is replaced
  without restating the rest.

Words and looks follow the same line: a `strings` prop on a surface the host places and a provider
bundle for everything the studio places (`apiShape.test.tsx` derives it), and `className` and
`style` on every element and on every studio surface a host mounts itself.

## Generated code

- `packages/client/src/**/*.gen.ts` comes from the public OpenAPI bundles and the contract model in
  `mountaya/schemas`, written by `scripts/generate/generate-sdks.sh` in `mountaya/platform`, all
  but the modules this repository prints from the model:
  `packages/client/src/webhooks/rules/webhookEvents.gen.ts`, which
  `scripts/generate/generate-webhook-events.mjs` prints from its `rest.webhooks`
  (`npm run generate:webhooks`), `packages/client/src/core/rules/webAddresses.gen.ts`, which
  `scripts/generate/generate-web-addresses.mjs` prints from its `rest.operations`
  (`npm run generate:web-addresses`), and `packages/client/src/core/rules/nullMasks.gen.ts` with
  `packages/client/src/events/rules/collabNulls.gen.ts`, which
  `scripts/generate/generate-null-masks.mjs` prints from its `rest` schemas and operations
  (`npm run generate:null-masks`), the second apart so that `@mountaya/client/events` carries only
  the masks a collaboration frame reads, and the four lists
  `packages/client/src/rest/{core,admin}{Operations,Resources}.gen.ts`, which
  `scripts/generate/generate-units.mjs` prints from the `unit` the model states of each REST
  operation and schema (`npm run generate:units`): the entry points publish each unit by
  re-exporting its lists from the whole modules the platform's generator prints, the core's at the
  package root and `./browser`, the admin unit's at `@mountaya/client/admin`.
  `scripts/check/contract/contract-checkout.test.mjs` holds each to the bundles and the model.
- `packages/studio/src/agent/rules/*.gen.ts` is the agent's catalogue, written from the agent's
  descriptions in `mountaya/platform` by its `scripts/generate/generate-agent.sh`.
- `packages/elements/src/icons/rules/*.gen.ts` comes from that package's
  `scripts/generate-glyphs.mjs`, which prints the contract's glyph table
  (`sdk/elements/glyphs.json`) and its licences, and whose `--check` runs in
  `scripts/check/contract/elements-scripts.test.mjs`, since it reads the sibling checkout. The
  MapLibre worker's version comes from `scripts/build-worker.mjs` there, whose `--check` runs in
  that package's lint.
- The elements' words (`packages/elements/src/i18n/rules/words.gen.ts` and `endonyms.gen.ts`, and
  the French entry's `words.gen.ts`) and design tokens
  (`packages/elements-react/src/theme/rules/tokens.gen.ts`) come from
  `scripts/generate/generate-elements-data.mjs`, which prints `sdk/elements/words.json` and
  `sdk/elements/tokens.json` (`npm run generate:elements`).
  `scripts/check/contract/contract-checkout.test.mjs` holds them to the checkout.

A hand edit is overwritten by the next generation, so a wrong shape is fixed in the description it
was generated from, and a wrong member in the generator.

## Build order is real, and the task graph owns it

A workspace link is not a source link: a package resolves a sibling through its `exports`, whose
`types` condition points at `dist/`, so a type-check in one package, and a compiler-API probe inside
a suite, read a sibling's built declarations. A package suite reads its siblings' source instead,
through the `@mountaya/source` condition its `vite.config.ts` states (the root `vitest.config.mts`
says why). `scripts/check/gateTasks.mjs` encodes the order; read `CONTRIBUTING.md`'s "Build order is
real" before touching it. Run the graph through a root script (`npm run build`, `npm test`), which
goes through `scripts/check/run-gate.mjs`, never through `vp run` alone: the runner answers 0 for a
run in which a task never ran, and the guard does not.

`ROOT_INPUTS` names, file by file and never by a glob, the root files a package task reads, and
`scripts/check/gateTasks.test.mjs` fails the list where it differs from what the tasks read: a file
missing from it replays a cached pass after it changed. The `pack` block of a `vite.config.ts`
states its entries as a map from output path to source, never a list
(`scripts/check/packaging/packaging.test.mjs` holds the map against `exports`).

## The gates

A suite at the root of a package's `src/`, and a suite under `scripts/check/` that reads the tree
rather than running one script, is a gate rather than a behaviour test. When one fails, read its
header and the comment above the assertion first: each is written to explain the failure it catches,
and an entry of an exemption list is valued by the sentence that excuses it. The ones a change most
often meets:

| You are | The gates that answer |
| --- | --- |
| adding or removing an export | the package's `barrelParity.test.ts` and, in a React package, `apiShape.test.tsx`; `scripts/check/source/no-surplus-exports.test.mjs` (publish a companion type where its subject is published, de-export it otherwise), the README's generated exports table, `scripts/check/packaging/packaging.test.mjs` for an entry point, `scripts/check/packaging/bundle-budgets.json`, and `scripts/check/contract/published-names.test.mjs` for a name the contract lists |
| adding an optional member | `scripts/check/source/optional-members.test.mjs`: written `?: T \| undefined` |
| adding a peer or an entry | `scripts/check/packaging/packaging.test.mjs`, `optionalPeers.test.ts`, `scripts/check/readme/readme-install.test.mjs`, `scripts/check/consumer-install.test.mjs` |
| adding a studio verb | `statedOutputs.test.ts`, `scripts/check/prose/studio-strings.test.mjs`, the conformance runners |
| writing a test | `scripts/check/vitest-hygiene.mjs`: undeclared console output and network access fail a test, and its header says how to declare an expected message; `scripts/check/source/no-suppressions.test.mjs` |
| writing a browser spec | `tests/browser/pageErrors.ts`: a spec takes `test` and `expect` from it, and a page error no `expectedPageErrors` entry names fails the test |
| touching a hot path | `scripts/check/packaging/hot-path-budgets.test.mjs`, which reads the hot paths the contract's `sdk/hot-paths.yaml` lists for TypeScript, and the package's budget test beside the code |
| writing a comment or a document | `scripts/check/prose/stale-prose.test.mjs` (em dashes, narration, counts), `scripts/check/prose/dangling-references.test.mjs`, `scripts/check/prose/orphan-docblocks.test.mjs`, `scripts/check/readme/docblock-examples.test.mjs`, `scripts/check/prose/published-vocabulary.test.mjs` |
| changing a README | the snippet gate and both README generators (in `lint`), `scripts/check/readme/readme-examples.test.mjs`, `scripts/check/readme/readme-structure.test.mjs`, `scripts/check/readme/readme-tables.test.mjs` |
| changing an example | `scripts/check/readme/readme-examples.test.mjs`, `scripts/check/readme/example-placeholders.test.mjs`, `scripts/check/readme/example-scopes.test.mjs`, and the leg of `npm run test:install` that copies it |
| touching the contract or a skill | `scripts/check/contract/conformance.test.mjs`, `scripts/check/contract/contract-checkout.test.mjs` and `scripts/check/contract/published-names.test.mjs` (the registry's `typescript` column, held to the entry points), which read `../schemas`, or the checkout `MOUNTAYA_SCHEMAS_DIR` names (`PUBLISHED_NAMES_REGISTRY` names a registry alone); `scripts/check/readme/skill-snippets.test.mjs`, which compiles the product skills of `../ai` |

Adding an export is not done until every gate that enumerates it agrees. Derive such a list from
`package.json#exports` where you can: a hand-kept list goes quietly stale. The packaging rules live
once, in `scripts/check/packaging/packaging.test.mjs`, derived from every manifest on disk, so a new
package is governed the day its directory exists.

## Documentation

- **A README is for a consumer** who installed the package today: the install line, a quick start,
  one section per thing they do, Troubleshooting (a `###` heading stating a symptom, its cause
  beneath), and the generated Exports table. The reasons behind a design live in the module that
  holds it, not in the README.
- **Every fenced `ts`/`tsx` block compiles** against the package's own declarations
  (`scripts/check/readme/check-readme-snippets.mjs`). `skipLibCheck` is on, so a README prelude
  (`packages/<name>/scripts/readme-prelude.d.ts`) is checked by that gate alone. A snippet that
  must also run carries `<!-- example: examples/<app>/src/<File>.tsx -->` and is byte-identical
  to that example.
- **The exports and props tables are generated** (`scripts/generate/generate-readme-exports.mjs`,
  `scripts/generate/generate-readme-props.mjs`) and checked in `lint`. The exports table gives each
  entry point a row per kind directory of the module that declares a name, names a name another
  package declares by that package, and lists at the root only what no subpath it mirrors lists. A
  published prop without a doc comment fails the props generator by name.
- **Every `@example` on a published declaration compiles** with a consumer's options
  (`scripts/check/readme/docblock-examples.test.mjs`); one that does not fails by its path, line and
  declaration.
- **A published declaration's docblock is consumer documentation**, every paragraph of it, and
  the platform's docs print it: it links no symbol the package does not publish and no platform
  internal a consumer cannot see. Reasoning only a contributor needs goes in a comment inside the
  body or in the module's header, where a decision's reason is written beside the rule it argues
  for.
- **Prose is true today**: present tense, no narration of change, summary first and then the
  contract (`@param`, `@returns`, `@throws`, `@default`, `@example`), one home per explanation, no
  em dash, `{@link Symbol}` over a prose reference, and no counts (how many operations, exports or
  controls: right the day it is written and wrong after). The `count` rule of
  `scripts/check/prose/proseRules.mjs` holds the last one over every comment and document.
- **A release note is written about the contract**, not the diff: see `.changeset/README.md`.
  A consumer-visible change adds a changeset, and a released CHANGELOG section never changes.

## Key rules

- **Never `any`. Never `unknown` as a shortcut**: only at a genuine boundary, narrowed at once. An
  `as` stands only at a boundary, with its reason beside it.
- **No `@ts-ignore`, `@ts-expect-error` or `@ts-nocheck`**, tests included
  (`scripts/check/source/no-suppressions.test.mjs`). A test that something must NOT compile is a
  conditional-type probe
  (`refuted<"getItinerry" extends OperationIdOf<"rest"> ? true : false>(false)`); a rule a probe
  cannot see, such as excess-property checking, is held by compiling the statement through the
  compiler API and asserting the diagnostic, as `packages/client/src/core/rules/paginate.test.ts`
  does.
- **An optional member is `?: T | undefined`**, so a consumer under `exactOptionalPropertyTypes`
  can forward a value it may not have. A member a union arm excludes is `?: undefined`. A new
  optional callback is a property, not a method.
- **Named exports only.** `export default` appears in tool configs and in the modules Next.js reads
  by default export, and nowhere else.
- **No `namespace`, no `export let`, no `require()`.** `type` imports are explicit
  (`verbatimModuleSyntax`).
- **Every published symbol is API**, with a docblock. Export only what a consumer needs: an
  accidental export is a support obligation at the next major.
- **Peer dependencies are exact for `@mountaya/*` and ranges for the rest**: the exact pins make the
  one-version release train installable.
- **Test every change.** Behaviour gets a behaviour test that fails before the fix; a new export
  gets its gate entries; a new never-rule gets a `boundary.test.ts` assertion. Tests are
  deterministic (fake timers, no wall clock, no network).
- **Ask before deciding** a published API: one clarifying question beats a shape consumers cannot
  be refactored out of.

## Skills

`.claude/skills/` holds symlinks into `.agents/skills/`, where the vendored skills live, pinned by
`skills-lock.json`:

- `vercel-react-best-practices`: performance rules for the React packages. This is a bundler
  library, not a Next.js application: the `server-*` rules do not apply and there is no RSC
  boundary.
- `vercel-composition-patterns`: component API design, load-bearing because a published
  component's props are a contract.

The house TypeScript style comes from the `mountaya-typescript` plugin
(`typescript-conventions`, `google-typescript-best-practices`); the rules a gate checks are
restated above.

## Git

Read-only for an agent: `git diff`, `git log`, `git blame`, `git show`, `git status`. Every
mutating command is the user's to run; describe what needs to happen instead.

<!-- mountaya-ai:tooling:begin -->
<!-- Generated by mountaya/ai (scripts/apply.mjs). Edit .agents/manifest.json instead. -->

## Agent tooling

`entire` and `mise` are required. Every other tool here is optional, and nothing in the repository fails without it.

| Tool | What it does here | Install | Without it |
| --- | --- | --- | --- |
| `entire` (required) | Hosts every Mountaya repository and records agent sessions as checkpoints linked to commits; its git hooks record every session. Its Graph plugin answers structural questions (where a symbol is defined, what calls it, what a change breaks); its Brain plugin holds the memory of past work. | CLI 0.12.2 or newer: `brew install --cask entireio/tap/entire` (Linux: `curl -fsSL https://entire.com/install.sh \| bash`), then `entire login`. Plugins: `entire plugin install brain` (0.4.0 or newer) and `entire plugin install graph` (0.6.0 or newer), then `entire brain setup --no-backfill --no-daemon`. For recall across repositories: `entire brain workspace create mountaya`, then `entire brain workspace add mountaya <path>` for each checkout | Nothing can be cloned or pushed, sessions are not recorded and the git hooks skip Entire's steps. Without the plugins, fall back to search and reading files. |
| `mise` (required) | Installs every tool the repository's commands run, at the version its `mise.toml` pins (Node, Go, the linters, the CLIs), and the git hooks run every step on them. Docker Desktop is the one tool installed by hand. | `sh .agents/setup` installs it (`brew install mise`), then add `eval "$(mise activate zsh)"` (or bash, fish) to your shell profile so a shell in the repository uses the pinned tools | The git hooks refuse every step, and a command runs on whatever version the shell happens to have. |
| `rtk` | Rewrites shell commands so their output costs fewer tokens. A user-level hook, never a repository setting. | brew install rtk, then add the `rtk hook claude` PreToolUse hook to ~/.claude/settings.json | Nothing breaks. Command output is unfiltered. |
| `context-mode` | Runs large-output work (logs, JSON, web pages) in a sandbox so only the answer enters the conversation. | claude plugin marketplace add github:mksglu/context-mode | The `ctx_*` tools do not exist. Read files with offset and limit instead. |

`sh .agents/setup` installs or updates everything this table names, and checks the rest. It is the person's to run; an agent runs it with `--check` only, to report what is missing.

### Code structure

Ask Entire Graph before searching by hand: `entire graph query --profile full "<the task in one sentence>"` finds the code for a task, and `entire graph impact --symbol <name>` shows what a change to a symbol reaches. `entire graph agent-guide` is the reference for the installed version; the `graph-first` skill says when to use which.

<!-- entire-agent:begin -->
### Memory of past work

- Start a substantial task with `entire brain brief "<task>" --json`. Look for earlier work with `entire search "<topic>" --compact`, and across every Mountaya repository with `entire brain workspace query mountaya "<query>"`.
- Record a decision, gotcha or invariant the code cannot show with `entire brain remember "<fact>" --kind decision|gotcha|invariant`, and read them back with `entire brain recall "<query>"`. `--path` takes a taxonomy path (`architecture.billing.decision`), never a file; `recall --locus <file or symbol>` narrows to code. A fact about the repository goes to Brain, which every agent shares; an agent's own memory is for the person's preferences.
- Brain records into the repository the command runs in, and Entire records a session in the repository its working directory is in. So a session that changes a sibling works inside it: `cd ../<repo>` stays there for a session that lists it among its working directories, as platform's lists every sibling, Entire then records the session there too, and the commit the person makes there links its checkpoint. Read the sibling's AGENTS.md before changing it, since its rules do not load from here. A fact about a sibling is recorded from inside it (`cd ../<repo> && entire brain remember ...`), and one that holds in every repository with `--global`.
- Before changing a line you do not understand, ask `entire why <file>:<line>`: it names the commit, the checkpoint and the prompt behind it.
- Brain and checkpoints say what was decided and what went wrong before. Current source and a passing test outrank both.
- `entire brain setup` without `--no-backfill --no-daemon` installs a background service and spends model tokens distilling past sessions. Choose that deliberately: `entire brain workspace watch mountaya` keeps every brain of the workspace fresh and spends none.
<!-- entire-agent:end -->

### Review and CI

- Before you report a change done, run `sh .agents/siblings gate`. It runs the quick gate (`mise run ci:quick`) of every repository checked out beside this one that the change reaches, one at a time, with the render check of each one ai renders where ai changed and `mise run generate:check` where a sibling it reads changed; `sh .agents/siblings impact` lists them first, and why. A change to ai or schemas is done once every repository it reaches passes.
- CI runs on Depot for every push to Entire (`.depot/workflows/ci.yml`): the gate, `mise run ci` (tests and the build), split into jobs that run in parallel (`gate`, `browser`), each job a check on the commit. Pre-commit runs formatting and linting (`mise run ci:quick`). Run the gate yourself before you report a change done. `depot ci run list` and `depot ci logs <run>` read CI's runs, and `depot ci run --workflow .depot/workflows/ci.yml` runs CI's own gate on your uncommitted changes, with the Depot CLI `mise.toml` pins (an older one finds no repository behind an `entire://` remote).
- CI builds against the sibling commits `siblings.lock` pins, fetched as the bundles each sibling's own CI publishes on every push. Pre-commit stops while any sibling checked out beside this one has uncommitted or untracked files or a HEAD no remote branch holds, naming each one and what to do. It then pins each sibling whose HEAD moved forward and stages the lock, so a commit pins the sibling commits it was tested against: it stops on a HEAD behind or diverged from its pin, it keeps the pins of a commit that changes the lock itself or concludes a merge, and `SIBLINGS_ALLOW_DRIFT=<name>` leaves a pin where it is, never past uncommitted or unpushed work. Pre-push stops a push whose commit carries no lock, which CI's checkout stops on, or whose pin no remote branch holds or its sibling's CI never ran on, so no bundle of it exists. `sh .agents/siblings status` shows each pin beside its sibling's HEAD and CI run, `sh .agents/siblings pin` moves pins by hand, and `sh .agents/siblings at-pins`, which a release runs before it tags, stops unless every sibling is checked out, clean and at its pin.
- Every push publishes its commit as a git bundle, which the repositories that read this one fetch in CI (`sh .agents/siblings publish`, in CI only).
- A release of this repository runs with the rest of the workspace's, from ../platform (`mise run release`), and is a person's. `mise run version <X.Y.Z>` writes it into the files, and an agent may run it; `mise run release <X.Y.Z>` tags the pushed commit CI passed, publishes what a registry lacks and waits for the mirror, and run again it resumes where it stopped.
- Every push of `main` and of a release tag (`@mountaya/*`) also reaches the read-only public mirror, https://github.com/mountaya/sdk-typescript, which Depot CI pushes (`.depot/workflows/mirror.yml`); where it cannot, a person runs `bash .agents/mirror` from a clone, and nothing else writes it. Published metadata and links for readers name the mirror; contributors clone, push and review here.
- Review happens on Entire trails. Read one with `entire trail show <number>` and answer its findings with `entire trail finding` (the `address-findings` skill). Creating, approving and merging a trail is the person's.
- Entire's repository, trail, login and setup commands are the person's too: suggest them, never run them.

### Shared conventions

Claude Code: model `claude-opus-5-5`, effort `xhigh`, plugins `mountaya-core@mountaya`, `entire@entire-skills`, `mountaya-typescript@mountaya`, all set in `.claude/settings.json`.

Any other agent: the same conventions are plain skills in the `mountaya/ai` repository (https://github.com/mountaya/ai), installed for your user (`-g`) rather than into this repository. `sh .agents/setup` does it for Codex and Cursor; by hand, from a checkout beside this one:

```bash
npx skills add ../ai -g --skill google-typescript-best-practices --skill graph-first --skill retrieve-via-ctx --skill typescript-conventions
```

Entire's own skills (search, explain, recall, review, address-findings and the rest) come with `entire@entire-skills` in Claude Code. Any other agent installs them with `npx skills add https://github.com/entireio/skills -g --all`.

<!-- mountaya-ai:tooling:end -->
