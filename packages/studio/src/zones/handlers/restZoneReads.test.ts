import { afterEach, describe, expect, test, vi } from "vite-plus/test";

import { MountayaForbiddenError, MountayaNotFoundError } from "@mountaya/client";

import { fakeStudioClient } from "../../../test/clientTestHelpers.js";
import { fetchZone, removeZoneFromCollection } from "./restZones.js";

/**
 * The zone read, and the refusal of a detach: the calls of `restZones` its own suite leaves to
 * the handler suites, which replace the module with a double.
 */

const client = fakeStudioClient();

/** A fetch that answers every request with `body` as JSON, stubbed in for the suite's client. */
const wireAnswering = (body: object, status = 200) => {
  const wire = vi.fn<typeof fetch>(
    async () =>
      new Response(JSON.stringify(body), {
        headers: { "content-type": "application/json" },
        status,
      }),
  );
  vi.stubGlobal("fetch", wire);

  return wire;
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("fetchZone", () => {
  const zone = {
    created_at: "2026-03-07T08:00:00Z",
    end_at: null,
    geojson: null,
    id: "zone-1",
    level: "info",
    mode: "polygon",
    name: "Col closure",
    start_at: "2026-03-08T06:30:00+01:00",
  };

  test("reads the zone at its own path and answers the record out of its envelope", async () => {
    const wire = wireAnswering({ data: zone });

    const read = await fetchZone(client, "zone-1");

    const [url, init] = wire.mock.calls[0] ?? [];
    expect(String(url)).toBe("https://api.test/v1/zones/zone-1");
    expect(init?.method).toBe("GET");
    expect(read).toMatchObject({ id: "zone-1", level: "info", name: "Col closure" });
  });

  test("answers the window's bounds as instants, and a bound the zone leaves open as null", async () => {
    wireAnswering({ data: zone });

    const read = await fetchZone(client, "zone-1");

    expect(read.start_at).toEqual(new Date("2026-03-08T05:30:00Z"));
    expect(read.end_at).toBeNull();
  });

  test("writes an id that holds a path separator as one path segment", async () => {
    const wire = wireAnswering({ data: zone });

    await fetchZone(client, "zone/../1");

    expect(String(wire.mock.calls[0]?.[0])).toBe("https://api.test/v1/zones/zone%2F..%2F1");
  });

  test("rejects a zone the API does not hold with the client's own error", async () => {
    wireAnswering({ errors: [] }, 404);

    await expect(fetchZone(client, "zone-9")).rejects.toBeInstanceOf(MountayaNotFoundError);
  });
});

describe("removeZoneFromCollection", () => {
  test("rejects when the API refuses the detach, with the client's own error", async () => {
    wireAnswering({ errors: [] }, 403);

    await expect(removeZoneFromCollection(client, "col-7", "z-9")).rejects.toBeInstanceOf(
      MountayaForbiddenError,
    );
  });

  test("rejects a collection the API does not hold, having asked once", async () => {
    const wire = wireAnswering({ errors: [] }, 404);

    await expect(removeZoneFromCollection(client, "col-9", "z-9")).rejects.toBeInstanceOf(
      MountayaNotFoundError,
    );
    expect(wire).toHaveBeenCalledTimes(1);
  });
});
