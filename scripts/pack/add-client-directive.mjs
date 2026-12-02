#!/usr/bin/env node
//
// Marks every built JavaScript chunk as client code, except the chunks listed as directive-free,
// and proves it did.
//
// The React packages are client code: hooks, providers and components, the rendering ones
// reaching a WebGL renderer. So a React Server Components application has to be told, or the
// bundler reports the violation against the CONSUMER's file, naming a component they did not
// write. The only fix available to them is then a wrapper module re-exporting ours behind their
// own directive, written once per application for a fact we already know.
//
// **Why this is a build step and not a `banner` in tsup.** tsup's `treeshake` runs the esbuild
// output back through Rollup, and Rollup drops module-level directives by design; it says so:
// *"Module level directives cause errors when bundled, 'use client' was ignored"*. So a banner,
// or a directive written at the top of the source entry, is emitted and then silently removed,
// which is worse than not having one: the config reads as if the artifact were marked. The
// directive has to be applied after that pass, and this is the only place after it.
//
// **Why a chunk can be left unmarked.** The directive costs something where a module holds no
// React. A Server Component importing a `"use client"` module receives a reference to each export
// in place of the value, so a pure function published there cannot be called on the server, and a
// query-key builder a server prefetches with is exactly such a function. `DIRECTIVE_FREE` names
// the chunks an entry like that is built into. Each one must reach no marked chunk, because
// importing one would hand the server client references all the same, and the build checks it.
//
// **The sourcemap moves with it.** A prepended line shifts every mapping down one, and a
// `mappings` field is a `;`-separated list of lines, so one leading `;` inserts the empty line
// this adds and every subsequent mapping lands where it did before. Without that, a stack frame
// from a published build points one line off for the life of the release.
//
// Idempotent: a file that already carries the directive is left exactly as it is, so a re-run, a
// watch rebuild, or a `build` invoked twice adds nothing and shifts no map.
//
// Usage: node scripts/pack/add-client-directive.mjs   (run from `build`, after the bundler)

import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";

import { isDirectRun } from "../lib/directRun.mjs";

const DIRECTIVE = '"use client";';

const DIST = "dist";

/**
 * The chunks left without the directive, keyed `"<package> <path from the package root>"` and
 * valued by the sentence saying why.
 *
 * A chunk belongs here when its entry holds no React and publishes something a server calls. A
 * key naming a chunk its package's build does not emit, or a package whose build does not run
 * this script, fails as stale, so the list describes only files that exist.
 */
export const DIRECTIVE_FREE = {
  "@mountaya/client-react dist/query.cjs":
    "The `./query` entry for `require`: the query keys and read options a Server Component " +
    "prefetches with, which it cannot call through a client reference.",
  "@mountaya/client-react dist/query.js":
    "The `./query` entry for `import`: the query keys and read options a Server Component " +
    "prefetches with, which it cannot call through a client reference.",
};

const die = (message) => {
  console.error(`add-client-directive: ${message}`);
  process.exit(1);
};

/** Every emitted JavaScript chunk, entries and shared chunks alike. */
const chunks = (dir) =>
  readdirSync(dir).flatMap((entry) => {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      return chunks(full);
    }

    return /\.(js|cjs)$/.test(entry) ? [full] : [];
  });

/**
 * directivesOf reads the file the way a bundler does: a directive prologue is the string-literal
 * statements before any other statement, so a leading comment or blank line is fine and a
 * leading `import` ends it. A CommonJS chunk opens with `"use strict"`, so the directive is looked
 * for in the whole prologue rather than in its first statement alone.
 */
export const directivesOf = (code) => {
  const directives = [];
  let rest = code;

  for (;;) {
    rest = rest.replace(/^(?:\s*(?:\/\/[^\n]*|\/\*[\s\S]*?\*\/))*\s*/, "");

    const statement = /^(["'])([^"'\\\n]*)\1[ \t]*;?/.exec(rest);
    if (statement === null) {
      return directives;
    }

    directives.push(statement[2]);
    rest = rest.slice(statement[0].length);
  }
};

/** Whether a chunk's directive prologue holds `"use client"`. */
export const carriesDirective = (code) => directivesOf(code).includes("use client");

/** A chunk's path from the package root, the way a `DIRECTIVE_FREE` key spells it. */
const keyPath = (file) => relative(process.cwd(), file).split(sep).join("/");

/**
 * The emitted chunks a chunk loads by a relative specifier: an `import … from`, an `import` for its
 * side effects alone (`import "./chunk.js"`, the form a bundler emits for a chunk it only runs), an
 * `export … from`, an `import()` or a `require()`.
 *
 * Read with a pattern rather than a parser, so a specifier quoted in a comment matches too. Only a
 * match that resolves to a chunk this build emitted is kept, which is what makes that harmless.
 */
export const loadedChunks = (file, emitted) =>
  [
    ...readFileSync(file, "utf8").matchAll(
      /(?:\bfrom\s*|\bimport\s*(?:\(\s*)?|\brequire\s*\(\s*)(["'])(\.{1,2}\/[^"'\n]+)\1/g,
    ),
  ]
    .map((match) => join(dirname(file), match[2]))
    .filter((target) => emitted.has(target));

/**
 * staleKeysOf lists the keys of a directive-free table that describe no file: one naming a
 * package whose build does not run this script, whichever package is being built, and one of
 * the package being built naming a chunk its build did not emit.
 *
 * `chunkPaths` are the emitted chunks from the package root, as a key spells them.
 */
export const staleKeysOf = ({ chunkPaths, directiveFree, markedPackages, packageName }) => [
  ...Object.keys(directiveFree).filter(
    (key) => !markedPackages.has(key.slice(0, key.lastIndexOf(" "))),
  ),
  ...Object.keys(directiveFree)
    .filter((key) => key.startsWith(`${packageName} `))
    .map((key) => key.slice(packageName.length + 1))
    .filter((path) => !chunkPaths.includes(path))
    .map((path) => `${packageName} ${path}`),
];

/** Marks the chunks of the package this was run from, and checks what it left on disk. */
const main = () => {
  // The package whose build is running, which is the directory npm ran this from.
  const packageName = JSON.parse(readFileSync("package.json", "utf8")).name;

  // Every package whose build runs this script, read from the workspace, so a key naming any
  // other package fails rather than waiting for a build that never reads it.
  const markedPackages = new Set(
    readdirSync(join(import.meta.dirname, "..", "..", "packages"))
      .map((name) => join(import.meta.dirname, "..", "..", "packages", name, "package.json"))
      .filter(existsSync)
      .map((path) => JSON.parse(readFileSync(path, "utf8")))
      .filter((manifest) => manifest.scripts?.build?.includes("add-client-directive.mjs") === true)
      .map((manifest) => manifest.name),
  );

  let dist;
  try {
    dist = chunks(DIST);
  } catch {
    die(`${DIST}/ does not exist. Run this after the build, from the package root.`);
  }

  // A walk that found nothing would mark nothing and report success, which is the failure this
  // script exists to make impossible.
  if (dist.length === 0) {
    die(`${DIST}/ holds no .js or .cjs chunk. Nothing was marked.`);
  }

  const emitted = new Set(dist);
  const exemptPaths = new Set(
    Object.keys(DIRECTIVE_FREE)
      .filter((key) => key.startsWith(`${packageName} `))
      .map((key) => key.slice(packageName.length + 1)),
  );

  const stale = staleKeysOf({
    chunkPaths: dist.map(keyPath),
    directiveFree: DIRECTIVE_FREE,
    markedPackages,
    packageName,
  });
  if (stale.length > 0) {
    die(
      `these DIRECTIVE_FREE keys name no chunk a build of theirs emits:\n  ${stale.join("\n  ")}\n` +
        "Delete each one, or correct it to the package and chunk it describes.",
    );
  }

  const exempt = dist.filter((file) => exemptPaths.has(keyPath(file)));
  const marked = dist.filter((file) => !exemptPaths.has(keyPath(file)));

  let markedThisRun = 0;
  for (const file of marked) {
    const code = readFileSync(file, "utf8");
    if (carriesDirective(code)) {
      continue;
    }

    writeFileSync(file, `${DIRECTIVE}\n${code}`);
    markedThisRun += 1;

    const map = `${file}.map`;
    let sourcemap;
    try {
      sourcemap = JSON.parse(readFileSync(map, "utf8"));
    } catch {
      continue;
    }

    if (typeof sourcemap.mappings === "string") {
      sourcemap.mappings = `;${sourcemap.mappings}`;
      writeFileSync(map, JSON.stringify(sourcemap));
    }
  }

  // The self-check, and the reason a separate `--check` mode would add nothing: the build asserts
  // its own output on every run, so there is no window in which `dist/` is unmarked and green.
  const missing = marked.filter((file) => !carriesDirective(readFileSync(file, "utf8")));
  if (missing.length > 0) {
    die(`these chunks still carry no ${DIRECTIVE} directive:\n  ${missing.join("\n  ")}`);
  }

  // And the exempt half. A chunk left unmarked is worth nothing to a server if it carries the
  // directive anyway, or loads a chunk that does: the server then receives client references
  // through the import. A chunk every entry shares is marked, and its name is a hash, so an entry
  // listed here is built without code splitting.
  const offenders = exempt.flatMap((file) => {
    if (carriesDirective(readFileSync(file, "utf8"))) {
      return [
        `${keyPath(file)} carries the directive; rebuild, since the bundler cleans ${DIST}/ first`,
      ];
    }

    const reached = new Set();
    const visit = (chunk) => {
      for (const target of loadedChunks(chunk, emitted)) {
        if (!reached.has(target)) {
          reached.add(target);
          visit(target);
        }
      }
    };
    visit(file);

    return [...reached]
      .filter((target) => !exemptPaths.has(keyPath(target)))
      .map((target) => `${keyPath(file)} loads ${keyPath(target)}, which carries the directive`);
  });
  if (offenders.length > 0) {
    die(
      `a directive-free chunk reaches client code:\n  ${offenders.join("\n  ")}\n` +
        "Build its entry with `splitting: false`, so it loads no chunk the root shares.",
    );
  }

  console.log(
    `add-client-directive: ${marked.length} chunk(s) carry ${DIRECTIVE.slice(0, -1)}, ` +
      `${exempt.length} exempt (${markedThisRun} marked this run)`,
  );
};

if (isDirectRun(import.meta.url)) {
  main();
}
