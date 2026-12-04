# AGENTS.md

The `@mountaya/*` packages for TypeScript and JavaScript: a transport, a renderer, the studio's
rules and a React binding of each. This file is the rules a change is held to. `README.md` is for
consumers, `CONTRIBUTING.md` for the setup, the build, the gates and the release; where two of
them overlap they agree, so fix the mismatch rather than pick a side.

## Gates

A change is done when `npm run verify` passes: lint, test, build, publint and attw, root gates
included. A Claude Code Stop hook sends a turn that changed the tree back once until it has
(`scripts/check/verified-tree.mjs`). A push is ready when `mise run ci` passes, `npm run ci` on
the Node floor and then on the pinned Node; pre-commit runs `mise run ci:quick`. `mise tasks` and
the root `package.json` list the rest.

```bash
npm run typecheck                           # the tight loop
npm run test:watch -w @mountaya/elements    # one package's suite; -w scopes any package script
npx vp test run scripts/check/<dir>/<file>  # one root gate
npm run format                              # the repair, when lint reports formatting
npm run conformance                         # the contract fixtures; writes ../schemas' report
mise run test:coverage                      # each package's coverage; reports, never fails
grep -n '^## ' ../schemas/sdk/SPEC.md       # the shared specification: read the section you touch
```

Run the task graph through a root script, never `vp run` alone: the runner answers 0 for a run in
which a task never ran, and `scripts/check/run-gate.mjs` does not. A package type-checks against
its siblings' `dist/`, so build first (`CONTRIBUTING.md`, "Build order is real"). When a gate
fails, read its header and the comment above the assertion; `CONTRIBUTING.md` maps each kind of
change to the gates it meets.

## Where a change belongs

Two families, divided by who calls `fetch`: `client` and `client-react` call it and render
nothing, `elements` and `elements-react` render and never call it. `studio` is what a studio does,
with no framework and no renderer, and TypeScript-only: every other SDK reports `studio.*` as
scoped. `studio-react` is the assembled studio, the one package that brings a design system.
The client runs in Node, a worker, a browser and React Native, and no core module of it imports
its admin unit. Each package's `src/boundary.test.ts` asserts its line, and `CONTRIBUTING.md`
gives each package's share. Most new boundaries are a bundle, a subpath in `exports`, not a package.

- Wire shapes and operations are generated from `../schemas`; a wrong shape is fixed there.
- Geometry, units, formatting, style constants and layer order are data and pure functions in
  the renderer-free subpaths of `@mountaya/elements`.
- What names React, a hook or JSX lives in a `*-react` package, and nothing shared depends on it.
  If a port would need it, it must not live in a `*-react` package.
- The test is state, not size: a binding that holds a machine (a debounce, an abort discipline)
  moves it into an engine of the shared package, as `useSearch` did into `SearchEngine`; a
  binding keeps its framework's own state (a pointer drag, a focus ring, an open menu).
- An element takes per-component `on*` props, `strings`, `className` and `style`. The studio takes
  host-level seams on `MountayaStudioHost`, and `overrideStudioHandler` is how one verb is
  replaced without restating the rest.
- A fact about one module goes in its docblock, a fact a gate holds in the gate's header.

## Invariants

- `*.gen.ts` and `dist/` are never edited by hand. A `*.gen.ts` names in its header what it is
  printed from, where a wrong shape is fixed. Its names are the contract's: every walk skips them.
- A new shared rule gets a registry entry and a fixture in `../schemas`, a fixture is never edited
  to make a test pass, and `scripts/check/contract/conformance.test.mjs` fails a registry entry
  with no runner and a runner with no entry.
- One kind of file per directory, from a closed list: `components`, `contracts`, `engines`,
  `handlers`, `hooks`, `providers`, `rules`, `stores`, `testing`; a component `PascalCase.tsx`, the
  rest `camelCase.ts`, a test beside its subject (`scripts/check/source/lint-file-structure.mjs`).
  The naming law is the header of `scripts/check/source/lint-naming.mjs`.
- Every published symbol is API, with a docblock: an accidental export is a support obligation at
  the next major. A new export is done when every gate that enumerates it agrees.
- An optional member is `?: T | undefined`, and a new optional callback is a property.
- No `any`, no `unknown` as a shortcut, no `@ts-ignore`, `@ts-expect-error` or `@ts-nocheck`,
  tests included; an `as` only at a boundary, with its reason. Named exports only (`export default`
  only where a tool or Next.js reads one); no `namespace`, `export let` or `require()`.
- `@mountaya/*` peers are exact and other peers ranges, so the one-version release installs.
- A module that reads a program, a source file or a checker imports `@typescript/typescript6`,
  never `typescript`.
- An engine tells its listeners through `rules/listeners.ts`. A dispatch nobody awaits is caught.
- A seam a host answers is a function that reads and one that subscribes and returns its release,
  never a hook (`packages/studio/src/viewer/rules/url.test.ts`). A handler imports no
  implementation of a seam; a missing one falls back to its inert form.
- A studio verb's contract states its `output` beside its `input`, and a refusal before any
  question is its `precondition`.
- A refusal names the value it refuses and what to do, through the package's own printer
  (`packages/elements/src/errors/rules/print.ts`), never as the renderer's own error.
- An inline style setting a `--mtya-*` property goes through `elementStyle`.
- A key of the studio's copy exists because a surface reads it
  (`scripts/check/prose/studio-strings.test.mjs`).
- Test every change: a behaviour test that fails before the fix, deterministic (fake timers, no
  wall clock, no network); a new never-rule, a `boundary.test.ts` assertion. Ask before deciding a
  published API.

A README is for a consumer, every fenced `ts` block in it compiles, and so does every `@example`.
A published docblock is consumer documentation. Prose is present tense, with no em dash, no
narration and no counts. A consumer-visible change adds a changeset (`.changeset/README.md`).
`CONTRIBUTING.md`, "Writing documentation", has the rest.

The language style is `mountaya-typescript-conventions` and `mountaya-google-typescript`, the
contract workflow `mountaya-sdk-parity`. The vendored `vercel-react-best-practices` applies
without its `server-*` rules (a bundled library, no RSC), and `vercel-composition-patterns`
because a published component's props are a contract. Git is read-only for an agent.

<!-- mountaya-ai:tooling:begin -->
<!-- Generated by mountaya/ai (scripts/apply.mjs). Edit .agents/manifest.json instead. -->

## Agent tooling

`entire` and `mise` are required; `CONTRIBUTING.md` says how to install them and what else helps. `sh .agents/setup --check` reports what is missing (running it without `--check` is the person's).

- **Skills** are in `.agents/skills/`, where Codex and Cursor read them and Claude Code reads them through `.claude/skills/`. `mountaya-google-typescript`, `mountaya-sdk-parity`, `mountaya-typescript-conventions` are rendered from mountaya/ai's `conventions/`: change them there, never here.
- **Code structure:** `entire graph query --profile full "<the task in one sentence>"` finds the code for a task, and `entire graph impact --symbol <name>` shows what a change to a symbol reaches, before you search by hand.

<!-- entire-agent:begin -->
### Memory of past work

- Start a substantial task with `entire brain brief "<task>" --json`, and look for earlier work with `entire search "<topic>" --compact` (across every Mountaya repository: `entire brain workspace query mountaya "<query>"`).
- Before editing a file, `entire brain recall --locus <file>` lists what Brain knows about it (Claude Code is shown it on its own). Before changing a line you do not understand, ask `entire why <file>:<line>`.
- Record a durable decision, gotcha or invariant the code cannot show with `entire brain remember "<fact>" --kind decision|gotcha|invariant`, naming the file or symbol it is about so it surfaces there. `--path` takes a taxonomy path (`architecture.billing.decision`), never a file. Facts about a repository go to Brain, which every agent shares; an agent's own memory holds only the person's preferences.
- Brain and Entire record in the repository a command or session runs in: change a sibling from inside it (`cd ../<repo>`), after reading its AGENTS.md, and record a fact about it from there.
- Brain and checkpoints say what was decided and what failed before. Current source and a passing test outrank both.
<!-- entire-agent:end -->

### Review and CI

- Before you report a change done, run `sh .agents/siblings gate`. It runs the quick gate (`mise run ci:quick`) of every repository checked out beside this one that the change reaches, one at a time, with the render check of each one ai renders where ai changed and `mise run generate:check` where a sibling it reads changed; `sh .agents/siblings impact` lists them first, and why. A change to ai or schemas is done once every repository it reaches passes.
- CI runs on Depot for every push to Entire (`.depot/workflows/ci.yml`): the gate, `mise run ci` (tests and the build), split into jobs that run in parallel (`gate`, `browser`), each job a check on the commit. Pre-commit runs formatting and linting (`mise run ci:quick`). Run the gate yourself before you report a change done. `depot ci run list` and `depot ci logs <run>` read CI's runs, and `depot ci run --workflow .depot/workflows/ci.yml` runs CI's own gate on your uncommitted changes, with the Depot CLI `mise.toml` pins (an older one finds no repository behind an `entire://` remote).
- CI builds against the sibling commits `siblings.lock` pins. Pre-commit pins each sibling whose HEAD moved forward, and stops while a sibling has uncommitted work or a HEAD no remote branch holds, so a sibling's change is pushed before the commit that needs it; `CONTRIBUTING.md` says the rest, and `sh .agents/siblings status` shows the pins.
- Every push publishes its commit as a git bundle, which the repositories that read this one fetch in CI (`sh .agents/siblings publish`, in CI only).
- A release of this repository runs with the rest of the workspace's, from ../platform (`mise run release`), and is a person's. `mise run version <X.Y.Z>` writes it into the files, and an agent may run it; `mise run release <X.Y.Z>` tags the pushed commit CI passed, publishes what a registry lacks and waits for the mirror, and run again it resumes where it stopped.
- Every push of `main` and of a release tag (`@mountaya/*`) also reaches the read-only public mirror, https://github.com/mountaya/sdk-typescript, which Depot CI pushes (`.depot/workflows/mirror.yml`); where it cannot, a person runs `bash .agents/mirror` from a clone, and nothing else writes it. Published metadata and links for readers name the mirror; contributors clone, push and review here.
- Review happens on Entire trails. Read one with `entire trail show <number>` and answer its findings with `entire trail finding` (the `address-findings` skill). Creating, approving and merging a trail is the person's.
- Entire's repository, trail, login and setup commands are the person's too: suggest them, never run them.

Claude Code runs `claude-opus-5-5` at effort `xhigh` with the plugins `mountaya-core@mountaya`, `entire@entire-skills`, all set in `.claude/settings.json`. Entire's own skills (search, recall, explain, review, address-findings) come with `entire@entire-skills` there, and `.agents/setup` installs them for Codex and Cursor.

<!-- mountaya-ai:tooling:end -->
