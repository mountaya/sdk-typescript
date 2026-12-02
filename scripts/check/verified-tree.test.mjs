import { execFileSync, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { devNull, tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vite-plus/test";

import {
  fingerprintOf,
  recordTurn,
  sealRun,
  startRun,
  stopDecision,
  UNVERIFIED_REASON,
} from "./verified-tree.mjs";

/**
 * The tree a Claude Code turn leaves, held to the one `npm run verify` passed on.
 *
 * Each case plants a repository of its own, one commit on `main`, and runs the script's rules
 * against it, so the records it writes land in that repository's `.git` and never in this one.
 */

const roots = [];

afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { force: true, recursive: true });
  }
});

/**
 * The environment every planted repository's git runs under: no variable of an enclosing git
 * command, which inside the pre-commit hook would point these at the repository the suite runs
 * in, no configuration of the machine's, and an identity for the one commit.
 */
const environment = {
  ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_"))),
  GIT_AUTHOR_EMAIL: "planted@example.invalid",
  GIT_AUTHOR_NAME: "planted",
  GIT_COMMITTER_EMAIL: "planted@example.invalid",
  GIT_COMMITTER_NAME: "planted",
  GIT_CONFIG_GLOBAL: devNull,
  GIT_CONFIG_NOSYSTEM: "1",
};

/** A repository holding one committed file and an ignored directory, with its helpers. */
const repository = () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "verified-tree-")));
  const git = (...args) =>
    execFileSync("git", args, { cwd: root, encoding: "utf8", env: environment });
  const write = (file, text) => writeFileSync(join(root, file), text);

  roots.push(root);
  git("init", "--quiet", "--initial-branch=main");
  write("tracked.txt", "committed\n");
  write(".gitignore", "ignored/\n");
  git("add", "--all");
  git("-c", "commit.gpgsign=false", "commit", "--quiet", "--message", "planted");

  return { git, options: { env: environment, root }, root, write };
};

/** A hook payload for one session. */
const session = (extra = {}) => ({ session_id: "planted-session", ...extra });

describe("the fingerprint", () => {
  it("names a tree by its bytes: what changes them changes it, and nothing else does", () => {
    const { git, options, root, write } = repository();
    const committed = fingerprintOf(root, environment);

    expect(committed.clean).toBe(true);

    write("tracked.txt", "edited\n");
    const edited = fingerprintOf(root, environment);
    expect(edited.clean).toBe(false);
    expect(edited.fingerprint).not.toBe(committed.fingerprint);

    // Staging moves the difference from the worktree to the index, and leaves the tree's bytes.
    git("add", "tracked.txt");
    expect(fingerprintOf(root, environment).fingerprint).toBe(edited.fingerprint);

    write("tracked.txt", "committed\n");
    git("add", "tracked.txt");
    expect(fingerprintOf(root, environment)).toEqual(committed);

    write("new.txt", "first\n");
    const untracked = fingerprintOf(root, environment);
    expect(untracked.clean).toBe(false);
    expect(untracked.fingerprint).not.toBe(committed.fingerprint);

    write("new.txt", "second\n");
    expect(fingerprintOf(root, environment).fingerprint).not.toBe(untracked.fingerprint);

    rmSync(join(root, "new.txt"));
    mkdirSync(join(root, "ignored"));
    write("ignored/build.txt", "a file git ignores\n");
    expect(fingerprintOf(options.root, options.env)).toEqual(committed);
  });
});

describe("a run of verify", () => {
  it("seals the tree it began and ended on", () => {
    const { options, write } = repository();

    write("tracked.txt", "edited\n");
    startRun(options);

    expect(sealRun(options)).toBe(true);
    expect(stopDecision({ ...options, payload: session() })).toBeUndefined();
  });

  it("seals nothing when the tree changed while it ran", () => {
    const { options, write } = repository();

    write("tracked.txt", "edited\n");
    startRun(options);
    write("tracked.txt", "edited again, by another session\n");

    expect(sealRun(options)).toBe(false);
    expect(stopDecision({ ...options, payload: session() })).toEqual({
      decision: "block",
      reason: UNVERIFIED_REASON,
    });
  });

  it("seals nothing when no run began", () => {
    const { options, write } = repository();

    write("tracked.txt", "edited\n");

    expect(sealRun(options)).toBe(false);
  });

  it("forgets a run that never sealed once it is a week old", () => {
    const { options, root, write } = repository();
    const pending = join(root, ".git", "mountaya", "verify", "pending");
    const planted = Date.UTC(2026, 0, 1);
    const week = 7 * 24 * 60 * 60 * 1000;

    write("tracked.txt", "a run that failed\n");
    startRun({ ...options, now: planted });
    const [abandoned] = readdirSync(pending);
    utimesSync(join(pending, abandoned), planted / 1000, planted / 1000);

    write("tracked.txt", "the next run\n");
    startRun({ ...options, now: planted + week - 1 });
    expect(readdirSync(pending)).toContain(abandoned);

    startRun({ ...options, now: planted + week + 1 });
    expect(readdirSync(pending)).not.toContain(abandoned);
  });
});

describe("the end of a turn", () => {
  it("passes a tree that is HEAD with nothing untracked", () => {
    const { options } = repository();

    expect(stopDecision({ ...options, payload: session() })).toBeUndefined();
  });

  it("passes a turn that changed nothing, on a tree another turn left unverified", () => {
    const { options, write } = repository();

    write("tracked.txt", "left by an earlier turn\n");
    recordTurn({ ...options, payload: session() });

    expect(stopDecision({ ...options, payload: session() })).toBeUndefined();
  });

  it("blocks a turn that changed the tree verify never passed on, naming verify", () => {
    const { options, write } = repository();

    recordTurn({ ...options, payload: session() });
    write("tracked.txt", "edited this turn\n");

    const decision = stopDecision({ ...options, payload: session() });
    expect(decision).toEqual({ decision: "block", reason: UNVERIFIED_REASON });
    expect(decision?.reason).toContain("npm run verify");
  });

  it("passes once verify sealed the tree, and blocks again after the next edit", () => {
    const { options, write } = repository();

    recordTurn({ ...options, payload: session() });
    write("tracked.txt", "edited this turn\n");
    startRun(options);
    sealRun(options);

    expect(stopDecision({ ...options, payload: session() })).toBeUndefined();

    write("tracked.txt", "edited after verify passed\n");
    expect(stopDecision({ ...options, payload: session() })?.decision).toBe("block");
  });

  it("blocks once: the attempt a block provoked ends the turn", () => {
    const { options, write } = repository();

    recordTurn({ ...options, payload: session() });
    write("tracked.txt", "edited this turn\n");

    expect(
      stopDecision({ ...options, payload: session({ stop_hook_active: true }) }),
    ).toBeUndefined();
  });

  it("judges a turn whose start it never saw by the tree alone", () => {
    const { options, write } = repository();

    write("tracked.txt", "edited\n");

    expect(stopDecision({ ...options, payload: {} })?.decision).toBe("block");
    expect(stopDecision({ ...options, payload: undefined })?.decision).toBe("block");
  });

  it("records no turn for a session id that is not a file name", () => {
    const { options, root, write } = repository();

    write("tracked.txt", "edited\n");
    recordTurn({ ...options, payload: { session_id: "../escaped" } });

    expect(existsSync(join(root, ".git", "mountaya", "verify", "turns"))).toBe(false);
    expect(existsSync(join(root, ".git", "mountaya", "verify", "escaped"))).toBe(false);
  });
});

describe("the command line", () => {
  const SCRIPT = join(import.meta.dirname, "verified-tree.mjs");

  it("lets a turn end in silence when the payload says a block already ran", () => {
    const run = spawnSync(process.execPath, [SCRIPT, "stop"], {
      encoding: "utf8",
      input: JSON.stringify(session({ stop_hook_active: true })),
    });

    expect(run.status, run.stderr).toBe(0);
    expect(run.stdout).toBe("");
  });

  it("refuses a subcommand it does not know, naming the ones it does", () => {
    const run = spawnSync(process.execPath, [SCRIPT, "unknown"], { encoding: "utf8" });

    expect(run.status).toBe(2);
    expect(run.stderr).toContain("start|seal|turn|stop");
  });
});
