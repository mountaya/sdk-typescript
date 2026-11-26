#!/usr/bin/env node
/**
 * The step after `changeset publish`: it pushes the tags the publish created to `origin`, then
 * waits until the public mirror lists them.
 *
 * `changeset publish` tags each package it publishes, `<name>@<version>`, and pushes no tag. A tag
 * that stays in one clone names a release whose source nobody else can check out, so this pushes
 * them itself: one for each package of each `fixed` group in `.changeset/config.json`, at the
 * version its manifest carries, to `origin` (the repository on Entire), in one push. Entire takes no
 * atomic push, so one that fails part-way can leave some tags there and the rest here; running this
 * again pushes the rest. No branch is pushed: the preflight holds the commit to the one `origin`'s
 * `main` is at before anything is published.
 *
 * `changeset publish` writes only its name into a tag. Before a tag first reaches `origin`, this
 * writes the package's notes for the version into it, from the package's CHANGELOG.md and kept
 * verbatim, under the tag's name on the first line: the mirror makes a GitHub Release of every
 * release tag, named as the tag is and noted with its message past the first line. A tag `origin`
 * holds already is left as it is, since a tag never moves once out.
 *
 * The mirror, https://github.com/mountaya/sdk-typescript, is the read-only copy on GitHub that the
 * registry's pages send a reader to. Nothing pushes to it by hand: the Depot workflow mirror.yml
 * pushes every push of `main` and every release tag there from `origin`. So the push is followed by
 * a wait of up to ten minutes, asking every fifteen seconds, until the mirror lists every tag at
 * the object this clone made. `RELEASE_MIRROR_URL` names another mirror to wait on, such as a
 * stand-in for a test.
 *
 * The refusals, each with its fix:
 *
 * 1. A tag of the release is not in this clone, or names a commit other than the one checked out.
 *    `changeset publish` tags only what it published, on the commit it stands on, so either the
 *    publish never reached that package or the clone is on another commit since.
 *
 * 2. `origin` cannot be asked which of the tags it holds, so none is noted or pushed.
 *
 * 3. The push to `origin` fails. The packages are on the registry by then, and some or all of their
 *    tags only in this clone.
 *
 * 4. The mirror does not list every tag in time, or lists one at another object. The release itself
 *    is done by then, the packages on the registry and their tags on `origin`, so the fix is in the
 *    mirror's workflow and never a second release.
 *
 * Run by `npm run release` after `changeset publish`, and safe to run again on its own: a tag
 * `origin` already holds at the same object is pushed as up to date, and the wait asks again.
 */

import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import { isDirectRun } from "./lib/directRun.mjs";

const ROOT = join(import.meta.dirname, "..");

/** The public, read-only mirror on GitHub, which mirror.yml pushes to from `origin`. */
export const MIRROR = "https://github.com/mountaya/sdk-typescript";

/** How many times the mirror is asked, and how long apart: ten minutes in all. */
const MIRROR_ATTEMPTS = 40;
const MIRROR_INTERVAL_MS = 15_000;

/** The whole ref of a tag, so that no name can be read as a branch or anything else. */
const refOf = (tag) => `refs/tags/${tag}`;

/** A commit or an object as a refusal names it: long enough to find, short enough to read. */
const shortOf = (object) => object.slice(0, 12);

/** The first line a failed command wrote to stderr, or its error where it wrote none. */
const failureOf = (error) =>
  String(error.stderr ?? "")
    .trim()
    .split("\n")[0] || error.message;

/**
 * releaseTagsOf answers the tags `changeset publish` creates for a release: one `<name>@<version>`
 * for each package of each `fixed` group in `.changeset/config.json`, in the group's order, at the
 * version its manifest carries. A name no manifest carries is left out. `manifests` holds the name
 * and version of each package.
 */
export const releaseTagsOf = ({ config, manifests }) => {
  const versions = new Map(manifests.map(({ name, version }) => [name, version]));

  return (Array.isArray(config?.fixed) ? config.fixed : [])
    .flat()
    .filter((name) => typeof name === "string" && versions.get(name) !== undefined)
    .map((name) => `${name}@${versions.get(name)}`);
};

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
 * tagMessageOf answers the message of a release tag: the tag itself on its first line, then the
 * package's notes for the version. The mirror's GitHub Release of a tag is named as the tag is and
 * noted with its message past the first line, so those notes are what the Release shows.
 */
export const tagMessageOf = ({ notes, tag }) =>
  notes === "" ? `${tag}\n` : `${tag}\n\n${notes}\n`;

/**
 * pushArgumentsOf answers the git arguments that push `tags` to `origin` in one push. Not
 * `--atomic`: Entire refuses it ("the receiving end does not support --atomic push").
 */
export const pushArgumentsOf = (tags) => ["push", "origin", ...tags.map(refOf)];

/**
 * listedTagsOf answers what `git ls-remote` printed of a remote's tags, as each tag's name beside
 * the object it is at. A peeled line (`^{}`) names the commit an annotated tag points to rather
 * than the tag itself, and is left out, so an object read here compares with what
 * `git rev-parse refs/tags/<tag>` answers in this clone.
 */
export const listedTagsOf = (output) =>
  new Map(
    output
      .split("\n")
      .map((line) => line.trim().split(/\s+/))
      .filter(
        ([object, ref]) =>
          object !== "" && ref?.startsWith("refs/tags/") === true && !ref.endsWith("^{}"),
      )
      .map(([object, ref]) => [ref.slice("refs/tags/".length), object]),
  );

/**
 * localRefusal answers the refusal of the tags this clone does not hold on the commit checked out
 * (`head`), or `null` where it holds each of `tags` there. `local` maps a tag to the object and the
 * commit it names in this clone, and holds no entry for a tag the clone does not have.
 */
export const localRefusal = ({ head, local, tags }) => {
  const problems = tags.flatMap((tag) => {
    const held = local.get(tag);

    if (held === undefined) {
      return [`    ${tag}: no such tag in this clone`];
    }

    return held.commit === head
      ? []
      : [`    ${tag}: on ${shortOf(held.commit)}, not on this commit (${shortOf(head)})`];
  });

  if (problems.length === 0) {
    return null;
  }

  return [
    "A tag of the release is not in this clone on the commit checked out, so pushing it would publish",
    "a release whose tags do not name the source its packages were built from.",
    "",
    ...problems,
    "",
    "  Fix: where a package is on the registry at its version and has no tag here,",
    "       `npx changeset git-tag` tags it on this commit. Where a tag names another commit, check",
    "       out the commit the release was published from. Then run `node scripts/release-push.mjs`.",
  ].join("\n");
};

/**
 * pushRefusal answers the refusal of a push of `tags` to `origin` that failed, with the push to run
 * by hand.
 */
export const pushRefusal = (tags) =>
  [
    "Pushing the release's tags to `origin` failed (git said why above). The packages are on the",
    "registry, and some or all of their tags are only in this clone.",
    "",
    "  Fix: once `origin` takes the push, run `node scripts/release-push.mjs`, which pushes them and",
    "       waits for the mirror. The push alone is:",
    "",
    `    git ${pushArgumentsOf(tags).join(" ")}`,
  ].join("\n");

/**
 * originRefusal answers the refusal of a release whose tags `origin` could not be asked about, as
 * `failure` says, before any was pushed or noted.
 */
export const originRefusal = (failure) =>
  [
    `Asking \`origin\` which of the release's tags it holds failed: ${failure}`,
    "The packages are on the registry, and their tags are only in this clone.",
    "",
    "  Fix: once `origin` answers, run `node scripts/release-push.mjs`, which notes and pushes them",
    "       and waits for the mirror.",
  ].join("\n");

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
      .filter((tag) => listed.has(tag) && listed.get(tag) !== made.get(tag))
      .map((tag) => ({ listed: listed.get(tag), made: made.get(tag), tag }));

    if (missing.length === 0 || astray.length > 0 || attempt >= attempts) {
      return { astray, failure, missing };
    }

    onWait({ attempt, missing });
    await wait(intervalMs);
  }
};

/**
 * mirrorRefusal answers the refusal of what {@link waitForMirror} found last on `mirror`, or `null`
 * where the mirror lists every tag at the object this clone made.
 */
export const mirrorRefusal = ({ astray, failure, mirror, missing }) => {
  const done =
    "The release itself is done: the packages are on the registry and their tags on `origin`.";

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
      "       `depot ci run list` shows its runs, and `depot ci logs <run>` what it pushed.",
    ].join("\n");
  }

  if (missing.length === 0) {
    return null;
  }

  return [
    `The mirror, ${mirror}, does not list every tag of the release after ten minutes.`,
    done,
    ...(failure === undefined ? [] : [`Asking it last failed: ${failure}`]),
    "",
    ...missing.map((tag) => `    ${tag}`),
    "",
    "  Fix: the Depot workflow mirror.yml pushes the tags there from `origin`: `depot ci run list`",
    "       shows its runs, and `depot ci logs <run>` the one for these tags. Once it has run,",
    `       \`git ls-remote ${mirror} ${refOf(missing[0])}\` lists the tag. The release is not run`,
    "       again.",
  ].join("\n");
};

/**
 * The manifest of each package under `packages/`, as its name and the version it carries, beside
 * the directory that holds it.
 */
const packageManifests = () =>
  (existsSync(join(ROOT, "packages")) ? readdirSync(join(ROOT, "packages")) : [])
    .map((name) => join(ROOT, "packages", name))
    .filter((dir) => existsSync(join(dir, "package.json")))
    .map((dir) => ({ dir, ...JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) }));

/** The notes a package's CHANGELOG.md holds for its version, or "" where it has none. */
const packageNotesOf = ({ dir, version }) => {
  const changelog = join(dir, "CHANGELOG.md");

  return existsSync(changelog) ? notesOf(readFileSync(changelog, "utf8"), version) : "";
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

if (isDirectRun(import.meta.url)) {
  const refuse = (refusal) => {
    process.stderr.write(`\nrelease-push: refusing to go on.\n\n${refusal}\n\n`);
    process.exit(1);
  };
  const config = join(ROOT, ".changeset", "config.json");
  const manifests = packageManifests();
  const tags = releaseTagsOf({
    config: existsSync(config) ? JSON.parse(readFileSync(config, "utf8")) : undefined,
    manifests,
  });

  if (tags.length === 0) {
    process.stdout.write(
      "release-push: the `fixed` group names no package, so the release made no tag to push.\n",
    );
    process.exit(0);
  }

  const head = git("rev-parse", "HEAD").trim();
  const local = new Map(
    tags.flatMap((tag) => {
      const held = localTagOf(tag);

      return held === undefined ? [] : [[tag, held]];
    }),
  );
  const unheld = localRefusal({ head, local, tags });

  if (unheld !== null) {
    refuse(unheld);
  }

  // `changeset publish` writes only its name into a tag. Before a tag first reaches `origin`, its
  // message becomes the package's notes for the version, kept verbatim, which the mirror's Release
  // of the tag shows. A tag `origin` holds already stays as it is: a tag is never moved once out.
  let onOrigin;

  try {
    onOrigin = listedTagsOf(git("ls-remote", "origin", ...tags.map(refOf)));
  } catch (error) {
    refuse(originRefusal(failureOf(error)));
  }

  for (const tag of tags.filter((tag) => !onOrigin.has(tag))) {
    const manifest = manifests.find(({ name, version }) => `${name}@${version}` === tag);

    execFileSync(
      "git",
      [
        "tag",
        "--force",
        "--annotate",
        "--cleanup=verbatim",
        "--file=-",
        tag,
        local.get(tag).commit,
      ],
      {
        cwd: ROOT,
        input: tagMessageOf({ notes: packageNotesOf(manifest), tag }),
        stdio: ["pipe", "ignore", "pipe"],
      },
    );
    local.set(tag, localTagOf(tag));
  }

  const pushed = spawnSync("git", pushArgumentsOf(tags), { cwd: ROOT, stdio: "inherit" });

  if (pushed.status !== 0) {
    refuse(pushRefusal(tags));
  }

  const mirror = (process.env.RELEASE_MIRROR_URL || MIRROR).replace(/\/+$/, "");

  process.stdout.write(
    `release-push: pushed the release's tags to origin. Waiting up to ten minutes for the mirror, ${mirror}, to list them: mirror.yml pushes them there from origin.\n`,
  );

  const found = await waitForMirror({
    // A mirror asked over https never prompts for a login, so one it cannot read fails at once.
    ask: () =>
      execFileSync("git", ["ls-remote", mirror, ...tags.map(refOf)], {
        cwd: ROOT,
        encoding: "utf8",
        env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
        stdio: ["ignore", "pipe", "pipe"],
      }),
    attempts: MIRROR_ATTEMPTS,
    intervalMs: MIRROR_INTERVAL_MS,
    made: new Map([...local].map(([tag, { object }]) => [tag, object])),
    onWait: ({ attempt, missing }) =>
      process.stdout.write(
        `release-push: the mirror does not list ${missing.join(", ")} yet (ask ${attempt} of ${MIRROR_ATTEMPTS}).\n`,
      ),
    sleep,
    tags,
  });
  const unmirrored = mirrorRefusal({ ...found, mirror });

  if (unmirrored !== null) {
    refuse(unmirrored);
  }

  process.stdout.write(`release-push: the mirror lists every tag of the release: ${mirror}\n`);
}
