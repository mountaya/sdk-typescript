import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";

/**
 * The two generators of `@mountaya/elements`, run in the mode that writes nothing.
 *
 * `scripts/build-worker.mjs --check` runs in that package's lint, which holds the worker's version
 * constant to what the script would write on the machine that runs it. `scripts/generate-glyphs.mjs
 * --check` runs here instead: it prints the glyph sets from the contract's glyph table, in the
 * `schemas` checkout beside this repository, and a package task's cache is keyed on the files
 * the task graph knows, which that checkout is not (`contract-checkout.test.mjs` says why at length). What
 * a check on one machine cannot show is that the answer is a property of the tree: a glyph table
 * ordered by the machine's own collation reads as drifted, on a tree nobody changed, wherever the
 * locale sorts another way. The check is run here under locales that do, and it answers the same
 * under each.
 *
 * The glyph generator is also run beside a contract checkout this suite plants, since what it
 * refuses, no table beside the repository and a table it cannot print, and the fact that it prints
 * the table it is given, are what no run against the real checkout reaches.
 *
 * The worker script is run whole beside a renderer this suite plants, for the same reason: the
 * installed renderer's worker bundles, so no run against it reaches a bundle that fails, and
 * the version constant must then stay the one a worker was built from.
 */

const ROOT = join(import.meta.dirname, "..", "..", "..");
const PACKAGE = join(ROOT, "packages", "elements");
const GLYPH_SCRIPT = join("scripts", "generate-glyphs.mjs");

/** The contract's elements data, in the schemas checkout beside this repository. */
const ELEMENTS = join(ROOT, "..", "schemas", "sdk", "elements");

/**
 * withoutCheckout answers whether a case has no contract checkout to read, and fails it where the
 * run is CI's: there a missing checkout is a gate that never ran, as `contract-checkout.test.mjs`
 * holds for every check that reads it.
 */
const withoutCheckout = () => {
  if (existsSync(join(ELEMENTS, "glyphs.json"))) return false;

  expect(
    process.env.CI,
    "no sibling schemas checkout, so the glyph tables are unchecked: clone it beside this repository",
  ).not.toBe("true");

  return true;
};

/** Runs one of the package's scripts in its check mode, under the locale given. */
const check = (script, locale) =>
  spawnSync(process.execPath, [join("scripts", script), "--check"], {
    cwd: PACKAGE,
    encoding: "utf8",
    env: { ...process.env, LANG: locale, LC_ALL: locale },
  });

describe("the glyph tables", () => {
  // Czech sorts `ch` after `h`, and Swedish sorts `å`, `ä` and `ö` after `z`: two collations an
  // English order does not survive, over keys that hold `check`, `chevron-*` and `help`.
  it.each(["en_US.UTF-8", "cs_CZ.UTF-8", "sv_SE.UTF-8", "C"])(
    "are the ones the contract's table prints under %s",
    (locale) => {
      if (withoutCheckout()) return;

      const result = check("generate-glyphs.mjs", locale);

      expect(result.stderr).toBe("");
      expect(result.status).toBe(0);
      expect(result.stdout).toMatch(
        /^generate-glyphs: \d+ marker \+ \d+ UI glyphs match the contract's glyph table, lucide-static@\S+\n$/,
      );
    },
  );

  it("are ordered by a collation the machine's locale really changes", () => {
    // The control of the cases above: were the two collators to agree on these keys, a check
    // that passes under both would hold nothing.
    const keys = ["hut", "check", "help", "chevron-down", "close"];
    const sorted = (locale) => [...keys].sort(new Intl.Collator(locale).compare);

    expect(sorted("en")).toEqual(["check", "chevron-down", "close", "help", "hut"]);
    expect(sorted("cs")).not.toEqual(sorted("en"));
  });
});

describe("the glyph generator beside a planted contract", () => {
  /** The version the planted renderer states, which the notice the generator writes quotes. */
  const PLANTED_VERSION = "0.0.0-planted";

  /**
   * A directory this suite writes once: a workspace root holding the script where it stands in
   * the package, a planted renderer manifest, and the package's output directories, beside which
   * each case lays the `schemas` checkout it means, or none.
   */
  let root;

  /** The planted repository, and the checkout beside it the script reads. */
  const repository = () => join(root, "repository");
  const plantedElements = () => join(root, "schemas", "sdk", "elements");

  beforeAll(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), "generate-glyphs-")));

    const write = (file, text) => {
      mkdirSync(dirname(join(repository(), file)), { recursive: true });
      writeFileSync(join(repository(), file), text);
    };

    write("package.json", JSON.stringify({ private: true, workspaces: ["packages/*"] }));
    write(
      "node_modules/maplibre-gl/package.json",
      JSON.stringify({ name: "maplibre-gl", version: PLANTED_VERSION }),
    );
    mkdirSync(join(repository(), "packages", "elements", "src", "icons", "rules"), {
      recursive: true,
    });
    cpSync(join(PACKAGE, GLYPH_SCRIPT), join(repository(), "packages", "elements", GLYPH_SCRIPT));
  });

  afterAll(() => {
    rmSync(root, { force: true, recursive: true });
  });

  /**
   * Lays the planted checkout: the real table and notice, with `change` applied to the table, or
   * no checkout at all where `table` is null.
   */
  const plant = (change = (table) => table) => {
    rmSync(join(root, "schemas"), { force: true, recursive: true });
    if (change === null) return;

    mkdirSync(plantedElements(), { recursive: true });
    cpSync(join(ELEMENTS, "NOTICE"), join(plantedElements(), "NOTICE"));
    const table = JSON.parse(readFileSync(join(ELEMENTS, "glyphs.json"), "utf8"));
    writeFileSync(join(plantedElements(), "glyphs.json"), JSON.stringify(change(table)));
  };

  /** Runs the planted script, writing its files, or in its check mode. */
  const run = (...args) =>
    spawnSync(process.execPath, [GLYPH_SCRIPT, ...args], {
      cwd: join(repository(), "packages", "elements"),
      encoding: "utf8",
    });

  /** A file the planted script wrote, by its path from the package's root. */
  const written = (file) => readFileSync(join(repository(), "packages", "elements", file), "utf8");

  it("is refused where no table stands beside the repository, naming where it looked", () => {
    plant(null);
    const refused = run("--check");

    expect(refused.status).toBe(1);
    expect(refused.stdout).toBe("");
    expect(refused.stderr).toBe(
      `generate-glyphs: ${join(root, "schemas", "sdk", "elements", "glyphs.json")} is not there.\n` +
        "Check mountaya/schemas out beside this repository: the glyph sets are printed from it.\n",
    );
  });

  it("is refused where the table holds a set it cannot print", () => {
    if (withoutCheckout()) return;

    plant((table) => ({ ...table, marker: { ...table.marker, paint: "spray" } }));
    const refused = run("--check");

    expect(refused.status).toBe(1);
    expect(refused.stderr.split("\n")[0]).toBe(
      `generate-glyphs: ${join(plantedElements(), "glyphs.json")} holds no marker set this script can print.`,
    );
  });

  it("prints the table it is given, and nothing an installed icon set holds", () => {
    if (withoutCheckout()) return;

    // The real table prints the committed modules, byte for byte.
    plant();
    expect(run().status).toBe(0);
    for (const file of [
      "src/icons/rules/lucideMarkers.gen.ts",
      "src/icons/rules/lucideUi.gen.ts",
    ]) {
      expect(written(file), file).toBe(readFileSync(join(PACKAGE, file), "utf8"));
    }

    // A drawing moved in the table moves in the module, and the check then says it drifted.
    const moved = '<path d="M1 1h22" />';
    plant((table) => ({
      ...table,
      marker: {
        ...table.marker,
        glyphs: table.marker.glyphs.map((glyph) =>
          glyph.name === "hut" ? { ...glyph, markup: moved } : glyph,
        ),
      },
    }));
    expect(run("--check").stderr).toMatch(
      /^generate-glyphs: drifted: src\/icons\/rules\/lucideMarkers\.gen\.ts\n/,
    );
    expect(run().status).toBe(0);
    expect(written("src/icons/rules/lucideMarkers.gen.ts")).toContain(
      `  hut: ${JSON.stringify(moved)},`,
    );
  });

  it("writes the licences the contract's notice carries, verbatim", () => {
    if (withoutCheckout()) return;

    plant();
    expect(run().status).toBe(0);

    const notice = readFileSync(join(ELEMENTS, "NOTICE"), "utf8");
    const licence = notice.slice(notice.indexOf("ISC License"));

    expect(licence).toContain("The MIT License");
    expect(written("THIRD-PARTY-NOTICES.txt").endsWith(licence)).toBe(true);
    expect(written("THIRD-PARTY-NOTICES.txt")).toContain(`maplibre-gl (v${PLANTED_VERSION})`);
  });
});

/**
 * unnamedIn lists the generated modules a notice does not name, each by its path from the
 * package's root.
 *
 * A module is the generator's when its header names the script: the header is the script's own
 * text, so a table the script starts to write is read here on the day it is written.
 */
const unnamedIn = (notice, generated) => generated.filter((file) => !notice.includes(file));

/** Every `*.gen.ts` under a directory whose text names the glyph generator as its writer. */
// The modules of Lucide's path data the glyph generator writes. The generator also prints
// Mountaya's own drawings, the watermark among them, which are no third party's and need no notice.
const glyphModulesUnder = (directory) =>
  readdirSync(directory, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".gen.ts"))
    .map((entry) => join(entry.parentPath, entry.name))
    .filter((file) => {
      const text = readFileSync(file, "utf8");

      return text.includes("scripts/generate-glyphs.mjs") && text.includes("lucide-static@");
    })
    .map((file) => relative(PACKAGE, file).split("\\").join("/"))
    .sort();

describe("the notice the glyph generator writes", () => {
  const notice = readFileSync(join(PACKAGE, "THIRD-PARTY-NOTICES.txt"), "utf8");
  const generated = glyphModulesUnder(join(PACKAGE, "src"));

  it("finds the modules the generator writes", () => {
    // The control of the walk: a walk that found none would hold the notice to nothing.
    expect(generated).toEqual([
      "src/icons/rules/lucideMarkers.gen.ts",
      "src/icons/rules/lucideUi.gen.ts",
    ]);
  });

  it("reads a module a notice does not name, and none where it names each", () => {
    expect(unnamedIn("derived from Lucide", generated)).toEqual(generated);
    expect(unnamedIn(`the glyph sets in ${generated.join(" and ")}`, generated)).toEqual([]);
  });

  it("names every module of Lucide's path data the package publishes", () => {
    expect(
      unnamedIn(notice, generated),
      "THIRD-PARTY-NOTICES.txt attributes path data to Lucide by the module that holds it",
    ).toEqual([]);
  });

  it("says what the composed stylesheet holds as the script that composes it writes it", () => {
    // `scripts/pack/compose-styles.mjs` removes every comment of MapLibre's sheet, so the notice
    // says so and never calls the sheet verbatim.
    expect(notice).toContain("MapLibre GL JS's stylesheet with its comments removed,");
    expect(notice).not.toContain("verbatim");
  });
});

describe("the worker's version constant", () => {
  it("is the installed renderer's version, and the check says which", () => {
    const result = check("build-worker.mjs", "en_US.UTF-8");
    const { version } = JSON.parse(
      readFileSync(join(ROOT, "node_modules", "maplibre-gl", "package.json"), "utf8"),
    );

    expect(result.stderr).toBe("");
    expect(result.status).toBe(0);
    expect(result.stdout).toBe(`build-worker: version constant matches maplibre-gl@${version}\n`);
  });
});

describe("a worker the script could not bundle", () => {
  const WORKER_SCRIPT = join("scripts", "build-worker.mjs");
  const WORKER_ENTRY = join("node_modules", "maplibre-gl", "dist", "maplibre-gl-worker.mjs");
  const WORKER_SIBLING = join("node_modules", "maplibre-gl", "dist", "maplibre-gl-shared.mjs");
  const VERSION_MODULE = join("src", "compose", "rules", "maplibreWorkerVersion.gen.ts");

  /** The version the planted renderer states, which a finished run writes into the constant. */
  const BUNDLED_VERSION = "0.0.0-planted";

  /** The constant as the tree holds it before a run: the version the last worker was built from. */
  const COMMITTED = 'export const MAPLIBRE_WORKER_VERSION = "0.0.0-committed";\n';

  /**
   * A directory this suite writes once: the script itself, beside a renderer whose worker each
   * case plants. The script resolves the renderer and its bundler from where it stands, so the
   * copy bundles the planted worker with the installed esbuild and writes inside this directory
   * alone.
   */
  let root;

  const write = (file, text) => {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), text);
  };

  /** Plants a worker entry, puts the constant back, and runs the script as a build does. */
  const buildWith = (worker) => {
    write(WORKER_ENTRY, worker);
    write(VERSION_MODULE, COMMITTED);

    return spawnSync(process.execPath, [WORKER_SCRIPT], { cwd: root, encoding: "utf8" });
  };

  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), "build-worker-"));

    mkdirSync(join(root, "scripts"));
    cpSync(join(PACKAGE, WORKER_SCRIPT), join(root, WORKER_SCRIPT));
    write(
      "node_modules/maplibre-gl/package.json",
      JSON.stringify({ name: "maplibre-gl", version: BUNDLED_VERSION }),
    );
    write(WORKER_SIBLING, "export const shared = 1;\n");
    symlinkSync(
      join(ROOT, "node_modules", "esbuild"),
      join(root, "node_modules", "esbuild"),
      "dir",
    );
  });

  afterAll(() => {
    rmSync(root, { force: true, recursive: true });
  });

  it("leaves the version constant as committed when the bundle fails", () => {
    // A sibling nothing resolves is the failure a renderer's release brings: the bundler stops,
    // and no worker is written.
    const failed = buildWith('import { absent } from "./maplibre-gl-absent.mjs";\nabsent();\n');

    expect(failed.status).not.toBe(0);
    expect(failed.stderr).toContain("maplibre-gl-absent.mjs");
    expect(readFileSync(join(root, VERSION_MODULE), "utf8")).toBe(COMMITTED);
  });

  it("leaves it as committed when the bundle it wrote is refused", () => {
    // The script refuses a worker that still names a relative sibling, which it reads off the
    // text it wrote: a string that holds the words is enough to drive the refusal.
    const refused = buildWith("self.onmessage = () => 'import \"./maplibre-gl-shared.mjs\"';\n");

    expect(refused.status).not.toBe(0);
    expect(refused.stderr).toContain("still imports a relative sibling");
    expect(readFileSync(join(root, VERSION_MODULE), "utf8")).toBe(COMMITTED);
  });

  it("states the version it bundled once the worker is written and read", () => {
    // The control of the cases above: a worker that bundles moves the constant, so what keeps
    // it in the other runs is the failure each one plants.
    const built = buildWith(
      'import { shared } from "./maplibre-gl-shared.mjs";\nself.onmessage = () => shared;\n',
    );

    // The bundler writes its own summary on the error stream, so the status is what is read.
    expect(built.status).toBe(0);
    expect(built.stdout).toMatch(
      new RegExp(
        `^build-worker: dist/maplibre-worker\\.mjs \\(\\S+ kB\\) from maplibre-gl@${BUNDLED_VERSION}\\n$`,
      ),
    );
    expect(readFileSync(join(root, VERSION_MODULE), "utf8")).toContain(
      `export const MAPLIBRE_WORKER_VERSION = "${BUNDLED_VERSION}";`,
    );
    expect(readFileSync(join(root, "dist", "maplibre-worker.mjs"), "utf8")).not.toContain(
      "maplibre-gl-shared",
    );
  });
});
