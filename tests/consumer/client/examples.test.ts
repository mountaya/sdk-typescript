/**
 * The program under `examples/client-node`, run.
 *
 * It is the first program the README of `@mountaya/client` shows, quoted byte for byte, and it
 * needs a real key to do anything, so no other gate runs it: a type-check and a comparison of
 * its text hold what it says, and neither holds what it prints. Here the network is a stub that
 * answers as the platform does, and each of the program's ends is driven: the listing it
 * prints, the API error it reports with a failing exit code, and the fault it does not own.
 *
 * The program is imported by its path, since an application has no entry point to resolve, and
 * afresh for each case, since it runs as it loads.
 */

import { join } from "node:path";

import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

const PROGRAM = join(
  import.meta.dirname,
  "..",
  "..",
  "..",
  "examples",
  "client-node",
  "src",
  "main.ts",
);

/** One request the stubbed platform received. */
interface SeenRequest {
  readonly method: string;
  readonly url: string;
}

const requests: SeenRequest[] = [];
const printed: string[] = [];
const reported: string[] = [];
let exitCode: typeof process.exitCode;

/** Stubs the platform with `answer`, and records what it was asked. */
const stubPlatform = (answer: (request: SeenRequest) => Response | Promise<Response>): void => {
  vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const request = new Request(input, init);
    const seen = { method: request.method, url: request.url };

    requests.push(seen);

    return Promise.resolve(answer(seen));
  });
};

beforeEach(() => {
  requests.length = 0;
  printed.length = 0;
  reported.length = 0;
  exitCode = process.exitCode;
  vi.resetModules();
  vi.stubEnv("MOUNTAYA_PUBLISHABLE_KEY", "pk_test_example");
  vi.stubEnv("MOUNTAYA_SECRET_KEY", "sk_test_example");
  vi.spyOn(console, "log").mockImplementation((line: unknown) => {
    printed.push(String(line));
  });
  // Declared: the program reports an API error on the error stream, and the cases read it.
  vi.spyOn(console, "error").mockImplementation((line: unknown) => {
    reported.push(String(line));
  });
});

afterEach(() => {
  // A program that failed set the code for its own process, which here is the suite's.
  process.exitCode = exitCode;
});

test("examples/client-node mints a session, lists the most recently updated itineraries and prints a route in the meters and seconds the API answers in", async () => {
  stubPlatform(({ url }) => {
    if (url.endsWith("/sessions")) {
      return Response.json({
        data: { expires_at: "2999-01-01T00:00:00Z", token: "sess_example", user_id: null },
      });
    }

    if (url.includes("/itineraries")) {
      return Response.json({
        data: [
          { name: "Chamonix to Zermatt", updated_at: "2026-03-04T05:06:07Z" },
          { name: "Tour des Combins", updated_at: "2026-02-01T00:00:00Z" },
        ],
        extensions: { metadata: { pagination: { limit: 5, next_cursor: null } } },
      });
    }

    return Response.json({
      data: { directions: { routes: [{ distance: 12_400.4, duration: 7_260.2 }] } },
    });
  });

  await import(PROGRAM);

  // The route's line holds the API's own figures, each to a whole unit: a client-only program
  // installs no home for a unit conversion, so it converts nothing.
  expect(printed).toEqual([
    "Chamonix to Zermatt, updated 2026-03-04T05:06:07.000Z",
    "Tour des Combins, updated 2026-02-01T00:00:00.000Z",
    "12400 m in 7260 s",
  ]);
  expect(reported).toEqual([]);
  expect(process.exitCode).toBe(exitCode);
  // The secret key mints, and the two reads follow it: three requests, in the program's order.
  expect(requests.map(({ method }) => method)).toEqual(["POST", "GET", "POST"]);
  expect(requests[0]?.url).toMatch(/\/sessions$/);
  expect(requests[1]?.url).toContain("limit=5");
  expect(requests[1]?.url).toContain("sort=-updated_at");
});

test("examples/client-node reports an API error by its status, its code and each entry, and fails its exit code", async () => {
  stubPlatform(() =>
    Response.json(
      {
        errors: [
          { message: "The key is not one this organization issued.", path: ["publishable_key"] },
          { message: "Ask an owner for a key." },
        ],
      },
      { status: 401 },
    ),
  );

  await import(PROGRAM);

  expect(printed).toEqual([]);
  expect(reported[0]).toMatch(/^401\b/);
  expect(reported.slice(1)).toEqual([
    "  publishable_key: The key is not one this organization issued.",
    "  -: Ask an owner for a key.",
  ]);
  expect(process.exitCode).toBe(1);
  // Nothing follows a mint that was refused.
  expect(requests).toHaveLength(1);
});

test("examples/client-node lets a fault that is no API error escape, and reports nothing of it", async () => {
  const fault = new TypeError("the socket closed");

  vi.stubGlobal("fetch", () => Promise.reject(fault));

  await expect(import(PROGRAM)).rejects.toMatchObject({
    name: expect.not.stringMatching(/ApiError$/),
  });
  expect(reported).toEqual([]);
  expect(process.exitCode).toBe(exitCode);
});

test("examples/client-node names the two variables when either is unset, before it asks for anything", async () => {
  vi.stubEnv("MOUNTAYA_SECRET_KEY", undefined);
  stubPlatform(() => Response.json({}));

  await expect(import(PROGRAM)).rejects.toThrow(
    "Set MOUNTAYA_PUBLISHABLE_KEY (pk_…) and MOUNTAYA_SECRET_KEY (sk_…).",
  );
  expect(requests).toEqual([]);
});
