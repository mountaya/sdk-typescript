import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { expect, test } from "vite-plus/test";

import { LICENCE_FILES } from "../../lib/licenceFiles.mjs";
import { NOTICE_FILE } from "../../pack/compose-styles.mjs";

/**
 * The shape every package README shares, held against every package README.
 *
 * A package README with no `## Exports` heading over its generated table and no
 * `## Contributing` section has no route from npm to `CONTRIBUTING.md`, `CHANGELOG.md` or
 * `SECURITY.md`, and a reader who finds a security issue in it has nowhere to send one.
 *
 * Why a gate rather than a review note: a README is Markdown, and Markdown compiles. `publint`
 * and `attw` read the built package and never open the prose; `check-readme-snippets.mjs`
 * compiles the fenced `ts` blocks and skips everything around them; the exports generator
 * rewrites its own table and says nothing about what is above it. Without this gate the
 * structure of the one document every consumer starts from has no derivation behind it, and it
 * drifts the way every hand-kept thing drifts: silently, in one package, while the others stay
 * right.
 *
 * What is NOT checked is the body. A README's sections are its author's, and a gate that
 * demanded a fixed outline would be a gate that stops anyone writing a good one. What is
 * checked is what a reader cannot get anywhere else: where the exports are, where to contribute,
 * where to report a vulnerability, which terms the package ships under, and where to look when
 * a first build goes wrong.
 */

const ROOT = join(import.meta.dirname, "..", "..", "..");

/** Every package README, by the package's published name, with the files its tarball ships. */
const READMES = readdirSync(join(ROOT, "packages")).map((directory) => {
  const manifest = JSON.parse(
    readFileSync(join(ROOT, "packages", directory, "package.json"), "utf8"),
  );

  return {
    files: manifest.files ?? [],
    name: manifest.name,
    text: readFileSync(join(ROOT, "packages", directory, "README.md"), "utf8"),
  };
});

/** The text of a README's `## Licence` section, up to the next `##` heading. */
const licenceSectionOf = (text) => {
  const rest = text.slice(text.search(/^## Licence$/m) + "## Licence".length);
  const end = rest.search(/^## /m);

  return end === -1 ? rest : rest.slice(0, end);
};

/**
 * The entries of a README's Troubleshooting section, in the order the document writes them.
 *
 * An entry is a `###` heading under `## Troubleshooting`, which states the symptom a reader
 * meets, and the text beneath it, which states the cause. The section ends at the next `##`
 * heading. A line inside a code fence is never a heading: a shell comment opens with the same
 * characters, and a fence that ended the section early would hide every entry after it.
 *
 * @param markdown A README's text.
 * @returns One `{ symptom, cause }` per entry, an empty list for a section that holds none, and
 *   `undefined` for a document with no such section. The last two are different defects (a
 *   heading left empty, and a README nobody gave one), so the rule below names each.
 */
const troubleshootingOf = (markdown) => {
  const entries = [];
  let fenced = false;
  let inside = false;
  let found = false;

  for (const line of markdown.split("\n")) {
    if (/^\s*```/.test(line)) {
      fenced = !fenced;
    }

    if (!fenced && /^## /.test(line)) {
      inside = line === "## Troubleshooting";
      found ||= inside;

      continue;
    }

    if (!inside) {
      continue;
    }

    if (!fenced && line.startsWith("### ")) {
      entries.push({ lines: [], symptom: line.slice("### ".length).trim() });

      continue;
    }

    entries.at(-1)?.lines.push(line);
  }

  return found
    ? entries.map(({ lines, symptom }) => ({ cause: lines.join("\n").trim(), symptom }))
    : undefined;
};

test("every package has a README to read", () => {
  // The derivation's control. Every rule below is a scan over this list, and a list that
  // resolved nothing would report every document clean.
  expect(READMES.length).toBeGreaterThan(5);
  for (const { name, text } of READMES) {
    expect(text.length, `${name}'s README is empty`).toBeGreaterThan(500);
  }
});

test.each(READMES.map(({ name, text }) => [name, text]))(
  "%s heads its generated exports table with `## Exports`",
  (_name, text) => {
    // The heading is what puts the table in a reader's table of contents and what a deep link
    // lands on. A README with the marker and no heading has a table reachable only by
    // scrolling.
    //
    // Asserted as "the nearest heading above the marker", rather than as a fixed line offset,
    // because what sits between them is prose the author chose: `@mountaya/client` explains
    // which entry point the table describes, and that paragraph is worth more than the
    // adjacency would be.
    const marker = text.indexOf("<!-- exports:start -->");
    expect(marker, "no generated exports block").toBeGreaterThan(-1);

    const headings = [...text.slice(0, marker).matchAll(/^## (.+)$/gm)];
    const nearest = headings.at(-1)?.[1];

    expect(nearest, "the last heading before the exports table").toBe("Exports");
  },
);

test.each(READMES.map(({ name, text }) => [name, text]))(
  "%s tells a reader on npm where to contribute and where to report a vulnerability",
  (_name, text) => {
    // The links are the whole point of the section: without them it says which repository the
    // package lives in, which a reader already knows from the npm sidebar.
    //
    // A relative link, because that is what resolves on npm as well as on the repository's
    // host: npm rewrites a relative README link against the package's repository, and an
    // absolute one into the host's view of a branch goes stale the day that branch is renamed.
    expect(text).toMatch(/^## Contributing$/m);

    const section = text.slice(text.search(/^## Contributing$/m));

    for (const target of ["CONTRIBUTING.md", "CHANGELOG.md", "SECURITY.md"]) {
      expect(section, `no link to ${target}`).toMatch(
        new RegExp(`\\]\\([^)]*${target.replace(".", "\\.")}\\)`),
      );
    }
  },
);

test.each(READMES.map(({ files, name, text }) => [name, text, files]))(
  "%s tells a reader on npm which terms it ships under",
  (_name, text, files) => {
    // npm's package page prints the manifest's `license`, and for a licence with no SPDX
    // identifier that is `SEE LICENSE IN LICENSE.txt`: a pointer, not the terms. The section is
    // where a reader who installed the package learns it is source-available rather than open
    // source, and where the notices of what it bundles from other projects are.
    //
    // Each link names the file and nothing else, because every target ships in the tarball
    // beside the README: a link out of the package would resolve on the repository's host and
    // leave a reader of a vendored copy with no terms to read.
    expect(text).toMatch(/^## Licence$/m);

    const section = licenceSectionOf(text);
    const targets = [...LICENCE_FILES, ...(files.includes(NOTICE_FILE) ? [NOTICE_FILE] : [])];

    for (const target of targets) {
      expect(section, `no link to ${target}`).toMatch(
        new RegExp(`\\]\\(${target.replaceAll(".", "\\.")}\\)`),
      );
    }
  },
);

test.each(READMES.map(({ name, text }) => [name, text]))(
  "%s fences its shell blocks the way the other five do",
  (_name, text) => {
    // One spelling, for the reason every one-spelling rule in this repository exists: a reader
    // comparing two of these documents should not have to wonder whether ```sh and ```bash mean
    // different things. They do not.
    //
    // Narrow on purpose: a `console`, `text` or `diff` fence is a different thing and is left
    // alone. What is banned is a second name for the one this repository already uses.
    expect(text, "use ```bash").not.toMatch(/^```(?:sh|shell)$/m);
  },
);

test.each(READMES.map(({ name, text }) => [name, text]))(
  "%s has a Troubleshooting section, each entry a symptom with its cause",
  (name, text) => {
    // A first build fails in ways nothing throws for: a map that mounts and draws no tile, a
    // surface with no stylesheet, a query refused before a session token exists. Each README
    // explains the mechanism somewhere in its body, under a heading named for the mechanism,
    // and a reader holding a symptom does not know which mechanism to look for. The section is
    // the index from what they see to why.
    //
    // The heading is fixed because it is what a reader searches a page for, and what the other
    // READMEs link to. An entry is a `###` heading with text under it: the heading is the
    // symptom, so it shows in a table of contents, and an entry with nothing beneath it names a
    // problem and stops.
    //
    // Which symptoms a package lists is its author's to choose, and whether a cause is true is
    // held where the cause is: by the gate, the test or the docblock the entry rests on.
    const entries = troubleshootingOf(text);

    expect(entries, `${name}'s README has no \`## Troubleshooting\` section`).toBeDefined();
    expect(
      entries?.length,
      `${name}'s Troubleshooting section holds no \`###\` entry`,
    ).toBeGreaterThan(0);

    const bare = (entries ?? []).filter(({ cause }) => cause === "").map(({ symptom }) => symptom);
    expect(bare, `${name}'s Troubleshooting entries that state no cause`).toEqual([]);
  },
);

test("the Troubleshooting rule tells a missing section from an empty one, and reads past a fence", () => {
  // The positive control. The rule above passes on whatever `troubleshootingOf` answers, so a
  // reader that answered a non-empty list for every document would pass a README that holds
  // nothing. Each refusal is planted here, beside the document the rule accepts.
  expect(troubleshootingOf("# A package\n\n## Exports\n")).toBeUndefined();
  expect(troubleshootingOf("## Troubleshooting\n\nProse and no entry.\n\n## Exports\n")).toEqual(
    [],
  );
  expect(
    troubleshootingOf("## Troubleshooting\n\n### The map is blank\n\n### The next one\n"),
  ).toEqual([
    { cause: "", symptom: "The map is blank" },
    { cause: "", symptom: "The next one" },
  ]);

  // A heading-shaped line inside a fence ends nothing and opens nothing, and the section stops
  // at the next real heading, so an entry of the section after it is not counted here.
  expect(
    troubleshootingOf(
      [
        "## Troubleshooting",
        "",
        "### The install fails",
        "",
        "```bash",
        "## not a heading",
        "### not an entry",
        "npm ls maplibre-gl",
        "```",
        "",
        "A second version is installed.",
        "",
        "## Exports",
        "",
        "### Not troubleshooting",
        "",
        "A table.",
      ].join("\n"),
    ),
  ).toEqual([
    {
      cause:
        "```bash\n## not a heading\n### not an entry\nnpm ls maplibre-gl\n```\n\nA second version is installed.",
      symptom: "The install fails",
    },
  ]);
});
