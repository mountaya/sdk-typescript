import type { ActivitySlug, CategoryActivities, Locales } from "@mountaya/client";

/**
 * emptyLocales is the localized-name block a fixture carries when no assertion reads a
 * display name.
 *
 * `Locales` declares every supported language as a required key, so a fixture cannot
 * simply omit the ones it does not care about. Naming the empty block once keeps a
 * catalog fixture about the activity it describes rather than about the languages it
 * does not.
 */
export const emptyLocales: Readonly<Locales> = {
  de: null,
  en: null,
  es: null,
  fr: null,
  it: null,
  ja: null,
  zh: null,
};

/**
 * ActivityCatalogEntry is what a caller states about one activity its test needs
 * resolved: an id, a slug, and which engines the activity supports.
 *
 * Everything else a `CategoryActivities` carries (localized names, tile sources, the
 * category's own display fields) is scaffolding no resolution reads, so the builder
 * supplies it rather than asking for it. A test that DOES read one of those fields is
 * testing something this fixture is not for.
 */
export interface ActivityCatalogEntry {
  /**
   * Whether the activity supports geometry analysis.
   *
   * @default true
   */
  readonly analysis?: boolean | undefined;

  /**
   * The activity's default travel speed, in km/h.
   *
   * @default 4, a walking pace.
   */
  readonly defaultSpeed?: number | undefined;

  /**
   * Whether the activity routes through the directions engine.
   *
   * @default true
   */
  readonly directions?: boolean | undefined;

  /** The activity id an itinerary's `activity_id` points at. */
  readonly id: string;

  /**
   * Whether the activity supports freehand linestring editing.
   *
   * @default true
   */
  readonly linestring?: boolean | undefined;

  /** The activity slug, which is what most resolutions actually branch on. */
  readonly slug: ActivitySlug;
}

/**
 * activityCatalog builds the activity catalog a studio handler reads out of the query
 * cache to resolve an itinerary's activity and decide which editing engine it gets.
 *
 * A builder rather than a literal, because the ids are the only part a test has an
 * opinion about and the shape is the part every copy of it gets to disagree on. One
 * builder makes the ids the caller's business and the shape nobody's.
 *
 * It returns a fully populated `CategoryActivities[]`, not a narrowed one. The value is
 * served out of the same query cache the whole studio reads, so a partial catalog would
 * hand every other consumer an entry missing fields the wire always carries, and would
 * type-check only behind a cast that hides exactly that.
 *
 * @param entries The activities the test needs resolved, one entry each.
 * @param categoryId The id of the one category that holds them. Defaults to `"category-1"`.
 */
export const activityCatalog = (
  entries: readonly ActivityCatalogEntry[],
  categoryId = "category-1",
): CategoryActivities[] => [
  {
    children: entries.map((entry) => ({
      capabilities: {
        analysis: entry.analysis ?? true,
        default_speed: entry.defaultSpeed ?? 4,
        directions: entry.directions ?? true,
        linestring: entry.linestring ?? true,
      },
      id: entry.id,
      locales: { ...emptyLocales },
      slug: entry.slug,
    })),
    id: categoryId,
    locales: { ...emptyLocales },
    slug: "category",
  },
];
