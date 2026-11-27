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
 * changelogs (`scripts/version.mjs`), a person commits them as `version: Release vX.Y.Z` and
 * pushes `main`, and CI runs the whole gate on that commit, the browser suites included. The
 * release then tags that exact commit, pushes the tags, publishes what the registry lacks and
 * waits for the mirror. It makes no commit, pushes no branch and runs no gate: CI finished green
 * on the commit is the proof, so the gate's minutes are not spent twice, and no gate reinstalls
 * this tree while a sibling's gate reads it.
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
 *    run asked about is the latest a push of a branch started, since a tag pushed onto the commit
 *    and a run of the gate on uncommitted work are listed on the same commit and say nothing of
 *    the gate on it.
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
 * 2. Where something is left to publish: `npm ci`, the build on this Node with turbo's cache left
 *    unread, a check that the build left the tree as committed, and `npm pack --dry-run` of each
 *    package, so a tarball that cannot be made stops the run before anything is tagged.
 * 3. It makes each tag on this commit, annotated and kept verbatim (`--cleanup=verbatim`, without
 *    which git drops every line of the notes that opens with `#`): the tag's name on the first
 *    line, then the package's CHANGELOG.md section for the version. The mirror makes a GitHub
 *    Release of every release tag, named as the tag is and noted with its message past the first
 *    line.
 * 4. It pushes the tags `origin` lacks in one plain push: Entire refuses `--atomic`.
 * 5. It publishes each package the registry lacks, in dependency order, with `npm publish`, the
 *    registry read with `--prefer-online` before each one. A publish the registry answers with
 *    "cannot publish over the previously published versions" landed before the registry said so,
 *    and is taken as done. Where npm asks for a one-time code, the run asks for it with the input
 *    hidden (one line of standard input where no terminal is attached) and publishes again,
 *    handing npm the code in its environment and never on a command line. It then waits until
 *    the registry serves <X.Y.Z> as `latest` of every package.
 * 6. It waits until the mirror, https://github.com/mountaya/sdk-typescript, lists every tag at the
 *    object made here: mirror.yml pushes them there from `origin`, and nothing else writes there.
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
 * `RELEASE_REGISTRY_POLL_SECONDS` the same for the registry's `latest` (60 and 5). The shell
 * releases of the other Mountaya repositories read the first four as well.
 */

import { execFileSync, spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { setTimeout as sleep } from "node:timers/promises";

import { nodePinOf } from "./ci.mjs";
import { isDirectRun } from "./lib/directRun.mjs";

const ROOT = join(import.meta.dirname, "..");

/** The public, read-only mirror on GitHub, which mirror.yml pushes every release tag to. */
export const MIRROR = "https://github.com/mountaya/sdk-typescript";

/** This repository as Depot names it, for the CI runs of a commit. */
const RELEASE_KEY = "et/mountaya/sdk-typescript";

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

/**
 * ciRunOf answers the CI run that stands for a commit, from what `depot ci run list --output json`
 * printed of its runs, the newest first: the newest a push of a branch started, as its `status`
 * and its `id`. Depot lists one run per push on the commit, and two kinds of run there say nothing
 * of whether the gate passed on it: a tag pushed onto the commit is a push of its own (mirror.yml's,
 * on the tag's ref), and `depot ci run --workflow` runs the gate on uncommitted work beside the
 * commit (an `api` run). `status` is `none` where no run of a push of a branch is listed and
 * `unknown` where the output is no list, `why` then saying so.
 */
export const ciRunOf = (output) => {
  let runs;

  try {
    runs = JSON.parse(output);
  } catch {
    return { status: "unknown", why: "depot printed no list of runs" };
  }

  if (!Array.isArray(runs)) {
    return { status: "unknown", why: "depot printed no list of runs" };
  }

  const run = runs.find(
    (listed) => listed?.trigger === "push" && String(listed?.ref ?? "").startsWith("refs/heads/"),
  );

  return run === undefined
    ? { status: "none" }
    : { id: String(run.run_id ?? ""), status: String(run.status ?? "unknown") };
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

/** isOtpChallenge answers whether npm's output asks for a one-time code: its EOTP refusal. */
export const isOtpChallenge = (output) =>
  /\bEOTP\b/.test(output) || /\bone-time password\b/i.test(output);

/**
 * isPublishConflict answers whether npm's output refuses a publish because the registry holds the
 * version already: a publish that landed before a read of the registry said so.
 */
export const isPublishConflict = (output) =>
  /\bEPUBLISHCONFLICT\b/.test(output) ||
  /cannot publish over (?:the )?previously published versions?/i.test(output);

/**
 * waitOf answers how a wait of `waitSeconds` that asks every `pollSeconds` runs: how many asks, and
 * how far apart in milliseconds. A wait of nothing, or one that never sleeps, asks once.
 */
export const waitOf = (waitSeconds, pollSeconds) => ({
  attempts: pollSeconds > 0 ? Math.max(1, Math.ceil(waitSeconds / pollSeconds)) : 1,
  intervalMs: pollSeconds * 1000,
});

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
        `  Fix: read it (\`depot ci logs ${ci.id}\`), fix what it reports in a commit of its own, push`,
        "       it, then re-run once CI passed.",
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
        ]
      : [`  4. Nothing to publish: the registry holds every package at ${version}.`]),
    `     Then a wait until the registry serves ${version} as \`latest\` of every package.`,
    `  5. A wait of up to ${durationOf(mirrorSeconds)} until the mirror, ${mirror}, lists every tag:`,
    `     mirror.yml pushes them there from ${remote} and makes each one's GitHub Release.`,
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
export const waitForMirror = async ({
  ask,
  attempts,
  intervalMs,
  made,
  onWait = () => {},
  sleep: wait,
  tags,
}) => {
  for (let attempt = 1; ; attempt += 1) {
    let listed = new Map();
    let failure;

    try {
      listed = listedTagsOf(await ask());
    } catch (error) {
      failure = failureOf(error);
    }

    const missing = tags.filter((tag) => !listed.has(tag));
    const astray = tags
      .filter((tag) => listed.has(tag) && listed.get(tag).object !== made.get(tag))
      .map((tag) => ({ listed: listed.get(tag).object, made: made.get(tag), tag }));

    if (missing.length === 0 || astray.length > 0 || attempt >= attempts) {
      return { astray, failure, missing };
    }

    onWait({ attempt, missing });
    await wait(intervalMs);
  }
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
      "  Fix: only the Depot workflow mirror.yml writes to the mirror, and never by force:",
      `       \`depot ci run list --repo ${RELEASE_KEY}\` shows its runs, and \`depot ci logs <run>\``,
      "       what it pushed.",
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
    `       \`depot ci run list --repo ${RELEASE_KEY}\` shows its runs, and \`depot ci logs <run>\``,
    "       the one for these tags. Once it has run, re-run: the release finds everything done and",
    "       waits for the mirror alone.",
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

/** The whole of what `--help` prints. */
const USAGE = `Releases the @${ORGANISATION}/* packages at <X.Y.Z>: tags the pushed commit CI passed, pushes the
tags, publishes what the registry lacks and waits for the mirror. Run again, it resumes.

  mise run release <X.Y.Z> [--yes]   asks before it starts; --yes answers yes
  mise run release <X.Y.Z> --check   every check and the plan, changing nothing
  mise run release --credentials     the npm account alone, offering npm login on a terminal

The header of scripts/release.mjs says what it refuses and what it does.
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

/** The CI run that stands for `head`, as {@link ciRunOf} reads Depot's list of its runs. */
const ciOf = (head) => {
  const listed = spawnSync(
    "depot",
    [
      "ci",
      "run",
      "list",
      "--repo",
      RELEASE_KEY,
      "--sha",
      head,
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
    ],
    { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
  );

  if (listed.error?.code === "ENOENT") {
    return {
      status: "unknown",
      why: "depot is not installed (`mise.toml` pins it: `mise install`)",
    };
  }

  if (listed.status !== 0) {
    return {
      status: "unknown",
      why: `depot cannot list the CI runs: ${`${listed.stderr}${listed.stdout}`.trim().split("\n")[0]}`,
    };
  }

  return ciRunOf(listed.stdout);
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
 * The answer to `question`, typed on the terminal with nothing shown, or `undefined` where the
 * typing was given up (Ctrl-C).
 */
const hiddenAnswerTo = (question) =>
  new Promise((done) => {
    const { stdin } = process;
    let answer = "";
    const finish = (value) => {
      stdin.off("data", typed);
      stdin.setRawMode(false);
      stdin.pause();
      process.stderr.write("\n");
      done(value);
    };
    const typed = (chunk) => {
      for (const character of String(chunk)) {
        if (character === "\r" || character === "\n" || character === "\u0004") {
          finish(answer);
          return;
        }

        if (character === "\u0003") {
          finish(undefined);
          return;
        }

        answer =
          character === "\u007f" || character === "\b"
            ? answer.slice(0, -1)
            : `${answer}${character}`;
      }
    };

    process.stderr.write(question);
    stdin.setRawMode(true);
    stdin.resume();
    stdin.on("data", typed);
  });

/**
 * The lines of standard input where no terminal is attached, read whole at the first ask, so that
 * no reader of standard input stays open while npm runs.
 */
let pipedLines;

/** The next line of standard input, or `undefined` where it has ended. */
const pipedLine = () => {
  if (pipedLines === undefined) {
    try {
      pipedLines = readFileSync(0, "utf8").split("\n");
    } catch {
      pipedLines = [];
    }
  }

  return pipedLines.length > 0 && !(pipedLines.length === 1 && pipedLines[0] === "")
    ? pipedLines.shift()
    : undefined;
};

/**
 * A one-time code for npm: asked for with the input hidden on a terminal, and read as one line of
 * standard input where none is attached.
 */
const codeFor = async (tag) => {
  const question = `release: npm asks for a one-time code to publish ${tag}: `;

  if (process.stdin.isTTY) {
    return hiddenAnswerTo(question);
  }

  process.stderr.write(`${question}\n`);

  return pipedLine();
};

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

  // turbo's hash leaves the Node version out, so a cached build would replay a build of another
  // Node: the tarballs are built by the Node `mise.toml` pins, and turbo writes the result alone.
  if (!step("npm", ["run", "build"], { TURBO_CACHE: "local:w" })) {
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

/** Runs npm with its output shown as it comes and kept, and answers its status and output. */
const npmCaptured = (args, environment) =>
  new Promise((done) => {
    const child = spawn("npm", args, {
      cwd: ROOT,
      env: { ...process.env, ...environment },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let output = "";

    child.stdout.on("data", (chunk) => {
      output += chunk;
      process.stdout.write(chunk);
    });
    child.stderr.on("data", (chunk) => {
      output += chunk;
      process.stderr.write(chunk);
    });
    child.on("error", (error) => done({ output: `${output}${error.message}\n`, status: null }));
    child.on("close", (status) => done({ output, status }));
  });

/** The one-time code npm took last, tried first for the next package before another is asked for. */
let lastCode;

/** How many codes one publish asks for before it stops asking. */
const CODE_ATTEMPTS = 3;

/** Publishes one package, asking for a one-time code where npm wants one. */
const publishOne = async ({ pkg, remote, version }) => {
  const tag = tagOf({ name: pkg.name, version });
  let code = lastCode;

  // Every round past the first follows a code asked for, so the rounds count the codes.
  for (let asked = 0; ; asked += 1) {
    say(`npm publish -w ${pkg.dir} --access public`);
    // The code goes to npm in its environment, which npm reads its options from, so that it never
    // stands on a command line another process can read.
    const published = await npmCaptured(
      ["publish", "-w", pkg.dir, "--access", "public"],
      code === undefined ? {} : { npm_config_otp: code },
    );

    if (published.status === 0) {
      lastCode = code;
      say(`Published ${tag}.`);
      return;
    }

    if (isPublishConflict(published.output)) {
      say(`${tag} is on the registry already: it landed before the registry said so.`);
      return;
    }

    if (isOtpChallenge(published.output) && asked < CODE_ATTEMPTS) {
      code = (await codeFor(tag))?.trim();

      if (code === undefined || code === "") {
        refuse(
          [
            [
              `npm asks for a one-time code to publish ${tag}, and none was given.`,
              `The tags are on \`${remote}\`, and the packages before it in dependency order are on the`,
              "registry.",
              "",
              "  Fix: run the release again from a terminal, and give the code your authenticator shows:",
              "       it publishes what the registry lacks and goes on.",
            ].join("\n"),
          ],
          version,
        );
      }

      continue;
    }

    refuse(
      [
        [
          `Publishing ${tag} failed (npm said why above). The tags are on \`${remote}\`, and the`,
          "packages before it in dependency order are on the registry.",
          ...(/\bE404\b/.test(published.output)
            ? [
                "npm answers a publish it is not logged in for with 404: `npm whoami` says who it is",
                "logged in as.",
              ]
            : []),
          "",
          "  Fix: fix what npm reported, then re-run: the release publishes what the registry lacks",
          "       and goes on.",
        ].join("\n"),
      ],
      version,
    );
  }
};

/** Publishes each package the registry lacks, in dependency order. */
const publish = async ({ packages, remote, version }) => {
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

    await publishOne({ pkg, remote, version });
  }
};

/** Waits until the registry serves `version` as `latest` of every package. */
const awaitLatest = async ({ packages, version }) => {
  const { attempts, intervalMs } = waitOf(
    secondsOf(REGISTRY_WAIT_VARIABLE, 60),
    secondsOf(REGISTRY_POLL_VARIABLE, 5),
  );

  for (let attempt = 1; ; attempt += 1) {
    const astray = packages
      .map((pkg) => ({ pkg, state: registryStateOf(pkg.name) }))
      .filter(({ state }) => state.latest !== version);

    if (astray.length === 0) {
      say(`the registry serves ${version} as \`latest\` of every package.`);
      return;
    }

    if (attempt >= attempts) {
      refuse([latestRefusal({ astray, version })], version);
    }

    say(
      `the registry does not serve ${version} as \`latest\` of ${astray.map(({ pkg }) => pkg.name).join(", ")} yet (ask ${attempt} of ${attempts}).`,
    );
    await sleep(intervalMs);
  }
};

/** Waits until the mirror lists every tag at the object made here. */
const awaitMirror = async ({ mirror, remote, tags, version }) => {
  const seconds = secondsOf(MIRROR_WAIT_VARIABLE, 600);
  const { attempts, intervalMs } = waitOf(seconds, secondsOf(MIRROR_POLL_VARIABLE, 15));

  say(
    `waiting up to ${durationOf(seconds)} for the mirror, ${mirror}, to list the tags: mirror.yml pushes them there from ${remote}.`,
  );

  const found = await waitForMirror({
    ask: () => mirrorListingOf(mirror, tags),
    attempts,
    intervalMs,
    made: new Map(tags.map((tag) => [tag, localTagOf(tag)?.object])),
    onWait: ({ attempt, missing }) =>
      say(`the mirror does not list ${missing.join(", ")} yet (ask ${attempt} of ${attempts}).`),
    sleep,
    tags,
  });
  const unmirrored = mirrorRefusal({ ...found, mirror, remote, waited: durationOf(seconds) });

  if (unmirrored !== null) {
    refuse([unmirrored], version);
  }

  say("the mirror lists every tag of the release.");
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
  await awaitMirror({ mirror: read.mirror, remote: read.remote, tags, version });
  say(
    `the @${ORGANISATION}/* packages are released at ${version}: on npm (https://www.npmjs.com/org/${ORGANISATION}), and tagged on ${read.remote} and on the mirror, ${read.mirror}/releases.`,
  );
  // A reader of standard input a one-time code was taken from would hold the run open.
  process.exit(0);
}
