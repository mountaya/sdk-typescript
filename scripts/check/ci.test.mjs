import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vite-plus/test";

import { ciTaskNodesOf, ENVIRONMENT, nodeFloorOf, nodePinOf, planFor, STEPS } from "./ci.mjs";

/**
 * What `npm run ci` runs, and on which Node, held on the plan rather than on a run.
 *
 * A run installs, builds, reaches the registry and drives a browser, which is minutes and the
 * network, so the suite holds the decision a run acts on: which steps a version takes, and which
 * versions, manifests, pins and checkouts it refuses. A step that silently left the plan would
 * leave a push checked by less than its author believes, with every remaining step green.
 */

/** A manifest stating a floor, and the pin above it: the two ends a run is started on. */
const manifest = { engines: { node: ">=24.0.0" } };

/** What a run reads where the contract checkout is present and `mise.toml` pins the ceiling. */
const ready = { contractMissing: [], manifest, pinnedNode: "26.9.0" };

/** The labels of the steps a plan runs, in order. */
const labelsOf = (plan) => plan.steps.map((step) => step.label);

/** The repository's own root manifest and `mise.toml`, which the controls below read. */
const root = join(import.meta.dirname, "..", "..");
const rootManifest = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const rootMise = readFileSync(join(root, "mise.toml"), "utf8");

describe("the Node floor", () => {
  it("is the release a `>=MAJOR.MINOR.PATCH` engines.node names", () => {
    expect(nodeFloorOf({ engines: { node: ">=22.18.0" } })).toBe("22.18.0");
    expect(nodeFloorOf({ engines: { node: ">=9.11.2", npm: ">=10" } })).toBe("9.11.2");
  });

  it.each([
    ["no manifest", undefined],
    ["no engines", {}],
    ["no engines.node", { engines: { npm: ">=10" } }],
    ["a caret", { engines: { node: "^22.18.0" } }],
    ["a major alone", { engines: { node: ">=22" } }],
    ["a union of ranges", { engines: { node: ">=22.18.0 || >=24.0.0" } }],
    ["a space after the operator", { engines: { node: ">= 22.18.0" } }],
    ["one that is no string", { engines: { node: 22 } }],
  ])("is none for %s", (_what, listed) => {
    expect(nodeFloorOf(listed)).toBeUndefined();
  });

  it("is stated by this repository's manifest, as an exact release", () => {
    // The control on every plan below: the reader over the real manifest answers the floor the
    // packaging gate holds every package's `engines.node` to.
    expect(nodeFloorOf(rootManifest)).toMatch(/^\d+\.\d+\.\d+$/);
  });

  it("is a release that runs a TypeScript file with no flag, as the Node examples do", () => {
    // An example whose `dev` script is `node src/main.ts`, and the README lines that quote it,
    // rely on Node stripping types by default: from 22.18.0 in the 22 line and 23.6.0 in 23. A
    // floor below that is a supported Node on which the documented command fails with
    // ERR_UNKNOWN_FILE_EXTENSION.
    const examples = join(root, "examples");
    const runsTypeScript = readdirSync(examples).filter((name) => {
      const path = join(examples, name, "package.json");

      if (!existsSync(path)) {
        return false;
      }

      const dev = JSON.parse(readFileSync(path, "utf8")).scripts?.dev ?? "";

      return /^node\s+\S+\.[cm]?ts\b/.test(dev);
    });
    const floor = nodeFloorOf(rootManifest);
    const [major, minor] = floor.split(".").map(Number);
    const strips = major >= 24 || (major === 23 && minor >= 6) || (major === 22 && minor >= 18);

    // The control: the examples this rule exists for are found.
    expect(runsTypeScript).toEqual(expect.arrayContaining(["client-node", "studio-node"]));
    expect(strips, `the floor ${floor} cannot run ${runsTypeScript.join(", ")}`).toBe(true);
  });
});

describe("the Node pin", () => {
  it("is the exact release a plain line under [tools] names, whatever follows the table", () => {
    expect(nodePinOf('[tools]\nnode = "26.9.0"\nnpm = "11.19.1"\n')).toBe("26.9.0");
    expect(nodePinOf('# A comment.\n[tools]\n# Why.\nnode = "26.9.0"\n\n[tasks.ci]\n')).toBe(
      "26.9.0",
    );
    expect(nodePinOf('min_version = "2026.9.15"\n\n[tools]\nnode = "26.10.0"\n')).toBe("26.10.0");
  });

  it("is none where the file pins no exact release under [tools]", () => {
    expect(nodePinOf(undefined)).toBeUndefined();
    expect(nodePinOf("")).toBeUndefined();
    expect(nodePinOf('[tools]\nnode = "26"\n')).toBeUndefined();
    expect(nodePinOf('[tools]\nnode = "lts"\n')).toBeUndefined();
    expect(nodePinOf('[tools]\nnode = { version = "26.9.0" }\n')).toBeUndefined();
    expect(nodePinOf('[tools]\nnpm = "11.19.1"\n\n[env]\nnode = "26.9.0"\n')).toBeUndefined();
  });

  it("is pinned by this repository's mise.toml, at or above the floor", () => {
    const pin = nodePinOf(rootMise);

    expect(pin).toMatch(/^\d+\.\d+\.\d+$/);
    expect(nodeFloorOf(rootManifest).localeCompare(pin, undefined, { numeric: true })).toBeLessThan(
      1,
    );
  });
});

describe("the ci task's Nodes", () => {
  it("are each `node@<version>` its table names, in order, and no other table's", () => {
    const toml = [
      "[tools]",
      'node = "26.9.0"',
      "",
      "[tasks.ci]",
      "run = [",
      "  \"mise exec node@22.18.0 -- sh -c 'npm run ci'\",",
      '  "npm run ci",',
      "]",
      "",
      '[tasks."ci:quick"]',
      'run = "mise exec node@20.0.0 -- npm run lint:code"',
    ].join("\n");

    expect(ciTaskNodesOf(toml)).toEqual(["22.18.0"]);
    expect(ciTaskNodesOf('[tasks.ci]\nrun = "mise exec node@24.0.0 -- npm run ci"\n')).toEqual([
      "24.0.0",
    ]);
  });

  it("are none where the task runs on the pin alone, or there is no ci task", () => {
    expect(ciTaskNodesOf('[tasks.ci]\nrun = "npm run ci"\n')).toEqual([]);
    expect(ciTaskNodesOf('[tools]\nnode = "26.9.0"\n')).toEqual([]);
    expect(ciTaskNodesOf(undefined)).toEqual([]);
  });
});

describe("a run on the ceiling", () => {
  it("takes every step, the install first and the registry last", () => {
    const plan = planFor({ ...ready, node: "26.9.0" });

    expect(plan.refusal).toBeUndefined();
    expect(plan.leg).toBe("ceiling");
    expect(plan.others).toEqual(["24.0.0"]);
    expect(labelsOf(plan)).toEqual(STEPS.map((step) => step.label));
    expect(labelsOf(plan)[0]).toBe("npm ci");
    expect(labelsOf(plan).at(-1)).toBe("npm run test:install");
  });
});

describe("a run on the floor", () => {
  it("takes the install, verify and the examples, and leaves the registry to the ceiling", () => {
    const plan = planFor({ ...ready, node: "24.0.0" });

    expect(plan.leg).toBe("floor");
    expect(plan.others).toEqual(["26.9.0"]);
    expect(labelsOf(plan)).toEqual([
      "npm ci",
      "npm run verify",
      "npm run lint:examples",
      "npm run build:examples",
    ]);
  });

  it("compares the two ends by number, so a floor whose minor is longer is still below the pin", () => {
    const plan = planFor({
      ...ready,
      manifest: { engines: { node: ">=26.9.0" } },
      node: "26.9.0",
      pinnedNode: "26.10.0",
    });

    expect(plan.refusal).toBeUndefined();
    expect(plan.leg).toBe("floor");
  });
});

describe("a floor that is the pin", () => {
  it("is the floor and the ceiling at once, and takes every step", () => {
    const plan = planFor({ ...ready, manifest: { engines: { node: ">=26.9.0" } }, node: "26.9.0" });

    expect(plan.leg).toBe("floor and ceiling");
    expect(plan.others).toEqual([]);
    expect(plan.steps).toEqual(STEPS);
  });
});

describe("a refusal", () => {
  it("meets a Node that is neither end, and names both", () => {
    const plan = planFor({ ...ready, node: "25.1.0" });

    expect(plan.steps).toBeUndefined();
    expect(plan.refusal).toContain("Node 25.1.0 is not a version this repository runs on");
    expect(plan.refusal).toContain("(24.0.0, 26.9.0)");
    expect(plan.refusal).toContain("mise run ci");
    expect(plan.refusal).toContain("mise exec node@24.0.0 -- npm run ci");
  });

  it("meets a patch of the pin the pin does not name, since the pin is an exact release", () => {
    expect(planFor({ ...ready, node: "26.9.1" }).refusal).toContain(
      "Node 26.9.1 is not a version this repository runs on",
    );
  });

  it.each([
    ["no engines.node", {}],
    ["a caret", { engines: { node: "^24.0.0" } }],
    ["a major alone", { engines: { node: ">=24" } }],
  ])("meets a manifest with %s", (_what, listed) => {
    expect(planFor({ ...ready, manifest: listed, node: "26.9.0" }).refusal).toContain(
      "The root manifest's `engines.node` states no exact floor",
    );
  });

  it("meets a mise.toml that pins no exact Node", () => {
    const plan = planFor({ ...ready, node: "26.9.0", pinnedNode: undefined });

    expect(plan.steps).toBeUndefined();
    expect(plan.refusal).toContain("`mise.toml` pins no exact Node under `[tools]`");
  });

  it("meets a floor above the pin, naming both", () => {
    const plan = planFor({
      ...ready,
      manifest: { engines: { node: ">=26.10.0" } },
      node: "26.10.0",
    });

    expect(plan.steps).toBeUndefined();
    expect(plan.refusal).toContain(
      "The floor `engines.node` states (26.10.0) is above the Node `mise.toml` pins",
    );
    expect(plan.refusal).toContain("(26.9.0)");
  });

  it("meets a contract checkout that is missing what the gates read, each path named", () => {
    const plan = planFor({
      ...ready,
      contractMissing: ["VERSION", "sdk/registry.yaml"],
      node: "26.9.0",
    });

    expect(plan.steps).toBeUndefined();
    expect(plan.refusal).toContain("    ../schemas/VERSION");
    expect(plan.refusal).toContain("    ../schemas/sdk/registry.yaml");
  });

  it("meets a skills checkout that is missing, the path named", () => {
    const plan = planFor({ ...ready, node: "26.9.0", skillsMissing: true });

    expect(plan.steps).toBeUndefined();
    expect(plan.refusal).toContain("    ../ai/skills");
  });

  it("names the version before the checkout, since switching Node is the first fix", () => {
    expect(planFor({ ...ready, contractMissing: ["VERSION"], node: "20.0.0" }).refusal).toContain(
      "Node 20.0.0 is not a version",
    );
  });

  it("is worded with no em dash", () => {
    const refusals = [
      planFor({ ...ready, node: "20.0.0" }).refusal,
      planFor({ ...ready, manifest: {}, node: "20.0.0" }).refusal,
      planFor({ ...ready, node: "20.0.0", pinnedNode: undefined }).refusal,
      planFor({ ...ready, manifest: { engines: { node: ">=30.0.0" } }, node: "20.0.0" }).refusal,
      planFor({ ...ready, contractMissing: ["VERSION"], node: "24.0.0" }).refusal,
      planFor({ ...ready, node: "24.0.0", skillsMissing: true }).refusal,
    ];

    expect(refusals.every((refusal) => typeof refusal === "string")).toBe(true);
    expect(refusals.join("\n")).not.toContain("\u2014");
  });
});

describe("the environment every step runs under", () => {
  it("is CI, so the contract gates refuse a missing checkout rather than tolerating it", () => {
    // `scripts/check/contract/contract-checkout.test.mjs` and
    // `scripts/check/contract/conformance.test.mjs` compare the variable to this exact string.
    expect(ENVIRONMENT.CI).toBe("true");
  });

  it("reads no cached pass, so the floor cannot replay the ceiling's", () => {
    expect(ENVIRONMENT.GATE_CACHE).toBe("off");
  });
});
