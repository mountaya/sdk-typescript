#!/usr/bin/env node
/**
 * The release of the `@mountaya/*` packages, a person's to run:
 *
 *   mise run release <X.Y.Z> [--yes]
 *   mise run release <X.Y.Z> --check
 *   mise run release --credentials
 *
 * `npm run release -- <X.Y.Z>` runs the same script. platform's `mise run release` runs it after
 * the releases this repository builds against, one SDK at a time, and it runs on its own as well.
 * `--credentials` checks the npm account alone (`npm whoami` and its role in the `mountaya`
 * organisation), offers `npm login` where a person's terminal is attached, and exits 0 where the
 * account may publish: platform's release runs it first, before it waits on any CI run.
 *
 * Anything past `--check` and `--credentials` is refused in an agent's shell, one where Claude
 * Code sets `CLAUDECODE`: a release is a person's, and a terminal alone proves nothing of who runs
 * it, since `script` gives any process one.
 *
 * A release follows its version commit. `mise run version <X.Y.Z>` writes the versions and the
 * changelogs (`scripts/release/version.mjs`), a person commits them as `version: Release vX.Y.Z`
 * and pushes `main`, and CI runs the whole gate on that commit, the browser suites included. The
 * release then tags that exact commit, pushes the tags, publishes what the registry lacks and waits
 * for the mirror. It makes no commit, pushes no branch and runs no gate: CI finished green on the
 * commit is the proof, so the gate's minutes are not spent twice, and no gate reinstalls this tree
 * while a sibling's gate reads it.
 *
 * ## What it refuses
 *
 * Every refusal is collected before the run stops, each with its fix, so one run names every
 * reason. A publish is the one step here that cannot be taken back (npm's unpublish window is
 * narrow, and a consumer who installed inside it keeps the tarball), so everything a run can
 * prove is proved before the first tag:
 *
 * 1. The root states no licence a consumer can use, as {@link licenceGapOf} reads it: every
 *    package copies the manifest's `license` and the licence texts as they stand.
 * 2. The working tree holds a change no commit holds, a file nobody tracked among them: the tags
 *    would name a commit whose tree is not the one the tarballs are built from.
 * 3. A changeset is still pending, so the versions on disk are not the release's yet.
 * 4. The Node running the release is not the one `mise.toml` pins, the ceiling `npm run ci` runs
 *    the whole suite on and the Node the tarballs are built on.
 * 5. The commit is not on `main`, or not the one `main` is at on Entire, the remote `origin`.
 * 6. An install line of a README names maplibre-gl at another version than the one the elements'
 *    worker is built from: a consumer who types it installs a renderer the worker does not match.
 * 7. A sibling the gate reads (`../ai`, `../schemas`) is not checked out clean at the commit
 *    `siblings.lock` pins, the one CI built this commit against.
 * 8. CI did not finish green on this commit: queued, running, failed, cancelled or never run. The
 *    run asked about is the newest a push of a branch started, by when Depot made it, since a tag
 *    pushed onto the commit and a run of the gate on uncommitted work are listed on the same
 *    commit and say nothing of the gate on it. What is read of it is its ci.yml workflow, the
 *    gate's: the run's own status merges every workflow its push started, mirror.yml's among
 *    them, which pushes to GitHub and can fail where the gate passed.
 * 9. A package does not carry <X.Y.Z>, or its CHANGELOG.md holds no notes under `## [<X.Y.Z>]`,
 *    the section its tag carries.
 * 10. A tag `<name>@<X.Y.Z>` stands where the release cannot take it up: here, on `origin` or on
 *     the mirror, on another commit or at another object. Or `origin` or the mirror cannot be
 *     asked, which the push and the wait need.
 * 11. The registry holds a package at <X.Y.Z> that no tag on this commit stands for, so the
 *     version was published from elsewhere, or at a version past <X.Y.Z>; or it cannot be asked.
 *     A placeholder such as `0.0.0-stage`, which npm's staged publishing leaves, is no release
 *     and counts for neither.
 * 12. Where something is left to publish, npm is logged in as nobody (`npm whoami`), or as an
 *     account with no role in the `mountaya` organisation: npm answers a publish it is not
 *     logged in for with 404, and only once the tags are out.
 *
 * ## What it does, in order
 *
 * Once every check passes it prints its plan, and `--check` stops there having changed nothing.
 * Otherwise it asks on the terminal, `--yes` answering for it, and then:
 *
 * 1. It takes the lock every Mountaya release takes, `<git common dir>/mountaya/release.lock`,
 *    holding its process, which `sh .agents/siblings gate` stops on: a gate's suites and a
 *    release compete for one machine. The lock is created only where none stands, so two runs
 *    started at once cannot both hold it; a lock whose process is gone is taken over.
 * 2. Where something is left to publish: `npm ci`, the build on this Node with the task cache left
 *    unread, a check that the build left the tree as committed, and `npm pack --dry-run` of each
 *    package, so a tarball that cannot be made stops the run before anything is tagged.
 * 3. It makes each tag on this commit, annotated and kept verbatim (`--cleanup=verbatim`, without
 *    which git drops every line of the notes that opens with `#`): the tag's name on the first
 *    line, then the package's CHANGELOG.md section for the version. The mirror makes a GitHub
 *    Release of every release tag, named as the tag is and noted with its message past the first
 *    line.
 * 4. It pushes the tags `origin` lacks in one plain push: Entire refuses `--atomic`.
 * 5. It publishes each package the registry lacks, in dependency order, with `npm publish`, the
 *    registry read with `--prefer-online` before each one. npm runs on the release's own terminal,
 *    so where the account asks for a second factor npm asks for it there: it opens its approval in
 *    the browser, or asks for an authenticator's code itself. Before the first publish the run
 *    says to tick npm's option to skip two-factor authentication for the next 5 minutes, so that
 *    one approval covers every package. What npm prints is not read: the registry accepts a
 *    publish before it serves it, so after each publish, whether npm succeeded or not, the run
 *    waits until `npm view <name>@<X.Y.Z>` lists the version and its tarball answers 200: up to
 *    ten minutes where npm succeeded, and one where it failed, which only covers a publish run
 *    again while the registry still processes the first. A version that appears is published,
 *    whatever npm answered. One that never appears stops the run: on npm's own message, above
 *    the wait, where npm failed, and on the staged publish that leaves a version unlisted where it
 *    succeeded. Once every package is out, it waits until the registry serves <X.Y.Z> as `latest`
 *    of every package.
 * 6. It waits for mirror.yml, the Depot workflow that pushes the tags from `origin` to the mirror,
 *    https://github.com/mountaya/sdk-typescript, and makes each one's GitHub Release; where the
 *    workflow cannot reach GitHub, a person runs `bash .agents/mirror`, which does the same from a
 *    terminal, and nothing else writes there. For each tag it finds the run of the tag's own
 *    push, then judges the newest runs of a push of `main` or of a tag, on the same commit, made
 *    with it or after it: each of them pushes every tag and makes every Release the mirror lacks,
 *    so a run the workflow's concurrency group cancelled leaves its work to the next. Runs made in the same second are
 *    judged together, since Depot's order among them is not the order they were made in. A run
 *    still queued or running is waited for; one that finished is confirmed by one `git ls-remote`
 *    of the mirror, the tag at the object made here. One that failed or was cancelled asks the
 *    mirror once: a tag it holds at the object made here passes, with a warning that its GitHub
 *    Release was not verified, and one it lacks stops the run at once, with the end of the failed
 *    job's log. Where depot is missing or its answer cannot be read, the run says so and waits for
 *    the mirror to list the tags instead.
 *
 * ## Run again, it resumes
 *
 * Each step reads where it stands from the clone, `origin`, the mirror and the registry, and
 * there is no state file: a tag made here on this commit is kept, a tag `origin` holds is not
 * pushed again, a package the registry holds is not published again, and a run with nothing left
 * to publish builds nothing. A run that stopped anywhere is taken up by the same command.
 *
 * ## For a test
 *
 * `RELEASE_ENTIRE_REMOTE` names another remote than `origin`, and `RELEASE_MIRROR_URL` another
 * mirror. `RELEASE_WAIT_SECONDS` and `RELEASE_POLL_SECONDS` set how long the mirror is waited for
 * and how often it is asked (600 and 15), and `RELEASE_REGISTRY_WAIT_SECONDS` and
 * `RELEASE_REGISTRY_POLL_SECONDS` the same for the registry, after each publish and for `latest`
 * (600 and 10). A second may be a fraction. The shell releases of the other Mountaya repositories
 * read the first four as well.
 */

import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { setTimeout as sleep } from "node:timers/promises";

import { nodePinOf } from "../check/ci.mjs";
import { isDirectRun } from "../lib/directRun.mjs";

const ROOT = join(import.meta.dirname, "..", "..");

/** The public, read-only mirror on GitHub, which mirror.yml pushes every release tag to. */
export const MIRROR = "https://github.com/mountaya/sdk-typescript";

/** This repository as Depot names it, for the CI runs of a commit. */
const RELEASE_KEY = "et/mountaya/sdk-typescript";

/** The workflow of CI's gate, whose status on a run says whether the gate passed there. */
const GATE_WORKFLOW = "ci.yml";

/** The workflow that pushes the tags to the mirror and makes each one's GitHub Release. */
const MIRROR_WORKFLOW = "mirror.yml";

/** How many lines from the end of a failed job's log a refusal quotes. */
const LOG_LINES = 20;

/** The repository as the lock names it, the way every Mountaya release names its own there. */
const RELEASE_NAME = "sdk-typescript";

/** The npm organisation the packages publish under, and the roles in it that may publish. */
const ORGANISATION = "mountaya";
const PUBLISHING_ROLES = new Set(["admin", "developer", "owner"]);

/** The variables a test points the release elsewhere with, and sets its waits with. */
const REMOTE_VARIABLE = "RELEASE_ENTIRE_REMOTE";
const MIRROR_VARIABLE = "RELEASE_MIRROR_URL";
const MIRROR_WAIT_VARIABLE = "RELEASE_WAIT_SECONDS";
const MIRROR_POLL_VARIABLE = "RELEASE_POLL_SECONDS";
const REGISTRY_WAIT_VARIABLE = "RELEASE_REGISTRY_WAIT_SECONDS";
const REGISTRY_POLL_VARIABLE = "RELEASE_REGISTRY_POLL_SECONDS";

/**
 * How long the registry is waited for after each publish, and for `latest`, and how often it is
 * asked: npm accepts a publish before the registry lists it, a minute to five later, and its
 * tarball can answer 404 for two minutes more.
 */
const REGISTRY_WAIT_SECONDS = 600;
const REGISTRY_POLL_SECONDS = 10;

/**
 * The cap on the wait after a publish npm failed: it only covers a publish run again while the
 * registry still processes the first, which the registry lists within a minute, so a refused
 * publish (not logged in, no right to the package, no second factor) is not held for ten.
 */
const FAILED_PUBLISH_WAIT_SECONDS = 60;

/**
 * The variable Claude Code sets in every shell it runs: a release run there is an agent's, and a
 * terminal alone proves nothing, since `script` gives any process one.
 */
const AGENT_VARIABLE = "CLAUDECODE";

/** The ref of the branch a release tags, and the one whose CI run stands for the commit. */
const MAIN = "refs/heads/main";

/**
 * A field a licence template leaves for the publisher to fill: capitals, or a version pattern,
 * between square brackets (`[DATE]`, `[YEAR]`, `[ANNÉE]`, `[X.Y.Z]`). A licence that does not say
 * since when it applies, or from which year its copyright runs, settles nothing for a consumer
 * who stays on an older release once a later version of the terms is out.
 */
const UNFILLED_FIELD = /\[\p{Lu}[\p{Lu}.]*\]/u;

/**
 * licenceFileOf answers the file at the root that holds the terms a manifest's `license` names:
 * the file of `SEE LICENSE IN <file>`, the form npm reads for a licence with no SPDX identifier,
 * and `LICENSE` for an SPDX expression, where npm finds the text beside the manifest.
 */
export const licenceFileOf = (license) =>
  (typeof license === "string" ? /^SEE LICENSE IN (\S+)$/.exec(license.trim())?.[1] : undefined) ??
  "LICENSE";

/**
 * licenceGapOf answers what the root states of its terms that a publish cannot stand on, or
 * `null` where the terms are stated.
 *
 * `licenceText` is the text of the file {@link licenceFileOf} names for the manifest's `license`,
 * `undefined` where there is none. There are four ways to state nothing: a manifest with no
 * `license` (or a blank one, or one that is no string) publishes under no terms at all,
 * `UNLICENSED` grants none, a text that is missing or empty leaves every package's copy of it the
 * same, and a text that still holds an {@link UNFILLED_FIELD} is a template rather than terms.
 * Each reads as its own sentence, so the fix names what to write, and a sentence says of the text
 * only what was read of it.
 */
export const licenceGapOf = ({ licenceText, manifest }) => {
  if (typeof manifest.license !== "string" || manifest.license.trim() === "") {
    return "the root manifest states no `license`";
  }

  if (manifest.license === "UNLICENSED") {
    return "the root manifest reads `UNLICENSED`, which grants no licence";
  }

  const file = licenceFileOf(manifest.license);

  if (licenceText === undefined || licenceText.trim() === "") {
    return `the root manifest reads \`${manifest.license}\` and ${file}, which holds its terms, is missing or empty`;
  }

  const field = UNFILLED_FIELD.exec(licenceText)?.[0];

  return field === undefined
    ? null
    : `the root manifest reads \`${manifest.license}\` and ${file} still holds the unfilled field \`${field}\``;
};

/** The package a bare word of an install line names, and the prefix of one that names a version. */
const RENDERER = "maplibre-gl";

/** The module of `@mountaya/elements` that states the maplibre-gl its worker is built from. */
const WORKER_VERSION_MODULE = join(
  "packages",
  "elements",
  "src",
  "compose",
  "rules",
  "maplibreWorkerVersion.gen.ts",
);

/**
 * installLinesOf answers the words of every `npm install` line a Markdown document states, one
 * list per line: every fenced `bash`, `sh` or `shell` block, a line wrapped with a backslash read
 * whole, and a flag left out. An install written in prose is not a line a reader runs, and is not
 * read.
 */
export const installLinesOf = (markdown) =>
  [...markdown.matchAll(/```(?:bash|sh|shell)\n([\s\S]*?)```/g)].flatMap((match) =>
    (match[1] ?? "")
      .replace(/\\\n/g, " ")
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line.startsWith("npm install "))
      .map((line) =>
        line
          .slice("npm install ".length)
          .trim()
          .split(/\s+/)
          .filter((word) => word.length > 0 && !word.startsWith("-")),
      ),
  );

/**
 * rendererRefusal answers the refusal of the install lines that name maplibre-gl at another
 * version than `workerVersion`, or `null` where every line names it at that version or not at all.
 * `installLines` holds each line as its file and its words, and `workerVersion` is `undefined`
 * where the elements state none.
 */
const rendererRefusal = (installLines, workerVersion) => {
  const naming = installLines.flatMap(({ file, words }) =>
    words
      .filter((word) => word === RENDERER || word.startsWith(`${RENDERER}@`))
      .map((word) => ({ file, word })),
  );

  if (naming.length === 0) {
    return null;
  }

  if (workerVersion === undefined) {
    return [
      "An install line names maplibre-gl, and the elements state no MAPLIBRE_WORKER_VERSION to",
      "hold it to, so nothing says which renderer the published worker answers for.",
      "",
      `  Fix: build the worker (\`${WORKER_VERSION_MODULE}\` states its version), then re-run.`,
    ].join("\n");
  }

  const pinned = `${RENDERER}@${workerVersion}`;
  const astray = naming.filter(({ word }) => word !== pinned);

  if (astray.length === 0) {
    return null;
  }

  return [
    "An install line names maplibre-gl at another version than the one the elements' worker",
    `is built from (${workerVersion}). A consumer who types it installs a renderer the worker does`,
    "not match, and every first map warns that the two differ.",
    "",
    ...astray.map(({ file, word }) => `    ${file}: ${word}`),
    "",
    `  Fix: write \`${pinned}\` on each line, then re-run. Moving the pin is a step`,
    "       of its own: move the workspace's maplibre-gl, build the worker again, then",
    "       write the version it states on every install line.",
  ].join("\n");
};

/** A commit or an object as a refusal names it: long enough to find, short enough to read. */
const shortOf = (object) => object.slice(0, 12);

/** The first line a failed command wrote to stderr, or its error where it wrote none. */
const failureOf = (error) =>
  String(error.stderr ?? "")
    .trim()
    .split("\n")[0] || error.message;

/**
 * The first line a command that exited with `status` printed, stderr before stdout, or its exit
 * status where it printed nothing.
 */
const firstLineOf = ({ status, stderr = "", stdout = "" }) =>
  `${stderr}\n${stdout}`
    .split("\n")
    .map((line) => line.trim())
    .find((line) => line !== "") ?? `it exited ${status ?? "on a signal"}`;

/** A release version: MAJOR.MINOR.PATCH, each a number with no leading zero. */
const RELEASE_VERSION = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

/**
 * isReleaseVersion answers whether `text` names a release: MAJOR.MINOR.PATCH, each a number with
 * no leading zero. A prerelease, such as the `0.0.0-stage` placeholder npm's staged publishing
 * leaves on the registry, names none.
 */
export const isReleaseVersion = (text) => typeof text === "string" && RELEASE_VERSION.test(text);

/** newerThan answers whether release version `a` comes after release version `b`. */
export const newerThan = (a, b) => {
  const left = a.split(".").map(Number);
  const right = b.split(".").map(Number);
  const differs = left.findIndex((part, index) => part !== right[index]);

  return differs !== -1 && left[differs] > right[differs];
};

/** newestOf answers the newest release among `versions`, or `undefined` where none is a release. */
const newestOf = (versions) =>
  versions
    .filter(isReleaseVersion)
    .reduce(
      (newest, version) => (newest === undefined || newerThan(version, newest) ? version : newest),
      undefined,
    );

/** tagOf answers the tag of a package's release, `<name>@<version>`, the name every release gives it. */
const tagOf = ({ name, version }) => `${name}@${version}`;

/** The whole ref of a tag, so that no name can be read as a branch or anything else. */
const refOf = (tag) => `refs/tags/${tag}`;

/**
 * publishOrderOf answers `packages` in the order they publish in: each after every package of the
 * release it depends on, as a dependency, an optional dependency or a peer, since an exact
 * `@mountaya/*` pin is installable only once the version it names is on the registry. Packages no
 * dependency orders keep the order of their names. Each entry carries its `name` and `manifest`.
 */
export const publishOrderOf = (packages) => {
  const names = new Set(packages.map(({ name }) => name));
  const needs = new Map(
    packages.map(({ manifest, name }) => [
      name,
      Object.keys({
        ...manifest.dependencies,
        ...manifest.optionalDependencies,
        ...manifest.peerDependencies,
      }).filter((other) => other !== name && names.has(other)),
    ]),
  );
  const waiting = [...packages].sort((a, b) => a.name.localeCompare(b.name));
  const order = [];

  while (waiting.length > 0) {
    const placed = new Set(order.map(({ name }) => name));
    const ready = waiting.findIndex(({ name }) =>
      (needs.get(name) ?? []).every((other) => placed.has(other)),
    );

    // A cycle leaves nothing ready, and what remains goes in the order of its names.
    order.push(...waiting.splice(ready === -1 ? 0 : ready, 1));
  }

  return order;
};

/**
 * packagesIn answers every package the release publishes, in the order {@link publishOrderOf}
 * gives: each manifest under `packages/` of `root` that is not `private`, with its directory from
 * the root, its name and version, and the text of its CHANGELOG.md (`undefined` where it has
 * none).
 */
export const packagesIn = (root) =>
  publishOrderOf(
    (existsSync(join(root, "packages")) ? readdirSync(join(root, "packages")) : [])
      .map((name) => `packages/${name}`)
      .filter((dir) => existsSync(join(root, dir, "package.json")))
      .map((dir) => {
        const manifest = JSON.parse(readFileSync(join(root, dir, "package.json"), "utf8"));
        const changelog = join(root, dir, "CHANGELOG.md");

        return {
          changelog: existsSync(changelog) ? readFileSync(changelog, "utf8") : undefined,
          dir,
          manifest,
          name: manifest.name,
          version: manifest.version,
        };
      })
      .filter(({ manifest }) => manifest.private !== true),
  );

/**
 * pendingChangesetsOf answers the entries of `.changeset` that are pending changesets. `changeset
 * version` deletes each one as it folds it into a version and a changelog, so their presence is
 * the statement that the bump has not happened. README.md is the directory's own documentation
 * and is not one.
 */
export const pendingChangesetsOf = (entries) =>
  entries.filter((entry) => entry.endsWith(".md") && entry !== "README.md");

/**
 * notesOf answers what `changelog` notes for `version`: the lines under its `## [<version>]`
 * heading, dated or not, up to the next `## [` heading, without the blank lines around them. A
 * changelog with no such heading answers "".
 */
export const notesOf = (changelog, version) => {
  const lines = changelog.split("\n");
  const heading = `## [${version}]`;
  const start = lines.findIndex((line) => line === heading || line.startsWith(`${heading} `));

  if (start === -1) {
    return "";
  }

  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => line.startsWith("## ["));

  return (end === -1 ? rest : rest.slice(0, end)).join("\n").trim();
};

/**
 * holdsChangesetsHeading answers whether `changelog` holds `version` under the heading
 * `changeset version` writes, `## <version>` with no brackets. A changelog that opens on Keep a
 * Changelog's `## [Unreleased]` holds no heading changesets reads as a version, so changesets
 * writes its section under the file's title, above everything else.
 */
export const holdsChangesetsHeading = (changelog, version) =>
  changelog.split("\n").some((line) => line.trim() === `## ${version}`);

/**
 * unnotedOf answers the packages whose CHANGELOG.md holds no notes for `version`, which their
 * tags would then carry none of.
 */
const unnotedOf = ({ packages, version }) =>
  packages.filter(({ changelog }) => changelog === undefined || notesOf(changelog, version) === "");

/**
 * tagMessageOf answers the message of a release tag: the tag itself on its first line, then the
 * package's notes for the version. The mirror's GitHub Release of a tag is named as the tag is and
 * noted with its message past the first line, so those notes are what the Release shows.
 */
export const tagMessageOf = ({ notes, tag }) =>
  notes === "" ? `${tag}\n` : `${tag}\n\n${notes}\n`;

/**
 * listedTagsOf answers what `git ls-remote` printed of a remote's tags, as each tag's name beside
 * the object it is at and the commit it names. A peeled line (`^{}`) names the commit an
 * annotated tag points to, and a tag with no peeled line is a commit itself, so an object read
 * here compares with what `git rev-parse refs/tags/<tag>` answers in this clone and a commit with
 * what HEAD is.
 */
export const listedTagsOf = (output) => {
  const objects = new Map();
  const peeled = new Map();

  for (const line of output.split("\n")) {
    const [object, ref] = line.trim().split(/\s+/);

    if (object !== undefined && object !== "" && ref?.startsWith("refs/tags/") === true) {
      const name = ref.slice("refs/tags/".length);

      if (name.endsWith("^{}")) {
        peeled.set(name.slice(0, -"^{}".length), object);
      } else {
        objects.set(name, object);
      }
    }
  }

  return new Map(
    [...objects].map(([tag, object]) => [tag, { commit: peeled.get(tag) ?? object, object }]),
  );
};

/** mainOf answers the commit `git ls-remote` printed for `main`, or "" where it printed none. */
export const mainOf = (output) =>
  output
    .split("\n")
    .map((line) => line.trim().split(/\s+/))
    .find(([, ref]) => ref === MAIN)?.[0] ?? "";

/**
 * The patterns `git ls-remote` lists each of `tags` by, its peeled line among them: a pattern
 * that names a tag alone lists the tag object and leaves out the commit it names.
 */
const lsRemotePatternsOf = (tags) => tags.flatMap((tag) => [refOf(tag), `${refOf(tag)}^{}`]);

/**
 * pushArgumentsOf answers the git arguments that push `tags` to `remote` in one push. Not
 * `--atomic`: Entire refuses it ("the receiving end does not support --atomic push").
 */
export const pushArgumentsOf = (remote, tags) => ["push", remote, ...tags.map(refOf)];

/** When Depot made a run, as a number to order runs by: 0 where it names no time it can be read at. */
const madeAtOf = (run) => {
  const at = Date.parse(String(run?.created_at ?? ""));

  return Number.isFinite(at) ? at : 0;
};

/**
 * runsOf answers the runs `depot ci run list --output json` printed, the newest first by when
 * Depot made them, or `undefined` where the output is no list. Depot names a run's time to the
 * second, and runs made in the same second keep the order Depot listed them in, which says
 * nothing of which was made first: of the runs a push of several tags starts at once, it lists
 * one that waited and was cancelled before one that ran.
 */
export const runsOf = (output) => {
  let runs;

  try {
    runs = JSON.parse(output);
  } catch {
    return undefined;
  }

  // The sort is stable, so runs of one second keep Depot's order.
  return Array.isArray(runs) ? [...runs].sort((a, b) => madeAtOf(b) - madeAtOf(a)) : undefined;
};

/**
 * ciRunOf answers the CI run that stands for a commit, from what `depot ci run list --output json`
 * printed of its runs: the newest a push of a branch started, as its `id`, read through
 * {@link ciStatusOf} for whether the gate passed there. Depot lists one run per push on the
 * commit, and two kinds of run there say nothing of the gate on it: a tag pushed onto the commit
 * is a push of its own (mirror.yml's, on the tag's ref), and `depot ci run --workflow` runs the
 * gate on uncommitted work beside the commit (an `api` run). `status` is `none` where no run of a
 * push of a branch is listed and `unknown` where the output is no list, `why` then saying so.
 */
export const ciRunOf = (output) => {
  const runs = runsOf(output);

  if (runs === undefined) {
    return { status: "unknown", why: "depot printed no list of runs" };
  }

  const run = runs.find(
    (listed) => listed?.trigger === "push" && String(listed?.ref ?? "").startsWith("refs/heads/"),
  );

  return run === undefined ? { status: "none" } : { id: String(run.run_id ?? "") };
};

/**
 * workflowOf answers the workflow at `path` of what `depot ci status <run> --output json` printed:
 * its `status` and its `jobs`. A workflow is named by its file, with or without the directory
 * Depot keeps it in. `absent` where the run holds no such workflow, and `unreadable` where the
 * output is no run.
 */
export const workflowOf = (output, path) => {
  let run;

  try {
    run = JSON.parse(output);
  } catch {
    return { unreadable: true };
  }

  if (run === null || typeof run !== "object" || !Array.isArray(run.workflows)) {
    return { unreadable: true };
  }

  const workflow = run.workflows.find((listed) => {
    const listedPath = String(listed?.workflow_path ?? "");

    return listedPath === path || listedPath.endsWith(`/${path}`);
  });

  return workflow === undefined
    ? { absent: true }
    : {
        jobs: Array.isArray(workflow.jobs) ? workflow.jobs : [],
        status: String(workflow.status ?? "unknown"),
      };
};

/**
 * ciStatusOf answers whether the gate passed on run `id`, from what `depot ci status` printed of
 * it: the status of its ci.yml, never the run's own. A push of `main` starts mirror.yml beside the
 * gate, and the run is failed as a whole where the mirror's push to GitHub fails, the gate green.
 * `unknown` where the run holds no ci.yml or the output is no run, `why` then saying so.
 */
export const ciStatusOf = ({ id, output }) => {
  const gate = workflowOf(output, GATE_WORKFLOW);

  if (gate.unreadable) {
    return { id, status: "unknown", why: `depot printed no status of run ${id}` };
  }

  if (gate.absent) {
    return {
      id,
      status: "unknown",
      why: `run ${id} holds no ${GATE_WORKFLOW}, the gate's workflow, so it says nothing of the gate`,
    };
  }

  return { id, status: gate.status };
};

/**
 * mirrorRunsOf answers the runs that judge whether the mirror holds `tag`, from the runs of the
 * commit it stands on as {@link runsOf} orders them: the run of the tag's own push (`own`,
 * `undefined` until Depot lists it), and the newest of the runs a push of `main` or of a tag made
 * with it or after it (`judges`), every run of that second. Each of them pushes every tag and
 * makes every Release the mirror lacks, so a run of the tag that mirror.yml's concurrency group
 * cancelled while it waited leaves the tag to one of them. A push of another branch starts no
 * mirror.yml, and a run on uncommitted work pushes nothing.
 */
export const mirrorRunsOf = ({ runs, tag }) => {
  const pushed = runs.filter((run) => run?.trigger === "push");
  const own = pushed.find((run) => run.ref === refOf(tag));

  if (own === undefined) {
    return { judges: [], own: undefined };
  }

  const following = pushed.filter(
    (run) =>
      (run.ref === MAIN || String(run.ref ?? "").startsWith("refs/tags/")) &&
      madeAtOf(run) >= madeAtOf(own),
  );
  const newest = Math.max(...following.map(madeAtOf));

  return { judges: following.filter((run) => madeAtOf(run) === newest), own };
};

/**
 * mirrorVerdictOf answers what the runs {@link mirrorRunsOf} chose say of the mirror, each given
 * as its `run` beside its mirror.yml as {@link workflowOf} read it. They are judged together, as
 * the runs of one second: `waiting` while one is queued or running, `finished` where none is and
 * one finished, and otherwise `failed` or `cancelled`, a failed run named first since its log
 * says why. The run the verdict rests on is answered with its workflow. `unreadable` where no
 * run's mirror.yml could be read, or none ended in a status Depot is known to give.
 */
export const mirrorVerdictOf = (judged) => {
  const read = judged.filter(({ workflow }) => typeof workflow?.status === "string");

  for (const [state, statuses] of [
    ["waiting", ["queued", "running"]],
    ["finished", ["finished"]],
    ["failed", ["failed"]],
    ["cancelled", ["cancelled"]],
  ]) {
    const found = read.find(({ workflow }) => statuses.includes(workflow.status));

    if (found !== undefined) {
      return { ...found, state };
    }
  }

  return { state: "unreadable" };
};

/**
 * failedAttemptOf answers the attempt whose log says why a workflow failed: the last attempt of
 * its failed job, by number, or `undefined` where no job failed with an attempt.
 */
export const failedAttemptOf = (workflow) => {
  const job = (workflow?.jobs ?? []).find((listed) => listed?.status === "failed");
  const attempts = Array.isArray(job?.attempts) ? job.attempts : [];

  return [...attempts].sort((a, b) => Number(a?.attempt ?? 0) - Number(b?.attempt ?? 0)).at(-1)
    ?.attempt_id;
};

/**
 * registryOf answers what `npm view <name> versions dist-tags --json` answered of a package, from
 * its exit status and output: the versions the registry lists and the one `latest` names, the
 * same with `absent` where the registry holds no such package, or why asking failed (`failure`).
 * npm prints a single version as a string rather than a list.
 */
export const registryOf = ({ status, stderr = "", stdout = "" }) => {
  if (status === 0) {
    let document;

    try {
      document = JSON.parse(stdout);
    } catch {
      return { failure: "npm printed no package document" };
    }

    const listed = document?.versions;

    return {
      latest: document?.["dist-tags"]?.latest,
      versions: typeof listed === "string" ? [listed] : Array.isArray(listed) ? listed : [],
    };
  }

  if (/\bE404\b/.test(`${stdout}\n${stderr}`)) {
    return { absent: true, latest: undefined, versions: [] };
  }

  return { failure: firstLineOf({ status, stderr, stdout }) };
};

/**
 * servedOf answers what `npm view <name>@<version> version dist.tarball --json` answered of
 * `version`, from its exit status and output: whether the registry lists it (`listed`), and the
 * tarball it names for it. npm prints one match as an object and several as a list, and answers a
 * version it does not list with E404, or with nothing. Where asking failed otherwise, `failure`
 * says why, and the version counts as not listed yet.
 */
export const servedOf = ({ status, stderr = "", stdout = "" }, version) => {
  if (status === 0) {
    let document;

    try {
      document = stdout.trim() === "" ? [] : JSON.parse(stdout);
    } catch {
      return { failure: "npm printed no version document", listed: false };
    }

    const match = (Array.isArray(document) ? document : [document]).find(
      (entry) => entry?.version === version,
    );

    if (match === undefined) {
      return { listed: false };
    }

    const tarball = match["dist.tarball"];

    return typeof tarball === "string" ? { listed: true, tarball } : { listed: true };
  }

  if (/\bE404\b/.test(`${stdout}\n${stderr}`)) {
    return { listed: false };
  }

  return { failure: firstLineOf({ status, stderr, stdout }), listed: false };
};

/**
 * publishStdioOf answers the standard streams `npm publish` runs on, from whether the release's
 * own standard input and output are a terminal. npm asks for a second factor only where both are,
 * opening its approval in the browser or asking for an authenticator's code; given pipes, it
 * prints the approval's link masked and fails. So a release on a terminal hands npm the terminal
 * whole, and one without hands npm no standard input, its output shown as npm writes it.
 */
export const publishStdioOf = ({ stdin, stdout }) =>
  stdin === true && stdout === true ? "inherit" : ["ignore", "inherit", "inherit"];

/**
 * waitOf answers how a wait of `waitSeconds` that asks every `pollSeconds` runs: how many asks, and
 * how far apart in milliseconds. A wait of nothing, or one that never sleeps, asks once.
 */
export const waitOf = (waitSeconds, pollSeconds) => ({
  attempts: pollSeconds > 0 ? Math.max(1, Math.ceil(waitSeconds / pollSeconds)) : 1,
  intervalMs: pollSeconds * 1000,
});

/**
 * untilSettled asks `ask` until `settled` holds of its answer, or until it has asked `attempts`
 * times, and answers the last answer. `ask` is handed the number of the ask, from 1. `sleep` waits
 * `intervalMs` between two asks and nothing follows the last; `onWait` hears each answer that did
 * not settle, with its number, before the sleep that follows it. Every wait of the release runs
 * through it: the registry's after each publish and for `latest`, and the mirror's.
 */
export const untilSettled = async ({
  ask,
  attempts,
  intervalMs,
  onWait = () => {},
  settled,
  sleep: wait,
}) => {
  for (let attempt = 1; ; attempt += 1) {
    const answer = await ask(attempt);

    if (settled(answer) || attempt >= attempts) {
      return answer;
    }

    onWait({ answer, attempt });
    await wait(intervalMs);
  }
};

/** durationOf answers a wait of `seconds` as a sentence names it. */
export const durationOf = (seconds) => {
  const minutes = seconds / 60;

  if (Number.isInteger(minutes) && minutes > 0) {
    return `${minutes} minute${minutes === 1 ? "" : "s"}`;
  }

  return `${seconds} second${seconds === 1 ? "" : "s"}`;
};

/** licenceRefusal answers the refusal of terms a publish cannot stand on, or `null`. */
const licenceRefusal = ({ licenceText, manifest }) => {
  const gap = licenceGapOf({ licenceText, manifest });

  return gap === null
    ? null
    : [
        `The licence is not ready to publish under: ${gap}.`,
        "Publishing now ships every package without terms a consumer can embed under: each one",
        "copies the manifest's `license` and the licence texts as they stand.",
        "",
        "  Fix: write the terms, every field filled in, into the file the root manifest's `license`",
        "       names, and re-run. `packaging.test.mjs` mirrors both into every package and fails",
        "       on a copy that was missed.",
      ].join("\n");
};

/**
 * treeRefusal answers the refusal of a working tree that differs from HEAD, from what
 * `git status --porcelain` printed, or `null` where it printed nothing. Untracked files count: a
 * new source file nobody committed is the kind of thing that ends up in a tarball and in no
 * repository. Each line is kept whole: its first two columns are the status, and the first may be
 * a space.
 */
const treeRefusal = (status) => {
  const paths = status.split("\n").filter((line) => line.trim() !== "");

  if (paths.length === 0) {
    return null;
  }

  const shown = paths.slice(0, 10);

  return [
    `The working tree has ${paths.length} uncommitted change(s). The release tags the commit it`,
    "stands on and builds the tarballs from the tree, so these bytes would ship under a tag that",
    "does not contain them.",
    "",
    ...shown.map((line) => `    ${line}`),
    ...(paths.length > shown.length ? [`    … and ${paths.length - shown.length} more`] : []),
    "",
    "  Fix: commit or stash, then re-run.",
  ].join("\n");
};

/** changesetsRefusal answers the refusal of changesets still pending, or `null` where none is. */
const changesetsRefusal = ({ changesetEntries, version }) => {
  const pending = pendingChangesetsOf(changesetEntries);

  if (pending.length === 0) {
    return null;
  }

  return [
    `${pending.length} changeset(s) are still pending, so the versions on disk are not the ones the`,
    "release would publish: the bump they ask for is not written yet.",
    "",
    ...pending.map((entry) => `    .changeset/${entry}`),
    "",
    `  Fix: run \`mise run version ${version}\`, review the bump and the changelogs, commit them as`,
    `       \`version: Release v${version}\`, push \`main\`, then re-run once CI passed.`,
  ].join("\n");
};

/**
 * nodeRefusal answers the refusal of a release run on another Node than the one `mise.toml` pins
 * (`pinnedNode`, `undefined` where it pins none), or `null`. The pin is compared whole and exact,
 * as `packaging.test.mjs` holds it: an exact release, so a patch the suite never ran on is as far
 * from it as a major.
 */
const nodeRefusal = ({ node, pinnedNode }) => {
  const pinned = pinnedNode ?? "";

  if (pinned === "") {
    return [
      "`mise.toml` pins no exact Node under `[tools]`, so nothing says which runtime the",
      "tarballs are built on.",
      "",
      '  Fix: pin `node = "<version>"` in `mise.toml`, the ceiling `npm run ci` runs the suite',
      "       on, then re-run.",
    ].join("\n");
  }

  if (node === pinned) {
    return null;
  }

  return [
    `The release runs on Node ${node} and \`mise.toml\` pins ${pinned}, so the tarballs would be`,
    "built on a runtime other than the one `npm run ci` runs the whole suite on.",
    "",
    `  Fix: switch to ${pinned} (\`mise run release\` runs on it), then re-run.`,
  ].join("\n");
};

/**
 * branchRefusal answers the refusal of a release off `main`, or `null`. `branch` is what
 * `git rev-parse --abbrev-ref HEAD` answers: `HEAD` where no branch is checked out.
 */
const branchRefusal = (branch) =>
  branch === "main"
    ? null
    : [
        `The release stands on ${branch === "HEAD" ? "no branch" : `\`${branch}\``}, and a release`,
        "tags what is on `main`: it would tag a commit `main` may never contain.",
        "",
        "  Fix: check out `main` at the commit you mean to release, then re-run.",
      ].join("\n");

/**
 * mainRefusal answers the refusal of a commit that is not the one `main` is at on the remote the
 * release pushes to (`remote`, `origin` unless the environment names another), or `null` where it
 * is. `remoteUrl` is the URL the remote names (`undefined` where no remote of that name is
 * configured), `remoteMain` the commit its `main` is at (`""` where it holds no `main`), and
 * `remoteFailure` why asking it failed (`undefined` where it answered).
 */
const mainRefusal = ({ head, remote, remoteFailure, remoteMain, remoteUrl }) => {
  const stake = [
    "The release tags the commit it stands on, so it would name a commit nobody else can be sure",
    "to fetch.",
  ];

  if (remoteUrl === undefined) {
    return [
      `No remote named \`${remote}\` is configured, so nothing says this commit is the \`main\``,
      "everyone else checks out.",
      ...stake,
      "",
      `  Fix: set the remote (\`git remote add ${remote} <url>\`), push \`main\` to it, then re-run.`,
    ].join("\n");
  }

  if (remoteFailure !== undefined) {
    return [
      `Asking \`${remote}\` (${remoteUrl}) for its \`main\` and the release's tags failed: ${remoteFailure}`,
      ...stake,
      "",
      "  Fix: reach the remote, then re-run.",
    ].join("\n");
  }

  if (remoteMain === "") {
    return [
      `\`${remote}\` (${remoteUrl}) holds no \`main\`, so this commit is on no \`main\` anyone else`,
      "checks out.",
      ...stake,
      "",
      "  Fix: push `main` to it, then re-run.",
    ].join("\n");
  }

  if (remoteMain !== head) {
    return [
      `This commit (${shortOf(head)}) is not the one \`${remote}\`'s \`main\` is at (${shortOf(remoteMain)}).`,
      ...stake,
      "",
      `  Fix: push \`main\`, or check out the commit \`${remote}\` holds, then re-run.`,
    ].join("\n");
  }

  return null;
};

/**
 * siblingsRefusal answers the refusal of siblings that are not where CI tested this repository, or
 * `null` where each is checked out beside it, clean, at the commit `siblings.lock` pins. `siblings`
 * is `undefined` where there is no `siblings.lock`, and otherwise one entry per sibling the manifest
 * names: its `name`, the `pin` the lock holds (`undefined` where it holds none), the `head` it is
 * checked out at (`undefined` where it is not a clone) and whether it holds a change git would show
 * (`dirty`).
 */
export const siblingsRefusal = (siblings) => {
  if (siblings === undefined) {
    return [
      "`siblings.lock` is missing, so nothing names the sibling commits CI tested this repository",
      "against, and a release would be built against whatever happens to sit beside it.",
      "",
      "  Fix: run `sh .agents/siblings pin` once each sibling is pushed, commit the lock, push, then",
      "       re-run.",
    ].join("\n");
  }

  const problems = siblings.flatMap(({ dirty, head, name, pin }) => {
    if (pin === undefined) {
      return [`    ../${name}: siblings.lock pins no commit for it`];
    }

    if (head === undefined) {
      return [`    ../${name}: not checked out beside this repository`];
    }

    return [
      ...(head === pin
        ? []
        : [`    ../${name}: at ${shortOf(head)}, and siblings.lock pins ${shortOf(pin)}`]),
      ...(dirty ? [`    ../${name}: has uncommitted or untracked files`] : []),
    ];
  });

  if (problems.length === 0) {
    return null;
  }

  return [
    "A sibling the gate reads is not where CI tested this repository, so the tarballs would be built",
    "against code no run checked.",
    "",
    ...problems,
    "",
    "  Fix: check each out at its pin, clean, or pin the one you mean with `sh .agents/siblings pin`,",
    "       commit and push the lock, then re-run.",
  ].join("\n");
};

/**
 * ciRefusal answers what stands in the way where CI did not finish green on `head`, as
 * {@link ciRunOf} read its run (`ci`, `why` saying what could not be read), and what to do; `null`
 * where it did.
 */
export const ciRefusal = ({ ci, head }) => {
  const short = shortOf(head);
  const stake = "and a release tags only a commit CI passed.";

  switch (ci.status) {
    case "finished":
      return null;
    case "queued":
    case "running":
      return [
        `CI is ${ci.status} on ${short} (run ${ci.id}), ${stake}`,
        "",
        `  Fix: wait for it (\`depot ci run list --repo ${RELEASE_KEY} --sha ${head}\`), then re-run.`,
      ].join("\n");
    case "failed":
    case "cancelled":
      return [
        `CI ${ci.status} on ${short} (run ${ci.id}), ${stake}`,
        "",
        `  Fix: read it (\`depot ci status ${ci.id}\` names its jobs, and`,
        `       \`depot ci logs ${ci.id} --workflow ${GATE_WORKFLOW} --job <job>\` reads one), fix what it`,
        "       reports in a commit of its own, push it, then re-run once CI passed.",
      ].join("\n");
    case "none":
      return [
        `CI never ran on ${short} for a push of a branch, ${stake}`,
        "",
        "  Fix: push `main`, which runs CI, wait for it to pass, then re-run.",
      ].join("\n");
    default:
      return [
        `Whether CI passed on ${short} is not known: ${ci.why ?? `depot answered the status \`${ci.status}\``}.`,
        "",
        "  Fix: make depot answer (`depot login`), then re-run.",
      ].join("\n");
  }
};

/**
 * versionsRefusal answers the refusal of packages that do not carry `version`, or of a release with
 * no package to publish; `null` where every package carries it.
 */
const versionsRefusal = ({ packages, version }) => {
  if (packages.length === 0) {
    return [
      "No manifest under `packages/` publishes a package, so the release would tag and publish",
      "nothing.",
      "",
      "  Fix: release from a checkout of this repository, then re-run.",
    ].join("\n");
  }

  const astray = packages.filter((pkg) => pkg.version !== version);

  if (astray.length === 0) {
    return null;
  }

  return [
    `A package does not carry ${version}, so its tag and what the registry would serve under it`,
    "would part ways.",
    "",
    ...astray.map((pkg) => `    ${pkg.name}: ${pkg.version ?? "no version"}`),
    "",
    `  Fix: run \`mise run version ${version}\`, commit it as \`version: Release v${version}\`, push`,
    "       `main`, then re-run once CI passed.",
  ].join("\n");
};

/**
 * notesRefusal answers the refusal of packages whose CHANGELOG.md holds no notes for `version`, or
 * `null` where each holds them. `fix` is the fix the refusal ends on: the release's, unless
 * another script words its own.
 */
export const notesRefusal = (
  { packages, version },
  fix = [
    `  Fix: run \`mise run version ${version}\`, which moves the notes changesets wrote, and those`,
    `       written by hand under \`## [Unreleased]\`, into \`## [${version}] - <date>\`; commit, push`,
    "       `main`, then re-run once CI passed.",
  ],
) => {
  const unnoted = unnotedOf({ packages, version });

  if (unnoted.length === 0) {
    return null;
  }

  return [
    `A package's CHANGELOG.md holds no notes under \`## [${version}]\`, the section its tag carries`,
    "and the mirror's GitHub Release of the tag shows. A tag never moves once out, so the notes",
    "would be missing for good.",
    "",
    ...unnoted.map(
      ({ changelog, dir }) =>
        `    ${dir}/CHANGELOG.md${
          changelog !== undefined && holdsChangesetsHeading(changelog, version)
            ? `: changesets wrote them under \`## ${version}\`, above the file's own sections`
            : changelog === undefined
              ? ": no such file"
              : ""
        }`,
    ),
    "",
    ...fix,
  ].join("\n");
};

/**
 * tagsRefusal answers the refusal of the release's tags that stand where the release cannot take
 * them up, or `null` where none does. Each of `tags` carries where it stands: in this clone
 * (`inClone`), on `remote` (`onRemote`) and on the mirror (`onMirror`), each as its object and the
 * commit it names, `undefined` where that place lacks it. A tag on another commit than `head`
 * anywhere is a release made from elsewhere; a tag on this commit is one release, which every
 * place holds at the same object or not at all, and which reaches the mirror only from `remote`.
 */
export const tagsRefusal = ({ head, remote, tags }) => {
  const problems = tags.flatMap(({ inClone, onMirror, onRemote, tag }) => {
    const elsewhere = [
      ...(inClone !== undefined && inClone.commit !== head
        ? [`    ${tag}: tagged here on ${shortOf(inClone.commit)}, not on this commit`]
        : []),
      ...(onRemote !== undefined && onRemote.commit !== head
        ? [`    ${tag}: \`${remote}\` holds it on ${shortOf(onRemote.commit)}`]
        : []),
      ...(onMirror !== undefined && onMirror.commit !== head
        ? [`    ${tag}: the mirror holds it on ${shortOf(onMirror.commit)}`]
        : []),
    ];

    if (elsewhere.length > 0) {
      return elsewhere;
    }

    return [
      ...(onRemote !== undefined && inClone === undefined
        ? [`    ${tag}: \`${remote}\` holds it, and this clone does not`]
        : []),
      ...(onRemote !== undefined && inClone !== undefined && onRemote.object !== inClone.object
        ? [`    ${tag}: \`${remote}\` holds it at another object than this clone`]
        : []),
      ...(onMirror !== undefined && onRemote === undefined
        ? [`    ${tag}: the mirror holds it, and \`${remote}\` does not`]
        : []),
      ...(onMirror !== undefined && onRemote !== undefined && onMirror.object !== onRemote.object
        ? [`    ${tag}: the mirror holds it at another object than \`${remote}\``]
        : []),
    ];
  });

  if (problems.length === 0) {
    return null;
  }

  return [
    "A tag of the release stands where the release cannot take it up, and a released tag never",
    "moves.",
    "",
    ...problems,
    "",
    "  Fix: a tag on another commit is a release made from elsewhere: release a version past it.",
    "       A tag this clone holds and no remote does is deleted here with `git tag -d <tag>`, and",
    `       one \`${remote}\` holds is fetched with \`git fetch ${remote} tag <tag>\` (after deleting`,
    "       the copy here where the two differ). Then re-run.",
  ].join("\n");
};

/** mirrorAskRefusal answers the refusal of a mirror that cannot be asked for the tags, or `null`. */
const mirrorAskRefusal = ({ mirror, mirrorFailure }) =>
  mirrorFailure === undefined
    ? null
    : [
        `Asking the mirror, ${mirror}, for the release's tags failed: ${mirrorFailure}`,
        "The release ends by waiting until the mirror lists them, so it would stop once the",
        "packages are out.",
        "",
        `  Fix: reach it (\`git ls-remote ${mirror}\`), then re-run.`,
      ].join("\n");

/**
 * registryRefusals answers every refusal of what the registry holds, as `registry` maps each
 * package's name to what {@link registryOf} read of it: a package the registry cannot be asked
 * about, one it holds at `version` that no tag on `head` stands for (here or on the remote), so
 * the version was published from elsewhere, and one it holds at a release past `version`, which
 * the release would go behind. A placeholder counts for neither.
 */
export const registryRefusals = ({ head, packages, registry, tags, version }) => {
  const held = packages.map((pkg) => ({
    pkg,
    state: registry.get(pkg.name) ?? { failure: "the registry was not asked" },
    tag: tags.find(({ tag }) => tag === tagOf({ name: pkg.name, version })),
  }));
  const failed = held.filter(({ state }) => state.failure !== undefined);
  const elsewhere = held.filter(
    ({ state, tag }) =>
      (state.versions ?? []).includes(version) &&
      tag?.inClone?.commit !== head &&
      tag?.onRemote?.commit !== head,
  );
  const ahead = held
    .map(({ pkg, state }) => ({ newest: newestOf(state.versions ?? []), pkg }))
    .filter(({ newest }) => newest !== undefined && newerThan(newest, version));

  return [
    failed.length === 0
      ? null
      : [
          "Asking the registry about a package failed, so nothing says what it holds of the release.",
          "",
          ...failed.map(({ pkg, state }) => `    ${pkg.name}: ${state.failure}`),
          "",
          `  Fix: reach the registry (\`npm view ${failed[0]?.pkg.name} versions\`), then re-run.`,
        ].join("\n"),
    elsewhere.length === 0
      ? null
      : [
          `The registry holds a package at ${version} that no tag on this commit stands for, so ${version}`,
          "was published from elsewhere.",
          "",
          ...elsewhere.map(({ pkg }) => `    ${pkg.name}@${version}`),
          "",
          `  Fix: release a version past ${version}.`,
        ].join("\n"),
    ahead.length === 0
      ? null
      : [
          `The registry holds a package at a release past ${version}, so the release would go behind it.`,
          "",
          ...ahead.map(({ newest, pkg }) => `    ${pkg.name}: ${newest}`),
          "",
          `  Fix: release a version past ${ahead[0]?.newest}.`,
        ].join("\n"),
  ].filter((refusal) => refusal !== null);
};

/**
 * accountRefusal answers the refusal of the npm account a publish would run as, or `null` where it
 * may publish. `account` is `undefined` where nothing is left to publish, and otherwise what npm
 * answered: the `user` it is logged in as (or why `npm whoami` failed, `failure`), and that
 * user's `role` in the organisation (`undefined` where it holds none, or why asking failed,
 * `roleFailure`).
 */
export const accountRefusal = (account) => {
  if (account === undefined) {
    return null;
  }

  if (account.failure !== undefined) {
    return [
      `npm is logged in as nobody (\`npm whoami\`: ${account.failure}). npm answers a publish it is`,
      "not logged in for with 404, and only once the tags are out.",
      "",
      "  Fix: `npm login`, then re-run.",
    ].join("\n");
  }

  if (account.roleFailure !== undefined) {
    return [
      `Asking npm for ${account.user}'s role in the \`${ORGANISATION}\` organisation failed: ${account.roleFailure}`,
      "",
      `  Fix: reach the registry (\`npm org ls ${ORGANISATION} ${account.user}\`), then re-run.`,
    ].join("\n");
  }

  if (PUBLISHING_ROLES.has(account.role)) {
    return null;
  }

  return [
    `npm is logged in as ${account.user}, which holds no role in the \`${ORGANISATION}\` organisation, so`,
    `it cannot publish \`@${ORGANISATION}/*\`.`,
    "",
    `  Fix: log in as a member (\`npm login\`), or have an owner add ${account.user}`,
    `       (\`npm org set ${ORGANISATION} ${account.user} developer\`), then re-run.`,
  ].join("\n");
};

/**
 * refusalsOf answers every reason not to release, each with its fix, from what a run read
 * (`readRun` below names each member). Every refusal is collected, so one run names every reason
 * and not the first, in the order of the header's list. An empty answer is a pass.
 */
export const refusalsOf = (read) =>
  [
    licenceRefusal(read),
    treeRefusal(read.status),
    changesetsRefusal(read),
    nodeRefusal(read),
    branchRefusal(read.branch),
    mainRefusal(read),
    rendererRefusal(read.installLines, read.workerVersion),
    siblingsRefusal(read.siblings),
    ciRefusal(read),
    versionsRefusal(read),
    notesRefusal(read),
    tagsRefusal(read),
    mirrorAskRefusal(read),
    ...registryRefusals(read),
    accountRefusal(read.account),
  ].filter((refusal) => refusal !== null);

/** The lines a step of the plan lists its subjects on, beneath the step. */
const itemsOf = (items) => items.map((item) => `       ${item}`);

/**
 * planOf answers the plan a run prints once every check passed, line by line, from what it read:
 * what the build, the tags, the push, the publish and the wait for the mirror each do, given what
 * the clone, the remote and the registry hold already.
 */
export const planOf = ({
  account,
  head,
  mirror,
  mirrorSeconds,
  packages,
  registry,
  registrySeconds,
  remote,
  remoteUrl,
  tags,
  version,
}) => {
  const short = shortOf(head);
  const onRegistry = (pkg) => (registry.get(pkg.name)?.versions ?? []).includes(version);
  const toPublish = packages.filter((pkg) => !onRegistry(pkg));
  const published = packages.filter(onRegistry);
  const toMake = tags.filter(({ inClone }) => inClone === undefined).map(({ tag }) => tag);
  const made = tags.filter(({ inClone }) => inClone !== undefined).map(({ tag }) => tag);
  const toPush = tags.filter(({ onRemote }) => onRemote === undefined).map(({ tag }) => tag);
  const placeholders = toPublish
    .map((pkg) => ({ latest: registry.get(pkg.name)?.latest, pkg }))
    .filter(({ latest }) => latest !== undefined && !isReleaseVersion(latest));

  return [
    `The release of the @${ORGANISATION}/* packages at ${version}, from ${short} on main:`,
    toPublish.length > 0
      ? "  1. npm ci, the build, and `npm pack --dry-run` of each package, on this tree."
      : `  1. Nothing to build: the registry holds every package at ${version}.`,
    ...(toMake.length > 0
      ? [
          `  2. The annotated tags on ${short}, each noted with its package's CHANGELOG section:`,
          ...itemsOf(toMake),
          ...(made.length > 0 ? ["     Tagged here already, and kept:", ...itemsOf(made)] : []),
        ]
      : [`  2. Every tag is made here already, on ${short}, and kept.`]),
    ...(toPush.length > 0
      ? [
          `  3. The tags ${remote} lacks, pushed to it (${remoteUrl}) in one push:`,
          ...itemsOf(toPush),
        ]
      : [`  3. ${remote} holds every tag already.`]),
    ...(toPublish.length > 0
      ? [
          `  4. Published to npm as ${account?.user ?? "the account npm is logged in as"}, in dependency order:`,
          ...itemsOf(toPublish.map(({ name }) => name)),
          ...(published.length > 0
            ? [
                "     On the registry already, and skipped:",
                ...itemsOf(published.map(({ name }) => name)),
              ]
            : []),
          ...placeholders.map(
            ({ latest, pkg }) =>
              `     ${pkg.name}'s \`latest\` names ${latest}, a placeholder, which the publish moves to ${version}.`,
          ),
          `     After each publish, a wait of up to ${durationOf(registrySeconds)} until the registry lists it and serves its tarball,`,
          `     then until it serves ${version} as \`latest\` of every package.`,
        ]
      : [
          `  4. Nothing to publish: the registry holds every package at ${version}.`,
          `     Then a wait of up to ${durationOf(registrySeconds)} until it serves ${version} as \`latest\` of every package.`,
        ]),
    `  5. A wait of up to ${durationOf(mirrorSeconds)} for mirror.yml's run on Depot, which pushes the tags from ${remote}`,
    `     to the mirror, ${mirror}, and makes each one's GitHub Release.`,
  ];
};

/**
 * waitForMirror asks the mirror for the release's tags until it lists every one, and answers what
 * the last ask found: the tags it does not list (`missing`), the ones it lists at another object
 * than `made` holds for them (`astray`, each as its `tag`, the object `listed` there and the one
 * `made` here), and why that ask failed (`failure`, `undefined` where the mirror answered).
 *
 * `ask` answers what `git ls-remote` printed, and throws where it failed: a failed ask counts as a
 * mirror that lists nothing yet. `sleep` waits `intervalMs` between two asks, and nothing follows
 * the last of `attempts`. A tag listed at another object ends the wait at once, since only
 * mirror.yml writes there and never by force, so no wait changes it. `onWait` hears which tags
 * are still missing before each wait.
 */
export const waitForMirror = ({
  ask,
  attempts,
  intervalMs,
  made,
  onWait = () => {},
  sleep,
  tags,
}) =>
  untilSettled({
    ask: async () => {
      let listed = new Map();
      let failure;

      try {
        listed = listedTagsOf(await ask());
      } catch (error) {
        failure = failureOf(error);
      }

      return {
        astray: astrayOf({ listed, made, tags }),
        failure,
        missing: missingOf(listed, tags),
      };
    },
    attempts,
    intervalMs,
    onWait: ({ answer, attempt }) => onWait({ attempt, missing: answer.missing }),
    settled: ({ astray, missing }) => missing.length === 0 || astray.length > 0,
    sleep,
  });

/** The tags of `tags` a listing read by {@link listedTagsOf} lacks. */
const missingOf = (listed, tags) => tags.filter((tag) => !listed.has(tag));

/**
 * The tags of `tags` a listing read by {@link listedTagsOf} holds at another object than `made`
 * holds for them, each as its `tag`, the object `listed` there and the one `made` here.
 */
const astrayOf = ({ listed, made, tags }) =>
  tags
    .filter((tag) => listed.has(tag) && listed.get(tag).object !== made.get(tag))
    .map((tag) => ({ listed: listed.get(tag).object, made: made.get(tag), tag }));

/** Why a tag still waits on the run a verdict of {@link mirrorVerdictOf} rests on. */
const waitingOn = ({ run, workflow }) =>
  `${MIRROR_WORKFLOW}'s run ${run.run_id} is ${workflow.status}`;

/**
 * waitForMirrorRuns waits until mirror.yml has put every one of `tags` on the mirror, as Depot
 * reports its runs, and answers how the wait ended, as `state`:
 *
 * - `done`: for every tag, the runs {@link mirrorRunsOf} chose finished, and one listing of the
 *   mirror holds it at the object `made` holds for it. A tag whose runs failed or were cancelled
 *   is done as well where the mirror holds it at that object all the same (a person ran
 *   `.agents/mirror`, or the run pushed it before it stopped): each such tag is in `unverified`,
 *   beside the `run` and the `verdict`, since nothing read its GitHub Release.
 * - `stopped`: the runs that judge a tag failed or were cancelled, and the one listing of the
 *   mirror asked then does not hold it at the object `made` holds for it, or could not be read
 *   (`failure`). `lacking` names every such tag, `tag` the first, beside the `run` its verdict
 *   rests on, its `workflow` and the `verdict`.
 * - `unconfirmed`: the runs finished, and the mirror lists a tag at another object (`astray`) or
 *   not at all (`missing`), which no wait changes; `run` is the run that finished.
 * - `late`: the last of `attempts` asks found tags still waiting, each beside why (`pending`).
 * - `fallback`: Depot's answer could not be read at ask `attempt`, `why` saying so.
 *
 * `listRuns` answers the runs of the commit as {@link runsOf} orders them (`runs`), or why they
 * could not be read (`unreadable`); `statusOf` answers a run's mirror.yml as {@link workflowOf}
 * reads it, `why` beside an unreadable one where asking failed; `listMirror` answers what
 * `git ls-remote` printed of the mirror, and throws where it failed, which leaves the tags it was
 * asked for waiting. A run is asked about once an ask, and never again once it ended. `onWait`
 * hears what each tag still waits on before each sleep.
 */
export const waitForMirrorRuns = async ({
  attempts,
  intervalMs,
  listMirror,
  listRuns,
  made,
  onWait = () => {},
  sleep,
  statusOf,
  tags,
}) => {
  const ended = new Map();
  const confirmed = new Set();
  const unverified = [];

  return untilSettled({
    ask: async (attempt) => {
      const listed = await listRuns();

      if (listed.runs === undefined) {
        return { attempt, state: "fallback", why: listed.unreadable };
      }

      const asked = new Map();
      const workflowOfRun = async (id) => {
        if (ended.has(id)) {
          return ended.get(id);
        }

        if (!asked.has(id)) {
          const workflow = await statusOf(id);

          asked.set(id, workflow);

          if (["cancelled", "failed", "finished"].includes(workflow?.status)) {
            ended.set(id, workflow);
          }
        }

        return asked.get(id);
      };
      const pending = [];
      const finished = [];
      const stopped = [];

      for (const tag of tags.filter((wanted) => !confirmed.has(wanted))) {
        const { judges } = mirrorRunsOf({ runs: listed.runs, tag });

        if (judges.length === 0) {
          pending.push({ tag, why: "Depot lists no run of its push yet" });
          continue;
        }

        const judged = [];

        for (const run of judges) {
          judged.push({ run, workflow: await workflowOfRun(String(run.run_id ?? "")) });
        }

        const verdict = mirrorVerdictOf(judged);

        if (verdict.state === "unreadable") {
          return {
            attempt,
            state: "fallback",
            why:
              judged.find(({ workflow }) => workflow?.why !== undefined)?.workflow.why ??
              `depot names no ${MIRROR_WORKFLOW} in ${judged.map(({ run }) => `run ${run.run_id}`).join(" or ")}`,
          };
        }

        if (verdict.state === "failed" || verdict.state === "cancelled") {
          stopped.push({
            run: verdict.run,
            tag,
            verdict: verdict.state,
            workflow: verdict.workflow,
          });
        } else if (verdict.state === "waiting") {
          pending.push({ tag, why: waitingOn(verdict) });
        } else {
          finished.push({ run: verdict.run, tag });
        }
      }

      // A run that failed or was cancelled leaves its tags to whatever else put them on the mirror:
      // the mirror is asked once, and only the tags it does not hold at the object made here stop
      // the wait. A re-run after a person ran `.agents/mirror` reads the same failed run, and must
      // not stop on it for ever.
      if (stopped.length > 0) {
        let mirrored;
        let failure;

        try {
          mirrored = listedTagsOf(await listMirror(stopped.map(({ tag }) => tag)));
        } catch (error) {
          failure = failureOf(error);
        }

        const holds = (tag) => mirrored?.get(tag)?.object === made.get(tag);
        const lacking = stopped.filter(({ tag }) => !holds(tag));

        if (lacking.length > 0) {
          const [first] = lacking;

          return {
            ...(failure === undefined ? {} : { failure }),
            lacking: lacking.map(({ tag }) => tag),
            run: first.run,
            state: "stopped",
            tag: first.tag,
            verdict: first.verdict,
            workflow: first.workflow,
          };
        }

        for (const { run, tag, verdict } of stopped) {
          confirmed.add(tag);
          unverified.push({ run, tag, verdict });
        }
      }

      if (finished.length > 0) {
        const wanted = finished.map(({ tag }) => tag);
        let mirrored;

        try {
          mirrored = listedTagsOf(await listMirror(wanted));
        } catch (error) {
          pending.push(
            ...wanted.map((tag) => ({
              tag,
              why: `the mirror could not be asked: ${failureOf(error)}`,
            })),
          );
        }

        if (mirrored !== undefined) {
          const astray = astrayOf({ listed: mirrored, made, tags: wanted });
          const missing = missingOf(mirrored, wanted);

          if (astray.length > 0 || missing.length > 0) {
            const off = new Set([...astray.map(({ tag }) => tag), ...missing]);

            return {
              astray,
              missing,
              run: finished.find(({ tag }) => off.has(tag))?.run,
              state: "unconfirmed",
            };
          }

          for (const tag of wanted) {
            confirmed.add(tag);
          }
        }
      }

      if (pending.length > 0) {
        return { pending, state: "late" };
      }

      return unverified.length === 0 ? { state: "done" } : { state: "done", unverified };
    },
    attempts,
    intervalMs,
    onWait: ({ answer, attempt }) => onWait({ attempt, pending: answer.pending }),
    settled: ({ state }) => state !== "late",
    sleep,
  });
};

/**
 * mirrorRefusal answers the refusal of what {@link waitForMirror} found last on `mirror`, or `null`
 * where the mirror lists every tag at the object this clone made. `remote` is where mirror.yml
 * pushes them from, and `waited` how long the wait lasted, as a sentence names it.
 */
export const mirrorRefusal = ({ astray, failure, mirror, missing, remote, waited }) => {
  const done = `The release itself is done: the packages are on the registry and their tags on \`${remote}\`.`;

  if (astray.length > 0) {
    return [
      `The mirror, ${mirror}, lists a tag of the release at another object than this clone made.`,
      done,
      "",
      ...astray.map(
        ({ listed, made, tag }) => `    ${tag}: ${shortOf(listed)} there, ${shortOf(made)} here`,
      ),
      "",
      "  Fix: the Depot workflow mirror.yml writes to the mirror, and `bash .agents/mirror` when a",
      "       person runs it because the workflow cannot, both never by force:",
      `       \`depot ci run list --repo ${RELEASE_KEY}\` shows the workflow's runs, and`,
      "       `depot ci logs <run> --workflow mirror.yml` what one pushed.",
    ].join("\n");
  }

  if (missing.length === 0) {
    return null;
  }

  return [
    `The mirror, ${mirror}, does not list every tag of the release after ${waited}.`,
    done,
    ...(failure === undefined ? [] : [`Asking it last failed: ${failure}`]),
    "",
    ...missing.map((tag) => `    ${tag}`),
    "",
    `  Fix: the Depot workflow mirror.yml pushes the tags there from \`${remote}\`:`,
    `       \`depot ci run list --repo ${RELEASE_KEY}\` shows its runs, and`,
    "       `depot ci logs <run> --workflow mirror.yml` the one for these tags; where it cannot reach",
    "       the mirror, a person runs `bash .agents/mirror`. Once the tags are there, re-run: the",
    "       release finds everything done and waits for the mirror alone.",
  ].join("\n");
};

/**
 * latestRefusal answers the refusal of packages the registry does not serve at `version` as
 * `latest`, each beside what {@link registryOf} read of it last (`state`), or `null` where there
 * is none.
 */
export const latestRefusal = ({ astray, version }) =>
  astray.length === 0
    ? null
    : [
        `The registry does not serve ${version} as \`latest\` of every package, so \`npm install\` would`,
        "still get another version.",
        "",
        ...astray.map(({ pkg, state }) =>
          state.failure !== undefined
            ? `    ${pkg.name}: asking failed: ${state.failure}`
            : `    ${pkg.name}: \`latest\` is ${state.latest ?? "unset"}${
                (state.versions ?? []).includes(version) ? "" : `, and ${version} is not listed`
              }`,
        ),
        "",
        `  Fix: where ${version} is listed, \`npm dist-tag add <name>@${version} latest\` points \`latest\` at`,
        "       it. Where it is not, npm staged it rather than publish it: `npm stage list <name>`",
        "       shows it and `npm stage approve <id>` publishes it. Then re-run, which publishes",
        "       nothing more and waits for the mirror.",
      ].join("\n");

/**
 * What keeps a listed version from being served, as a clause, from what a wait read of it last
 * (`state`): no tarball named, or its tarball answering another status than 200 or no status.
 */
const tarballClauseOf = (state) =>
  state.tarball === undefined
    ? "names no tarball for it"
    : state.tarballStatus === undefined
      ? `its tarball, ${state.tarball}, cannot be fetched: ${state.tarballFailure ?? "it was not asked"}`
      : `its tarball, ${state.tarball}, answers ${state.tarballStatus}`;

/**
 * servedRefusal answers the refusal of a package the registry does not serve once the wait after
 * its publish ran out, from whether npm accepted the publish (`accepted`), what the wait read last
 * (`last`, as {@link servedOf} reads it with the tarball's answer beside it), and how long it
 * waited, as a sentence names it. Where npm failed, npm's own message stands above the wait, and is the
 * reason. Where npm succeeded, the publish was staged rather than published, or the registry is
 * late.
 */
export const servedRefusal = ({ accepted, last, pkg, remote, version, waited }) => {
  const tag = tagOf({ name: pkg.name, version });
  const opening = accepted
    ? last.listed
      ? [
          `npm accepted ${tag}, and after ${waited} the registry lists ${version}, and ${tarballClauseOf(last)}.`,
        ]
      : [`npm accepted ${tag}, and the registry does not list ${version} after ${waited}.`]
    : last.listed
      ? [
          `Publishing ${tag} failed: npm's message is above the wait, and after ${waited} the registry lists`,
          `${version}, and ${tarballClauseOf(last)}.`,
        ]
      : [
          `Publishing ${tag} failed: npm's message is above the wait, and the registry does not list`,
          `${version} after ${waited}.`,
        ];

  return [
    ...opening,
    ...(last.failure === undefined ? [] : [`Asking it last failed: ${last.failure}`]),
    `The tags are on \`${remote}\`, and the packages before it in dependency order are on the`,
    "registry.",
    "",
    ...(accepted
      ? [
          `  Fix: where npm staged it rather than publish it, \`npm stage list ${pkg.name}\` shows it and`,
          "       `npm stage approve <id>` publishes it. Otherwise the registry is late: once",
          `       \`npm view ${pkg.name}@${version} version\` lists it, re-run, and the release finds it`,
          "       published and goes on.",
        ]
      : [
          "  Fix: fix what npm reported, then re-run: the release publishes what the registry lacks and",
          "       goes on. npm answers a publish it is not logged in for with 404: `npm whoami` says",
          "       who it is logged in as.",
        ]),
  ].join("\n");
};

/**
 * mirrorRunRefusal answers the refusal of how {@link waitForMirrorRuns} ended (`result`), or `null`
 * where it ended done. `log` is what the failed job's log ended on (`lines`) or why reading it
 * failed (`failure`), beside the `attempt` it is the log of, and `undefined` where no job failed
 * with an attempt; `waited` is how long the wait lasted, as a sentence names it.
 */
export const mirrorRunRefusal = ({ log, mirror, remote, result, waited }) => {
  const done = `The release itself is done: the packages are on the registry and their tags on \`${remote}\`.`;

  if (result.state === "stopped") {
    const id = result.run.run_id;
    const lacking = result.lacking ?? [result.tag];

    return [
      `${MIRROR_WORKFLOW}'s run ${id} on Depot ${result.verdict === "failed" ? "failed" : "was cancelled"}, and the mirror, ${mirror},`,
      `${result.failure === undefined ? "does not list" : "may not list"} ${lacking.join(", ")} at the object made here. ${done}`,
      ...(result.failure === undefined
        ? []
        : ["", `  Asking the mirror failed: ${result.failure}`]),
      ...(log === undefined
        ? []
        : log.failure !== undefined
          ? ["", `  Reading its log (\`depot ci logs ${log.attempt}\`) failed: ${log.failure}`]
          : [
              "",
              `  The end of its log (\`depot ci logs ${log.attempt}\`):`,
              "",
              ...log.lines.map((line) => `    ${line}`),
            ]),
      "",
      `  Fix: fix what stopped it (the workflow is .depot/workflows/${MIRROR_WORKFLOW}), then run`,
      `       \`depot ci retry ${id} --failed\`, which pushes every tag the mirror lacks and makes every`,
      "       Release it lacks. Where Depot cannot reach the mirror, a person runs `bash .agents/mirror`",
      "       instead, which does the same from a terminal. Once the mirror holds the tags, re-run: the",
      "       release finds everything else done and waits for the mirror alone.",
    ].join("\n");
  }

  if (result.state === "unconfirmed") {
    return [
      `${MIRROR_WORKFLOW}'s run ${result.run?.run_id} finished, and the mirror, ${mirror}, does not list every tag at`,
      `the object made here, which no wait changes. ${done}`,
      "",
      ...result.astray.map(
        ({ listed, made, tag }) => `    ${tag}: ${shortOf(listed)} there, ${shortOf(made)} here`,
      ),
      ...result.missing.map((tag) => `    ${tag}: not listed`),
      "",
      `  Fix: the Depot workflow ${MIRROR_WORKFLOW} writes to the mirror, and \`bash .agents/mirror\` when a`,
      "       person runs it because the workflow cannot, both never by force:",
      `       \`depot ci logs ${result.run?.run_id} --workflow ${MIRROR_WORKFLOW}\` shows what the run pushed.`,
    ].join("\n");
  }

  if (result.state === "late") {
    return [
      `The mirror, ${mirror}, does not hold every tag of the release after ${waited}.`,
      done,
      "",
      ...result.pending.map(({ tag, why }) => `    ${tag}: ${why}`),
      "",
      `  Fix: \`depot ci run list --repo ${RELEASE_KEY}\` shows ${MIRROR_WORKFLOW}'s runs, and`,
      `       \`depot ci logs <run> --workflow ${MIRROR_WORKFLOW}\` what one did. Once it has run, re-run:`,
      "       the release finds everything done and waits for the mirror alone.",
    ].join("\n");
  }

  return null;
};

/**
 * mirrorUnverifiedWarning answers the warning of the tags {@link waitForMirrorRuns} found done on
 * `mirror` although the runs that judge them failed or were cancelled (`unverified`), or `null`
 * where there is none: the tags are there, at the object made here, and nothing read their
 * GitHub Releases.
 */
export const mirrorUnverifiedWarning = ({ mirror, unverified = [] }) =>
  unverified.length === 0
    ? null
    : [
        `the mirror, ${mirror}, lists ${unverified.map(({ tag }) => tag).join(", ")} at the object made here,`,
        `although ${[...new Set(unverified.map(({ run, verdict }) => `${MIRROR_WORKFLOW}'s run ${run.run_id} ${verdict === "failed" ? "failed" : "was cancelled"}`))].join(" and ")}:`,
        `their GitHub Releases were not verified. ${mirror}/releases shows them, and \`bash .agents/mirror\``,
        "makes the ones that are missing.",
      ].join(" ");

/** The whole of what `--help` prints. */
const USAGE = `Releases the @${ORGANISATION}/* packages at <X.Y.Z>: tags the pushed commit CI passed, pushes the
tags, publishes what the registry lacks and waits for the mirror. Run again, it resumes.

  mise run release <X.Y.Z> [--yes]   asks before it starts; --yes answers yes
  mise run release <X.Y.Z> --check   every check and the plan, changing nothing
  mise run release --credentials     the npm account alone, offering npm login on a terminal

The header of scripts/release/release.mjs says what it refuses and what it does.
`;

/**
 * optionsOf answers what the command line asks for: the version, `--check`, `--credentials`,
 * `--yes` and `--help`, or the refusal of a command line that asks for nothing a release does.
 * `--credentials` takes no version.
 */
export const optionsOf = (args) => {
  const options = { check: false, credentials: false, help: false, yes: false };
  const versions = [];

  for (const arg of args) {
    if (arg === "--check") {
      options.check = true;
    } else if (arg === "--credentials") {
      options.credentials = true;
    } else if (arg === "--yes") {
      options.yes = true;
    } else if (arg === "-h" || arg === "--help") {
      options.help = true;
    } else if (arg.startsWith("-")) {
      return { ...options, refusal: `\`${arg}\` is no option of the release.\n\n${USAGE}` };
    } else {
      versions.push(arg);
    }
  }

  if (options.help || (options.credentials && versions.length === 0)) {
    return options;
  }

  if (versions.length !== 1) {
    return {
      ...options,
      refusal:
        versions.length === 0
          ? `The release takes the version it releases, such as 0.2.0.\n\n${USAGE}`
          : `The release takes one version, and was given ${versions.join(" and ")}.\n\n${USAGE}`,
    };
  }

  const [version] = versions;

  if (!isReleaseVersion(version)) {
    return {
      ...options,
      refusal: [
        `\`${version}\` is no release version: a release is MAJOR.MINOR.PATCH, each a number with no`,
        "leading zero.",
        "",
        "  Fix: run the release with a version such as 0.2.0.",
      ].join("\n"),
    };
  }

  return { ...options, version };
};

/**
 * agentRefusal answers the refusal of a release started from an agent's shell, as `environment`
 * shows one, or `null` where nothing shows it. `--check` and `--credentials` change nothing, and an
 * agent may run them.
 */
export const agentRefusal = (environment) =>
  (environment[AGENT_VARIABLE] ?? "") === ""
    ? null
    : [
        `The release runs in an agent's shell (\`${AGENT_VARIABLE}\` is set), and a release is a person's`,
        "to run: it tags, pushes and publishes for good.",
        "",
        "  Fix: run it from your own terminal. An agent runs `mise run release <X.Y.Z> --check`, which",
        "       changes nothing.",
      ].join("\n");

/** What the run prints as it goes. */
const say = (line) => process.stdout.write(`release: ${line}\n`);

/** Ends the run on `refusals`, each with its fix, and exits 1. */
const refuse = (refusals, version) => {
  process.stderr.write(
    `\nrelease: refusing to release${version === undefined ? "" : ` the @${ORGANISATION}/* packages at ${version}`}.\n\n${refusals.join("\n\n")}\n\n`,
  );
  process.exit(1);
};

/** What git printed for `args` in the repository; it throws where git failed. */
const git = (...args) =>
  execFileSync("git", args, { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

/** The object and the commit a tag names in this clone, or `undefined` where it has no such tag. */
const localTagOf = (tag) => {
  try {
    return {
      commit: git("rev-parse", "--verify", "--quiet", `${refOf(tag)}^{commit}`).trim(),
      object: git("rev-parse", "--verify", "--quiet", refOf(tag)).trim(),
    };
  } catch {
    return undefined;
  }
};

/**
 * What the remote answers of its `main` and of `tags`: nothing where no remote of that name is
 * configured, its URL beside its `main` and the tags it lists, or its URL beside why asking failed.
 */
const remoteOf = (remote, tags) => {
  let url;

  try {
    url = git("remote", "get-url", remote).trim();
  } catch {
    return { listed: new Map() };
  }

  try {
    const output = git("ls-remote", remote, MAIN, ...lsRemotePatternsOf(tags));

    return { listed: listedTagsOf(output), main: mainOf(output), url };
  } catch (error) {
    return { failure: failureOf(error), listed: new Map(), url };
  }
};

/** What the mirror lists of `tags`, read the way {@link listedTagsOf} reads a listing. */
const mirrorListingOf = (mirror, tags) =>
  // A mirror asked over https never prompts for a login, so one it cannot read fails at once.
  execFileSync("git", ["ls-remote", mirror, ...lsRemotePatternsOf(tags)], {
    cwd: ROOT,
    encoding: "utf8",
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
    stdio: ["ignore", "pipe", "pipe"],
  });

/** The tags the mirror lists, or why asking it failed. */
const mirrorOf = (mirror, tags) => {
  try {
    return { listed: listedTagsOf(mirrorListingOf(mirror, tags)) };
  } catch (error) {
    return { failure: failureOf(error), listed: new Map() };
  }
};

/** What the registry holds of a package, read past npm's cache, as {@link registryOf} reads it. */
const registryStateOf = (name) =>
  registryOf(
    spawnSync("npm", ["view", name, "versions", "dist-tags", "--json", "--prefer-online"], {
      cwd: ROOT,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }),
  );

/** The account npm is logged in as, and its role in the organisation, as {@link accountRefusal} reads them. */
const accountOf = () => {
  const whoami = spawnSync("npm", ["whoami"], {
    cwd: ROOT,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });

  if (whoami.status !== 0) {
    return { failure: firstLineOf(whoami) };
  }

  const user = whoami.stdout.trim();
  const members = spawnSync("npm", ["org", "ls", ORGANISATION, user, "--json"], {
    cwd: ROOT,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });

  if (members.status !== 0) {
    return { roleFailure: firstLineOf(members), user };
  }

  try {
    return { role: JSON.parse(members.stdout)?.[user], user };
  } catch {
    return { roleFailure: "npm printed no list of members", user };
  }
};

/** What depot printed for `args`, as `spawnSync` answers it. */
const depot = (args) =>
  spawnSync("depot", args, { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

/** Why depot answered nothing a release can read, or `undefined` where it answered. */
const depotFailureOf = (answer, what) => {
  if (answer.error?.code === "ENOENT") {
    return "depot is not installed (`mise.toml` pins it: `mise install`)";
  }

  if (answer.status !== 0) {
    return `depot cannot ${what}: ${`${answer.stderr}${answer.stdout}`.trim().split("\n")[0]}`;
  }

  return undefined;
};

/** What depot lists of the runs of `commit`, every status named. */
const runListOf = (commit) =>
  depot([
    "ci",
    "run",
    "list",
    "--repo",
    RELEASE_KEY,
    "--sha",
    commit,
    // Every status: with none named, depot lists queued and running runs alone.
    ...["queued", "running", "finished", "failed", "cancelled"].flatMap((status) => [
      "--status",
      status,
    ]),
    // Enough to reach the run of `main` past those of the tags pushed onto the same commit and
    // the gate's runs on uncommitted work beside it.
    "-n",
    "50",
    "--output",
    "json",
  ]);

/**
 * Whether the gate passed on `head`: the run {@link ciRunOf} picks from Depot's list of the
 * commit's runs, read through {@link ciStatusOf}.
 */
const ciOf = (head) => {
  const listed = runListOf(head);
  const listFailure = depotFailureOf(listed, "list the CI runs");

  if (listFailure !== undefined) {
    return { status: "unknown", why: listFailure };
  }

  const run = ciRunOf(listed.stdout);

  if (run.id === undefined) {
    return run;
  }

  const read = depot(["ci", "status", run.id, "--output", "json"]);
  const readFailure = depotFailureOf(read, `read run ${run.id}`);

  return readFailure === undefined
    ? ciStatusOf({ id: run.id, output: read.stdout })
    : { id: run.id, status: "unknown", why: readFailure };
};

/**
 * The README of the repository's root, and of each package and each example, from the root:
 * every document whose install line a reader types.
 */
const readmes = () =>
  [
    "README.md",
    ...["packages", "examples"].flatMap((parent) =>
      existsSync(join(ROOT, parent))
        ? readdirSync(join(ROOT, parent)).map((name) => join(parent, name, "README.md"))
        : [],
    ),
  ].filter((file) => existsSync(join(ROOT, file)));

/**
 * The siblings the gate reads, as `siblingsRefusal` takes them: `undefined` where there is no
 * `siblings.lock`, and otherwise each sibling the manifest names, with its pin and how its clone
 * beside this one stands.
 */
const siblingsOf = () => {
  const lock = join(ROOT, "siblings.lock");
  const manifestFile = join(ROOT, ".agents", "manifest.json");

  if (!existsSync(lock)) {
    return undefined;
  }

  const pins = new Map(
    readFileSync(lock, "utf8")
      .split("\n")
      .filter((line) => line.trim() !== "" && !line.startsWith("#"))
      .map((line) => line.trim().split(/\s+/)),
  );
  const names = existsSync(manifestFile)
    ? (JSON.parse(readFileSync(manifestFile, "utf8")).siblings ?? [])
    : [...pins.keys()];

  return names.map((name) => {
    const dir = resolve(ROOT, "..", name);
    const inSibling = (...args) =>
      execFileSync("git", ["-C", dir, ...args], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
      });
    let head;
    let dirty = false;

    try {
      head = inSibling("rev-parse", "HEAD").trim();
      dirty = inSibling("status", "--porcelain", "--untracked-files=normal").trim() !== "";
    } catch {
      head = undefined;
    }

    return { dirty, head, name, pin: pins.get(name) };
  });
};

/** The seconds a variable of the environment names, or `fallback` where it names none. */
const secondsOf = (variable, fallback) => {
  const text = process.env[variable] ?? "";
  const seconds = Number(text);

  return text.trim() !== "" && Number.isFinite(seconds) && seconds >= 0 ? seconds : fallback;
};

/** Everything a run reads, as `refusalsOf` and `planOf` take it, for the release of `version`. */
const readRun = (version) => {
  const manifest = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));
  const licenceFile = join(ROOT, licenceFileOf(manifest.license));
  const mise = join(ROOT, "mise.toml");
  const workerModule = join(ROOT, WORKER_VERSION_MODULE);
  const head = git("rev-parse", "HEAD").trim();
  const remote = process.env[REMOTE_VARIABLE] || "origin";
  const mirror = (process.env[MIRROR_VARIABLE] || MIRROR).replace(/\/+$/, "");
  const packages = packagesIn(ROOT);
  const names = packages.map(({ name }) => tagOf({ name, version }));
  const onRemote = remoteOf(remote, names);
  const onMirror = mirrorOf(mirror, names);
  const registry = new Map(packages.map(({ name }) => [name, registryStateOf(name)]));
  const leftToPublish = packages.some(
    ({ name }) => !(registry.get(name)?.versions ?? []).includes(version),
  );

  return {
    account: leftToPublish ? accountOf() : undefined,
    branch: git("rev-parse", "--abbrev-ref", "HEAD").trim(),
    changesetEntries: existsSync(join(ROOT, ".changeset"))
      ? readdirSync(join(ROOT, ".changeset"))
      : [],
    ci: ciOf(head),
    head,
    installLines: readmes().flatMap((file) =>
      installLinesOf(readFileSync(join(ROOT, file), "utf8")).map((words) => ({ file, words })),
    ),
    licenceText: existsSync(licenceFile) ? readFileSync(licenceFile, "utf8") : undefined,
    manifest,
    mirror,
    mirrorFailure: onMirror.failure,
    mirrorSeconds: secondsOf(MIRROR_WAIT_VARIABLE, 600),
    node: process.versions.node,
    packages,
    pinnedNode: existsSync(mise) ? nodePinOf(readFileSync(mise, "utf8")) : undefined,
    registry,
    registrySeconds: secondsOf(REGISTRY_WAIT_VARIABLE, REGISTRY_WAIT_SECONDS),
    remote,
    remoteFailure: onRemote.failure,
    remoteMain: onRemote.main,
    remoteUrl: onRemote.url,
    siblings: siblingsOf(),
    // Untracked files are asked for by name. Whether a plain status lists them is a setting of
    // the machine or of the clone (git's status.showUntrackedFiles), and one that reads "no"
    // leaves a file nobody committed out of the list this check counts.
    status: git("status", "--porcelain", "--untracked-files=normal"),
    tags: names.map((tag) => ({
      inClone: localTagOf(tag),
      onMirror: onMirror.listed.get(tag),
      onRemote: onRemote.listed.get(tag),
      tag,
    })),
    version,
    workerVersion: existsSync(workerModule)
      ? /MAPLIBRE_WORKER_VERSION\s*=\s*"([^"]+)"/.exec(readFileSync(workerModule, "utf8"))?.[1]
      : undefined,
  };
};

/**
 * The answer to `question`, typed on the terminal and shown, or `undefined` where none came. The
 * reader is closed before the answer is handed back: an open one leaves the terminal raw (no echo,
 * no Enter, no Ctrl-C) for the next process that runs on it.
 */
const answerTo = (question) =>
  new Promise((done) => {
    const reader = createInterface({ input: process.stdin, output: process.stderr });

    let answered;

    reader.on("close", () => done(answered));
    reader.question(question, (answer) => {
      answered = answer;
      reader.close();
    });
  });

/**
 * Checks the npm account alone, as `--credentials` asks: where npm is logged in as nobody or as an
 * account with no role in the organisation, and a person's terminal is attached, it offers
 * `npm login` and checks again. It exits 0 where the account may publish.
 */
const credentials = async () => {
  let account = accountOf();
  const canAsk = process.stdin.isTTY === true && (process.env[AGENT_VARIABLE] ?? "") === "";

  if (canAsk && account.roleFailure === undefined && accountRefusal(account) !== null) {
    process.stderr.write(`\n${accountRefusal(account)}\n\n`);

    const answer = await answerTo("Log in to npm now (`npm login`)? [y/N] ");

    if (/^(?:y|yes)$/i.test((answer ?? "").trim())) {
      spawnSync("npm", ["login"], { cwd: ROOT, stdio: "inherit" });
      account = accountOf();
    }
  }

  const refusal = accountRefusal(account);

  if (refusal !== null) {
    refuse([refusal]);
  }

  say(
    `npm is logged in as ${account.user}, ${account.role} of the ${ORGANISATION} organisation: it may publish.`,
  );
  process.exit(0);
};

/** Asks before the release does anything, and ends the run where the answer is not yes. */
const confirm = async (version) => {
  if (!process.stdin.isTTY) {
    refuse(
      [
        [
          "The release asks before it does anything, and nothing can answer here.",
          "",
          "  Fix: run it from a terminal, or pass `--yes` once you have read what it does.",
        ].join("\n"),
      ],
      version,
    );
  }

  const answer = await answerTo(`Release the @${ORGANISATION}/* packages at ${version}? [y/N] `);

  if (!/^(?:y|yes)$/i.test((answer ?? "").trim())) {
    say(`the release of ${version} was not made: nothing was built, tagged, pushed or published.`);
    process.exit(1);
  }
};

/** lockHolderOf answers the process a release lock names, from the lock's text. */
export const lockHolderOf = (text) => /^pid=(\d+)$/m.exec(text)?.[1];

/** Whether process `pid` runs, as another user's process does where it may not be signalled. */
const isRunning = (pid) => {
  try {
    process.kill(pid, 0);

    return true;
  } catch (error) {
    return error.code === "EPERM";
  }
};

/**
 * Takes the release lock for the rest of the run, and removes it as the run exits, on a signal as
 * well. The lock is created only where none stands, so two runs that start at once cannot both
 * take it: one that stands is refused where its process runs, and taken over where it is gone.
 */
const takeLock = (version) => {
  const lock = join(
    git("rev-parse", "--path-format=absolute", "--git-common-dir").trim(),
    "mountaya",
    "release.lock",
  );
  const held = (holder) =>
    refuse(
      [
        [
          `Another release of ${RELEASE_NAME} is running (process ${holder}), and two would compete for`,
          "the machine, the tags and the registry.",
          "",
          "  Fix: let it finish, then re-run.",
        ].join("\n"),
      ],
      version,
    );
  const create = () =>
    writeFileSync(lock, `pid=${process.pid}\nrelease=${RELEASE_NAME}\n`, { flag: "wx" });

  mkdirSync(dirname(lock), { recursive: true });

  try {
    create();
  } catch (error) {
    if (error.code !== "EEXIST") {
      throw error;
    }

    const holder = Number(lockHolderOf(readFileSync(lock, "utf8")));

    if (holder > 0 && isRunning(holder)) {
      held(holder);
    }

    rmSync(lock, { force: true });

    try {
      create();
    } catch (again) {
      if (again.code !== "EEXIST") {
        throw again;
      }

      // Another run took the lock over between the two: it is the one running.
      held(Number(lockHolderOf(readFileSync(lock, "utf8"))));
    }
  }

  process.on("exit", () => {
    // Only this run's lock: a lock another run took over once this one stopped answering is its own.
    if (existsSync(lock) && lockHolderOf(readFileSync(lock, "utf8")) === String(process.pid)) {
      rmSync(lock, { force: true });
    }
  });

  for (const [signal, code] of [
    ["SIGHUP", 129],
    ["SIGINT", 130],
    ["SIGTERM", 143],
  ]) {
    process.on(signal, () => process.exit(code));
  }
};

/** Runs a step whose output is the person's to read, and answers whether it passed. */
const step = (command, args, environment = {}) => {
  say([command, ...args].join(" "));

  return (
    spawnSync(command, args, {
      cwd: ROOT,
      env: { ...process.env, ...environment },
      stdio: ["ignore", "inherit", "inherit"],
    }).status === 0
  );
};

/**
 * Proves the tarballs before anything is tagged: a clean install, the build on this Node, the tree
 * as committed after it, and a dry pack of each package.
 */
const build = ({ packages, version }) => {
  const failed = (label) =>
    refuse(
      [
        [
          `\`${label}\` failed (it said why above), and nothing is tagged or published yet.`,
          "",
          "  Fix: fix what it reported in a commit of its own, push it, then re-run once CI passed.",
        ].join("\n"),
      ],
      version,
    );

  if (!step("npm", ["ci"])) {
    failed("npm ci");
  }

  // Nothing is answered from the task cache: the tarballs are built here, by the Node `mise.toml`
  // pins, from what is on the disk now.
  if (!step("npm", ["run", "build"], { GATE_CACHE: "off" })) {
    failed("npm run build");
  }

  const changed = git("status", "--porcelain", "--untracked-files=normal")
    .split("\n")
    .filter((line) => line.trim() !== "");

  if (changed.length > 0) {
    refuse(
      [
        [
          "The build changed the working tree, so a tarball would hold bytes no commit holds.",
          "Nothing is tagged or published yet.",
          "",
          ...changed.map((line) => `    ${line}`),
          "",
          "  Fix: make the build leave the tree as committed, in a commit of its own, push it, then",
          "       re-run once CI passed.",
        ].join("\n"),
      ],
      version,
    );
  }

  for (const { dir } of packages) {
    if (!step("npm", ["pack", "--dry-run", "-w", dir])) {
      failed(`npm pack --dry-run -w ${dir}`);
    }
  }
};

/** Makes each tag of the release on `head` that this clone lacks, its notes kept verbatim. */
const makeTags = ({ head, packages, version }) => {
  for (const pkg of packages) {
    const tag = tagOf({ name: pkg.name, version });

    if (localTagOf(tag)?.commit === head) {
      say(`${tag} is tagged here already, on this commit.`);
      continue;
    }

    try {
      execFileSync("git", ["tag", "--annotate", "--cleanup=verbatim", "--file=-", tag, head], {
        cwd: ROOT,
        input: tagMessageOf({ notes: notesOf(pkg.changelog ?? "", version), tag }),
        stdio: ["pipe", "ignore", "pipe"],
      });
    } catch (error) {
      refuse(
        [
          [
            `Tagging ${tag} failed: ${failureOf(error)}`,
            "Nothing is pushed or published yet, and the tags made here before it are kept.",
            "",
            "  Fix: fix what git reported, then re-run.",
          ].join("\n"),
        ],
        version,
      );
    }

    say(`Tagged ${tag} on ${shortOf(head)}.`);
  }
};

/** Pushes the tags of the release the remote lacks, in one push. */
const pushTags = ({ remote, tags, version }) => {
  let listed;

  try {
    listed = listedTagsOf(git("ls-remote", remote, ...lsRemotePatternsOf(tags)));
  } catch (error) {
    refuse(
      [
        [
          `Asking \`${remote}\` which of the release's tags it holds failed: ${failureOf(error)}`,
          "The tags are made here, and nothing is pushed or published yet.",
          "",
          "  Fix: once it answers, re-run: the release pushes them and goes on.",
        ].join("\n"),
      ],
      version,
    );
  }

  const missing = tags.filter((tag) => !listed.has(tag));

  if (missing.length === 0) {
    say(`${remote} holds every tag already.`);
    return;
  }

  say(`pushing to ${remote}: ${missing.join(" ")}`);

  if (
    spawnSync("git", pushArgumentsOf(remote, missing), { cwd: ROOT, stdio: "inherit" }).status !== 0
  ) {
    refuse(
      [
        [
          `Pushing the release's tags to \`${remote}\` failed (git said why above). They are made here,`,
          "and nothing is published yet.",
          "",
          "  Fix: once the remote takes the push, re-run: the release pushes the tags it lacks and goes",
          "       on. The push alone is:",
          "",
          `    git ${pushArgumentsOf(remote, missing).join(" ")}`,
        ].join("\n"),
      ],
      version,
    );
  }
};

/**
 * publishWaitOf answers how long the registry is waited for after a publish, as a number of
 * seconds, and how its asks run: the whole wait (`waitSeconds`) where npm accepted it, and no more
 * than {@link FAILED_PUBLISH_WAIT_SECONDS} where npm failed (`accepted` false), asking every
 * `pollSeconds` either way.
 */
export const publishWaitOf = ({ accepted, pollSeconds, waitSeconds }) => {
  const seconds = accepted ? waitSeconds : Math.min(waitSeconds, FAILED_PUBLISH_WAIT_SECONDS);

  return { seconds, ...waitOf(seconds, pollSeconds) };
};

/**
 * How long the registry is waited for, as a number of seconds, and how its asks run: after a
 * publish npm `accepted` or failed, as {@link publishWaitOf} answers it, and for `latest` with
 * `accepted` true.
 */
const registryWait = ({ accepted = true } = {}) =>
  publishWaitOf({
    accepted,
    pollSeconds: secondsOf(REGISTRY_POLL_VARIABLE, REGISTRY_POLL_SECONDS),
    waitSeconds: secondsOf(REGISTRY_WAIT_VARIABLE, REGISTRY_WAIT_SECONDS),
  });

/**
 * What the registry serves of package `name` at `version`: what {@link servedOf} reads of
 * `npm view`, read past npm's cache, and where it lists the version, the status its tarball
 * answers a request with (`tarballStatus`), or why the request failed (`tarballFailure`).
 */
const servingOf = async ({ name, version }) => {
  const state = servedOf(
    spawnSync(
      "npm",
      ["view", `${name}@${version}`, "version", "dist.tarball", "--json", "--prefer-online"],
      { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
    ),
    version,
  );

  if (!state.listed || state.tarball === undefined) {
    return state;
  }

  try {
    const answer = await fetch(state.tarball, {
      method: "HEAD",
      redirect: "follow",
      signal: AbortSignal.timeout(30_000),
    });

    return { ...state, tarballStatus: answer.status };
  } catch (error) {
    return { ...state, tarballFailure: error.cause?.message ?? error.message };
  }
};

/** Whether what {@link servingOf} read is a version the registry serves. */
const isServed = (state) => state.listed && state.tarballStatus === 200;

/** Why the registry does not serve `version` yet, as a wait says it, from what it read last. */
const unservedOf = (state, version) => {
  if (!state.listed) {
    return state.failure === undefined
      ? `it does not list ${version}`
      : `asking it failed: ${state.failure}`;
  }

  if (state.tarball === undefined) {
    return "it names no tarball for it";
  }

  return state.tarballStatus === undefined
    ? `its tarball cannot be fetched: ${state.tarballFailure}`
    : `its tarball answers ${state.tarballStatus}`;
};

/**
 * Publishes one package, then waits until the registry serves it. npm runs on the standard
 * streams {@link publishStdioOf} gives it, so whatever npm asks for, it asks the person; whether
 * the package is out is read from the registry and never from what npm printed, which the person
 * reads as npm writes it.
 */
const publishOne = async ({ pkg, remote, version }) => {
  const tag = tagOf({ name: pkg.name, version });

  say(`npm publish -w ${pkg.dir} --access public`);

  const accepted =
    spawnSync("npm", ["publish", "-w", pkg.dir, "--access", "public"], {
      cwd: ROOT,
      stdio: publishStdioOf({ stdin: process.stdin.isTTY, stdout: process.stdout.isTTY }),
    }).status === 0;
  const { attempts, intervalMs, seconds } = registryWait({ accepted });

  if (!accepted) {
    say(
      `npm failed to publish ${tag}: its message is above. The run waits up to ${durationOf(seconds)} only in case an earlier publish of it is still being processed.`,
    );
  }

  const last = await untilSettled({
    ask: () => servingOf({ name: pkg.name, version }),
    attempts,
    intervalMs,
    onWait: ({ answer, attempt }) =>
      say(
        `the registry does not serve ${tag} yet: ${unservedOf(answer, version)} (ask ${attempt} of ${attempts}).`,
      ),
    settled: isServed,
    sleep,
  });

  if (!isServed(last)) {
    refuse(
      [servedRefusal({ accepted, last, pkg, remote, version, waited: durationOf(seconds) })],
      version,
    );
  }

  say(
    accepted
      ? `Published ${tag}.`
      : `npm failed, and the registry serves ${tag}: an earlier publish of it landed.`,
  );
};

/**
 * Publishes each package the registry lacks, in dependency order, saying once, before the first,
 * how one approval of npm's covers them all.
 */
const publish = async ({ packages, remote, version }) => {
  let told = false;

  for (const pkg of packages) {
    const state = registryStateOf(pkg.name);

    if (state.failure !== undefined) {
      refuse(
        [
          [
            `Asking the registry about ${pkg.name} failed: ${state.failure}`,
            `The tags are on \`${remote}\`, and the packages before it in dependency order are on the`,
            "registry.",
            "",
            "  Fix: once the registry answers, re-run: the release publishes what it lacks and goes on.",
          ].join("\n"),
        ],
        version,
      );
    }

    if (state.versions.includes(version)) {
      say(`${tagOf({ name: pkg.name, version })} is on the registry already.`);
      continue;
    }

    if (!told) {
      // npm's own words for the option, from the page it opens for its approval.
      say(
        "where npm asks you to approve a publish in the browser, tick its option to skip two-factor authentication for the next 5 minutes: that one approval then covers every package.",
      );
      told = true;
    }

    await publishOne({ pkg, remote, version });
  }
};

/** Waits until the registry serves `version` as `latest` of every package. */
const awaitLatest = async ({ packages, version }) => {
  const { attempts, intervalMs } = registryWait();
  const astray = await untilSettled({
    ask: () =>
      packages
        .map((pkg) => ({ pkg, state: registryStateOf(pkg.name) }))
        .filter(({ state }) => state.latest !== version),
    attempts,
    intervalMs,
    onWait: ({ answer, attempt }) =>
      say(
        `the registry does not serve ${version} as \`latest\` of ${answer.map(({ pkg }) => pkg.name).join(", ")} yet (ask ${attempt} of ${attempts}).`,
      ),
    settled: (left) => left.length === 0,
    sleep,
  });

  if (astray.length > 0) {
    refuse([latestRefusal({ astray, version })], version);
  }

  say(`the registry serves ${version} as \`latest\` of every package.`);
};

/**
 * The end of the log of the failed job's last attempt of a run {@link waitForMirrorRuns} stopped
 * on, as {@link mirrorRunRefusal} quotes it, or `undefined` where no job failed with an attempt.
 */
const failedLogOf = (result) => {
  const attempt = result.state === "stopped" ? failedAttemptOf(result.workflow) : undefined;

  if (attempt === undefined) {
    return undefined;
  }

  const read = depot(["ci", "logs", attempt]);
  const failure = depotFailureOf(read, "read the log");

  return failure === undefined
    ? { attempt, lines: read.stdout.trimEnd().split("\n").slice(-LOG_LINES) }
    : { attempt, failure };
};

/**
 * Waits until mirror.yml has put every tag on the mirror, as {@link waitForMirrorRuns} reads its
 * runs of `head` on Depot; where depot's answer cannot be read, it says so and waits until the
 * mirror lists every tag at the object made here instead.
 */
const awaitMirror = async ({ head, mirror, remote, tags, version }) => {
  const seconds = secondsOf(MIRROR_WAIT_VARIABLE, 600);
  const waited = durationOf(seconds);
  const { attempts, intervalMs } = waitOf(seconds, secondsOf(MIRROR_POLL_VARIABLE, 15));
  const made = new Map(tags.map((tag) => [tag, localTagOf(tag)?.object]));

  say(
    `waiting up to ${waited} for ${MIRROR_WORKFLOW} on Depot to push the tags from ${remote} to the mirror, ${mirror}.`,
  );

  const result = await waitForMirrorRuns({
    attempts,
    intervalMs,
    listMirror: (wanted) => mirrorListingOf(mirror, wanted),
    listRuns: () => {
      const listed = runListOf(head);
      const failure = depotFailureOf(listed, "list the runs");

      if (failure !== undefined) {
        return { unreadable: failure };
      }

      const runs = runsOf(listed.stdout);

      return runs === undefined ? { unreadable: "depot printed no list of runs" } : { runs };
    },
    made,
    onWait: ({ attempt, pending }) =>
      say(
        `waiting for ${MIRROR_WORKFLOW} on Depot: ${pending.map(({ tag, why }) => `${tag} (${why})`).join(", ")} (ask ${attempt} of ${attempts}).`,
      ),
    sleep,
    statusOf: (id) => {
      const read = depot(["ci", "status", id, "--output", "json"]);
      const failure = depotFailureOf(read, `read run ${id}`);

      return failure === undefined
        ? workflowOf(read.stdout, MIRROR_WORKFLOW)
        : { unreadable: true, why: failure };
    },
    tags,
  });

  if (result.state === "fallback") {
    process.stderr.write(
      `release: warning: ${result.why}, so ${MIRROR_WORKFLOW}'s run cannot be read: waiting for the mirror to list the tags instead.\n`,
    );

    const left = Math.max(1, attempts - result.attempt + 1);
    const found = await waitForMirror({
      ask: () => mirrorListingOf(mirror, tags),
      attempts: left,
      intervalMs,
      made,
      onWait: ({ attempt, missing }) =>
        say(`the mirror does not list ${missing.join(", ")} yet (ask ${attempt} of ${left}).`),
      sleep,
      tags,
    });
    const unmirrored = mirrorRefusal({ ...found, mirror, remote, waited });

    if (unmirrored !== null) {
      refuse([unmirrored], version);
    }

    say("the mirror lists every tag of the release.");
    return;
  }

  const unmirrored = mirrorRunRefusal({
    log: failedLogOf(result),
    mirror,
    remote,
    result,
    waited,
  });

  if (unmirrored !== null) {
    refuse([unmirrored], version);
  }

  const unverified = mirrorUnverifiedWarning({ mirror, unverified: result.unverified });

  if (unverified !== null) {
    process.stderr.write(`release: warning: ${unverified}\n`);
    say("the mirror lists every tag of the release.");
    return;
  }

  say(`the mirror lists every tag of the release: ${MIRROR_WORKFLOW} finished on Depot.`);
};

if (isDirectRun(import.meta.url)) {
  const options = optionsOf(process.argv.slice(2));

  if (options.help) {
    process.stdout.write(USAGE);
    process.exit(0);
  }

  if (options.refusal !== undefined) {
    refuse([options.refusal], options.version);
  }

  if (options.credentials) {
    await credentials();
  }

  const { version } = options;
  const agent = options.check ? null : agentRefusal(process.env);

  if (agent !== null) {
    refuse([agent], version);
  }

  const read = readRun(version);
  const refusals = refusalsOf(read);

  if (refusals.length > 0) {
    refuse(refusals, version);
  }

  process.stdout.write(`\n${planOf(read).join("\n")}\n\n`);

  if (options.check) {
    say("every check passed: nothing was built, tagged, pushed or published.");
    process.exit(0);
  }

  if (!options.yes) {
    await confirm(version);
  }

  takeLock(version);

  const tags = read.packages.map(({ name }) => tagOf({ name, version }));

  if (
    read.packages.some((pkg) => !(read.registry.get(pkg.name)?.versions ?? []).includes(version))
  ) {
    build(read);
  } else {
    say(`nothing to build: the registry holds every package at ${version}.`);
  }

  makeTags(read);
  pushTags({ remote: read.remote, tags, version });
  await publish(read);
  await awaitLatest(read);
  await awaitMirror({ head: read.head, mirror: read.mirror, remote: read.remote, tags, version });
  say(
    `the @${ORGANISATION}/* packages are released at ${version}: on npm (https://www.npmjs.com/org/${ORGANISATION}), and tagged on ${read.remote} and on the mirror, ${read.mirror}/releases.`,
  );
  // A connection a request for a tarball left open would hold the run a few seconds more.
  process.exit(0);
}
