import { describe, expect, it } from "vite-plus/test";

import { Mountaya as BrowserMountaya } from "../../browser.js";
import { Mountaya } from "../../index.js";
import { bind } from "../../rest/operations.gen.js";
import { MountayaAdmin } from "../index.js";

/**
 * `MountayaAdmin` is the admin unit's door into a client: the organization's operations, bound to
 * the transport of a client the core built. Each case is a way the door could open onto the wrong
 * thing while every call it makes succeeds: another client's transport, a table built again for
 * every instance, or a client of one entry point it does not serve.
 */

/** Requires `true`, so a positive control cannot go vacuous. */
const held = <T extends true>(_probe: T): void => {};

/** Every request a client's fetch was handed, and a fetch that answers each with an empty page. */
const recording = () => {
  const requests: Request[] = [];
  const fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    requests.push(new Request(input, init));

    return new Response(
      JSON.stringify({
        data: [],
        extensions: { metadata: { pagination: { limit: 50, next_cursor: null } } },
      }),
      { headers: { "Content-Type": "application/json" }, status: 200 },
    );
  };

  return { fetch, requests };
};

/**
 * The options of a client whose every request reaches `fetch`, under its own key and a session
 * token: a credential both entry points' constructors take.
 */
const optionsOf = (key: string, fetch: ReturnType<typeof recording>["fetch"]) => ({
  baseUrls: { rest: "https://api.test" },
  credential: { publishableKey: key, sessionToken: "sess_test_admin" },
  fetch,
});

/** The pathnames a client's fetch was asked for, in order. */
const pathsOf = (requests: readonly Request[]): string[] =>
  requests.map((request) => new URL(request.url).pathname);

describe("MountayaAdmin", () => {
  it("is a class the admin unit publishes, constructed over a client of either entry", async () => {
    const serverRecord = recording();
    const browserRecord = recording();
    const server = new MountayaAdmin(new Mountaya(optionsOf("pk_test_server", serverRecord.fetch)));
    const page = new MountayaAdmin(
      new BrowserMountaya(optionsOf("pk_test_browser", browserRecord.fetch)),
    );

    expect(server).toBeInstanceOf(MountayaAdmin);
    expect(page).toBeInstanceOf(MountayaAdmin);

    await server.keys.getOrganizationPublishableKeys({ organization_id: "org_1" });
    await page.users.getMyOrganizations();

    expect(pathsOf(serverRecord.requests)).toEqual(["/v1/organizations/org_1/publishable-keys"]);
    expect(pathsOf(browserRecord.requests)).toEqual(["/v1/me/organizations"]);
  });

  it("binds the organization's operations to the transport of the client it is handed", async () => {
    const first = recording();
    const second = recording();
    const one = new Mountaya(optionsOf("pk_test_first", first.fetch));
    const other = new Mountaya(optionsOf("pk_test_second", second.fetch));

    await new MountayaAdmin(one).keys.getOrganizationPublishableKeys({ organization_id: "org_1" });
    await new MountayaAdmin(other).members.getOrganizationMembers({ organization_id: "org_2" });

    // Each call went through its own client's fetch, under that client's key, and nowhere else.
    expect(pathsOf(first.requests)).toEqual(["/v1/organizations/org_1/publishable-keys"]);
    expect(first.requests[0]?.headers.get("X-API-Key")).toBe("pk_test_first");
    expect(pathsOf(second.requests)).toEqual(["/v1/organizations/org_2/members"]);
    expect(second.requests[0]?.headers.get("X-API-Key")).toBe("pk_test_second");
  });

  it("binds once per transport, so a second instance over one client holds the same operations", () => {
    const { fetch } = recording();
    const one = new Mountaya(optionsOf("pk_test_first", fetch));
    const other = new Mountaya(optionsOf("pk_test_second", fetch));

    expect(new MountayaAdmin(one).sessions).toBe(new MountayaAdmin(one).sessions);
    expect(new MountayaAdmin(one).members).not.toBe(new MountayaAdmin(other).members);
    // A second client over the same transport is the same client to the unit: the transport is
    // what the operations are bound to.
    expect(new MountayaAdmin({ transport: one.transport }).keys).toBe(new MountayaAdmin(one).keys);
  });

  it("holds every resource of the generated table's admin half, and no other member", () => {
    const { fetch } = recording();
    const client = new Mountaya(optionsOf("pk_test_first", fetch));
    const table = bind(client.transport).admin;
    const unit = new MountayaAdmin(client);

    expect(Object.keys(unit).sort()).toEqual(Object.keys(table).sort());
    for (const [resource, methods] of Object.entries(table)) {
      expect(Object.keys(unit[resource as keyof typeof table]).sort(), resource).toEqual(
        Object.keys(methods).sort(),
      );
    }

    held<MountayaAdmin extends ReturnType<typeof bind>["admin"] ? true : false>(true);
    held<ReturnType<typeof bind>["admin"] extends MountayaAdmin ? true : false>(true);
  });
});
