import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { expect, test } from "vite-plus/test";

/**
 * A script shared by name across packages is either one file or a recorded decision.
 *
 * One repository makes most of that question disappear: `check-readme-snippets.mjs`,
 * `generate-readme-exports.mjs` and `add-client-directive.mjs` are one file each at `scripts/`,
 * and every package runs the same bytes because there are no other bytes to run. The
 * alternative is a copy per package and a gate to keep the copies identical, which is a gate
 * that can only report divergence after it has happened.
 *
 * What survives is the question that gate asked LAST, and the only one a monorepo does not
 * answer by itself: a script written into two packages' own `scripts/` directories and governed
 * by nothing looks exactly like one that is deliberately two. The expensive answer is the silent
 * one, where a pair diverges because nobody wrote down that it should.
 */

const ROOT = join(import.meta.dirname, "..");
const PACKAGES = join(ROOT, "packages");

/**
 * The same-named scripts that are deliberately NOT one file, each with the reason.
 *
 * An entry here is a decision. A same-named script in neither this list nor `scripts/` is a
 * mistake, and the rule below is what turns that into a failure rather than a shrug.
 */
const DELIBERATELY_DIVERGENT = {
  "apiShape.test.tsx":
    "Both ask what a consumer may change about a published surface and give OPPOSITE answers, " +
    "which is the substance of the two packages' difference. `@mountaya/elements-react` answers " +
    '"everything" and holds every element to taking `className` and `style`; ' +
    "`@mountaya/studio-react` answers with a short closed list, because most of what it " +
    "publishes is placed BY something else in it. A shared file would have to be parameterised " +
    "on that answer, which is the answer moved out of the package it is about. The two do hold " +
    "one reader in common, by copy: a module's text with its comments taken out, read off the " +
    "parser's tokens. A package's suite compiles under its own `rootDir` and can import no " +
    "helper from another package, so each copy names its twin in its docblock.",
  "barrelParity.test.ts":
    "Each package's entry points answer a DIFFERENT question, so the parity rule is a different " +
    "rule in each: `@mountaya/elements` mirrors every renderer-free subpath on its root, " +
    "`@mountaya/studio` mirrors NONE of its subpaths because reaching one is opting in, and " +
    "`@mountaya/studio-react` mirrors two and forbids three. One shared file would have to take " +
    "the arrangement as a parameter, which is the arrangement written down in an argument list " +
    "instead of in the package it describes.",
  "boundary.test.ts":
    "The never-rules are each package's own: this family never calls fetch, that one never " +
    "renders, the third brings a design system as a dependency rather than a peer. They share a " +
    "SHAPE (walk the shipped source, assert an absence, floor the walk so it cannot pass over " +
    "nothing) and share no rule at all, which is why collapsing them would mean one file whose " +
    "every assertion is gated on which package it is running in. The reader the walk goes " +
    "through is held by copy where a suite reads modules through the parser, so that prose is " +
    "never read as code: a package's suite compiles under its own `rootDir` and can import no " +
    "helper from another package, so each copy names its twins in its docblock.",
  "compound.test.tsx":
    "The compound surfaces are each package's own: which component attaches which parts, and " +
    "which of those parts a consumer may mount alone. The rule they share is that an attached " +
    "part is reachable and memo-safe; the SUBJECTS are two disjoint sets of components, so one " +
    "file would be two suites in a single module with nothing in common but a helper.",
  "memoPolicy.test.ts":
    "The RULE is one rule and the argument for it is two. In `@mountaya/elements-react` the list " +
    "length is the itinerary author's decision and there is no shell above the table to absorb a " +
    "re-render, because a consumer mounts it in a page this package has never seen. In " +
    "`@mountaya/studio-react` the length is the user's own data and the lists are the studio's " +
    "own. Both halves of that show up in the exemption record: one package exempts a fixed glyph " +
    "vocabulary and the other exempts nothing, and a shared file would carry the union of two " +
    "exemptions into both packages.",
  "packaging.test.ts":
    "Each is its package's EXCEPTIONS and nothing else. The packaging rules themselves live once, " +
    "in `scripts/packaging.test.mjs`, derived from every manifest on disk, so what is left in " +
    "each of these is the handful of claims no rule can derive for that package, and they are " +
    "different claims. That split is the whole design: the shared half was vendored per package " +
    "until one shipped without a copy, which is what made it one file.",
  "readme-prelude.d.ts":
    "The ambient scope each README's snippets compile against, and it names that package's " +
    "own exports: the profile's props here, the transport's options there. It is the INPUT " +
    "the shared `check-readme-snippets.mjs` reads, so one shared prelude would either " +
    "declare every package's surface to all of them or resolve to `any` where a name " +
    "does not exist, which is the exact failure that gate exists to catch.",
  "wireVocabulary.test.ts":
    "Each probes ITS OWN published names against `@mountaya/client`'s, by compiling a file that " +
    "imports both and asserting the two resolve to one type. The subject is the package the " +
    "suite sits in (there is no third vantage point from which to ask the question about both), " +
    "so the shared part is a twenty-line scratch-file harness and the rest is two different " +
    "vocabularies.",
};

/**
 * Every same-named file in a place where a pair could be vendored, grouped by name.
 *
 * Two places, and both are read for the same reason. `packages/<name>/scripts/` is where a build
 * or lint step would be copied. `packages/<name>/src/` at its ROOT is where a package-wide GATE
 * lives — `boundary.test.ts`, `barrelParity.test.ts`, `memoPolicy.test.ts` — and those are the
 * files most likely to be a copy, because a rule written for one package is the obvious thing to
 * paste into the next.
 *
 * The `src/` root half was added because a pair was already there and invisible to this gate:
 * `memoPolicy.test.ts` exists in `elements-react` and `studio-react`, 161 and 154 lines of the
 * same rule, and this file walked only `scripts/`. The two happen to be a RECORDED divergence —
 * the argument for the rule is genuinely different in the two packages — but nothing said so, and
 * the cost of that is the one this whole suite is about: a pair nobody wrote down looks exactly
 * like a pair somebody meant.
 *
 * Only the root, not the tree. A component named `Glyph.tsx` in two packages is not vendoring, it
 * is two components, and a walk deep enough to find them would report dozens of pairs that share
 * nothing but a noun.
 */
const byName = () => {
  const found = new Map();
  const record = (name, path) => {
    found.set(name, [...(found.get(name) ?? []), path]);
  };

  for (const entry of readdirSync(PACKAGES)) {
    const scripts = join(PACKAGES, entry, "scripts");
    if (existsSync(scripts)) {
      for (const script of readdirSync(scripts)) {
        record(script, join(scripts, script));
      }
    }

    const src = join(PACKAGES, entry, "src");
    if (!existsSync(src)) {
      continue;
    }

    for (const file of readdirSync(src, { withFileTypes: true })) {
      // An entry barrel is excluded, and it is the one exclusion. `index.ts` is in every package
      // because every manifest names one — its name is the `exports` map's decision, not a
      // convention somebody copied — so reporting six of them as a vendored pair would be the rule
      // firing on the one file that cannot be anything else.
      if (file.isFile() && /\.(ts|tsx|mjs)$/.test(file.name) && !/^index\.tsx?$/.test(file.name)) {
        record(file.name, join(src, file.name));
      }
    }
  }

  return found;
};

/**
 * The scripts this repository shares with `mountaya/platform`, keyed by this repository's name
 * for each, from `scripts/`, and valued by the platform's copy, from its `frontend/scripts/`, and
 * the reason the pair is two files rather than one.
 *
 * A twin across REPOSITORIES cannot be collapsed the way a twin across packages can: there is no
 * root to move it to, and neither repository may depend on the other for a lint. What can be
 * recorded is that the pair exists and why, so a change to one is a change somebody knows to
 * make to both, which is the whole of what a byte-for-byte gate would buy, without the gate.
 */
const TWINNED_WITH_PLATFORM = {
  "check-readme-snippets.mjs": {
    platform: "../applications/docs/scripts/check-readme-snippets.mjs",
    reason:
      "The documentation application compiles the fences of its pages by the rules a package's " +
      "README is held to, and neither repository can import the other's script. The platform " +
      "holds its copy byte-identical, through `vendored-script-identity.test.mjs` in " +
      "`frontend/scripts/`: a change to this file turns that gate red until the same bytes " +
      "land in the documentation application.",
  },
  "lib/consumerSnippets.mjs": {
    platform: "../applications/docs/scripts/lib/consumerSnippets.mjs",
    reason:
      "The one module of this repository `check-readme-snippets.mjs` imports: the options a " +
      "consumer compiles with and the rule that turns a fence into a module. A copy of that " +
      "script runs only beside a copy of this one, so the two travel together and are held " +
      "the same way.",
  },
  "lib/gateTasks.mjs": {
    platform: "lib/gateTasks.mjs",
    reason:
      "The task graph is stated the same way in both trees: an edge and an input named one by one, " +
      "from the manifests. The two differ in the directories they read, in the scripts they run and " +
      "in the root files those read, which is the table at the head of each.",
  },
  "lint-file-structure.mjs": {
    platform: "lint-file-structure.mjs",
    reason:
      "The file-layout convention is about how a reader navigates BOTH trees, so it cannot live " +
      "in either one. The platform's copy is at `frontend/scripts/`; the case rules, the " +
      "carve-outs and the output shape are the same, and this copy adds the rules the SDK " +
      "packages are held to: one kind of file per directory, and no directory of a package " +
      "outside the walk without its sentence. Neither repository can import the other's.",
  },
  "lint/cssOrder.mjs": {
    platform: "lint/cssOrder.mjs",
    reason:
      "One set of lint rules holds in both trees, and neither repository can import the other's. The " +
      "copies are byte-identical, which the platform's `vendored-script-identity.test.mjs` holds: a " +
      "change here turns that gate red until the same bytes land there.",
  },
  "lint/order.mjs": {
    platform: "lint/order.mjs",
    reason:
      "The one order names are sorted in, by the lint rules and by the platform's JSON check, " +
      "so a list reads the same in both trees. Held byte-identical, as `lint/cssOrder.mjs` is.",
  },
  "lint/plugin.mjs": {
    platform: "lint/plugin.mjs",
    reason:
      "The rules the linter has none of its own for, which each tree is linted by and neither " +
      "can import from the other. Held byte-identical, as `lint/cssOrder.mjs` is.",
  },
  "lint/rules.mjs": {
    platform: "lint/rules.mjs",
    reason:
      "The rules every tree is linted by, each with the options that make it mean the same in " +
      "both. Held byte-identical, as `lint/cssOrder.mjs` is.",
  },
  "lint/violations.mjs": {
    platform: "lint/violations.mjs",
    reason:
      "One violation per lint rule, the rules either tree alone turns on among them. Held " +
      "byte-identical, as `lint/cssOrder.mjs` is.",
  },
  "run-gate.mjs": {
    platform: "run-gate.mjs",
    reason:
      "The guard around the task runner, which each repository runs its own graph through. The copies " +
      "differ in the module they read the graph and their own entry from.",
  },
  "unit-conversions.test.mjs": {
    platform: "one-units-home.test.mjs",
    reason:
      "Every unit conversion reads @mountaya/elements/units in both trees, and neither repository " +
      "can import the other's lint. The platform's copy runs this file's readers and its excuse " +
      "function under the platform's one-* naming. It differs in what it walks, in having no home " +
      "to excuse, and in its EXCUSED_READINGS, which name the platform's currency minor units " +
      "where this file names the pace clock's hundredths and the benchmarks' titles.",
  },
};

/** Whether a script in `dir` names `name`, which is how a repository records its half of a pair. */
const namedIn = (dir, name) =>
  readdirSync(dir, { withFileTypes: true }).some(
    (entry) => entry.isFile() && readFileSync(join(dir, entry.name), "utf8").includes(name),
  );

/**
 * The recorded twins the platform's `scripts` directory, `sibling`, does not carry, each as the
 * sentence a failure reports.
 *
 * The sibling is not always checked out: a clone of this repository alone legitimately has no
 * neighbour, so an absent one answers nothing. Nor has a checked-out platform always taken its
 * half of a pair, which ships in a platform change of its own: until one of its scripts names this
 * repository's copy, a twin missing there is one it has not adopted rather than one it renamed.
 * Once a script there names it, the twin has to be where the record says: a rename on that side
 * would otherwise leave this list naming a file nobody can find, which is the shape a
 * cross-repository note rots into.
 */
const missingTwins = (sibling, twins) => {
  if (!existsSync(sibling)) {
    return [];
  }

  return Object.entries(twins)
    .filter(
      ([name, { platform }]) => namedIn(sibling, name) && !existsSync(join(sibling, platform)),
    )
    .map(
      ([name, { platform }]) =>
        `${name} is recorded as twinned with the platform's ${platform}, which the platform no ` +
        "longer has",
    );
};

/** The scripts of one `scripts` directory that are no suite, with its `lib/` and `lint/`, by path. */
const scriptsIn = (dir) =>
  existsSync(dir)
    ? readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
        if (entry.isDirectory()) {
          return ["lib", "lint"].includes(entry.name)
            ? scriptsIn(join(dir, entry.name)).map((name) => `${entry.name}/${name}`)
            : [];
        }

        return /\.m?js$/.test(entry.name) && !/\.test\.m?js$/.test(entry.name) ? [entry.name] : [];
      })
    : [];

/**
 * The scripts of this repository the platform's `frontend` holds a file of the same name for
 * and the record does not name, in its own `scripts` directory or in an application's.
 *
 * The record cannot find a twin it does not hold, so this reads the other side: a script both
 * repositories carry under one name is a pair, whether or not somebody wrote it down. An absent
 * sibling answers nothing, as above.
 */
const unrecordedTwins = (frontend, twins, scripts) => {
  if (!existsSync(frontend)) {
    return [];
  }

  const applications = join(frontend, "applications");
  const held = new Set([
    ...scriptsIn(join(frontend, "scripts")),
    ...(existsSync(applications) ? readdirSync(applications) : []).flatMap((name) =>
      scriptsIn(join(applications, name, "scripts")),
    ),
  ]);

  return scripts.filter((name) => held.has(name) && !(name in twins)).sort();
};

test("the twin sweep names a script the platform holds a copy of and the record lacks", () => {
  const frontend = mkdtempSync(join(tmpdir(), "vendoring-sweep-"));

  try {
    for (const path of [
      "scripts/recorded.mjs",
      "scripts/recorded.test.mjs",
      "applications/docs/scripts/copied.mjs",
      "applications/docs/scripts/lib/shared.mjs",
      "applications/docs/scripts/theirs.mjs",
    ]) {
      mkdirSync(join(frontend, path, ".."), { recursive: true });
      writeFileSync(join(frontend, path), "");
    }

    expect(
      unrecordedTwins(frontend, { "recorded.mjs": { platform: "recorded.mjs", reason: "" } }, [
        "alone.mjs",
        "copied.mjs",
        "lib/shared.mjs",
        "recorded.mjs",
      ]),
    ).toEqual(["copied.mjs", "lib/shared.mjs"]);
    expect(unrecordedTwins(join(frontend, "absent"), {}, ["copied.mjs"])).toEqual([]);
  } finally {
    rmSync(frontend, { force: true, recursive: true });
  }
});

test("the twin check skips a platform that has not taken its half, and holds one that has", () => {
  const sibling = mkdtempSync(join(tmpdir(), "vendoring-twins-"));
  const twins = {
    "adopted.mjs": { platform: "adopted-there.mjs", reason: "" },
    "pending.mjs": { platform: "pending-there.mjs", reason: "" },
    "renamed.mjs": { platform: "renamed-there.mjs", reason: "" },
  };

  try {
    writeFileSync(join(sibling, "adopted-there.mjs"), "");
    writeFileSync(
      join(sibling, "record.test.mjs"),
      'const PAIRS = ["adopted.mjs", "renamed.mjs"];\n',
    );

    expect(missingTwins(sibling, twins)).toEqual([
      "renamed.mjs is recorded as twinned with the platform's renamed-there.mjs, which the " +
        "platform no longer has",
    ]);
    expect(missingTwins(join(sibling, "absent"), twins)).toEqual([]);
  } finally {
    rmSync(sibling, { force: true, recursive: true });
  }
});

test("every script twinned with the platform is recorded, and still exists there", () => {
  for (const [name, { platform, reason }] of Object.entries(TWINNED_WITH_PLATFORM)) {
    expect(existsSync(join(ROOT, "scripts", name)), `${name} is recorded and not here`).toBe(true);
    expect(platform, `${name} names no copy on the platform`).toMatch(/\.m?js$/);
    expect(reason.length, `${name} is recorded without a reason`).toBeGreaterThan(80);
  }

  expect(
    missingTwins(join(ROOT, "..", "platform", "frontend", "scripts"), TWINNED_WITH_PLATFORM),
  ).toEqual([]);

  expect(
    unrecordedTwins(
      join(ROOT, "..", "platform", "frontend"),
      TWINNED_WITH_PLATFORM,
      scriptsIn(join(ROOT, "scripts")),
    ),
    "the platform holds a script of the same name, and TWINNED_WITH_PLATFORM does not say how " +
      "the pair is held",
  ).toEqual([]);
});

test("every script shared by name is a recorded divergence", () => {
  const shared = [...byName().entries()].filter(([, paths]) => paths.length > 1);

  const ungoverned = shared
    .map(([name]) => name)
    .filter((name) => !(name in DELIBERATELY_DIVERGENT))
    .sort();

  expect(
    ungoverned,
    "Move the script to the repository root and run it from there, or record it in " +
      "DELIBERATELY_DIVERGENT with the reason the copies do different jobs.",
  ).toEqual([]);

  // The scan's own control: a `packages/*/scripts/` walk that resolved to nothing would find
  // no shared names and satisfy the rule perfectly.
  expect(shared.length).toBeGreaterThanOrEqual(Object.keys(DELIBERATELY_DIVERGENT).length);
});

test("every recorded divergence is still a divergence", () => {
  // The inverse, and the reason this list cannot rot into an excuse. Two copies that converge
  // belong at the root, where a later change to one of them cannot miss the others; left here
  // they are governed by a paragraph explaining a difference that no longer exists.
  const shared = byName();

  for (const [name, reason] of Object.entries(DELIBERATELY_DIVERGENT)) {
    const copies = (shared.get(name) ?? []).map((path) => readFileSync(path, "utf8"));

    expect(
      copies.length,
      `${name} is recorded as divergent but exists in one place`,
    ).toBeGreaterThan(1);
    expect(new Set(copies).size, `${name} no longer diverges: share it instead. ${reason}`).toBe(
      copies.length,
    );
  }
});

test("the shared scripts are shared, and no package carries its own copy", () => {
  // The rule the other direction. A package that reintroduced its own
  // `check-readme-snippets.mjs` would run bytes nobody else runs, under a name that reads as
  // the shared one — which is the whole failure the four-repository arrangement kept having.
  // The scripts, not the suites beside them. `vendoring.test.mjs` and its neighbours live in
  // the same directory and are not shared bytes any package runs, so counting them here would
  // widen the rule past what it says it checks.
  const shared = readdirSync(join(ROOT, "scripts")).filter(
    (entry) => entry.endsWith(".mjs") && !entry.endsWith(".test.mjs"),
  );
  const perPackage = byName();

  const shadowed = shared.filter((name) => perPackage.has(name)).sort();

  expect(
    shadowed,
    "A package is carrying its own copy of a script that lives at the repository root.",
  ).toEqual([]);

  expect(shared.length).toBeGreaterThan(0);
});
