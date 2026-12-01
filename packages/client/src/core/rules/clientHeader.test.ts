import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { describe, expect, it } from "vite-plus/test";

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

/**
 * The form the API reads a version in (`transport.client-header`): `MAJOR.MINOR.PATCH`, each part
 * one to nine ASCII digits with no leading zero but a lone `0`. A version in any other form, a
 * prerelease's or a build's suffix among them, reads as this SDK with no version.
 */
const releaseVersion = /^(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})$/;

describe("what every request names the SDK as", () => {
  it("is the SDK's name and this package's version, as its manifest states it", () => {
    // The package's own version, which a release moves, and never the contract tag it speaks.
    expect(CLIENT_VERSION).toBe(packageJson.version);
    expect(CLIENT_HEADER_VALUE).toBe(`mountaya-typescript/${packageJson.version}`);
  });

  it("names a version in the form the API reads", () => {
    // The manifest's version reaches the header verbatim, inlined by the build with no step of
    // its own between the two, so this is where a version the API cannot read is refused.
    expect(CLIENT_VERSION).toMatch(releaseVersion);
  });

  it("holds a version to three parts of one to nine digits, with no leading zero", () => {
    for (const version of ["0.0.0", "0.2.0", "1.10.0", "999999999.999999999.999999999"]) {
      expect(version, version).toMatch(releaseVersion);
    }

    for (const version of [
      "0.2.0-SNAPSHOT",
      "1.2.0-rc.1",
      "1.2.0+build.7",
      "v0.2.0",
      "01.2.0",
      "1.02.0",
      "1.2",
      "1.2.0.0",
      "1000000000.0.0",
      "1.2.0\n",
      "",
    ]) {
      expect(version, JSON.stringify(version)).not.toMatch(releaseVersion);
    }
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
