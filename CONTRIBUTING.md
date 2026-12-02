# Contributing

This file is the setup, the commands, the build and the release. The rules a change is held to
(the layout, the naming law, where a change belongs, the gates, the documentation rules) are in
[AGENTS.md](AGENTS.md), which is the working agreement for every contributor, human or agent.

## Getting set up

```bash
entire repo clone /et/mountaya/sdk-typescript
cd sdk-typescript && sh .agents/setup
```

`sh .agents/setup` clones `schemas` and `ai` beside this repository (as `../schemas` and `../ai`),
installs mise and the toolchain `mise.toml` pins, and runs `npm ci`. It asks before each step and
does only what is missing, so it is also what to run to update; the end of this file says what
else it sets up.

One clone, one install, one lockfile. Every package is an npm workspace under `packages/`,
so `@mountaya/elements` resolves `@mountaya/client` to the copy in this repository without
anything being linked by hand. The two sibling checkouts are read by the gates that reach outside
this repository: `../schemas` by the contract gates, `../ai` by the gate that compiles the product
skills. A local run tolerates either one missing; `npm run ci` refuses to start without both.

```
sdk-typescript/
  packages/client/           @mountaya/client
  packages/client-react/     @mountaya/client-react
  packages/elements/         @mountaya/elements
  packages/elements-react/   @mountaya/elements-react
  packages/studio/           @mountaya/studio
  packages/studio-react/     @mountaya/studio-react
  examples/                  not published: applications built against the packages
```

`examples/*` are workspaces for one reason: npm then links the packages into them from this
repository instead of fetching them from the registry, so an example is built against the code
on the branch. They are `private` and every turbo task is filtered to `packages/*`, so nothing
there joins `verify`: `npm run build:examples` and `npm run lint:examples` run them, and
`npm run ci` does so after `verify`. The question they answer is the one `verify` cannot: whether
a real bundler can build an application out of these packages.

`examples/client-node` and `examples/studio-node` are not a bundler question. Neither has a
bundler: `"module": "nodenext"`, no DOM in its `lib`, and `node src/main.ts` to run it (Node
22.18 or later, the packages' floor). What each answers is whether a server integration can
import these packages the way Node itself resolves them, the client in the first and the studio
in the second. `publint` and `attw` read the published layout and the published types; neither
runs a line of it.

`examples/next-app` is the one that builds against the packages' `dist`. Next.js's bundlers are
handed no export condition, so `npm run build:examples` builds the packages before it, and a change
to a package reaches it after `npm run build`.

The examples hold no task of the graph and import nothing of Vite+: each is a consumer's
application, on the bundler and the compiler a consumer installs, and its files are printed in the
documentation as they are. `scripts/check/run-examples.mjs` runs a script in every one that has it.
The root depends on `@vitejs/plugin-react` at another version than theirs, which is what has npm
install theirs beside the Vite they declare rather than beside the root's `vite`, the Vite+ core
under that name.

## Build order is real, and the task graph owns it

A workspace link is not a source link: `@mountaya/elements` resolves `@mountaya/client` through
its published `exports`, whose `types` condition points at `dist/`. So a type-check in one package
reads another's **built** declarations, and a change to the client does not reach the elements'
type-check until the client has been built. A package's suite is the exception: its
`vite.config.ts` puts the `@mountaya/source` condition first on `resolve.conditions` and
`ssr.resolve.conditions`, so a suite runs against its siblings' source (the root
`vitest.config.mts` says why). A compiler-API probe inside a suite still reads the built
declarations.

You do not have to think about that. `lint`, `test`, `publint` and `attw` in
`scripts/check/gateTasks.mjs` reach a built dependency before they check anything, so
`npm run lint`, `npm test` and `npm run build` run from the root and the order is derived from the
dependency graph rather than remembered.

**The edges are written out, and a guard holds the plan to them.** `vp run` reads a package's
workspace dependencies off the `workspace:` protocol, which npm does not have, so the order it would
work out for itself holds nothing here and says nothing about it. `gateTasks` names each edge in
full from the manifests. The runner's exit code is not enough either: a run that could not read its
cache ends with 0 and nothing run. `scripts/check/run-gate.mjs` reads the plan before the run and
the summary after it, and fails unless every task was planned once, in order, and reported as
passed.

**`test` waits for its dependencies' suites and for its own build, and both are load-bearing.** The
boundary suites of the
packages that publish a renderer-free or a design-system-free entry read `dist/` to prove the
artifact keeps the promise the source graph makes, and build the package first where `dist/` is
missing; the build cleans before it writes. So there are two races, and they need different edges:

- **`dependencies: ["test"]` orders a suite against its dependency's suite.** Without it, a dependency's in-suite
  build can empty its `dist/` while a dependent's probe type-checks against it. That surfaces as
  `TS7016: Could not find a declaration file for module '@mountaya/elements'`, a different
  failure each run, which is the tell.
- **`own: ["build"]` orders a suite against its OWN build.** The other edges constrain a package's
  dependencies, never the package itself. Naming `build` keeps a package's build and its suite from
  starting at the same moment, into the same `dist/`, and makes the in-suite build unneeded. A build
  waits for its dependencies' builds, so a suite does as well.

**`ROOT_INPUTS` names the root files a package task reads**, file by file and never by a glob: the
root scripts the tasks run and the modules they import, the hygiene module, both tsconfig bases and
what the linter is told. A task is hashed over its package's own files, its siblings' sources and
builds, the lockfile and that list, so a root file a task reads and the list leaves out replays a
cached pass when it changes: the check does not run, and reports that it passed. A file no task
reads (a root suite, a budget, the Node pin) is left out, so editing it re-runs no package task.
`scripts/check/gateTasks.test.mjs` derives the set from the packages and fails the list where the
two differ. The runner also watches what a task reads as it runs, which catches what a list forgets;
it is not enough alone, because it hashes what it watched once the task has ended, and a file saved
meanwhile would be recorded as the one the task read.

A `build` leaves the test files and the Markdown out of its inputs, which it provably does not read,
so a README edit invalidates no artifact. `lint` reads the Markdown, because
`check-readme-snippets.mjs`, `generate-readme-exports.mjs --check` and
`generate-readme-props.mjs --check` read `README.md` and must run again when it changes.

A pass is replayed from the cache on a laptop alone: under `CI`, or with `GATE_CACHE=off`, every task
runs. `npm run build` writes `dist/` back from the cache, and no other task writes anything back.

**A `@mountaya/*` peer is also a devDependency, in every package that has one.** A peer is the
CONSUMER's resolution, and npm links a sibling for the fields that are the package's own: without
the pair, a package may type-check against a sibling that is not installed, which reports as
`TS7016` naming a `.js` path and suggesting an `@types` package that does not exist. The pairing is
asserted by `scripts/check/packaging/packaging.test.mjs`, so a package that declares one without the
other fails there rather than in a stranger's `tsc` run.

## Node

`npm run ci` runs the suite on two Node versions. The floor is the root `package.json`'s
`engines.node`, the range every package publishes, and the ceiling is the version `mise.toml` pins,
the one this repository is developed on, with the npm beside it. The `ci` task in `mise.toml` starts
the floor's run with `mise exec node@<floor>`, so the floor is written there as well: a task that
read it from the manifest would need a template, and mise asks before it trusts a file with one.
`scripts/check/packaging/packaging.test.mjs` holds every package's `engines.node` and the task's
floor to the root's, and the pin at or above it, so no copy can drift from what the suite runs on
and the floor advertised to consumers stays a claim something checked. To move the floor, edit the
root's `engines.node`, then the strings the packaging gate names. A shell where mise is activated is
on the pinned Node in this directory, and `mise exec -- <command>` runs one command on it in any
shell.

The floor is a `>=` range rather than an exact pin because a later Node is supported. It is not
the `mise.toml` pin because the two answer different questions: the runtime a contributor builds
on is not the runtime a consumer runs on, and these packages ship to browsers, workers and React
Native as well as to Node. The header of `scripts/check/ci.mjs` gives the reason for the floor's
release.

## The commands

The full list, with one line on each, is [AGENTS.md's Commands](AGENTS.md#commands). The ones
this file explains:

```bash
npm run verify     # lint, test, build, publint and attw, in the order a failure is cheapest to read
npm run ci         # npm ci, verify, the examples; then test:install on the ceiling Node
mise run ci        # clean and the disk check, then npm run ci on the Node floor and the pinned Node: what CI runs on every push
```

What `lint` and `test` run, and why their root half runs once rather than per package, is in
AGENTS.md's Commands, beside how to scope a command to one package.

`test:install` is the one command that reaches the npm registry, which is why it is outside
`verify`. It builds and packs the packages, then installs each leg of
`scripts/check/consumer-install.mjs` into a clean directory under the system's temporary directory,
outside every workspace, with the install line a package's README gives and each `@mountaya/*`
name replaced by its tarball. The leg then builds its application and type-checks it with
`skipLibCheck: false` and `exactOptionalPropertyTypes: true`, which is where a peer the workspace
hoists and no manifest declares, or a declaration a strict project cannot compile, fails. The
third-party packages a README names install at the version the line names or the registry
serves, so a leg can fail on a release nobody here made, which is what a consumer meets.

`npm run test:install -- --leg vite-map --keep` runs one leg and leaves its directory in place.
The gate's first step, `mise run clean`, deletes such a directory, and one a failed leg kept, an
hour after anything last wrote to it, since each holds gigabytes.
A scaffold under `tests/install/` is the application before the SDK is installed. It states every
compiler option its bundler writes for itself, because a leg whose build wrote another option
into `tsconfig.json` fails: the options in the scaffold are the ones the type-check ran under.
The legs, the lists that excuse a known refusal and the reason for each are in the runner's
header.

### Before you push

```bash
mise run ci
```

`mise run ci` is the whole check a change gets, and Depot CI runs it on every push to Entire
(`.depot/workflows/ci.yml`), against the commits of `../ai` and `../schemas` that `siblings.lock` pins.
It runs `npm run ci` on the floor, then on the ceiling, and a failure on the floor stops it there: a
change that breaks the floor is not ready on the ceiling either. What `npm run ci` refuses before it
starts and what it runs under are in AGENTS.md's Commands; this is why. A Node that is neither end
proves neither end of the range the packages publish. The floor run leaves the registry and the
browser to the ceiling run, because a second Node version answers neither differently. `../schemas` is checked
out at the commit you mean to check against, since the contract gates read it. Under `CI=true`
Playwright also fails a stray `.only`, retries a failed test once with a trace and writes its
report to `tests/browser/playwright-report/`. The script's header gives the reason for each step
and for each end of the version list.

### The loops

The gates above answer "is the branch shippable". These answer "is what I just typed wrong",
which is a different question, asked far more often.

```bash
npm run typecheck                              # the two type-checks alone, per package, in dependency order
npm run test:watch -w @mountaya/studio-react   # one package's suite, on save
npm run dev -w @mountaya/elements              # tsup --watch, for editing a package a sibling type-checks against
```

`typecheck` exists because `lint` is the wrong tool for the tight loop: it also runs the README
generators and the snippet gate, which compiles every fenced `ts` block in the README against the
package's real declarations. That is worth doing before a push and not after every save. `lint`
runs `typecheck` rather than restating it, so there is one definition of the type-only loop.

`dev` matters because a package type-checks against its siblings' `dist/`: editing
`@mountaya/elements` and type-checking `@mountaya/studio` against it means rebuilding the first,
and `dev` does that on save.

**`lint` reports and `format` repairs.** A single `biome check --fix` would apply every safe fix
and exit 0, which is a violation repaired inside the runner, thrown away with it, and left on the
branch. If `npm run lint` complains about formatting, run `npm run format`.

## Releasing

The packages are one release train at one version. See
[`.changeset/README.md`](.changeset/README.md) for why that is a property of the manifests
rather than a preference, and for what a release note says: a consumer-visible change adds a
changeset, and a released CHANGELOG section never changes.

This repository alone checks and publishes the packages. A release runs from `main`, in this
order (platform's `mise run release` runs it beside the other SDKs', one SDK at a time):

```bash
mise run version 0.2.0          # the changesets' bump and the changelogs, files only; an agent may run it
git commit -s -am "version: Release v0.2.0" && git push origin main   # the person's; CI runs the gate on it
mise run release 0.2.0 --check  # every check and the plan, changing nothing
mise run release 0.2.0          # tags that commit, pushes the tags, publishes, waits for the mirror
```

`mise run version` refuses a version the pending changesets do not lead to before it writes
anything, then moves the notes changesets writes at the top of each CHANGELOG.md, with any written
by hand under `## [Unreleased]`, into `## [<version>] - <today>`, the section each package's tag
carries, refuses notes naming what no package publishes, and writes `package-lock.json` for the new
versions. `mise run release` (`scripts/release/release.mjs`, which `npm run release` also runs) runs
no gate: it tags only the commit `origin`'s `main` is at, once CI finished green on it, the browser
job included, with `../ai` and `../schemas` clean at the commits `siblings.lock` pins, the npm
account checked, and the tags and the registry free for the version. Its header names every refusal,
collected into one report. It then builds and packs the tarballs, makes each `<name>@<version>` tag
with its CHANGELOG section, pushes the tags to `origin` in one push (Entire takes no atomic push),
publishes what the registry lacks in dependency order, npm asking on the terminal for whatever
second factor the account wants, waits after each publish until the registry serves it, and waits
until the read-only mirror,
[`mountaya/sdk-typescript`](https://github.com/mountaya/sdk-typescript) on GitHub, holds them.
The mirror is filled from `origin` by the Depot workflow mirror.yml, or, where the workflow
cannot reach GitHub, by a person running `bash .agents/mirror`, and the release reads that
workflow's runs on Depot. Each step
reads where it stands from the clone, `origin`, the mirror and the registry, so a run that
stopped anywhere is taken up by running the same command again.

A fix to the *shape* the operations speak (a field, an enum, a namespace, a scope) belongs in the
descriptions at [`mountaya/schemas`](https://github.com/mountaya/schemas), not in a
generated file here: the next generation overwrites it.

## Licensing a contribution

The packages are published under the Mountaya SDK License ([LICENSE.txt](LICENSE.txt)), and its
section 11 is the licence a contribution is given under: code, a patch, documentation or a
translation you submit is licensed to Mountaya SAS on the terms that section states, and you keep
your moral rights. Sign off every commit with `git commit -s`. The `Signed-off-by` line is the
[Developer Certificate of Origin](https://developercertificate.org/): it certifies that you wrote
the change or have the right to submit it, and it is how you accept section 11 for that commit.

## Reporting a security issue

Never in public: see [SECURITY.md](SECURITY.md).

<!-- mountaya-ai:contributing:begin -->
<!-- Generated by mountaya/ai (scripts/apply.mjs). Edit .agents/manifest.json instead. -->

## Working with an AI agent

Any coding agent is welcome here. `AGENTS.md` is the entry point for all of them: read it, or have your agent read it, before the first change.

| Agent | What it picks up from this repository |
| --- | --- |
| Claude Code | `CLAUDE.md`, which imports `AGENTS.md`; `.claude/settings.json` (model, permissions, plugins, MCP servers); rules and skills under `.claude/` |
| Codex | `AGENTS.md`, `.agents/skills/` |
| Cursor | `AGENTS.md` |
| Any other | `AGENTS.md` and `.agents/` |

**Getting the code.** Every Mountaya repository lives on Entire. Install the Entire CLI and log in once per machine, clone this repository, and let `.agents/setup` do the rest. It clones what this repository builds against beside it, `mountaya/ai` included, installs the git hooks, turns Entire's recording on for every agent, gives your agents the shared conventions, sets Brain up and installs the toolchain. It asks before each step and does only what is missing, so it is also what to run to update; `--check` reports without changing anything.

```bash
brew install --cask entireio/tap/entire && entire login   # once per machine (Linux: curl -fsSL https://entire.com/install.sh | bash)
entire repo clone /et/mountaya/sdk-typescript
cd sdk-typescript && sh .agents/setup
```

**CI runs on Depot.** Every push to Entire runs the gate, `mise run ci` (tests and the build), on Depot CI, split into jobs that run in parallel (`gate`, `browser`), and each job shows as a check on the commit in Entire. Run `depot login` once, and `depot ci run list` and `depot ci logs <run>` read its runs from your terminal; `depot ci run --workflow .depot/workflows/ci.yml`, with the Depot CLI `mise.toml` pins, runs it on your uncommitted changes, without a push. CI builds against the commits of the repositories beside this one that `siblings.lock` pins, fetched as the bundles each sibling's own CI publishes on every push. `pre-commit` keeps the lock on what you tested: it stops while any sibling checked out beside this one has uncommitted or untracked files or a commit not yet pushed (any branch will do), naming each one, then pins each sibling whose HEAD moved forward and stages `siblings.lock`, and stops on a HEAD behind or diverged from its pin. A commit that changes `siblings.lock` itself, such as a rollback, or concludes a merge keeps the pins it sets, and `SIBLINGS_ALLOW_DRIFT=<name> git commit` leaves a pin where it is, never past uncommitted or unpushed work. `pre-push` stops a push whose commit carries no `siblings.lock`, or whose pin no remote branch holds or its sibling's CI never ran on, and `sh .agents/siblings status` shows where each pin stands. A release runs `sh .agents/siblings at-pins` before it tags, which stops unless every sibling is checked out, clean and at its pin, so the release tags what CI tested. A pin may name an unreleased commit on any branch. Every push publishes its commit as a git bundle, which the repositories that read this one fetch in CI: a commit can be pinned there once its run has passed its publish step. A push of `main` or of a release tag also reaches the read-only public mirror on GitHub, https://github.com/mountaya/sdk-typescript, from Depot CI: the mirror takes no change of its own, so clone, push and open trails here. `pre-commit` runs `mise run ci:quick`: formatting and linting, and `git commit --no-verify` skips it.

**Review happens on trails.** Push a branch and open a trail with `entire trail create --branch <branch>`; `entire review` runs a multi-agent review of the branch first, if you want one. Merge on entire.com or by merging into `main` and pushing it: CI runs the gate either way.

**Rules every agent follows here.**

- Git is read-only for an agent: it reads diffs, logs and status, and a person commits and pushes.
- Entire's repository, trail, login and setup commands are yours. An agent reads trails, checkpoints and Brain, answers trail findings and records facts with `entire brain remember`; it suggests everything else.
- `.claude/settings.json`, `.githooks/`, `.depot/workflows/ci.yml`, `.depot/workflows/mirror.yml`, `.agents/mirror`, `.agents/siblings` and `.agents/setup` are rendered from `.agents/manifest.json`. Change the manifest and run `node ../ai/scripts/apply.mjs`, never the files themselves.
- Personal settings go in `.claude/settings.local.json`, which is never committed.

**Recorded sessions.** Entire records your agent sessions as checkpoints and pushes them with your commits, where everyone who can read this repository can read them: that is what lets `entire search`, `entire experts` and a trail's resume work from any machine. Secrets and personal data are redacted on a best-effort basis. To keep yours on your machine, run `entire configure --local --skip-push-sessions` once.

<!-- mountaya-ai:contributing:end -->
