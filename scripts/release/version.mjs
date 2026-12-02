#!/usr/bin/env node
/**
 * `mise run version <X.Y.Z>`: writes a release of the `@mountaya/*` packages into the files, and
 * nothing else. An agent may run it. A person reviews what it wrote, commits it as
 * `version: Release vX.Y.Z` and pushes `main`, and once CI passed on that commit runs
 * `mise run release <X.Y.Z>` (`scripts/release/release.mjs`), which tags it.
 *
 * The pending changesets decide the bump (`.changeset/README.md`). Where one is pending, the run
 * first asks changesets which version they lead to (`changeset status`), and refuses before
 * writing anything where that is not <X.Y.Z>: `changeset version` deletes each changeset it
 * folds in, so a bump written and then undone by hand could take changesets nobody committed with
 * it. Otherwise it runs `npm run version`, which is `changeset version`: every package of the
 * `fixed` group bumped together, the exact `@mountaya/*` pins rewritten, and each changeset
 * written into the CHANGELOG.md of every package of the group, a package with no changeset of its
 * own noted with the dependencies it moved.
 *
 * Then, pending or not, it refuses unless every package carries exactly <X.Y.Z>, and puts each
 * package's notes where the release reads them, as {@link datedChangelogOf} does: changesets
 * writes its section under a `## <X.Y.Z>` heading at the top of a changelog that opens on Keep a
 * Changelog's `## [Unreleased]`, since it reads no bracketed heading as a version, and the run
 * moves it, with whatever was written by hand under `## [Unreleased]`, into
 * `## [<X.Y.Z>] - <today>` right below `## [Unreleased]`. It refuses a CHANGELOG.md that still
 * holds no notes under `## [<X.Y.Z>]`, the section the release writes into the package's tag, and
 * notes that name in backticks what no package publishes, as `changelog.test.mjs` would fail them
 * on the version commit (`changelogNames.mjs` states the rule): the person fixes the notes,
 * and runs it again.
 *
 * Last, it writes the lockfile: `changeset version` moves every manifest and every exact
 * `@mountaya/*` pin of the examples and the browser suites, and leaves `package-lock.json` naming
 * the versions before, which `npm ci` refuses on the version commit. `npm install
 * --package-lock-only` writes the lockfile alone, with no install script run and nothing asked of
 * the registry's audit, on the npm `mise.toml` pins, which `mise run version` puts first on the
 * PATH as it does for every npm command here. Run again, it finds the dated sections and a written
 * lockfile, and changes nothing.
 *
 * It runs no git command that writes, and none of the release's checks of the remotes, CI or the
 * registry: those are the release's, on the commit it tags.
 */

import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { isDirectRun } from "../lib/directRun.mjs";
import { familySurfaceOf, unpublishedNamesOf } from "./changelogNames.mjs";
import {
  isReleaseVersion,
  notesOf,
  notesRefusal,
  packagesIn,
  pendingChangesetsOf,
} from "./release.mjs";

const ROOT = join(import.meta.dirname, "..", "..");

/** The npm command that writes the lockfile for the versions the manifests carry, and nothing else. */
const LOCKFILE_UPDATE = [
  "install",
  "--package-lock-only",
  "--ignore-scripts",
  "--no-audit",
  "--no-fund",
];

/**
 * plannedRefusal answers the refusal of a bump the pending changesets plan to another version
 * than `version`, before anything is written, or `null` where they lead every package to it.
 * `packages` are the packages on disk, and `releases` the plan `changeset status --output` writes:
 * each package it bumps, with the version it leads to (`newVersion`). A package the plan leaves
 * out keeps its version.
 */
export const plannedRefusal = ({ packages, releases, version }) => {
  const planned = packages.map((pkg) => ({
    pkg,
    to: releases.find(({ name }) => name === pkg.name)?.newVersion ?? pkg.version,
  }));
  const astray = planned.filter(({ to }) => to !== version);

  if (astray.length === 0) {
    return null;
  }

  return [
    `The changesets say ${[...new Set(astray.map(({ to }) => to))].join(", ")}, the release says ${version}: nothing was written.`,
    "",
    ...astray.map(({ pkg, to }) => `    ${pkg.name}: ${pkg.version} to ${to}`),
    "",
    `  Fix: give the pending changesets (\`.changeset/*.md\`) the bump that leads to ${version}, or`,
    "       release the version they lead to, then run `mise run version` again.",
  ].join("\n");
};

/**
 * carriedRefusal answers the refusal of packages that do not carry `version` once the bump is
 * written (or where nothing was pending), or `null` where every package carries it. `pending`
 * says whether changesets were pending when the run started.
 */
export const carriedRefusal = ({ packages, pending, version }) => {
  const astray = packages.filter((pkg) => pkg.version !== version);

  if (packages.length === 0) {
    return [
      "No manifest under `packages/` publishes a package, so there is no version to write.",
      "",
      "  Fix: run it from a checkout of this repository.",
    ].join("\n");
  }

  if (astray.length === 0) {
    return null;
  }

  return [
    `The changesets say ${[...new Set(astray.map((pkg) => pkg.version))].join(", ")}, the release says ${version}.`,
    "",
    ...astray.map((pkg) => `    ${pkg.name}: ${pkg.version ?? "no version"}`),
    "",
    ...(pending
      ? [
          "  Fix: the bump is written: review it, and where the version is not the one you mean,",
          "       restore the files it changed, give the changesets the bump you mean, then run",
          `       \`mise run version ${version}\` again.`,
        ]
      : [
          `  Fix: nothing is pending: add a changeset (\`npm run changeset\`) whose bump leads every`,
          `       package to ${version}, then run \`mise run version ${version}\` again.`,
        ]),
  ].join("\n");
};

/**
 * unpublishedRefusal answers the refusal of notes for `version` that name in backticks what no
 * package publishes, or `null` where none does. `unpublished` holds each CHANGELOG.md's directory
 * beside the names its notes write, as {@link unpublishedNamesOf} reads them.
 */
export const unpublishedRefusal = ({ unpublished, version }) => {
  const naming = unpublished.filter(({ names }) => names.length > 0);

  if (naming.length === 0) {
    return null;
  }

  return [
    `The notes of ${version} name, in backticks as an export is named, what no package publishes:`,
    "",
    ...naming.map(
      ({ dir, names }) =>
        `    ${dir}/CHANGELOG.md: ${names.map((name) => `\`${name}\``).join(", ")}`,
    ),
    "",
    "  Fix: in each CHANGELOG.md, name the export each one means, or write a word that is no",
    "       export out of backticks. A platform's or a third party's name a note has to write goes",
    "       in NOT_AN_EXPORT (`scripts/release/changelogNames.mjs`). Then run",
    `       \`mise run version ${version}\` again.`,
  ].join("\n");
};

/** The heading of Keep a Changelog's section for what no release holds yet. */
const UNRELEASED = /^## \[Unreleased\]\s*$/;

/**
 * Whether a line carries on the section `changeset version` writes: a blank line, a `###` heading
 * (`### Minor Changes`), a list item, or a line indented under one, which is how changesets
 * writes a note's second paragraph and a dependency it moved. The changelog's own prose that
 * follows the section is none of these, and ends it.
 */
const carriesChangesets = (line) =>
  line.trim() === "" || /^#{3,}\s/.test(line) || /^[-*]\s/.test(line) || /^\s+\S/.test(line);

/** `lines` without the blank lines at either end. */
const trimmedOf = (lines) => {
  let first = 0;
  let last = lines.length;

  while (first < last && lines[first]?.trim() === "") {
    first += 1;
  }

  while (last > first && lines[last - 1]?.trim() === "") {
    last -= 1;
  }

  return lines.slice(first, last);
};

/**
 * datedChangelogOf answers `changelog` with its notes for `version` where the release reads them:
 * under `## [<version>] - <date>`, right below `## [Unreleased]`, which is left empty.
 *
 * The notes are the section `changeset version` wrote under `## <version>`, taken out of where it
 * wrote it, then what was written by hand under `## [Unreleased]`. A changelog that holds the
 * section for `version` already is answered as it is, but for a section changesets wrote beside
 * it, whose notes join its end; so is one with no notes to move. A changelog with no
 * `## [Unreleased]` gains one, with the dated section below it, above its first released section.
 */
export const datedChangelogOf = ({ changelog, date, version }) => {
  const lines = changelog.split("\n");
  const start = lines.findIndex((line) => line.trim() === `## ${version}`);
  let end = start + 1;

  if (start !== -1) {
    while (end < lines.length && carriesChangesets(lines[end] ?? "")) {
      end += 1;
    }
  }

  const written = start === -1 ? [] : trimmedOf(lines.slice(start + 1, end));
  const rest = start === -1 ? lines : [...lines.slice(0, start), ...lines.slice(end)];
  const endOf = (from) => {
    const next = rest.findIndex((line, index) => index > from && line.startsWith("## "));

    return next === -1 ? rest.length : next;
  };
  const dated = rest.findIndex(
    (line) => line === `## [${version}]` || line.startsWith(`## [${version}] `),
  );

  if (dated !== -1) {
    if (written.length === 0) {
      return rest.join("\n");
    }

    const close = endOf(dated);
    const kept = trimmedOf(rest.slice(dated + 1, close));

    return [
      ...rest.slice(0, dated + 1),
      "",
      ...kept,
      ...(kept.length > 0 ? [""] : []),
      ...written,
      "",
      ...rest.slice(close),
    ].join("\n");
  }

  const unreleased = rest.findIndex((line) => UNRELEASED.test(line));
  const close = unreleased === -1 ? -1 : endOf(unreleased);
  const handWritten = unreleased === -1 ? [] : trimmedOf(rest.slice(unreleased + 1, close));
  const notes = [
    ...written,
    ...(written.length > 0 && handWritten.length > 0 ? [""] : []),
    ...handWritten,
  ];

  if (notes.length === 0) {
    return start === -1 ? changelog : rest.join("\n");
  }

  const section = ["", `## [${version}] - ${date}`, "", ...notes, ""];

  if (unreleased !== -1) {
    return [...rest.slice(0, unreleased + 1), ...section, ...rest.slice(close)].join("\n");
  }

  const released = rest.findIndex((line) => line.startsWith("## ["));
  const at = released === -1 ? rest.length : released;

  return [
    ...trimmedOf(rest.slice(0, at)),
    "",
    "## [Unreleased]",
    ...section,
    ...rest.slice(at),
  ].join("\n");
};

/** Ends the run on `refusals`, each with its fix, and exits 1. */
const refuse = (refusals) => {
  process.stderr.write(`\nversion: refusing.\n\n${refusals.join("\n\n")}\n\n`);
  process.exit(1);
};

/** The entries of `.changeset` that are pending changesets. */
const pendingNow = () =>
  pendingChangesetsOf(
    existsSync(join(ROOT, ".changeset")) ? readdirSync(join(ROOT, ".changeset")) : [],
  );

/** The bump the pending changesets plan, as `changeset status --output` writes it. */
const plannedReleases = () => {
  // The plan is written outside the tree, so the run leaves nothing behind that git would show.
  const scratch = mkdtempSync(join(tmpdir(), "mountaya-version-"));
  const plan = join(scratch, "plan.json");
  const status = spawnSync("npm", ["run", "changeset", "--", "status", "--output", plan], {
    cwd: ROOT,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
  const written = existsSync(plan) ? readFileSync(plan, "utf8") : undefined;

  rmSync(scratch, { force: true, recursive: true });

  if (status.status !== 0 || written === undefined) {
    refuse([
      [
        "Asking changesets which version the pending changesets lead to failed:",
        "",
        ...`${status.stderr}${status.stdout}`
          .trim()
          .split("\n")
          .map((line) => `    ${line}`),
        "",
        "  Fix: fix what changesets reported, then run `mise run version` again.",
      ].join("\n"),
    ]);
  }

  return JSON.parse(written).releases ?? [];
};

if (isDirectRun(import.meta.url)) {
  const args = process.argv.slice(2);
  const [version] = args;

  if (args.length !== 1 || !isReleaseVersion(version)) {
    refuse([
      [
        `\`mise run version\` takes one release version, MAJOR.MINOR.PATCH, each a number with no`,
        `leading zero, and was given ${args.length === 0 ? "none" : args.map((arg) => `\`${arg}\``).join(" ")}.`,
        "",
        "  Fix: run it with the version the release is, such as `mise run version 0.2.0`.",
      ].join("\n"),
    ]);
  }

  const pending = pendingNow();

  if (pending.length > 0) {
    const planned = plannedRefusal({
      packages: packagesIn(ROOT),
      releases: plannedReleases(),
      version,
    });

    if (planned !== null) {
      refuse([planned]);
    }

    process.stdout.write(`version: writing ${version} from ${pending.length} changeset(s).\n`);

    if (spawnSync("npm", ["run", "version"], { cwd: ROOT, stdio: "inherit" }).status !== 0) {
      refuse([
        [
          "`npm run version` failed (it said why above).",
          "",
          "  Fix: fix what it reported, restore what it wrote, then run `mise run version` again.",
        ].join("\n"),
      ]);
    }
  }

  const carried = carriedRefusal({
    packages: packagesIn(ROOT),
    pending: pending.length > 0,
    version,
  });

  // The notes move only into the release the packages carry: a run refused here moves nothing.
  if (carried !== null) {
    refuse([carried]);
  }

  const date = new Date().toISOString().slice(0, 10);

  for (const { changelog, dir } of packagesIn(ROOT)) {
    if (changelog !== undefined) {
      const dated = datedChangelogOf({ changelog, date, version });

      if (dated !== changelog) {
        writeFileSync(join(ROOT, dir, "CHANGELOG.md"), dated);
        process.stdout.write(
          `version: ${dir}/CHANGELOG.md notes ${version} under its own section.\n`,
        );
      }
    }
  }

  const unnoted = notesRefusal({ packages: packagesIn(ROOT), version }, [
    `  Fix: write each package's notes for ${version} under \`## [Unreleased]\` (or a changeset),`,
    `       then run \`mise run version ${version}\` again, which moves them under \`## [${version}] - <date>\`.`,
  ]);

  if (unnoted !== null) {
    refuse([unnoted]);
  }

  const surface = familySurfaceOf(ROOT);
  const unpublished = unpublishedRefusal({
    unpublished: packagesIn(ROOT).map(({ changelog, dir }) => ({
      dir,
      names: unpublishedNamesOf({ surface, text: notesOf(changelog ?? "", version) }),
    })),
    version,
  });

  if (unpublished !== null) {
    refuse([unpublished]);
  }

  process.stdout.write(`version: npm ${LOCKFILE_UPDATE.join(" ")}\n`);

  if (spawnSync("npm", LOCKFILE_UPDATE, { cwd: ROOT, stdio: "inherit" }).status !== 0) {
    refuse([
      [
        `\`npm ${LOCKFILE_UPDATE.join(" ")}\` failed (npm said why above), so package-lock.json`,
        "may still name the versions before the bump, which `npm ci` refuses.",
        "",
        `  Fix: fix what npm reported, then run \`mise run version ${version}\` again: the bump and the`,
        "       notes are written, and it writes the lockfile alone.",
      ].join("\n"),
    ]);
  }

  process.stdout.write(
    [
      `version: every package carries ${version}, and each CHANGELOG.md holds its notes under \`## [${version}]\`.`,
      `Next: review the diff, commit it as \`version: Release v${version}\`, push \`main\`, and once CI`,
      `passed on that commit, run \`mise run release ${version}\`.`,
      "",
    ].join("\n"),
  );
}
