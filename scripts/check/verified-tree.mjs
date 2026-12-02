#!/usr/bin/env node
/**
 * Whether the working tree an agent leaves is one `npm run verify` passed on.
 *
 * AGENTS.md calls a change done when `npm run verify` passes. A package's own suite and its
 * type-check never reach the root gates under `scripts/`, so an agent that ran only those can
 * report a change done that the first root gate refuses. This script holds a Claude Code turn to
 * the rule: a turn that changed the tree ends on a tree `verify` passed, or says why it does not.
 *
 * ## The fingerprint
 *
 * A tree is named by a SHA-256 over its `HEAD`, its difference from `HEAD` (staged and unstaged,
 * binary included) and the content of each untracked file git does not ignore. Every reading is a
 * query: the untracked files are hashed with `git hash-object` and nothing is written to the
 * object store, and `GIT_OPTIONAL_LOCKS=0` keeps git from refreshing the index under a commit
 * another process is making. Two trees with the same fingerprint hold the same bytes.
 *
 * ## The subcommands
 *
 * - `start` and `seal` frame `npm run verify`: `start` records the fingerprint the run began on,
 *   and `seal`, which runs only when every step passed, records it as verified when the tree
 *   still has that fingerprint. A tree another process changed while the run read it is never
 *   recorded, since no single tree passed.
 * - `turn` is the UserPromptSubmit hook: it records the fingerprint a turn began on, by session.
 * - `stop` is the Stop hook: it lets a turn end when the turn changed nothing, when the tree is
 *   `HEAD` with nothing untracked, or when the tree is the one `verify` last passed on. Otherwise
 *   it blocks the turn's end once, with the reason, and lets the next attempt through, so a turn
 *   that cannot pass `verify` for a reason outside the change ends by saying so rather than
 *   looping.
 *
 * The records live under `<git common dir>/mountaya/verify/`, beside the clone's other state and
 * outside every tree a gate reads. A hook that fails to read the tree reports on stderr and exits
 * 1, which Claude Code shows and does not count as a block.
 */

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { argv, exit, stderr, stdout } from "node:process";

import { isDirectRun } from "../lib/directRun.mjs";

/** How long a record of a run that never sealed, or of a turn, is kept: a week, in milliseconds. */
const RECORD_LIFETIME_MS = 7 * 24 * 60 * 60 * 1000;

/** A session id as Claude Code writes one, which is safe as a file name. */
const sessionIdPattern = /^[\w-]{1,128}$/;

/**
 * gitIn runs git in `root` and answers its standard output as a Buffer. The difference a tree
 * holds can be large, so the buffer is a gibibyte.
 */
const gitIn = (root, env) => (args, input) =>
  execFileSync("git", args, {
    cwd: root,
    env: { ...env, GIT_OPTIONAL_LOCKS: "0" },
    input,
    maxBuffer: 1024 ** 3,
  });

/**
 * fingerprintOf names the tree at `root`: `fingerprint` is the SHA-256 described in the header,
 * and `clean` is whether the tree is `HEAD` with nothing untracked.
 *
 * @param {string} root The repository's top level.
 * @param {NodeJS.ProcessEnv} [env] The environment git runs under.
 * @returns {{ readonly clean: boolean; readonly fingerprint: string }}
 */
export const fingerprintOf = (root, env = process.env) => {
  const git = gitIn(root, env);
  const head = git(["rev-parse", "HEAD"]);
  const difference = git([
    "diff",
    "HEAD",
    "--binary",
    "--no-ext-diff",
    "--no-textconv",
    "--no-color",
  ]);
  const untracked = git(["ls-files", "--others", "--exclude-standard", "-z"])
    .toString("utf8")
    .split("\0")
    .filter((path) => path !== "")
    .sort();
  const hashes =
    untracked.length === 0
      ? Buffer.alloc(0)
      : git(["hash-object", "--stdin-paths"], untracked.join("\n"));
  const hash = createHash("sha256");

  hash.update(head);
  hash.update("\0");
  hash.update(difference);
  hash.update("\0");
  hash.update(untracked.join("\0"));
  hash.update("\0");
  hash.update(hashes);

  return {
    clean: difference.length === 0 && untracked.length === 0,
    fingerprint: hash.digest("hex"),
  };
};

/** The directory the records of the clone at `root` live in. */
const recordsOf = (root, env) =>
  join(
    gitIn(
      root,
      env,
    )(["rev-parse", "--path-format=absolute", "--git-common-dir"])
      .toString("utf8")
      .trim(),
    "mountaya",
    "verify",
  );

/** A record's text, or undefined where there is none. */
const readRecord = (file) => (existsSync(file) ? readFileSync(file, "utf8").trim() : undefined);

/** Removes every record in `directory` older than {@link RECORD_LIFETIME_MS} at `now`. */
const prune = (directory, now) => {
  if (!existsSync(directory)) {
    return;
  }

  for (const name of readdirSync(directory)) {
    const file = join(directory, name);
    if (now - statSync(file).mtimeMs > RECORD_LIFETIME_MS) {
      rmSync(file, { force: true });
    }
  }
};

/**
 * startRun records the fingerprint a run of `npm run verify` begins on.
 *
 * @param {{
 *   readonly root: string;
 *   readonly env?: NodeJS.ProcessEnv;
 *   readonly now?: number;
 * }} options
 */
export const startRun = ({ root, env = process.env, now = Date.now() }) => {
  const pending = join(recordsOf(root, env), "pending");

  prune(pending, now);
  mkdirSync(pending, { recursive: true });
  writeFileSync(join(pending, fingerprintOf(root, env).fingerprint), "");
};

/**
 * sealRun records the tree as verified when a run that began on it ends on it, and answers
 * whether it did.
 *
 * @param {{ readonly root: string; readonly env?: NodeJS.ProcessEnv }} options
 * @returns {boolean}
 */
export const sealRun = ({ root, env = process.env }) => {
  const records = recordsOf(root, env);
  const { fingerprint } = fingerprintOf(root, env);
  const began = join(records, "pending", fingerprint);

  if (!existsSync(began)) {
    return false;
  }

  writeFileSync(join(records, "verified"), `${fingerprint}\n`);
  rmSync(began, { force: true });

  return true;
};

/**
 * recordTurn records the fingerprint a turn begins on, under the session the hook names. A
 * payload naming no usable session records nothing.
 *
 * @param {{
 *   readonly root: string;
 *   readonly payload: unknown;
 *   readonly env?: NodeJS.ProcessEnv;
 *   readonly now?: number;
 * }} options
 */
export const recordTurn = ({ root, payload, env = process.env, now = Date.now() }) => {
  const session = sessionOf(payload);
  if (session === undefined) {
    return;
  }

  const turns = join(recordsOf(root, env), "turns");

  prune(turns, now);
  mkdirSync(turns, { recursive: true });
  writeFileSync(join(turns, session), `${fingerprintOf(root, env).fingerprint}\n`);
};

/** The session a hook payload names, where it names one a file can be called by. */
const sessionOf = (payload) => {
  const session = payload?.session_id;

  return typeof session === "string" && sessionIdPattern.test(session) ? session : undefined;
};

/** What the Stop hook tells a turn that changed the tree and has not passed `verify` on it. */
export const UNVERIFIED_REASON =
  "This turn changed the working tree, and `npm run verify` has not passed on the tree as it stands. " +
  "AGENTS.md holds a change to that before it is reported done, and a package's own suite never reaches the root gates. " +
  "Run `npm run verify` and let it finish. If it cannot pass for a reason outside this change, say so plainly in the reply and name the step that fails.";

/**
 * stopDecision answers the Stop hook: undefined lets the turn end, and a block decision holds it
 * with {@link UNVERIFIED_REASON}.
 *
 * @param {{
 *   readonly root: string;
 *   readonly payload: unknown;
 *   readonly env?: NodeJS.ProcessEnv;
 * }} options
 * @returns {{ readonly decision: "block"; readonly reason: string } | undefined}
 */
export const stopDecision = ({ root, payload, env = process.env }) => {
  if (payload?.stop_hook_active === true) {
    return undefined;
  }

  const { clean, fingerprint } = fingerprintOf(root, env);
  if (clean) {
    return undefined;
  }

  const records = recordsOf(root, env);
  const session = sessionOf(payload);
  const began = session === undefined ? undefined : readRecord(join(records, "turns", session));

  if (began === fingerprint || readRecord(join(records, "verified")) === fingerprint) {
    return undefined;
  }

  return { decision: "block", reason: UNVERIFIED_REASON };
};

/** The hook payload Claude Code writes on standard input, or undefined where it is not JSON. */
const payloadOnStdin = () => {
  try {
    return JSON.parse(readFileSync(0, "utf8"));
  } catch {
    return undefined;
  }
};

if (isDirectRun(import.meta.url)) {
  const root = join(import.meta.dirname, "..", "..");
  const command = argv[2];

  try {
    if (command === "start") {
      startRun({ root });
    } else if (command === "seal") {
      if (!sealRun({ root })) {
        stderr.write(
          "[verify] The tree changed while verify ran, so it is not recorded as verified: run it again on a tree nothing else is editing.\n",
        );
      }
    } else if (command === "turn") {
      recordTurn({ payload: payloadOnStdin(), root });
    } else if (command === "stop") {
      const decision = stopDecision({ payload: payloadOnStdin(), root });
      if (decision !== undefined) {
        stdout.write(`${JSON.stringify(decision)}\n`);
      }
    } else {
      stderr.write(
        `Usage: node scripts/check/verified-tree.mjs start|seal|turn|stop (got ${String(command)}).\n`,
      );
      exit(2);
    }
  } catch (error) {
    stderr.write(
      `[verified-tree] ${command} could not read the tree: ${error instanceof Error ? error.message : String(error)}\n`,
    );
    exit(1);
  }
}
