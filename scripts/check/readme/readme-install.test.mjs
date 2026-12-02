import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { expect, test } from "vite-plus/test";

import { installLine, packageNamedBy } from "../consumer-install.mjs";

/**
 * Every package README's install line, held against the manifest it claims to describe.
 *
 * Without it a manifest and the documents around it disagree with nothing to say so: a package
 * declares `maplibre-gl` a REQUIRED PEER while its README says "this package installs it", a
 * build config calls it "a DEPENDENCY here rather than a peer", or a README says "that is the
 * whole install" over peers it never names.
 *
 * Nothing else in the toolchain catches that. A README is Markdown, and Markdown compiles.
 * `publint` and `attw` read the built package and never open the prose; the snippet gate
 * compiles fenced `ts` blocks and skips `bash`. So the install line is the one published
 * statement about a package with no derivation behind it but this one, and a hand-kept list
 * drifts.
 *
 * The expected set is TRANSITIVE, because what a consumer's `node_modules` ends up holding is
 * transitive: npm installs a required peer unasked, and then that peer's required peers, so
 * `npm install @mountaya/studio-react` lands every package its peers name. A README naming one
 * of them is accurate about the command and wrong about the outcome, and the outcome is what a
 * consumer discovers later: in a lockfile diff, in a bundle report, or in an `ERESOLVE` they have no
 * context for.
 *
 * Optional peers are ALLOWED but not required. An optional peer is a real judgement a README
 * gets to make: `@mountaya/elements` names `@mountaya/client` on its line because a map with
 * no credential draws nothing, and no manifest can say that. What a README may not do is omit
 * something npm will install regardless, or name something npm will not.
 */

const ROOT = join(import.meta.dirname, "..", "..", "..");

/** Every workspace package, by published name. */
const PACKAGES = new Map(
  readdirSync(join(ROOT, "packages")).map((directory) => {
    const manifest = JSON.parse(
      readFileSync(join(ROOT, "packages", directory, "package.json"), "utf8"),
    );

    return [manifest.name, { directory, manifest }];
  }),
);

/** A peer this package declares, split by whether npm will install it unasked. */
const peersOf = (manifest) => {
  const optional = new Set(
    Object.entries(manifest.peerDependenciesMeta ?? {})
      .filter(([, meta]) => meta?.optional === true)
      .map(([name]) => name),
  );
  const names = Object.keys(manifest.peerDependencies ?? {});

  return {
    optional: names.filter((name) => optional.has(name)),
    required: names.filter((name) => !optional.has(name)),
  };
};

/**
 * Everything an `npm install <name>` actually lands, and everything it may mention.
 *
 * The walk follows required peers into the workspace and stops at the edge: a third party's
 * own peers are npm's business and not a fact this repository can assert. An optional peer
 * contributes nothing transitively either: it is not installed, so its peers are not reached.
 */
const closureOf = (name) => {
  const required = new Set([name]);
  const optional = new Set();
  const queue = [name];

  while (queue.length > 0) {
    const current = queue.shift();
    const entry = PACKAGES.get(current ?? "");

    if (entry === undefined) {
      continue;
    }

    const peers = peersOf(entry.manifest);
    for (const peer of peers.optional) {
      optional.add(peer);
    }

    for (const peer of peers.required) {
      if (!required.has(peer)) {
        required.add(peer);
        queue.push(peer);
      }
    }
  }

  return { optional, required };
};

test.each([...PACKAGES.keys()].sort())("%s's install line names what npm will install", (name) => {
  const entry = PACKAGES.get(name);
  const readme = readFileSync(join(ROOT, "packages", entry?.directory ?? "", "README.md"), "utf8");
  // The first fenced shell block holding an `npm install`, the one a reader runs, read by the rule
  // the consumer-install matrix types it by. A word that names a version (`maplibre-gl@6.14.0`, the
  // renderer at the release the elements' worker is built from) is the package it names, and
  // `scripts/release/release.mjs` holds the version.
  const listed = installLine(readme)?.map(packageNamedBy);

  // A README with no install block at all passes every set comparison below vacuously, which
  // is the one way this gate could stop being about anything.
  expect(listed, `${name}'s README has no fenced npm install block`).toBeDefined();

  const { optional, required } = closureOf(name);
  const named = new Set(listed);

  const missing = [...required].filter((peer) => !named.has(peer)).sort();
  expect(
    missing,
    `${name}'s install line omits ${missing.join(", ")}, and npm installs ${
      missing.length === 1 ? "it" : "them"
    } anyway, so the README is describing a tree the consumer will not have`,
  ).toEqual([]);

  const surplus = [...named].filter((peer) => !required.has(peer) && !optional.has(peer)).sort();
  expect(
    surplus,
    `${name}'s install line names ${surplus.join(", ")}, which ${
      surplus.length === 1 ? "is" : "are"
    } neither a peer nor the package itself`,
  ).toEqual([]);
});

test("the closure is transitive, so the gate is about more than direct peers", () => {
  // A positive control for the walk, on an edge that is genuinely two hops. `terra-draw` is an
  // optional peer of `@mountaya/elements` and appears in no manifest of
  // `@mountaya/studio-react`'s, so it is reachable only by descending through the required
  // peer between them, and a closure that stopped at depth one would not find it.
  //
  // `maplibre-gl` is an optional peer of `@mountaya/elements`, so it is not transitive: a
  // required one would make `npm install @mountaya/studio` fetch ~5 MB of WebGL for a package
  // that renders nothing. The packages that do mount a canvas declare it themselves.
  expect(closureOf("@mountaya/studio-react").optional).toContain("terra-draw");
  expect(closureOf("@mountaya/studio-react").required).toContain("@mountaya/client");

  // And the other direction, which is the same rule stated as an absence: an OPTIONAL peer is
  // not installed, so it never enters the required set however deep the walk goes, and the
  // renderer is on that side of the line for everything that does not draw.
  expect(closureOf("@mountaya/studio").required).not.toContain("terra-draw");
  expect(closureOf("@mountaya/studio").required).not.toContain("maplibre-gl");
  expect(closureOf("@mountaya/studio").optional).toContain("maplibre-gl");

  // The assembled studio, which always mounts a canvas, requires it by its own declaration rather
  // than by inheritance: an optional peer one level down that nobody re-declared would be a
  // studio that builds here and fails in a consumer's tree with no renderer on disk. The React
  // elements hold it optional, since an application rendering only their `./elements` or
  // `./headless` entry draws no map, and their install line names it for one that does.
  expect(closureOf("@mountaya/elements-react").required).not.toContain("maplibre-gl");
  expect(closureOf("@mountaya/elements-react").optional).toContain("maplibre-gl");
  expect(closureOf("@mountaya/studio-react").required).toContain("maplibre-gl");
});
