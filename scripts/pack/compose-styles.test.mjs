import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { afterEach, describe, expect, it, test } from "vite-plus/test";

import {
  bannerOf,
  composedSheets,
  composeSheet,
  expectedNoticeOf,
  NOTICE_FILE,
  noticeLinesOf,
  noticeOf,
  noticeWriters,
  sheetMismatchOf,
  stripComments,
  thirdPartyWorks,
  worksOf,
} from "./compose-styles.mjs";

/**
 * What `scripts/pack/compose-styles.mjs` writes, held twice: its rules against tables planted here,
 * and the script itself, run as each package's build runs it, in a workspace this suite writes.
 *
 * The second half exists because the first cannot fail for the defect this suite is written
 * over. A sheet composed from a sibling's built sheet loses the sibling's banner with every other
 * comment unless its own banner restates it, and a package then publishes MapLibre's rules with
 * no word of whose they are. That is a property of the file a build leaves on disk, and only a
 * run of the script reads it.
 */

const SCRIPT = join(import.meta.dirname, "compose-styles.mjs");

/** One input of each kind, as the script's table spells them. */
const dependencyInput = (specifier, layer) =>
  layer === undefined
    ? { kind: "dependency", specifier }
    : { kind: "dependency", specifier, layer };
const ownInput = (relative) => ({ kind: "own", relative });
const builtInput = (packageName, sheet = "styles.css") => ({ kind: "built", packageName, sheet });

/**
 * A table shaped as the script's own: a renderer's sheet, a sibling over it, a third over that
 * sibling, which reaches the renderer through it.
 */
const plantedSheets = {
  "@planted/base": {
    "styles.css": { inputs: [dependencyInput("planted-renderer/dist/renderer.css")] },
  },
  "@planted/over": {
    "styles.css": { inputs: [builtInput("@planted/base"), ownInput("styles.css")] },
  },
  "@planted/whole": {
    "kit.css": {
      inputs: [
        dependencyInput("@planted-kit/core/styles.css", "kit"),
        dependencyInput("@planted-kit/dates/styles.css", "kit"),
      ],
    },
    "styles.css": {
      inputs: [builtInput("@planted/over"), ownInput("styles.css")],
    },
  },
  "@planted/plain": {
    "styles.css": { inputs: [ownInput("styles.css")] },
  },
  // One sheet holding a layered project first and the unlayered family after it, as the
  // studio's one sheet holds Mantine's rules and then the renderer's and its own.
  "@planted/layered": {
    "styles.css": {
      inputs: [
        dependencyInput("@planted-kit/core/styles.css", "kit"),
        dependencyInput("@planted-kit/dates/styles.css", "kit"),
        builtInput("@planted/base"),
        ownInput("styles.css"),
      ],
    },
  },
};

const plantedWorks = {
  renderer: {
    title: "Planted Renderer",
    licence: "BSD-3-Clause",
    licenceFile: "LICENSE.txt",
    packages: ["planted-renderer"],
  },
  kit: {
    title: "Planted Kit",
    licence: "MIT",
    licenceFile: "LICENSE",
    packages: ["@planted-kit/core", "@planted-kit/dates"],
  },
};

/**
 * One project reached through two workspace packages, each naming another installed package of
 * it: the sibling takes the kit's core sheet, and the package over it takes the kit's dates.
 */
const splitKitSheets = {
  "@planted/base": {
    "styles.css": { inputs: [dependencyInput("@planted-kit/core/styles.css")] },
  },
  "@planted/over": {
    "styles.css": {
      inputs: [builtInput("@planted/base"), dependencyInput("@planted-kit/dates/styles.css")],
    },
  },
};

describe("which projects a composed sheet holds", () => {
  it("holds the project whose sheet it takes", () => {
    expect(
      worksOf(plantedSheets, "@planted/base", "styles.css", plantedWorks).map(
        ({ id, packages, from }) => ({ id, packages, from }),
      ),
    ).toEqual([
      {
        id: "renderer",
        packages: ["planted-renderer"],
        from: { "planted-renderer": "@planted/base" },
      },
    ]);
  });

  it("holds what a sibling's built sheet holds, which its own entry never names", () => {
    const held = worksOf(plantedSheets, "@planted/over", "styles.css", plantedWorks);

    expect(held.map(({ id }) => id)).toEqual(["renderer"]);
    // The directory the project is resolved from is the sibling's, where it is installed for.
    expect(held[0].from).toEqual({ "planted-renderer": "@planted/base" });
  });

  it("records for each installed package the workspace package whose entry names it", () => {
    expect(
      worksOf(splitKitSheets, "@planted/over", "styles.css", plantedWorks).map(
        ({ id, packages, from }) => ({ id, packages, from }),
      ),
    ).toEqual([
      {
        id: "kit",
        packages: ["@planted-kit/core", "@planted-kit/dates"],
        from: { "@planted-kit/core": "@planted/base", "@planted-kit/dates": "@planted/over" },
      },
    ]);
  });

  it("keeps the first workspace package that names an installed package two of them read", () => {
    const twice = {
      "@planted/base": splitKitSheets["@planted/base"],
      "@planted/over": {
        "styles.css": {
          inputs: [builtInput("@planted/base"), dependencyInput("@planted-kit/core/extra.css")],
        },
      },
    };

    expect(worksOf(twice, "@planted/over", "styles.css", plantedWorks)[0].from).toEqual({
      "@planted-kit/core": "@planted/base",
    });
  });

  it("holds what a sibling holds through its own sibling", () => {
    expect(
      worksOf(plantedSheets, "@planted/whole", "styles.css", plantedWorks).map(({ id }) => id),
    ).toEqual(["renderer"]);
  });

  it("lists every package of one project a sheet reads, in the order it reads them", () => {
    expect(worksOf(plantedSheets, "@planted/whole", "kit.css", plantedWorks)[0].packages).toEqual([
      "@planted-kit/core",
      "@planted-kit/dates",
    ]);
  });

  it("holds nothing for a sheet of this repository's rules alone", () => {
    expect(worksOf(plantedSheets, "@planted/plain", "styles.css", plantedWorks)).toEqual([]);
  });

  it("refuses an installed sheet whose project states no licence, by its specifier", () => {
    const unknown = {
      "@planted/base": { "styles.css": { inputs: [dependencyInput("@unstated/kit/styles.css")] } },
    };

    expect(() => worksOf(unknown, "@planted/base", "styles.css", plantedWorks)).toThrow(
      /@unstated\/kit\/styles\.css.*states no licence for @unstated\/kit/,
    );
  });

  it("refuses one project's sheets in two cascade layers, by the sheet that moves it", () => {
    const split = {
      "@planted/base": {
        "styles.css": {
          inputs: [
            dependencyInput("@planted-kit/core/styles.css", "kit"),
            dependencyInput("@planted-kit/dates/styles.css"),
          ],
        },
      },
    };

    expect(() => worksOf(split, "@planted/base", "styles.css", plantedWorks)).toThrow(
      "@planted/base's styles.css takes @planted-kit/dates/styles.css unlayered, and Planted Kit's other rules in the cascade layer `kit`.",
    );
  });

  it("refuses a sheet it reaches twice, by both routes", () => {
    const builtTwice = {
      ...plantedSheets,
      "@planted/twice": {
        "styles.css": { inputs: [builtInput("@planted/base"), builtInput("@planted/over")] },
      },
    };
    const takenTwice = {
      "@planted/base": splitKitSheets["@planted/base"],
      "@planted/over": {
        "styles.css": {
          inputs: [builtInput("@planted/base"), dependencyInput("@planted-kit/core/styles.css")],
        },
      },
    };

    expect(() => worksOf(builtTwice, "@planted/twice", "styles.css", plantedWorks)).toThrow(
      "compose-styles: @planted/twice's styles.css reaches the built styles.css of @planted/base " +
        "twice, directly and through the built styles.css of @planted/over.",
    );
    expect(() => worksOf(takenTwice, "@planted/over", "styles.css", plantedWorks)).toThrow(
      "compose-styles: @planted/over's styles.css reaches @planted-kit/core/styles.css twice, " +
        "through the built styles.css of @planted/base and directly.",
    );
  });

  it("refuses a sibling's sheet the table does not compose, and a cycle of built sheets", () => {
    const dangling = {
      "@planted/over": { "styles.css": { inputs: [builtInput("@planted/gone")] } },
    };
    const cycle = {
      "@planted/a": { "styles.css": { inputs: [builtInput("@planted/b")] } },
      "@planted/b": { "styles.css": { inputs: [builtInput("@planted/a")] } },
    };

    expect(() => worksOf(dangling, "@planted/over", "styles.css", plantedWorks)).toThrow(
      "@planted/gone composes no styles.css",
    );
    expect(() => worksOf(cycle, "@planted/a", "styles.css", plantedWorks)).toThrow(
      "@planted/a styles.css -> @planted/b styles.css -> @planted/a styles.css is a cycle",
    );
  });
});

describe("the banner of a composed sheet", () => {
  it("names each project, its licence and the notice file, for a sheet that holds one", () => {
    expect(noticeLinesOf(plantedSheets, "@planted/over", "styles.css", plantedWorks)).toEqual([
      "Contains the stylesheet of planted-renderer.",
      "Planted Renderer is BSD-3-Clause licensed.",
      `${NOTICE_FILE}, at the root of this package, reproduces its notice.`,
    ]);
  });

  it("names the layer a layered sheet wraps its inputs in, and every package of the project", () => {
    expect(noticeLinesOf(plantedSheets, "@planted/whole", "kit.css", plantedWorks)).toEqual([
      "Contains the stylesheets of @planted-kit/core and @planted-kit/dates, wrapped in the cascade layer `kit`.",
      "Planted Kit is MIT licensed.",
      `${NOTICE_FILE}, at the root of this package, reproduces its notice.`,
    ]);
  });

  it("gives each project its own sentence, the layered one with its layer", () => {
    expect(noticeLinesOf(plantedSheets, "@planted/layered", "styles.css", plantedWorks)).toEqual([
      "Contains the stylesheets of @planted-kit/core and @planted-kit/dates, wrapped in the cascade layer `kit`.",
      "Contains the stylesheet of planted-renderer.",
      "Planted Kit is MIT licensed.",
      "Planted Renderer is BSD-3-Clause licensed.",
      `${NOTICE_FILE}, at the root of this package, reproduces each notice.`,
    ]);
  });

  it("gives no line to a sheet of this repository's rules alone", () => {
    expect(noticeLinesOf(plantedSheets, "@planted/plain", "styles.css", plantedWorks)).toEqual([]);
    expect(bannerOf(plantedSheets, "@planted/plain", "styles.css", plantedWorks)).toBe(
      [
        "/*",
        " * @planted/plain: styles.css",
        " *",
        " * GENERATED FILE. DO NOT EDIT. Produced by scripts/pack/compose-styles.mjs.",
        " */",
        "",
      ].join("\n"),
    );
  });

  it("is one comment, opened and closed once, whatever it states", () => {
    for (const [packageName, sheets] of Object.entries(plantedSheets)) {
      for (const sheetName of Object.keys(sheets)) {
        const banner = bannerOf(plantedSheets, packageName, sheetName, plantedWorks);

        expect(banner.match(/\/\*/g), `${packageName} ${sheetName}`).toHaveLength(1);
        expect(banner.match(/\*\//g), `${packageName} ${sheetName}`).toHaveLength(1);
        expect(stripComments(banner), `${packageName} ${sheetName}`).toBe("\n");
      }
    }
  });
});

describe("the script's own table", () => {
  it("states a licence for every installed sheet it composes", () => {
    // `worksOf` throws on an input no project lists, so reading every sheet is the assertion.
    const read = Object.entries(composedSheets).flatMap(([packageName, sheets]) =>
      Object.keys(sheets).map((sheetName) => worksOf(composedSheets, packageName, sheetName)),
    );

    // The control: a table read as empty would state a licence for nothing.
    expect(read.flat().length).toBeGreaterThan(2);
  });

  it("names a licence and the notice file in the banner of every sheet that holds a project", () => {
    const stated = [];

    for (const [packageName, sheets] of Object.entries(composedSheets)) {
      for (const sheetName of Object.keys(sheets)) {
        const banner = bannerOf(composedSheets, packageName, sheetName);

        for (const { work, packages } of worksOf(composedSheets, packageName, sheetName)) {
          expect(banner, `${packageName} ${sheetName}`).toContain(
            `${work.title} is ${work.licence} licensed.`,
          );
          expect(banner, `${packageName} ${sheetName}`).toContain(NOTICE_FILE);

          for (const installed of packages) {
            expect(banner, `${packageName} ${sheetName}`).toContain(installed);
          }

          stated.push(`${packageName} ${sheetName}`);
        }
      }
    }

    // The two React sheets are the ones a sibling's built sheet reaches, and the defect is theirs.
    expect(stated).toContain("@mountaya/elements-react styles.css");
    expect(stated).toContain("@mountaya/studio-react styles.css");
  });

  it("composes the studio's one sheet with Mantine's layered rules ahead of the family's", () => {
    const { inputs } = composedSheets["@mountaya/studio-react"]["styles.css"];
    const layered = inputs.filter((input) => input.layer !== undefined);

    expect(Object.keys(composedSheets["@mountaya/studio-react"])).toEqual(["styles.css"]);
    expect(layered.map(({ layer }) => layer)).toEqual(layered.map(() => "mantine"));
    expect(layered.map(({ specifier }) => specifier)).toEqual(
      thirdPartyWorks.mantine.packages.map((name) => `${name}/styles.css`),
    );
    // Layered first: a layered rule loses to every unlayered one wherever it stands, and first
    // is where the family's banner reads it and a reader of the sheet expects the design system.
    expect(inputs.slice(0, layered.length)).toEqual(layered);
    expect(
      worksOf(composedSheets, "@mountaya/studio-react", "styles.css").map(({ id }) => id),
    ).toEqual(["mantine", "maplibre"]);
  });

  it("reaches each input once in every sheet it composes", () => {
    for (const [packageName, sheets] of Object.entries(composedSheets)) {
      for (const sheetName of Object.keys(sheets)) {
        expect(() => worksOf(composedSheets, packageName, sheetName)).not.toThrow();
      }
    }
  });

  it("gives every project a licence file and at least one package", () => {
    for (const [id, work] of Object.entries(thirdPartyWorks)) {
      expect(work.title, id).toMatch(/\S/);
      expect(work.licence, id).toMatch(/^[A-Za-z0-9.-]+$/);
      expect(work.licenceFile, id).toMatch(/\S/);
      expect(work.packages.length, id).toBeGreaterThan(0);
    }
  });

  it("gives another script the notice of a package this table composes, and of no other", () => {
    for (const [packageName, writer] of Object.entries(noticeWriters)) {
      expect(Object.keys(composedSheets), packageName).toContain(packageName);
      expect(existsSync(join(import.meta.dirname, "..", "..", writer)), writer).toBe(true);
      expect(readFileSync(join(import.meta.dirname, "..", "..", writer), "utf8"), writer).toContain(
        NOTICE_FILE,
      );
    }
  });
});

describe("the text of a composed sheet", () => {
  const texts = {
    "planted-renderer/dist/renderer.css": "/* the renderer's own */\n.renderer { inset: 0; }\n",
    "@planted/base styles.css": "/* a banner */\n.renderer { inset: 0; }\n",
    "@planted/over styles.css": "/* a banner */\n.renderer { inset: 0; }\n.over { color: red; }\n",
    "styles.css":
      "/* ours */\n.whole {\n  color: blue; /* inline */\n}\n\n\n.last { margin: 0; }\n",
    "@planted-kit/core/styles.css": ".core { top: 0; }\n",
    "@planted-kit/dates/styles.css": ".dates {\n  top: 1px;\n}\n",
  };
  const readInput = (input) =>
    texts[
      input.kind === "dependency"
        ? input.specifier
        : input.kind === "own"
          ? input.relative
          : `${input.packageName} ${input.sheet}`
    ];

  it("removes every comment and leaves each rule's text as it was", () => {
    expect(stripComments(texts["styles.css"])).toBe(
      ".whole {\n  color: blue; \n}\n.last { margin: 0; }\n",
    );
    expect(stripComments("/* only a comment */\n")).toBe("\n");
    expect(stripComments(".a { b: c; }")).toBe(".a { b: c; }\n");
  });

  it("opens with the banner and keeps the inputs in the order the table lists them", () => {
    const sheet = composeSheet(
      plantedSheets,
      "@planted/whole",
      "styles.css",
      readInput,
      plantedWorks,
    );
    const banner = bannerOf(plantedSheets, "@planted/whole", "styles.css", plantedWorks);

    expect(sheet.startsWith(`${banner}\n`)).toBe(true);
    expect(sheet.slice(banner.length + 1)).toBe(
      [
        ".renderer { inset: 0; }",
        ".over { color: red; }",
        "",
        ".whole {",
        "  color: blue; ",
        "}",
        ".last { margin: 0; }",
        "",
      ].join("\n"),
    );
  });

  it("wraps a layered sheet in its layer once, with every line one step in", () => {
    const sheet = composeSheet(plantedSheets, "@planted/whole", "kit.css", readInput, plantedWorks);
    const banner = bannerOf(plantedSheets, "@planted/whole", "kit.css", plantedWorks);

    expect(sheet.slice(banner.length + 1)).toBe(
      [
        "@layer kit {",
        "  .core { top: 0; }",
        "",
        "  .dates {",
        "    top: 1px;",
        "  }",
        "",
        "}",
        "",
      ].join("\n"),
    );
    expect(sheet.match(/@layer/g)).toHaveLength(1);
  });

  it("wraps the layered inputs of a sheet in their layer and leaves the rest outside it", () => {
    const sheet = composeSheet(
      plantedSheets,
      "@planted/layered",
      "styles.css",
      readInput,
      plantedWorks,
    );
    const banner = bannerOf(plantedSheets, "@planted/layered", "styles.css", plantedWorks);

    expect(sheet.slice(banner.length + 1)).toBe(
      [
        "@layer kit {",
        "  .core { top: 0; }",
        "",
        "  .dates {",
        "    top: 1px;",
        "  }",
        "",
        "}",
        "",
        ".renderer { inset: 0; }",
        "",
        ".whole {",
        "  color: blue; ",
        "}",
        ".last { margin: 0; }",
        "",
      ].join("\n"),
    );
  });

  it("hands each input to its reader with the package whose entry lists it", () => {
    const asked = [];

    composeSheet(
      plantedSheets,
      "@planted/over",
      "styles.css",
      (input, owner) => {
        asked.push(`${owner} ${input.kind}`);

        return "";
      },
      plantedWorks,
    );

    expect(asked).toEqual(["@planted/over built", "@planted/over own"]);
  });
});

describe("the table against a manifest's stylesheet exports", () => {
  it("answers nothing when both name the same sheets", () => {
    expect(
      sheetMismatchOf(plantedSheets, {
        name: "@planted/whole",
        exports: { ".": "./dist/index.js", "./styles.css": {}, "./kit.css": {} },
      }),
    ).toBeUndefined();
  });

  it("names a sheet the manifest exports and the table does not compose, and the reverse", () => {
    expect(
      sheetMismatchOf(plantedSheets, {
        name: "@planted/whole",
        exports: { "./styles.css": {}, "./extra.css": {} },
      }),
    ).toBe(
      "compose-styles: @planted/whole exports [./extra.css, ./styles.css] " +
        "but this script composes [./kit.css, ./styles.css].",
    );
    expect(sheetMismatchOf(plantedSheets, { name: "@planted/plain", exports: {} })).toContain(
      "exports [] but this script composes [./styles.css]",
    );
  });

  it("reads a package the table does not hold as composing nothing", () => {
    expect(sheetMismatchOf(plantedSheets, { name: "@planted/absent" })).toBeUndefined();
    expect(
      sheetMismatchOf(plantedSheets, { name: "@planted/absent", exports: { "./a.css": {} } }),
    ).toContain("composes [].");
  });
});

describe("the notice file of a package", () => {
  const installed = {
    "planted-renderer package.json": JSON.stringify({ name: "planted-renderer", version: "6.1.0" }),
    "planted-renderer LICENSE.txt":
      "\nCopyright (c) the renderer's contributors\n\nAll rights reserved.\n\n",
    "@planted-kit/core package.json": JSON.stringify({ version: "9.0.1" }),
    "@planted-kit/core LICENSE": "MIT License\n\nCopyright (c) the kit's author\n",
    "@planted-kit/dates package.json": JSON.stringify({ version: "9.0.2" }),
    "@planted-kit/dates LICENSE": "MIT License\n\nCopyright (c) the kit's author\n",
  };
  const readInstalled = (table) => (name, file) => table[`${name} ${file}`];

  it("is absent for a package whose sheets hold this repository's rules alone", () => {
    expect(noticeOf(plantedSheets, "@planted/plain", readInstalled(installed), plantedWorks)).toBe(
      undefined,
    );
    expect(noticeOf(plantedSheets, "@planted/absent", readInstalled(installed), plantedWorks)).toBe(
      undefined,
    );
  });

  it("gives each project one section: its versions, the sheets that hold it and its licence whole", () => {
    expect(noticeOf(plantedSheets, "@planted/whole", readInstalled(installed), plantedWorks)).toBe(
      [
        "Third-party licences bundled in @planted/whole",
        "==============================================",
        "",
        "Planted Kit (@planted-kit/core v9.0.1, @planted-kit/dates v9.0.2), MIT",
        "----------------------------------------------------------------------",
        "dist/kit.css holds the stylesheets of @planted-kit/core and @planted-kit/dates with their comments removed, wrapped in the cascade layer `kit`.",
        "",
        "MIT License",
        "",
        "Copyright (c) the kit's author",
        "",
        "Planted Renderer (planted-renderer v6.1.0), BSD-3-Clause",
        "--------------------------------------------------------",
        "dist/styles.css holds the stylesheet of planted-renderer with its comments removed.",
        "",
        "Copyright (c) the renderer's contributors",
        "",
        "All rights reserved.",
        "",
      ].join("\n"),
    );
  });

  it("reads a project from the sibling it is installed for", () => {
    const asked = [];

    noticeOf(
      plantedSheets,
      "@planted/over",
      (name, file, from) => {
        asked.push(`${name} ${file} ${from}`);

        return installed[`${name} ${file}`];
      },
      plantedWorks,
    );

    expect(asked).toEqual([
      "planted-renderer package.json @planted/base",
      "planted-renderer LICENSE.txt @planted/base",
    ]);
  });

  it("reads each package of one project from the workspace package that names it", () => {
    const asked = [];

    noticeOf(
      splitKitSheets,
      "@planted/over",
      (name, file, from) => {
        asked.push(`${name} ${file} ${from}`);

        return installed[`${name} ${file}`];
      },
      plantedWorks,
    );

    expect(asked).toEqual([
      "@planted-kit/core package.json @planted/base",
      "@planted-kit/dates package.json @planted/over",
      "@planted-kit/core LICENSE @planted/base",
      "@planted-kit/dates LICENSE @planted/over",
    ]);
  });

  it("reproduces each text when the packages of one project carry different ones", () => {
    const notice = noticeOf(
      plantedSheets,
      "@planted/whole",
      readInstalled({
        ...installed,
        "@planted-kit/dates LICENSE": "MIT License\n\nCopyright (c) another author\n",
      }),
      plantedWorks,
    );

    expect(notice).toContain(
      "The notice of @planted-kit/core:\n\nMIT License\n\nCopyright (c) the kit's author\n\n" +
        "The notice of @planted-kit/dates:\n\nMIT License\n\nCopyright (c) another author\n",
    );
  });
});

describe("the notice read from what is installed", () => {
  const roots = [];

  afterEach(() => {
    for (const root of roots.splice(0)) {
      rmSync(root, { force: true, recursive: true });
    }
  });

  /**
   * Two workspace packages that each install one package of Mantine for themselves alone, so a
   * package looked up from the other's directory resolves to nothing. They carry Mantine's names
   * because `expectedNoticeOf` reads the script's own `thirdPartyWorks`.
   */
  const splitInstall = () => {
    const root = mkdtempSync(join(tmpdir(), "compose-styles-notice-"));
    const write = (relative, text) => {
      mkdirSync(dirname(join(root, relative)), { recursive: true });
      writeFileSync(join(root, relative), text);
    };
    const install = (owner, name, version) => {
      const home = `packages/${owner}/node_modules/@mantine/${name}`;

      write(`${home}/package.json`, JSON.stringify({ name: `@mantine/${name}`, version }));
      write(`${home}/styles.css`, `.${name} { top: 0; }\n`);
      write(`${home}/LICENSE`, "MIT License\n\nCopyright (c) the planted kit\n");
    };

    roots.push(root);
    write("packages/base/package.json", JSON.stringify({ name: "@planted/base" }));
    write("packages/over/package.json", JSON.stringify({ name: "@planted/over" }));
    install("base", "core", "9.0.0");
    install("over", "dates", "9.0.1");

    return {
      root,
      table: {
        "@planted/base": {
          "styles.css": { inputs: [dependencyInput("@mantine/core/styles.css")] },
        },
        "@planted/over": {
          "styles.css": {
            inputs: [builtInput("@planted/base"), dependencyInput("@mantine/dates/styles.css")],
          },
        },
      },
    };
  };

  test("a project two workspace packages each read a package of is read from both", () => {
    const { root, table } = splitInstall();

    expect(expectedNoticeOf(join(root, "packages", "over"), "@planted/over", table)).toBe(
      [
        "Third-party licences bundled in @planted/over",
        "=============================================",
        "",
        "Mantine (@mantine/core v9.0.0, @mantine/dates v9.0.1), MIT",
        "----------------------------------------------------------",
        "dist/styles.css holds the stylesheets of @mantine/core and @mantine/dates with their comments removed.",
        "",
        "MIT License",
        "",
        "Copyright (c) the planted kit",
        "",
      ].join("\n"),
    );
  });

  test("the sibling's own notice names the one package it reads", () => {
    const { root, table } = splitInstall();

    expect(expectedNoticeOf(join(root, "packages", "base"), "@planted/base", table)).toContain(
      "Mantine (@mantine/core v9.0.0), MIT",
    );
  });

  test("a package whose notice another script writes has none expected of this one", () => {
    const { root, table } = splitInstall();

    for (const packageName of Object.keys(noticeWriters)) {
      expect(expectedNoticeOf(join(root, "packages", "base"), packageName, table)).toBe(undefined);
    }
  });
});

describe("the script, run as a package's build runs it", () => {
  const roots = [];

  afterEach(() => {
    for (const root of roots.splice(0)) {
      rmSync(root, { force: true, recursive: true });
    }
  });

  /**
   * A workspace of two packages under the names the script's table holds, with a renderer
   * installed above them: what `@mountaya/elements` and `@mountaya/elements-react` are to it.
   */
  const workspace = () => {
    const root = mkdtempSync(join(tmpdir(), "compose-styles-"));
    const write = (relative, text) => {
      mkdirSync(dirname(join(root, relative)), { recursive: true });
      writeFileSync(join(root, relative), text);
    };

    roots.push(root);
    write(
      "node_modules/maplibre-gl/package.json",
      JSON.stringify({ name: "maplibre-gl", version: "6.99.0" }),
    );
    write(
      "node_modules/maplibre-gl/dist/maplibre-gl.css",
      "/* the renderer's own comment */\n.maplibregl-map { position: relative; }\n",
    );
    write("node_modules/maplibre-gl/LICENSE.txt", "Copyright (c) the planted renderer\n");
    write(
      "packages/elements/package.json",
      JSON.stringify({
        name: "@mountaya/elements",
        exports: { "./styles.css": "./dist/styles.css" },
      }),
    );
    write(
      "packages/elements-react/package.json",
      JSON.stringify({
        name: "@mountaya/elements-react",
        exports: { "./styles.css": "./dist/styles.css" },
      }),
    );
    write(
      "packages/elements-react/src/styles.css",
      "/* ours */\n.mtya-profile { display: block; }\n",
    );

    return {
      read: (relative) => readFileSync(join(root, relative), "utf8"),
      root,
      run: (directory, ...flags) =>
        spawnSync(process.execPath, [SCRIPT, ...flags], {
          cwd: join(root, "packages", directory),
          encoding: "utf8",
        }),
      write,
    };
  };

  test("a sheet composed from a sibling's built sheet names the project and the licence its sibling named", () => {
    const { read, run } = workspace();

    expect(run("elements").status).toBe(0);
    expect(run("elements-react").status).toBe(0);

    const base = read("packages/elements/dist/styles.css");
    const over = read("packages/elements-react/dist/styles.css");
    const bannerOfSheet = (sheet) => sheet.slice(0, sheet.indexOf("*/") + 2);

    for (const sheet of [base, over]) {
      expect(bannerOfSheet(sheet)).toContain("the stylesheet of maplibre-gl");
      expect(bannerOfSheet(sheet)).toContain("MapLibre GL JS is BSD-3-Clause licensed.");
      expect(bannerOfSheet(sheet)).toContain(NOTICE_FILE);
      // One comment in the whole file: every input's own are gone, the sibling's banner among them.
      expect(sheet.match(/\/\*/g)).toHaveLength(1);
    }

    expect(over.slice(over.indexOf("*/") + 3)).toBe(
      "\n.maplibregl-map { position: relative; }\n\n.mtya-profile { display: block; }\n",
    );
  });

  test("--notice writes the notice file of a package whose sheet holds a project, and no sheet", () => {
    const { read, root, run } = workspace();
    const written = run("elements-react", "--notice");

    expect(written.status).toBe(0);
    expect(written.stdout).toContain(`${NOTICE_FILE} written`);
    expect(read(`packages/elements-react/${NOTICE_FILE}`)).toBe(
      [
        "Third-party licences bundled in @mountaya/elements-react",
        "========================================================",
        "",
        "MapLibre GL JS (maplibre-gl v6.99.0), BSD-3-Clause",
        "--------------------------------------------------",
        "dist/styles.css holds the stylesheet of maplibre-gl with its comments removed.",
        "",
        "Copyright (c) the planted renderer",
        "",
      ].join("\n"),
    );
    expect(existsSync(join(root, "packages/elements-react/dist"))).toBe(false);
  });

  test("--notice leaves alone a notice another script writes", () => {
    const { root, run } = workspace();
    const left = run("elements", "--notice");

    expect(left.status).toBe(0);
    expect(left.stdout).toContain(noticeWriters["@mountaya/elements"]);
    expect(existsSync(join(root, "packages/elements", NOTICE_FILE))).toBe(false);
  });

  test("a package the table does not hold is refused by name, and nothing is written", () => {
    const { root, run, write } = workspace();

    write(
      "packages/fixture/package.json",
      JSON.stringify({ name: "@mountaya/fixture", exports: {} }),
    );

    const refused = run("fixture");

    expect(refused.status).toBe(1);
    expect(refused.stderr).toBe(
      "compose-styles: @mountaya/fixture is not in the table, so there is nothing to write.\n",
    );
    expect(existsSync(join(root, "packages/fixture/dist"))).toBe(false);
  });

  test("a manifest that exports a sheet the table does not compose is refused before a write", () => {
    const { root, run, write } = workspace();

    write(
      "packages/elements/package.json",
      JSON.stringify({
        name: "@mountaya/elements",
        exports: { "./styles.css": "./dist/styles.css", "./print.css": "./dist/print.css" },
      }),
    );

    const refused = run("elements");

    expect(refused.status).toBe(1);
    expect(refused.stderr).toContain(
      "@mountaya/elements exports [./print.css, ./styles.css] but this script composes [./styles.css].",
    );
    expect(existsSync(join(root, "packages/elements/dist"))).toBe(false);
  });

  test("an input that is not there is named, with the step that puts it there", () => {
    const { run } = workspace();
    // The sibling's sheet is built by the sibling's run, which this case leaves out.
    const refused = run("elements-react");

    expect(refused.status).toBe(1);
    expect(refused.stderr).toMatch(
      /@mountaya\/elements-react's styles\.css needs .*packages[\\/]elements[\\/]dist[\\/]styles\.css, which is not there\./,
    );
    expect(refused.stderr).toContain("build the workspace in dependency order");
  });
});
