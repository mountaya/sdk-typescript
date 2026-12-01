import { describe, expect, it } from "vite-plus/test";

import { Mountaya } from "@mountaya/client";

import { activitiesQueryKey, layersQueryKey } from "./catalogKeys.js";
import { mountayaKeys } from "./mountayaKeys.js";

const mountaya = (publishableKey: string): Mountaya =>
  new Mountaya({ credential: { publishableKey } });

describe("layersQueryKey", () => {
  it("caches under the credential's own scope, so two credentials never share one manifest", async () => {
    // The load-bearing assertion. An unscoped key would serve whichever surface mounted first
    // to both, and an embed preview would show the publisher's own layers rather than a visitor's.
    const first = mountaya("pk_test_0123456789abcdef");
    const second = mountaya("pk_live_fedcba9876543210");

    expect(layersQueryKey(first.transport.credentialScope)).not.toEqual(
      layersQueryKey(second.transport.credentialScope),
    );
  });

  it("appends the studio scope it names, so the read that names none is the prefix of every scope's", () => {
    // One invalidation of the family drops every scope's manifest through TanStack's own prefix
    // matching, which is what a change to the catalogue needs.
    const scope = mountaya("pk_test_0123456789abcdef").transport.credentialScope;
    const family = layersQueryKey(scope);
    const scoped = layersQueryKey(scope, "org-1");

    expect(scoped).not.toEqual(family);
    expect(scoped.slice(0, family.length)).toEqual(family);
    expect(scoped).toEqual(
      mountayaKeys.operation(scope, "tiles", "getTileLayers", {
        query: { organization_id: "org-1" },
      }),
    );
    expect(layersQueryKey(scope, "org-1")).not.toEqual(layersQueryKey(scope, "org-2"));
  });

  it("reads an empty organization as the read that names none", () => {
    const scope = mountaya("pk_test_0123456789abcdef").transport.credentialScope;

    expect(layersQueryKey(scope, "")).toEqual(layersQueryKey(scope));
  });

  it("stays under the prefixes a sign-out and a blanket invalidation drop", () => {
    const scope = mountaya("pk_test_0123456789abcdef").transport.credentialScope;
    const key = layersQueryKey(scope);

    expect(key.slice(0, 1)).toEqual(mountayaKeys.all());
    expect(key.slice(0, 2)).toEqual(mountayaKeys.scope(scope));
    // The manifest is the Tile API's own catalog, so it sits under that surface.
    expect(key.slice(0, 3)).toEqual(mountayaKeys.surface(scope, "tiles"));
  });
});

describe("each catalog is keyed as the operation that reads it", () => {
  it("the manifest under getTileLayers, on the Tile API surface, with no arguments", () => {
    expect(layersQueryKey("scope-of-a-credential")).toEqual(
      mountayaKeys.operation("scope-of-a-credential", "tiles", "getTileLayers"),
    );
  });

  it("the taxonomy under getActivities, on the REST surface, with no arguments", () => {
    const key = activitiesQueryKey();

    expect(key).toHaveLength(4);
    expect(key.slice(2)).toEqual(["rest", "getActivities"]);
  });
});

describe("activitiesQueryKey", () => {
  it("holds no credential's scope, so an organization switch reads the same entry", () => {
    // The complement of the manifest's rule: the taxonomy is identical under every credential,
    // so a key built per credential would refetch one document on every organization switch
    // and every share-token rotation.
    const first = mountaya("pk_test_0123456789abcdef").transport.credentialScope;
    const second = mountaya("pk_live_fedcba9876543210").transport.credentialScope;

    expect(activitiesQueryKey()).not.toContain(first);
    expect(activitiesQueryKey()).not.toContain(second);
    expect(activitiesQueryKey()).toEqual(activitiesQueryKey());
  });

  it("stays under the prefix a blanket invalidation drops, and outside every credential's", () => {
    const scope = mountaya("pk_test_0123456789abcdef").transport.credentialScope;
    const key = activitiesQueryKey();

    expect(key.slice(0, 1)).toEqual(mountayaKeys.all());
    expect(key.slice(0, 2)).not.toEqual(mountayaKeys.scope(scope));
  });
});
