import { execFileSync, spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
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
import { pathToFileURL } from "node:url";

import { afterAll, afterEach, beforeAll, describe, expect, it } from "vite-plus/test";

import {
  accountRefusal,
  agentRefusal,
  ciRefusal,
  ciRunOf,
  ciStatusOf,
  durationOf,
  failedAttemptOf,
  holdsChangesetsHeading,
  installLinesOf,
  isReleaseVersion,
  latestRefusal,
  licenceFileOf,
  licenceGapOf,
  listedTagsOf,
  lockHolderOf,
  MIRROR,
  mainOf,
  mirrorRefusal,
  mirrorRunRefusal,
  mirrorRunsOf,
  mirrorUnverifiedWarning,
  mirrorVerdictOf,
  newerThan,
  notesOf,
  optionsOf,
  packagesIn,
  planOf,
  publishOrderOf,
  publishStdioOf,
  publishWaitOf,
  pushArgumentsOf,
  refusalsOf,
  registryOf,
  registryRefusals,
  runsOf,
  servedOf,
  servedRefusal,
  siblingsRefusal,
  tagMessageOf,
  tagsRefusal,
  untilSettled,
  waitForMirror,
  waitForMirrorRuns,
  waitOf,
  workflowOf,
} from "./release.mjs";

/**
 * The release, `scripts/release/release.mjs`: what it refuses, in what order it does what it does,
 * and how a run that stopped is taken up again.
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
 * `depot` answers the runs of the commit, CI's and mirror.yml's, with the workflows of each, and
 * the `npm` keeps a registry in a file, logs every command it is given, and records how many tags
 * `origin` and the mirror hold at each publish, so the order of the tag, the push, the publish and
 * the waits is read off what it logged. A server on this machine answers for the tarballs the
 * registry names, and every request the run makes is logged.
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
  registrySeconds: 600,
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
    const root = join(import.meta.dirname, "..", "..");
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
  /** What `depot ci run list --output json` prints: the runs of a commit. */
  const runs = (...entries) => JSON.stringify(entries);

  /**
   * What `depot ci status <run> --output json` prints of a run whose workflows end on `statuses`,
   * each by its path: the run's own status is failed where any of them is.
   */
  const statusOf = (statuses) =>
    JSON.stringify({
      org_id: "planted",
      run_id: "ent_main",
      status: Object.values(statuses).includes("failed") ? "failed" : "finished",
      workflows: Object.entries(statuses).map(([path, status]) => ({
        jobs: [],
        name: path.replace(".yml", ""),
        status,
        workflow_id: `wf_${path}`,
        workflow_path: path,
      })),
    });

  it("is the newest run a push of a branch started, past the tags' runs and the gate's on uncommitted work", () => {
    // What Depot lists of a commit a release tagged: a run per tag, newer than the gate's, and
    // cancelled or finished by a workflow that is not the gate; and a run `depot ci run
    // --workflow` started on changes nobody committed, listed on the commit they sit on. An older
    // push of the branch is listed first: Depot's order is not the order the runs were made in.
    expect(
      ciRunOf(
        runs(
          {
            created_at: "2026-11-26T08:00:00Z",
            ref: "refs/heads/main",
            run_id: "ent_older",
            status: "failed",
            trigger: "push",
          },
          {
            created_at: "2026-11-26T10:00:00Z",
            ref: "refs/tags/@mountaya/client@0.1.0",
            run_id: "ent_tag",
            status: "cancelled",
            trigger: "push",
          },
          {
            created_at: "2026-11-26T09:30:00Z",
            ref: "refs/heads/main",
            run_id: "ent_api",
            status: "failed",
            trigger: "api",
          },
          {
            created_at: "2026-11-26T09:00:00Z",
            ref: "refs/heads/main",
            run_id: "ent_main",
            status: "failed",
            trigger: "push",
          },
        ),
      ),
    ).toEqual({ id: "ent_main" });
  });

  it("sorts the runs the newest first, keeping Depot's order among runs made in the same second", () => {
    const listed = [
      { created_at: "2026-11-26T08:00:00Z", run_id: "a" },
      { created_at: "2026-11-26T09:00:00Z", run_id: "b" },
      { run_id: "c" },
      { created_at: "2026-11-26T09:00:00Z", run_id: "d" },
    ];

    expect(runsOf(JSON.stringify(listed))?.map(({ run_id }) => run_id)).toEqual([
      "b",
      "d",
      "a",
      "c",
    ]);
    expect(runsOf("not json")).toBeUndefined();
    expect(runsOf('{"runs": []}')).toBeUndefined();
  });

  it("is the status of the gate's workflow, ci.yml, never the run's, which merges mirror.yml's", () => {
    // A push of `main` starts mirror.yml beside the gate, and the run fails where the mirror's
    // push to GitHub does, the gate green.
    expect(
      ciStatusOf({
        id: "ent_main",
        output: statusOf({ "ci.yml": "finished", "mirror.yml": "failed" }),
      }),
    ).toEqual({ id: "ent_main", status: "finished" });
    expect(
      ciStatusOf({
        id: "ent_main",
        output: statusOf({ "ci.yml": "failed", "mirror.yml": "finished" }),
      }),
    ).toEqual({ id: "ent_main", status: "failed" });
    expect(ciStatusOf({ id: "ent_main", output: statusOf({ "ci.yml": "running" }) }).status).toBe(
      "running",
    );
  });

  it("is unknown where the run holds no ci.yml, or depot printed no run", () => {
    expect(ciStatusOf({ id: "ent_main", output: statusOf({ "mirror.yml": "finished" }) })).toEqual({
      id: "ent_main",
      status: "unknown",
      why: "run ent_main holds no ci.yml, the gate's workflow, so it says nothing of the gate",
    });
    expect(ciStatusOf({ id: "ent_main", output: "not json" })).toEqual({
      id: "ent_main",
      status: "unknown",
      why: "depot printed no status of run ent_main",
    });
    expect(
      refusalsOf({
        ...ready,
        ci: ciStatusOf({ id: "ent_main", output: statusOf({ "mirror.yml": "finished" }) }),
      })[0],
    ).toContain("Whether CI passed on 4f6c1d2e8a9b is not known: run ent_main holds no ci.yml");
  });

  it("reads a workflow by its path, with or without the directory Depot keeps it in", () => {
    const output = JSON.stringify({
      run_id: "r",
      workflows: [
        {
          jobs: [{ status: "failed" }],
          status: "failed",
          workflow_path: ".depot/workflows/ci.yml",
        },
      ],
    });

    expect(workflowOf(output, "ci.yml")).toEqual({
      jobs: [{ status: "failed" }],
      status: "failed",
    });
    expect(workflowOf(output, "mirror.yml")).toEqual({ absent: true });
    expect(workflowOf("[]", "ci.yml")).toEqual({ unreadable: true });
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
    ).toEqual({ id: "run_2" });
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
    expect(refusalOf({ id: "run_1", status: "failed" })).toContain(
      "`depot ci logs run_1 --workflow ci.yml --job <job>`",
    );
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
    const packages = packagesIn(join(import.meta.dirname, "..", ".."));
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

describe("a publish", () => {
  it("hands npm the terminal where the release has one, and no standard input where it has none", () => {
    // npm opens its approval in the browser, or asks for an authenticator's code, only where
    // both its standard input and its output are a terminal; given pipes, it prints the link
    // masked and fails.
    expect(publishStdioOf({ stdin: true, stdout: true })).toBe("inherit");
    expect(publishStdioOf({ stdin: true, stdout: undefined })).toEqual([
      "ignore",
      "inherit",
      "inherit",
    ]);
    expect(publishStdioOf({ stdin: undefined, stdout: true })).toEqual([
      "ignore",
      "inherit",
      "inherit",
    ]);
  });

  it("is listed once `npm view <name>@<version>` names the version, with the tarball it names", () => {
    const tarball = "https://registry.npmjs.org/@planted/core/-/core-1.2.3.tgz";

    expect(
      servedOf(
        {
          status: 0,
          stdout: JSON.stringify({ "dist.tarball": tarball, version: VERSION }),
        },
        VERSION,
      ),
    ).toEqual({ listed: true, tarball });
    // A version that matched more than once is printed as a list.
    expect(
      servedOf(
        {
          status: 0,
          stdout: JSON.stringify([
            { "dist.tarball": "elsewhere", version: "1.2.2" },
            { "dist.tarball": tarball, version: VERSION },
          ]),
        },
        VERSION,
      ),
    ).toEqual({ listed: true, tarball });
  });

  it("is not listed on a 404 or an empty answer, and not listed with the reason where asking failed", () => {
    expect(
      servedOf(
        {
          status: 1,
          stderr: "npm error code E404\nnpm error 404 No match found for version 1.2.3\n",
        },
        VERSION,
      ),
    ).toEqual({ listed: false });
    expect(servedOf({ status: 0, stdout: "" }, VERSION)).toEqual({ listed: false });
    expect(servedOf({ status: 0, stdout: '{"version":"1.2.2"}' }, VERSION)).toEqual({
      listed: false,
    });
    expect(servedOf({ status: 1, stderr: "npm error code ECONNRESET\n" }, VERSION)).toEqual({
      failure: "npm error code ECONNRESET",
      listed: false,
    });
  });

  it("stops on npm's own message where npm failed and the registry never listed the version", () => {
    const refusal = servedRefusal({
      accepted: false,
      last: { listed: false },
      pkg: PACKAGES[0],
      remote: "origin",
      version: VERSION,
      waited: "10 minutes",
    });

    expect(refusal).toContain(
      `Publishing ${CORE_TAG} failed: npm's message is above the wait, and the registry does not list`,
    );
    expect(refusal).toContain("1.2.3 after 10 minutes.");
    expect(refusal).toContain("The tags are on `origin`");
    expect(refusal).toContain("`npm whoami`");
    expect(refusal).not.toContain("npm stage");
  });

  it("names the staged publish where npm succeeded and the registry never listed the version", () => {
    const refusal = servedRefusal({
      accepted: true,
      last: { failure: "npm error code ECONNRESET", listed: false },
      pkg: PACKAGES[0],
      remote: "origin",
      version: VERSION,
      waited: "10 minutes",
    });

    expect(refusal).toContain(
      `npm accepted ${CORE_TAG}, and the registry does not list 1.2.3 after 10 minutes.`,
    );
    expect(refusal).toContain("Asking it last failed: npm error code ECONNRESET");
    expect(refusal).toContain("`npm stage list @planted/core`");
    expect(refusal).toContain("`npm view @planted/core@1.2.3 version`");
  });

  it("names the tarball where the registry lists the version and its tarball does not answer", () => {
    const refusal = servedRefusal({
      accepted: true,
      last: { listed: true, tarball: "https://example.invalid/core-1.2.3.tgz", tarballStatus: 404 },
      pkg: PACKAGES[0],
      remote: "origin",
      version: VERSION,
      waited: "10 minutes",
    });

    expect(refusal).toContain(
      "the registry lists 1.2.3, and its tarball, https://example.invalid/core-1.2.3.tgz, answers 404",
    );
  });
});

describe("a wait that asks until it is answered", () => {
  it("asks until the answer settles, sleeping between two asks and never after the last", async () => {
    const slept = [];
    const told = [];
    const answers = ["no", "no", "yes"];
    const answer = await untilSettled({
      ask: async (attempt) => answers[attempt - 1],
      attempts: 5,
      intervalMs: 10_000,
      onWait: ({ answer: heard, attempt }) => told.push(`${attempt}:${heard}`),
      settled: (heard) => heard === "yes",
      sleep: async (ms) => {
        slept.push(ms);
      },
    });

    expect(answer).toBe("yes");
    expect(slept).toEqual([10_000, 10_000]);
    expect(told).toEqual(["1:no", "2:no"]);
  });

  it("answers the last answer once it has asked as many times as it may", async () => {
    const slept = [];
    const answer = await untilSettled({
      ask: async (attempt) => `no ${attempt}`,
      attempts: 3,
      intervalMs: 1,
      settled: () => false,
      sleep: async (ms) => {
        slept.push(ms);
      },
    });

    expect(answer).toBe("no 3");
    expect(slept).toHaveLength(2);
  });
});

describe("a wait", () => {
  it("asks as many times as its length holds asks, and once where it never sleeps", () => {
    expect(waitOf(600, 15)).toEqual({ attempts: 40, intervalMs: 15_000 });
    expect(waitOf(60, 5)).toEqual({ attempts: 12, intervalMs: 5000 });
    expect(waitOf(0, 15).attempts).toBe(1);
    expect(waitOf(60, 0).attempts).toBe(1);
  });

  it("after a publish, waits the whole wait where npm accepted it and a minute at most where npm failed", () => {
    expect(publishWaitOf({ accepted: true, pollSeconds: 10, waitSeconds: 600 })).toEqual({
      attempts: 60,
      intervalMs: 10_000,
      seconds: 600,
    });
    expect(publishWaitOf({ accepted: false, pollSeconds: 10, waitSeconds: 600 })).toEqual({
      attempts: 6,
      intervalMs: 10_000,
      seconds: 60,
    });
    // A wait already shorter than the cap is kept as it is.
    expect(publishWaitOf({ accepted: false, pollSeconds: 1, waitSeconds: 5 }).seconds).toBe(5);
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

describe("the run of mirror.yml that judges a tag", () => {
  /** A run Depot lists on the commit: a push of `ref`, made `second` seconds past ten o'clock. */
  const run = (id, ref, second, trigger = "push") => ({
    created_at: `2026-11-26T10:00:${String(second).padStart(2, "0")}Z`,
    ref,
    run_id: id,
    trigger,
  });
  const CORE_REF = `refs/tags/${CORE_TAG}`;
  const APP_REF = `refs/tags/${APP_TAG}`;

  /** mirror.yml as `workflowOf` reads it, its job ended on `status` after `attempts`. */
  const workflow = (status, attempts = []) => ({
    jobs: [{ attempts, job_key: "mirror.yml:mirror", status }],
    status,
  });

  it("is none until Depot lists the run the tag's own push started", () => {
    expect(mirrorRunsOf({ runs: [run("main", "refs/heads/main", 0)], tag: CORE_TAG })).toEqual({
      judges: [],
      own: undefined,
    });
  });

  it("is the newest push of main or of a tag made with the tag's run or after it", () => {
    const listed = runsOf(
      JSON.stringify([
        run("before", "refs/heads/main", 0),
        run("own", CORE_REF, 10),
        run("branch", "refs/heads/development", 20),
        run("api", "refs/heads/main", 25, "api"),
        run("main", "refs/heads/main", 15),
      ]),
    );
    const { judges, own } = mirrorRunsOf({ runs: listed ?? [], tag: CORE_TAG });

    expect(own?.run_id).toBe("own");
    // A push of another branch starts no mirror.yml, and a run on uncommitted work pushes
    // nothing: neither judges the tag.
    expect(judges.map(({ run_id }) => run_id)).toEqual(["main"]);
  });

  it("takes every run made in the same second together, whatever order Depot lists them in", () => {
    // Six tags pushed at once start six runs in one second: mirror.yml's concurrency group runs
    // the first and the last and cancels the rest, and Depot lists a cancelled one first.
    const listed = runsOf(
      JSON.stringify([
        run("app", APP_REF, 10),
        run("core", CORE_REF, 10),
        run("main", "refs/heads/main", 0),
      ]),
    );

    expect(
      mirrorRunsOf({ runs: listed ?? [], tag: CORE_TAG }).judges.map(({ run_id }) => run_id),
    ).toEqual(["app", "core"]);
  });

  it("waits on a run still queued or running before it reads one that ended", () => {
    const cancelled = { run: run("app", APP_REF, 10), workflow: workflow("cancelled") };
    const running = { run: run("core", CORE_REF, 10), workflow: workflow("running") };

    expect(mirrorVerdictOf([cancelled, running])).toEqual({ ...running, state: "waiting" });
  });

  it("passes a run that finished beside one the concurrency group cancelled", () => {
    const cancelled = { run: run("app", APP_REF, 10), workflow: workflow("cancelled") };
    const finished = { run: run("core", CORE_REF, 10), workflow: workflow("finished") };

    expect(mirrorVerdictOf([cancelled, finished])).toEqual({ ...finished, state: "finished" });
  });

  it("names a failed run before a cancelled one, since its log says why", () => {
    const cancelled = { run: run("app", APP_REF, 10), workflow: workflow("cancelled") };
    const failed = { run: run("core", CORE_REF, 10), workflow: workflow("failed") };

    expect(mirrorVerdictOf([cancelled, failed])).toEqual({ ...failed, state: "failed" });
    expect(mirrorVerdictOf([cancelled])).toEqual({ ...cancelled, state: "cancelled" });
  });

  it("is unreadable where no run's mirror.yml could be read", () => {
    expect(
      mirrorVerdictOf([
        { run: run("main", "refs/heads/main", 10), workflow: { absent: true } },
        { run: run("core", CORE_REF, 10), workflow: { unreadable: true } },
      ]),
    ).toEqual({ state: "unreadable" });
    expect(
      mirrorVerdictOf([{ run: run("core", CORE_REF, 10), workflow: workflow("skipped") }]),
    ).toEqual({ state: "unreadable" });
  });

  it("reads the log of the failed job's last attempt", () => {
    expect(
      failedAttemptOf({
        jobs: [
          { attempts: [{ attempt: 1, attempt_id: "ok", status: "finished" }], status: "finished" },
          {
            attempts: [
              { attempt: 2, attempt_id: "second", status: "failed" },
              { attempt: 1, attempt_id: "first", status: "failed" },
            ],
            status: "failed",
          },
        ],
        status: "failed",
      }),
    ).toBe("second");
    expect(failedAttemptOf(workflow("cancelled"))).toBeUndefined();
  });
});

describe("the wait for mirror.yml's run", () => {
  const MADE = new Map([
    [CORE_TAG, OBJECT_CORE],
    [APP_TAG, OBJECT_APP],
  ]);
  const AT = "2026-11-26T10:00:00Z";
  const LATER = "2026-11-26T10:00:05Z";
  const tagRuns = [
    { created_at: AT, ref: `refs/tags/${APP_TAG}`, run_id: "run_app", trigger: "push" },
    { created_at: AT, ref: `refs/tags/${CORE_TAG}`, run_id: "run_core", trigger: "push" },
  ];
  const BOTH = listing([
    [CORE_TAG, OBJECT_CORE],
    [APP_TAG, OBJECT_APP],
  ]);

  /**
   * A wait over what Depot answers: `lists` the runs it lists at each ask, the last repeated, and
   * `statuses` the status of each run's mirror.yml at each time it is asked, the last repeated. It
   * answers what the wait found, how often it asked Depot and the mirror, every interval it slept
   * and every wait it told.
   */
  const waitOver = async ({ attempts = 10, lists, mirror = [BOTH], statuses }) => {
    const slept = [];
    const told = [];
    const asked = new Map();
    let listedTimes = 0;
    let mirrorTimes = 0;
    const found = await waitForMirrorRuns({
      attempts,
      intervalMs: 15_000,
      listMirror: async () => {
        const answer = mirror[Math.min(mirrorTimes, mirror.length - 1)];

        mirrorTimes += 1;

        if (answer instanceof Error) {
          throw answer;
        }

        return answer;
      },
      listRuns: async () => {
        const answer = lists[Math.min(listedTimes, lists.length - 1)];

        listedTimes += 1;

        return answer;
      },
      made: MADE,
      onWait: ({ attempt, pending }) => told.push({ attempt, pending }),
      sleep: async (ms) => {
        slept.push(ms);
      },
      statusOf: async (id) => {
        const times = asked.get(id) ?? 0;
        const answers = statuses[id] ?? [{ unreadable: true }];

        asked.set(id, times + 1);

        return answers[Math.min(times, answers.length - 1)];
      },
      tags: TAGS,
    });

    return { asked, found, listedTimes, mirrorTimes, slept, told };
  };

  /** mirror.yml as `workflowOf` reads it, its job ended on `status`. */
  const ended = (status, attempts = []) => ({ jobs: [{ attempts, status }], status });

  it("stops at the first ask where the tag's run failed and the mirror lacks it, and never sleeps", async () => {
    const failed = ended("failed", [{ attempt: 1, attempt_id: "att_1", status: "failed" }]);
    const { found, listedTimes, mirrorTimes, slept } = await waitOver({
      lists: [{ runs: tagRuns }],
      mirror: [listing([])],
      statuses: { run_app: [failed], run_core: [failed] },
    });

    // The tags are judged in the order they are given, and the runs of one second in Depot's.
    expect(found).toMatchObject({
      lacking: [CORE_TAG, APP_TAG],
      state: "stopped",
      tag: CORE_TAG,
      verdict: "failed",
    });
    expect(found.run.run_id).toBe("run_app");
    expect(found.workflow).toEqual(failed);
    expect(found).not.toHaveProperty("failure");
    expect(listedTimes).toBe(1);
    // The mirror is asked once, for the tags of the run that failed.
    expect(mirrorTimes).toBe(1);
    expect(slept).toEqual([]);
  });

  it("passes where the tag's run failed and the mirror holds every tag at the object made here, naming them unverified", async () => {
    // A person ran `.agents/mirror` once the run failed: a re-run reads the same failed run.
    const failed = ended("failed", [{ attempt: 1, attempt_id: "att_1", status: "failed" }]);
    const { found, mirrorTimes, slept } = await waitOver({
      lists: [{ runs: tagRuns }],
      statuses: { run_app: [failed], run_core: [failed] },
    });

    expect(found).toEqual({
      state: "done",
      unverified: [
        { run: tagRuns[0], tag: CORE_TAG, verdict: "failed" },
        { run: tagRuns[0], tag: APP_TAG, verdict: "failed" },
      ],
    });
    expect(mirrorTimes).toBe(1);
    expect(slept).toEqual([]);
  });

  it("stops for the tags the mirror lacks alone where the run was cancelled, and where it holds one elsewhere", async () => {
    const cancelled = { run_app: [ended("cancelled")], run_core: [ended("cancelled")] };
    const oneMissing = await waitOver({
      lists: [{ runs: tagRuns }],
      mirror: [listing([[CORE_TAG, OBJECT_CORE]])],
      statuses: cancelled,
    });

    expect(oneMissing.found).toMatchObject({
      lacking: [APP_TAG],
      state: "stopped",
      tag: APP_TAG,
      verdict: "cancelled",
    });

    const astray = await waitOver({
      lists: [{ runs: tagRuns }],
      mirror: [
        listing([
          [CORE_TAG, OTHER],
          [APP_TAG, OBJECT_APP],
        ]),
      ],
      statuses: cancelled,
    });

    expect(astray.found).toMatchObject({ lacking: [CORE_TAG], state: "stopped", tag: CORE_TAG });
  });

  it("stops where the run failed and the mirror cannot be asked, saying why", async () => {
    const failed = ended("failed");
    const { found, mirrorTimes } = await waitOver({
      lists: [{ runs: tagRuns }],
      mirror: [new Error("network down")],
      statuses: { run_app: [failed], run_core: [failed] },
    });

    expect(found).toMatchObject({
      failure: "network down",
      lacking: [CORE_TAG, APP_TAG],
      state: "stopped",
    });
    expect(mirrorTimes).toBe(1);
  });

  it("passes where the tag's run was cancelled and a later push of main finished", async () => {
    const { asked, found, mirrorTimes } = await waitOver({
      lists: [
        {
          runs: [
            ...tagRuns,
            { created_at: LATER, ref: "refs/heads/main", run_id: "run_main", trigger: "push" },
          ],
        },
      ],
      statuses: {
        run_app: [ended("cancelled")],
        run_core: [ended("cancelled")],
        run_main: [ended("finished")],
      },
    });

    expect(found).toEqual({ state: "done" });
    // One ls-remote confirms what the run finished, and the cancelled runs are never asked about.
    expect(mirrorTimes).toBe(1);
    expect([...asked.keys()]).toEqual(["run_main"]);
  });

  it("waits while the run is queued or running, asking again for a run that has not ended", async () => {
    const { asked, found, slept, told } = await waitOver({
      lists: [{ runs: [] }, { runs: tagRuns }],
      statuses: {
        run_app: [ended("queued"), ended("running"), ended("finished")],
        run_core: [ended("cancelled")],
      },
    });

    expect(found).toEqual({ state: "done" });
    expect(slept).toEqual([15_000, 15_000, 15_000]);
    expect(told.map(({ attempt, pending }) => [attempt, pending])).toEqual([
      [
        1,
        [
          { tag: CORE_TAG, why: "Depot lists no run of its push yet" },
          { tag: APP_TAG, why: "Depot lists no run of its push yet" },
        ],
      ],
      [
        2,
        [
          { tag: CORE_TAG, why: "mirror.yml's run run_app is queued" },
          { tag: APP_TAG, why: "mirror.yml's run run_app is queued" },
        ],
      ],
      [
        3,
        [
          { tag: CORE_TAG, why: "mirror.yml's run run_app is running" },
          { tag: APP_TAG, why: "mirror.yml's run run_app is running" },
        ],
      ],
    ]);
    // A run that ended is asked about once; one still going, at every ask.
    expect(asked.get("run_core")).toBe(1);
    expect(asked.get("run_app")).toBe(3);
  });

  it("gives up after its last ask, naming what each tag still waits on", async () => {
    const { found, slept } = await waitOver({
      attempts: 3,
      lists: [{ runs: tagRuns }],
      statuses: { run_app: [ended("queued")], run_core: [ended("queued")] },
    });

    expect(slept).toHaveLength(2);
    expect(found).toEqual({
      pending: [
        { tag: CORE_TAG, why: "mirror.yml's run run_app is queued" },
        { tag: APP_TAG, why: "mirror.yml's run run_app is queued" },
      ],
      state: "late",
    });
  });

  it("stops where the run finished and the mirror lists a tag at another object, or not at all", async () => {
    const finished = { run_app: [ended("finished")], run_core: [ended("finished")] };
    const astray = await waitOver({
      lists: [{ runs: tagRuns }],
      mirror: [listing([[CORE_TAG, OTHER]])],
      statuses: finished,
    });

    expect(astray.found).toEqual({
      astray: [{ listed: OTHER, made: OBJECT_CORE, tag: CORE_TAG }],
      missing: [APP_TAG],
      run: tagRuns[0],
      state: "unconfirmed",
    });
  });

  it("asks the mirror again where asking it failed once the run finished", async () => {
    const { found, mirrorTimes, told } = await waitOver({
      lists: [{ runs: tagRuns }],
      mirror: [new Error("network down"), BOTH],
      statuses: { run_app: [ended("finished")], run_core: [ended("finished")] },
    });

    expect(found).toEqual({ state: "done" });
    expect(mirrorTimes).toBe(2);
    expect(told[0]?.pending[0]?.why).toBe("the mirror could not be asked: network down");
  });

  it("falls back where Depot's answer cannot be read, saying why", async () => {
    const unlisted = await waitOver({
      lists: [{ unreadable: "depot is not installed" }],
      statuses: {},
    });

    expect(unlisted.found).toEqual({
      attempt: 1,
      state: "fallback",
      why: "depot is not installed",
    });

    const unread = await waitOver({
      lists: [{ runs: tagRuns }],
      statuses: { run_app: [{ absent: true }], run_core: [{ unreadable: true }] },
    });

    expect(unread.found).toEqual({
      attempt: 1,
      state: "fallback",
      why: "depot names no mirror.yml in run run_app or run run_core",
    });
  });

  it("stops on a failed run with the end of its log, and on a cancelled one with what to do", () => {
    const log = Array.from({ length: 20 }, (_, index) => `line ${index + 11}`);
    const failed = mirrorRunRefusal({
      log: { attempt: "att_2", lines: log },
      mirror: MIRROR,
      remote: "origin",
      result: {
        run: tagRuns[1],
        state: "stopped",
        tag: CORE_TAG,
        verdict: "failed",
        workflow: ended("failed"),
      },
    });

    expect(failed).toContain(
      `mirror.yml's run run_core on Depot failed, and the mirror, ${MIRROR},\ndoes not list ${CORE_TAG} at the object made here.`,
    );
    expect(failed).toContain("The release itself is done");
    expect(failed).toContain("a person runs `bash .agents/mirror`");
    expect(failed).toContain("  The end of its log (`depot ci logs att_2`):\n\n    line 11\n");
    expect(failed).toContain("    line 30\n");
    expect(failed).toContain("`depot ci retry run_core --failed`");

    const cancelled = mirrorRunRefusal({
      mirror: MIRROR,
      remote: "origin",
      result: {
        run: tagRuns[1],
        failure: "network down",
        lacking: [CORE_TAG, APP_TAG],
        state: "stopped",
        tag: CORE_TAG,
        verdict: "cancelled",
        workflow: ended("cancelled"),
      },
    });

    expect(cancelled).toContain("mirror.yml's run run_core on Depot was cancelled");
    expect(cancelled).toContain(`may not list ${CORE_TAG}, ${APP_TAG} at the object made here.`);
    expect(cancelled).toContain("  Asking the mirror failed: network down");
    expect(cancelled).not.toContain("depot ci logs");

    const unreadLog = mirrorRunRefusal({
      log: { attempt: "att_2", failure: "depot: not logged in" },
      mirror: MIRROR,
      remote: "origin",
      result: {
        run: tagRuns[1],
        state: "stopped",
        tag: CORE_TAG,
        verdict: "failed",
        workflow: ended("failed"),
      },
    });

    expect(unreadLog).toContain(
      "Reading its log (`depot ci logs att_2`) failed: depot: not logged in",
    );
  });

  it("names what each tag waits on where the wait ran out, and what a finished run left astray", () => {
    const late = mirrorRunRefusal({
      mirror: MIRROR,
      remote: "origin",
      result: {
        pending: [{ tag: CORE_TAG, why: "mirror.yml's run run_core is queued" }],
        state: "late",
      },
      waited: "10 minutes",
    });

    expect(late).toContain(
      `The mirror, ${MIRROR}, does not hold every tag of the release after 10 minutes.`,
    );
    expect(late).toContain(`    ${CORE_TAG}: mirror.yml's run run_core is queued`);
    expect(late).toContain("`depot ci logs <run> --workflow mirror.yml`");
    expect(late).toContain("waits for the mirror alone");

    const unconfirmed = mirrorRunRefusal({
      mirror: MIRROR,
      remote: "origin",
      result: {
        astray: [{ listed: OTHER, made: OBJECT_CORE, tag: CORE_TAG }],
        missing: [APP_TAG],
        run: tagRuns[0],
        state: "unconfirmed",
      },
    });

    expect(unconfirmed).toContain(
      `mirror.yml's run run_app finished, and the mirror, ${MIRROR}, does not list every tag at`,
    );
    expect(unconfirmed).toContain(
      `    ${CORE_TAG}: ${OTHER.slice(0, 12)} there, ${OBJECT_CORE.slice(0, 12)} here`,
    );
    expect(unconfirmed).toContain(`    ${APP_TAG}: not listed`);
    expect(unconfirmed).toContain("`bash .agents/mirror` when a");
    expect(unconfirmed).toContain("`depot ci logs run_app --workflow mirror.yml`");
  });

  it("warns of the tags a failed or cancelled run left on the mirror, whose Releases nothing read", () => {
    expect(mirrorUnverifiedWarning({ mirror: MIRROR })).toBeNull();
    expect(mirrorUnverifiedWarning({ mirror: MIRROR, unverified: [] })).toBeNull();

    const warning = mirrorUnverifiedWarning({
      mirror: MIRROR,
      unverified: [
        { run: tagRuns[0], tag: CORE_TAG, verdict: "failed" },
        { run: tagRuns[0], tag: APP_TAG, verdict: "failed" },
      ],
    });

    expect(warning).toBe(
      `the mirror, ${MIRROR}, lists ${CORE_TAG}, ${APP_TAG} at the object made here, although ` +
        "mirror.yml's run run_app failed: their GitHub Releases were not verified. " +
        `${MIRROR}/releases shows them, and \`bash .agents/mirror\` makes the ones that are missing.`,
    );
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
      "     After each publish, a wait of up to 10 minutes until the registry lists it and serves its",
    );
    expect(plan).toContain("     then until it serves 1.2.3 as `latest` of every package.");
    expect(plan).toContain(
      "  5. A wait of up to 10 minutes for mirror.yml's run on Depot, which pushes the tags from origin",
    );
    expect(plan).toContain(`     to the mirror, ${MIRROR}, and makes each one's GitHub Release.`);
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
   * registry in the file `PLANTED_REGISTRY` names, records at each publish how many tags `origin`
   * and the mirror hold, and names each version's tarball on the server `PLANTED_TARBALLS` names.
   * The variables that change what it answers: `PLANTED_NPM_USER` (empty: logged out),
   * `PLANTED_NPM_ROLE` (empty: no role), `PLANTED_NPM_OTP` (every publish wants a second factor,
   * which npm asks for on a terminal alone), `PLANTED_NPM_FAILS` (a package whose publish fails),
   * `PLANTED_NPM_STAGES` (a publish that stages and lists nothing), `PLANTED_NPM_UNTAGGED` (a
   * publish that leaves `latest` where it was), `PLANTED_NPM_LATE` (how many asks a published
   * version stays unlisted for, as the registry processes it), `PLANTED_TARBALL_LATE` (how many
   * asks its tarball answers 404 for once it is listed) and `PLANTED_REGISTRY_STALE` (a package the
   * registry says it lacks until a publish of it is refused as one over a version it holds).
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
} else if (args[0] === "view" && args[1].lastIndexOf("@") > 0) {
  // One version and its tarball: \`npm view <name>@<version> version dist.tarball --json\`.
  const at = args[1].lastIndexOf("@");
  const [name, version] = [args[1].slice(0, at), args[1].slice(at + 1)];
  const all = registry();
  const document = all[name];
  if (document === undefined || !document.versions.includes(version)) {
    fail("E404", "404 No match found for version " + version);
  }
  if ((document.late?.[version] ?? 0) > 0) {
    document.late[version] -= 1;
    writeFileSync(env.PLANTED_REGISTRY, JSON.stringify(all));
    fail("E404", "404 No match found for version " + version);
  }
  const tarball = new URL("/tarball", env.PLANTED_TARBALLS);
  tarball.search = new URLSearchParams({ name, registry: env.PLANTED_REGISTRY, version }).toString();
  process.stdout.write(JSON.stringify({ "dist.tarball": tarball.href, version }) + "\\n");
} else if (args[0] === "view") {
  const stale = env.PLANTED_REGISTRY_STALE === args[1] && !existsSync(seen(args[1]));
  const document = stale ? undefined : registry()[args[1]];
  if (document === undefined) {
    process.stdout.write(JSON.stringify({ error: { code: "E404" } }) + "\\n");
    fail("E404", "404 Not Found - GET " + args[1]);
  }
  process.stdout.write(JSON.stringify({ "dist-tags": document["dist-tags"], versions: document.versions }) + "\\n");
} else if (args[0] === "publish") {
  const manifest = JSON.parse(readFileSync(join(args[args.indexOf("-w") + 1], "package.json"), "utf8"));
  if (env.PLANTED_NPM_OTP === "1") {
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
    " tag(s) on origin and " + tagsIn(env.PLANTED_MIRROR) + " on the mirror");
  if (env.PLANTED_NPM_STAGES !== "1") {
    document.versions.push(manifest.version);
    document.late = { ...document.late, [manifest.version]: Number(env.PLANTED_NPM_LATE ?? 0) };
    document.misses = { ...document.misses, [manifest.version]: Number(env.PLANTED_TARBALL_LATE ?? 0) };
    if (env.PLANTED_NPM_UNTAGGED !== "1") document["dist-tags"].latest = manifest.version;
  }
  all[manifest.name] = document;
  writeFileSync(env.PLANTED_REGISTRY, JSON.stringify(all));
  process.stdout.write("+ " + manifest.name + "@" + manifest.version + "\\n");
}
`;

  /**
   * The `depot` a planted run finds first on its PATH. It logs what it is asked, and answers the
   * runs of the commit, each with its workflows: a run of an older tag pushed onto the commit and
   * a failed run of the gate on uncommitted work, both newer than the run a push of `main`
   * started, and once `origin` holds the release's tags, a run of each tag's push, made in one
   * second. A run's status is failed where a workflow of it failed, as Depot's is.
   *
   * The file `PLANTED_CI` names the status of ci.yml on the run of `main` (`finished` where there
   * is none, and no such run at all for `none`), and `PLANTED_MAIN_MIRROR` that of its mirror.yml.
   * `PLANTED_CI_EARLIER` lists first an older push of `main` whose gate failed.
   * `PLANTED_MIRROR_RUNS` holds, as JSON, how mirror.yml ends on the tags' runs: `tags`, one status for every tag's run
   * or one per tag (a list is answered in turn, its last repeated; queued while the mirror is
   * held, finished otherwise), and `later`, a run of a push made five seconds after them, its
   * `ref` and its `status`. A failed job has two attempts, and the log of each is thirty lines.
   * `PLANTED_DEPOT_GARBLED` prints no list of runs once the tags are pushed.
   */
  const PLANTED_DEPOT = `#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";

const env = process.env;
const args = process.argv.slice(2);
appendFileSync(env.PLANTED_DEPOT_LOG, args.join(" ") + "\\n");

const gate = existsSync(env.PLANTED_CI) ? readFileSync(env.PLANTED_CI, "utf8").trim() : "finished";
const pushed = execFileSync("git", ["--git-dir", env.PLANTED_ORIGIN, "for-each-ref", "--format=%(refname)", "refs/tags"], {
  encoding: "utf8",
}).split("\\n").filter(Boolean);
const scenario = JSON.parse(env.PLANTED_MIRROR_RUNS || "{}");
const held = existsSync(env.PLANTED_HELD);
const runs = [];
const add = (run, workflows) => runs.push({ run: { trigger: "push", ...run }, workflows });
const tagStatus = (tag) =>
  scenario.tags === undefined ? (held ? "queued" : "finished")
    : typeof scenario.tags === "string" || Array.isArray(scenario.tags) ? scenario.tags
    : scenario.tags[tag] ?? "finished";

if (env.PLANTED_CI_EARLIER === "1") {
  add({ created_at: "2026-11-26T08:00:00Z", ref: "refs/heads/main", run_id: "run_0" }, { "ci.yml": "failed", "mirror.yml": "finished" });
}
add({ created_at: "2026-11-26T09:30:00Z", ref: "refs/tags/@planted/core@1.2.2", run_id: "run_old_tag" }, { "mirror.yml": "cancelled" });
add({ created_at: "2026-11-26T09:20:00Z", ref: "refs/heads/main", run_id: "run_api", trigger: "api" }, { "ci.yml": "failed" });
if (gate !== "none") {
  add({ created_at: "2026-11-26T09:00:00Z", ref: "refs/heads/main", run_id: "run_1" }, { "ci.yml": gate, "mirror.yml": env.PLANTED_MAIN_MIRROR ?? "finished" });
}
pushed.forEach((ref, index) => {
  add({ created_at: "2026-11-26T10:00:00Z", ref, run_id: "run_tag_" + index }, { "mirror.yml": tagStatus(ref.slice("refs/tags/".length)) });
});
if (scenario.later !== undefined && pushed.length > 0) {
  add({ created_at: "2026-11-26T10:00:05Z", ref: scenario.later.ref, run_id: "run_later" }, { "mirror.yml": scenario.later.status });
}

const first = (value) => (Array.isArray(value) ? value[0] : value);
const merged = (statuses) => statuses.includes("failed") ? "failed" : statuses.find((status) => status !== "finished") ?? "finished";
const inTurn = (value, key) => {
  if (!Array.isArray(value)) return value;
  const file = env.PLANTED_DEPOT_LOG + ".asked-" + key;
  const asked = existsSync(file) ? Number(readFileSync(file, "utf8")) : 0;
  writeFileSync(file, String(asked + 1));
  return value[Math.min(asked, value.length - 1)];
};
const attemptsOf = (status, id) =>
  status === "failed"
    ? [1, 2].map((attempt) => ({ attempt, attempt_id: "att_" + id + "_" + attempt, logs_command: "depot ci logs att_" + id + "_" + attempt, status }))
    : status === "finished" || status === "running"
      ? [{ attempt: 1, attempt_id: "att_" + id + "_1", status }]
      : [];

if (args[0] === "ci" && args[1] === "run" && args[2] === "list") {
  if (env.PLANTED_DEPOT_GARBLED === "1" && pushed.length > 0) {
    process.stdout.write("Error: the runs could not be read\\n");
  } else {
    process.stdout.write(JSON.stringify(runs.map(({ run, workflows }) => ({ ...run, status: merged(Object.values(workflows).map(first)) }))) + "\\n");
  }
} else if (args[0] === "ci" && args[1] === "status") {
  const found = runs.find(({ run }) => run.run_id === args[2]);
  if (found === undefined) {
    process.stderr.write("Error: no run " + args[2] + "\\n");
    process.exit(1);
  }
  const workflows = Object.entries(found.workflows).map(([path, value]) => {
    const status = inTurn(value, args[2] + "-" + path);
    const id = args[2] + "_" + path.replace(".yml", "");
    return {
      jobs: [{ attempts: attemptsOf(status, id), job_key: path + ":" + path.replace(".yml", ""), status }],
      name: path.replace(".yml", ""),
      status,
      workflow_id: "wf_" + id,
      workflow_path: path,
    };
  });
  process.stdout.write(JSON.stringify({ org_id: "planted", run_id: args[2], status: merged(workflows.map(({ status }) => status)), workflows }) + "\\n");
} else if (args[0] === "ci" && args[1] === "logs") {
  for (let line = 1; line <= 30; line += 1) process.stdout.write(args[2] + " line " + line + "\\n");
}
`;

  /**
   * The server the planted registry names each tarball on, in a process of its own, since a run
   * holds this one while it waits: a tarball answers 200 once the registry lists its version and
   * the asks `PLANTED_TARBALL_LATE` gave it are spent, and 404 before.
   */
  const TARBALL_SERVER = `
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";

const server = createServer((request, response) => {
  const url = new URL(request.url, "http://127.0.0.1");
  const [file, name, version] = ["registry", "name", "version"].map((key) => url.searchParams.get(key) ?? "");
  const all = file !== "" && existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {};
  const document = all[name];
  let status = 404;
  if (document?.versions?.includes(version)) {
    if ((document.misses?.[version] ?? 0) > 0) {
      document.misses[version] -= 1;
      writeFileSync(file, JSON.stringify(all));
    } else {
      status = 200;
    }
  }
  response.writeHead(status).end();
});

server.listen(0, "127.0.0.1", () => process.stdout.write(server.address().port + "\\n"));
`;

  /** A module a planted run loads first, which logs the address of every request it makes. */
  const FETCH_LOG = `
import { appendFileSync } from "node:fs";

const fetched = globalThis.fetch;

globalThis.fetch = (input, init) => {
  appendFileSync(process.env.PLANTED_FETCH_LOG, String(input instanceof Request ? input.url : input) + "\\n");
  return fetched(input, init);
};
`;

  /** The origin of the tarball server, once it listens. */
  let tarballs = "";
  let tarballServer;

  beforeAll(async () => {
    tarballServer = spawn(process.execPath, ["--input-type=module", "--eval", TARBALL_SERVER], {
      stdio: ["ignore", "pipe", "ignore"],
    });

    const [port] = await once(tarballServer.stdout, "data");

    tarballs = `http://127.0.0.1:${String(port).trim()}`;
  });

  afterAll(() => {
    tarballServer?.kill();
  });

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
      fetchLog: join(workspace, "fetch.log"),
      fetchModule: join(workspace, "fetch-log.mjs"),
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
    writeFileSync(files_.fetchModule, FETCH_LOG);
    writeFileSync(files_.registry, JSON.stringify(registry));

    mkdirSync(sibling);
    writeFileSync(join(sibling, "README.md"), "The planted sibling.\n");
    gitIn(sibling)("init", "--quiet", "--initial-branch=main");
    gitIn(sibling)("add", "--all");
    gitIn(sibling)("-c", "commit.gpgsign=false", "commit", "--quiet", "--message", "sibling");

    for (const file of [
      join("release", "release.mjs"),
      join("check", "ci.mjs"),
      join("lib", "directRun.mjs"),
    ]) {
      mkdirSync(dirname(join(root, "scripts", file)), { recursive: true });
      cpSync(join(import.meta.dirname, "..", file), join(root, "scripts", file));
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
      /** The address of every request a run made. */
      fetches: () => linesOf(files_.fetchLog),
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
        spawnSync(
          process.execPath,
          [
            "--import",
            pathToFileURL(files_.fetchModule).href,
            join("scripts", "release", "release.mjs"),
            ...args,
          ],
          {
            cwd: root,
            encoding: "utf8",
            env: {
              ...environment,
              PATH: `${bin}:${environment.PATH}`,
              PLANTED_CI: files_.ci,
              PLANTED_DEPOT_LOG: files_.depotLog,
              PLANTED_FETCH_LOG: files_.fetchLog,
              PLANTED_HELD: files_.held,
              PLANTED_MIRROR: mirror,
              PLANTED_NPM_LOG: files_.npmLog,
              PLANTED_ORIGIN: origin,
              PLANTED_REGISTRY: files_.registry,
              PLANTED_TARBALLS: tarballs,
              RELEASE_MIRROR_URL: mirror,
              RELEASE_POLL_SECONDS: "0",
              RELEASE_REGISTRY_POLL_SECONDS: "0",
              RELEASE_REGISTRY_WAIT_SECONDS: "0",
              RELEASE_WAIT_SECONDS: "0",
              ...variables,
            },
            input,
          },
        ),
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
  /**
   * The commands of the planted npm that build, pack, publish or ask whether a version is served,
   * in the order it was given them.
   */
  const workOf = (calls) =>
    calls.filter((call) => /^(?:ci|run build|pack |publish |published |view \S+@\d)/.test(call));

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
    // which stand for nothing. The run of `main` is then read for its gate's workflow.
    expect(depotCalls()).toEqual([
      `ci run list --repo et/mountaya/sdk-typescript --sha ${git("rev-parse", "HEAD").trim()} --status queued --status running --status finished --status failed --status cancelled -n 50 --output json`,
      "ci status run_1 --output json",
    ]);
  }, 30_000);

  it("passes a commit whose gate finished where mirror.yml failed on the same run", () => {
    // The run of `main` is failed as a whole, its mirror's push to GitHub refused, and the gate
    // passed: the release reads the gate.
    const { run } = repository();
    const checked = run(["1.2.3", "--check"], { variables: { PLANTED_MAIN_MIRROR: "failed" } });

    expect(checked.stderr).toBe("");
    expect(checked.status).toBe(0);
  }, 30_000);

  it("reads the newest run a push of main started, wherever Depot lists it", () => {
    // An older push of `main` on the same commit, whose gate failed, listed before the newer one.
    const { depotCalls, run } = repository();
    const checked = run(["1.2.3", "--check"], { variables: { PLANTED_CI_EARLIER: "1" } });

    expect(checked.stderr).toBe("");
    expect(checked.status).toBe(0);
    expect(depotCalls()).toContain("ci status run_1 --output json");
    expect(depotCalls()).not.toContain("ci status run_0 --output json");
  }, 30_000);

  it("refuses, in one run, a version the manifests do not carry, a commit CI failed on and a dirty tree", () => {
    const { run, setCi, write } = repository();

    // The gate, ci.yml, failed on the run of `main`, and its mirror.yml finished.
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
    expect(refused.stderr).toContain("`depot ci logs run_1 --workflow ci.yml --job <job>`");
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
    const {
      depotCalls,
      fetches,
      git,
      messageIn,
      mirror,
      npmCalls,
      origin,
      pushes,
      registry,
      root,
      run,
      tagsIn,
    } = repository();
    const head = git("rev-parse", "HEAD").trim();
    const released = run(["1.2.3", "--yes"]);

    // git's account of the push is the only thing on stderr.
    expect(released.stderr).not.toContain("refusing");
    expect(released.stderr).toContain(`[new tag]         ${CORE_TAG} -> ${CORE_TAG}`);
    expect(released.status).toBe(0);
    // Each publish finds every tag on origin already: the tags went out before any package. And
    // each is followed by the question whether the registry serves it, before the next one.
    expect(workOf(npmCalls())).toEqual([
      "ci",
      "run build",
      "pack --dry-run -w packages/core",
      "pack --dry-run -w packages/app",
      "publish -w packages/core --access public",
      "published @planted/core@1.2.3 with 2 tag(s) on origin and 2 on the mirror",
      "view @planted/core@1.2.3 version dist.tarball --json --prefer-online",
      "publish -w packages/app --access public",
      "published @planted/app@1.2.3 with 2 tag(s) on origin and 2 on the mirror",
      "view @planted/app@1.2.3 version dist.tarball --json --prefer-online",
    ]);

    const out = released.stdout;
    const approval = out
      .split("\n")
      .filter((line) => line.includes("skip two-factor authentication for the next 5 minutes"));

    // Said once, before the first publish, which is where npm asks for its approval.
    expect(approval).toHaveLength(1);
    expect(out.indexOf(approval[0] ?? "")).toBeLessThan(
      out.indexOf("release: npm publish -w packages/core --access public"),
    );
    // npm's own words reach the person as npm writes them.
    expect(out).toContain("+ @planted/core@1.2.3\n");
    // The wait for the mirror and the last line come after the publish.
    expect(out.indexOf("release: Published @planted/app@1.2.3.")).toBeLessThan(
      out.indexOf("release: the mirror lists every tag of the release"),
    );
    expect(out.trim().split("\n").at(-1)).toBe(
      `release: the @mountaya/* packages are released at 1.2.3: on npm (https://www.npmjs.com/org/mountaya), and tagged on origin and on the mirror, ${mirror}/releases.`,
    );
    expect(registry()["@planted/app"]).toMatchObject({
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
    // The mirror is judged by mirror.yml's runs of the tags' push, read on Depot.
    expect(depotCalls()).toEqual(
      expect.arrayContaining([
        "ci status run_tag_0 --output json",
        "ci status run_tag_1 --output json",
      ]),
    );
    // Nothing is asked of GitHub's API: the only requests are for the tarballs.
    expect(fetches()).toHaveLength(2);
    expect(fetches().filter((address) => !address.startsWith(`${tarballs}/tarball?`))).toEqual([]);
    // No commit, and no push but of the tags.
    expect(git("rev-parse", "HEAD").trim()).toBe(head);
    expect([...pushes()].sort()).toEqual([`refs/tags/${APP_TAG}`, `refs/tags/${CORE_TAG}`]);
    expect(existsSync(join(root, ".git", "mountaya", "release.lock"))).toBe(false);
  }, 30_000);

  it("stops once the packages are out where mirror.yml never runs, and run again waits for it alone", () => {
    const { hold, mirror, npmCalls, origin, registry, release, run, tagsIn } = repository();

    // The mirror is held, and the runs of the tags' push stay queued.
    hold();

    const stopped = run(["1.2.3", "--yes"]);

    expect(stopped.status).toBe(1);
    expect(refusalsIn(stopped.stderr)).toEqual([
      `The mirror, ${mirror}, does not hold every tag of the release after 0 seconds.`,
    ]);
    expect(stopped.stderr).toContain(`    ${CORE_TAG}: mirror.yml's run run_tag_0 is queued`);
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
    expect(resumed.stdout).toContain("release: the mirror lists every tag of the release");
    // Nothing left to publish: no build, no publish, and no account asked about.
    expect(workOf(npmCalls().slice(before))).toEqual([]);
    expect(npmCalls().slice(before)).not.toContain("whoami");
  }, 30_000);

  it("stops at the first ask where mirror.yml failed on the tags' runs and the mirror lacks them, with the end of its log", () => {
    const { depotCalls, fetches, hold, mirror, registry, run } = repository();

    // Depot cannot reach the mirror: the runs of the tags' push fail, and it holds nothing.
    hold();

    const stopped = run(["1.2.3", "--yes"], {
      variables: {
        PLANTED_MIRROR_RUNS: JSON.stringify({ tags: "failed" }),
        RELEASE_POLL_SECONDS: "0.1",
        RELEASE_WAIT_SECONDS: "1",
      },
    });

    expect(stopped.status).toBe(1);
    expect(refusalsIn(stopped.stderr)).toEqual([
      `mirror.yml's run run_tag_0 on Depot failed, and the mirror, ${mirror},`,
    ]);
    expect(stopped.stderr).toContain(
      `does not list ${CORE_TAG}, ${APP_TAG} at the object made here.`,
    );
    // The log of the failed job's last attempt, its last lines alone.
    expect(depotCalls()).toContain("ci logs att_run_tag_0_mirror_2");
    expect(stopped.stderr).toContain("    att_run_tag_0_mirror_2 line 11\n");
    expect(stopped.stderr).toContain("    att_run_tag_0_mirror_2 line 30\n");
    expect(stopped.stderr).not.toContain("att_run_tag_0_mirror_2 line 10\n");
    // One list for CI's gate, and one ask of the mirror's runs: no wait followed it.
    expect(depotCalls().filter((call) => call.startsWith("ci run list "))).toHaveLength(2);
    expect(stopped.stdout).not.toContain("waiting for mirror.yml");
    expect(Object.keys(registry()).sort()).toEqual(["@planted/app", "@planted/core"]);
    expect(fetches().filter((address) => !address.startsWith(`${tarballs}/tarball?`))).toEqual([]);
  }, 30_000);

  it("run again once a person mirrored the tags by hand, passes on the failed run, warning of the Releases", () => {
    const { hold, mirror, release, run, tagsIn, origin } = repository();
    const failed = {
      PLANTED_MIRROR_RUNS: JSON.stringify({ tags: "failed" }),
      RELEASE_POLL_SECONDS: "0.1",
      RELEASE_WAIT_SECONDS: "1",
    };

    hold();
    expect(run(["1.2.3", "--yes"], { variables: failed }).status).toBe(1);

    // What `.agents/mirror` does by hand: the mirror now holds every tag at the object origin holds.
    release();
    expect(tagsIn(mirror)).toEqual(tagsIn(origin));

    // Depot still lists the same failed runs, which no re-run changes.
    const resumed = run(["1.2.3", "--yes"], { variables: failed });

    expect(resumed.stderr).not.toContain("refusing");
    expect(resumed.status).toBe(0);
    expect(resumed.stderr).toContain(
      `release: warning: the mirror, ${mirror}, lists ${CORE_TAG}, ${APP_TAG} at the object made here,`,
    );
    expect(resumed.stderr).toContain("their GitHub Releases were not verified.");
    expect(resumed.stdout).toContain("release: the mirror lists every tag of the release.");
  }, 30_000);

  it("passes where the tags' runs were cancelled and a later push of main finished mirror.yml", () => {
    const { depotCalls, run } = repository();
    const released = run(["1.2.3", "--yes"], {
      variables: {
        PLANTED_MIRROR_RUNS: JSON.stringify({
          later: { ref: "refs/heads/main", status: "finished" },
          tags: "cancelled",
        }),
      },
    });

    expect(released.stderr).not.toContain("refusing");
    expect(released.status).toBe(0);
    expect(released.stdout).toContain("release: the mirror lists every tag of the release");
    // The later run judges the tags, and the cancelled ones are not asked about.
    expect(depotCalls()).toContain("ci status run_later --output json");
    expect(depotCalls()).not.toContain("ci status run_tag_0 --output json");
  }, 30_000);

  it("passes where Depot lists a cancelled run of the tags' push before the one that finished", () => {
    // The concurrency group of mirror.yml ran one run of the push and cancelled the other, and
    // both were made in the same second, the cancelled one listed first.
    const { run } = repository();
    const released = run(["1.2.3", "--yes"], {
      variables: {
        PLANTED_MIRROR_RUNS: JSON.stringify({
          tags: { [APP_TAG]: "cancelled", [CORE_TAG]: "finished" },
        }),
      },
    });

    expect(released.stderr).not.toContain("refusing");
    expect(released.status).toBe(0);
  }, 30_000);

  it("waits while mirror.yml is running, and passes once it finished", () => {
    const { fetches, run } = repository();
    const released = run(["1.2.3", "--yes"], {
      variables: {
        PLANTED_MIRROR_RUNS: JSON.stringify({ tags: ["running", "running", "finished"] }),
        RELEASE_POLL_SECONDS: "0.1",
        RELEASE_WAIT_SECONDS: "1",
      },
    });

    expect(released.stderr).not.toContain("refusing");
    expect(released.status).toBe(0);
    expect(
      released.stdout
        .split("\n")
        .filter((line) => line.startsWith("release: waiting for mirror.yml")),
    ).toEqual([
      `release: waiting for mirror.yml on Depot: ${CORE_TAG} (mirror.yml's run run_tag_0 is running), ${APP_TAG} (mirror.yml's run run_tag_0 is running) (ask 1 of 10).`,
      `release: waiting for mirror.yml on Depot: ${CORE_TAG} (mirror.yml's run run_tag_0 is running), ${APP_TAG} (mirror.yml's run run_tag_0 is running) (ask 2 of 10).`,
    ]);
    expect(fetches().filter((address) => !address.startsWith(`${tarballs}/tarball?`))).toEqual([]);
  }, 30_000);

  it("waits for the mirror to list the tags where depot's answer cannot be read, and says so", () => {
    const { run } = repository();
    const released = run(["1.2.3", "--yes"], { variables: { PLANTED_DEPOT_GARBLED: "1" } });

    expect(released.stderr).toContain(
      "release: warning: depot printed no list of runs, so mirror.yml's run cannot be read: waiting",
    );
    expect(released.stderr).not.toContain("refusing");
    expect(released.status).toBe(0);
    expect(released.stdout).toContain("release: the mirror lists every tag of the release");
  }, 30_000);

  it("run again after a stop between the push and the publish, publishes and neither tags nor pushes again", () => {
    const { npmCalls, origin, pushes, run, tagsIn } = repository();
    const stopped = run(["1.2.3", "--yes"], { variables: { PLANTED_NPM_FAILS: "@planted/core" } });

    expect(stopped.status).toBe(1);
    expect(refusalsIn(stopped.stderr)).toEqual([
      `Publishing ${CORE_TAG} failed: npm's message is above the wait, and the registry does not list`,
    ]);
    // npm's message comes before the refusal that points at it.
    expect(stopped.stderr.indexOf("npm error code E500")).toBeLessThan(
      stopped.stderr.indexOf("release: refusing"),
    );
    // The run says at once why it still waits, and for how long.
    expect(stopped.stdout).toMatch(
      new RegExp(
        `release: npm failed to publish ${CORE_TAG.replace(/[.@/]/g, "\\$&")}: its message is above\\. The run waits up to .+ only in case an earlier publish of it is still being processed\\.`,
      ),
    );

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
      "published @planted/core@1.2.3 with 2 tag(s) on origin and 2 on the mirror",
      "published @planted/app@1.2.3 with 2 tag(s) on origin and 2 on the mirror",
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
      "published @planted/app@1.2.3 with 2 tag(s) on origin and 2 on the mirror",
    ]);
  }, 30_000);

  it("asks for no code where npm wants a second factor and no terminal is attached, and stops on npm's message", () => {
    // npm asks for its approval, or for an authenticator's code, on a terminal alone; given none,
    // it fails, and the release reads its standard input for nothing.
    const { origin, registry, run, tagsIn } = repository();
    const stopped = run(["1.2.3", "--yes"], {
      input: "123456\n",
      variables: { PLANTED_NPM_OTP: "1" },
    });

    expect(stopped.status).toBe(1);
    expect(stopped.stderr).toContain("npm error code EOTP");
    expect(stopped.stderr).not.toContain("release: npm asks");
    expect(refusalsIn(stopped.stderr)).toEqual([
      `Publishing ${CORE_TAG} failed: npm's message is above the wait, and the registry does not list`,
    ]);
    expect(tagsIn(origin)).toHaveLength(2);
    expect(registry()).toEqual({});
  }, 30_000);

  it("waits after each publish until the registry lists the version and serves its tarball", () => {
    const { npmCalls, run } = repository();
    const released = run(["1.2.3", "--yes"], {
      variables: {
        PLANTED_NPM_LATE: "2",
        PLANTED_TARBALL_LATE: "1",
        RELEASE_REGISTRY_POLL_SECONDS: "0.1",
        RELEASE_REGISTRY_WAIT_SECONDS: "1",
      },
    });

    expect(released.stderr).not.toContain("refusing");
    expect(released.status).toBe(0);
    expect(
      released.stdout
        .split("\n")
        .filter((line) => line.startsWith(`release: the registry does not serve ${CORE_TAG}`)),
    ).toEqual([
      `release: the registry does not serve ${CORE_TAG} yet: it does not list 1.2.3 (ask 1 of 10).`,
      `release: the registry does not serve ${CORE_TAG} yet: it does not list 1.2.3 (ask 2 of 10).`,
      `release: the registry does not serve ${CORE_TAG} yet: its tarball answers 404 (ask 3 of 10).`,
    ]);

    // The next package is published once the one before it is served, not before.
    const work = workOf(npmCalls());

    expect(work.slice(work.indexOf("publish -w packages/core --access public"))).toEqual([
      "publish -w packages/core --access public",
      "published @planted/core@1.2.3 with 2 tag(s) on origin and 2 on the mirror",
      ...Array.from(
        { length: 4 },
        () => "view @planted/core@1.2.3 version dist.tarball --json --prefer-online",
      ),
      "publish -w packages/app --access public",
      "published @planted/app@1.2.3 with 2 tag(s) on origin and 2 on the mirror",
      ...Array.from(
        { length: 4 },
        () => "view @planted/app@1.2.3 version dist.tarball --json --prefer-online",
      ),
    ]);
  }, 30_000);

  it("takes a publish npm refuses as done where the registry lists the version", () => {
    const { run } = repository({
      registry: { "@planted/core": { "dist-tags": { latest: "1.2.3" }, versions: ["1.2.3"] } },
    });
    // The registry says it lacks the core until a publish of it is refused, as a run again finds
    // a version the registry still processes.
    const released = run(["1.2.3", "--yes"], {
      variables: { PLANTED_REGISTRY_STALE: "@planted/core" },
    });

    expect(released.stderr).toContain("You cannot publish over the previously published versions");
    expect(released.stderr).not.toContain("refusing");
    expect(released.status).toBe(0);
    expect(released.stdout).toContain(
      `release: npm failed, and the registry serves ${CORE_TAG}: an earlier publish of it landed.`,
    );
    expect(released.stdout).toContain(`release: Published ${APP_TAG}.`);
  }, 30_000);

  it("stops where npm accepted a publish the registry never lists, naming the staged publish", () => {
    const { run } = repository();
    const stopped = run(["1.2.3", "--yes"], { variables: { PLANTED_NPM_STAGES: "1" } });

    expect(stopped.status).toBe(1);
    expect(refusalsIn(stopped.stderr)).toEqual([
      `npm accepted ${CORE_TAG}, and the registry does not list 1.2.3 after 0 seconds.`,
    ]);
    expect(stopped.stderr).toContain("`npm stage list @planted/core`");
  }, 30_000);

  it("stops where the registry does not serve the release as latest, naming what fixes it", () => {
    const { run } = repository();
    const stopped = run(["1.2.3", "--yes"], { variables: { PLANTED_NPM_UNTAGGED: "1" } });

    expect(stopped.status).toBe(1);
    expect(refusalsIn(stopped.stderr)).toEqual([
      "The registry does not serve 1.2.3 as `latest` of every package, so `npm install` would",
    ]);
    expect(stopped.stderr).toContain("`npm dist-tag add <name>@1.2.3 latest`");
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
    // Only the run --check made asked CI: its list of runs, and the run of `main`.
    expect(depotCalls()).toHaveLength(2);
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
