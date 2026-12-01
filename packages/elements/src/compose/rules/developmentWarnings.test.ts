// @vitest-environment happy-dom

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { runInNewContext } from "node:vm";

import ts from "@typescript/typescript6";
import { afterEach, describe, expect, test, vi } from "vite-plus/test";

/**
 * Each warning is said once per page, held by a flag at module scope, so every case below loads
 * the module afresh rather than inheriting the flag of whichever case ran first.
 */
const load = async () => {
  vi.resetModules();

  return import("./developmentWarnings.js");
};

/**
 * The package's name, joined into the one address below that names a file inside it, so that no
 * line here reads as a specifier of an entry point the package does not publish.
 */
const PACKAGE = "@mountaya/elements";

/** The address the worker's specifier makes when it is joined onto a chunk as it is written. */
const UNREWRITTEN = "https://app.example/assets/@mountaya/elements/maplibre-worker.mjs";

/** A canvas in the document, placed the way the given `position` says. */
const canvasPlaced = (position: string): HTMLCanvasElement => {
  const canvas = document.createElement("canvas");
  canvas.style.position = position;
  document.body.append(canvas);

  return canvas;
};

/** The one module the warnings import: the rule that reads the build mode. */
const BUILD_MODE_RULE = "../../rules/inDevelopment.js";

/** The module as the suite itself loads it, which is what a build's copy is held to. */
type DevelopmentWarnings = typeof import("./developmentWarnings.js");

/** Whether a node is the member expression every bundler replaces: `process.env.NODE_ENV`. */
const isNodeEnv = (node: ts.Node): boolean =>
  ts.isPropertyAccessExpression(node) &&
  node.name.text === "NODE_ENV" &&
  ts.isPropertyAccessExpression(node.expression) &&
  node.expression.name.text === "env" &&
  ts.isIdentifier(node.expression.expression) &&
  node.expression.expression.text === "process";

/**
 * A bundler's `define`: each `process.env.NODE_ENV` in the module becomes the literal the build
 * states, which is all Vite, webpack, esbuild and Rollup's replace plugin do to the name. None of
 * them gives a browser a `process` global.
 */
const defineNodeEnv =
  (mode: string): ts.TransformerFactory<ts.SourceFile> =>
  (context) =>
  (file) => {
    const visit = (node: ts.Node): ts.Node =>
      isNodeEnv(node)
        ? context.factory.createStringLiteral(mode)
        : ts.visitEachChild(node, visit, context);

    return ts.visitEachChild(file, visit, context);
  };

/**
 * inBrowser evaluates the module the way a page does: with a document and computed styles, and
 * with no `process` global, which is the half of a browser that running the module under Node
 * cannot show.
 *
 * @param mode The mode a bundler stated, or `undefined` for a page with no build step, where
 *   nothing replaced the name.
 * @returns The module's exports, and the `console.warn` it was given.
 */
const inBrowser = (mode: "development" | "production" | undefined) => {
  const warn = vi.fn();

  /**
   * Evaluates one module of the package as a bundle holds it, the build mode replaced in it as
   * in every other, and answers its exports. The warnings read the build mode through the
   * package's own rule, so that module is evaluated the same way when they ask for it.
   */
  const evaluate = (path: string): Record<string, unknown> => {
    const source = readFileSync(join(import.meta.dirname, path), "utf8");
    const { outputText } = ts.transpileModule(source, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
      transformers: mode === undefined ? {} : { before: [defineNodeEnv(mode)] },
    });
    const exports: Record<string, unknown> = {};
    runInNewContext(outputText, {
      URL,
      console: { warn },
      document,
      exports,
      getComputedStyle: (element: Element) => getComputedStyle(element),
      require: (specifier: string) => {
        if (specifier !== BUILD_MODE_RULE) {
          throw new Error(`developmentWarnings.ts imports ${specifier}, which this page has not`);
        }

        return evaluate(BUILD_MODE_RULE.replace(/\.js$/, ".ts"));
      },
    });

    return exports;
  };

  const exports: Partial<DevelopmentWarnings> = evaluate("developmentWarnings.ts");

  return { exports, warn };
};

afterEach(() => {
  // The case that takes the document away puts it back before the canvases are cleared.
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

test.each([
  ["a chunk beside hashed assets", UNREWRITTEN],
  [
    "a bundle a CDN built of the package",
    "https://cdn.example/@mountaya/elements@0.1.0/es2022/@mountaya/elements/maplibre-worker.mjs",
  ],
])("a worker address no bundler rewrote is recognised: %s", async (_label, href) => {
  const { isUnrewrittenWorkerUrl } = await load();

  expect(isUnrewrittenWorkerUrl(href)).toBe(true);
});

test.each([
  ["an emitted asset under a hashed name", "https://app.example/assets/maplibre-worker-B1x9.mjs"],
  [
    "the installed package's own file, as a development server resolves the specifier",
    `http://localhost:5173/node_modules/${PACKAGE}/dist/maplibre-worker.mjs`,
  ],
  [
    "a linked package's own file, served by its path on disk",
    "http://localhost:5173/@fs/work/packages/elements/dist/maplibre-worker.mjs",
  ],
  ["an address that is no URL at all", "maplibre-worker.mjs"],
])("a worker address a bundler resolved is left alone: %s", async (_label, href) => {
  const { isUnrewrittenWorkerUrl } = await load();

  expect(isUnrewrittenWorkerUrl(href)).toBe(false);
});

test("an unrewritten worker address warns once, naming the address and the way out", async () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const { warnOnUnrewrittenWorker } = await load();

  warnOnUnrewrittenWorker(UNREWRITTEN);
  warnOnUnrewrittenWorker(UNREWRITTEN);

  expect(warn).toHaveBeenCalledOnce();
  expect(warn).toHaveBeenCalledWith(expect.stringContaining(UNREWRITTEN));
  expect(warn).toHaveBeenCalledWith(expect.stringContaining("setWorkerUrl"));
});

test("a browser with no `URL.canParse` reads the address all the same", async () => {
  // Chrome before 120 and Safari before 17 have no `URL.canParse`, and the package's compile
  // target admits both. The probe runs inside the map's constructor, so a throw here is a map
  // that cannot be built in development.
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const own = Object.getOwnPropertyDescriptor(URL, "canParse");
  Object.defineProperty(URL, "canParse", { configurable: true, value: undefined });

  try {
    const { isUnrewrittenWorkerUrl, warnOnUnrewrittenWorker } = await load();

    expect(() => warnOnUnrewrittenWorker(UNREWRITTEN)).not.toThrow();
    expect(warn).toHaveBeenCalledOnce();
    expect(isUnrewrittenWorkerUrl("maplibre-worker.mjs")).toBe(false);
  } finally {
    if (own) {
      Object.defineProperty(URL, "canParse", own);
    } else {
      Reflect.deleteProperty(URL, "canParse");
    }
  }
});

test("a worker address a bundler resolved says nothing", async () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const { warnOnUnrewrittenWorker } = await load();

  warnOnUnrewrittenWorker("https://app.example/assets/maplibre-worker-B1x9.mjs");

  expect(warn).not.toHaveBeenCalled();
});

test("an unrewritten worker address says nothing outside a browser", async () => {
  // Under Node the specifier joins onto a `file:` address, and no worker is ever started there.
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.stubGlobal("document", undefined);
  const { warnOnUnrewrittenWorker } = await load();

  warnOnUnrewrittenWorker(UNREWRITTEN);

  expect(warn).not.toHaveBeenCalled();
});

test("a canvas the stylesheet never placed warns once, naming the import", async () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const { warnOnMissingStylesheet } = await load();

  warnOnMissingStylesheet(canvasPlaced("static"));
  warnOnMissingStylesheet(canvasPlaced("static"));

  expect(warn).toHaveBeenCalledOnce();
  expect(warn).toHaveBeenCalledWith(expect.stringContaining("@mountaya/elements/styles.css"));
});

test("a canvas the stylesheet placed says nothing", async () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const { warnOnMissingStylesheet } = await load();

  warnOnMissingStylesheet(canvasPlaced("absolute"));

  expect(warn).not.toHaveBeenCalled();
});

test("a canvas that is not in the document says nothing", async () => {
  // A map built in a container that is not attached yet has no computed placement to read: the
  // browser answers an empty position for it whether or not the stylesheet is loaded.
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const { warnOnMissingStylesheet } = await load();

  warnOnMissingStylesheet(document.createElement("canvas"));

  expect(warn).not.toHaveBeenCalled();

  // And the page's one warning is still to be said, for the map that is attached.
  warnOnMissingStylesheet(canvasPlaced("static"));

  expect(warn).toHaveBeenCalledOnce();
});

/**
 * A container in the document whose box the browser lays out at the given size, or that it lays
 * out to no box at all: one under a `display: none` ancestor, such as a closed dialog or a tab
 * panel not shown, reads 0 on both sides and lists no client rectangle.
 */
const containerSized = (width: number, height: number, laidOut = true): HTMLElement => {
  const container = document.createElement("div");
  Object.defineProperty(container, "clientWidth", { value: width });
  Object.defineProperty(container, "clientHeight", { value: height });
  // The probe reads how many rectangles the box lists, and nothing else of them.
  Object.defineProperty(container, "getClientRects", {
    value: () => ({ length: laidOut ? 1 : 0 }),
  });
  document.body.append(container);

  return container;
};

test.each([
  ["no height", 640, 0, "has no height,"],
  ["no width", 0, 400, "has no width,"],
  ["neither", 0, 0, "has no height and no width,"],
])(
  "a container with %s warns once, naming what it lacks",
  async (_label, width, height, quoted) => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { warnOnCollapsedContainer } = await load();

    warnOnCollapsedContainer(containerSized(width, height));
    warnOnCollapsedContainer(containerSized(width, height));

    expect(warn).toHaveBeenCalledOnce();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining(quoted));
  },
);

test("a container with a box says nothing, and neither does one outside the document", async () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const { warnOnCollapsedContainer } = await load();

  warnOnCollapsedContainer(containerSized(640, 400));
  warnOnCollapsedContainer(document.createElement("div"));

  expect(warn).not.toHaveBeenCalled();
});

test("a container in the document the page lays out to no box says nothing", async () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const { warnOnCollapsedContainer } = await load();

  warnOnCollapsedContainer(containerSized(0, 0, false));

  expect(warn).not.toHaveBeenCalled();
});

test("neither warning is said in a production build", async () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.stubEnv("NODE_ENV", "production");
  const { warnOnCollapsedContainer, warnOnMissingStylesheet, warnOnUnrewrittenWorker } =
    await load();

  warnOnUnrewrittenWorker(UNREWRITTEN);
  warnOnMissingStylesheet(canvasPlaced("static"));
  warnOnCollapsedContainer(containerSized(0, 0));

  expect(warn).not.toHaveBeenCalled();
});

describe("in a browser, where no bundler defines a `process` global", () => {
  test("a production bundle says neither warning", () => {
    const { exports, warn } = inBrowser("production");

    exports.warnOnUnrewrittenWorker?.(UNREWRITTEN);
    exports.warnOnMissingStylesheet?.(canvasPlaced("static"));

    expect(warn).not.toHaveBeenCalled();
  });

  test("a development bundle says both", () => {
    const { exports, warn } = inBrowser("development");

    exports.warnOnUnrewrittenWorker?.(UNREWRITTEN);
    exports.warnOnMissingStylesheet?.(canvasPlaced("static"));

    expect(warn).toHaveBeenCalledTimes(2);
  });

  test("a page with no build step says both", () => {
    // Nothing replaced the name there, so reading it finds no `process` at all. That page is a
    // developer's, and a module served from a CDN is the setup the worker warning exists for.
    const { exports, warn } = inBrowser(undefined);

    exports.warnOnUnrewrittenWorker?.(UNREWRITTEN);
    exports.warnOnMissingStylesheet?.(canvasPlaced("static"));

    expect(warn).toHaveBeenCalledTimes(2);
  });
});
