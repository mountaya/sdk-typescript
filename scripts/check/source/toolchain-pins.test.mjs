import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vite-plus/test";

/**
 * Vite+ is one version, and every tool it is made of is the one it names.
 *
 * `vite` is Vite+'s core under an alias, and Vitest is Vite+'s. A second copy of either is silent: a
 * plugin or a suite that resolves the other Vite reads another module graph, and two Vitests are two
 * `expect`s. npm keeps a nested copy an older lockfile recorded, whatever the manifest says since, so
 * the lockfile is what this reads.
 *
 * The examples are consumers: each declares the Vite a consumer installs, and npm puts theirs beside
 * them. A plugin that resolves `vite` follows it, so theirs is installed beside them too, which npm
 * does only where the root declares the same plugin at another version.
 */

const ROOT = join(import.meta.dirname, "..", "..", "..");
const read = (file) => JSON.parse(readFileSync(join(ROOT, file), "utf8"));

const root = read("package.json");
const lock = read("package-lock.json").packages;
const vitePlus = read("node_modules/vite-plus/package.json");
const core = vitePlus.dependencies.vite;

/** Every workspace's manifest, by its directory. */
const manifests = Object.keys(lock)
  .filter((path) => path !== "" && !path.includes("node_modules/"))
  .map((path) => [path, read(join(path, "package.json"))]);

/** Where the lockfile installs a package, by path. */
const placesOf = (name) =>
  Object.keys(lock).filter(
    (path) => path === `node_modules/${name}` || path.endsWith(`/node_modules/${name}`),
  );

const inExample = (path) => path.startsWith("examples/");

describe("the toolchain", () => {
  it("is the versions vite-plus names, each exact", () => {
    expect(root.devDependencies["vite-plus"]).toBe(vitePlus.version);
    expect(root.devDependencies.vite).toBe(core);
    expect(core).toMatch(/^npm:@voidzero-dev\/vite-plus-core@\d/);
    expect(root.devDependencies.vitest).toBe(vitePlus.dependencies.vitest);
    expect(root.devDependencies["@vitest/coverage-v8"]).toBe(vitePlus.dependencies.vitest);
    expect(`=${root.devDependencies.tsrs}`).toBe(vitePlus.dependencies.tsrs);
  });

  it("is the same in every workspace that names it, the examples apart", () => {
    const named = manifests.flatMap(([path, { dependencies, devDependencies }]) =>
      Object.entries({ ...dependencies, ...devDependencies })
        .filter(([name]) => ["vite", "vite-plus", "vitest"].includes(name))
        .map(([name, version]) => [path, name, version]),
    );

    expect(
      named
        .filter(([path]) => !inExample(path))
        .filter(([, name, version]) => version !== root.devDependencies[name])
        .map((each) => each.join(" ")),
    ).toEqual([]);
    // An example names what a consumer installs.
    expect(named.filter(([path, , version]) => inExample(path) && !/^\^?\d/.test(version))).toEqual(
      [],
    );
    expect(named.some(([path]) => inExample(path))).toBe(true);
  });

  it("is installed once", () => {
    for (const name of ["vite-plus", "vitest", "tsrs", "@voidzero-dev/vite-plus-core"]) {
      expect(placesOf(name).length, name).toBeLessThan(2);
    }
    expect(placesOf("vite").filter((path) => !inExample(path))).toEqual(["node_modules/vite"]);
    expect(lock["node_modules/vite"].name).toBe("@voidzero-dev/vite-plus-core");
  });

  it("leaves each example the Vite it declares, and the plugins that read it", () => {
    const examples = readdirSync(join(ROOT, "examples")).filter(
      (name) =>
        existsSync(join(ROOT, "examples", name, "package.json")) &&
        read(join("examples", name, "package.json")).devDependencies?.vite !== undefined,
    );
    expect(examples.length).toBeGreaterThan(1);

    for (const name of examples) {
      const { devDependencies } = read(join("examples", name, "package.json"));
      const own = (dependency) => lock[`examples/${name}/node_modules/${dependency}`];

      expect(own("vite")?.resolved, name).toMatch(/\/vite\/-\/vite-/);
      for (const plugin of Object.keys(devDependencies).filter((each) =>
        each.startsWith("@vitejs/"),
      )) {
        expect(own(plugin), `${name} resolves ${plugin} beside the root's vite`).toBeDefined();
      }
    }
  });

  it("holds the binaries of the machines the gate runs on", () => {
    // A lockfile written on one machine may leave out the packages of another, which `npm ci` on
    // that other one then runs without.
    for (const name of Object.keys(vitePlus.optionalDependencies).filter((each) =>
      /(?:darwin-arm64|linux-x64-gnu)$/.test(each),
    )) {
      expect(lock, name).toHaveProperty([`node_modules/${name}`]);
    }
    for (const binding of ["@oxlint", "@oxfmt", "@rolldown"]) {
      expect(
        Object.keys(lock).some((path) => new RegExp(`${binding}/[\\w-]*linux-x64-gnu$`).test(path)),
        binding,
      ).toBe(true);
    }
  });
});
