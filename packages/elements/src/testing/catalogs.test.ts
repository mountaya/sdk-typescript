import { describe, expect, it } from "vite-plus/test";

import { activityCatalog, emptyLocales } from "./catalogs.js";

describe("activityCatalog", () => {
  it("answers one category that holds every entry, in the order given", () => {
    const catalog = activityCatalog([
      { id: "activity-hiking", slug: "hiking-and-trail" },
      { id: "activity-cycling", slug: "road-cycling" },
    ]);

    expect(catalog).toHaveLength(1);
    expect(catalog[0]).toMatchObject({ id: "category-1", slug: "category" });
    expect(catalog[0]?.children.map((child) => [child.id, child.slug])).toEqual([
      ["activity-hiking", "hiking-and-trail"],
      ["activity-cycling", "road-cycling"],
    ]);
  });

  it("gives an entry that states no capability every one, at a walking speed", () => {
    const [category] = activityCatalog([{ id: "activity-hiking", slug: "hiking-and-trail" }]);

    expect(category?.children[0]?.capabilities).toEqual({
      analysis: true,
      default_speed: 4,
      directions: true,
      linestring: true,
    });
  });

  it("keeps each capability an entry states, a false and a speed of its own among them", () => {
    const [category] = activityCatalog([
      {
        analysis: false,
        defaultSpeed: 18,
        directions: false,
        id: "activity-cycling",
        linestring: false,
        slug: "road-cycling",
      },
    ]);

    expect(category?.children[0]?.capabilities).toEqual({
      analysis: false,
      default_speed: 18,
      directions: false,
      linestring: false,
    });
  });

  it("names the category as the caller asks", () => {
    expect(activityCatalog([], "category-snow")[0]).toMatchObject({
      children: [],
      id: "category-snow",
    });
  });

  it("hands the category and every entry a copy of the empty locales record of its own", () => {
    const [category] = activityCatalog([
      { id: "activity-hiking", slug: "hiking-and-trail" },
      { id: "activity-cycling", slug: "road-cycling" },
    ]);

    // A record shared by every catalog a suite builds would carry one case's write into the next.
    expect(category?.locales).toEqual(emptyLocales);
    expect(category?.locales).not.toBe(emptyLocales);
    expect(category?.children.map((child) => child.locales)).toEqual([emptyLocales, emptyLocales]);
    expect(category?.children.some((child) => child.locales === emptyLocales)).toBe(false);
  });
});

describe("emptyLocales", () => {
  it("names every language the API localizes into, each with no name", () => {
    expect(emptyLocales).toEqual({
      de: null,
      en: null,
      es: null,
      fr: null,
      it: null,
      ja: null,
      zh: null,
    });
  });
});
