import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

import { expect, test } from "vite-plus/test";

import { EXAMPLES_LICENCE } from "../../lib/licenceFiles.mjs";

/**
 * What each example's MANIFEST claims, held as a rule rather than read as a coincidence.
 *
 * An example in this repository is a gate, not a demo: `build:examples` compiles it against the
 * packages, with a real bundler where the example has one and with `tsc` where it runs on
 * `node`, which is the only thing in the toolchain that proves a consumer can build an
 * application out of them. For some of them the manifest is itself a claim.
 *
 * `elements-video` exists because `VideoFlightEngine` is in `@mountaya/elements`: the
 * orchestration between a camera plan and a map belongs beside the map rather than inside a
 * studio tool handler, or a consumer who wants a fly-through over their own GeoJSON has to
 * install a studio, mount a tool bus and open a wizard to get one. The proof is this example's
 * dependency list — it does not name a studio, and it builds anyway.
 *
 * `elements-react-map` makes the same claim one layer up: a map with its controls and an
 * itinerary on it, built over the client's React binding, with no studio package in its tree.
 *
 * `studio-node` makes the opposite one. It dispatches the studio's tool bus from `node`, with no
 * bundler in front of it, and its manifest names no React, no React binding and no renderer, so
 * the program's exit code is the proof that the rules need none of them.
 *
 * A build alone would not hold it. Adding `@mountaya/studio` to that manifest would keep building
 * forever, and the regression would be a dependency line nobody reads in a diff. So the absence is
 * asserted, from the manifest, by name.
 */

const ROOT = join(import.meta.dirname, "..", "..", "..");
const EXAMPLES = join(ROOT, "examples");

/**
 * The packages each example must NOT depend on, and what its absence proves.
 *
 * An example with no entry here is unconstrained, which is right for `studio-vite`: it mounts the
 * studio, so every package in the family is legitimately in its tree.
 */
const FORBIDDEN = {
  "elements-react-map": {
    packages: ["@mountaya/studio", "@mountaya/studio-react"],
    proves:
      "a map with its controls and an itinerary on it needs no studio: the elements draw what a " +
      "client reads, and a manifest naming a studio package would leave that claim unproven",
  },
  "elements-video": {
    packages: [
      "@mountaya/studio",
      "@mountaya/studio-react",
      "@mountaya/elements-react",
      "react",
      "terra-draw",
      "terra-draw-maplibre-gl-adapter",
      "@maplibre/maplibre-gl-directions",
    ],
    proves:
      "a fly-through needs no studio, no design system, no framework and no drawing library: " +
      "the flight engine is framework-free and the view client holds no edit engine, and a " +
      "manifest naming React or a drawing library would leave that claim unproven",
  },
  "studio-node": {
    packages: [
      "@mountaya/client-react",
      "@mountaya/elements-react",
      "@mountaya/studio-react",
      "maplibre-gl",
      "react",
      "react-dom",
    ],
    proves:
      "the studio's tool bus runs in a Node process with no framework and no renderer: a " +
      "manifest naming React, a React binding or MapLibre would let the program lean on one, " +
      "and its exit code would stop saying that the rules need neither",
  },
};

/** Every example on disk, with its manifest. */
const examples = () =>
  readdirSync(EXAMPLES)
    .map((name) => ({ dir: join(EXAMPLES, name), name }))
    .filter(({ dir }) => statSync(dir).isDirectory())
    .map(({ dir, name }) => ({
      manifest: JSON.parse(readFileSync(join(dir, "package.json"), "utf8")),
      name,
    }));

test("every example whose manifest is a boundary claim keeps it", () => {
  const found = examples();

  // The walk's control: an empty list of examples would satisfy every rule below.
  expect(found.length).toBeGreaterThan(1);

  const violations = [];
  for (const { manifest, name } of found) {
    const rule = FORBIDDEN[name];
    if (rule === undefined) {
      continue;
    }

    const declared = new Set([
      ...Object.keys(manifest.dependencies ?? {}),
      ...Object.keys(manifest.devDependencies ?? {}),
      ...Object.keys(manifest.peerDependencies ?? {}),
    ]);

    // The control for THIS example, and it matters: a manifest read that resolved to nothing would
    // satisfy the absence perfectly.
    expect(
      declared.size,
      `${name} declares no dependencies — is the manifest being read?`,
    ).toBeGreaterThan(2);

    for (const forbidden of rule.packages) {
      if (declared.has(forbidden)) {
        violations.push(`${name} depends on ${forbidden} — ${rule.proves}`);
      }
    }
  }

  expect(violations).toEqual([]);
});

test("every example a rule names still exists", () => {
  // Otherwise a renamed or deleted example leaves a rule guarding nothing, and the claim it was
  // written for goes unchecked with the suite still green.
  const names = new Set(examples().map(({ name }) => name));

  for (const name of Object.keys(FORBIDDEN)) {
    expect(names, `${name} is named by a boundary rule and no longer exists`).toContain(name);
  }
});

test("every example states the licence a consumer copies it under", () => {
  // An example is code a consumer copies into their own application, so it is licensed apart
  // from the packages it builds against: MIT, under the text at the root of `examples/`. A
  // licence checker run over a copied example reads the manifest's field, and a manifest without
  // one reads as no licence at all.
  const found = examples();

  // The walk's control: an empty list of examples would satisfy the rule below.
  expect(found.length).toBeGreaterThan(1);
  expect(existsSync(join(ROOT, EXAMPLES_LICENCE.file)), EXAMPLES_LICENCE.file).toBe(true);
  expect(
    found
      .filter(({ manifest }) => manifest.license !== EXAMPLES_LICENCE.field)
      .map(({ name }) => name),
    `examples whose manifest does not read "license": "${EXAMPLES_LICENCE.field}"`,
  ).toEqual([]);
});

/** Every TypeScript module under one directory, its path from the repository's root beside it. */
const modulesUnder = (dir) =>
  readdirSync(dir, { recursive: true })
    .filter((path) => /\.tsx?$/.test(path))
    .map((path) => ({
      path: relative(ROOT, join(dir, path)),
      text: readFileSync(join(dir, path), "utf8"),
    }));

/**
 * Whether a module of an example runs in a browser: every module of a Vite application's `src`,
 * and a Next application's module that opens with `"use client"`. A Next module without it runs on
 * the server, where a secret key may stand.
 */
const runsInBrowser = (manifest, text) =>
  "vite" in (manifest.devDependencies ?? {}) ||
  ("next" in (manifest.dependencies ?? {}) && /^\s*["']use client["']/.test(text));

/** The `@mountaya/client` specifiers a module imports from, the browser entry left out. */
const rootClientImports = (text) =>
  [...text.matchAll(/from\s+["'](@mountaya\/client(?:\/[^"']*)?)["']/g)]
    .map(([, specifier]) => specifier)
    .filter((specifier) => specifier === "@mountaya/client");

test("a browser example imports @mountaya/client through ./browser alone", () => {
  // `@mountaya/client/browser` publishes the same client with no secret-key credential, so a
  // browser bundle cannot reach one through it, and an example is the code a reader copies.
  // `vite.config.ts` is outside `src` and runs in the dev server, where the secret key mints.
  const browserModules = examples().flatMap(({ manifest, name }) =>
    modulesUnder(join(EXAMPLES, name, "src")).filter(({ text }) => runsInBrowser(manifest, text)),
  );

  // The walk's control: no browser module found would satisfy the rule perfectly.
  expect(browserModules.length).toBeGreaterThan(1);

  expect(
    browserModules.filter(({ text }) => rootClientImports(text).length > 0).map(({ path }) => path),
  ).toEqual([]);
});
