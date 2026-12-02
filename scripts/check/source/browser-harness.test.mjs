import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createServer } from "vite";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { HARNESS_RELOAD_VARIABLE, harnessConfig } from "../../../tests/browser/viteHarness.ts";

/**
 * A browser harness is served so that a spec's page stays the page it loaded.
 *
 * The harnesses serve the packages from source, so every file under `packages` is a file a
 * harness page was built from. With Vite's update channel on, a save of any of them during a
 * run tells every open page to reload, and the spec on that page fails on a surface that is
 * starting again: a failure of the run's surroundings, reported against the spec.
 *
 * `tests/browser/viteHarness.ts` turns the channel off and keeps the watcher. Both halves are
 * held here, on a server built from the harness's own configuration with no port of its own:
 * a saved file sends a page nothing, and the module it changed is transformed again the next
 * time a page asks for it. No browser is started, and no harness.
 */

const roots = [];
const servers = [];

afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => server.close()));

  for (const root of roots.splice(0)) {
    rmSync(root, { force: true, recursive: true });
  }
});

/** A directory to serve, holding one page and the module it loads. */
const servedRoot = () => {
  // The real path, since the watcher reports a changed file by it.
  const root = realpathSync(mkdtempSync(join(tmpdir(), "browser-harness-")));

  roots.push(root);
  mkdirSync(join(root, "src"));
  writeFileSync(join(root, "index.html"), '<script type="module" src="/src/entry.ts"></script>\n');
  writeFileSync(join(root, "src", "entry.ts"), "export const served: number = 1;\n");

  return root;
};

/**
 * A dev server built from the harness's configuration, behind no port: the harness's `server`
 * options stand as written, with the listener taken out.
 */
const serve = async (root) => {
  const config = harnessConfig(root, 0);
  const server = await createServer({
    ...config,
    appType: "custom",
    configFile: false,
    logLevel: "silent",
    server: { ...config.server, middlewareMode: true, port: undefined, strictPort: false },
  });

  servers.push(server);

  return server;
};

/** Saves a served module with new text and tells the server's watcher, as a save does. */
const save = (server, file, text) => {
  writeFileSync(file, text);
  server.watcher.emit("change", file);
};

describe("a harness page, when a file it was built from is saved", () => {
  it("is sent nothing, and the next page to ask is served the module as it now reads", async () => {
    const root = servedRoot();
    const server = await serve(root);
    const entry = join(root, "src", "entry.ts");
    const sent = vi.spyOn(server.environments.client.hot, "send");

    expect((await server.transformRequest("/src/entry.ts"))?.code).toContain("served = 1");

    save(server, entry, "export const served: number = 2;\n");

    // The watcher is live: the module the save changed is read again.
    await vi.waitFor(async () => {
      expect((await server.transformRequest("/src/entry.ts"))?.code).toContain("served = 2");
    });

    // And the update channel is not: no page is told to take the module or to start again.
    expect(sent.mock.calls.map(([payload]) => payload)).toEqual([]);
  });

  it("is served by a configuration that states the channel off and leaves the watcher alone", () => {
    const { server } = harnessConfig("fixtures/studio-edit", 4102);

    expect(server?.hmr).toBe(false);
    // `watch: null` would stop the reloads too, and serve a saved module by its text before the save.
    expect(server && "watch" in server).toBe(false);
    expect(server?.port).toBe(4102);
    expect(server?.strictPort).toBe(true);
  });
});

describe("a session a person drives by hand", () => {
  it("turns the reloads on by the harness's variable, and by no other value of it", () => {
    expect(HARNESS_RELOAD_VARIABLE).toBe("MOUNTAYA_HARNESS_RELOAD");

    vi.stubEnv(HARNESS_RELOAD_VARIABLE, "1");
    expect(harnessConfig("fixtures/studio-edit", 4102).server?.hmr).toBe(true);

    for (const value of ["0", "true", ""]) {
      vi.stubEnv(HARNESS_RELOAD_VARIABLE, value);
      expect(harnessConfig("fixtures/studio-edit", 4102).server?.hmr, value).toBe(false);
    }
  });
});
