import { execFileSync, spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { devNull, tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { afterEach, describe, expect, it } from "vite-plus/test";

import {
  accountRefusal,
  agentRefusal,
  ciRefusal,
  ciRunOf,
  durationOf,
  holdsChangesetsHeading,
  installLinesOf,
  isOtpChallenge,
  isPublishConflict,
  isReleaseVersion,
  latestRefusal,
  licenceFileOf,
  licenceGapOf,
  listedTagsOf,
  lockHolderOf,
  MIRROR,
  mainOf,
  mirrorRefusal,
  newerThan,
  notesOf,
  optionsOf,
  packagesIn,
  planOf,
  publishOrderOf,
  pushArgumentsOf,
  refusalsOf,
  registryOf,
  registryRefusals,
  siblingsRefusal,
  tagMessageOf,
  tagsRefusal,
  waitForMirror,
  waitOf,
} from "./release.mjs";

/**
 * The release, `scripts/release.mjs`: what it refuses, in what order it does what it does, and how
 * a run that stopped is taken up again.
 *
 * A release publishes, and a publish is the one action here that cannot be taken back, so a
 * refusal that stops firing is found by a consumer. A run of the script reads the repository it
 * stands in, which is dirty or clean by the hour, so each rule is held first on what a run reads:
 * a manifest, its licence text, a status, the changesets, the remote's `main`, the siblings and
 * their pins, the install lines, CI's runs, the tags here, on the remote and on the mirror, the
 * registry and the npm account.
 *
 * The run is held as well, in repositories this suite plants, each with a copy of the script in
 * it, a bare repository as its `origin` that feeds a bare mirror on every push as mirror.yml does,
 * a sibling pinned in its `siblings.lock`, and a planted `depot` and `npm` first on its PATH: the
 * `depot` answers the CI run a file names, and the `npm` keeps a registry in a file, logs every
 * command it is given, and records how many tags `origin` and the mirror hold at each publish, so
 * the order of the tag, the push, the publish and the wait is read off what it logged.
 */

/** A licence copied from its template before the publisher filled it in. */
const TEMPLATE_LICENCE =
  "PLANTED LICENSE\nVersion 1.0, [DATE]\n\nCopyright (c) [YEAR] the planted holder.\n";

/** The terms a ready repository states. */
const LICENCE_TEXT = "Copyright (c) the planted holder. Permission is granted on these terms.\n";

/** The maplibre-gl the planted elements' worker is built from. */
const WORKER = "6.14.0";

/** The commit a ready repository stands on, another one, and the siblings at their pins. */
const HEAD = "4f6c1d2e8a9b0c3d5e7f9a1b2c3d4e5f6a7b8c9d";
const ELSEWHERE = "9f8e7d6c5b4a39281706f5e4d3c2b1a098765432";
const SCHEMAS = "8e7d6c5b4a39281706f5e4d3c2b1a09876543219";
const SIBLINGS = [
  {
    dirty: false,
    head: "0a1b2c3d4e5f60718293a4b5c6d7e8f901234567",
    name: "ai",
    pin: "0a1b2c3d4e5f60718293a4b5c6d7e8f901234567",
  },
  { dirty: false, head: SCHEMAS, name: "schemas", pin: SCHEMAS },
];

/** The tag objects a release made for the planted train, and one made apart from them. */
const OBJECT_CORE = "1b2c3d4e5f60718293a4b5c6d7e8f9012345678a";
const OBJECT_APP = "2c3d4e5f60718293a4b5c6d7e8f9012345678ab1";
const OTHER = "3d4e5f60718293a4b5c6d7e8f9012345678ab1c2";

/** The release the planted train makes. */
const VERSION = "1.2.3";

/** A package's changelog, Keep a Changelog's shape, with notes for the release. */
const changelogOf = (name) =>
  [
    "# Changelog",
    "",
    "## [Unreleased]",
    "",
    `## [${VERSION}] - 2026-11-26`,
    "",
    "### Added",
    "",
    `- The ${name}'s first thing.`,
    "",
    "## [1.2.2]",
    "",
    "- Before.",
    "",
  ].join("\n");

/** The planted train: `@planted/app` peers `@planted/core`, so it publishes after it. */
const PACKAGES = [
  {
    changelog: changelogOf("core"),
    dir: "packages/core",
    manifest: { name: "@planted/core", version: VERSION },
    name: "@planted/core",
    version: VERSION,
  },
  {
    changelog: changelogOf("app"),
    dir: "packages/app",
    manifest: {
      name: "@planted/app",
      peerDependencies: { "@planted/core": VERSION },
      version: VERSION,
    },
    name: "@planted/app",
    version: VERSION,
  },
];
const [CORE_TAG, APP_TAG] = ["@planted/core@1.2.3", "@planted/app@1.2.3"];
const TAGS = [CORE_TAG, APP_TAG];

/** Where none of the release's tags stands yet. */
const UNTAGGED = TAGS.map((tag) => ({
  inClone: undefined,
  onMirror: undefined,
  onRemote: undefined,
  tag,
}));

/** Where a run that stopped after the push finds them: here, on the remote and on the mirror. */
const TAGGED = [
  {
    inClone: { commit: HEAD, object: OBJECT_CORE },
    onMirror: { commit: HEAD, object: OBJECT_CORE },
    onRemote: { commit: HEAD, object: OBJECT_CORE },
    tag: CORE_TAG,
  },
  {
    inClone: { commit: HEAD, object: OBJECT_APP },
    onMirror: { commit: HEAD, object: OBJECT_APP },
    onRemote: { commit: HEAD, object: OBJECT_APP },
    tag: APP_TAG,
  },
];

/** What a run reads of a repository that is ready to release, nothing tagged or published yet. */
const ready = {
  account: { role: "developer", user: "planted" },
  branch: "main",
  changesetEntries: ["README.md", "config.json"],
  ci: { id: "run_1", status: "finished" },
  head: HEAD,
  installLines: [
    {
      file: "packages/elements/README.md",
      words: ["@mountaya/elements", `maplibre-gl@${WORKER}`, "@mountaya/client"],
    },
  ],
  licenceText: LICENCE_TEXT,
  manifest: { license: "MIT", name: "@planted/root" },
  mirror: MIRROR,
  mirrorFailure: undefined,
  mirrorSeconds: 600,
  node: "26.9.0",
  packages: PACKAGES,
  pinnedNode: "26.9.0",
  registry: new Map([
    ["@planted/core", { latest: "0.0.0-stage", versions: ["0.0.0-stage", "1.2.2"] }],
    ["@planted/app", { absent: true, latest: undefined, versions: [] }],
  ]),
  remote: "origin",
  remoteFailure: undefined,
  remoteMain: HEAD,
  remoteUrl: "https://example.invalid/planted.git",
  siblings: SIBLINGS,
  status: "",
  tags: UNTAGGED,
  version: VERSION,
  workerVersion: WORKER,
};

/** The first line of each refusal a read draws. */
const headsOf = (read) => refusalsOf(read).map((refusal) => refusal.split("\n")[0]);

describe("a repository that is ready", () => {
  it("is refused nothing", () => {
    expect(refusalsOf(ready)).toEqual([]);
  });

  it("holds the directory's own README and its configuration as no pending changeset", () => {
    expect(
      refusalsOf({ ...ready, changesetEntries: ["README.md", "config.json", "notes.txt"] }),
    ).toEqual([]);
  });

  it("reads a status of blank lines as a clean tree", () => {
    expect(refusalsOf({ ...ready, status: "\n" })).toEqual([]);
  });

  it("is refused nothing where a run stopped after the push, everything on this commit", () => {
    expect(refusalsOf({ ...ready, tags: TAGGED })).toEqual([]);
  });
});

describe("the licence", () => {
  it("is not stated by a manifest that reads UNLICENSED, whatever its text holds", () => {
    for (const licenceText of [LICENCE_TEXT, TEMPLATE_LICENCE, undefined]) {
      const refusals = refusalsOf({ ...ready, licenceText, manifest: { license: "UNLICENSED" } });

      expect(refusals).toHaveLength(1);
      expect(refusals[0]).toContain(
        "The licence is not ready to publish under: the root manifest reads `UNLICENSED`, which grants no licence.",
      );
      expect(refusals[0]).toContain("Fix: write the terms, every field filled in, into the file");
    }
  });

  it("is not stated while the text the manifest names holds an unfilled field", () => {
    for (const [license, file] of [
      ["MIT", "LICENSE"],
      ["SEE LICENSE IN LICENSE.txt", "LICENSE.txt"],
    ]) {
      expect(licenceGapOf({ licenceText: TEMPLATE_LICENCE, manifest: { license } })).toBe(
        `the root manifest reads \`${license}\` and ${file} still holds the unfilled field \`[DATE]\``,
      );
      expect(
        refusalsOf({ ...ready, licenceText: TEMPLATE_LICENCE, manifest: { license } }),
      ).toHaveLength(1);
    }
  });

  it.each([
    ["a date", "[DATE]"],
    ["a year", "[YEAR]"],
    ["a year in French", "[ANNÉE]"],
    ["a version", "[X.Y.Z]"],
  ])("reads %s left blank as an unfilled field", (_what, field) => {
    expect(
      licenceGapOf({ licenceText: `${LICENCE_TEXT}Version ${field}\n`, manifest: ready.manifest }),
    ).toBe(
      `the root manifest reads \`MIT\` and LICENSE still holds the unfilled field \`${field}\``,
    );
  });

  it("reads no bracket a licence writes as prose for an unfilled field", () => {
    // The control: legal text brackets a word in lower case, a reference or a citation, and a
    // rule that refused every bracket would refuse a licence nobody left unfinished.
    for (const prose of ["[Updated 2023-01]", "section [a]", "[1]", "[sic]", "[ ]"]) {
      expect(
        licenceGapOf({ licenceText: `${LICENCE_TEXT}${prose}\n`, manifest: ready.manifest }),
        prose,
      ).toBeNull();
    }
  });

  it.each([
    ["SEE LICENSE IN LICENSE.txt", "LICENSE.txt"],
    ["  SEE LICENSE IN LICENCE.md  ", "LICENCE.md"],
    ["MIT", "LICENSE"],
    ["(MIT OR Apache-2.0)", "LICENSE"],
    [undefined, "LICENSE"],
  ])("reads the terms `%s` names in %s", (license, file) => {
    expect(licenceFileOf(license)).toBe(file);
  });

  it("holds this repository's own terms stated", () => {
    // The control that the rule and the tree agree: the root's licence passes the rule a release
    // is refused by, so a release stops on that rule only when somebody breaks the terms.
    const root = join(import.meta.dirname, "..");
    const manifest = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
    const licenceText = readFileSync(join(root, licenceFileOf(manifest.license)), "utf8");

    expect(licenceGapOf({ licenceText, manifest })).toBeNull();
  });

  it("words what a publish would ship in a sentence true of every gap, with no count", () => {
    const gaps = [
      { licenceText: LICENCE_TEXT, manifest: {} },
      { licenceText: LICENCE_TEXT, manifest: { license: "UNLICENSED" } },
      { licenceText: undefined, manifest: ready.manifest },
      { licenceText: TEMPLATE_LICENCE, manifest: ready.manifest },
    ];

    for (const gap of gaps) {
      const [refusal] = refusalsOf({ ...ready, ...gap });

      expect(refusal).not.toContain("all rights reserved");
      expect(refusal).not.toMatch(/\b(?:six|6) packages\b/);
      expect(refusal).toContain("without terms a consumer can embed under");
    }
  });

  it.each([
    ["no `license` member", {}],
    ["a blank one", { license: "  " }],
    ["one that is no string", { license: { type: "MIT" } }],
    ["a null one", { license: null }],
  ])("is not stated by a manifest with %s", (_what, manifest) => {
    expect(licenceGapOf({ licenceText: LICENCE_TEXT, manifest })).toBe(
      "the root manifest states no `license`",
    );
    expect(refusalsOf({ ...ready, manifest })).toHaveLength(1);
  });

  it("is not stated where the manifest names terms and their text is missing or empty", () => {
    for (const licenceText of [undefined, "", " \n"]) {
      expect(licenceGapOf({ licenceText, manifest: ready.manifest })).toBe(
        "the root manifest reads `MIT` and LICENSE, which holds its terms, is missing or empty",
      );
      expect(
        licenceGapOf({ licenceText, manifest: { license: "SEE LICENSE IN LICENSE.txt" } }),
      ).toBe(
        "the root manifest reads `SEE LICENSE IN LICENSE.txt` and LICENSE.txt, which holds its terms, is missing or empty",
      );
    }
  });
});

describe("the working tree", () => {
  it("is refused with every path it lists, a file nobody tracked among them", () => {
    const refusals = refusalsOf({ ...ready, status: " M package.json\n?? scripts/new.mjs\n" });

    expect(refusals).toHaveLength(1);
    expect(refusals[0]).toContain("The working tree has 2 uncommitted change(s).");
    expect(refusals[0]).toContain("     M package.json");
    expect(refusals[0]).toContain("    ?? scripts/new.mjs");
    expect(refusals[0]).toContain("Fix: commit or stash, then re-run.");
  });

  it("shows ten paths and counts the rest", () => {
    const status = Array.from({ length: 13 }, (_, index) => ` M file-${index}.ts`).join("\n");
    const [refusal] = refusalsOf({ ...ready, status });

    expect(refusal).toContain("The working tree has 13 uncommitted change(s).");
    expect(refusal).toContain(" M file-9.ts");
    expect(refusal).not.toContain("file-10.ts");
    expect(refusal).toContain("and 3 more");
  });
});

describe("the changesets", () => {
  it("are refused while one is pending, each by its path, naming the command that writes the bump", () => {
    const refusals = refusalsOf({
      ...ready,
      changesetEntries: ["README.md", "config.json", "a-new-entry.md", "a-fix.md"],
    });

    expect(refusals).toHaveLength(1);
    expect(refusals[0]).toContain("2 changeset(s) are still pending");
    expect(refusals[0]).toContain("    .changeset/a-new-entry.md");
    expect(refusals[0]).toContain("    .changeset/a-fix.md");
    expect(refusals[0]).not.toContain(".changeset/README.md");
    expect(refusals[0]).toContain("Fix: run `mise run version 1.2.3`");
    expect(refusals[0]).toContain("`version: Release v1.2.3`");
  });
});

describe("the runtime", () => {
  it("is refused where it is not the version mise.toml pins, naming both", () => {
    const refusals = refusalsOf({ ...ready, node: "24.0.0" });

    expect(refusals).toHaveLength(1);
    expect(refusals[0]).toContain("The release runs on Node 24.0.0 and `mise.toml` pins 26.9.0");
    expect(refusals[0]).toContain("Fix: switch to 26.9.0 (`mise run release` runs on it)");
  });

  it("is refused for a patch the pin does not name, since the pin is an exact release", () => {
    expect(refusalsOf({ ...ready, node: "26.9.1" })).toHaveLength(1);
  });

  it("is refused where mise.toml pins no Node, since then nothing names a runtime", () => {
    for (const pinnedNode of [undefined, ""]) {
      const refusals = refusalsOf({ ...ready, pinnedNode });

      expect(refusals).toHaveLength(1);
      expect(refusals[0]).toContain("`mise.toml` pins no exact Node");
    }
  });
});

describe("the branch", () => {
  it("is refused where it is not main, by its name", () => {
    expect(headsOf({ ...ready, branch: "feature/maps" })).toEqual([
      "The release stands on `feature/maps`, and a release",
    ]);
  });

  it("is refused where no branch is checked out", () => {
    expect(headsOf({ ...ready, branch: "HEAD" })).toEqual([
      "The release stands on no branch, and a release",
    ]);
  });
});

describe("the remote's main", () => {
  it("is refused where no remote of that name is configured, naming the remote to set", () => {
    const refusals = refusalsOf({ ...ready, remoteMain: undefined, remoteUrl: undefined });

    expect(refusals).toHaveLength(1);
    expect(refusals[0]).toContain("No remote named `origin` is configured");
    expect(refusals[0]).toContain("Fix: set the remote (`git remote add origin <url>`)");
  });

  it("is the remote the environment names where it names one", () => {
    const [refusal] = refusalsOf({
      ...ready,
      remote: "entire",
      remoteMain: undefined,
      remoteUrl: undefined,
    });

    expect(refusal).toContain("No remote named `entire` is configured");
  });

  it("is refused where asking the remote failed, with the reason it gave", () => {
    const refusals = refusalsOf({
      ...ready,
      remoteFailure: "fatal: unable to access the remote",
      remoteMain: undefined,
    });

    expect(refusals).toHaveLength(1);
    expect(refusals[0]).toContain(
      "Asking `origin` (https://example.invalid/planted.git) for its `main` and the release's tags failed: fatal: unable to access the remote",
    );
    expect(refusals[0]).toContain("Fix: reach the remote, then re-run.");
  });

  it("is refused where the remote holds no main", () => {
    const [refusal] = refusalsOf({ ...ready, remoteMain: "" });

    expect(refusal).toContain("`origin` (https://example.invalid/planted.git) holds no `main`");
  });

  it("is refused where the remote's main is another commit, naming both", () => {
    expect(headsOf({ ...ready, remoteMain: ELSEWHERE })).toEqual([
      "This commit (4f6c1d2e8a9b) is not the one `origin`'s `main` is at (9f8e7d6c5b4a).",
    ]);
  });
});

describe("the siblings the gate reads", () => {
  const withSchemas = (overrides) => [SIBLINGS[0], { ...SIBLINGS[1], ...overrides }];

  it("is refused where there is no siblings.lock, naming the command that writes it", () => {
    const refusals = refusalsOf({ ...ready, siblings: undefined });

    expect(refusals).toHaveLength(1);
    expect(refusals[0]).toContain("`siblings.lock` is missing");
    expect(refusals[0]).toContain("Fix: run `sh .agents/siblings pin`");
  });

  it("is refused where a sibling is at another commit than its pin, naming both", () => {
    const [refusal] = refusalsOf({ ...ready, siblings: withSchemas({ head: "1".repeat(40) }) });

    expect(refusal).toContain("A sibling the gate reads is not where CI tested this repository");
    expect(refusal).toContain(
      "    ../schemas: at 111111111111, and siblings.lock pins 8e7d6c5b4a39",
    );
  });

  it("is refused where a sibling holds uncommitted work, untracked files included", () => {
    const [refusal] = refusalsOf({ ...ready, siblings: withSchemas({ dirty: true }) });

    expect(refusal).toContain("    ../schemas: has uncommitted or untracked files");
  });

  it("is refused where a sibling is not checked out, or the lock pins nothing for it", () => {
    const [missing] = refusalsOf({ ...ready, siblings: withSchemas({ head: undefined }) });
    const [unpinned] = refusalsOf({ ...ready, siblings: withSchemas({ pin: undefined }) });

    expect(missing).toContain("    ../schemas: not checked out beside this repository");
    expect(unpinned).toContain("    ../schemas: siblings.lock pins no commit for it");
  });

  it("names every sibling out of place in one refusal, and passes each clean at its pin", () => {
    const refusal = siblingsRefusal([
      { ...SIBLINGS[0], dirty: true },
      { ...SIBLINGS[1], head: "2".repeat(40) },
    ]);

    expect(refusal).toContain("    ../ai: has uncommitted or untracked files");
    expect(refusal).toContain(
      "    ../schemas: at 222222222222, and siblings.lock pins 8e7d6c5b4a39",
    );
    expect(siblingsRefusal(SIBLINGS)).toBeNull();
  });
});

describe("the renderer's install lines", () => {
  it("are refused where one names maplibre-gl bare or at another version, each by its file", () => {
    const [refusal] = refusalsOf({
      ...ready,
      installLines: [
        { file: "packages/elements/README.md", words: ["@mountaya/elements", "maplibre-gl"] },
        { file: "packages/studio-react/README.md", words: ["maplibre-gl@6.10.0", "react"] },
        { file: "packages/elements-react/README.md", words: [`maplibre-gl@${WORKER}`] },
      ],
    });

    expect(refusal).toBe(
      [
        "An install line names maplibre-gl at another version than the one the elements' worker",
        `is built from (${WORKER}). A consumer who types it installs a renderer the worker does`,
        "not match, and every first map warns that the two differ.",
        "",
        "    packages/elements/README.md: maplibre-gl",
        "    packages/studio-react/README.md: maplibre-gl@6.10.0",
        "",
        `  Fix: write \`maplibre-gl@${WORKER}\` on each line, then re-run. Moving the pin is a step`,
        "       of its own: move the workspace's maplibre-gl, build the worker again, then",
        "       write the version it states on every install line.",
      ].join("\n"),
    );
  });

  it("pass the worker's own version, and a line that names no renderer", () => {
    expect(
      headsOf({
        ...ready,
        installLines: [
          { file: "README.md", words: [`maplibre-gl@${WORKER}`] },
          {
            file: "packages/studio-react/README.md",
            words: ["@maplibre/maplibre-gl-directions", "terra-draw-maplibre-gl-adapter", "react"],
          },
        ],
      }),
    ).toEqual([]);
  });

  it("are refused where the elements state no worker version, and pass where no line needs one", () => {
    expect(
      headsOf({
        ...ready,
        installLines: [{ file: "README.md", words: [`maplibre-gl@${WORKER}`] }],
        workerVersion: undefined,
      }),
    ).toEqual([
      "An install line names maplibre-gl, and the elements state no MAPLIBRE_WORKER_VERSION to",
    ]);
    expect(
      headsOf({
        ...ready,
        installLines: [{ file: "README.md", words: ["react"] }],
        workerVersion: undefined,
      }),
    ).toEqual([]);
  });

  it("are read from every fenced shell block, a wrapped line whole and a flag as no package", () => {
    const markdown = [
      "Install it with `npm install maplibre-gl` inline, which is prose and no line.",
      "",
      "```ts",
      'import "npm install nothing";',
      "```",
      "",
      "```bash",
      "npm install --save first \\",
      "  maplibre-gl@6.10.0 \\",
      "  third",
      "npm run build",
      "```",
      "",
      "```sh",
      "npm install maplibre-gl",
      "```",
    ].join("\n");

    expect(installLinesOf(markdown)).toEqual([
      ["first", "maplibre-gl@6.10.0", "third"],
      ["maplibre-gl"],
    ]);
    expect(installLinesOf("No fence here.")).toEqual([]);
  });
});

describe("CI on the commit", () => {
  /** What `depot ci run list --output json` prints: the runs of a commit, the newest first. */
  const runs = (...entries) => JSON.stringify(entries);

  it("is the newest run a push of a branch started, past the tags' runs and the gate's on uncommitted work", () => {
    // What Depot lists of a commit a release tagged: a run per tag, newer than the gate's, and
    // cancelled or finished by a workflow that is not the gate; and a run `depot ci run
    // --workflow` started on changes nobody committed, listed on the commit they sit on.
    expect(
      ciRunOf(
        runs(
          {
            ref: "refs/tags/@mountaya/client@0.1.0",
            run_id: "ent_tag",
            status: "cancelled",
            trigger: "push",
          },
          { ref: "refs/heads/main", run_id: "ent_api", status: "failed", trigger: "api" },
          { ref: "refs/heads/main", run_id: "ent_main", status: "finished", trigger: "push" },
          { ref: "refs/heads/main", run_id: "ent_older", status: "failed", trigger: "push" },
        ),
      ),
    ).toEqual({ id: "ent_main", status: "finished" });
  });

  it("is none where no run a push of a branch started is listed", () => {
    expect(
      ciRunOf(
        runs({
          ref: "refs/tags/@mountaya/client@0.1.0",
          run_id: "t",
          status: "finished",
          trigger: "push",
        }),
      ),
    ).toEqual({ status: "none" });
    expect(
      ciRunOf(runs({ ref: "refs/heads/main", run_id: "a", status: "finished", trigger: "api" })),
    ).toEqual({ status: "none" });
    expect(ciRunOf(runs({ run_id: "run_1", status: "finished" }))).toEqual({ status: "none" });
    expect(ciRunOf("[]")).toEqual({ status: "none" });
  });

  it("is a run of another branch at the same commit as well, and unknown where depot printed no list", () => {
    expect(
      ciRunOf(
        runs({ ref: "refs/heads/feature", run_id: "run_2", status: "running", trigger: "push" }),
      ),
    ).toEqual({ id: "run_2", status: "running" });
    expect(ciRunOf("not json").status).toBe("unknown");
    expect(ciRunOf('{"runs": []}').status).toBe("unknown");
  });

  it("passes a run that finished, and refuses every other, each with what to do", () => {
    const refusalOf = (ci) => ciRefusal({ ci, head: HEAD });

    expect(refusalOf({ id: "run_1", status: "finished" })).toBeNull();
    expect(refusalOf({ id: "run_1", status: "running" })).toContain(
      "CI is running on 4f6c1d2e8a9b (run run_1), and a release tags only a commit CI passed.",
    );
    expect(refusalOf({ id: "run_1", status: "queued" })).toContain(
      `\`depot ci run list --repo et/mountaya/sdk-typescript --sha ${HEAD}\``,
    );
    expect(refusalOf({ id: "run_1", status: "failed" })).toContain("`depot ci logs run_1`");
    expect(refusalOf({ id: "run_1", status: "cancelled" })).toContain(
      "CI cancelled on 4f6c1d2e8a9b",
    );
    expect(refusalOf({ status: "none" })).toContain(
      "CI never ran on 4f6c1d2e8a9b for a push of a branch",
    );
    expect(refusalOf({ status: "unknown", why: "depot is not installed" })).toContain(
      "Whether CI passed on 4f6c1d2e8a9b is not known: depot is not installed.",
    );
  });

  it("is refused among the others", () => {
    expect(headsOf({ ...ready, ci: { id: "run_1", status: "failed" } })).toEqual([
      "CI failed on 4f6c1d2e8a9b (run run_1), and a release tags only a commit CI passed.",
    ]);
  });
});

describe("the versions and the notes", () => {
  it("are refused where a package does not carry the release, naming the command that writes it", () => {
    const refusals = refusalsOf({ ...ready, version: "9.9.9" });
    const [versions] = refusals;

    expect(versions).toContain("A package does not carry 9.9.9");
    expect(versions).toContain("    @planted/core: 1.2.3");
    expect(versions).toContain("    @planted/app: 1.2.3");
    expect(versions).toContain(
      "Fix: run `mise run version 9.9.9`, commit it as `version: Release v9.9.9`",
    );
  });

  it("are refused where no package is published at all", () => {
    expect(headsOf({ ...ready, packages: [], tags: [] })).toEqual([
      "No manifest under `packages/` publishes a package, so the release would tag and publish",
    ]);
  });

  it("refuse a CHANGELOG.md with no notes for the release, saying where changesets wrote them", () => {
    const changesets = [
      "# Changelog",
      "",
      "## 1.2.3",
      "",
      "### Minor Changes",
      "",
      "- abc1234: A thing.",
      "",
      "The format follows Keep a Changelog.",
      "",
      "## [Unreleased]",
      "",
    ].join("\n");
    const [refusal, ...rest] = refusalsOf({
      ...ready,
      packages: [
        { ...PACKAGES[0], changelog: changesets },
        { ...PACKAGES[1], changelog: undefined },
      ],
    });

    expect(rest).toEqual([]);
    expect(refusal).toContain("A package's CHANGELOG.md holds no notes under `## [1.2.3]`");
    expect(refusal).toContain(
      "    packages/core/CHANGELOG.md: changesets wrote them under `## 1.2.3`, above the file's own sections",
    );
    expect(refusal).toContain("    packages/app/CHANGELOG.md: no such file");
    expect(holdsChangesetsHeading(changesets, "1.2.3")).toBe(true);
    expect(holdsChangesetsHeading(changesetOf("1.2.30"), "1.2.3")).toBe(false);
  });

  it("pass the notes of an undated section as well as of a dated one", () => {
    expect(
      refusalsOf({
        ...ready,
        packages: PACKAGES.map((pkg) => ({ ...pkg, changelog: "## [1.2.3]\n\n- Undated.\n" })),
      }),
    ).toEqual([]);
  });
});

/** A changelog that changesets wrote a version into. */
const changesetOf = (version) => `# Changelog\n\n## ${version}\n\n- A thing.\n`;

describe("the tags of the release", () => {
  const withCore = (place) => [{ ...UNTAGGED[0], ...place }, UNTAGGED[1]];

  it("pass where none stands anywhere, or each stands on this commit at one object everywhere", () => {
    expect(tagsRefusal({ head: HEAD, remote: "origin", tags: UNTAGGED })).toBeNull();
    expect(tagsRefusal({ head: HEAD, remote: "origin", tags: TAGGED })).toBeNull();
    // Made here and stopped before the push: the run takes it up.
    expect(
      tagsRefusal({
        head: HEAD,
        remote: "origin",
        tags: withCore({ inClone: { commit: HEAD, object: OBJECT_CORE } }),
      }),
    ).toBeNull();
  });

  it("are refused where one names another commit, here, on the remote or on the mirror", () => {
    const elsewhere = { commit: ELSEWHERE, object: OTHER };
    const refusal = tagsRefusal({
      head: HEAD,
      remote: "origin",
      tags: [
        { ...UNTAGGED[0], inClone: elsewhere },
        { ...UNTAGGED[1], onMirror: elsewhere, onRemote: elsewhere },
      ],
    });

    expect(refusal).toContain(`    ${CORE_TAG}: tagged here on 9f8e7d6c5b4a, not on this commit\n`);
    expect(refusal).toContain(`    ${APP_TAG}: \`origin\` holds it on 9f8e7d6c5b4a\n`);
    expect(refusal).toContain(`    ${APP_TAG}: the mirror holds it on 9f8e7d6c5b4a\n`);
    expect(refusal).toContain("release a version past it");
  });

  it("are refused where the copies on this commit are not one tag", () => {
    const here = { commit: HEAD, object: OBJECT_CORE };
    const apart = { commit: HEAD, object: OTHER };

    expect(
      tagsRefusal({ head: HEAD, remote: "origin", tags: withCore({ onRemote: here }) }),
    ).toContain(`    ${CORE_TAG}: \`origin\` holds it, and this clone does not\n`);
    expect(
      tagsRefusal({
        head: HEAD,
        remote: "origin",
        tags: withCore({ inClone: here, onRemote: apart }),
      }),
    ).toContain(`    ${CORE_TAG}: \`origin\` holds it at another object than this clone\n`);
    expect(
      tagsRefusal({
        head: HEAD,
        remote: "origin",
        tags: withCore({ inClone: here, onMirror: here }),
      }),
    ).toContain(`    ${CORE_TAG}: the mirror holds it, and \`origin\` does not\n`);
    expect(
      tagsRefusal({
        head: HEAD,
        remote: "origin",
        tags: withCore({ inClone: here, onMirror: apart, onRemote: here }),
      }),
    ).toContain(`    ${CORE_TAG}: the mirror holds it at another object than \`origin\`\n`);
    expect(
      tagsRefusal({ head: HEAD, remote: "origin", tags: withCore({ onRemote: here }) }),
    ).toContain("`git fetch origin tag <tag>`");
  });

  it("are refused where the mirror cannot be asked, which the wait needs", () => {
    expect(headsOf({ ...ready, mirrorFailure: "fatal: unable to access" })).toEqual([
      `Asking the mirror, ${MIRROR}, for the release's tags failed: fatal: unable to access`,
    ]);
  });
});

describe("the registry", () => {
  const holding = (core, app = { absent: true, latest: undefined, versions: [] }) =>
    new Map([
      ["@planted/core", core],
      ["@planted/app", app],
    ]);

  it("refuses a package it holds at the release that no tag on this commit stands for", () => {
    const refusals = registryRefusals({
      ...ready,
      registry: holding({ latest: VERSION, versions: ["1.2.2", VERSION] }),
    });

    expect(refusals).toHaveLength(1);
    expect(refusals[0]).toContain(
      "The registry holds a package at 1.2.3 that no tag on this commit stands for, so 1.2.3",
    );
    expect(refusals[0]).toContain("    @planted/core@1.2.3\n");
    expect(refusals[0]).toContain("Fix: release a version past 1.2.3.");
  });

  it("passes a package it holds at the release where the tag stands on this commit, here or on the remote", () => {
    const registry = holding({ latest: VERSION, versions: [VERSION] });
    const tag = { commit: HEAD, object: OBJECT_CORE };

    expect(
      registryRefusals({
        ...ready,
        registry,
        tags: [{ ...UNTAGGED[0], inClone: tag }, UNTAGGED[1]],
      }),
    ).toEqual([]);
    expect(
      registryRefusals({
        ...ready,
        registry,
        tags: [{ ...UNTAGGED[0], onRemote: tag }, UNTAGGED[1]],
      }),
    ).toEqual([]);
  });

  it("refuses a release behind one it holds, and counts no placeholder as a release", () => {
    const [behind] = registryRefusals({
      ...ready,
      registry: holding({ latest: "1.3.0", versions: ["1.3.0"] }),
    });

    expect(behind).toContain("The registry holds a package at a release past 1.2.3");
    expect(behind).toContain("    @planted/core: 1.3.0");
    expect(
      registryRefusals({
        ...ready,
        registry: holding({ latest: "9.0.0-stage", versions: ["0.0.0-stage", "9.0.0-stage"] }),
      }),
    ).toEqual([]);
  });

  it("refuses a package it cannot be asked about, by the reason npm gave", () => {
    const [refusal] = registryRefusals({
      ...ready,
      registry: holding({ failure: "npm error code ECONNRESET" }),
    });

    expect(refusal).toContain("    @planted/core: npm error code ECONNRESET");
    expect(refusal).toContain("`npm view @planted/core versions`");
  });
});

describe("the npm account", () => {
  it("is asked nothing of where nothing is left to publish", () => {
    expect(accountRefusal(undefined)).toBeNull();
  });

  it.each(["owner", "admin", "developer"])(
    "passes an account the organisation holds as %s",
    (role) => {
      expect(accountRefusal({ role, user: "planted" })).toBeNull();
    },
  );

  it("refuses an account npm is not logged in as, one with no role, and one it cannot ask about", () => {
    expect(accountRefusal({ failure: "npm error code ENEEDAUTH" })).toContain(
      "npm is logged in as nobody (`npm whoami`: npm error code ENEEDAUTH).",
    );
    expect(accountRefusal({ role: undefined, user: "stranger" })).toContain(
      "npm is logged in as stranger, which holds no role in the `mountaya` organisation",
    );
    expect(accountRefusal({ role: undefined, user: "stranger" })).toContain(
      "`npm org set mountaya stranger developer`",
    );
    expect(accountRefusal({ roleFailure: "npm error code E500", user: "planted" })).toContain(
      "Asking npm for planted's role in the `mountaya` organisation failed: npm error code E500",
    );
  });
});

describe("a repository that is not ready in every way", () => {
  it("is told every reason in one run, in the order of the header's list", () => {
    expect(
      headsOf({
        ...ready,
        account: { failure: "npm error code ENEEDAUTH" },
        branch: "feature",
        changesetEntries: ["README.md", "pending.md"],
        ci: { id: "run_1", status: "failed" },
        installLines: [{ file: "README.md", words: ["maplibre-gl"] }],
        manifest: { license: "UNLICENSED" },
        mirrorFailure: "fatal: no route",
        node: "24.0.0",
        registry: new Map([
          ["@planted/core", { latest: "10.0.0", versions: ["10.0.0"] }],
          ["@planted/app", { failure: "npm error code E500" }],
        ]),
        remoteMain: undefined,
        remoteUrl: undefined,
        siblings: undefined,
        status: "?? untracked.ts\n",
        tags: [{ ...UNTAGGED[0], inClone: { commit: ELSEWHERE, object: OTHER } }, UNTAGGED[1]],
        version: "9.9.9",
      }),
    ).toEqual([
      "The licence is not ready to publish under: the root manifest reads `UNLICENSED`, which grants no licence.",
      "The working tree has 1 uncommitted change(s). The release tags the commit it",
      "1 changeset(s) are still pending, so the versions on disk are not the ones the",
      "The release runs on Node 24.0.0 and `mise.toml` pins 26.9.0, so the tarballs would be",
      "The release stands on `feature`, and a release",
      "No remote named `origin` is configured, so nothing says this commit is the `main`",
      "An install line names maplibre-gl at another version than the one the elements' worker",
      "`siblings.lock` is missing, so nothing names the sibling commits CI tested this repository",
      "CI failed on 4f6c1d2e8a9b (run run_1), and a release tags only a commit CI passed.",
      "A package does not carry 9.9.9, so its tag and what the registry would serve under it",
      "A package's CHANGELOG.md holds no notes under `## [9.9.9]`, the section its tag carries",
      "A tag of the release stands where the release cannot take it up, and a released tag never",
      `Asking the mirror, ${MIRROR}, for the release's tags failed: fatal: no route`,
      "Asking the registry about a package failed, so nothing says what it holds of the release.",
      "The registry holds a package at a release past 9.9.9, so the release would go behind it.",
      "npm is logged in as nobody (`npm whoami`: npm error code ENEEDAUTH). npm answers a publish it is",
    ]);
  });

  it("words no refusal with an em dash", () => {
    const refusals = [
      ...refusalsOf({
        ...ready,
        account: { role: undefined, user: "stranger" },
        branch: "HEAD",
        changesetEntries: ["pending.md"],
        ci: { status: "none" },
        installLines: [{ file: "README.md", words: ["maplibre-gl@6.10.0"] }],
        licenceText: undefined,
        manifest: {},
        node: "24.0.0",
        siblings: undefined,
        status: Array.from({ length: 12 }, (_, index) => `?? file-${index}`).join("\n"),
        version: "9.9.9",
      }),
      ...refusalsOf({ ...ready, pinnedNode: undefined, workerVersion: undefined }),
      ...refusalsOf({ ...ready, remoteFailure: "fatal: no route", remoteMain: undefined }),
      ...refusalsOf({ ...ready, remoteMain: "" }),
      ...refusalsOf({ ...ready, remoteMain: "0".repeat(40) }),
      ...refusalsOf({ ...ready, siblings: [{ ...SIBLINGS[0], head: undefined }] }),
      ...refusalsOf({ ...ready, siblings: [{ ...SIBLINGS[0], dirty: true }] }),
      ...refusalsOf({ ...ready, account: { failure: "logged out" } }),
      ...refusalsOf({ ...ready, account: { roleFailure: "down", user: "planted" } }),
      ...["queued", "running", "failed", "cancelled", "unknown"].flatMap((status) =>
        refusalsOf({ ...ready, ci: { id: "run_1", status } }),
      ),
    ];

    expect(refusals.length).toBeGreaterThan(20);
    expect(refusals.join("\n")).not.toContain(String.fromCodePoint(0x2014));
  });
});

describe("the order the release publishes in", () => {
  it("puts each package after every package of the release it depends on, its peers included", () => {
    // `@planted/app` sorts first by name and peers `@planted/core`, so the order is the graph's.
    expect(publishOrderOf([...PACKAGES].reverse()).map(({ name }) => name)).toEqual([
      "@planted/core",
      "@planted/app",
    ]);
  });

  it("keeps the order of the names where nothing orders them, and places a cycle whole", () => {
    const loose = ["@planted/b", "@planted/a"].map((name) => ({ manifest: { name }, name }));
    const cycle = [
      { manifest: { dependencies: { "@planted/b": "1" }, name: "@planted/a" }, name: "@planted/a" },
      { manifest: { dependencies: { "@planted/a": "1" }, name: "@planted/b" }, name: "@planted/b" },
    ];

    expect(publishOrderOf(loose).map(({ name }) => name)).toEqual(["@planted/a", "@planted/b"]);
    expect(publishOrderOf(cycle).map(({ name }) => name)).toEqual(["@planted/a", "@planted/b"]);
  });

  it("publishes every package of this repository after the packages it pins", () => {
    // The control on the reader: the real manifests, so a dependency the order misread would
    // publish a package whose exact sibling pin names a version the registry lacks.
    const packages = packagesIn(join(import.meta.dirname, ".."));
    const names = packages.map(({ name }) => name);

    expect(names.length).toBeGreaterThan(1);
    expect(names[0]).toBe("@mountaya/client");

    for (const [index, { manifest }] of packages.entries()) {
      const pinned = Object.keys({ ...manifest.dependencies, ...manifest.peerDependencies }).filter(
        (name) => names.includes(name),
      );

      for (const name of pinned) {
        expect(names.indexOf(name), `${manifest.name} publishes after ${name}`).toBeLessThan(index);
      }
    }
  });
});

describe("a version", () => {
  it("is a release only as MAJOR.MINOR.PATCH with no leading zero, and no placeholder is one", () => {
    expect(["0.1.0", "1.2.3", "10.0.20"].every(isReleaseVersion)).toBe(true);
    expect(["0.0.0-stage", "1.2", "01.2.3", "v1.2.3", "1.2.3 ", ""].some(isReleaseVersion)).toBe(
      false,
    );
  });

  it("comes after another part by part, as numbers", () => {
    expect(newerThan("1.10.0", "1.9.9")).toBe(true);
    expect(newerThan("2.0.0", "1.99.99")).toBe(true);
    expect(newerThan("1.2.3", "1.2.3")).toBe(false);
    expect(newerThan("1.2.3", "1.2.4")).toBe(false);
  });
});

describe("the notes a tag carries", () => {
  const CHANGELOG = [
    "# Changelog",
    "",
    "## [Unreleased]",
    "",
    "- Next.",
    "",
    "## [1.2.3] - 2026-11-26",
    "",
    "### Added",
    "",
    "- A thing.",
    "",
    "## [1.2.30]",
    "",
    "- Another.",
    "",
  ].join("\n");

  it("are the lines under the version's heading, dated or not, up to the next version's", () => {
    expect(notesOf(CHANGELOG, "1.2.3")).toBe("### Added\n\n- A thing.");
    expect(notesOf("## [1.2.3]\n\n- Undated.\n", "1.2.3")).toBe("- Undated.");
  });

  it("are the version's alone, never a version its name begins, and nothing where it has no heading", () => {
    expect(notesOf(CHANGELOG, "1.2.30")).toBe("- Another.");
    expect(notesOf(CHANGELOG, "1.2")).toBe("");
    expect(notesOf("", "1.2.3")).toBe("");
  });

  it("follow the tag's name, which opens the message, and are left out where there are none", () => {
    expect(tagMessageOf({ notes: "- A thing.", tag: CORE_TAG })).toBe(
      `${CORE_TAG}\n\n- A thing.\n`,
    );
    expect(tagMessageOf({ notes: "", tag: CORE_TAG })).toBe(`${CORE_TAG}\n`);
  });
});

/** What `git ls-remote` prints of annotated tags: the tag object, then the commit it peels to. */
const listing = (entries) =>
  entries
    .map(([tag, object]) => `${object}\trefs/tags/${tag}\n${HEAD}\trefs/tags/${tag}^{}\n`)
    .join("");

describe("what a remote lists", () => {
  it("is each tag beside its own object and the commit its peeled line names", () => {
    const listed = listedTagsOf(
      `${listing([[CORE_TAG, OBJECT_CORE]])}${HEAD}\trefs/heads/main\n${OBJECT_APP} refs/tags/${APP_TAG}`,
    );

    expect([...listed]).toEqual([
      [CORE_TAG, { commit: HEAD, object: OBJECT_CORE }],
      // A tag with no peeled line is a commit itself.
      [APP_TAG, { commit: OBJECT_APP, object: OBJECT_APP }],
    ]);
  });

  it("is nothing where the remote printed nothing, and main is the branch's line alone", () => {
    expect(listedTagsOf("").size).toBe(0);
    expect(listedTagsOf("\n\n").size).toBe(0);
    expect(mainOf(`${OTHER}\trefs/heads/mainline\n${HEAD}\trefs/heads/main\n`)).toBe(HEAD);
    expect(mainOf(listing([[CORE_TAG, OBJECT_CORE]]))).toBe("");
  });
});

describe("the push", () => {
  it("names each tag as a whole ref, to the remote, in one push that is not atomic, which Entire refuses", () => {
    expect(pushArgumentsOf("origin", TAGS)).toEqual([
      "push",
      "origin",
      `refs/tags/${CORE_TAG}`,
      `refs/tags/${APP_TAG}`,
    ]);
  });
});

describe("what the registry answers", () => {
  it("is the versions it lists and the one latest names, a single version printed as a string", () => {
    expect(
      registryOf({
        status: 0,
        stdout: JSON.stringify({
          "dist-tags": { latest: "0.1.0" },
          versions: ["0.0.0-stage", "0.1.0"],
        }),
      }),
    ).toEqual({ latest: "0.1.0", versions: ["0.0.0-stage", "0.1.0"] });
    expect(
      registryOf({ status: 0, stdout: JSON.stringify({ "dist-tags": {}, versions: "0.1.0" }) }),
    ).toEqual({ latest: undefined, versions: ["0.1.0"] });
  });

  it("is a package it holds none of on a 404, and a failure on anything else", () => {
    expect(
      registryOf({
        status: 1,
        stderr: "npm error code E404\nnpm error 404 Not Found",
        stdout: '{"error":{"code":"E404"}}',
      }),
    ).toEqual({ absent: true, latest: undefined, versions: [] });
    expect(registryOf({ status: 1, stderr: "\nnpm error code ECONNRESET\n" })).toEqual({
      failure: "npm error code ECONNRESET",
    });
    expect(registryOf({ status: 0, stdout: "not json" })).toEqual({
      failure: "npm printed no package document",
    });
  });
});

describe("what npm answers a publish", () => {
  it("asks for a one-time code by its EOTP refusal", () => {
    expect(
      isOtpChallenge(
        "npm error code EOTP\nnpm error This operation requires a one-time password from your authenticator.",
      ),
    ).toBe(true);
    expect(isOtpChallenge("npm error code E500")).toBe(false);
  });

  it("refuses a version the registry holds already, which a read of it had not listed yet", () => {
    expect(
      isPublishConflict(
        "npm error code E403\nnpm error 403 You cannot publish over the previously published versions: 1.2.3.",
      ),
    ).toBe(true);
    expect(isPublishConflict("npm error code EPUBLISHCONFLICT")).toBe(true);
    expect(isPublishConflict("npm error code E404")).toBe(false);
  });
});

describe("a wait", () => {
  it("asks as many times as its length holds asks, and once where it never sleeps", () => {
    expect(waitOf(600, 15)).toEqual({ attempts: 40, intervalMs: 15_000 });
    expect(waitOf(60, 5)).toEqual({ attempts: 12, intervalMs: 5000 });
    expect(waitOf(0, 15).attempts).toBe(1);
    expect(waitOf(60, 0).attempts).toBe(1);
  });

  it("is named in minutes where it is whole minutes, and in seconds otherwise", () => {
    expect(durationOf(600)).toBe("10 minutes");
    expect(durationOf(60)).toBe("1 minute");
    expect(durationOf(90)).toBe("90 seconds");
    expect(durationOf(0)).toBe("0 seconds");
  });
});

describe("the wait for the mirror", () => {
  const MADE = new Map([
    [CORE_TAG, OBJECT_CORE],
    [APP_TAG, OBJECT_APP],
  ]);

  /**
   * A wait over answers given in turn, the last one repeated: each a listing, or an `Error` the
   * ask throws. It answers what the wait found, every interval it slept and every wait it told.
   */
  const waitOver = async (answers, attempts = 40) => {
    const slept = [];
    const told = [];
    let asked = 0;
    const found = await waitForMirror({
      ask: async () => {
        const answer = answers[Math.min(asked, answers.length - 1)];

        asked += 1;

        if (answer instanceof Error) {
          throw answer;
        }

        return answer;
      },
      attempts,
      intervalMs: 15_000,
      made: MADE,
      onWait: ({ attempt, missing }) => told.push({ attempt, missing }),
      sleep: async (ms) => {
        slept.push(ms);
      },
      tags: TAGS,
    });

    return { asked, found, slept, told };
  };

  const refusalOf = (found) =>
    mirrorRefusal({ ...found, mirror: MIRROR, remote: "origin", waited: "10 minutes" });

  it("ends at the first ask where the mirror lists every tag at its object", async () => {
    const { asked, found, slept } = await waitOver([
      listing([
        [CORE_TAG, OBJECT_CORE],
        [APP_TAG, OBJECT_APP],
      ]),
    ]);

    expect(found).toEqual({ astray: [], failure: undefined, missing: [] });
    expect(asked).toBe(1);
    expect(slept).toEqual([]);
    expect(refusalOf(found)).toBeNull();
  });

  it("asks again, fifteen seconds apart, until the mirror lists the tags it did not", async () => {
    const { asked, found, slept, told } = await waitOver([
      "",
      listing([[CORE_TAG, OBJECT_CORE]]),
      listing([
        [CORE_TAG, OBJECT_CORE],
        [APP_TAG, OBJECT_APP],
      ]),
    ]);

    expect(found.missing).toEqual([]);
    expect(asked).toBe(3);
    expect(slept).toEqual([15_000, 15_000]);
    expect(told).toEqual([
      { attempt: 1, missing: TAGS },
      { attempt: 2, missing: [APP_TAG] },
    ]);
  });

  it("gives up after its last ask, with no sleep after it, and the refusal says the release is done", async () => {
    const { asked, found, slept } = await waitOver([listing([[CORE_TAG, OBJECT_CORE]])]);

    expect(asked).toBe(40);
    expect(slept).toHaveLength(39);
    expect(found).toEqual({ astray: [], failure: undefined, missing: [APP_TAG] });

    const refusal = refusalOf(found);

    expect(refusal).toContain(
      `The mirror, ${MIRROR}, does not list every tag of the release after 10 minutes.`,
    );
    expect(refusal).toContain("The release itself is done");
    expect(refusal).toContain(`\n    ${APP_TAG}\n`);
    expect(refusal).toContain("`depot ci run list --repo et/mountaya/sdk-typescript`");
    expect(refusal).toContain("waits for the mirror alone");
  });

  it("counts an ask that failed as a mirror that lists nothing yet, and names the last failure", async () => {
    const unreachable = Object.assign(new Error("Command failed: git ls-remote"), {
      stderr:
        "fatal: could not read Username for 'https://github.com': terminal prompts disabled\n",
    });
    const { found } = await waitOver([unreachable], 3);

    expect(found.missing).toEqual(TAGS);
    expect(found.failure).toBe(
      "fatal: could not read Username for 'https://github.com': terminal prompts disabled",
    );
    expect(refusalOf(found)).toContain("Asking it last failed: fatal: could not read Username");
  });

  it("forgets a failure once the mirror answers again", async () => {
    const { found } = await waitOver([
      new Error("network down"),
      listing([
        [CORE_TAG, OBJECT_CORE],
        [APP_TAG, OBJECT_APP],
      ]),
    ]);

    expect(found).toEqual({ astray: [], failure: undefined, missing: [] });
  });

  it("ends at once where the mirror lists a tag at another object, which no wait changes", async () => {
    const { asked, found } = await waitOver([listing([[CORE_TAG, OTHER]])]);

    expect(asked).toBe(1);
    expect(found.astray).toEqual([{ listed: OTHER, made: OBJECT_CORE, tag: CORE_TAG }]);

    const refusal = refusalOf(found);

    expect(refusal).toContain("lists a tag of the release at another object than this clone made");
    expect(refusal).toContain(
      `    ${CORE_TAG}: ${OTHER.slice(0, 12)} there, ${OBJECT_CORE.slice(0, 12)} here`,
    );
    expect(refusal).toContain("never by force");
  });
});

describe("the latest version the registry serves", () => {
  it("is refused where it is not the release, naming the dist-tag and the staged publish that fix it", () => {
    const refusal = latestRefusal({
      astray: [
        { pkg: PACKAGES[0], state: { latest: "0.0.0-stage", versions: ["0.0.0-stage", VERSION] } },
        { pkg: PACKAGES[1], state: { latest: "0.0.0-stage", versions: ["0.0.0-stage"] } },
      ],
      version: VERSION,
    });

    expect(refusal).toContain("The registry does not serve 1.2.3 as `latest` of every package");
    expect(refusal).toContain("    @planted/core: `latest` is 0.0.0-stage\n");
    expect(refusal).toContain(
      "    @planted/app: `latest` is 0.0.0-stage, and 1.2.3 is not listed\n",
    );
    expect(refusal).toContain("`npm dist-tag add <name>@1.2.3 latest`");
    expect(refusal).toContain("`npm stage list <name>`");
    expect(latestRefusal({ astray: [], version: VERSION })).toBeNull();
  });
});

describe("the plan", () => {
  it("names the build, each tag, the push, the publish in dependency order and the wait", () => {
    const plan = planOf(ready).join("\n");

    expect(plan).toContain(
      "The release of the @mountaya/* packages at 1.2.3, from 4f6c1d2e8a9b on main:",
    );
    expect(plan).toContain(
      "  1. npm ci, the build, and `npm pack --dry-run` of each package, on this tree.",
    );
    expect(plan).toContain(`       ${CORE_TAG}\n       ${APP_TAG}`);
    expect(plan).toContain(
      "  3. The tags origin lacks, pushed to it (https://example.invalid/planted.git) in one push:",
    );
    expect(plan).toContain(
      "  4. Published to npm as planted, in dependency order:\n       @planted/core\n       @planted/app",
    );
    expect(plan).toContain(
      "     @planted/core's `latest` names 0.0.0-stage, a placeholder, which the publish moves to 1.2.3.",
    );
    expect(plan).toContain(
      `  5. A wait of up to 10 minutes until the mirror, ${MIRROR}, lists every tag:`,
    );
  });

  it("says what a run that stopped after the publish finds done", () => {
    const plan = planOf({
      ...ready,
      account: undefined,
      registry: new Map(
        PACKAGES.map(({ name }) => [name, { latest: VERSION, versions: [VERSION] }]),
      ),
      tags: TAGGED,
    }).join("\n");

    expect(plan).toContain("  1. Nothing to build: the registry holds every package at 1.2.3.");
    expect(plan).toContain("  2. Every tag is made here already, on 4f6c1d2e8a9b, and kept.");
    expect(plan).toContain("  3. origin holds every tag already.");
    expect(plan).toContain("  4. Nothing to publish: the registry holds every package at 1.2.3.");
  });
});

describe("the command line", () => {
  it("takes one release version, --check and --yes, and --credentials with no version", () => {
    expect(optionsOf(["1.2.3", "--check"])).toEqual({
      check: true,
      credentials: false,
      help: false,
      version: "1.2.3",
      yes: false,
    });
    expect(optionsOf(["--yes", "1.2.3"])).toMatchObject({
      check: false,
      version: "1.2.3",
      yes: true,
    });
    expect(optionsOf(["--help"]).help).toBe(true);
    expect(optionsOf(["--credentials"])).toEqual({
      check: false,
      credentials: true,
      help: false,
      yes: false,
    });
  });

  it("refuses no version, two, one that is no release, and an option it does not take", () => {
    expect(optionsOf([]).refusal).toContain("The release takes the version it releases");
    expect(optionsOf(["1.2.3", "1.2.4"]).refusal).toContain(
      "The release takes one version, and was given 1.2.3 and 1.2.4.",
    );
    expect(optionsOf(["1.2"]).refusal).toContain("`1.2` is no release version");
    expect(optionsOf(["1.2.3", "--dry-run"]).refusal).toContain(
      "`--dry-run` is no option of the release.",
    );
  });
});

describe("an agent's shell", () => {
  it("is refused the release, by the variable Claude Code sets in it", () => {
    expect(agentRefusal({ CLAUDECODE: "1" })).toContain(
      "The release runs in an agent's shell (`CLAUDECODE` is set), and a release is a person's",
    );
    expect(agentRefusal({ CLAUDECODE: "" })).toBeNull();
    expect(agentRefusal({})).toBeNull();
  });
});

describe("the release lock", () => {
  it("names the process that holds it, as every Mountaya release writes it", () => {
    expect(lockHolderOf("pid=4242\nrelease=sdk-typescript\n")).toBe("4242");
    expect(lockHolderOf("release=sdk-typescript\n")).toBeUndefined();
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
   * The environment every planted run starts from: no variable of an enclosing git command, which
   * would point these at the repository the suite runs in, no configuration of the machine's, an
   * identity for the commits and the tags, and no variable of npm's, of a release's or of an
   * agent's shell the suite was started under, which the release refuses to run in.
   */
  const environment = {
    ...Object.fromEntries(
      Object.entries(process.env).filter(
        ([name]) =>
          !name.startsWith("GIT_") &&
          !/^npm_/i.test(name) &&
          !name.startsWith("RELEASE_") &&
          name !== "CLAUDECODE",
      ),
    ),
    GIT_AUTHOR_EMAIL: "planted@example.invalid",
    GIT_AUTHOR_NAME: "planted",
    GIT_COMMITTER_EMAIL: "planted@example.invalid",
    GIT_COMMITTER_NAME: "planted",
    GIT_CONFIG_GLOBAL: devNull,
    GIT_CONFIG_NOSYSTEM: "1",
  };

  /**
   * The `npm` a planted run finds first on its PATH. It logs every command it is given, keeps the
   * registry in the file `PLANTED_REGISTRY` names, and records at each publish how many tags
   * `origin` and the mirror hold and which one-time code its environment carried. The variables
   * that change what it answers: `PLANTED_NPM_USER` (empty: logged out), `PLANTED_NPM_ROLE`
   * (empty: no role), `PLANTED_NPM_OTP` (the code a publish needs), `PLANTED_NPM_FAILS` (a
   * package whose publish fails), `PLANTED_NPM_STAGES` (a publish that stages and lists nothing)
   * and `PLANTED_REGISTRY_STALE` (a package the registry says it lacks until a publish of it is
   * refused as one over a version it holds).
   */
  const PLANTED_NPM = `#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const args = process.argv.slice(2);
const env = process.env;
const log = (line) => appendFileSync(env.PLANTED_NPM_LOG, line + "\\n");
const registry = () =>
  existsSync(env.PLANTED_REGISTRY) ? JSON.parse(readFileSync(env.PLANTED_REGISTRY, "utf8")) : {};
const fail = (code, message) => {
  process.stderr.write("npm error code " + code + "\\nnpm error " + message + "\\n");
  process.exit(1);
};
const tagsIn = (bare) =>
  execFileSync("git", ["--git-dir", bare, "for-each-ref", "--format=%(refname)", "refs/tags"], {
    encoding: "utf8",
  }).split("\\n").filter(Boolean).length;
const seen = (name) => env.PLANTED_REGISTRY + ".seen-" + name.replace(/\\W/g, "_");

log(args.join(" "));

if (args[0] === "whoami") {
  if (env.PLANTED_NPM_USER === "") fail("ENEEDAUTH", "This command requires you to be logged in.");
  process.stdout.write((env.PLANTED_NPM_USER ?? "planted") + "\\n");
} else if (args[0] === "org") {
  const role = env.PLANTED_NPM_ROLE ?? "developer";
  process.stdout.write(JSON.stringify(role === "" ? {} : { [args[3]]: role }) + "\\n");
} else if (args[0] === "view") {
  const stale = env.PLANTED_REGISTRY_STALE === args[1] && !existsSync(seen(args[1]));
  const document = stale ? undefined : registry()[args[1]];
  if (document === undefined) {
    process.stdout.write(JSON.stringify({ error: { code: "E404" } }) + "\\n");
    fail("E404", "404 Not Found - GET " + args[1]);
  }
  process.stdout.write(JSON.stringify(document) + "\\n");
} else if (args[0] === "publish") {
  const manifest = JSON.parse(readFileSync(join(args[args.indexOf("-w") + 1], "package.json"), "utf8"));
  if (env.PLANTED_NPM_OTP !== undefined && env.npm_config_otp !== env.PLANTED_NPM_OTP) {
    fail("EOTP", "This operation requires a one-time password from your authenticator.");
  }
  if (env.PLANTED_NPM_FAILS === manifest.name) fail("E500", "500 Internal Server Error");
  const all = registry();
  const document = all[manifest.name] ?? { "dist-tags": {}, versions: [] };
  if (document.versions.includes(manifest.version)) {
    writeFileSync(seen(manifest.name), "");
    fail("E403", "403 You cannot publish over the previously published versions: " + manifest.version + ".");
  }
  log("published " + manifest.name + "@" + manifest.version + " with " + tagsIn(env.PLANTED_ORIGIN) +
    " tag(s) on origin and " + tagsIn(env.PLANTED_MIRROR) + " on the mirror, code " + (env.npm_config_otp ?? "none"));
  if (env.PLANTED_NPM_STAGES !== "1") {
    document.versions.push(manifest.version);
    document["dist-tags"].latest = manifest.version;
  }
  all[manifest.name] = document;
  writeFileSync(env.PLANTED_REGISTRY, JSON.stringify(all));
}
`;

  /**
   * The `depot` a planted run finds first on its PATH: it logs what it is asked, and lists, before
   * the run a push of `main` started, a cancelled run of a tag pushed onto the commit and a failed
   * run of the gate on uncommitted work. The file `PLANTED_CI` names the status of the run of
   * `main` (`finished` where there is none, and no such run at all for `none`).
   */
  const PLANTED_DEPOT = `#!/usr/bin/env node
import { appendFileSync, existsSync, readFileSync } from "node:fs";

const env = process.env;
appendFileSync(env.PLANTED_DEPOT_LOG, process.argv.slice(2).join(" ") + "\\n");
const status = existsSync(env.PLANTED_CI) ? readFileSync(env.PLANTED_CI, "utf8").trim() : "finished";
const runs = [
  { ref: "refs/tags/@planted/core@1.2.3", run_id: "run_tag", status: "cancelled", trigger: "push" },
  { ref: "refs/heads/main", run_id: "run_api", status: "failed", trigger: "api" },
];
if (status !== "none") runs.push({ ref: "refs/heads/main", run_id: "run_1", status, trigger: "push" });
process.stdout.write(JSON.stringify(runs) + "\\n");
`;

  /**
   * A repository ready to release the planted train at 1.2.3 but for what `files` replaces (a value
   * of `null` leaves the file out), in one commit on `main` that a bare `origin` holds. `origin`
   * logs every ref a push updates and, unless the mirror is held, pushes every tag and `main` on
   * to a bare mirror, as mirror.yml does. Beside it stand a sibling `siblings.lock` pins, and the
   * planted `npm` and `depot` with the registry `registry` holds.
   */
  const repository = ({ files = {}, registry = {} } = {}) => {
    const workspace = mkdtempSync(join(tmpdir(), "release-"));
    const root = join(workspace, "planted");
    const origin = join(workspace, "origin.git");
    const mirror = join(workspace, "mirror.git");
    const sibling = join(workspace, "sib");
    const bin = join(workspace, "bin");
    const files_ = {
      held: join(workspace, "mirror-held"),
      ci: join(workspace, "ci"),
      depotLog: join(workspace, "depot.log"),
      npmLog: join(workspace, "npm.log"),
      pushes: join(workspace, "pushes.log"),
      registry: join(workspace, "registry.json"),
    };
    const gitIn =
      (dir) =>
      (...args) =>
        execFileSync("git", args, { cwd: dir, encoding: "utf8", env: environment });
    const git = gitIn(root);
    const write = (file, text) => {
      mkdirSync(dirname(join(root, file)), { recursive: true });
      writeFileSync(join(root, file), text);
    };

    workspaces.push(workspace);
    mkdirSync(root);
    mkdirSync(bin);
    writeFileSync(join(bin, "npm"), PLANTED_NPM, { mode: 0o755 });
    writeFileSync(join(bin, "depot"), PLANTED_DEPOT, { mode: 0o755 });
    writeFileSync(files_.registry, JSON.stringify(registry));

    mkdirSync(sibling);
    writeFileSync(join(sibling, "README.md"), "The planted sibling.\n");
    gitIn(sibling)("init", "--quiet", "--initial-branch=main");
    gitIn(sibling)("add", "--all");
    gitIn(sibling)("-c", "commit.gpgsign=false", "commit", "--quiet", "--message", "sibling");

    for (const file of ["release.mjs", "ci.mjs", join("lib", "directRun.mjs")]) {
      mkdirSync(dirname(join(root, "scripts", file)), { recursive: true });
      cpSync(join(import.meta.dirname, file), join(root, "scripts", file));
    }

    const planted = {
      ".agents/manifest.json": `${JSON.stringify({ siblings: ["sib"] })}\n`,
      ".changeset/README.md": "The directory's own documentation.\n",
      ".changeset/config.json": `${JSON.stringify({ fixed: [["@planted/app", "@planted/core"]] })}\n`,
      LICENSE: LICENCE_TEXT,
      "mise.toml": `[tools]\nnode = "${process.versions.node}"\n`,
      "package.json": JSON.stringify({ license: "MIT", name: "@planted/root", private: true }),
      "packages/app/CHANGELOG.md": changelogOf("app"),
      "packages/app/package.json": JSON.stringify(PACKAGES[1].manifest),
      "packages/core/CHANGELOG.md": changelogOf("core"),
      "packages/core/package.json": JSON.stringify(PACKAGES[0].manifest),
      "siblings.lock": `# The sibling commits CI tests this repository against.\nsib ${gitIn(sibling)("rev-parse", "HEAD").trim()}\n`,
      ...files,
    };

    for (const [file, text] of Object.entries(planted)) {
      if (text !== null) {
        write(file, text);
      }
    }

    // The branch is named, because the name `git init` gives one is a setting of the machine.
    git("init", "--quiet", "--initial-branch=main");
    git("add", "--all");
    git("-c", "commit.gpgsign=false", "commit", "--quiet", "--message", "version: Release v1.2.3");

    for (const bare of [origin, mirror]) {
      execFileSync("git", ["init", "--quiet", "--bare", "--initial-branch=main", bare], {
        env: environment,
      });
    }

    writeFileSync(
      join(origin, "hooks", "post-receive"),
      [
        "#!/bin/sh",
        `[ -e "${files_.held}" ] && exit 0`,
        `git push --quiet "${mirror}" 'refs/tags/*:refs/tags/*' 'refs/heads/main:refs/heads/main' 2>/dev/null`,
        "exit 0",
        "",
      ].join("\n"),
      { mode: 0o755 },
    );
    git("remote", "add", "origin", origin);
    git("push", "--quiet", "origin", "main");
    // Every ref a push updates from here on, so a test reads that no run pushed `main`.
    writeFileSync(
      join(origin, "hooks", "pre-receive"),
      [
        "#!/bin/sh",
        `while read -r old new ref; do echo "$ref" >>"${files_.pushes}"; done`,
        "",
      ].join("\n"),
      { mode: 0o755 },
    );

    const linesOf = (file) =>
      existsSync(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean) : [];
    const tagsIn = (bare) =>
      execFileSync(
        "git",
        ["--git-dir", bare, "for-each-ref", "--format=%(refname) %(objectname)", "refs/tags"],
        {
          encoding: "utf8",
          env: environment,
        },
      )
        .split("\n")
        .filter(Boolean);

    return {
      depotCalls: () => linesOf(files_.depotLog),
      git,
      hold: () => writeFileSync(files_.held, ""),
      /** The message of a tag as `bare` holds it, verbatim. */
      messageIn: (bare, tag) =>
        execFileSync("git", ["--git-dir", bare, "cat-file", "tag", `refs/tags/${tag}`], {
          encoding: "utf8",
          env: environment,
        }).replace(/^[\s\S]*?\n\n/, ""),
      mirror,
      /** Every command the planted npm was given, its publishes recorded beside them. */
      npmCalls: () => linesOf(files_.npmLog),
      origin,
      pushes: () => linesOf(files_.pushes),
      registry: () => JSON.parse(readFileSync(files_.registry, "utf8")),
      /** Lets the mirror take what `origin` receives again, and gives it what it missed. */
      release: () => {
        rmSync(files_.held, { force: true });
        execFileSync(
          "git",
          ["--git-dir", origin, "push", "--quiet", mirror, "refs/tags/*:refs/tags/*"],
          {
            env: environment,
          },
        );
      },
      root,
      run: (args, { input = "", variables = {} } = {}) =>
        spawnSync(process.execPath, [join("scripts", "release.mjs"), ...args], {
          cwd: root,
          encoding: "utf8",
          env: {
            ...environment,
            PATH: `${bin}:${environment.PATH}`,
            PLANTED_CI: files_.ci,
            PLANTED_DEPOT_LOG: files_.depotLog,
            PLANTED_MIRROR: mirror,
            PLANTED_NPM_LOG: files_.npmLog,
            PLANTED_ORIGIN: origin,
            PLANTED_REGISTRY: files_.registry,
            RELEASE_MIRROR_URL: mirror,
            RELEASE_POLL_SECONDS: "0",
            RELEASE_REGISTRY_POLL_SECONDS: "0",
            RELEASE_REGISTRY_WAIT_SECONDS: "0",
            RELEASE_WAIT_SECONDS: "0",
            ...variables,
          },
          input,
        }),
      setCi: (status) => writeFileSync(files_.ci, status),
      tagsIn,
      write,
    };
  };

  /**
   * The first line of each refusal a run printed, in the order it printed them, read past what git
   * and npm wrote before the run stopped. A refusal opens at the margin, and the paths and the fix
   * beneath it are indented.
   */
  const refusalsIn = (stderr) =>
    stderr
      .slice(Math.max(0, stderr.lastIndexOf("\nrelease: refusing to release")))
      .trim()
      .split("\n\n")
      .filter((block) => !block.startsWith(" ") && !block.startsWith("release:"))
      .map((block) => block.split("\n")[0]);

  /** The commands of the planted npm that build, pack or publish, in the order it was given them. */
  const workOf = (calls) =>
    calls.filter((call) => /^(?:ci|run build|pack |publish |published )/.test(call));

  it("checks with --check, prints the plan, and builds, tags, pushes and publishes nothing", () => {
    const { depotCalls, git, mirror, npmCalls, origin, run, tagsIn } = repository({
      registry: {
        "@planted/core": { "dist-tags": { latest: "0.0.0-stage" }, versions: ["0.0.0-stage"] },
      },
    });
    const checked = run(["1.2.3", "--check"]);

    expect(checked.stderr).toBe("");
    expect(checked.status).toBe(0);
    expect(checked.stdout).toContain("The release of the @mountaya/* packages at 1.2.3");
    expect(checked.stdout).toContain(
      "     @planted/core's `latest` names 0.0.0-stage, a placeholder, which the publish moves to 1.2.3.",
    );
    expect(
      checked.stdout.endsWith(
        "release: every check passed: nothing was built, tagged, pushed or published.\n",
      ),
    ).toBe(true);
    expect(git("for-each-ref", "refs/tags")).toBe("");
    expect(tagsIn(origin)).toEqual([]);
    expect(tagsIn(mirror)).toEqual([]);
    expect(workOf(npmCalls())).toEqual([]);
    // The registry is read past npm's cache, and the account asked about since there is
    // something to publish.
    expect(npmCalls()).toEqual(
      expect.arrayContaining([
        "view @planted/core versions dist-tags --json --prefer-online",
        "whoami",
        "org ls mountaya planted --json",
      ]),
    );
    // CI's run is asked of this repository on this commit, every status named; the planted
    // depot lists a cancelled run of a tag and a failed run on uncommitted work before it,
    // which stand for nothing.
    expect(depotCalls()).toEqual([
      `ci run list --repo et/mountaya/sdk-typescript --sha ${git("rev-parse", "HEAD").trim()} --status queued --status running --status finished --status failed --status cancelled -n 50 --output json`,
    ]);
  }, 30_000);

  it("refuses, in one run, a version the manifests do not carry, a commit CI failed on and a dirty tree", () => {
    const { run, setCi, write } = repository();

    setCi("failed");
    write("untracked.ts", "export const planted = 1;\n");

    const refused = run(["9.9.9", "--check"]);

    expect(refused.status).toBe(1);
    expect(refused.stdout).toBe("");
    expect(
      refused.stderr.startsWith(
        "\nrelease: refusing to release the @mountaya/* packages at 9.9.9.\n\n",
      ),
    ).toBe(true);
    expect(refusalsIn(refused.stderr)).toEqual([
      "The working tree has 1 uncommitted change(s). The release tags the commit it",
      "CI failed on " +
        refused.stderr.match(/CI failed on ([0-9a-f]{12})/)?.[1] +
        " (run run_1), and a release tags only a commit CI passed.",
      "A package does not carry 9.9.9, so its tag and what the registry would serve under it",
      "A package's CHANGELOG.md holds no notes under `## [9.9.9]`, the section its tag carries",
    ]);
    expect(refused.stderr).toContain("`depot ci logs run_1`");
    expect(refused.stderr).toContain("Fix: run `mise run version 9.9.9`");
  }, 30_000);

  it("refuses a commit origin's main is not at, and a commit CI never ran on", () => {
    const { git, run, setCi } = repository();

    git("-c", "commit.gpgsign=false", "commit", "--quiet", "--allow-empty", "--message", "ahead");
    setCi("none");

    const refused = run(["1.2.3", "--check"]);

    expect(refused.status).toBe(1);
    expect(refusalsIn(refused.stderr)).toEqual([
      expect.stringMatching(
        /^This commit \([0-9a-f]{12}\) is not the one `origin`'s `main` is at \([0-9a-f]{12}\)\.$/,
      ),
      expect.stringMatching(/^CI never ran on [0-9a-f]{12} for a push of a branch/),
    ]);
  }, 30_000);

  it("asks and pushes to the remote the environment names, and refuses a missing origin without it", () => {
    const { git, origin, run } = repository();

    git("remote", "rename", "origin", "entire");

    const refused = run(["1.2.3", "--check"]);
    const checked = run(["1.2.3", "--check"], { variables: { RELEASE_ENTIRE_REMOTE: "entire" } });

    expect(refused.status).toBe(1);
    expect(refusalsIn(refused.stderr)).toEqual([
      "No remote named `origin` is configured, so nothing says this commit is the `main`",
    ]);
    expect(checked.stderr).toBe("");
    expect(checked.status).toBe(0);
    expect(checked.stdout).toContain(
      `  3. The tags entire lacks, pushed to it (${origin}) in one push:`,
    );
  }, 30_000);

  it("refuses a version the registry holds that no tag on this commit stands for, and a tag made on another commit", () => {
    const { git, run } = repository({
      registry: {
        "@planted/core": { "dist-tags": { latest: "1.2.3" }, versions: ["1.2.3"] },
      },
    });
    const other = git("commit-tree", "HEAD^{tree}", "-m", "elsewhere").trim();

    git("-c", "tag.gpgsign=false", "tag", "--annotate", "--message", "elsewhere", APP_TAG, other);

    const refused = run(["1.2.3", "--check"]);

    expect(refused.status).toBe(1);
    expect(refusalsIn(refused.stderr)).toEqual([
      "A tag of the release stands where the release cannot take it up, and a released tag never",
      "The registry holds a package at 1.2.3 that no tag on this commit stands for, so 1.2.3",
    ]);
    expect(refused.stderr).toContain(
      `    ${APP_TAG}: tagged here on ${other.slice(0, 12)}, not on this commit\n`,
    );
  }, 30_000);

  it("refuses an npm logged in as nobody, before anything is tagged", () => {
    const { git, run } = repository();
    const refused = run(["1.2.3", "--yes"], { variables: { PLANTED_NPM_USER: "" } });

    expect(refused.status).toBe(1);
    expect(refusalsIn(refused.stderr)).toEqual([
      "npm is logged in as nobody (`npm whoami`: npm error code ENEEDAUTH). npm answers a publish it is",
    ]);
    expect(git("for-each-ref", "refs/tags")).toBe("");
  }, 30_000);

  it("asks before it starts, and with neither a terminal nor --yes stops before anything", () => {
    const { git, npmCalls, run } = repository();
    const refused = run(["1.2.3"]);

    expect(refused.status).toBe(1);
    expect(refused.stderr).toContain(
      "The release asks before it does anything, and nothing can answer here.",
    );
    expect(git("for-each-ref", "refs/tags")).toBe("");
    expect(workOf(npmCalls())).toEqual([]);
  }, 30_000);

  it("builds, tags, pushes the tags, publishes in dependency order, then waits for the mirror", () => {
    const { git, messageIn, mirror, npmCalls, origin, pushes, registry, root, run, tagsIn } =
      repository();
    const head = git("rev-parse", "HEAD").trim();
    const released = run(["1.2.3", "--yes"]);

    // git's account of the push is the only thing on stderr.
    expect(released.stderr).not.toContain("refusing");
    expect(released.stderr).toContain(`[new tag]         ${CORE_TAG} -> ${CORE_TAG}`);
    expect(released.status).toBe(0);
    // Each publish finds every tag on origin already: the tags went out before any package.
    expect(workOf(npmCalls())).toEqual([
      "ci",
      "run build",
      "pack --dry-run -w packages/core",
      "pack --dry-run -w packages/app",
      "publish -w packages/core --access public",
      "published @planted/core@1.2.3 with 2 tag(s) on origin and 2 on the mirror, code none",
      "publish -w packages/app --access public",
      "published @planted/app@1.2.3 with 2 tag(s) on origin and 2 on the mirror, code none",
    ]);
    // The wait for the mirror and the last line come after the publish.
    const out = released.stdout;

    expect(out.indexOf("release: Published @planted/app@1.2.3.")).toBeLessThan(
      out.indexOf("release: the mirror lists every tag of the release."),
    );
    expect(out.trim().split("\n").at(-1)).toBe(
      `release: the @mountaya/* packages are released at 1.2.3: on npm (https://www.npmjs.com/org/mountaya), and tagged on origin and on the mirror, ${mirror}/releases.`,
    );
    expect(registry()["@planted/app"]).toEqual({
      "dist-tags": { latest: "1.2.3" },
      versions: ["1.2.3"],
    });

    // Each tag is annotated, on this commit, its notes kept verbatim, a heading's `#` included.
    for (const name of ["core", "app"]) {
      const tag = `@planted/${name}@1.2.3`;

      expect(git("cat-file", "-t", `refs/tags/${tag}`).trim()).toBe("tag");
      expect(git("rev-parse", `refs/tags/${tag}^{commit}`).trim()).toBe(head);
      expect(messageIn(origin, tag)).toBe(`${tag}\n\n### Added\n\n- The ${name}'s first thing.\n`);
    }

    expect(tagsIn(mirror)).toEqual(tagsIn(origin));
    // No commit, and no push but of the tags.
    expect(git("rev-parse", "HEAD").trim()).toBe(head);
    expect([...pushes()].sort()).toEqual([`refs/tags/${APP_TAG}`, `refs/tags/${CORE_TAG}`]);
    expect(existsSync(join(root, ".git", "mountaya", "release.lock"))).toBe(false);
  }, 30_000);

  it("stops once the packages are out where the mirror never lists the tags, and run again waits for it alone", () => {
    const { hold, mirror, npmCalls, origin, registry, release, run, tagsIn } = repository();

    hold();

    const stopped = run(["1.2.3", "--yes"]);

    expect(stopped.status).toBe(1);
    expect(refusalsIn(stopped.stderr)).toEqual([
      `The mirror, ${mirror}, does not list every tag of the release after 0 seconds.`,
    ]);
    expect(Object.keys(registry()).sort()).toEqual(["@planted/app", "@planted/core"]);
    expect(tagsIn(origin)).toHaveLength(2);
    expect(tagsIn(mirror)).toEqual([]);

    release();

    const before = npmCalls().length;
    const resumed = run(["1.2.3", "--yes"]);

    expect(resumed.stderr).toBe("");
    expect(resumed.status).toBe(0);
    expect(resumed.stdout).toContain(
      "release: nothing to build: the registry holds every package at 1.2.3.",
    );
    expect(resumed.stdout).toContain(
      `release: ${CORE_TAG} is tagged here already, on this commit.`,
    );
    expect(resumed.stdout).toContain("release: origin holds every tag already.");
    expect(resumed.stdout).toContain(`release: ${APP_TAG} is on the registry already.`);
    expect(resumed.stdout).toContain("release: the mirror lists every tag of the release.");
    // Nothing left to publish: no build, no publish, and no account asked about.
    expect(workOf(npmCalls().slice(before))).toEqual([]);
    expect(npmCalls().slice(before)).not.toContain("whoami");
  }, 30_000);

  it("run again after a stop between the push and the publish, publishes and neither tags nor pushes again", () => {
    const { npmCalls, origin, pushes, run, tagsIn } = repository();
    const stopped = run(["1.2.3", "--yes"], { variables: { PLANTED_NPM_FAILS: "@planted/core" } });

    expect(stopped.status).toBe(1);
    expect(refusalsIn(stopped.stderr)).toEqual([
      "Publishing @planted/core@1.2.3 failed (npm said why above). The tags are on `origin`, and the",
    ]);

    const pushed = tagsIn(origin);
    const pushedOnce = pushes();
    const before = npmCalls().length;
    const resumed = run(["1.2.3", "--yes"]);

    expect(resumed.stderr).toBe("");
    expect(resumed.status).toBe(0);
    expect(resumed.stdout).toContain(
      `release: ${CORE_TAG} is tagged here already, on this commit.`,
    );
    expect(resumed.stdout).toContain("release: origin holds every tag already.");
    expect(tagsIn(origin)).toEqual(pushed);
    expect(pushes()).toEqual(pushedOnce);
    expect(
      workOf(npmCalls().slice(before)).filter((call) => call.startsWith("published ")),
    ).toEqual([
      "published @planted/core@1.2.3 with 2 tag(s) on origin and 2 on the mirror, code none",
      "published @planted/app@1.2.3 with 2 tag(s) on origin and 2 on the mirror, code none",
    ]);
  }, 30_000);

  it("skips a package the registry holds already, and publishes the rest", () => {
    const { npmCalls, registry, run } = repository();
    const stopped = run(["1.2.3", "--yes"], { variables: { PLANTED_NPM_FAILS: "@planted/app" } });

    expect(stopped.status).toBe(1);
    expect(Object.keys(registry())).toEqual(["@planted/core"]);

    const before = npmCalls().length;
    const resumed = run(["1.2.3", "--yes"]);

    expect(resumed.status).toBe(0);
    expect(resumed.stdout).toContain(`release: ${CORE_TAG} is on the registry already.`);
    expect(workOf(npmCalls().slice(before)).filter((call) => call.startsWith("publish"))).toEqual([
      "publish -w packages/app --access public",
      "published @planted/app@1.2.3 with 2 tag(s) on origin and 2 on the mirror, code none",
    ]);
  }, 30_000);

  it("asks for the one-time code npm wants with nothing on the command line, again where npm refuses it", () => {
    const { npmCalls, run } = repository();
    const released = run(["1.2.3", "--yes"], {
      input: "000000\n123456\n",
      variables: { PLANTED_NPM_OTP: "123456" },
    });

    expect(released.status).toBe(0);
    // A refused code, then the right one; the next package takes the code npm took last.
    expect(
      released.stderr.split("\n").filter((line) => line.includes("npm asks for a one-time code")),
    ).toEqual([
      `release: npm asks for a one-time code to publish ${CORE_TAG}: `,
      `release: npm asks for a one-time code to publish ${CORE_TAG}: `,
    ]);
    expect(npmCalls().filter((call) => call.startsWith("published "))).toEqual([
      "published @planted/core@1.2.3 with 2 tag(s) on origin and 2 on the mirror, code 123456",
      "published @planted/app@1.2.3 with 2 tag(s) on origin and 2 on the mirror, code 123456",
    ]);
    expect(
      npmCalls()
        .filter((call) => !call.startsWith("published "))
        .join("\n"),
    ).not.toContain("123456");
  }, 30_000);

  it("stops where npm wants a one-time code and nothing gives one, the tags out and nothing published", () => {
    const { origin, registry, run, tagsIn } = repository();
    const stopped = run(["1.2.3", "--yes"], { variables: { PLANTED_NPM_OTP: "123456" } });

    expect(stopped.status).toBe(1);
    expect(refusalsIn(stopped.stderr)).toEqual([
      `npm asks for a one-time code to publish ${CORE_TAG}, and none was given.`,
    ]);
    expect(tagsIn(origin)).toHaveLength(2);
    expect(registry()).toEqual({});
  }, 30_000);

  it("takes a publish the registry refuses as one over a version it holds as done", () => {
    const { run } = repository({
      registry: { "@planted/core": { "dist-tags": { latest: "1.2.3" }, versions: ["1.2.3"] } },
    });
    // The registry says it lacks the core until a publish of it is refused, as a fresh
    // publish's answer outruns what a read of the registry serves.
    const released = run(["1.2.3", "--yes"], {
      variables: { PLANTED_REGISTRY_STALE: "@planted/core" },
    });

    expect(released.stderr).toContain("You cannot publish over the previously published versions");
    expect(released.status).toBe(0);
    expect(released.stdout).toContain(
      `release: ${CORE_TAG} is on the registry already: it landed before the registry said so.`,
    );
    expect(released.stdout).toContain(`release: Published ${APP_TAG}.`);
  }, 30_000);

  it("stops where the registry does not serve the release as latest, naming what fixes it", () => {
    const { run } = repository();
    const stopped = run(["1.2.3", "--yes"], { variables: { PLANTED_NPM_STAGES: "1" } });

    expect(stopped.status).toBe(1);
    expect(refusalsIn(stopped.stderr)).toEqual([
      "The registry does not serve 1.2.3 as `latest` of every package, so `npm install` would",
    ]);
    expect(stopped.stderr).toContain("`npm stage list <name>`");
  }, 30_000);

  it("refuses where a running release holds the lock, and takes over one whose process is gone", () => {
    const { git, root, run } = repository();
    const lock = join(root, ".git", "mountaya", "release.lock");

    mkdirSync(dirname(lock), { recursive: true });
    // This suite's own process runs, so it stands for a release that does.
    writeFileSync(lock, `pid=${process.pid}\nrelease=sdk-typescript\n`);

    const refused = run(["1.2.3", "--yes"]);

    expect(refused.status).toBe(1);
    expect(refusalsIn(refused.stderr)).toEqual([
      `Another release of sdk-typescript is running (process ${process.pid}), and two would compete for`,
    ]);
    expect(git("for-each-ref", "refs/tags")).toBe("");

    // A process that ran and exited stands for a release that stopped without removing its lock.
    writeFileSync(
      lock,
      `pid=${spawnSync(process.execPath, ["-e", ""]).pid}\nrelease=sdk-typescript\n`,
    );

    const released = run(["1.2.3", "--yes"]);

    expect(released.status).toBe(0);
    expect(existsSync(lock)).toBe(false);
  }, 30_000);

  it("refuses anything past --check in an agent's shell, before it reads anything", () => {
    const { depotCalls, git, run } = repository();
    const refused = run(["1.2.3", "--yes"], { variables: { CLAUDECODE: "1" } });
    const checked = run(["1.2.3", "--check"], { variables: { CLAUDECODE: "1" } });

    expect(refused.status).toBe(1);
    expect(refusalsIn(refused.stderr)).toEqual([
      "The release runs in an agent's shell (`CLAUDECODE` is set), and a release is a person's",
    ]);
    expect(git("for-each-ref", "refs/tags")).toBe("");
    expect(checked.status).toBe(0);
    // Only the run --check made asked CI.
    expect(depotCalls()).toHaveLength(1);
  }, 30_000);

  it("checks the npm account alone with --credentials, and refuses one npm is not logged in as", () => {
    const { depotCalls, npmCalls, run } = repository();
    const passed = run(["--credentials"], { variables: { PLANTED_NPM_ROLE: "owner" } });

    expect(passed.stderr).toBe("");
    expect(passed.status).toBe(0);
    expect(passed.stdout).toBe(
      "release: npm is logged in as planted, owner of the mountaya organisation: it may publish.\n",
    );
    expect(npmCalls()).toEqual(["whoami", "org ls mountaya planted --json"]);
    expect(depotCalls()).toEqual([]);

    // With no terminal attached, nothing offers `npm login`.
    const refused = run(["--credentials"], { variables: { PLANTED_NPM_USER: "" } });

    expect(refused.status).toBe(1);
    expect(refusalsIn(refused.stderr)).toEqual([
      "npm is logged in as nobody (`npm whoami`: npm error code ENEEDAUTH). npm answers a publish it is",
    ]);
    expect(npmCalls()).not.toContain("login");

    const stranger = run(["--credentials"], { variables: { PLANTED_NPM_ROLE: "" } });

    expect(stranger.status).toBe(1);
    expect(stranger.stderr).toContain("npm is logged in as planted, which holds no role");
  }, 30_000);

  it("prints how it runs with --help, and refuses an option it does not take", () => {
    const { run } = repository();
    const helped = run(["--help"]);
    const refused = run(["1.2.3", "--dry-run"]);

    expect(helped.status).toBe(0);
    expect(helped.stdout).toContain("mise run release <X.Y.Z> --check");
    expect(refused.status).toBe(1);
    expect(refused.stderr).toContain("`--dry-run` is no option of the release.");
  });
});
