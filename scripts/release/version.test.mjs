import { execFileSync, spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { devNull, tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { afterEach, describe, expect, it } from "vite-plus/test";

import { notesOf, packagesIn } from "./release.mjs";
import {
  carriedRefusal,
  datedChangelogOf,
  plannedRefusal,
  unpublishedRefusal,
} from "./version.mjs";

/**
 * `mise run version`, `scripts/release/version.mjs`: the bump it writes, what it refuses before and
 * after writing, and that a second run changes nothing.
 *
 * The refusals are held on what a run reads first: the packages, and the plan changesets makes of
 * the pending changesets. The run is held as well, with the changesets this repository installs,
 * in workspaces this suite plants: a copy of the script and the modules it imports, a root manifest
 * whose `version` script is `changeset version` as this one's is, a `fixed` group of two packages
 * whose changelogs take Keep a Changelog's shape, a pending changeset, and this repository's
 * `node_modules` linked in, read and never written. An `npm` first on the run's PATH logs every
 * command it is given and hands each to the real one, but for the install that writes the
 * lockfile, which it answers itself, noting what the manifests carry at that moment: an install
 * reads the registry, and a lockfile written through the linked `node_modules` is no planted one.
 */

const ROOT = join(import.meta.dirname, "..", "..");

/**
 * The lines a changelog of this repository opens on, its title and the prose above its sections,
 * each followed by the blank line that ends it.
 */
const INTRO = [
  "# Changelog",
  "",
  "The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this",
  "package follows semantic versioning.",
  "",
  "The packages are one release train, published together.",
  "",
];

/** What `changeset version` makes of a changelog of that shape: its section under the title. */
const changesetsWrote = (sections) =>
  [
    "# Changelog",
    "",
    "## 1.3.0",
    "",
    "### Minor Changes",
    "",
    "- abc1234: A new thing.",
    "  ",
    "  Its second paragraph.",
    ...INTRO.slice(1),
    ...sections,
  ].join("\n");

describe("the notes of a release, dated", () => {
  const DATE = "2026-11-27";
  const dated = (changelog) => datedChangelogOf({ changelog, date: DATE, version: "1.3.0" });
  const CHANGESETS = [
    "### Minor Changes",
    "",
    "- abc1234: A new thing.",
    "  ",
    "  Its second paragraph.",
  ];

  it("are changesets' section, taken from above the prose, under the version below Unreleased", () => {
    expect(dated(changesetsWrote(["## [Unreleased]", "", "## [1.2.2]", "", "- Before.", ""]))).toBe(
      [
        ...INTRO,
        "## [Unreleased]",
        "",
        `## [1.3.0] - ${DATE}`,
        "",
        ...CHANGESETS,
        "",
        "## [1.2.2]",
        "",
        "- Before.",
        "",
      ].join("\n"),
    );
  });

  it("take in what was written by hand under Unreleased, after changesets' notes, and empty it", () => {
    expect(
      dated(
        changesetsWrote([
          "## [Unreleased]",
          "",
          "### Fixed",
          "",
          "- By hand.",
          "",
          "## [1.2.2]",
          "",
        ]),
      ),
    ).toBe(
      [
        ...INTRO,
        "## [Unreleased]",
        "",
        `## [1.3.0] - ${DATE}`,
        "",
        ...CHANGESETS,
        "",
        "### Fixed",
        "",
        "- By hand.",
        "",
        "## [1.2.2]",
        "",
      ].join("\n"),
    );
  });

  it("are what was written by hand alone where changesets wrote nothing, and nothing where neither did", () => {
    const handWritten = [...INTRO, "## [Unreleased]", "", "- By hand.", ""].join("\n");

    expect(dated(handWritten)).toBe(
      [...INTRO, "## [Unreleased]", "", `## [1.3.0] - ${DATE}`, "", "- By hand.", ""].join("\n"),
    );

    const unnoted = [...INTRO, "## [Unreleased]", "", "## [1.2.2]", "", "- Before.", ""].join("\n");

    expect(dated(unnoted)).toBe(unnoted);
  });

  it("change nothing a second time, the version's section found", () => {
    const once = dated(changesetsWrote(["## [Unreleased]", "", "## [1.2.2]", "", "- Before.", ""]));

    expect(dated(once)).toBe(once);
    expect(datedChangelogOf({ changelog: once, date: "2027-01-01", version: "1.3.0" })).toBe(once);
  });

  it("join a section changesets wrote beside one the version holds already to its end", () => {
    expect(
      dated(
        changesetsWrote([
          "## [Unreleased]",
          "",
          `## [1.3.0] - ${DATE}`,
          "",
          "- Already.",
          "",
          "## [1.2.2]",
          "",
        ]),
      ),
    ).toBe(
      [
        ...INTRO,
        "## [Unreleased]",
        "",
        `## [1.3.0] - ${DATE}`,
        "",
        "- Already.",
        "",
        ...CHANGESETS,
        "",
        "## [1.2.2]",
        "",
      ].join("\n"),
    );
  });

  it("give a changelog with no Unreleased one, the version's section below it", () => {
    expect(dated(changesetsWrote(["## [1.2.2]", "", "- Before.", ""]))).toBe(
      [
        ...INTRO,
        "## [Unreleased]",
        "",
        `## [1.3.0] - ${DATE}`,
        "",
        ...CHANGESETS,
        "",
        "## [1.2.2]",
        "",
        "- Before.",
        "",
      ].join("\n"),
    );
  });

  it("leave a section changesets wrote for another version where it is", () => {
    const other = changesetsWrote(["## [Unreleased]", "", "## [1.2.2]", ""]);

    expect(datedChangelogOf({ changelog: other, date: DATE, version: "1.4.0" })).toBe(other);
  });

  it("are moved out of every CHANGELOG.md of this repository, its prose kept whole above them", () => {
    // The control on the real files: changesets' section put where `changeset version` puts it in
    // a changelog with no bare version heading, under the title, so prose this repository's
    // changelogs open on that read as part of the section would be carried into the notes.
    const packages = packagesIn(ROOT);

    expect(packages.length).toBeGreaterThan(1);

    for (const { changelog, dir } of packages) {
      const [title, ...rest] = (changelog ?? "").split("\n");
      const written = [
        title,
        "",
        "## 9.9.9",
        "",
        "### Patch Changes",
        "",
        "- abc1234: A fix.",
        ...rest,
      ].join("\n");
      const result = datedChangelogOf({ changelog: written, date: DATE, version: "9.9.9" });
      const unreleased = (changelog ?? "").indexOf("## [Unreleased]");

      expect(notesOf(result, "9.9.9"), dir).toBe("### Patch Changes\n\n- abc1234: A fix.");
      expect(result.slice(0, unreleased), dir).toBe((changelog ?? "").slice(0, unreleased));
      expect(result, dir).not.toMatch(/^## 9\.9\.9$/m);
    }
  });
});

/** The planted train before the release: `@planted/app` pins `@planted/core` exactly. */
const PACKAGES = [
  {
    manifest: { name: "@planted/core", version: "1.2.2" },
    name: "@planted/core",
    version: "1.2.2",
  },
  {
    manifest: {
      devDependencies: { "@planted/core": "1.2.2" },
      name: "@planted/app",
      peerDependencies: { "@planted/core": "1.2.2" },
      version: "1.2.2",
    },
    name: "@planted/app",
    version: "1.2.2",
  },
];

describe("the plan of the pending changesets", () => {
  it("passes a bump that leads every package to the release", () => {
    expect(
      plannedRefusal({
        packages: PACKAGES,
        releases: PACKAGES.map(({ name }) => ({ name, newVersion: "1.3.0" })),
        version: "1.3.0",
      }),
    ).toBeNull();
  });

  it("refuses one that leads elsewhere, a package it leaves out keeping its version", () => {
    const refusal = plannedRefusal({
      packages: PACKAGES,
      releases: [{ name: "@planted/core", newVersion: "1.2.3" }],
      version: "1.3.0",
    });

    expect(refusal).toContain(
      "The changesets say 1.2.3, 1.2.2, the release says 1.3.0: nothing was written.",
    );
    expect(refusal).toContain("    @planted/core: 1.2.2 to 1.2.3\n");
    expect(refusal).toContain("    @planted/app: 1.2.2 to 1.2.2\n");
  });
});

describe("the versions on disk", () => {
  it("pass where every package carries the release", () => {
    expect(
      carriedRefusal({
        packages: PACKAGES.map((pkg) => ({ ...pkg, version: "1.3.0" })),
        pending: true,
        version: "1.3.0",
      }),
    ).toBeNull();
  });

  it("are refused where one does not, with the fix that fits whether a bump was written", () => {
    const written = carriedRefusal({ packages: PACKAGES, pending: true, version: "9.9.9" });
    const unwritten = carriedRefusal({ packages: PACKAGES, pending: false, version: "9.9.9" });

    expect(written).toContain("The changesets say 1.2.2, the release says 9.9.9.");
    expect(written).toContain("restore the files it changed");
    expect(unwritten).toContain("nothing is pending: add a changeset (`npm run changeset`)");
    expect(carriedRefusal({ packages: [], pending: false, version: "9.9.9" })).toContain(
      "No manifest under `packages/` publishes a package",
    );
  });
});

describe("the names the notes write", () => {
  it("pass where no CHANGELOG.md names what no package publishes", () => {
    expect(
      unpublishedRefusal({
        unpublished: [
          { dir: "packages/core", names: [] },
          { dir: "packages/app", names: [] },
        ],
        version: "1.3.0",
      }),
    ).toBeNull();
  });

  it("are refused by each CHANGELOG.md that names one, every name beside it", () => {
    const refusal = unpublishedRefusal({
      unpublished: [
        { dir: "packages/core", names: ["GoneThing", "GoneView"] },
        { dir: "packages/app", names: [] },
      ],
      version: "1.3.0",
    });

    expect(refusal).toContain("    packages/core/CHANGELOG.md: `GoneThing`, `GoneView`\n");
    expect(refusal).not.toContain("packages/app");
    expect(refusal).toContain("`mise run version 1.3.0` again.");
  });
});

describe("a run of the script", () => {
  const workspaces = [];

  afterEach(() => {
    for (const workspace of workspaces.splice(0)) {
      rmSync(workspace, { force: true, recursive: true });
    }
  });

  /**
   * The environment every planted run starts from: no variable of an enclosing git or npm
   * command, which would point these at the repository the suite runs in, no configuration of the
   * machine's, an identity for the one commit, and npm told not to ask the registry for a newer
   * npm.
   */
  const environment = {
    ...Object.fromEntries(
      Object.entries(process.env).filter(
        ([name]) => !name.startsWith("GIT_") && !/^npm_/i.test(name),
      ),
    ),
    GIT_AUTHOR_EMAIL: "planted@example.invalid",
    GIT_AUTHOR_NAME: "planted",
    GIT_COMMITTER_EMAIL: "planted@example.invalid",
    GIT_COMMITTER_NAME: "planted",
    GIT_CONFIG_GLOBAL: devNull,
    GIT_CONFIG_NOSYSTEM: "1",
    npm_config_update_notifier: "false",
  };

  /**
   * The `npm` a planted run finds first on its PATH. It logs every command it is given to the file
   * `PLANTED_NPM_LOG` names and runs it with the real npm, found on `PLANTED_PATH`, but for
   * `install`, which it answers itself after logging the version each manifest carries:
   * successfully, or with a failure where `PLANTED_NPM_INSTALL_FAILS` is set.
   */
  const PLANTED_NPM = `#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";

const args = process.argv.slice(2);
const env = process.env;
appendFileSync(env.PLANTED_NPM_LOG, args.join(" ") + "\\n");

if (args[0] === "install") {
  const carried = ["core", "app"].map(
    (name) => JSON.parse(readFileSync("packages/" + name + "/package.json", "utf8")).version,
  );
  appendFileSync(env.PLANTED_NPM_LOG, "  the manifests carry " + carried.join(", ") + "\\n");
  if (env.PLANTED_NPM_INSTALL_FAILS === "1") {
    process.stderr.write("npm error code ETARGET\\nnpm error notarget No matching version found.\\n");
    process.exit(1);
  }
  process.exit(0);
}

const { status } = spawnSync("npm", args, { env: { ...env, PATH: env.PLANTED_PATH }, stdio: "inherit" });
process.exit(status ?? 1);
`;

  /** A package's README whose generated block publishes `names`, as the export tables state them. */
  const readmeOf = (names) =>
    [
      "# The planted package",
      "",
      "<!-- exports:start -->",
      "",
      "| Declared under | Values | Types |",
      "| --- | --- | --- |",
      `| rules | ${names.map((name) => `\`${name}\``).join(", ")} | none |`,
      "",
      "<!-- exports:end -->",
      "",
    ].join("\n");

  /**
   * A package's changelog before the release, Keep a Changelog's shape with prose above its
   * sections as this repository's open on, and `unreleased` written by hand under
   * `## [Unreleased]`.
   */
  const changelogOf = (name, unreleased = []) =>
    [
      ...INTRO,
      "## [Unreleased]",
      "",
      ...unreleased,
      ...(unreleased.length > 0 ? [""] : []),
      "## [1.2.2]",
      "",
      `- The ${name} before.`,
      "",
    ].join("\n");

  /**
   * A workspace at 1.2.2 with one pending changeset, a `minor` of `@planted/core` whose note has
   * a second paragraph, and a note the core's changelog holds by hand under `## [Unreleased]`, in
   * one commit on `main`, but for what `files` replaces (`null` leaves a file out).
   */
  const workspaceOf = (files = {}) => {
    const root = join(mkdtempSync(join(tmpdir(), "version-")), "planted");
    const bin = join(dirname(root), "bin");
    const npmLog = join(dirname(root), "npm.log");
    const git = (...args) =>
      execFileSync("git", args, { cwd: root, encoding: "utf8", env: environment });
    const write = (file, text) => {
      mkdirSync(dirname(join(root, file)), { recursive: true });
      writeFileSync(join(root, file), text);
    };
    const config = JSON.parse(readFileSync(join(ROOT, ".changeset", "config.json"), "utf8"));

    workspaces.push(dirname(root));
    mkdirSync(root);
    mkdirSync(bin);
    writeFileSync(join(bin, "npm"), PLANTED_NPM, { mode: 0o755 });

    for (const file of [
      join("release", "version.mjs"),
      join("release", "release.mjs"),
      join("release", "changelogNames.mjs"),
      join("check", "ci.mjs"),
      join("lib", "directRun.mjs"),
    ]) {
      mkdirSync(dirname(join(root, "scripts", file)), { recursive: true });
      cpSync(join(import.meta.dirname, "..", file), join(root, "scripts", file));
    }

    symlinkSync(join(ROOT, "node_modules"), join(root, "node_modules"), "dir");

    const planted = {
      ".changeset/README.md": "The directory's own documentation.\n",
      ".changeset/a-new-thing.md":
        '---\n"@planted/core": minor\n---\n\nA new thing.\n\nIts second paragraph.\n',
      ".changeset/config.json": `${JSON.stringify({ ...config, fixed: [["@planted/app", "@planted/core"]] }, null, 2)}\n`,
      ".gitignore": "node_modules\n",
      // changesets finds an npm workspace by its lockfile, and reads nothing in it.
      "package-lock.json": `${JSON.stringify({ lockfileVersion: 3, name: "@planted/root", packages: {}, requires: true })}\n`,
      "package.json": `${JSON.stringify(
        {
          name: "@planted/root",
          private: true,
          scripts: { changeset: "changeset", version: "changeset version" },
          workspaces: ["packages/*"],
        },
        null,
        2,
      )}\n`,
      "packages/app/CHANGELOG.md": changelogOf("app"),
      "packages/app/package.json": `${JSON.stringify(PACKAGES[1].manifest, null, 2)}\n`,
      "packages/core/CHANGELOG.md": changelogOf("core", ["- The core's hand-written thing."]),
      "packages/core/package.json": `${JSON.stringify(PACKAGES[0].manifest, null, 2)}\n`,
      ...files,
    };

    for (const [file, text] of Object.entries(planted)) {
      if (text !== null) {
        write(file, text);
      }
    }

    git("init", "--quiet", "--initial-branch=main");
    git("add", "--all");
    git("-c", "commit.gpgsign=false", "commit", "--quiet", "--message", "planted");

    return {
      /**
       * Every file of the tree as it stands (a tracked file the run deleted as `null`), the index
       * and every ref git holds, to compare two runs by.
       */
      state: () => ({
        files: git("ls-files", "--cached", "--others", "--exclude-standard")
          .split("\n")
          .filter(Boolean)
          .map((file) => [
            file,
            existsSync(join(root, file)) ? readFileSync(join(root, file), "utf8") : null,
          ]),
        index: git("ls-files", "--stage"),
        refs: git("for-each-ref"),
      }),
      git,
      /** Every command the planted npm was given, in order, with what an install found beside it. */
      npmCalls: () =>
        existsSync(npmLog) ? readFileSync(npmLog, "utf8").split("\n").filter(Boolean) : [],
      read: (file) => readFileSync(join(root, file), "utf8"),
      root,
      run: (args, variables = {}) =>
        spawnSync(process.execPath, [join("scripts", "release", "version.mjs"), ...args], {
          cwd: root,
          encoding: "utf8",
          env: {
            ...environment,
            PATH: `${bin}:${environment.PATH}`,
            PLANTED_NPM_LOG: npmLog,
            PLANTED_PATH: environment.PATH,
            ...variables,
          },
        }),
      write,
    };
  };

  /** Today, as a run dates a release: in UTC. */
  const today = () => new Date().toISOString().slice(0, 10);

  it("refuses a release the changesets do not lead to, and writes nothing", () => {
    const { run, state } = workspaceOf();
    const before = state();
    const refused = run(["1.2.3"]);

    expect(refused.status).toBe(1);
    expect(refused.stderr).toContain(
      "The changesets say 1.3.0, the release says 1.2.3: nothing was written.",
    );
    expect(state()).toEqual(before);
  }, 30_000);

  it("writes the bump and dates each package's notes with no hand edit, and runs no git command that writes", () => {
    const { git, npmCalls, read, root, run, state } = workspaceOf();
    const refs = state().refs;
    const commit = git("rev-parse", "--short=7", "HEAD").trim();
    const from = today();
    const written = run(["1.3.0"]);
    const to = today();

    expect(written.stderr).toBe("");
    expect(written.status).toBe(0);
    // The lockfile is written last, once `changeset version` moved every manifest: a version
    // commit whose lockfile names the versions before it fails `npm ci`.
    expect(npmCalls()).toEqual([
      expect.stringMatching(/^run changeset -- status --output \S+plan\.json$/),
      "run version",
      "install --package-lock-only --ignore-scripts --no-audit --no-fund",
      "  the manifests carry 1.3.0, 1.3.0",
    ]);
    expect(written.stdout).toContain(
      "version: npm install --package-lock-only --ignore-scripts --no-audit --no-fund",
    );
    expect(written.stdout).toContain(
      "version: every package carries 1.3.0, and each CHANGELOG.md holds its notes under `## [1.3.0]`.",
    );
    expect(written.stdout).toContain("commit it as `version: Release v1.3.0`");
    expect(written.stdout).toContain("run `mise run release 1.3.0`");
    expect(JSON.parse(read("packages/core/package.json")).version).toBe("1.3.0");
    // The `fixed` group moves together, and the exact pin follows its sibling.
    expect(JSON.parse(read("packages/app/package.json"))).toMatchObject({
      peerDependencies: { "@planted/core": "1.3.0" },
      version: "1.3.0",
    });
    expect(existsSync(join(root, ".changeset", "a-new-thing.md"))).toBe(false);

    const core = read("packages/core/CHANGELOG.md");
    const date = /^## \[1\.3\.0\] - (\d{4}-\d{2}-\d{2})$/m.exec(core)?.[1];

    expect([from, to]).toContain(date);
    // changesets' section, taken out of where changesets wrote it above the prose, and the note
    // written by hand, both under the dated section; `## [Unreleased]` is left empty.
    expect(core).toBe(
      [
        ...INTRO,
        "## [Unreleased]",
        "",
        `## [1.3.0] - ${date}`,
        "",
        "### Minor Changes",
        "",
        `- ${commit}: A new thing.`,
        "  ",
        "  Its second paragraph.",
        "",
        "- The core's hand-written thing.",
        "",
        "## [1.2.2]",
        "",
        "- The core before.",
        "",
      ].join("\n"),
    );
    // A package with no changeset of its own is noted with the dependency it moved.
    expect(read("packages/app/CHANGELOG.md")).toBe(
      [
        ...INTRO,
        "## [Unreleased]",
        "",
        `## [1.3.0] - ${date}`,
        "",
        "### Patch Changes",
        "",
        `- Updated dependencies [${commit}]`,
        "  - @planted/core@1.3.0",
        "",
        "## [1.2.2]",
        "",
        "- The app before.",
        "",
      ].join("\n"),
    );
    expect(state().refs).toBe(refs);
    expect(git("diff", "--cached", "--name-only")).toBe("");
  }, 30_000);

  it("changes nothing run again, the notes already dated", () => {
    const { run, state } = workspaceOf();

    expect(run(["1.3.0"]).status).toBe(0);

    const before = state();
    const again = run(["1.3.0"]);

    expect(again.stderr).toBe("");
    expect(again.status).toBe(0);
    expect(again.stdout).not.toContain("notes 1.3.0 under its own section");
    expect(state()).toEqual(before);
  }, 30_000);

  it("refuses a package that carries the release with nothing to note for it", () => {
    const { run } = workspaceOf({
      ".changeset/a-new-thing.md": null,
      "packages/app/package.json": `${JSON.stringify({ ...PACKAGES[1].manifest, version: "1.3.0" })}\n`,
      "packages/core/CHANGELOG.md": changelogOf("core"),
      "packages/core/package.json": `${JSON.stringify({ ...PACKAGES[0].manifest, version: "1.3.0" })}\n`,
    });
    const refused = run(["1.3.0"]);

    expect(refused.status).toBe(1);
    expect(refused.stderr).toContain(
      "A package's CHANGELOG.md holds no notes under `## [1.3.0]`, the section its tag carries",
    );
    expect(refused.stderr).toContain("    packages/app/CHANGELOG.md\n");
    expect(refused.stderr).toContain("    packages/core/CHANGELOG.md\n");
  }, 30_000);

  it("writes the lockfile again run again, which changes nothing where it is written already", () => {
    const { npmCalls, run } = workspaceOf();

    expect(run(["1.3.0"]).status).toBe(0);

    const before = npmCalls().length;

    expect(run(["1.3.0"]).status).toBe(0);
    expect(npmCalls().slice(before)).toEqual([
      "install --package-lock-only --ignore-scripts --no-audit --no-fund",
      "  the manifests carry 1.3.0, 1.3.0",
    ]);
  }, 30_000);

  it("refuses where npm cannot write the lockfile, the bump and the notes kept for a run again", () => {
    const { read, run } = workspaceOf();
    const refused = run(["1.3.0"], { PLANTED_NPM_INSTALL_FAILS: "1" });

    expect(refused.status).toBe(1);
    expect(refused.stderr).toContain("npm error code ETARGET");
    expect(refused.stderr).toContain(
      "`npm install --package-lock-only --ignore-scripts --no-audit --no-fund` failed (npm said why above)",
    );
    expect(refused.stderr).toContain("then run `mise run version 1.3.0` again");
    expect(JSON.parse(read("packages/core/package.json")).version).toBe("1.3.0");
    expect(read("packages/core/CHANGELOG.md")).toMatch(/^## \[1\.3\.0\] - /m);
  }, 30_000);

  it("refuses notes that name what no package publishes, by each name, and passes once they are fixed", () => {
    const { npmCalls, read, run, write } = workspaceOf({
      ".changeset/a-new-thing.md":
        '---\n"@planted/core": minor\n---\n\nA new `CoreThing`, which takes `false` and a `retry_after`, beside `GoneThing` and `<GoneView>`.\n',
      "packages/core/README.md": readmeOf(["CoreThing"]),
    });
    const refused = run(["1.3.0"]);

    expect(refused.status).toBe(1);
    expect(refused.stderr).toContain(
      "The notes of 1.3.0 name, in backticks as an export is named, what no package publishes:",
    );
    // A published name, a word in lower case and a wire name are no export to look for.
    expect(refused.stderr).toContain("    packages/core/CHANGELOG.md: `GoneThing`, `GoneView`\n");
    expect(refused.stderr).toContain("NOT_AN_EXPORT (`scripts/release/changelogNames.mjs`)");
    // The lockfile waits for notes that stand.
    expect(npmCalls().some((call) => call.startsWith("install "))).toBe(false);

    write(
      "packages/core/CHANGELOG.md",
      read("packages/core/CHANGELOG.md").replace(", beside `GoneThing` and `<GoneView>`", ""),
    );

    const again = run(["1.3.0"]);

    expect(again.stderr).toBe("");
    expect(again.status).toBe(0);
    expect(npmCalls().filter((call) => call.startsWith("install "))).toHaveLength(1);
  }, 30_000);

  it("refuses where nothing is pending and the packages carry another version", () => {
    const { run } = workspaceOf({ ".changeset/a-new-thing.md": null });
    const refused = run(["1.3.0"]);

    expect(refused.status).toBe(1);
    expect(refused.stderr).toContain("The changesets say 1.2.2, the release says 1.3.0.");
    expect(refused.stderr).toContain("nothing is pending");
  }, 30_000);

  it("refuses no version, two, and one that is no release", () => {
    const { run } = workspaceOf();

    for (const args of [[], ["1.3.0", "1.3.1"], ["1.3"], ["v1.3.0"]]) {
      const refused = run(args);

      expect(refused.status, args.join(" ")).toBe(1);
      expect(refused.stderr).toContain("`mise run version` takes one release version");
    }
  });
});
