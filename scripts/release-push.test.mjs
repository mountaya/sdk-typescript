import { execFileSync, spawnSync } from "node:child_process";
import {
  cpSync,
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
  listedTagsOf,
  localRefusal,
  MIRROR,
  mirrorRefusal,
  notesOf,
  originRefusal,
  pushArgumentsOf,
  pushRefusal,
  releaseTagsOf,
  tagMessageOf,
  waitForMirror,
} from "./release-push.mjs";

/**
 * The step of `npm run release` after `changeset publish`, `scripts/release-push.mjs`: which tags
 * it pushes, what it reads of a remote's answer, what it refuses before and after the push, and
 * how long it waits for the mirror.
 *
 * The wait is held on what it is handed, an `ask` that stands in for `git ls-remote` and a `sleep`
 * that only counts, so the ten minutes of a mirror that never answers are a loop of asks here. The
 * run is held as well, in repositories this suite plants, each with a copy of the script in it, a
 * bare repository as its `origin`, and a mirror that `RELEASE_MIRROR_URL` points at a bare
 * repository too.
 */

/** Two packages of a planted train, and one outside it. */
const MANIFESTS = [
  { name: "@planted/a", version: "1.2.3" },
  { name: "@planted/b", version: "1.2.3" },
  { name: "@planted/outside", version: "9.9.9" },
];

/** The commit a release stands on, and another one. */
const HEAD = "4f6c1d2e8a9b0c3d5e7f9a1b2c3d4e5f6a7b8c9d";
const ELSEWHERE = "9f8e7d6c5b4a39281706f5e4d3c2b1a098765432";

/** The tag objects a release made for the planted train, and one the mirror holds instead. */
const OBJECT_A = "0a1b2c3d4e5f60718293a4b5c6d7e8f901234567";
const OBJECT_B = "1b2c3d4e5f60718293a4b5c6d7e8f9012345678a";
const OTHER = "2c3d4e5f60718293a4b5c6d7e8f9012345678ab1";

const TAGS = ["@planted/a@1.2.3", "@planted/b@1.2.3"];
const MADE = new Map([
  ["@planted/a@1.2.3", OBJECT_A],
  ["@planted/b@1.2.3", OBJECT_B],
]);

/** What `git ls-remote` prints of an annotated tag: the tag, then the commit it peels to. */
const listing = (entries) =>
  entries
    .map(([tag, object]) => `${object}\trefs/tags/${tag}\n${HEAD}\trefs/tags/${tag}^{}\n`)
    .join("");

describe("the tags a release creates", () => {
  it("are one per package of the fixed group, in its order, at the version each manifest carries", () => {
    expect(
      releaseTagsOf({ config: { fixed: [["@planted/b", "@planted/a"]] }, manifests: MANIFESTS }),
    ).toEqual(["@planted/b@1.2.3", "@planted/a@1.2.3"]);
  });

  it("leave out a name no package carries, and are none where the group names none", () => {
    const manifests = [{ name: "@planted/a", version: "1.2.3" }];

    expect(
      releaseTagsOf({ config: { fixed: [["@planted/a", "@planted/gone"]] }, manifests }),
    ).toEqual(["@planted/a@1.2.3"]);
    expect(releaseTagsOf({ config: { fixed: [] }, manifests })).toEqual([]);
    expect(releaseTagsOf({ config: {}, manifests })).toEqual([]);
    expect(releaseTagsOf({ config: undefined, manifests })).toEqual([]);
  });

  it("name every package of this repository, at the train's one version", () => {
    // The control on the reader: the real group and the real manifests, so a config the reader
    // misread would push a release with some of its tags left behind.
    const root = join(import.meta.dirname, "..");
    const manifests = readdirSync(join(root, "packages"))
      .map((name) => join(root, "packages", name, "package.json"))
      .map((file) => JSON.parse(readFileSync(file, "utf8")));
    const tags = releaseTagsOf({
      config: JSON.parse(readFileSync(join(root, ".changeset", "config.json"), "utf8")),
      manifests,
    });

    expect([...tags].sort()).toEqual(
      manifests.map(({ name, version }) => `${name}@${version}`).sort(),
    );
  });
});

describe("the push", () => {
  it("names each tag as a whole ref, to origin, in one push that is not atomic, which Entire refuses", () => {
    expect(pushArgumentsOf(TAGS)).toEqual([
      "push",
      "origin",
      "refs/tags/@planted/a@1.2.3",
      "refs/tags/@planted/b@1.2.3",
    ]);
  });

  it("is given in full when it fails, beside the run that takes it up again", () => {
    const refusal = pushRefusal(TAGS);

    expect(refusal).toContain(
      "\n    git push origin refs/tags/@planted/a@1.2.3 refs/tags/@planted/b@1.2.3",
    );
    expect(refusal).toContain("`node scripts/release-push.mjs`");
    expect(refusal).toContain("The packages are on the");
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
    expect(tagMessageOf({ notes: "- A thing.", tag: "@planted/a@1.2.3" })).toBe(
      "@planted/a@1.2.3\n\n- A thing.\n",
    );
    expect(tagMessageOf({ notes: "", tag: "@planted/a@1.2.3" })).toBe("@planted/a@1.2.3\n");
  });

  it("are written into no tag where origin cannot be asked, and the refusal says why", () => {
    const refusal = originRefusal("fatal: could not read from remote repository");

    expect(refusal).toContain("failed: fatal: could not read from remote repository");
    expect(refusal).toContain("`node scripts/release-push.mjs`");
  });
});

describe("what a remote lists of its tags", () => {
  it("is each tag beside its own object, the peeled lines and other refs left out", () => {
    const listed = listedTagsOf(
      `${listing([["@planted/a@1.2.3", OBJECT_A]])}${HEAD}\trefs/heads/main\n${OBJECT_B} refs/tags/@planted/b@1.2.3`,
    );

    expect([...listed]).toEqual([
      ["@planted/a@1.2.3", OBJECT_A],
      ["@planted/b@1.2.3", OBJECT_B],
    ]);
  });

  it("is nothing where the remote printed nothing", () => {
    expect(listedTagsOf("").size).toBe(0);
    expect(listedTagsOf("\n\n").size).toBe(0);
  });
});

describe("the tags this clone holds", () => {
  const local = new Map([
    ["@planted/a@1.2.3", { commit: HEAD, object: OBJECT_A }],
    ["@planted/b@1.2.3", { commit: HEAD, object: OBJECT_B }],
  ]);

  it("are passed where each is on the commit checked out", () => {
    expect(localRefusal({ head: HEAD, local, tags: TAGS })).toBeNull();
  });

  it("are refused, every one in one refusal, where one is missing and one is on another commit", () => {
    const refusal = localRefusal({
      head: HEAD,
      local: new Map([["@planted/b@1.2.3", { commit: ELSEWHERE, object: OBJECT_B }]]),
      tags: TAGS,
    });

    expect(refusal).toContain("    @planted/a@1.2.3: no such tag in this clone\n");
    expect(refusal).toContain(
      `    @planted/b@1.2.3: on ${ELSEWHERE.slice(0, 12)}, not on this commit (${HEAD.slice(0, 12)})\n`,
    );
    expect(refusal).toContain("`npx changeset git-tag`");
  });
});

describe("the wait for the mirror", () => {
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

  it("ends at the first ask where the mirror lists every tag at its object", async () => {
    const { asked, found, slept } = await waitOver([
      listing([
        ["@planted/a@1.2.3", OBJECT_A],
        ["@planted/b@1.2.3", OBJECT_B],
      ]),
    ]);

    expect(found).toEqual({ astray: [], failure: undefined, missing: [] });
    expect(asked).toBe(1);
    expect(slept).toEqual([]);
    expect(mirrorRefusal({ ...found, mirror: MIRROR })).toBeNull();
  });

  it("asks again, fifteen seconds apart, until the mirror lists the tags it did not", async () => {
    const { asked, found, slept, told } = await waitOver([
      "",
      listing([["@planted/a@1.2.3", OBJECT_A]]),
      listing([
        ["@planted/a@1.2.3", OBJECT_A],
        ["@planted/b@1.2.3", OBJECT_B],
      ]),
    ]);

    expect(found.missing).toEqual([]);
    expect(asked).toBe(3);
    expect(slept).toEqual([15_000, 15_000]);
    expect(told).toEqual([
      { attempt: 1, missing: TAGS },
      { attempt: 2, missing: ["@planted/b@1.2.3"] },
    ]);
  });

  it("gives up after its last ask, with no sleep after it, and the refusal says the release is done", async () => {
    const { asked, found, slept } = await waitOver([listing([["@planted/a@1.2.3", OBJECT_A]])]);

    expect(asked).toBe(40);
    expect(slept).toHaveLength(39);
    expect(found).toEqual({ astray: [], failure: undefined, missing: ["@planted/b@1.2.3"] });

    const refusal = mirrorRefusal({ ...found, mirror: MIRROR });

    expect(refusal).toContain(`The mirror, ${MIRROR}, does not list every tag of the release`);
    expect(refusal).toContain("The release itself is done");
    expect(refusal).toContain("\n    @planted/b@1.2.3\n");
    expect(refusal).toContain("`depot ci run list`");
    expect(refusal).toContain(`\`git ls-remote ${MIRROR} refs/tags/@planted/b@1.2.3\``);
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
    expect(mirrorRefusal({ ...found, mirror: MIRROR })).toContain(
      "Asking it last failed: fatal: could not read Username",
    );
  });

  it("forgets a failure once the mirror answers again", async () => {
    const { found } = await waitOver([
      new Error("network down"),
      listing([
        ["@planted/a@1.2.3", OBJECT_A],
        ["@planted/b@1.2.3", OBJECT_B],
      ]),
    ]);

    expect(found).toEqual({ astray: [], failure: undefined, missing: [] });
  });

  it("ends at once where the mirror lists a tag at another object, which no wait changes", async () => {
    const { asked, found } = await waitOver([listing([["@planted/a@1.2.3", OTHER]])]);

    expect(asked).toBe(1);
    expect(found.astray).toEqual([{ listed: OTHER, made: OBJECT_A, tag: "@planted/a@1.2.3" }]);

    const refusal = mirrorRefusal({ ...found, mirror: MIRROR });

    expect(refusal).toContain("lists a tag of the release at another object than this clone made");
    expect(refusal).toContain(
      `    @planted/a@1.2.3: ${OTHER.slice(0, 12)} there, ${OBJECT_A.slice(0, 12)} here`,
    );
    expect(refusal).toContain("never by force");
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
   * the machine's, and an identity for the commit and the tags.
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
   * A repository a publish has just tagged: the script and the module it imports, a `fixed` group
   * of two packages at one version, one commit on `main` that a bare `origin` holds, and an
   * annotated tag on it for each name of `tagged`, as `changeset publish` makes one. Beside it
   * stands an empty bare repository, `mirror`, that a test fills as mirror.yml would.
   */
  const repository = ({ changelogs = {}, tagged = TAGS } = {}) => {
    const workspace = mkdtempSync(join(tmpdir(), "release-push-"));
    const root = join(workspace, "planted");
    const origin = join(workspace, "origin.git");
    const mirror = join(workspace, "mirror.git");
    const git = (...args) =>
      execFileSync("git", args, { cwd: root, encoding: "utf8", env: environment });
    const write = (file, text) => {
      mkdirSync(dirname(join(root, file)), { recursive: true });
      writeFileSync(join(root, file), text);
    };

    roots.push(workspace);
    mkdirSync(root);

    for (const file of ["release-push.mjs", join("lib", "directRun.mjs")]) {
      mkdirSync(dirname(join(root, "scripts", file)), { recursive: true });
      cpSync(join(import.meta.dirname, file), join(root, "scripts", file));
    }

    write(
      ".changeset/config.json",
      `${JSON.stringify({ fixed: [["@planted/a", "@planted/b"]] })}\n`,
    );
    write("packages/a/package.json", JSON.stringify(MANIFESTS[0]));
    write("packages/b/package.json", JSON.stringify(MANIFESTS[1]));
    for (const [dir, text] of Object.entries(changelogs)) {
      write(`packages/${dir}/CHANGELOG.md`, text);
    }

    // The branch is named, because the name `git init` gives one is a setting of the machine.
    git("init", "--quiet", "--initial-branch=main");
    git("add", "--all");
    git("-c", "commit.gpgsign=false", "commit", "--quiet", "--message", "planted");

    for (const bare of [origin, mirror]) {
      execFileSync("git", ["init", "--quiet", "--bare", "--initial-branch=main", bare], {
        env: environment,
      });
    }
    git("remote", "add", "origin", origin);
    git("push", "--quiet", "origin", "main");

    for (const tag of tagged) {
      git("-c", "tag.gpgsign=false", "tag", "--annotate", tag, "--message", tag);
    }

    const tagsIn = (bare) =>
      execFileSync("git", ["ls-remote", "--tags", "--refs", bare], {
        encoding: "utf8",
        env: environment,
      })
        .split("\n")
        .filter(Boolean)
        .map((line) => line.split("\t")[1]);

    /** The message of a tag as `bare` holds it, verbatim. */
    const messageIn = (bare, tag) =>
      execFileSync("git", [`--git-dir=${bare}`, "cat-file", "tag", `refs/tags/${tag}`], {
        encoding: "utf8",
        env: environment,
      }).replace(/^[\s\S]*?\n\n/, "");

    return {
      git,
      messageIn,
      mirror,
      origin,
      run: (variables = {}) =>
        spawnSync(process.execPath, [join("scripts", "release-push.mjs")], {
          cwd: root,
          encoding: "utf8",
          env: { ...environment, ...variables },
        }),
      tagsIn,
    };
  };

  it("pushes every tag to origin and ends on the mirror's address once the mirror lists them", () => {
    const { origin, run, tagsIn } = repository();
    // `origin` stands in for the mirror as well: it lists each tag the moment the push lands, as
    // the mirror does once mirror.yml has run.
    const passed = run({ RELEASE_MIRROR_URL: `${origin}/` });

    expect(passed.stderr).not.toContain("refusing");
    expect(passed.status).toBe(0);
    expect(passed.stdout.endsWith(`the mirror lists every tag of the release: ${origin}\n`)).toBe(
      true,
    );
    expect(tagsIn(origin)).toEqual(TAGS.map((tag) => `refs/tags/${tag}`));
  });

  it("notes each tag with its package's changelog for the version, headings kept, before it reaches origin", () => {
    const { messageIn, origin, run } = repository({
      changelogs: {
        a: "# Changelog\n\n## [Unreleased]\n\n## [1.2.3] - 2026-11-26\n\n### Added\n\n- A first thing.\n\n## [1.2.2]\n\n- Before.\n",
      },
    });
    const passed = run({ RELEASE_MIRROR_URL: origin });

    expect(passed.status).toBe(0);
    expect(messageIn(origin, "@planted/a@1.2.3")).toBe(
      "@planted/a@1.2.3\n\n### Added\n\n- A first thing.\n",
    );
    // A package with no changelog has nothing to note: its tag carries its name alone.
    expect(messageIn(origin, "@planted/b@1.2.3")).toBe("@planted/b@1.2.3\n");
  });

  it("leaves a tag origin holds already as it is, and notes the others", () => {
    const { git, messageIn, origin, run } = repository({
      changelogs: { a: "## [1.2.3]\n\n- A.\n", b: "## [1.2.3]\n\n- B.\n" },
    });

    git("push", "--quiet", "origin", "refs/tags/@planted/a@1.2.3");
    const held = git("rev-parse", "refs/tags/@planted/a@1.2.3").trim();
    const passed = run({ RELEASE_MIRROR_URL: origin });

    expect(passed.status).toBe(0);
    expect(git("ls-remote", "origin", "refs/tags/@planted/a@1.2.3").split("\t")[0]).toBe(held);
    expect(messageIn(origin, "@planted/a@1.2.3")).toBe("@planted/a@1.2.3\n");
    expect(messageIn(origin, "@planted/b@1.2.3")).toBe("@planted/b@1.2.3\n\n- B.\n");
  });

  it("pushes nothing and exits 1 where a tag of the release is missing from the clone", () => {
    const { origin, run, tagsIn } = repository({ tagged: ["@planted/a@1.2.3"] });
    const refused = run({ RELEASE_MIRROR_URL: origin });

    expect(refused.status).toBe(1);
    expect(refused.stderr).toContain("\nrelease-push: refusing to go on.\n\n");
    expect(refused.stderr).toContain("    @planted/b@1.2.3: no such tag in this clone\n");
    expect(tagsIn(origin)).toEqual([]);
  });

  it("exits 1 at once, the tags on origin, where the mirror lists a tag at another object", () => {
    const { git, mirror, origin, run, tagsIn } = repository({ tagged: [] });

    // The mirror holds tags of the same names made apart from the ones the release makes after.
    for (const tag of TAGS) {
      git("-c", "tag.gpgsign=false", "tag", "--annotate", tag, "--message", `elsewhere ${tag}`);
    }
    git("push", "--quiet", mirror, ...TAGS.map((tag) => `refs/tags/${tag}`));
    for (const tag of TAGS) {
      git("tag", "--delete", tag);
      git("-c", "tag.gpgsign=false", "tag", "--annotate", tag, "--message", tag);
    }

    const refused = run({ RELEASE_MIRROR_URL: mirror });

    expect(refused.status).toBe(1);
    expect(refused.stderr).toContain("lists a tag of the release at another object");
    expect(refused.stderr).toContain("The release itself is done");
    expect(tagsIn(origin)).toEqual(TAGS.map((tag) => `refs/tags/${tag}`));
  });
});
