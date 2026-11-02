import { spawnSync } from "node:child_process";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

/**
 * The two generators of `@mountaya/elements`, run in the mode that writes nothing.
 *
 * `scripts/generate-glyphs.mjs --check` and `scripts/build-worker.mjs --check` run in that
 * package's lint, which holds the committed files to what the scripts would write on the
 * machine that runs it. What a lint on one machine cannot show is that the answer is a property
 * of the tree: a glyph table ordered by the machine's own collation reads as drifted, on a tree
 * nobody changed, wherever the locale sorts another way. The check is run here under locales
 * that do, and it answers the same under each.
 *
 * The glyph generator is also run beside an icon set this suite plants, since the refusal it
 * gives for a glyph the installed set lacks is one no run against the installed set reaches.
 *
 * The worker script is run whole beside a renderer this suite plants, for the same reason: the
 * installed renderer's worker bundles, so no run against it reaches a bundle that fails, and
 * the version constant must then stay the one a worker was built from.
 */

const ROOT = join(import.meta.dirname, "..");
const PACKAGE = join(ROOT, "packages", "elements");
const GLYPH_SCRIPT = join("scripts", "generate-glyphs.mjs");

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
    "are the committed ones under %s",
    (locale) => {
      const result = check("generate-glyphs.mjs", locale);

      expect(result.stderr).toBe("");
      expect(result.status).toBe(0);
      expect(result.stdout).toMatch(
        /^generate-glyphs: \d+ marker \+ \d+ UI glyphs match lucide-static@\S+\n$/,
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

describe("a glyph the installed icon set lacks", () => {
  /** The version the planted icon set states, which the refusal quotes. */
  const PLANTED_VERSION = "0.0.0-planted";

  /**
   * A directory this suite writes once: the script itself, beside a copy of the installed icon
   * set under a version of its own. The script resolves its icon set from where it stands, so
   * the copy reads the planted one, and its check mode writes nothing anywhere.
   */
  let root;

  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), "generate-glyphs-"));

    const write = (file, text) => {
      mkdirSync(dirname(join(root, file)), { recursive: true });
      writeFileSync(join(root, file), text);
    };

    mkdirSync(join(root, "scripts"));
    cpSync(join(PACKAGE, GLYPH_SCRIPT), join(root, GLYPH_SCRIPT));
    cpSync(
      join(ROOT, "node_modules", "lucide-static", "icons"),
      join(root, "node_modules", "lucide-static", "icons"),
      { recursive: true },
    );
    write(
      "node_modules/lucide-static/package.json",
      JSON.stringify({ name: "lucide-static", version: PLANTED_VERSION }),
    );
    write(
      "node_modules/maplibre-gl/package.json",
      JSON.stringify({ name: "maplibre-gl", version: PLANTED_VERSION }),
    );
  });

  afterAll(() => {
    rmSync(root, { force: true, recursive: true });
  });

  /** Runs the planted script's check with the icons named taken out of the set for the run. */
  const checkWithout = (...absent) => {
    const icons = join(root, "node_modules", "lucide-static", "icons");
    const taken = absent.map((icon) => join(icons, `${icon}.svg`));

    for (const file of taken) {
      renameSync(file, `${file}.absent`);
    }

    try {
      return spawnSync(process.execPath, [GLYPH_SCRIPT, "--check"], {
        cwd: root,
        encoding: "utf8",
      });
    } finally {
      for (const file of taken) {
        renameSync(`${file}.absent`, file);
      }
    }
  };

  it("is refused under the table that maps it, when the control table alone does", () => {
    const refused = checkWithout("search-x");

    expect(refused.status).toBe(1);
    expect(refused.stdout).toBe("");
    expect(refused.stderr).toBe(
      `lucide-static@${PLANTED_VERSION} no longer has: UI_GLYPHS.search-empty -> search-x\n` +
        "Update each mapping in this script, in the table named, to a name it does have.\n",
    );
  });

  it("is refused once under each table that maps it, the marker table first", () => {
    const refused = checkWithout("plane");

    expect(refused.status).toBe(1);
    expect(refused.stderr.split("\n")[0]).toBe(
      `lucide-static@${PLANTED_VERSION} no longer has: ` +
        "GLYPHS.airport -> plane, UI_GLYPHS.camera-mode-helicopter -> plane",
    );
  });

  it("is the one thing the planted icon set lacks", () => {
    // The control of the two cases above: with every icon in place the planted run gets past
    // the refusal and reports the files this directory does not hold, so what refuses the
    // other two runs is the icon each takes away.
    const whole = checkWithout();

    expect(whole.status).toBe(1);
    expect(whole.stderr).toMatch(/^generate-glyphs: drifted: /);
    expect(whole.stderr).not.toContain("no longer has");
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
const glyphModulesUnder = (directory) =>
  readdirSync(directory, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".gen.ts"))
    .map((entry) => join(entry.parentPath, entry.name))
    .filter((file) => readFileSync(file, "utf8").includes("scripts/generate-glyphs.mjs"))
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
    // `scripts/compose-styles.mjs` removes every comment of MapLibre's sheet, so the notice says
    // so and never calls the sheet verbatim.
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
