import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { expect, test } from "vite-plus/test";

import { isModuleSubpath } from "../../lib/moduleSubpaths.mjs";

/**
 * The hand-written README tables that enumerate something, held against what they enumerate.
 *
 * `generate-readme-exports.mjs` owns the exports table in every package README and rewrites it
 * from `package.json` and the barrels. These sit outside it: the root README's table of
 * packages, its table of the examples, and `@mountaya/elements-react`'s table of what each entry
 * point costs a consumer. Each is prose a generator would flatten (the "take it when" column is
 * a judgement, not a fact from the manifest), so they stay hand-written, and this reads the ROWS
 * against the manifests and the tree instead.
 *
 * A table drifts the day an entry point is added and the row is not, and nothing else in the
 * toolchain could notice: a table is Markdown, and Markdown compiles.
 */

const ROOT = join(import.meta.dirname, "..", "..", "..");

/** The `Import from` / `Package` cells of a Markdown table, as the code spans they hold. */
const firstColumnCodeSpans = (markdown, heading) => {
  const section = markdown.split(heading)[1] ?? "";
  const table = section
    .split("\n\n")
    .find((block) => block.includes("| --- |") || block.includes("|---|"));

  return [...(table ?? "").matchAll(/^\|\s*(?:\[)?`([^`]+)`/gm)].map((match) => match[1]);
};

test("the root README lists every package, and only those", () => {
  const listed = firstColumnCodeSpans(readFileSync(join(ROOT, "README.md"), "utf8"), "| Package |");
  const published = readdirSync(join(ROOT, "packages"))
    .map(
      (pkg) => JSON.parse(readFileSync(join(ROOT, "packages", pkg, "package.json"), "utf8")).name,
    )
    .sort();

  // The honesty half: a heading that stopped matching would yield an empty table and an empty
  // published list would make any table pass, so both sides are floored.
  expect(published.length).toBeGreaterThan(1);
  expect(listed.sort()).toEqual(published);
});

test("the entry-point table lists every published entry, and only those", () => {
  const manifest = JSON.parse(
    readFileSync(join(ROOT, "packages", "elements-react", "package.json"), "utf8"),
  );

  // The manifest's own subpaths, spelled the way a consumer writes them in an import.
  const published = Object.keys(manifest.exports)
    .filter(isModuleSubpath)
    .map((entry) => `${manifest.name}${entry.slice(1)}`)
    .sort();

  const listed = firstColumnCodeSpans(
    readFileSync(join(ROOT, "packages", "elements-react", "README.md"), "utf8"),
    "| Import from |",
  );

  expect(published.length).toBeGreaterThan(2);
  expect(listed.sort()).toEqual(published);
});

/**
 * The rows of the root README's table of examples, as `{ example, quotedBy }`: the application
 * a row names, and the READMEs its last cell says quote it, which is none where the cell holds
 * no code span.
 */
const exampleRows = (markdown) => {
  const section = markdown.split("| Example |")[1] ?? "";
  const [table = ""] = section.split("\n\n");

  return [...table.matchAll(/^\|\s*`([^`]+)`\s*\|[^|]*\|([^|]*)\|\s*$/gm)].map(
    ([, example, quoted]) => ({
      example,
      quotedBy: [...quoted.matchAll(/`([^`]+)`/g)].map(([, path]) => path).sort(),
    }),
  );
};

/**
 * What a table of examples says that the tree does not, each as a sentence: an application with
 * no row, a row with no application, and a row whose last cell names other READMEs than the
 * ones that quote the application. `quoting` maps an application onto the READMEs that hold an
 * `<!-- example: examples/<application>/... -->` marker for it.
 */
const examplesDrift = (rows, examples, quoting) => {
  const listed = rows.map(({ example }) => example);

  return [
    ...examples
      .filter((example) => !listed.includes(example))
      .map((example) => `examples/${example} has no row`),
    ...rows
      .filter(({ example }) => !examples.includes(example))
      .map(({ example }) => `the row \`${example}\` names no directory under examples/`),
    ...rows
      .filter(({ example }) => examples.includes(example))
      .filter(
        ({ example, quotedBy }) =>
          quotedBy.join(", ") !== [...(quoting.get(example) ?? [])].sort().join(", "),
      )
      .map(
        ({ example, quotedBy }) =>
          `the row \`${example}\` says it is quoted by ` +
          `${quotedBy.join(", ") || "no README"}, and the markers say ` +
          `${[...(quoting.get(example) ?? [])].sort().join(", ") || "no README"}`,
      ),
  ];
};

test("the examples reader names an application with no row, a row with none, and a wrong quoter", () => {
  const rows = exampleRows(
    [
      "| Example | What it shows | Quoted by |",
      "| --- | --- | --- |",
      "| `map` | a map | `packages/elements-react/README.md` |",
      "| `gone` | an application that left | `packages/client/README.md` |",
      "| `video` | the video pipeline | nothing yet |",
      "| `node` | the transport alone | `packages/studio/README.md` |",
      "",
      "A paragraph, and `not-a-row` in it.",
    ].join("\n"),
  );

  expect(rows.map(({ example }) => example)).toEqual(["map", "gone", "video", "node"]);
  expect(
    examplesDrift(
      rows,
      ["map", "node", "unlisted", "video"],
      new Map([
        ["map", new Set(["packages/elements-react/README.md"])],
        ["node", new Set(["packages/client/README.md"])],
      ]),
    ),
  ).toEqual([
    "examples/unlisted has no row",
    "the row `gone` names no directory under examples/",
    "the row `node` says it is quoted by packages/studio/README.md, and the markers say " +
      "packages/client/README.md",
  ]);
});

test("the root README lists every example, and only those, with the README that quotes each", () => {
  const examples = readdirSync(join(ROOT, "examples")).filter((name) =>
    existsSync(join(ROOT, "examples", name, "package.json")),
  );

  // Each README that quotes an example says so above the fence, by the marker
  // `readme-examples.test.mjs` holds the two byte-identical through.
  const quoting = new Map();
  for (const name of readdirSync(join(ROOT, "packages"))) {
    const path = `packages/${name}/README.md`;
    if (!existsSync(join(ROOT, path))) {
      continue;
    }

    for (const [, example] of readFileSync(join(ROOT, path), "utf8").matchAll(
      /<!--\s*example:\s*examples\/([^/\s]+)\//g,
    )) {
      quoting.set(example, (quoting.get(example) ?? new Set()).add(path));
    }
  }

  const rows = exampleRows(readFileSync(join(ROOT, "README.md"), "utf8"));

  // The honesty half: a heading that stopped matching would yield no row, and a walk that found
  // no marker would hold every "Quoted by" cell to nothing.
  expect(examples.length).toBeGreaterThan(2);
  expect(rows.length).toBeGreaterThan(2);
  expect(quoting.size).toBeGreaterThan(2);
  expect(examplesDrift(rows, examples, quoting)).toEqual([]);
});
