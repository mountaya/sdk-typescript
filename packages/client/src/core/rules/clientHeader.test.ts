import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { describe, expect, it } from "vitest";

import packageJson from "../../../package.json" with { type: "json" };
import { CLIENT_HEADER_VALUE, CLIENT_VERSION } from "./clientHeader.js";
import type { MountayaTransport } from "./transport.js";

/** The directory the build writes, beside `src`. */
const DIST = join(import.meta.dirname, "..", "..", "..", "dist");

/**
 * isTransportModule narrows a module loaded by its address to one that publishes the transport.
 *
 * The module is `unknown` because the compiler never follows the address: what the build wrote
 * is what is under test, and the suite type-checks before any build.
 */
const isTransportModule = (
  module: unknown,
): module is { readonly MountayaTransport: typeof MountayaTransport } =>
  typeof module === "object" &&
  module !== null &&
  "MountayaTransport" in module &&
  typeof module.MountayaTransport === "function";

describe("what every request names the SDK as", () => {
  it("is the SDK's name and this package's version, as its manifest states it", () => {
    // The package's own version, which a release moves, and never the contract tag it speaks.
    expect(CLIENT_VERSION).toBe(packageJson.version);
    expect(CLIENT_HEADER_VALUE).toBe(`mountaya-typescript/${packageJson.version}`);
  });

  it("is carried by what the build writes, which reads no manifest at run time", async () => {
    // The version is read from the manifest as the build runs, so a release that moves it moves
    // the header too. A build that left the read to run time would hand a bundler a path out of
    // `dist`, and one that dropped it would send a header naming no version.
    const entry = join(DIST, "index.js");
    expect(existsSync(entry), "dist/index.js is missing: run the build first").toBe(true);

    const built: unknown = await import(pathToFileURL(entry).href);
    if (!isTransportModule(built)) {
      throw new Error("dist/index.js publishes no MountayaTransport");
    }

    let sent: Headers | undefined;
    const transport = new built.MountayaTransport({
      credential: { publishableKey: "pk_1" },
      fetch: async (_url, init) => {
        sent = new Headers(init?.headers);

        return new Response(JSON.stringify({ data: [] }), {
          headers: { "content-type": "application/json" },
        });
      },
    });

    await transport.request({
      idempotent: true,
      method: "GET",
      operationId: "getActivities",
      path: "/v1/activities",
      surface: "rest",
    });

    expect(sent?.get("X-Mountaya-Client")).toBe(`mountaya-typescript/${packageJson.version}`);

    // And no built module names the manifest as a module to load, under either module system.
    const loadsManifest = /(?:\bfrom\s*|\brequire\(\s*|\bimport\(\s*)["'][^"']*package\.json["']/;
    const modules = readdirSync(DIST, { recursive: true, encoding: "utf8" }).filter((file) =>
      /\.c?js$/.test(file),
    );
    expect(modules.length).toBeGreaterThan(0);
    expect(
      modules.filter((file) => loadsManifest.test(readFileSync(join(DIST, file), "utf8"))),
    ).toEqual([]);
  });
});
