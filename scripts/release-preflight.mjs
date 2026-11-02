#!/usr/bin/env node
/**
 * The last gate before `changeset publish`, and the only one that can say "not yet".
 *
 * `npm run verify` answers "is this correct". This answers "is this publishable", which is a
 * different question with a different failure mode: everything below is green today and would
 * stay green through a publish that should not have happened. A publish is the one action in
 * this repository that cannot be undone (npm's unpublish window is narrow, and a consumer who
 * installed inside it has the tarball forever), so the checks here are the ones whose cost is
 * paid entirely by someone else.
 *
 * The refusals, all deliberately blunt:
 *
 * 1. The root states no licence a consumer can use: its manifest reads `UNLICENSED`, or it shows
 *    another gap {@link licenceGapOf} names, a text left as a template among them. Publishing
 *    under a placeholder is not a smaller version of publishing under the wrong licence; it is
 *    the same event. `packaging.test.mjs` keeps every package's copy of the licence identical so
 *    the terms land in one place, and this keeps a publish from going out without them.
 *
 * 2. The working tree is dirty. `changeset publish` reads the versions on disk and tags the
 *    commit it is standing on, so an uncommitted edit publishes bytes that exist on no branch,
 *    and the git tag then points at a tree that never contained them.
 *
 * 3. Changesets are still pending. `changeset version` is what consumes them into a bump and a
 *    changelog; a publish that finds them has not been versioned yet, so it would ship the new
 *    contents under the OLD version number. That succeeds (the registry rejects a duplicate
 *    version, so it publishes nothing at all), and the release reads as done while every
 *    consumer keeps resolving the version before it.
 *
 * 4. The publish runs on a Node other than the one `mise.toml` pins. The tarballs are built by the
 *    Node that runs the release, and the pin is the ceiling `npm run ci` runs the whole suite on,
 *    so a release built anywhere else ships an artifact from a runtime nothing checked.
 *
 * 5. The commit is not on `main`. A release publishes what is on `main` and nothing else, which is
 *    the branch `.changeset/config.json` names as its base. A publish from another branch tags a
 *    commit `main` may never contain, and ships a version whose changelog describes a history no
 *    one else can check out.
 *
 * 6. An install line names maplibre-gl at another version than the one the elements' worker is
 *    built from. `@mountaya/elements` publishes a MapLibre worker bundled from one release of the
 *    renderer, and compares it with the renderer a consumer resolved on every first map. So every
 *    `npm install` line a README states (the root's, each package's and each example's) names
 *    `maplibre-gl@<MAPLIBRE_WORKER_VERSION>` exactly: a bare name takes the registry's latest, and
 *    the worker goes on answering for the release it was built from. The peer range is wider, for
 *    an application that already holds a renderer; the install line is the one a reader types.
 *    Moving the pin is a deliberate step: the workspace's renderer, the worker built again, then
 *    every line.
 *
 * 7. The commit is not the one `origin`'s `main` is at, or no `origin` is configured to ask.
 *    Being on a branch called `main` says nothing about what everyone else checks out: a commit
 *    not yet pushed, or one `origin` has moved past, is tagged and published as a release whose
 *    source nobody else can fetch, or whose history someone else has already replaced.
 *
 * 8. A sibling the gate reads is not where CI tested it. CI builds this repository against the
 *    commits `siblings.lock` pins (`../ai`, `../schemas`), so a release built against anything else
 *    ships what no run checked: each sibling must be checked out beside this one, clean, untracked
 *    files included, at its pin.
 *
 * 9. The gate fails on exactly what is about to ship. Once every check above passes, the run starts
 *    `mise run ci` itself, with `CI=true`, on the floor and the ceiling, on these clean trees, and
 *    refuses if it fails. It runs last because it is minutes, and a release refused for anything else
 *    is not about to ship what it would prove. CI ran the same gate on the push; this one is run where
 *    the tarballs are built, on the Node that builds them.
 *
 * Everything else a release needs is already asserted by the gate, each of its
 * runs over a clean `npm ci` so a package the lockfile does not name cannot reach a tarball:
 * `scripts/packaging.test.mjs` owns one version across the train, the exact `@mountaya/*` peer
 * pins and the licence in each package, and `publint` owns whether the files `exports` names are
 * in the tarball. Restating any of them here would be a second copy of a rule that already has
 * one home.
 *
 * Run by `npm run release` before `changeset publish`. Exits non-zero with the fix named; there
 * is no `--force`, because the whole value is that it cannot be waved through in a hurry. A pass
 * ends with the command that pushes the tags `changeset publish` is about to create, since it
 * creates them and pushes none, and pushing is the person's.
 */

import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { nodePinOf } from "./ci.mjs";
import { isDirectRun } from "./lib/directRun.mjs";

const ROOT = join(import.meta.dirname, "..");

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

/** A commit as a refusal names it: long enough to find, short enough to read. */
const shortOf = (commit) => commit.slice(0, 12);

/**
 * originRefusal answers the refusal of a commit that is not the one `origin`'s `main` is at, or
 * `null` where it is. `origin` is the URL `origin` names (`undefined` where no remote of that name
 * is configured), `originMain` the commit its `main` is at (`""` where it holds no `main`), and
 * `originFailure` why asking it failed (`undefined` where it answered).
 */
const originRefusal = ({ head, origin, originFailure, originMain }) => {
  const stake = [
    "`changeset publish` tags the commit it stands on, so the release would name a commit",
    "nobody else can be sure to fetch.",
  ];

  if (origin === undefined) {
    return [
      "No remote named `origin` is configured, so nothing says this commit is the `main`",
      "everyone else checks out.",
      ...stake,
      "",
      "  Fix: set the remote (`git remote add origin <url>`), push `main` to it, then re-run.",
    ].join("\n");
  }

  if (originFailure !== undefined) {
    return [
      `Asking \`origin\` (${origin}) for its \`main\` failed: ${originFailure}`,
      ...stake,
      "",
      "  Fix: reach the remote, then re-run.",
    ].join("\n");
  }

  if (originMain === "") {
    return [
      `\`origin\` (${origin}) holds no \`main\`, so this commit is on no \`main\` anyone else`,
      "checks out.",
      ...stake,
      "",
      "  Fix: push `main` to it, then re-run.",
    ].join("\n");
  }

  if (originMain !== head) {
    return [
      `This commit (${shortOf(head)}) is not the one \`origin\`'s \`main\` is at (${shortOf(originMain)}).`,
      ...stake,
      "",
      "  Fix: push `main`, or check out the commit `origin` holds, then re-run.",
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
 * tagPushOf answers the command that pushes the tags `changeset publish` creates, or `null` where
 * it creates none: one `<name>@<version>` tag for each package of each `fixed` group in
 * `.changeset/config.json`, at the version its manifest carries, each written as the whole ref so
 * no name can be read as anything else. `manifests` holds the name and version of each package.
 */
export const tagPushOf = ({ config, manifests }) => {
  const versions = new Map(manifests.map(({ name, version }) => [name, version]));
  const refs = (Array.isArray(config?.fixed) ? config.fixed : [])
    .flat()
    .filter((name) => typeof name === "string" && versions.get(name) !== undefined)
    .map((name) => `refs/tags/${name}@${versions.get(name)}`);

  return refs.length === 0 ? null : `git push origin ${refs.join(" ")}`;
};

/**
 * refusalsOf answers every reason not to publish, each with its fix, from what a run read: the
 * root manifest, the text of the licence file it names (`undefined` where there is none), the
 * output of `git status --porcelain`, the entries of `.changeset`, the Node running the release
 * (`node`), the version `mise.toml` pins (`undefined` where it pins none) and the branch checked
 * out (`HEAD` where none is), the commit checked out (`head`) and what `origin` answered of its
 * `main` (`origin`, `originMain`, `originFailure`, as `originRefusal` reads them), the siblings
 * the gate reads (`siblings`, as `siblingsRefusal` reads them), every `npm install` line of the
 * READMEs as its file and its words (`installLines`), and the maplibre-gl the elements' worker is
 * built from (`workerVersion`, `undefined` where none is stated). An empty answer is a pass.
 *
 * Every refusal is collected, so one run names every reason and not the first.
 */
export const refusalsOf = ({
  branch,
  changesetEntries,
  head,
  installLines,
  licenceText,
  manifest,
  node,
  origin,
  originFailure,
  originMain,
  pinnedNode,
  siblings,
  status,
  workerVersion,
}) => {
  const refusals = [];
  const licenceGap = licenceGapOf({ licenceText, manifest });

  if (licenceGap !== null) {
    refusals.push(
      [
        `The licence is not ready to publish under: ${licenceGap}.`,
        "Publishing now ships every package without terms a consumer can embed under: each one",
        "copies the manifest's `license` and the licence texts as they stand.",
        "",
        "  Fix: write the terms, every field filled in, into the file the root manifest's `license`",
        "       names, and re-run. `packaging.test.mjs` mirrors both into every package and fails",
        "       on a copy that was missed.",
      ].join("\n"),
    );
  }

  // `--porcelain` is the machine-readable form and is stable across git versions; anything on
  // stdout is a path that differs from HEAD. Untracked files count: a new source file nobody
  // committed is exactly the kind of thing that ends up in a tarball and in no repository.
  // Each line is kept whole: its first two columns are the status, and the first may be a space.
  const paths = status.split("\n").filter((line) => line.trim() !== "");

  if (paths.length > 0) {
    const shown = paths.slice(0, 10);

    refusals.push(
      [
        `The working tree has ${paths.length} uncommitted change(s). \`changeset publish\` tags the`,
        "commit it is standing on, so these bytes would ship under a tag that does not contain them.",
        "",
        ...shown.map((line) => `    ${line}`),
        ...(paths.length > shown.length ? [`    … and ${paths.length - shown.length} more`] : []),
        "",
        "  Fix: commit or stash, then re-run.",
      ].join("\n"),
    );
  }

  // `changeset version` deletes each changeset as it folds it into a version and a changelog, so
  // their presence is the statement that the bump has not happened. README.md is the directory's
  // own documentation and is not one.
  const pending = changesetEntries.filter(
    (entry) => entry.endsWith(".md") && entry !== "README.md",
  );

  if (pending.length > 0) {
    refusals.push(
      [
        `${pending.length} changeset(s) are still pending, so the versions on disk are the ones`,
        "already published. `changeset publish` would find every version present on the registry,",
        "publish nothing, and exit 0: a release that reads as done and changed nothing.",
        "",
        ...pending.map((entry) => `    .changeset/${entry}`),
        "",
        "  Fix: run `npm run version`, review the bump and the changelogs, commit, then re-run.",
      ].join("\n"),
    );
  }

  // The pin is compared whole and exact, as `packaging.test.mjs` holds it: an exact release, so a
  // patch the suite never ran on is as far from it as a major.
  const pinned = pinnedNode ?? "";

  if (pinned === "") {
    refusals.push(
      [
        "`mise.toml` pins no exact Node under `[tools]`, so nothing says which runtime the",
        "tarballs are built on.",
        "",
        '  Fix: pin `node = "<version>"` in `mise.toml`, the ceiling `npm run ci` runs the suite',
        "       on, then re-run.",
      ].join("\n"),
    );
  } else if (node !== pinned) {
    refusals.push(
      [
        `The release runs on Node ${node} and \`mise.toml\` pins ${pinned}, so the tarballs would be`,
        "built on a runtime other than the one `npm run ci` runs the whole suite on.",
        "",
        `  Fix: switch to ${pinned} (\`mise exec -- npm run release\` runs on it), then re-run.`,
      ].join("\n"),
    );
  }

  // `git rev-parse --abbrev-ref HEAD` answers `HEAD` where no branch is checked out.
  if (branch !== "main") {
    refusals.push(
      [
        `The release stands on ${branch === "HEAD" ? "no branch" : `\`${branch}\``}, and a release`,
        "publishes what is on `main`: `changeset publish` would tag a commit `main` may never",
        "contain.",
        "",
        "  Fix: check out `main` at the commit you mean to release, then re-run.",
      ].join("\n"),
    );
  }

  const remote = originRefusal({ head, origin, originFailure, originMain });

  if (remote !== null) {
    refusals.push(remote);
  }

  const renderer = rendererRefusal(installLines, workerVersion);

  if (renderer !== null) {
    refusals.push(renderer);
  }

  const unpinned = siblingsRefusal(siblings);

  if (unpinned !== null) {
    refusals.push(unpinned);
  }

  return refusals;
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

/** The manifest of each package under `packages/`, as its name and the version it carries. */
const packageManifests = () =>
  (existsSync(join(ROOT, "packages")) ? readdirSync(join(ROOT, "packages")) : [])
    .map((name) => join(ROOT, "packages", name, "package.json"))
    .filter((file) => existsSync(file))
    .map((file) => JSON.parse(readFileSync(file, "utf8")));

/** What git printed for `args` in the repository; it throws where git failed. */
const git = (...args) =>
  execFileSync("git", args, { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

/** The first line a failed command wrote to stderr, or its error where it wrote none. */
const failureOf = (error) =>
  String(error.stderr ?? "")
    .trim()
    .split("\n")[0] || error.message;

/**
 * What `origin` answers of its `main`, as `refusalsOf` reads it: nothing where no remote of that
 * name is configured, its URL beside the commit its `main` is at (`""` where it holds none), or
 * its URL beside why asking failed.
 */
const originOf = () => {
  let origin;

  try {
    origin = git("remote", "get-url", "origin").trim();
  } catch {
    return {};
  }

  try {
    return {
      origin,
      originMain: git("ls-remote", "origin", "refs/heads/main").split(/\s/)[0] ?? "",
    };
  } catch (error) {
    return { origin, originFailure: failureOf(error) };
  }
};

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

/** Everything a run reads, as `refusalsOf` takes it. */
const readRun = () => {
  const manifest = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));
  const licenceFile = join(ROOT, licenceFileOf(manifest.license));
  const mise = join(ROOT, "mise.toml");
  const workerModule = join(ROOT, WORKER_VERSION_MODULE);
  const head = git("rev-parse", "HEAD").trim();

  return {
    branch: git("rev-parse", "--abbrev-ref", "HEAD").trim(),
    changesetEntries: readdirSync(join(ROOT, ".changeset")),
    head,
    installLines: readmes().flatMap((file) =>
      installLinesOf(readFileSync(join(ROOT, file), "utf8")).map((words) => ({ file, words })),
    ),
    licenceText: existsSync(licenceFile) ? readFileSync(licenceFile, "utf8") : undefined,
    manifest,
    node: process.versions.node,
    ...originOf(),
    pinnedNode: existsSync(mise) ? nodePinOf(readFileSync(mise, "utf8")) : undefined,
    siblings: siblingsOf(),
    // Untracked files are asked for by name. Whether a plain status lists them is a setting of
    // the machine or of the clone (git's status.showUntrackedFiles), and one that reads "no"
    // leaves a file nobody committed out of the list this gate counts.
    status: git("status", "--porcelain", "--untracked-files=normal"),
    workerVersion: existsSync(workerModule)
      ? /MAPLIBRE_WORKER_VERSION\s*=\s*"([^"]+)"/.exec(readFileSync(workerModule, "utf8"))?.[1]
      : undefined,
  };
};

if (isDirectRun(import.meta.url)) {
  const read = readRun();
  const refusals = refusalsOf(read);

  // The gate runs last, and only on trees nothing else refuses: it is minutes, and its output is
  // the person's to read.
  if (refusals.length === 0) {
    process.stdout.write(
      `release-preflight: every check passed; running the gate on ${shortOf(read.head)} (\`mise run ci\`).\n\n`,
    );
    const gate = spawnSync("mise", ["run", "ci"], {
      cwd: ROOT,
      env: { ...process.env, CI: "true" },
      stdio: "inherit",
    });

    if (gate.status !== 0) {
      refusals.push(
        [
          `The gate failed on ${shortOf(read.head)}, so what would ship is not what passed.`,
          "",
          "  Fix: fix what it reported, commit, push, then re-run.",
        ].join("\n"),
      );
    }
  }

  if (refusals.length > 0) {
    process.stderr.write(
      `\nrelease-preflight: refusing to publish.\n\n${refusals.join("\n\n")}\n\n`,
    );
    process.exit(1);
  }

  const config = join(ROOT, ".changeset", "config.json");
  const tags = tagPushOf({
    config: existsSync(config) ? JSON.parse(readFileSync(config, "utf8")) : undefined,
    manifests: packageManifests(),
  });

  process.stdout.write(
    "release-preflight: licence stated, tree clean, versions bumped, Node pinned, on main at " +
      "origin's main, the siblings at their pins, maplibre-gl at the worker's version, the gate passed.\n" +
      (tags === null
        ? ""
        : "\n`changeset publish` tags each package it publishes and pushes no tag. Once it has, " +
          `push them:\n\n  ${tags}\n`),
  );
}
