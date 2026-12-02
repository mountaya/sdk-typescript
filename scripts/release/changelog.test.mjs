import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vite-plus/test";

import { isModuleSubpath } from "../lib/moduleSubpaths.mjs";
import {
  backtickedNamesOf,
  familySurfaceOf,
  isCheckedName,
  LOWERCASE_EXPORTS,
  NOT_AN_EXPORT,
  publishedNamesOf,
  unpublishedNamesOf,
} from "./changelogNames.mjs";

/**
 * The CHANGELOGs, held to the packages they describe.
 *
 * Every other document in this repository that names an export is generated or gated: the
 * README export tables regenerate, the prop tables regenerate, the snippets compile, and the
 * examples are byte-identical to the fences that quote them. A CHANGELOG is the one that has
 * no generator behind it, and it drifts exactly the way an ungated document does — quietly, and
 * in the direction that reads fine.
 *
 * What was in them when this was written: `@mountaya/client` promised a `Transport` (the export
 * is `MountayaTransport`), `@mountaya/elements` promised a `./studio` entry point (the studio's
 * rules are their own package now), `@mountaya/elements-react` promised an `<ItineraryTable>`
 * that had become two components, and `@mountaya/studio` — the package a port reimplements most
 * of — had no release notes at all. None of it was catchable by reading: each line was true when
 * it was written.
 *
 * **What this does NOT catch, stated so nobody mistakes it for more.** The name check is against
 * the whole family's surface rather than each package's own, because a CHANGELOG legitimately
 * names a sibling's export — `@mountaya/client-react`'s cites `MountayaApiError`, and
 * `@mountaya/studio-react`'s cites `ToolBus`. So a symbol that MOVED between packages still
 * resolves here and is not reported. A symbol that stopped existing anywhere is, which is the
 * half that had rotted.
 *
 * Which names in backticks are read as an export's, and which a note may write that none is, is
 * stated once, in `changelogNames.mjs`. `version.mjs` reads it too, and refuses the notes it
 * has just written where this gate would fail them, before the version commit exists.
 */

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

/**
 * Every package, read off disk rather than listed.
 *
 * `packaging.test.mjs` and `vendoring.test.mjs` already derive theirs this way, and the reason
 * is the property that made the packaging rules one file: a new package is governed the day its
 * directory exists. A hand-kept list here would have left the seventh package's changelog
 * checked by nothing, and reported six green packages while it did.
 */
const PACKAGES = readdirSync(join(ROOT, "packages")).filter((name) =>
  existsSync(join(ROOT, "packages", name, "package.json")),
);

const manifestOf = (name) =>
  JSON.parse(readFileSync(join(ROOT, "packages", name, "package.json"), "utf8"));

const changelogOf = (name) => readFileSync(join(ROOT, "packages", name, "CHANGELOG.md"), "utf8");

/**
 * The heading of a released section: `## [X.Y.Z]`, or `## [X.Y.Z] - <date>` as `version.mjs`
 * writes it for every release it moves the notes of.
 */
const RELEASED_HEADING = /^## \[(\d+\.\d+\.\d+)\](?: - \d{4}-\d{2}-\d{2})?$/m;

/**
 * The newest released section of a CHANGELOG: its version and its text, up to the next section,
 * or `null` where it has none.
 *
 * Released means a section headed by a version rather than by `[Unreleased]`, dated or not.
 */
const newestReleasedOf = (changelog) => {
  const heading = RELEASED_HEADING.exec(changelog);
  if (heading === null) {
    return null;
  }

  const rest = changelog.slice(heading.index + heading[0].length);
  const next = rest.search(/^## \[/m);

  return { text: next === -1 ? rest : rest.slice(0, next), version: heading[1] };
};

/** Every released section of a CHANGELOG, from the newest to the end of the file. */
const releasedOf = (changelog) => {
  const heading = RELEASED_HEADING.exec(changelog);

  return heading === null ? "" : changelog.slice(heading.index);
};

/** The README of a package, whose generated block holds what it publishes. */
const readmeOf = (name) => readFileSync(join(ROOT, "packages", name, "README.md"), "utf8");

describe("the CHANGELOGs", () => {
  it.each(PACKAGES)("%s keeps an Unreleased section and a released one", (name) => {
    // The shape Keep a Changelog asks for, and the reason it is asserted rather than assumed:
    // `@mountaya/studio` had neither. A package with no notes does not LOOK wrong — the file is
    // there, it has a header, and the omission is only visible beside a sibling's.
    const changelog = changelogOf(name);

    expect(changelog, `${name} has no ## [Unreleased] section`).toMatch(/^## \[Unreleased\]$/m);
    expect(changelog, `${name} documents no released version`).toMatch(RELEASED_HEADING);
  });

  it("reads a released section under a dated heading as under an undated one", () => {
    // `version.mjs` dates every section it writes: a heading read undated alone skips each of them
    // and reads an older release as the newest.
    const changelog = [
      "# Changelog",
      "",
      "## [Unreleased]",
      "",
      "## [0.2.0] - 2026-12-01",
      "",
      "- The second.",
      "",
      "## [0.1.0]",
      "",
      "- The first.",
      "",
    ].join("\n");

    expect(newestReleasedOf(changelog)).toEqual({
      text: "\n\n- The second.\n\n",
      version: "0.2.0",
    });
    expect(newestReleasedOf(changelog.replace(" - 2026-12-01", ""))?.version).toBe("0.2.0");
    expect(newestReleasedOf("# Changelog\n\n## [Unreleased]\n")).toBeNull();
    expect(releasedOf(changelog)).toBe(changelog.slice(changelog.indexOf("## [0.2.0]")));
  });

  it.each(PACKAGES)("%s's newest release is the version its manifest carries", (name) => {
    // Every release writes its notes and its version in one commit, so between two releases the
    // newest section is the version the registry serves.
    expect(newestReleasedOf(changelogOf(name))?.version).toBe(manifestOf(name).version);
  });

  it.each(PACKAGES)("%s names only entry points it publishes", (name) => {
    // The drift that is hardest to see by reading, because a subpath reads like a directory: the
    // studio's rules moved out of `@mountaya/elements` into their own package, and that
    // CHANGELOG went on offering `./studio` to anyone deciding what to install.
    const published = new Set(Object.keys(manifestOf(name).exports ?? {}));
    const named = [...changelogOf(name).matchAll(/`(\.\/[\w-]+)`/g)].map(([, subpath]) => subpath);

    expect(
      named.filter((subpath) => !published.has(subpath)),
      `${name}'s CHANGELOG offers an entry point its manifest does not publish`,
    ).toEqual([]);
  });

  it.each(PACKAGES)("%s names every entry point it publishes in a release it notes", (name) => {
    // A release note that leaves an entry point out is one a reader deciding what to install
    // never learns of. A release notes what it changed, so an entry point is named by the release
    // that first published it, and read across every released section. An entry is named as
    // written in `exports` or by its full specifier.
    const manifest = manifestOf(name);
    const released = releasedOf(changelogOf(name));

    expect(released, `${name} documents no released version`).not.toBe("");

    const unnamed = Object.keys(manifest.exports ?? {})
      .filter((subpath) => subpath !== "." && isModuleSubpath(subpath))
      .filter(
        (subpath) =>
          !released.includes(`\`${subpath}\``) &&
          !released.includes(`${manifest.name}${subpath.slice(1)}`),
      );

    expect(unnamed, `${name}'s released sections name no such entry point`).toEqual([]);
  });

  it("names only symbols the family still publishes", () => {
    const surface = familySurfaceOf(ROOT);

    // The control. A surface that parsed to nothing would wave every name through.
    expect(surface.size).toBeGreaterThan(500);
    expect(surface.has("MountayaTransport")).toBe(true);

    for (const name of PACKAGES) {
      expect(
        publishedNamesOf(readmeOf(name)),
        `${name}/README.md has no generated exports block`,
      ).not.toBeUndefined();
    }

    const stale = PACKAGES.flatMap((name) =>
      unpublishedNamesOf({ surface, text: changelogOf(name) }).map((token) => `${name}: ${token}`),
    );

    expect(
      stale.sort(),
      "a CHANGELOG names a symbol no package in the family publishes: rename it, or add it to " +
        "NOT_AN_EXPORT in scripts/release/changelogNames.mjs if it is a platform name or a third party's",
    ).toEqual([]);
  });

  it("reads every name the family publishes, so a note cannot name a gone export unread", () => {
    // The rule reads a name with a capital letter, and a name in lower case only where
    // LOWERCASE_EXPORTS lists it: an export in lower case it did not list would pass a note that
    // names it the day the export is gone.
    const unread = [...familySurfaceOf(ROOT)].filter((name) => !isCheckedName(name)).sort();

    expect(
      unread,
      "an export is written in lower case: add it to LOWERCASE_EXPORTS in scripts/release/changelogNames.mjs",
    ).toEqual([]);
  });

  it("lists in LOWERCASE_EXPORTS only names written in lower case", () => {
    // A name with a capital letter is read already, and an entry for it says nothing.
    expect([...LOWERCASE_EXPORTS].filter((name) => /[A-Z]/.test(name))).toEqual([]);
  });

  it("excuses only names the rule reads, no package publishes and a CHANGELOG writes", () => {
    const surface = familySurfaceOf(ROOT);
    const written = new Set(PACKAGES.flatMap((name) => backtickedNamesOf(changelogOf(name))));

    expect(
      [...NOT_AN_EXPORT].filter(
        (name) => !isCheckedName(name) || surface.has(name) || !written.has(name),
      ),
      "an entry of NOT_AN_EXPORT excuses nothing: delete it",
    ).toEqual([]);
  });

  it("reads a name with a capital letter, and leaves words and wire names in lower case alone", () => {
    const surface = new Set(["MountayaTransport", "paginate"]);
    const text = [
      "`MountayaTransport` and `paginate` stand, `<GoneView>` and `goneHook` and `GONE_LIMIT` do",
      "not, and `false`, `message`, `actor_type`, `current_period_end_at` and `whsk_` are words or",
      "wire names. `Date` is the platform's, and `rest`, an export in lower case, is gone here.",
    ].join("\n");

    expect(unpublishedNamesOf({ surface, text })).toEqual([
      "GoneView",
      "goneHook",
      "GONE_LIMIT",
      "rest",
    ]);
  });

  it("reads the names of a README's export tables, past the column that says where each is declared", () => {
    const readme = [
      "<!-- exports:start -->",
      "",
      "#### `@mountaya/client`",
      "",
      "| Declared under | Values | Types |",
      "| --- | --- | --- |",
      "| rules | `boundFetch`, `MountayaApiError` | `MountayaErrorCode` |",
      "| `geojson` | none | `Geometry` |",
      "",
      "<!-- exports:end -->",
    ].join("\n");

    expect([...(publishedNamesOf(readme) ?? [])].sort()).toEqual([
      "Geometry",
      "MountayaApiError",
      "MountayaErrorCode",
      "boundFetch",
    ]);
    expect(publishedNamesOf("# A README with no table\n")).toBeUndefined();
  });
});
