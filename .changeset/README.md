# Changesets

A changeset is a note, committed beside the change it describes, saying which packages moved
and how far. `npm run changeset` writes one; `npm run version` turns every pending one into
version bumps and CHANGELOG entries; `npm run release` runs `release-preflight.mjs`, publishes,
then pushes the release's tags with `release-push.mjs` and waits for the mirror to list them.

## Before the first publish, a change edits `## [0.1.0]`

Every manifest carries `0.1.0` and nothing has been published. A changeset now would make
`npm run version` bump that unpublished version and prepend its history of intermediate names to
release notes no consumer has read. So until `0.1.0` is on the registry, a change that a consumer
can see edits the `## [0.1.0]` section of each package's `CHANGELOG.md`, in the voice of the
shipped contract (what the API does), and no changeset is pending. The
first publish is `npm run release` on the versions already on disk. From then on, a change adds a
changeset as described below.

## Releasing

A release is run by a person, in order, from `main`. `npm run version` consumes the pending
changesets, and its diff of version numbers and changelogs is reviewed, committed as
`version: Release vX.Y.Z` (the commit message every Mountaya SDK's release takes) and pushed like
any other change, and CI runs the gate on it. `npm run release` then publishes from that commit,
once its preflight has run the gate again there. The preflight refuses a run off `main`, on a commit other than the one `origin`'s
`main` is at (or with no `origin` to ask), on a Node other than the one `mise.toml` pins, with
changesets still pending or with anything uncommitted, so a release is always a reviewed bump of a
commit everyone can check out, built on the runtime `npm run ci` runs the whole suite on. It
refuses `../ai` or `../schemas` anywhere but checked out clean at the commits `siblings.lock`
pins, the ones CI built this commit against. With nothing else to refuse, it runs the gate
itself, `mise run ci` with `CI=true`, which runs the suite on both Nodes against those siblings,
and refuses if it fails: that run, on the clean tree the tarballs are built from, is the proof.
It also refuses an install line of a README whose `maplibre-gl` names no version or another than
`MAPLIBRE_WORKER_VERSION`, the release the published worker is built from. Moving that pin is a
step of its own: the workspace's renderer, then the worker rebuilt
(`npm run build -w @mountaya/elements`), then every install line. The tarballs carry no npm
provenance attestation: the registry mints one only from a hosted build's identity token, and
nothing here runs on a host.

`changeset publish` tags each package it publishes, `<name>@<version>`, and pushes no tag.
`npm run release` then runs `scripts/release-push.mjs`, which writes each package's
`CHANGELOG.md` section for the version into its tag, pushes the tags this release created, one
per package of the `fixed` group, to `origin` in one push (Entire takes no atomic push, so one
stopped part-way is run again), and waits up to ten minutes for the read-only mirror on GitHub,
https://github.com/mountaya/sdk-typescript, to list them. The Depot workflow mirror.yml pushes
every push of `main` and every release tag there from `origin`, and makes a GitHub Release of
each tag, named as the tag is and noted with that section; nothing pushes to the mirror by hand. A tag missing from the clone or a
failed push is refused with its fix, and `node scripts/release-push.mjs` takes the step up again
on its own. A mirror that never lists the tags is refused with where to look,
`depot ci run list`, the release itself being done by then. The last line names the mirror's
address.

**`npm run release` refuses to publish without terms a consumer can embed under**: a root manifest
with no `license` or one that reads `UNLICENSED`, a licence text it names that is missing or empty,
or one that still holds an unfilled template field such as `[DATE]`. That refusal is the first thing
the preflight checks.

## The packages are one release train, and `fixed` is why

`config.json` puts every package in a `fixed` group, so they always carry the same version and
are always published together. That is not a preference: it is what the manifests already
require. Every `@mountaya/*` peer here is pinned EXACT (`"@mountaya/client": "0.3.0"`, not
`^0.3.0`), which `scripts/packaging.test.mjs` asserts and explains: a caret on a `0.x` sibling
makes the first ordinary breaking release unsatisfiable for every consumer at once. An exact
pin is only installable if the sibling it names is published at that version, so a release of
one is a release of all of them whether or not anything says so.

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

Contract-versus-package is a separate axis and is not versioned here: `@mountaya/client`
records the `mountaya/schemas` tag it was generated from in `SCHEMA_VERSION`, and
`scripts/contract-checkout.test.mjs` fails the gate where it is not the tag the `../schemas`
checkout is on.
