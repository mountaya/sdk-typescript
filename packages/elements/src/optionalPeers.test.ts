import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, posix, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vite-plus/test";

/**
 * What an OPTIONAL peer of this package is optional FOR.
 *
 * `peerDependenciesMeta.optional` is a statement about the install: npm will not fetch the
 * package, so a consumer who wants `./geo` is never handed a video encoder or a drawing
 * engine. `boundary.test.ts` holds the other half of that promise: each peer serves exactly
 * one entry, so an import of that entry is what asks for it.
 *
 * Neither says anything about a BUNDLER, and reading them as if they did is the mistake this
 * suite exists to prevent. the build bundles the whole reachable graph into one file per entry and
 * hoists every bare STATIC import to the top of it, so an entry whose graph touches a peer that
 * way carries a top-level `import … from "<peer>"` in its built JavaScript: resolvable, or the
 * build fails. Not lazily, not behind a branch: at parse time, for anyone who imports that
 * entry at all.
 *
 * The declarations do not show it. An optional peer that type-checks absent can still be one
 * the bundle imports at the top: `./video` compiles without `mediabunny`, and a recorder whose
 * `encoderFactory` defaulted to a static import of it would fail a consumer's first Vite build
 * with `[MISSING_EXPORT] "WebMOutputFormat" is not exported by
 * "__vite-optional-peer-dep:mediabunny"`, out of a package every other gate calls green.
 *
 * So each peer is recorded with the MOMENT a consumer resolves it, and the two moments are
 * genuinely different things to ask of someone:
 *
 * - **`static`**: the entry's bundle names it at the top. Importing the entry is enough to
 *   require the install, so the peer is that entry's engine and the consumer declares it.
 *   `terra-draw` and the routing plugin are engines a drawing surface is built out of; there is
 *   no editor without them.
 * - **`dynamic`**: the bundle asks for it with `import()`, when the feature runs.
 *   `createVideoEncoder` awaits `import("mediabunny")` and answers a `MountayaElementsError`
 *   naming the peer if it is not there, so `./video` builds without it and a consumer who
 *   passes their own `encoderFactory` to the recorder never resolves it at all. That is the
 *   difference between an engine and a default: a muxer is a default, and the recorder's seam
 *   is what proves it.
 *
 * Read against `dist` rather than `src`, because what a consumer resolves is `dist` and the
 * difference between a hoisted import and a deferred one is made by the bundler rather than by
 * an export list. The task graph runs `build` before `test`, the same arrangement
 * `barrelParity.test.ts` relies on.
 */

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const DIST = join(ROOT, "dist");

/**
 * The entries each optional peer's bundle reaches, how a consumer of that entry resolves it,
 * and why they need it at all.
 *
 * Stated rather than derived: a derived table would re-describe whatever the build last
 * produced, and the point of the table is that a change to it is a change to what a consumer
 * must install. `static` → `dynamic` is the change worth the friction, because it is the one
 * that takes a package back off the install list.
 */
const reachedBy: Record<
  string,
  { entries: string[]; because: string; resolution: "static" | "dynamic" }
> = {
  "@maplibre/maplibre-gl-directions": {
    entries: ["editor"],
    because: "the segment engine snaps a drawn line to a road network through it",
    resolution: "static",
  },
  "maplibre-gl": {
    entries: [".", "editor", "testing", "video", "view"],
    because:
      "it IS the renderer: the facade constructs one, and the editor and the view client draw into it",
    resolution: "static",
  },
  mediabunny: {
    entries: ["video"],
    because: "the recorder muxes its frames through it, and asks for it when a recording starts",
    resolution: "dynamic",
  },
  "terra-draw": {
    entries: ["editor"],
    because: "it is the drawing engine the editor's segment, zone and boundary edits draw through",
    resolution: "static",
  },
  "terra-draw-maplibre-gl-adapter": {
    entries: ["editor"],
    because: "it is what binds that engine to a MapLibre canvas",
    resolution: "static",
  },
};

/**
 * The peers whose vocabulary also reaches the published declarations, so `tsc` needs them too.
 *
 * The renderer alone. `./editor` loads the edit peers as it is imported ({@link reachedBy}) and
 * names none of their types: its engines are built into `MapLibreClient`, so no declaration
 * hands a consumer a `terra-draw` class, and a consumer compiles against the editor with the
 * peers it installs to run it.
 */
const IN_DECLARATIONS = ["maplibre-gl"];

/**
 * The entries a consumer may take without a renderer, and the promise each one makes.
 *
 * Derived from `exports` minus the entries that ARE the renderer, for the reason every derived
 * list in this repository is derived: an entry added to the manifest and forgotten here would
 * ship entirely ungated, and a gate that has stopped covering something looks exactly like a
 * gate with nothing to report.
 *
 * `maplibre-gl` being an optional peer is what makes this rule load-bearing rather than
 * decorative. A consumer of `./geo` may genuinely not have it on disk, so a leak is a build
 * error in their tree rather than a weight they silently carry. `@mountaya/studio` is such a
 * consumer: it peers on this package and renders nothing.
 */
const RENDERER_FREE_ENTRIES = Object.keys(
  // The cast names the one member read here of this package's own manifest, whose shape
  // `scripts/check/packaging/packaging.test.mjs` holds.
  (
    JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as {
      exports: Record<string, unknown>;
    }
  ).exports,
)
  .filter((subpath) => subpath.startsWith("./"))
  .map((subpath) => subpath.slice(2))
  .filter((entry) => !entry.includes("."))
  .filter((entry) => !["editor", "testing", "video", "view"].includes(entry));

// The same manifest, cast to the other member this suite reads of it.
const manifest = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as {
  peerDependenciesMeta: Record<string, { optional?: boolean }>;
};

/** Every built file, relative to `dist` and in posix form so the specifier maths is uniform. */
const builtFiles = (dir: string): string[] => {
  const found: string[] = [];

  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      found.push(...builtFiles(full));

      continue;
    }

    if (full.endsWith(".js")) {
      found.push(relative(DIST, full).split(sep).join("/"));
    }
  }

  return found;
};

/**
 * The specifiers a built file imports, split the two ways that matter: bare from relative, so
 * the walk knows a peer from a chunk, and static from dynamic, so it knows an install
 * requirement from a request.
 */
const importsOf = (file: string) => {
  const source = readFileSync(join(DIST, file), "utf8");

  const split = (specifiers: string[]) => ({
    bare: new Set(specifiers.filter((specifier) => !specifier.startsWith("."))),
    relative: specifiers
      .filter((specifier) => specifier.startsWith(".") && specifier.endsWith(".js"))
      .map((specifier) => posix.normalize(posix.join(posix.dirname(file), specifier))),
  });

  return {
    // With its names or without: a chunk loaded for what it loads is written `import "./chunk.js"`.
    hoisted: split(
      [...source.matchAll(/\b(?:from|import)\s*["']([^"']+)["']/g)].map((match) => match[1] ?? ""),
    ),
    deferred: split(
      [...source.matchAll(/import\(\s*["']([^"']+)["']/g)].map((match) => match[1] ?? ""),
    ),
  };
};

/**
 * Whether `file`'s bundle reaches `peer` through an unbroken chain of STATIC imports, following
 * the chunk splits the build emits.
 *
 * Unbroken is the operative word. One `import()` anywhere along the chain and the rest of it is
 * behind a request, so the peer is no longer resolved by importing the entry, which is why
 * this walk follows only the hoisted half rather than testing the last link.
 */
const reachesStatically = (file: string, peer: string, seen = new Set<string>()): boolean => {
  if (seen.has(file) || !existsSync(join(DIST, file))) {
    return false;
  }
  seen.add(file);

  const { hoisted } = importsOf(file);

  return (
    hoisted.bare.has(peer) || hoisted.relative.some((next) => reachesStatically(next, peer, seen))
  );
};

/** Whether `file`'s bundle reaches `peer` at all, however it asks for it. */
const reaches = (file: string, peer: string, seen = new Set<string>()): boolean => {
  if (seen.has(file) || !existsSync(join(DIST, file))) {
    return false;
  }
  seen.add(file);

  const { hoisted, deferred } = importsOf(file);

  return (
    hoisted.bare.has(peer) ||
    deferred.bare.has(peer) ||
    [...hoisted.relative, ...deferred.relative].some((next) => reaches(next, peer, seen))
  );
};

describe("the third-party optional peers", () => {
  const files = existsSync(DIST) ? builtFiles(DIST) : [];
  // A floor, because every claim below is a scan and a scan of an absent build passes them all.
  it("has a build to read", () => {
    expect(files.length, "no built output: did `build` run before `test`?").toBeGreaterThan(0);
  });

  /** The entry points whose built JavaScript reaches `peer`, by whichever walk is asked. */
  const entriesReaching = (peer: string, walk: typeof reaches): string[] =>
    files
      .filter((file) => file.endsWith("index.js"))
      .filter((file) => walk(file, peer))
      .map((file) => file.replace(/\/?index\.js$/, "") || ".")
      .sort();

  const optional = Object.entries(manifest.peerDependenciesMeta)
    .filter(([name, meta]) => meta.optional && !name.startsWith("@mountaya/"))
    .map(([name]) => name)
    .sort();

  it("answers for every one of them, so a fifth cannot arrive unexamined", () => {
    expect(Object.keys(reachedBy).sort()).toEqual(optional);
  });

  it.each(optional)("names the entries whose BUILD reaches %s", (peer) => {
    const entries = entriesReaching(peer, reaches);

    // Non-empty first: a peer nothing reaches is a declaration rather than a seam, and it is
    // also what a broken walk looks like.
    expect(entries.length, `nothing in dist imports ${peer}`).toBeGreaterThan(0);
    expect(entries, reachedBy[peer]?.because).toEqual(reachedBy[peer]?.entries);
  });

  it.each(optional)("resolves %s at the moment the table says it does", (peer) => {
    // The claim a consumer's bundler makes true or false. A static peer must appear at the top
    // of every entry that reaches it; a dynamic one must appear at the top of NONE, which is
    // the whole of what asking for mediabunny through `import()` buys.
    //
    // The absence half carries its own control: this is one walk over one build, and it finds
    // the static peers hoisted. A walk that had stopped matching would report those empty too,
    // and it is they, not this line, that would fail.
    const record = reachedBy[peer];
    const hoisted = entriesReaching(peer, reachesStatically);

    expect(hoisted, `${peer} is ${record?.resolution}: ${record?.because}`).toEqual(
      record?.resolution === "static" ? record.entries : [],
    );
  });

  it.each(optional)("keeps %s out of the declarations unless it is typed there", (peer) => {
    // The half an export list DOES govern. A `.d.ts` that names a peer's class imports the peer
    // and cannot type-check without it, which is why the editor publishes no engine. `./video` keeps `videoEncoder.ts` off its barrel, so
    // mediabunny's `OutputFormat` and `VideoCodec` stay module-local and that entry compiles with
    // the peer absent.
    //
    // A peer that arrives in a `.d.ts` without joining IN_DECLARATIONS has changed what a
    // consumer must install to compile, which is a decision rather than a detail.
    const typed = files
      .map((file) => join(DIST, file.replace(/\.js$/, ".d.ts")))
      .filter((path) => existsSync(path))
      .some((path) =>
        new RegExp(`from\\s*["']${peer.replace("/", "\\/")}["']`).test(readFileSync(path, "utf8")),
      );

    expect(typed, `${peer} in the declarations`).toBe(IN_DECLARATIONS.includes(peer));
  });

  it.each(RENDERER_FREE_ENTRIES)(
    "keeps the renderer out of ./%s, however it is asked for",
    (entry) => {
      // The claim each renderer-free entry point exists to make, read off the artifact a consumer
      // resolves rather than off the export list that promises it. `reaches` rather than
      // `reachesStatically`, because a renderer behind an `import()` is still a renderer a
      // consumer has to have installed the moment the feature runs, and this entry's whole
      // proposition is that they never do.
      //
      // The leak this catches is transitive and invisible in the source: one module under a
      // renderer-free tree importing from a module under a renderer-bearing one puts the whole
      // chunk in the graph, and an export list reads exactly as clean afterwards.
      expect(reaches(`${entry}/index.js`, "maplibre-gl"), `./${entry} reaches the renderer`).toBe(
        false,
      );
    },
  );

  it("has renderer-free entries to check, and a renderer to not find", () => {
    // Both halves of the control. An empty derivation would pass the rule above by never
    // running it, and a `reaches` walk that had stopped following imports would report every
    // entry clean, including the root, which is the renderer.
    expect(RENDERER_FREE_ENTRIES.length).toBeGreaterThan(5);
    expect(reaches("index.js", "maplibre-gl")).toBe(true);
  });
});
