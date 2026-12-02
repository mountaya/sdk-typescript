import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import ts from "@typescript/typescript6";
import { describe, expect, it } from "vite-plus/test";

import {
  ABSENT_PEER_REFUSALS,
  bundledFrom,
  CLIENT,
  COMMONJS_COPIES,
  checkSharedNames,
  configurationDrift,
  configurationFailures,
  countLine,
  DECLARATION_NEEDS,
  DOM,
  entriesOf,
  frameworkFreeEntries,
  GEOJSON,
  installedPackages,
  installLine,
  installNames,
  isWorkspaceBound,
  LEGS,
  PROBES,
  packageNamedBy,
  probeNames,
  rendererLists,
  rendererPackages,
  SCAFFOLDS,
  strictLayoutFailures,
  THIRD_PARTY_DIAGNOSTICS,
  uncompiledProbes,
  unimportedEntries,
  WORKER_VERSION_MODULE,
  workerVersionFailures,
  workerVersionOf,
  workspacePackages,
} from "./consumer-install.mjs";

/**
 * The consumer-install matrix, held where no install runs.
 *
 * `scripts/check/consumer-install.mjs` packs the packages, installs each leg from a README's
 * install line into a clean directory, and builds and type-checks it there. That needs the npm
 * registry and minutes, so it runs by `npm run test:install` and as a step of `npm run ci`, outside
 * the root suite.
 * What a leg COVERS needs neither, and a matrix whose coverage drifts proves less on every run
 * with every leg still green: an entry point nobody imports, a probe nobody compiles, a README
 * no leg types, a scaffold that already holds what the install line was meant to bring.
 *
 * So this suite reads the same module the runner does and holds its data to the tree:
 *
 * - every package README's install line parses to names a leg can type, and some leg types it;
 * - every module entry of a framework-free package, and every entry of `@mountaya/elements`
 *   that does not draw, is imported by a Node leg;
 * - every probe of `tests/consumer/exact/` is compiled by a leg;
 * - every entry point that publishes the client's class is handed on by a leg, and by a leg laid
 *   out as a strict installer lays it, whose layout rule fails a hoisted install by name;
 * - every leg starts from a scaffold that exists, compiles under the two options, and brings
 *   nothing the install line is there to bring;
 * - an example's manifest names exactly what the leg that copies it installs, so a dependency
 *   the workspace hoists and the manifest forgets fails here by name;
 * - a leg whose build a list excuses says so in the claim a run prints, and no other leg does;
 * - a name two entries of one package share is one object under require as under import, unless
 *   `COMMONJS_COPIES` states the package's copies with a sentence;
 * - the maplibre-gl a leg installs is the one the elements' published worker was built from;
 * - every list entry names something real and is valued by a sentence.
 *
 * It installs nothing and reads no build. The claims only an install can make are the runner's.
 */

const ROOT = join(import.meta.dirname, "..", "..");

/** The shortest text that can be a reason. Anything under it is a label. */
const REASON_FLOOR = 60;

const packages = workspacePackages();
const lists = rendererLists();

/** Every package a manifest names, in any role. */
const namesIn = (manifest) =>
  new Map(
    ["dependencies", "devDependencies", "peerDependencies"].flatMap((role) =>
      Object.entries(manifest[role] ?? {}),
    ),
  );

/** A manifest on disk, from the repository root. */
const manifestAt = (...path) => JSON.parse(readFileSync(join(ROOT, ...path), "utf8"));

/** The compiler options one scaffold's configuration states, comments allowed. */
const compilerOptionsOf = (scaffold) => {
  const { config, error } = ts.readConfigFile(
    join(ROOT, SCAFFOLDS, scaffold, "tsconfig.json"),
    ts.sys.readFile,
  );

  expect(error, `${SCAFFOLDS}/${scaffold}/tsconfig.json does not parse`).toBeUndefined();

  return config.compilerOptions ?? {};
};

/** Every optional peer any workspace manifest declares. */
const optionalPeers = () =>
  new Set(
    [...packages.values()].flatMap(({ manifest }) =>
      Object.entries(manifest.peerDependenciesMeta ?? {})
        .filter(([, meta]) => meta?.optional === true)
        .map(([name]) => name),
    ),
  );

/** The entries the Node legs import, by key. */
const importedEntries = () =>
  LEGS.flatMap((leg) => entriesOf(leg, packages, lists).filter(({ loads }) => loads));

describe("the install lines", () => {
  it.each([...packages.keys()])("%s's line parses to names a leg can type", (name) => {
    const names = installLine(packages.get(name)?.readme ?? "");

    expect(names, `${name}'s README holds no fenced npm install line`).toBeDefined();
    expect(names?.[0], `${name}'s install line does not start with the package`).toBe(name);

    // A `@mountaya/*` name with no package behind it has no tarball, so npm would ask the
    // registry for it, and the leg would install a build this tree did not make.
    expect(
      (names ?? []).filter((word) => word.startsWith("@mountaya/") && !packages.has(word)),
      `${name}'s install line names a package this repository does not hold`,
    ).toEqual([]);
  });

  it("reads a wrapped line whole, and a flag as no package", () => {
    // The parser's control, on text of its own: a line a README wraps over three rows is one
    // command, and a rule that read it row by row would type one package and orphan the rest.
    const markdown = [
      "```ts",
      'import "npm install nothing";',
      "```",
      "",
      "```bash",
      "npm install --save first \\",
      "  second \\",
      "  third",
      "```",
    ].join("\n");

    expect(installLine(markdown)).toEqual(["first", "second", "third"]);
    expect(installLine("No fence here.")).toBeUndefined();
  });

  it("keep a word as typed, and read the package it names apart from its version", () => {
    // A line names the renderer at the version the elements' worker is built from, and npm is
    // handed the word whole. What is compared with a lockfile, a manifest or a scaffold is the
    // package the word names.
    const markdown = "```bash\nnpm install @mountaya/elements maplibre-gl@6.14.0\n```\n";

    expect(installLine(markdown)).toEqual(["@mountaya/elements", "maplibre-gl@6.14.0"]);
    expect(
      ["maplibre-gl@6.14.0", "maplibre-gl", "@scope/name@^1.2", "@scope/name", "react@19"].map(
        packageNamedBy,
      ),
    ).toEqual(["maplibre-gl", "maplibre-gl", "@scope/name", "@scope/name", "react"]);
  });

  it("hand npm each word and answer the packages they name apart from their versions", () => {
    const readme = (line) => ({
      directory: "",
      manifest: {},
      readme: `\`\`\`bash\n${line}\n\`\`\`\n`,
    });
    const planted = new Map([
      ["@mountaya/elements", readme("npm install @mountaya/elements maplibre-gl@6.14.0")],
      [
        "@mountaya/elements-react",
        readme("npm install @mountaya/elements-react maplibre-gl@6.14.0 react"),
      ],
    ]);
    const leg = {
      alone: [],
      extras: ["terra-draw"],
      name: "planted",
      readmes: ["@mountaya/elements", "@mountaya/elements-react"],
    };

    expect(installNames(leg, planted)).toEqual([
      "@mountaya/elements",
      "maplibre-gl@6.14.0",
      "@mountaya/elements-react",
      "react",
      "terra-draw",
    ]);
    expect(installedPackages(leg, planted)).toEqual([
      "@mountaya/elements",
      "maplibre-gl",
      "@mountaya/elements-react",
      "react",
      "terra-draw",
    ]);
  });

  it("refuse two READMEs a leg reads that name one package at two versions", () => {
    const readme = (line) => ({
      directory: "",
      manifest: {},
      readme: `\`\`\`bash\n${line}\n\`\`\`\n`,
    });
    const planted = new Map([
      ["@mountaya/elements", readme("npm install @mountaya/elements maplibre-gl@6.14.0")],
      ["@mountaya/elements-react", readme("npm install @mountaya/elements-react maplibre-gl")],
    ]);
    const leg = {
      alone: [],
      extras: [],
      name: "planted",
      readmes: ["@mountaya/elements", "@mountaya/elements-react"],
    };

    expect(() => installNames(leg, planted)).toThrow(
      /planted leg reads maplibre-gl as maplibre-gl@6\.14\.0 and as maplibre-gl/,
    );
  });

  it("are each typed by some leg", () => {
    const typed = new Set(LEGS.flatMap((leg) => leg.readmes));

    expect(
      [...packages.keys()].filter((name) => !typed.has(name)),
      "no leg installs by these READMEs, so nothing proves their install lines install",
    ).toEqual([]);
  });

  it.each(LEGS.map((leg) => [leg.name, leg]))(
    "the %s leg types names npm can resolve",
    (_, leg) => {
      const names = installNames(leg, packages);
      const optional = optionalPeers();
      const fromLines = new Set(
        leg.readmes
          .flatMap((name) => installLine(packages.get(name)?.readme ?? "") ?? [])
          .map(packageNamedBy),
      );

      expect(names.length, "a leg that installs nothing proves nothing").toBeGreaterThan(0);

      for (const name of leg.alone) {
        expect(
          packages.has(name),
          `${leg.name} installs ${name} alone, and no package is named so`,
        ).toBe(true);
      }

      // An extra is a judgement the leg makes for its application, and only an optional peer is
      // open to one: anything else is the install line's to name or a manifest's to declare.
      expect(
        leg.extras.filter((name) => !optional.has(name)),
        `${leg.name} adds extras no manifest declares as an optional peer`,
      ).toEqual([]);
      expect(
        leg.extras.filter((name) => fromLines.has(name)),
        `${leg.name} adds extras its install line already names`,
      ).toEqual([]);
    },
  );
});

describe("the entries", () => {
  it("are each imported by a Node leg, for every framework-free package", () => {
    const promised = frameworkFreeEntries(packages, lists);

    // Positive controls. A derivation that found nothing would report a covered tree.
    expect(promised).toEqual(
      expect.arrayContaining([
        "@mountaya/client ./events",
        "@mountaya/elements ./geo",
        "@mountaya/elements ./style",
        "@mountaya/studio .",
      ]),
    );
    // The entries the promise leaves out: one that draws, and a package that names React.
    expect(promised).not.toContain("@mountaya/elements ./editor");
    expect(promised.filter((key) => key.startsWith("@mountaya/client-react "))).toEqual([]);

    expect(
      unimportedEntries(LEGS, packages, lists),
      "no Node leg imports these entries, so nothing proves at install level that they need no " +
        "framework and no renderer. Name the package in a Node leg's `entries`",
    ).toEqual([]);
  });

  it("are each type-checked where every peer is installed, for every package", () => {
    // The Node legs check the entries that need no renderer. The rest check only where one is
    // installed, so some leg that installs every package compiles every entry of each.
    const whole = LEGS.filter((leg) => leg.allEntries).filter((leg) => {
      const installed = new Set(installedPackages(leg, packages));

      return [...packages.keys()].every((name) => installed.has(name));
    });

    expect(
      whole.map((leg) => leg.name),
      "no leg that installs every package type-checks every entry, so a declaration of a " +
        "renderer-bound entry is compiled under the two options by nothing",
    ).not.toEqual([]);
  });

  it("fails a planted package no leg imports, by name", () => {
    // Assembled from parts, because `entry-point-names.test.mjs` holds every specifier the
    // repository writes down to one that resolves, and this one is written to resolve to none.
    const scope = "@mountaya/";
    const planted = `${scope}planted`;
    const withPlanted = new Map([
      ...packages,
      [planted, { directory: "", manifest: { exports: { ".": {}, "./rules": {} } }, readme: "" }],
    ]);

    expect(unimportedEntries(LEGS, withPlanted, lists)).toEqual([
      `${planted} .`,
      `${planted} ./rules`,
    ]);
  });

  it("follows a manifest: a planted entry of a package a leg names is imported", () => {
    const client = packages.get(CLIENT);
    const withEntry = new Map([
      ...packages,
      [
        CLIENT,
        {
          ...client,
          manifest: {
            ...client?.manifest,
            exports: { ...client?.manifest.exports, "./planted": {} },
          },
        },
      ],
    ]);
    const node = LEGS.find((leg) => leg.name === "node");

    expect(node).toBeDefined();
    expect(entriesOf(node, withEntry, lists).map(({ key }) => key)).toContain(
      `${CLIENT} ./planted`,
    );
  });

  it("reads the lists of the declaration-graph gate, and loads what only names types", () => {
    // The control for the syntax read: a renamed list would otherwise read as no entry that
    // draws, and every Node leg would import the editor and fail for the renderer.
    expect([...lists.draws]).toContain("@mountaya/elements ./editor");
    expect([...lists.namesRendererTypes]).toContain("@mountaya/elements ./style");

    const style = importedEntries().find(({ key }) => key === "@mountaya/elements ./style");
    expect(style, "no Node leg loads the style entry").toBeDefined();
    expect(style?.typed, "the style entry's declarations name the renderer").toBe(false);
  });
});

describe("the names two entries share", () => {
  const ELEMENTS = "@mountaya/elements";
  const STUDIO = "@mountaya/studio";

  /** One pair as a Node leg's process reports it. */
  const pair = (a, b, oneUnderImport, twoUnderRequire) => ({
    a,
    b,
    oneUnderImport,
    twoUnderRequire,
  });

  /** A split CommonJS build of the elements: every shared name is one object under require. */
  const split = pair(`${ELEMENTS}/i18n`, `${ELEMENTS}/style`, 3, 0);

  it("pass a package whose CommonJS entries share every object they both publish", () => {
    expect(checkSharedNames([ELEMENTS], [split], {})).toEqual({ failures: [], notes: [] });
  });

  it("fail any package whose CommonJS entries each carry a copy, by its counts", () => {
    // The copy is the failure whatever the package: a provider one entry publishes and a
    // component another entry publishes read two contexts, and nothing is thrown.
    const { failures } = checkSharedNames(
      [ELEMENTS, STUDIO],
      [split, pair(STUDIO, `${STUDIO}/handlers`, 2, 1)],
      {},
    );

    expect(failures).toEqual([
      `1 of 2 names two entries of ${STUDIO} share are two objects under require, so a ` +
        "consumer who requires both holds two of each. Split the CommonJS half of its build " +
        "(take `cjs` out of `selfContained` in its vite.config.ts)",
    ]);
  });

  it("note the copies COMMONJS_COPIES states, and fail its entry once they are gone", () => {
    const copies = { [CLIENT]: "planted" };

    expect(
      checkSharedNames(
        [CLIENT, ELEMENTS],
        [pair(CLIENT, `${CLIENT}/browser`, 4, 4), split],
        copies,
      ),
    ).toEqual({
      failures: [],
      notes: [`4 of 4 names two entries of ${CLIENT} share are two objects under require`],
    });

    const { failures } = checkSharedNames(
      [CLIENT, ELEMENTS],
      [pair(CLIENT, `${CLIENT}/browser`, 4, 0), split],
      copies,
    );

    expect(failures).toHaveLength(1);
    expect(failures[0]).toContain("COMMONJS_COPIES says each carries a copy. Delete the entry");
  });

  it("state each copy of COMMONJS_COPIES for a package by a sentence", () => {
    for (const [name, reason] of Object.entries(COMMONJS_COPIES)) {
      expect(packages.has(name), `${name} is no package of this repository`).toBe(true);
      expect(reason.length, `${name} needs a sentence, not a label`).toBeGreaterThan(REASON_FLOOR);
    }
  });

  it("fail a leg that loads no two entries of the elements with a name in common", () => {
    // The control: with nothing to compare, the rule would be held by an assertion that never
    // runs.
    const { failures, notes } = checkSharedNames([ELEMENTS], [], {});

    expect(notes).toEqual([]);
    expect(failures).toHaveLength(1);
    expect(failures[0]).toContain("no two entries");
  });

  it("count a pair under the package both of its entries belong to", () => {
    // Two entries of two packages publish one object by re-export, which says nothing of what
    // one package's build shares.
    expect(
      checkSharedNames([CLIENT, ELEMENTS], [pair(CLIENT, `${ELEMENTS}/data`, 2, 2), split], {}),
    ).toEqual({ failures: [], notes: [] });
  });
});

describe("the renderer a leg installs", () => {
  /** One package of a lockfile, as `lockedPackages` reads it. */
  const locked = (name, version) => ({ name, resolved: "https://registry.npmjs.org/", version });

  it("reads the version the worker module of the elements states", () => {
    expect(workerVersionOf('export const MAPLIBRE_WORKER_VERSION = "6.10.0";\n')).toBe("6.10.0");
    expect(workerVersionOf("export const OTHER = 1;\n")).toBeUndefined();
  });

  it("passes the maplibre-gl the worker was built from, and an install with none", () => {
    expect(workerVersionFailures("6.10.0", [locked("maplibre-gl", "6.10.0")])).toEqual([]);
    expect(workerVersionFailures("6.10.0", [locked("react", "19.3.0")])).toEqual([]);
  });

  it("fails a newer maplibre-gl than the worker, naming both and what moves", () => {
    // The README's install line names the renderer at the worker's version, so another one
    // installed is a line that names another, or a registry that served another, and the
    // elements warn on every first map that the worker is another version.
    expect(workerVersionFailures("6.10.0", [locked("maplibre-gl", "6.14.0")])).toEqual([
      "maplibre-gl 6.14.0 is installed and @mountaya/elements publishes a worker built from " +
        "6.10.0, so every first map warns that the two differ. Name maplibre-gl@6.10.0 on the " +
        "install line, or move the workspace's maplibre-gl to 6.14.0, build the worker again " +
        "and name that version on every install line",
    ]);
  });

  it("is built in this workspace from the maplibre-gl the workspace holds", () => {
    // The worker is built from the renderer the workspace installed, so the two agree here,
    // and the leg above is what tells them apart from a consumer's.
    const stated = workerVersionOf(
      readFileSync(join(ROOT, "packages", "elements", WORKER_VERSION_MODULE), "utf8"),
    );
    const { version } = manifestAt("node_modules", "maplibre-gl", "package.json");

    expect(stated).toBe(version);
  });
});

describe("a bundle's modules", () => {
  it("name each package of a leg's list a module of the bundle comes from, with that module", () => {
    // The sources of a build's maps, as Vite writes them: relative to the map, through the
    // application's own `node_modules`. The package's path is assembled from parts, because
    // `entry-point-names.test.mjs` holds every specifier written down to a published entry point,
    // and a built file inside a package is none.
    const scope = "@mountaya/";
    const sources = [
      "../../src/App.tsx",
      `../../node_modules/${scope}studio-react/dist/headless/index.js`,
      "../../node_modules/@mantine/core/esm/core/Box/Box.mjs",
    ];

    expect(bundledFrom(sources, ["@mantine/", "maplibre-gl/"])).toEqual([
      { module: "../../node_modules/@mantine/core/esm/core/Box/Box.mjs", name: "@mantine/" },
    ]);
    expect(bundledFrom(sources.slice(0, 2), ["@mantine/", "maplibre-gl/"])).toEqual([]);
  });

  it("are read for a leg that names packages its bundle lacks, from the maps its build writes", () => {
    for (const leg of LEGS.filter(({ bundleLacks }) => bundleLacks.length > 0)) {
      expect(
        leg.commands.some((command) => command.includes("--sourcemap")),
        `the ${leg.name} leg reads its bundle's source maps and its build writes none`,
      ).toBe(true);
    }
  });
});

describe("the probes", () => {
  it("are each compiled by a leg, and every probe a leg names exists", () => {
    const onDisk = probeNames();

    expect(onDisk.length, "the probe directory reads as empty").toBeGreaterThan(3);
    expect(
      uncompiledProbes(LEGS, onDisk),
      `no leg compiles these modules of ${PROBES} against a tarball's declarations. Name each ` +
        "in the `probes` of a leg that installs the package it imports",
    ).toEqual([]);

    for (const leg of LEGS) {
      expect(
        leg.probes.filter((name) => !onDisk.includes(name)),
        `${leg.name} names probes that do not exist`,
      ).toEqual([]);
    }
  });

  it("fails a planted probe no leg compiles, by name", () => {
    expect(uncompiledProbes(LEGS, [...probeNames(), "planted.ts"])).toEqual(["planted.ts"]);
  });
});

/**
 * The entry points of `@mountaya/client` that publish its class, read off the client's manifest
 * and its sources, so an entry that gains the class joins without an edit here.
 */
const classEntries = () => {
  const { directory, manifest } = packages.get("@mountaya/client");
  const publishing = Object.entries(manifest.exports)
    .filter(
      ([, target]) =>
        typeof target === "object" &&
        /^export class Mountaya\b/m.test(
          readFileSync(join(directory, target["@mountaya/source"]), "utf8"),
        ),
    )
    .map(([key]) => join("@mountaya/client", key).split("\\").join("/"))
    .sort();

  // The control: a reader that stopped matching would hold the legs to an empty list.
  expect(publishing.length, "no entry of the client reads as publishing its class").toBeGreaterThan(
    0,
  );

  return publishing;
};

describe("the inferred answers", () => {
  it("are handed on by a leg for every entry point that publishes the client's class", () => {
    // A leg that leaves one out compiles none of its bound methods under `declaration: true`.
    const handedOn = [...new Set(LEGS.flatMap((leg) => leg.inferred))].sort();

    expect(
      handedOn,
      "the `inferred` of the legs and the entries of @mountaya/client that publish `Mountaya` differ",
    ).toEqual(classEntries());
  });

  it("are handed on where a strict installer lays the client out, for each of those entries", () => {
    // An answer that names a type of the client's own dependency emits its declaration where
    // npm hoists that dependency to the application's root, and fails (TS2883) where it stands
    // beside the client. So the hoisted legs cannot see an answer lose its name.
    const strict = LEGS.filter((leg) => leg.strict);
    const handedOn = [...new Set(strict.flatMap((leg) => leg.inferred))].sort();

    expect(
      handedOn,
      "the `inferred` of the strict legs and the entries of @mountaya/client that publish " +
        "`Mountaya` differ",
    ).toEqual(classEntries());
  });
});

describe("a strict leg's layout", () => {
  // The application names the client and its compiler. The client declares one dependency.
  const declared = ["@mountaya/client", "typescript"];
  const locked = ["@mountaya/client", "@types/geojson", "typescript"];

  it("passes where the root holds what the application's manifest names", () => {
    expect(strictLayoutFailures(declared, ["@mountaya/client", "typescript"], locked)).toEqual([]);
  });

  it("fails a hoisted install by the packages at its root, and names the flag to read", () => {
    // npm's default layout: what the client depends on stands at the application's root, where
    // the application's compiler resolves it as its own. A hoisted install puts several there,
    // so the lock records a second one and the sentence is read as a hoisted install prints it.
    const hoistedLock = [...locked, "zod"].sort();
    const failures = strictLayoutFailures(declared, hoistedLock, hoistedLock);

    expect(failures).toEqual([
      "these stand at the root of node_modules and the application's manifest names none of " +
        "them, so the install is hoisted and the leg proves what every other leg does. npm lays " +
        "a strict install out under --install-strategy=linked: read whether this npm still " +
        "answers the flag. The packages: @types/geojson, zod",
    ]);
  });

  it("names one hoisted package in the same sentence", () => {
    expect(strictLayoutFailures(declared, locked, locked)).toEqual([
      expect.stringMatching(/^these stand at the root .* The packages: @types\/geojson$/),
    ]);
  });

  it("fails an install with no dependency to place, where the two layouts are one tree", () => {
    expect(strictLayoutFailures(declared, declared, declared)).toEqual([
      "every package the lock records is one the application's manifest names, so no package " +
        "of the leg has a dependency a strict layout would place beside it. Give the leg a " +
        "package that declares one",
    ]);
  });
});

describe("the legs", () => {
  it("are named once each, and say what they prove", () => {
    const names = LEGS.map((leg) => leg.name);

    expect(names.length).toBeGreaterThan(4);
    expect(new Set(names).size, "two legs share a name").toBe(names.length);

    for (const leg of LEGS) {
      expect(leg.proves.length, `${leg.name} needs a sentence, not a label`).toBeGreaterThan(
        REASON_FLOOR,
      );
      expect(leg.proves, `${leg.name}'s claim is not a sentence`).toMatch(/\.$/);
    }
  });

  it("say so in their claim where a list excuses their build, and only there", () => {
    // A claim is printed above its leg on every run. One that says a build passes from the
    // install line, printed over an entry that says the same build refuses, is two sentences of
    // one run that disagree. The other direction keeps a claim from outliving its entry.
    const excused = new Set(ABSENT_PEER_REFUSALS.map((entry) => entry.leg));
    const says = (leg) => leg.proves.includes("ABSENT_PEER_REFUSALS");

    expect(
      LEGS.filter((leg) => excused.has(leg.name) && !says(leg)).map((leg) => leg.name),
      "these legs build only with the peers ABSENT_PEER_REFUSALS installs, and their claims " +
        "read as if the install line were enough",
    ).toEqual([]);
    expect(
      LEGS.filter((leg) => !excused.has(leg.name) && says(leg)).map((leg) => leg.name),
      "these legs' claims name ABSENT_PEER_REFUSALS, and no entry names the leg. State the " +
        "claim the build holds from the install alone",
    ).toEqual([]);
  });

  it("start from a scaffold that exists, and every scaffold serves a leg", () => {
    const onDisk = readdirSync(join(ROOT, SCAFFOLDS))
      .filter((name) => statSync(join(ROOT, SCAFFOLDS, name)).isDirectory())
      .sort();
    const used = [...new Set(LEGS.map((leg) => leg.scaffold))].sort();

    expect(onDisk, `${SCAFFOLDS} and the legs' scaffolds differ`).toEqual(used);

    for (const scaffold of used) {
      for (const file of ["package.json", "tsconfig.json"]) {
        expect(
          existsSync(join(ROOT, SCAFFOLDS, scaffold, file)),
          `${SCAFFOLDS}/${scaffold}/${file} is missing`,
        ).toBe(true);
      }
    }
  });

  it("compile under the two options a strict consumer sets", () => {
    for (const scaffold of new Set(LEGS.map((leg) => leg.scaffold))) {
      const options = compilerOptionsOf(scaffold);

      expect(options.skipLibCheck, `${scaffold} skips the declarations the leg checks`).toBe(false);
      expect(
        options.exactOptionalPropertyTypes,
        `${scaffold} compiles without exactOptionalPropertyTypes`,
      ).toBe(true);
      expect(options.strict, `${scaffold} compiles without strict`).toBe(true);
    }
  });

  it("read a configuration a build rewrote by the members that differ", () => {
    // The runner holds each leg's configuration to its scaffold after the build, so a tool
    // that writes its defaults into the file fails by the option the scaffold has to state.
    const stated =
      '{\n  // A comment.\n  "compilerOptions": { "strict": true },\n  "include": ["src"]\n}\n';
    const added = JSON.stringify({
      compilerOptions: { incremental: true, strict: true },
      include: ["src", "generated"],
    });

    expect(configurationDrift(stated, stated)).toBeNull();
    expect(configurationDrift(stated, added)).toEqual(["compilerOptions.incremental", "include"]);
    expect(
      configurationDrift(
        stated,
        JSON.stringify({ compilerOptions: { strict: true }, include: ["src"] }),
      ),
    ).toEqual([]);
  });

  it("fail a configuration by the members a build wrote, and pass one laid out again", () => {
    // A tool that writes the file again with the members the scaffold states has changed
    // nothing the type-check reads, so the step has no failure to report and no next step to
    // name. One that adds a member is told which, and where to state it.
    const scaffold = join(SCAFFOLDS, "next", "tsconfig.json");
    const stated =
      '{\n  // A comment.\n  "compilerOptions": { "strict": true },\n  "include": ["src"]\n}\n';
    const relaid = JSON.stringify({ compilerOptions: { strict: true }, include: ["src"] });
    const added = JSON.stringify({
      compilerOptions: { incremental: true, strict: true },
      include: ["src"],
    });

    expect(configurationFailures(scaffold, stated, stated)).toEqual([]);
    expect(configurationFailures(scaffold, stated, relaid)).toEqual([]);
    expect(configurationFailures(scaffold, stated, added)).toEqual([
      "a command rewrote tsconfig.json (compilerOptions.incremental), so the type-check runs " +
        `under a configuration ${scaffold} does not state. State in the scaffold what the ` +
        "tool adds",
    ]);
  });

  it("start from an application that holds none of what the install brings", () => {
    for (const leg of LEGS) {
      const scaffold = namesIn(manifestAt(SCAFFOLDS, leg.scaffold, "package.json"));

      expect(
        [...scaffold.keys()].filter((name) => name.startsWith("@mountaya/")),
        `${SCAFFOLDS}/${leg.scaffold} names a package of this repository, so the leg's install ` +
          "line would not be what installs it",
      ).toEqual([]);

      // React is the one name both hold: a framework's scaffold installs it with its renderer,
      // and every install line of a React binding repeats it.
      expect(
        installedPackages(leg, packages).filter((name) => scaffold.has(name) && name !== "react"),
        `${SCAFFOLDS}/${leg.scaffold} already holds what the ${leg.name} leg's install line ` +
          "brings, so the line could omit it and the leg would still build",
      ).toEqual([]);
    }
  });

  it("copy an example whose manifest names exactly what the leg installs", () => {
    const withExample = LEGS.filter((leg) => leg.example !== null);

    expect(withExample.length, "no leg builds an example").toBeGreaterThan(3);

    for (const leg of withExample) {
      const path = join("examples", leg.example, "package.json");
      expect(existsSync(join(ROOT, path)), `${path} is missing`).toBe(true);

      const example = namesIn(manifestAt(path));
      const scaffold = namesIn(manifestAt(SCAFFOLDS, leg.scaffold, "package.json"));
      const installed = new Set([...scaffold.keys(), ...installedPackages(leg, packages)]);

      // Both directions. A name the example declares and the leg does not install is a
      // dependency no README line gives a consumer. A name the leg installs and the example
      // does not declare builds here because the workspace hoists it, and nowhere else.
      expect(
        [...example.keys()].filter((name) => !installed.has(name)).sort(),
        `${path} declares what the ${leg.name} leg does not install`,
      ).toEqual([]);
      expect(
        [...installed].filter((name) => !example.has(name)).sort(),
        `the ${leg.name} leg installs what ${path} does not declare`,
      ).toEqual([]);

      // One pin per tool, so a leg and the example it copies build with one toolchain.
      expect(
        [...scaffold]
          .filter(([name, range]) => example.get(name) !== range)
          .map(([name, range]) => `${name}: ${range} here, ${example.get(name)} in the example`),
        `${SCAFFOLDS}/${leg.scaffold} and ${path} pin a tool differently`,
      ).toEqual([]);
    }
  });

  it("copy every example, so each is built from the published packages as well", () => {
    // `build:examples` builds each example against the packages' source. Only a leg builds one
    // from what a consumer installs, so an example no leg copies holds its claims against a
    // tree no consumer has.
    const examples = readdirSync(join(ROOT, "examples"))
      .filter((name) => statSync(join(ROOT, "examples", name)).isDirectory())
      .sort();
    const copied = new Set(LEGS.map((leg) => leg.example));

    expect(examples.filter((name) => !copied.has(name))).toEqual([]);
  });

  it("run the tool and the entry the example's own scripts run", () => {
    for (const leg of LEGS.filter(({ example }) => example !== null)) {
      const { scripts = {} } = manifestAt("examples", leg.example, "package.json");

      // The tool and its first argument, which is the subcommand of a bundler and the entry of
      // a Node program. A script may set a variable before it or pass a flag after it.
      const invocations = leg.commands.map((command) => command.slice(0, 2).join(" "));

      expect(
        invocations.filter(
          (invocation) =>
            ![scripts.build, scripts.dev].some((script) => script?.includes(invocation)),
        ),
        `the ${leg.name} leg runs what neither the \`build\` nor the \`dev\` script of ` +
          `examples/${leg.example} does, so a renamed entry would fail an install and no gate`,
      ).toEqual([]);
    }
  });

  it("leave behind what binds an example to this workspace", () => {
    expect(
      ["package.json", "tsconfig.json", "tsconfig.source.json", "vite.config.ts"]
        .map(isWorkspaceBound)
        .every(Boolean),
    ).toBe(true);
    expect(isWorkspaceBound(join("node_modules", "react", "index.js"))).toBe(true);
    expect(
      ["index.html", "next.config.ts", join("src", "main.ts"), join("src", "package.json")]
        .map(isWorkspaceBound)
        .some(Boolean),
    ).toBe(false);
  });
});

describe("the lists", () => {
  it("print what they hold", () => {
    const checked = LEGS.length + importedEntries().length + probeNames().length + packages.size;

    // Printed on every run, so a list that grows is something a reader sees.
    console.log(countLine(checked));
    expect(checked).toBeGreaterThan(LEGS.length);
  });

  it("DECLARATION_NEEDS names entries a Node leg checks, and needs a leg can observe", () => {
    const typed = new Map(
      LEGS.flatMap((leg) =>
        entriesOf(leg, packages, lists)
          .filter((entry) => entry.typed)
          .map((entry) => [entry.key, entry]),
      ),
    );
    const keys = DECLARATION_NEEDS.map(({ entry }) => entry);

    expect(new Set(keys).size, "DECLARATION_NEEDS names an entry twice").toBe(keys.length);

    for (const { entry, needs, reason } of DECLARATION_NEEDS) {
      expect(typed.has(entry), `${entry} is no entry a Node leg type-checks`).toBe(true);
      expect(needs.length, `${entry} states no need`).toBeGreaterThan(0);
      expect(
        needs.filter((need) => ![CLIENT, DOM, GEOJSON].includes(need)),
        `${entry} states a need the runner cannot observe`,
      ).toEqual([]);

      // A need no leg lacks is one no run can confirm or find stale.
      const name = typed.get(entry)?.name;
      expect(
        needs.filter(
          (need) => !LEGS.some((leg) => leg.entries.includes(name) && leg.lacks.includes(need)),
        ),
        `${entry} states a need no leg that checks it lacks`,
      ).toEqual([]);

      expect(reason.length, `${entry} needs a reason, not a label`).toBeGreaterThan(REASON_FLOOR);
      expect(reason, `${entry}'s reason is not a sentence`).toMatch(/\.$/);
    }
  });

  it("THIRD_PARTY_DIAGNOSTICS names another project's package and the compiler's code", () => {
    const keys = THIRD_PARTY_DIAGNOSTICS.map((entry) => `${entry.package} ${entry.code}`);

    expect(new Set(keys).size, "THIRD_PARTY_DIAGNOSTICS names a diagnostic twice").toBe(
      keys.length,
    );

    for (const entry of THIRD_PARTY_DIAGNOSTICS) {
      expect(
        entry.package.startsWith("@mountaya/"),
        `${entry.package} is a package of this repository: repair its declaration`,
      ).toBe(false);
      expect(entry.code).toMatch(/^TS\d+$/);
      expect(entry.reason.length, `${entry.package} needs a reason`).toBeGreaterThan(REASON_FLOOR);
      expect(entry.reason, `${entry.package}'s reason is not a sentence`).toMatch(/\.$/);
    }
  });

  it("ABSENT_PEER_REFUSALS names a leg that builds, and optional peers its line leaves out", () => {
    const optional = optionalPeers();
    const legs = ABSENT_PEER_REFUSALS.map((entry) => entry.leg);

    expect(new Set(legs).size, "ABSENT_PEER_REFUSALS names a leg twice").toBe(legs.length);

    for (const entry of ABSENT_PEER_REFUSALS) {
      const leg = LEGS.find((candidate) => candidate.name === entry.leg);

      expect(leg, `no leg is named ${entry.leg}`).toBeDefined();
      expect(leg?.commands.length, `${entry.leg} runs no command to refuse`).toBeGreaterThan(0);
      expect(entry.peers.length, `${entry.leg} names no peer`).toBeGreaterThan(0);
      expect(
        entry.peers.filter((peer) => !optional.has(peer)),
        `${entry.leg} names peers no manifest declares as optional`,
      ).toEqual([]);
      expect(
        entry.peers.filter((peer) => installedPackages(leg, packages).includes(peer)),
        `${entry.leg} names peers its install already brings, so the build cannot refuse them`,
      ).toEqual([]);
      expect(entry.reason.length, `${entry.leg} needs a reason`).toBeGreaterThan(REASON_FLOOR);
      expect(entry.reason, `${entry.leg}'s reason is not a sentence`).toMatch(/\.$/);
    }
  });

  it("holds a Node leg to the renderer the elements manifest declares", () => {
    // The control for `rendererFree`: an empty derivation would let a renderer install unseen.
    expect(rendererPackages(packages)).toEqual(
      expect.arrayContaining(["maplibre-gl", "terra-draw"]),
    );
    expect(LEGS.filter((leg) => leg.entries.length > 0).every((leg) => leg.rendererFree)).toBe(
      true,
    );
  });
});
