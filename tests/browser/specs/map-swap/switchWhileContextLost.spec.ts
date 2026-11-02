import type { Page } from "@playwright/test";

import { expect, test } from "../../pageErrors.js";
import { serveAndOpen } from "./served.js";

/**
 * A base map and a Street View coverage asked for while the WebGL context is lost, on a real
 * canvas.
 *
 * As the context returns MapLibre sets the style it serialized at the loss over whatever was set
 * since. `MountayaMap` is held here to what it does about it: the base map asked for meanwhile is
 * the one on the map once the context is back, `getTerrain` names it throughout, the call that
 * asked settles once the switch is made, and a coverage first shown meanwhile is on the style
 * that returns. A map destroyed before the switch is made rejects the call, from the `styleload`
 * of the style that returns included.
 */

/** What the page reports of a switch asked for while the context was lost. */
interface SwitchOutcome {
  /** What the facade's listeners heard from the return of the context on. */
  readonly heard: string[];
  /** The layers on the style once the map is idle, by id. */
  readonly layers: string[];
  /** What `getTerrain` named while the context was lost, then once the switch was made. */
  readonly named: (string | null)[];
  /** Whether the call had settled while the context was still lost. */
  readonly whileLost: "fulfilled" | "pending" | "rejected";
}

/** Answers every tile of the coverage empty, so the page asks nothing of another origin. */
const serveCoverageTiles = async (page: Page): Promise<void> => {
  await page.route("https://mts1.googleapis.com/**", (route) =>
    route.fulfill({ body: "", status: 204 }),
  );
};

test("a base-map switch asked for while the context is lost is on the map once the context returns, and the call settles then", async ({
  page,
}) => {
  await serveAndOpen(page);

  const outcome = await page.evaluate(async (): Promise<SwitchOutcome | null> => {
    window.swapProbe.buildOnManifest();
    const map = window.swapProbe.map;
    if (map === undefined) {
      return null;
    }

    await map.whenReady();
    await map.setTerrain("a");
    await new Promise<void>((resolve) => {
      if (map.raw.loaded()) {
        resolve();
      } else {
        map.raw.once("idle", () => resolve());
      }
    });
    const canvas = map.raw.getCanvas();
    const lose = (canvas.getContext("webgl2") ?? canvas.getContext("webgl"))?.getExtension(
      "WEBGL_lose_context",
    );
    if (lose === null || lose === undefined) {
      return null;
    }

    const heard = (event: "webglcontextlost" | "webglcontextrestored"): Promise<void> =>
      new Promise((resolve) => {
        map.raw.once(event, () => resolve());
      });

    const lost = heard("webglcontextlost");
    lose.loseContext();
    await lost;
    await new Promise((resolve) => setTimeout(resolve, 0));

    let state: SwitchOutcome["whileLost"] = "pending";
    const switching = map.setTerrain("b").then(
      () => {
        state = "fulfilled";
      },
      () => {
        state = "rejected";
      },
    );
    await Promise.race([switching, new Promise((resolve) => setTimeout(resolve, 1000))]);
    const whileLost = state;
    const named = [map.getTerrain()];

    window.swapProbe.heard.length = 0;
    const restored = heard("webglcontextrestored");
    lose.restoreContext();
    await restored;
    await switching;
    await map.whenReady();
    named.push(map.getTerrain());

    return {
      heard: window.swapProbe.heard.filter((entry) => entry === "styleload"),
      layers: map.raw.getStyle().layers.map((layer) => layer.id),
      named,
      whileLost,
    };
  });

  // The style the context brings back loads first, then the one the switch asked for.
  expect(outcome).toEqual({
    heard: ["styleload", "styleload"],
    layers: ["background-b"],
    named: ["b", "b"],
    whileLost: "pending",
  });
});

test("a Street View coverage first shown while the context is lost is on the style once the context returns", async ({
  page,
}) => {
  await serveCoverageTiles(page);
  await serveAndOpen(page);

  const outcome = await page.evaluate(async () => {
    window.swapProbe.buildWith({ center: [6.89, 45.86], style: "/styles/a.json", zoom: 11 });
    const map = window.swapProbe.map;
    if (map === undefined) {
      return null;
    }

    await map.whenReady();
    const canvas = map.raw.getCanvas();
    const lose = (canvas.getContext("webgl2") ?? canvas.getContext("webgl"))?.getExtension(
      "WEBGL_lose_context",
    );
    if (lose === null || lose === undefined) {
      return null;
    }

    const heard = (event: "idle" | "webglcontextlost" | "webglcontextrestored"): Promise<void> =>
      new Promise((resolve) => {
        map.raw.once(event, () => resolve());
      });

    const lost = heard("webglcontextlost");
    lose.loseContext();
    await lost;
    await new Promise((resolve) => setTimeout(resolve, 0));

    const thrown = window.swapProbe.thrownBy((drawn) => {
      drawn.setStreetviewCoverage(true, { "raster-saturation": -0.5 });
    });

    const restored = heard("webglcontextrestored");
    lose.restoreContext();
    await restored;
    await heard("idle");

    return {
      layers: map.raw.getStyle().layers.map((layer) => layer.id),
      saturation:
        map.raw.getLayer("sv-coverage-layer") === undefined
          ? null
          : (map.raw.getPaintProperty("sv-coverage-layer", "raster-saturation") ?? null),
      thrown: thrown?.message ?? null,
    };
  });

  expect(outcome).toEqual({
    layers: ["background-a", "sv-coverage-layer"],
    saturation: -0.5,
    thrown: null,
  });
});

test("a map destroyed from the styleload of the style the context brings back, while a switch waits, rejects the call with the package's error", async ({
  page,
}) => {
  await serveAndOpen(page);
  const pageErrors: string[] = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));

  const outcome = await page.evaluate(async () => {
    window.swapProbe.buildOnManifest();
    const map = window.swapProbe.map;
    if (map === undefined) {
      return null;
    }

    await map.whenReady();
    await map.setTerrain("a");
    await new Promise<void>((resolve) => {
      if (map.raw.loaded()) {
        resolve();
      } else {
        map.raw.once("idle", () => resolve());
      }
    });
    const canvas = map.raw.getCanvas();
    const lose = (canvas.getContext("webgl2") ?? canvas.getContext("webgl"))?.getExtension(
      "WEBGL_lose_context",
    );
    if (lose === null || lose === undefined) {
      return null;
    }

    const lost = new Promise<void>((resolve) => {
      map.raw.once("webglcontextlost", () => resolve());
    });
    lose.loseContext();
    await lost;
    await new Promise((resolve) => setTimeout(resolve, 0));

    const settled = map.setTerrain("b").then(
      () => ({ message: null, name: null, state: "fulfilled" }),
      (error: unknown) => ({
        message: error instanceof Error ? error.message : String(error),
        name: error instanceof Error ? error.name : typeof error,
        state: "rejected",
      }),
    );
    // The switch reads the manifest before it waits for the context.
    await new Promise((resolve) => setTimeout(resolve, 500));
    map.on("styleload", () => {
      map.destroy();
    });
    lose.restoreContext();

    return Promise.race([
      settled,
      new Promise<{ message: null; name: null; state: string }>((resolve) =>
        setTimeout(() => resolve({ message: null, name: null, state: "pending" }), 5000),
      ),
    ]);
  });

  expect(outcome).toEqual({
    message: expect.stringContaining(
      "The map was destroyed while a base-map switch waited for its WebGL context to return",
    ),
    name: "MountayaElementsError",
    state: "rejected",
  });
  expect(pageErrors).toEqual([]);
});

test("a base-map switch whose document is on its way as the context is lost is on the map once the context returns, and work queued behind it runs on its style", async ({
  page,
}) => {
  const served = await serveAndOpen(page);
  await page.evaluate(async () => {
    window.swapProbe.buildOnManifest();
    const map = window.swapProbe.map;
    await map?.whenReady();
    await map?.setTerrain("a");
  });
  served.hold("b");

  const running = page.evaluate(async () => {
    const map = window.swapProbe.map;
    if (map === undefined) {
      return null;
    }

    const canvas = map.raw.getCanvas();
    const lose = (canvas.getContext("webgl2") ?? canvas.getContext("webgl"))?.getExtension(
      "WEBGL_lose_context",
    );
    if (lose === null || lose === undefined) {
      return null;
    }

    const heard = (event: "style.load" | "webglcontextlost"): Promise<void> =>
      new Promise((resolve) => {
        map.raw.once(event, () => resolve());
      });

    let state = "pending";
    const switching = map.setTerrain("b").then(
      () => {
        state = "fulfilled";
      },
      (error: unknown) => {
        state = `rejected: ${String(error)}`;
      },
    );
    // The switch has read the manifest and asked the renderer for its document, which is held.
    await new Promise((resolve) => setTimeout(resolve, 300));
    window.swapProbe.heard.length = 0;
    map.events.afterStyleLoad(() => {
      window.swapProbe.heard.push("queued work");
    });

    const lost = heard("webglcontextlost");
    lose.loseContext();
    await lost;
    // The document is let through from here, and lands on a renderer with no context: MapLibre
    // builds a style from it, which the style it kept aside replaces as the context returns.
    const landed = heard("style.load");
    window.swapProbe.heard.push("context lost");
    await Promise.race([landed, new Promise((resolve) => setTimeout(resolve, 3000))]);
    const named = [map.getTerrain()];
    const whileLost = state;

    lose.restoreContext();
    await switching;
    await map.whenReady();
    named.push(map.getTerrain());

    return {
      heard: window.swapProbe.heard.filter(
        (entry) => entry === "styleload" || entry === "queued work",
      ),
      layers: map.raw.getStyle().layers.map((layer) => layer.id),
      named,
      reloading: map.events.isStyleReloading(),
      state,
      whileLost,
    };
  });
  await page.waitForFunction(() => window.swapProbe.heard.includes("context lost"));
  served.release("b");

  // The style the context brings back loads first, then the one the switch asked for, and the
  // work queued behind the switch runs as that second style loads.
  expect(await running).toEqual({
    heard: ["styleload", "styleload", "queued work"],
    layers: ["background-b"],
    named: ["b", "b"],
    reloading: false,
    state: "fulfilled",
    whileLost: "pending",
  });
});
