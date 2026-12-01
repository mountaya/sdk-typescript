import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vite-plus/test";

import { isModuleSubpath } from "./lib/moduleSubpaths.mjs";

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
 */

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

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
 * The newest released section of a CHANGELOG: its version and its text, up to the next section.
 *
 * Released means a section headed by a version rather than by `[Unreleased]`. Until the first
 * publish that section is `[0.1.0]`, which describes what the first release ships, and a change a
 * consumer can see edits it rather than adding a changeset (`.changeset/README.md`).
 */
const newestReleasedOf = (name) => {
  const changelog = changelogOf(name);
  const heading = /^## \[(\d+\.\d+\.\d+)\]$/m.exec(changelog);
  if (heading === null) {
    return null;
  }

  const rest = changelog.slice(heading.index + heading[0].length);
  const next = rest.search(/^## \[/m);

  return { text: next === -1 ? rest : rest.slice(0, next), version: heading[1] };
};

/**
 * Every name a package publishes, read out of the generated block in its README.
 *
 * The README table rather than the barrels themselves, and the hop is deliberate: that block is
 * written by `generate-readme-exports.mjs` from the barrels and checked against them by that
 * package's own `lint`, so it is already the barrels — parsed once, by a script whose whole job
 * is parsing them correctly, instead of a second regex here that would be wrong about
 * `export type { X as Y }` in some way nobody noticed.
 */
const publishedNames = (name) => {
  const readme = readFileSync(join(ROOT, "packages", name, "README.md"), "utf8");
  const from = readme.indexOf("<!-- exports:start -->");
  const to = readme.indexOf("<!-- exports:end -->");

  expect(from, `${name}/README.md has no generated exports block`).toBeGreaterThan(-1);
  expect(to).toBeGreaterThan(from);

  // Every backticked token in the table: the names of its two name columns, and in its first
  // column a package's name, which the identifier filter below drops where it carries a slash, an
  // at sign or a hyphen. Every name an entry point publishes has a row, the names a star
  // republishes among them, so the table is the whole of what an entry point names.
  const names = new Set(
    [...readme.slice(from, to).matchAll(/`([A-Za-z_$][\w$]*)`/g)].map(([, token]) => token),
  );

  return names;
};

/** The whole family's surface, since a CHANGELOG may legitimately cite a sibling's export. */
const familySurface = () => {
  const all = new Set();
  for (const name of PACKAGES) {
    for (const token of publishedNames(name)) {
      all.add(token);
    }
  }

  return all;
};

/**
 * Names a CHANGELOG may write in backticks without publishing them.
 *
 * Three kinds, and each is a thing a release note genuinely has to be able to say: a platform
 * or language name (`fetch`, `Date`, `unknown`), a third-party package or export the notes
 * explain a relationship to (`zustand/vanilla`, `terra-draw`), and a PROP or option named on a
 * component whose own props table documents it. A prop is not an export and never appears in
 * the exports block, so checking one against that block would report every seam this family
 * advertises.
 */
const NOT_AN_EXPORT = new Set([
  // The language and the platform.
  "Date",
  "Error",
  "Promise",
  "Set",
  "false",
  "fetch",
  "instanceof",
  "null",
  "require",
  "true",
  "unknown",
  "void",
  // The API SURFACES a client speaks to, named in prose rather than exported as identifiers.
  "admin",
  "agent",
  "data",
  "studio",
  "tiles",
  // The contract's wire names a note explains: a response field, a header, an event, a body member,
  // a secret's prefix.
  "RateLimit",
  "actor_type",
  "actor_user_id",
  "client_name",
  "client_version",
  "covers_through",
  "current_period_end_at",
  "cursor",
  "duration_in_months",
  "end_reason",
  "ended_at",
  "ends_at",
  "etag",
  "message",
  "reconnect",
  "requested",
  "terms_accepted",
  "user_id",
  "whsk_",
  // Third-party, named because a note explains the relationship.
  "dayjs",
  "maplibre",
  "mantine",
  "optimizeDeps",
  "react",
  "setWorkerUrl",
  "shiki",
  "zod",
  "zustand",
  // Props, options and option keys — documented by the prop tables, not the exports block.
  "activityIconUrl",
  "appearance",
  "assets",
  "behavior",
  "bus",
  "capabilities",
  "children",
  "className",
  "client",
  "confirm",
  "context",
  "controlIcons",
  "handlers",
  "i18n",
  "idempotencyKey",
  "ifMatch",
  "itineraryId",
  "language",
  "layerThumbnail",
  "locale",
  "map",
  "markerIcons",
  "navigationBlocker",
  "notify",
  "onDrop",
  "onError",
  "onOpen",
  "paint",
  "plugins",
  "rateLimit",
  "requestId",
  "seams",
  "segments",
  "select",
  "session",
  "sessionToken",
  "signal",
  "store",
  "strings",
  "style",
  "theme",
  "timeoutMs",
  "tokens",
  "transformRequest",
  "uiIcons",
  "userId",
  "viewer",
]);

describe("the CHANGELOGs", () => {
  it.each(PACKAGES)("%s keeps an Unreleased section and a released one", (name) => {
    // The shape Keep a Changelog asks for, and the reason it is asserted rather than assumed:
    // `@mountaya/studio` had neither. A package with no notes does not LOOK wrong — the file is
    // there, it has a header, and the omission is only visible beside a sibling's.
    const changelog = changelogOf(name);

    expect(changelog, `${name} has no ## [Unreleased] section`).toMatch(/^## \[Unreleased\]$/m);
    expect(changelog, `${name} documents no released version`).toMatch(/^## \[\d+\.\d+\.\d+\]$/m);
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

  it.each(PACKAGES)("%s names every entry point it publishes in its newest release", (name) => {
    // A release note that leaves an entry point out is one a reader deciding what to install
    // never learns of. An entry is named as written in `exports` or by its full specifier.
    const manifest = manifestOf(name);
    const released = newestReleasedOf(name);

    expect(released, `${name} documents no released version`).not.toBeNull();

    const unnamed = Object.keys(manifest.exports ?? {})
      .filter((subpath) => subpath !== "." && isModuleSubpath(subpath))
      .filter(
        (subpath) =>
          !released.text.includes(`\`${subpath}\``) &&
          !released.text.includes(`${manifest.name}${subpath.slice(1)}`),
      );

    expect(unnamed, `${name}'s newest released section names no such entry point`).toEqual([]);
  });

  it("names only symbols the family still publishes", () => {
    const surface = familySurface();

    // The control. A surface that parsed to nothing would wave every name through.
    expect(surface.size).toBeGreaterThan(500);
    expect(surface.has("MountayaTransport")).toBe(true);

    const stale = [];
    for (const name of PACKAGES) {
      // A backticked identifier, or a JSX tag written as one — `<ItineraryProfile>` is how these
      // notes name a component, and dropping the angle brackets is the only way to compare it.
      for (const [, token] of changelogOf(name).matchAll(/`<?([A-Za-z_$][\w$]*)>?`/g)) {
        if (NOT_AN_EXPORT.has(token) || surface.has(token)) {
          continue;
        }

        stale.push(`${name}: ${token}`);
      }
    }

    expect(
      [...new Set(stale)].sort(),
      "a CHANGELOG names a symbol no package in the family publishes — rename it, or add it to " +
        "NOT_AN_EXPORT if it is a prop, a platform name or a third party",
    ).toEqual([]);
  });
});
