# Changesets

A changeset is a note, committed beside the change it describes, saying which packages moved
and how far. `npm run changeset` writes one; `mise run version <X.Y.Z>` turns every pending one
into version bumps and CHANGELOG entries; `mise run release <X.Y.Z>` tags the commit CI passed,
pushes the tags, publishes what the registry lacks and waits for the mirror to list the tags.

## A change a consumer can see adds a changeset

Every manifest carries the version the registry serves, and a released section of a
`CHANGELOG.md` never changes: its tag carries it verbatim, and the mirror's GitHub Release shows
it. So a change a consumer can see adds a changeset (`npm run changeset`), written as described
below, and the next `mise run version` turns it into the bump and the notes. A note no changeset
fits, written by hand, goes under the package's `## [Unreleased]`, which the same run moves into
the release's section.

## Releasing

A release is run by a person, in order, from `main`, on its own or from platform's
`mise run release`, which releases the SDKs one at a time:

1. `mise run version <X.Y.Z>` (`scripts/release/version.mjs`) writes the release into the files and
   nothing else, so an agent may run it. It asks changesets which version the pending changesets
   lead to and refuses before writing anything where that is not `<X.Y.Z>`; otherwise it runs
   `npm run version`, which bumps every package of the `fixed` group, rewrites the exact pins and
   writes each changeset into the changelogs, a package with no changeset of its own noted with
   the dependencies it moved. It refuses unless every package carries `<X.Y.Z>`, then puts the
   notes where the release reads them: changesets writes its section under a `## <X.Y.Z>`
   heading at the top of a changelog that opens on `## [Unreleased]`, since it reads no bracketed
   heading as a version, so the run moves that section, with anything written by hand under
   `## [Unreleased]`, into `## [<X.Y.Z>] - <today>` right below `## [Unreleased]`, which is left
   empty. It refuses a `CHANGELOG.md` that still holds no notes under `## [<X.Y.Z>]`, the section
   the release writes into the package's tag, and notes that name in backticks what no package
   publishes, as `scripts/release/changelog.test.mjs` would on the version commit. Last, it writes
   `package-lock.json` for the versions the manifests now carry
   (`npm install --package-lock-only`), which `changeset version` leaves naming the versions
   before. Run again, it finds that section and the lockfile written, and changes nothing.
2. The diff is reviewed, committed as `version: Release vX.Y.Z` (the commit message every
   Mountaya SDK's release takes) and pushed like any other change, and CI runs the gate on it,
   the browser suites included.
3. `mise run release <X.Y.Z> --check` runs every check of the release and prints its plan,
   changing nothing; `mise run release <X.Y.Z>` then asks, `--yes` answering for it, and releases.

`mise run release` (`scripts/release/release.mjs`, which `npm run release` runs as well) runs no
gate: CI finished green on the exact commit is the proof, and its header names every refusal, all of
them collected into one report before anything happens. It refuses a run off `main`, on a commit
other than the one `origin`'s `main` is at, on a Node other than the one `mise.toml` pins, with
changesets still pending or with anything uncommitted, so a release is always a reviewed bump of a
commit everyone can check out, built on the runtime `npm run ci` runs the whole suite on. It refuses
a commit CI did not finish green on (the gate's workflow, ci.yml, on the newest run of the push of a
branch, whatever mirror.yml did on the same run; a tag's run and a run on uncommitted work stand for
nothing), `../ai` or `../schemas` anywhere but checked out clean at the commits `siblings.lock`
pins, a package that does not carry the version or whose changelog holds no notes for it, a tag of
the release that stands on another commit or at another object here, on `origin` or on the mirror, a
version the registry holds that no tag on this commit stands for, or a version behind one it holds,
and an npm account that is logged in as nobody or holds no role in the `mountaya` organisation. It
also refuses an install line of a README whose `maplibre-gl` names no version or another than
`MAPLIBRE_WORKER_VERSION`, the release the published worker is built from. Moving that pin is a step
of its own: the workspace's renderer, then the worker rebuilt
(`npm run build -w @mountaya/elements`), then every install line. The tarballs carry no npm
provenance attestation: the registry mints one only from a hosted build's identity token, and
nothing here runs on a host.

Once it is through, it takes the release lock that `sh .agents/siblings gate` stops on, then
runs `npm ci`, the build and `npm pack --dry-run` of each package on the clean tree, makes each
tag, `<name>@<version>`, annotated on this commit with the package's `CHANGELOG.md` section for
the version kept verbatim, and pushes the tags to `origin` in one push (Entire takes no atomic
push). Only then does it publish, each package the registry lacks in dependency order. npm runs
on the release's terminal, so where the account asks for a second factor npm asks for it there,
opening its approval in the browser or asking for an authenticator's code; tick npm's option to
skip two-factor authentication for the next 5 minutes, and one approval covers every package.
The registry accepts a publish before it serves it, so after each one the release waits until
`npm view` lists the version and its tarball answers, whatever npm printed: up to ten minutes
where npm succeeded, and one where it failed, in case an earlier publish is still being
processed. A version that appears is published, and one that never does stops the run on npm's
own message.
It then waits until the registry serves the version as `latest` of every package: a `latest`
left on a placeholder such as `0.0.0-stage`, which npm's staged publishing leaves, is refused
with `npm dist-tag add` and `npm stage approve` as its fixes. Last, it waits up to ten minutes
for the Depot workflow mirror.yml, which pushes every push of `main` and every release tag from
`origin` to the read-only mirror on GitHub, https://github.com/mountaya/sdk-typescript, and makes
a GitHub Release of each tag, named as the tag is and noted with that section. Where the workflow
cannot reach GitHub, a person runs `bash .agents/mirror`, which does the same from a terminal;
nothing else writes to the mirror. It reads the runs of the tags' push on Depot: one that finishes
is confirmed by the mirror listing the tags, and one that fails or is cancelled stops the release
at once with the end of its log, unless the mirror lists the tags all the same, which passes with
a warning that their Releases were not checked. The last line names where the release is.

Every step reads where it stands from the clone, `origin`, the mirror and the registry, and
nothing keeps a state of its own: a tag made here is kept, a tag `origin` holds is not pushed
again, a package the registry holds is skipped, and a run with nothing left to publish builds
nothing. So a release that stopped anywhere, on a failed push, a refused publish or a mirror
that is late, is taken up by running `mise run release <X.Y.Z>` again.

**`mise run release` refuses to publish without terms a consumer can embed under**: a root
manifest with no `license` or one that reads `UNLICENSED`, a licence text it names that is
missing or empty, or one that still holds an unfilled template field such as `[DATE]`. That
refusal is the first one the release reports.

## The packages are one release train, and `fixed` is why

`config.json` puts every package in a `fixed` group, so they always carry the same version and are
always published together. That is not a preference: it is what the manifests already require. Every
`@mountaya/*` peer here is pinned EXACT (`"@mountaya/client": "0.3.0"`, not `^0.3.0`), which
`scripts/check/packaging/packaging.test.mjs` asserts and explains: a caret on a `0.x` sibling makes
the first ordinary breaking release unsatisfiable for every consumer at once. An exact pin is only
installable if the sibling it names is published at that version, so a release of one is a release
of all of them whether or not anything says so.

The group is listed in `config.json` by name, so **a new package has to be added to it**: a
package missing from `fixed` versions on its own, and the first release that moved it would
publish a version whose exact sibling pins name a version that does not exist.

`fixed` states the constraint once and `changeset version` maintains the pins itself, which is
the difference between a rule and a check: a release script that re-derived the constraint could
only refuse a release that had already broken it.

Selecting a bump for one package therefore selects it for all of them. Choose the largest bump
any of them deserves.

## `onlyUpdatePeerDependentsWhenOutOfRange`, and why it is on

Left at its default, `false`, the exact peer pins and the `fixed` group compound into something
neither of them means on its own. Changesets promotes any package whose **workspace peer** moves
to a `major`: an exact pin is out of range for every version but its own, so a `patch` to
`@mountaya/client` majors every package that peers it, and `fixed` then lifts the whole group
to that major. A one-line bug fix would publish `1.0.0` across the train.

Set to `true`, a peer pin is rewritten without promoting the bump, and the version that ships is
the one the changeset asked for. Nothing about the pins or the train changes; only the arithmetic
does.

## What a changeset should say

The entry is read by somebody deciding whether to upgrade, so write it about the contract,
not about the diff. Name the export, say what changed about it, and say what a caller has to
do. A `major` says what breaks and what replaces it.

Contract-versus-package is a separate axis and is not versioned here: `@mountaya/client` records the
`mountaya/schemas` tag it was generated from in `SCHEMA_VERSION`, and
`scripts/check/contract/contract-checkout.test.mjs` fails the gate where it is not the tag the
`../schemas` checkout is on.
