import { describe, expect, test, vi } from "vite-plus/test";

import type { Mountaya } from "@mountaya/client";

import { OrganizationReadEngine } from "./organizationRead.js";

/** A client sending to `restBaseUrl`, whose lookups `lookup` counts and answers. */
const clientAt = (restBaseUrl: string, lookup: () => Promise<unknown>) =>
  // A stand-in for the two members the engine reads: the lookup and the API's address.
  ({
    studio: { organizations: { postOrganizationLookup: lookup } },
    transport: { restBaseUrl },
  }) as unknown as Pick<Mountaya, "studio" | "transport">;

/** A lookup answering an organization named `name`. */
const answering = (name: string) =>
  vi.fn(() => Promise.resolve({ data: { name, white_label: false } }));

describe("OrganizationReadEngine", () => {
  test("shares one read between clients holding one key and sending to one origin", async () => {
    const engine = new OrganizationReadEngine();
    const lookup = answering("Production");

    const first = engine.read(clientAt("https://api.mountaya.com", lookup), "pk_live_1");
    const second = engine.read(clientAt("https://api.mountaya.com/", lookup), "pk_live_1");

    expect((await first).name).toBe("Production");
    expect((await second).name).toBe("Production");
    expect(lookup).toHaveBeenCalledOnce();
  });

  test("reads again for a client sending to another origin under the same key", async () => {
    // `map.organization.read`: a staging client never shares an answer with production.
    const engine = new OrganizationReadEngine();
    const production = answering("Production");
    const staging = answering("Staging");

    await engine.read(clientAt("https://api.mountaya.com", production), "pk_live_1");
    const read = await engine.read(
      clientAt("https://api.staging.example.test", staging),
      "pk_live_1",
    );

    expect(read.name).toBe("Staging");
    expect(production).toHaveBeenCalledOnce();
    expect(staging).toHaveBeenCalledOnce();
  });
});
