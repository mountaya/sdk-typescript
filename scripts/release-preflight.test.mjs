import { execFileSync, spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { devNull, tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import {
  installLinesOf,
  licenceFileOf,
  licenceGapOf,
  refusalsOf,
  siblingsRefusal,
  tagPushOf,
} from "./release-preflight.mjs";

/**
 * The refusals of `scripts/release-preflight.mjs`, each alone, all together, and none.
 *
 * The script is the one gate that says "not yet" to a publish, and a publish is the one action
 * here that cannot be taken back, so a refusal that stops firing is found by a consumer. A run
 * of the script reads the repository it stands in, which is dirty or clean by the hour, so the
 * rule is held on what a run reads: a manifest, its licence text, a status, a list of changesets,
 * what `origin` holds of `main`, the siblings beside it and their pins, and the install lines of
 * the READMEs beside the worker version the elements state.
 *
 * The run is held as well, since its exit code is the whole of what `npm run release` reads:
 * the script is started in repositories this suite plants, each with a copy of the script in
 * it, a bare repository as its `origin`, a sibling pinned in its `siblings.lock`, and a planted
 * `mise` that stands in for the gate, because the script reads the repository it stands in and
 * takes no other.
 */

/** A licence copied from its template before the publisher filled it in. */
const TEMPLATE_LICENCE =
  "PLANTED LICENSE\nVersion 1.0, [DATE]\n\nCopyright (c) [YEAR] the planted holder.\n";

/** The maplibre-gl the planted elements' worker is built from. */
const WORKER = "6.14.0";

/** The commit a ready repository stands on, and the siblings CI tested it against, at their pins. */
const HEAD = "4f6c1d2e8a9b0c3d5e7f9a1b2c3d4e5f6a7b8c9d";
const SCHEMAS = "9f8e7d6c5b4a39281706f5e4d3c2b1a098765432";
const SIBLINGS = [
  {
    dirty: false,
    head: "0a1b2c3d4e5f60718293a4b5c6d7e8f901234567",
    name: "ai",
    pin: "0a1b2c3d4e5f60718293a4b5c6d7e8f901234567",
  },
  { dirty: false, head: SCHEMAS, name: "schemas", pin: SCHEMAS },
];

/** What a run reads of a repository that is ready to publish. */
const ready = {
  branch: "main",
  changesetEntries: ["README.md", "config.json"],
  head: HEAD,
  installLines: [
    {
      file: "packages/elements/README.md",
      words: ["@mountaya/elements", `maplibre-gl@${WORKER}`, "@mountaya/client"],
    },
  ],
  licenceText: "Copyright (c) the planted holder. Permission is granted on these terms.\n",
  manifest: { license: "MIT", name: "@planted/root" },
  node: "26.9.0",
  origin: "https://example.invalid/planted.git",
  originMain: HEAD,
  pinnedNode: "26.9.0",
  siblings: SIBLINGS,
  status: "",
  workerVersion: WORKER,
};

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
});

describe("the licence", () => {
  it("is not stated by a manifest that reads UNLICENSED, whatever its text holds", () => {
    for (const licenceText of [ready.licenceText, TEMPLATE_LICENCE, undefined]) {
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
    const licenceText = `${ready.licenceText}Version ${field}\n`;

    expect(licenceGapOf({ licenceText, manifest: ready.manifest })).toBe(
      `the root manifest reads \`MIT\` and LICENSE still holds the unfilled field \`${field}\``,
    );
  });

  it("reads no bracket a licence writes as prose for an unfilled field", () => {
    // The control: legal text brackets a word in lower case, a reference or a citation, and a
    // rule that refused every bracket would refuse a licence nobody left unfinished.
    for (const prose of ["[Updated 2023-01]", "section [a]", "[1]", "[sic]", "[ ]"]) {
      expect(
        licenceGapOf({ licenceText: `${ready.licenceText}${prose}\n`, manifest: ready.manifest }),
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
    // The control that the rule and the tree agree: the root's licence passes the rule a publish
    // is refused by, so a release stops on that rule only when somebody breaks the terms.
    const root = join(import.meta.dirname, "..");
    const manifest = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
    const licenceText = readFileSync(join(root, licenceFileOf(manifest.license)), "utf8");

    expect(licenceGapOf({ licenceText, manifest })).toBeNull();
  });

  it("words what a publish would ship in a sentence true of every gap, with no count", () => {
    const gaps = [
      { licenceText: ready.licenceText, manifest: {} },
      { licenceText: ready.licenceText, manifest: { license: "UNLICENSED" } },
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
    expect(licenceGapOf({ licenceText: ready.licenceText, manifest })).toBe(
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

  it("is stated by a manifest that names terms beside a text that holds them", () => {
    expect(licenceGapOf(ready)).toBeNull();
    expect(
      licenceGapOf({ ...ready, manifest: { license: "SEE LICENSE IN LICENSE.txt" } }),
    ).toBeNull();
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
  it("are refused while one is pending, each by its path", () => {
    const refusals = refusalsOf({
      ...ready,
      changesetEntries: ["README.md", "config.json", "a-new-entry.md", "a-fix.md"],
    });

    expect(refusals).toHaveLength(1);
    expect(refusals[0]).toContain("2 changeset(s) are still pending");
    expect(refusals[0]).toContain("    .changeset/a-new-entry.md");
    expect(refusals[0]).toContain("    .changeset/a-fix.md");
    expect(refusals[0]).not.toContain(".changeset/README.md");
    expect(refusals[0]).toContain("Fix: run `npm run version`");
  });
});

describe("the runtime", () => {
  it("is refused where it is not the version mise.toml pins, naming both", () => {
    const refusals = refusalsOf({ ...ready, node: "24.0.0" });

    expect(refusals).toHaveLength(1);
    expect(refusals[0]).toContain("The release runs on Node 24.0.0 and `mise.toml` pins 26.9.0");
    expect(refusals[0]).toContain("Fix: switch to 26.9.0");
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

  it("is passed where the pin is the Node running the release", () => {
    expect(refusalsOf({ ...ready, pinnedNode: "26.9.0" })).toEqual([]);
  });
});

describe("the branch", () => {
  it("is refused where it is not main, by its name", () => {
    const refusals = refusalsOf({ ...ready, branch: "feature/maps" });

    expect(refusals).toHaveLength(1);
    expect(refusals[0]).toContain("The release stands on `feature/maps`");
    expect(refusals[0]).toContain("Fix: check out `main`");
  });

  it("is refused where no branch is checked out", () => {
    const [refusal] = refusalsOf({ ...ready, branch: "HEAD" });

    expect(refusal).toContain("The release stands on no branch");
  });
});

describe("origin's main", () => {
  it("is refused where no remote named origin is configured, naming the remote to set", () => {
    const refusals = refusalsOf({ ...ready, origin: undefined, originMain: undefined });

    expect(refusals).toHaveLength(1);
    expect(refusals[0]).toContain("No remote named `origin` is configured");
    expect(refusals[0]).toContain("Fix: set the remote (`git remote add origin <url>`)");
  });

  it("is refused where asking origin failed, with the reason it gave", () => {
    const [refusal, ...rest] = refusalsOf({
      ...ready,
      originFailure: "fatal: unable to access the remote",
      originMain: undefined,
    });

    expect(rest).toEqual([]);
    expect(refusal).toContain(
      "Asking `origin` (https://example.invalid/planted.git) for its `main` failed: fatal: unable to access the remote",
    );
    expect(refusal).toContain("Fix: reach the remote, then re-run.");
  });

  it("is refused where origin holds no main", () => {
    const [refusal] = refusalsOf({ ...ready, originMain: "" });

    expect(refusal).toContain("`origin` (https://example.invalid/planted.git) holds no `main`");
    expect(refusal).toContain("Fix: push `main` to it, then re-run.");
  });

  it("is refused where origin's main is another commit, naming both", () => {
    const refusals = refusalsOf({
      ...ready,
      originMain: "77d3a0c4b1e2f3a4b5c6d7e8f9a0b1c2d3e4f5a6",
    });

    expect(refusals).toHaveLength(1);
    expect(refusals[0]).toContain(
      "This commit (4f6c1d2e8a9b) is not the one `origin`'s `main` is at (77d3a0c4b1e2).",
    );
    expect(refusals[0]).toContain("Fix: push `main`, or check out the commit `origin` holds");
  });

  it("is passed where origin's main is the commit checked out", () => {
    expect(refusalsOf({ ...ready, originMain: HEAD })).toEqual([]);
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
      "    ../schemas: at 111111111111, and siblings.lock pins 9f8e7d6c5b4a",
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

  it("names every sibling out of place in one refusal", () => {
    const refusal = siblingsRefusal([
      { ...SIBLINGS[0], dirty: true },
      { ...SIBLINGS[1], head: "2".repeat(40) },
    ]);

    expect(refusal).toContain("    ../ai: has uncommitted or untracked files");
    expect(refusal).toContain(
      "    ../schemas: at 222222222222, and siblings.lock pins 9f8e7d6c5b4a",
    );
  });

  it("is passed where each is clean at its pin", () => {
    expect(siblingsRefusal(SIBLINGS)).toBeNull();
  });
});

describe("the tags a publish creates", () => {
  it("are pushed by one command naming each package of the fixed group as a whole ref", () => {
    expect(
      tagPushOf({
        config: { fixed: [["@planted/b", "@planted/a"]] },
        manifests: [
          { name: "@planted/a", version: "1.2.3" },
          { name: "@planted/b", version: "1.2.3" },
          { name: "@planted/outside", version: "9.9.9" },
        ],
      }),
    ).toBe("git push origin refs/tags/@planted/b@1.2.3 refs/tags/@planted/a@1.2.3");
  });

  it("leave out a name no package carries, and are none where the group names none", () => {
    const manifests = [{ name: "@planted/a", version: "1.2.3" }];

    expect(tagPushOf({ config: { fixed: [["@planted/a", "@planted/gone"]] }, manifests })).toBe(
      "git push origin refs/tags/@planted/a@1.2.3",
    );
    expect(tagPushOf({ config: { fixed: [] }, manifests })).toBeNull();
    expect(tagPushOf({ config: {}, manifests })).toBeNull();
    expect(tagPushOf({ config: undefined, manifests })).toBeNull();
  });

  it("name every package of this repository, at the train's one version", () => {
    // The control on the reader: the real group and the real manifests, so a config the reader
    // misread would print a push that leaves a release's tags behind.
    const root = join(import.meta.dirname, "..");
    const manifests = readdirSync(join(root, "packages"))
      .map((name) => join(root, "packages", name, "package.json"))
      .map((file) => JSON.parse(readFileSync(file, "utf8")));
    const command = tagPushOf({
      config: JSON.parse(readFileSync(join(root, ".changeset", "config.json"), "utf8")),
      manifests,
    });

    for (const { name, version } of manifests) {
      expect(command).toContain(` refs/tags/${name}@${version}`);
    }
    expect(command?.split(" ").length).toBe(3 + manifests.length);
  });
});

describe("the renderer's install lines", () => {
  /** The first line of each refusal a set of install lines draws from a ready repository. */
  const headsOf = (installLines, overrides = {}) =>
    refusalsOf({ ...ready, installLines, ...overrides }).map((refusal) => refusal.split("\n")[0]);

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
      headsOf([
        { file: "README.md", words: [`maplibre-gl@${WORKER}`] },
        {
          file: "packages/studio-react/README.md",
          words: ["@maplibre/maplibre-gl-directions", "terra-draw-maplibre-gl-adapter", "react"],
        },
      ]),
    ).toEqual([]);
    expect(headsOf([])).toEqual([]);
  });

  it("are refused where the elements state no worker version, and pass where no line needs one", () => {
    const unstated = { workerVersion: undefined };

    expect(headsOf([{ file: "README.md", words: [`maplibre-gl@${WORKER}`] }], unstated)).toEqual([
      "An install line names maplibre-gl, and the elements state no MAPLIBRE_WORKER_VERSION to",
    ]);
    expect(headsOf([{ file: "README.md", words: ["react"] }], unstated)).toEqual([]);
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

describe("a repository that is not ready in every way", () => {
  it("is told every reason in one run, the licence first and the gate last", () => {
    const refusals = refusalsOf({
      branch: "feature",
      changesetEntries: ["README.md", "pending.md"],
      head: HEAD,
      installLines: [{ file: "README.md", words: ["maplibre-gl"] }],
      licenceText: ready.licenceText,
      manifest: { license: "UNLICENSED" },
      node: "24.0.0",
      pinnedNode: "26.9.0",
      siblings: undefined,
      status: "?? untracked.ts\n",
      workerVersion: WORKER,
    });

    expect(refusals.map((refusal) => refusal.split("\n")[0])).toEqual([
      "The licence is not ready to publish under: the root manifest reads `UNLICENSED`, which grants no licence.",
      "The working tree has 1 uncommitted change(s). `changeset publish` tags the",
      "1 changeset(s) are still pending, so the versions on disk are the ones",
      "The release runs on Node 24.0.0 and `mise.toml` pins 26.9.0, so the tarballs would be",
      "The release stands on `feature`, and a release",
      "No remote named `origin` is configured, so nothing says this commit is the `main`",
      "An install line names maplibre-gl at another version than the one the elements' worker",
      "`siblings.lock` is missing, so nothing names the sibling commits CI tested this repository",
    ]);
  });

  it("words no refusal with an em dash", () => {
    const refusals = [
      ...refusalsOf({
        branch: "HEAD",
        changesetEntries: ["pending.md"],
        head: HEAD,
        installLines: [{ file: "README.md", words: ["maplibre-gl@6.10.0"] }],
        licenceText: undefined,
        manifest: {},
        node: "24.0.0",
        pinnedNode: "26.9.0",
        siblings: undefined,
        status: Array.from({ length: 12 }, (_, index) => `?? file-${index}`).join("\n"),
        workerVersion: WORKER,
      }),
      ...refusalsOf({ ...ready, pinnedNode: undefined }),
      ...refusalsOf({ ...ready, workerVersion: undefined }),
      ...refusalsOf({ ...ready, originFailure: "fatal: no route", originMain: undefined }),
      ...refusalsOf({ ...ready, originMain: "" }),
      ...refusalsOf({ ...ready, originMain: "0".repeat(40) }),
      ...refusalsOf({ ...ready, siblings: [{ ...SIBLINGS[0], head: undefined }] }),
      ...refusalsOf({ ...ready, siblings: [{ ...SIBLINGS[0], dirty: true }] }),
      ...refusalsOf({ ...ready, siblings: [{ ...SIBLINGS[0], head: "0".repeat(40) }] }),
    ];

    expect(refusals).toHaveLength(16);
    expect(refusals.join("\n")).not.toContain("\u2014");
  });
});

describe("a run of the script", () => {
  const roots = [];

  afterEach(() => {
    for (const root of roots.splice(0)) {
      rmSync(root, { force: true, recursive: true });
    }
  });

  /**
   * The environment every planted repository's git runs under: no variable of an enclosing git
   * command, which would point these at the repository the suite runs in, no configuration of
   * the machine's, and an identity for the one commit.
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

  /**
   * The `mise` a planted repository's run finds first on its PATH, standing in for the gate:
   * `mise run ci` appends a line to `PLANTED_GATE_LOG`, outside the tree, so a test counts the
   * runs without dirtying it, prints that it ran, and fails where `PLANTED_GATE_FAILS` is set.
   */
  const PLANTED_MISE = [
    "#!/bin/sh",
    '[ "$1 $2" = "run ci" ] || exit 2',
    '[ "$CI" = true ] || exit 3',
    'echo run >>"$PLANTED_GATE_LOG"',
    "echo 'planted gate ran'",
    '[ -z "$PLANTED_GATE_FAILS" ] || exit 1',
    "",
  ].join("\n");

  /**
   * A repository that is ready to publish but for what `files` replaces: the script and the
   * modules it imports, a manifest that names terms, a LICENSE that holds them, a changeset
   * directory with nothing pending and a `fixed` group of two packages, a `mise.toml` that pins
   * the Node this suite runs on, an elements README whose install line names the maplibre-gl its
   * worker module states, and an agent manifest naming one sibling, all in one commit on `main`. A
   * value of `null` leaves the file out. Beside it stands that sibling, a clone of one commit, and
   * unless `lock` is false, the repository's `siblings.lock` pins it there; unless `origin` is false,
   * a bare repository is its `origin` and holds that `main`.
   */
  const repository = (files = {}, { lock = true, origin = true } = {}) => {
    const workspace = mkdtempSync(join(tmpdir(), "release-preflight-"));
    const root = join(workspace, "planted");
    const sibling = join(workspace, "sib");
    const bin = join(workspace, "bin");
    const write = (file, text) => {
      mkdirSync(dirname(join(root, file)), { recursive: true });
      writeFileSync(join(root, file), text);
    };
    const gitIn =
      (dir) =>
      (...args) =>
        execFileSync("git", args, { cwd: dir, encoding: "utf8", env: environment });
    const git = gitIn(root);
    const gateLog = join(workspace, "gate.log");

    roots.push(workspace);
    mkdirSync(root);
    mkdirSync(bin);
    writeFileSync(join(bin, "mise"), PLANTED_MISE, { mode: 0o755 });

    mkdirSync(sibling);
    writeFileSync(join(sibling, "README.md"), "The planted sibling.\n");
    gitIn(sibling)("init", "--quiet", "--initial-branch=main");
    gitIn(sibling)("add", "--all");
    gitIn(sibling)("-c", "commit.gpgsign=false", "commit", "--quiet", "--message", "sibling");
    const pin = gitIn(sibling)("rev-parse", "HEAD").trim();

    for (const file of ["release-preflight.mjs", "ci.mjs", join("lib", "directRun.mjs")]) {
      mkdirSync(dirname(join(root, "scripts", file)), { recursive: true });
      cpSync(join(import.meta.dirname, file), join(root, "scripts", file));
    }

    const planted = {
      ".agents/manifest.json": `${JSON.stringify({ siblings: ["sib"] })}\n`,
      ".changeset/README.md": "The directory's own documentation.\n",
      ".changeset/config.json": `${JSON.stringify({ fixed: [["@planted/a", "@planted/b"]] })}\n`,
      "packages/a/package.json": JSON.stringify({ name: "@planted/a", version: "1.2.3" }),
      "packages/b/package.json": JSON.stringify({ name: "@planted/b", version: "1.2.3" }),
      "packages/elements/README.md": `\`\`\`bash\nnpm install @mountaya/elements maplibre-gl@${WORKER}\n\`\`\`\n`,
      "packages/elements/src/compose/rules/maplibreWorkerVersion.gen.ts": `export const MAPLIBRE_WORKER_VERSION = "${WORKER}";\n`,
      "mise.toml": `[tools]\nnode = "${process.versions.node}"\n`,
      LICENSE: ready.licenceText,
      "package.json": JSON.stringify(ready.manifest),
      ...(lock
        ? {
            "siblings.lock": `# The sibling commits CI tests this repository against.\nsib ${pin}\n`,
          }
        : {}),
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
    git("-c", "commit.gpgsign=false", "commit", "--quiet", "--message", "planted");

    if (origin) {
      execFileSync(
        "git",
        ["init", "--quiet", "--bare", "--initial-branch=main", `${root}.origin`],
        {
          env: environment,
        },
      );
      git("remote", "add", "origin", `${root}.origin`);
      git("push", "--quiet", "origin", "main");
    }

    return {
      gateRuns: () =>
        existsSync(gateLog) ? readFileSync(gateLog, "utf8").split("\n").filter(Boolean).length : 0,
      git,
      root,
      run: (variables = {}) =>
        spawnSync(process.execPath, [join("scripts", "release-preflight.mjs")], {
          cwd: root,
          encoding: "utf8",
          env: {
            ...environment,
            PATH: `${bin}:${environment.PATH}`,
            PLANTED_GATE_LOG: gateLog,
            ...variables,
          },
        }),
      sibling: gitIn(sibling),
      siblingDir: sibling,
      write,
    };
  };

  /** What a run that passes prints: the pass line, then the push of the planted group's tags. */
  const PASSED =
    "release-preflight: licence stated, tree clean, versions bumped, Node pinned, on main at " +
    "origin's main, the siblings at their pins, maplibre-gl at the worker's version, the gate passed.\n" +
    "\n`changeset publish` tags each package it publishes and pushes no tag. Once it has, push them:\n" +
    "\n  git push origin refs/tags/@planted/a@1.2.3 refs/tags/@planted/b@1.2.3\n";

  /** What a run prints before it starts the gate, every other check having passed. */
  const GATE_STARTED =
    /^release-preflight: every check passed; running the gate on [0-9a-f]{12} \(`mise run ci`\)\.\n\nplanted gate ran\n/;

  /**
   * The first line of each refusal a run printed, in the order it printed them. A refusal opens
   * at the margin, and the paths and the fix beneath it are indented.
   */
  const refusalsIn = (stderr) =>
    stderr
      .trim()
      .split("\n\n")
      .filter((block) => !block.startsWith(" ") && !block.startsWith("release-preflight:"))
      .map((block) => block.split("\n")[0]);

  it("exits 0 with the pass line and the tag push, nothing on stderr, in a repository that is ready", () => {
    const { gateRuns, run } = repository();
    const passed = run();

    expect(passed.stderr).toBe("");
    expect(passed.stdout).toMatch(GATE_STARTED);
    expect(passed.stdout.endsWith(PASSED)).toBe(true);
    expect(passed.status).toBe(0);
    expect(gateRuns()).toBe(1);
  });

  it("prints no tag push where the fixed group names no package", () => {
    const passed = repository({ ".changeset/config.json": "{}\n" }).run();

    expect(passed.status).toBe(0);
    expect(passed.stdout.endsWith(`${PASSED.split("\n")[0]}\n`)).toBe(true);
  });

  it("exits 1 on an example README whose install line names maplibre-gl bare", () => {
    const refused = repository({
      "examples/map/README.md": "```bash\nnpm install maplibre-gl\n```\n",
    }).run();

    expect(refused.status).toBe(1);
    expect(refused.stdout).toBe("");
    expect(refused.stderr).toContain("    examples/map/README.md: maplibre-gl\n");
    expect(refusalsIn(refused.stderr)).toEqual([
      "An install line names maplibre-gl at another version than the one the elements' worker",
    ]);
  });

  it("exits 1 on the placeholder licence alone, with the refusal on stderr and nothing on stdout", () => {
    const refused = repository({ "package.json": JSON.stringify({ license: "UNLICENSED" }) }).run();

    expect(refused.status).toBe(1);
    expect(refused.stdout).toBe("");
    expect(refused.stderr.startsWith("\nrelease-preflight: refusing to publish.\n\n")).toBe(true);
    expect(refusalsIn(refused.stderr)).toEqual([
      "The licence is not ready to publish under: the root manifest reads `UNLICENSED`, which grants no licence.",
    ]);
  });

  it("exits 1 where the manifest names terms and LICENSE still holds an unfilled field", () => {
    const refused = repository({ LICENSE: TEMPLATE_LICENCE }).run();

    expect(refused.status).toBe(1);
    expect(refused.stdout).toBe("");
    expect(refusalsIn(refused.stderr)).toEqual([
      "The licence is not ready to publish under: the root manifest reads `MIT` and LICENSE still holds the unfilled field `[DATE]`.",
    ]);
  });

  it("reads the file the manifest names, not the LICENSE beside it", () => {
    // A filled LICENSE stands beside the template the manifest names, so a run that read
    // LICENSE whatever the manifest says would pass this repository.
    const refused = repository({
      "LICENSE.txt": TEMPLATE_LICENCE,
      "package.json": JSON.stringify({ ...ready.manifest, license: "SEE LICENSE IN LICENSE.txt" }),
    }).run();

    expect(refused.status).toBe(1);
    expect(refusalsIn(refused.stderr)).toEqual([
      "The licence is not ready to publish under: the root manifest reads `SEE LICENSE IN LICENSE.txt` and LICENSE.txt still holds the unfilled field `[DATE]`.",
    ]);
  });

  it("exits 1 where the manifest names terms and the repository holds no LICENSE", () => {
    const refused = repository({ LICENSE: null }).run();

    expect(refused.status).toBe(1);
    expect(refusalsIn(refused.stderr)).toEqual([
      "The licence is not ready to publish under: the root manifest reads `MIT` and LICENSE, which holds its terms, is missing or empty.",
    ]);
  });

  it("exits 1 on an uncommitted change, a file nobody tracked among them, and runs no gate", () => {
    const { gateRuns, run, write } = repository();

    write("package.json", JSON.stringify({ ...ready.manifest, version: "9.9.9" }));
    write("untracked.ts", "export const planted = 1;\n");

    const refused = run();

    expect(refused.status).toBe(1);
    expect(refused.stdout).toBe("");
    // Something is refused, so the gate is not started: the refusal of the tree is the whole answer.
    expect(refusalsIn(refused.stderr)).toEqual([
      "The working tree has 2 uncommitted change(s). `changeset publish` tags the",
    ]);
    expect(refused.stderr).toContain("     M package.json\n");
    expect(refused.stderr).toContain("    ?? untracked.ts\n");
    expect(gateRuns()).toBe(0);
  });

  it("counts a file nobody tracked in a repository configured to list none", () => {
    const { git, run, write } = repository();

    git("config", "status.showUntrackedFiles", "no");
    write("untracked.ts", "export const planted = 1;\n");

    const refused = run();

    expect(refused.status).toBe(1);
    expect(refused.stderr).toContain("    ?? untracked.ts\n");
  });

  it("exits 1 on a pending changeset alone, named by its path", () => {
    const refused = repository({ ".changeset/a-fix.md": "---\n---\n" }).run();

    expect(refused.status).toBe(1);
    expect(refused.stdout).toBe("");
    expect(refusalsIn(refused.stderr)).toEqual([
      "1 changeset(s) are still pending, so the versions on disk are the ones",
    ]);
    expect(refused.stderr).toContain("    .changeset/a-fix.md\n");
  });

  it("exits 1 with every reason in one run, the licence first", () => {
    const { run, write } = repository(
      {
        ".changeset/a-fix.md": "---\n---\n",
        "package.json": JSON.stringify({ license: "UNLICENSED" }),
      },
      { origin: false },
    );

    write("untracked.ts", "export const planted = 1;\n");

    const refused = run();

    expect(refused.status).toBe(1);
    expect(refused.stdout).toBe("");
    expect(refusalsIn(refused.stderr)).toEqual([
      "The licence is not ready to publish under: the root manifest reads `UNLICENSED`, which grants no licence.",
      "The working tree has 1 uncommitted change(s). `changeset publish` tags the",
      "1 changeset(s) are still pending, so the versions on disk are the ones",
      "No remote named `origin` is configured, so nothing says this commit is the `main`",
    ]);
  });

  it("exits 1 where no remote named origin is configured, naming the remote to set", () => {
    const refused = repository({}, { origin: false }).run();

    expect(refused.status).toBe(1);
    expect(refused.stdout).toBe("");
    expect(refusalsIn(refused.stderr)).toEqual([
      "No remote named `origin` is configured, so nothing says this commit is the `main`",
    ]);
    expect(refused.stderr).toContain("Fix: set the remote (`git remote add origin <url>`)");
  });

  it("exits 1 where origin's main is behind the commit, naming both", () => {
    const { git, run } = repository();

    git("-c", "commit.gpgsign=false", "commit", "--quiet", "--allow-empty", "--message", "ahead");

    const refused = run();
    const [head, main] = [git("rev-parse", "HEAD"), git("rev-parse", "origin/main")].map((commit) =>
      commit.trim().slice(0, 12),
    );

    expect(refused.status).toBe(1);
    expect(refusalsIn(refused.stderr)).toEqual([
      `This commit (${head}) is not the one \`origin\`'s \`main\` is at (${main}).`,
    ]);
  });

  it("exits 1 where origin holds no main", () => {
    const { git, root, run } = repository({}, { origin: false });

    execFileSync("git", ["init", "--quiet", "--bare", "--initial-branch=main", `${root}.origin`], {
      env: environment,
    });
    git("remote", "add", "origin", `${root}.origin`);

    const refused = run();

    expect(refused.status).toBe(1);
    expect(refusalsIn(refused.stderr)).toEqual([
      `\`origin\` (${root}.origin) holds no \`main\`, so this commit is on no \`main\` anyone else`,
    ]);
  });

  it("exits 1 where asking origin fails, with what git said", () => {
    const { git, root, run } = repository({}, { origin: false });

    git("remote", "add", "origin", `${root}.nowhere`);

    const refused = run();

    expect(refused.status).toBe(1);
    expect(refusalsIn(refused.stderr)).toEqual([
      expect.stringMatching(/^Asking `origin` \(.+\.nowhere\) for its `main` failed: \S/),
    ]);
  });

  it("runs the gate once, with CI set, after every other check, and passes when it does", () => {
    const { gateRuns, run } = repository();
    const passed = run();

    expect(passed.status).toBe(0);
    expect(gateRuns()).toBe(1);
    expect(passed.stdout).toMatch(GATE_STARTED);
  });

  it("refuses where the gate fails, after running it once", () => {
    const { gateRuns, run } = repository();
    const refused = run({ PLANTED_GATE_FAILS: "1" });

    expect(refused.status).toBe(1);
    expect(gateRuns()).toBe(1);
    expect(refusalsIn(refused.stderr)).toEqual([
      expect.stringMatching(
        /^The gate failed on [0-9a-f]{12}, so what would ship is not what passed\.$/,
      ),
    ]);
  });

  it("runs no gate where something else is refused", () => {
    const { gateRuns, run } = repository({
      "package.json": JSON.stringify({ license: "UNLICENSED" }),
    });
    const refused = run();

    expect(refused.status).toBe(1);
    expect(refused.stdout).toBe("");
    expect(gateRuns()).toBe(0);
  });

  it("refuses where there is no siblings.lock, and runs no gate", () => {
    const { gateRuns, run } = repository({}, { lock: false });
    const refused = run();

    expect(refused.status).toBe(1);
    expect(gateRuns()).toBe(0);
    expect(refusalsIn(refused.stderr)).toEqual([
      "`siblings.lock` is missing, so nothing names the sibling commits CI tested this repository",
    ]);
  });

  it("refuses where a sibling moved past its pin or holds work, and runs no gate", () => {
    const { gateRuns, run, sibling, siblingDir } = repository();

    sibling(
      "-c",
      "commit.gpgsign=false",
      "commit",
      "--quiet",
      "--allow-empty",
      "--message",
      "moved",
    );
    writeFileSync(join(siblingDir, "untracked.txt"), "work\n");

    const refused = run();

    expect(refused.status).toBe(1);
    expect(gateRuns()).toBe(0);
    expect(refused.stderr).toMatch(
      / {4}\.\.\/sib: at [0-9a-f]{12}, and siblings\.lock pins [0-9a-f]{12}\n/,
    );
    expect(refused.stderr).toContain("    ../sib: has uncommitted or untracked files\n");
  });

  it("exits 1 on a pin that is not the Node running it", () => {
    const refused = repository({ "mise.toml": '[tools]\nnode = "1.0.0"\n' }).run();

    expect(refused.status).toBe(1);
    expect(refused.stdout).toBe("");
    expect(refusalsIn(refused.stderr)).toEqual([
      `The release runs on Node ${process.versions.node} and \`mise.toml\` pins 1.0.0, so the tarballs would be`,
    ]);
  });

  it("exits 1 where mise.toml is missing or pins no exact Node", () => {
    for (const pin of [null, '[tools]\nnode = "26"\n']) {
      const refused = repository({ "mise.toml": pin }).run();

      expect(refused.status).toBe(1);
      expect(refusalsIn(refused.stderr)).toEqual([
        "`mise.toml` pins no exact Node under `[tools]`, so nothing says which runtime the",
      ]);
    }
  });

  it("exits 1 on a branch other than main", () => {
    const { git, run } = repository();

    git("checkout", "--quiet", "-b", "feature");

    const refused = run();

    expect(refused.status).toBe(1);
    expect(refusalsIn(refused.stderr)).toEqual(["The release stands on `feature`, and a release"]);
  });

  it("passes nothing where git reads no repository at its root", () => {
    const { root, run } = repository();

    // The status is the one thing a run cannot read here, and a run that cannot read it has
    // not seen a clean tree: no pass line, and an exit code `npm run release` stops on.
    rmSync(join(root, ".git"), { force: true, recursive: true });

    const refused = run({ GIT_CEILING_DIRECTORIES: dirname(root) });

    expect(refused.status).not.toBe(0);
    expect(refused.stdout).toBe("");
  });
});
