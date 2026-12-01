import { expect, test } from "vite-plus/test";

import { timezoneViewport } from "./viewport.js";

/**
 * Not one case below needs `vi.spyOn(Intl, "DateTimeFormat")` and an `afterEach` restoring it,
 * which is what a function that read the environment itself would cost. Taking the zone as an
 * argument removes the mock entirely, and that is the point of the split rather than a side
 * effect of it: a table this large is only worth having if it can be checked, and it cannot be
 * checked without pretending to be a browser in a particular place.
 *
 * The "throws" and "empty" cases a mock would have to stage are plain values here.
 */

test("resolves a multi-zone country to its regional centroid", () => {
  // Los Angeles rather than the US as a whole: the override tier exists because a country
  // centroid for the US frames Kansas, which is not where the user is.
  expect(timezoneViewport("America/Los_Angeles")).toEqual({
    center: [-118.2437, 34.0522],
    zoom: 5,
  });
});

test("falls through to the country centroid when no regional override exists", () => {
  expect(timezoneViewport("Europe/Paris")).toEqual({ center: [2.3522, 46.2276], zoom: 5 });
});

test("answers a viewport in [lng, lat] order, which the table is not written in", () => {
  // The transposition is the one place this can go wrong, and it goes wrong silently: a
  // transposed Paris is in the Indian Ocean, and every assertion that only checks the numbers
  // are present still passes. Asserting the ORDER is what catches it.
  const viewport = timezoneViewport("Europe/Paris");

  expect(viewport?.center[0]).toBeCloseTo(2.3522);
  expect(viewport?.center[1]).toBeCloseTo(46.2276);
});

test("answers null for a zone with no country behind it", () => {
  // `Etc/UTC` is a real zone and belongs to no country. Guessing would open the map in the Gulf
  // of Guinea, which reads as a bug rather than as an absent answer.
  expect(timezoneViewport("Etc/UTC")).toBeNull();
});

test.each([undefined, "", "Mars/Olympus_Mons"])("answers null for %o", (timeZone) => {
  // The three shapes of "no usable zone": the caller's environment read failed, it reported an
  // empty string, or it reported something this table has never heard of. All three lead to the
  // same place: the caller frames whatever it already has.
  expect(timezoneViewport(timeZone)).toBeNull();
});

test("suggests a zoom that frames a region rather than a street", () => {
  // The zoom is half the answer and the half with no obvious wrong value. A seed that opened at
  // z14 would put the user on one street corner of their own country.
  for (const zone of ["America/Los_Angeles", "Europe/Paris", "Australia/Sydney", "Asia/Tokyo"]) {
    const viewport = timezoneViewport(zone);

    expect(viewport, zone).not.toBeNull();
    expect(viewport?.zoom, zone).toBeGreaterThanOrEqual(3);
    expect(viewport?.zoom, zone).toBeLessThanOrEqual(8);
  }
});

/**
 * The names a runtime reports that are not the tz database's own, each beside the name the
 * tables hold the zone under. V8 reports CLDR's spelling, which keeps the older name of a zone
 * the tz database renamed.
 */
const REPORTED_NAMES = [
  ["Africa/Asmera", "Africa/Asmara"],
  ["America/Buenos_Aires", "America/Argentina/Buenos_Aires"],
  ["America/Catamarca", "America/Argentina/Catamarca"],
  ["America/Coral_Harbour", "America/Atikokan"],
  ["America/Cordoba", "America/Argentina/Cordoba"],
  ["America/Godthab", "America/Nuuk"],
  ["America/Indianapolis", "America/Indiana/Indianapolis"],
  ["America/Jujuy", "America/Argentina/Jujuy"],
  ["America/Louisville", "America/Kentucky/Louisville"],
  ["America/Mendoza", "America/Argentina/Mendoza"],
  ["Asia/Calcutta", "Asia/Kolkata"],
  ["Asia/Katmandu", "Asia/Kathmandu"],
  ["Asia/Rangoon", "Asia/Yangon"],
  ["Asia/Saigon", "Asia/Ho_Chi_Minh"],
  ["Atlantic/Faeroe", "Atlantic/Faroe"],
  ["Europe/Kiev", "Europe/Kyiv"],
  ["Pacific/Enderbury", "Pacific/Kanton"],
  ["Pacific/Ponape", "Pacific/Pohnpei"],
  ["Pacific/Truk", "Pacific/Chuuk"],
] as const;

test.each(REPORTED_NAMES)("answers for %s as it answers for %s", (reported, canonical) => {
  // A reader in India on Chrome, Edge or Node is reported as `Asia/Calcutta`, and the docblock's
  // own call hands that name in.
  expect(timezoneViewport(canonical), canonical).not.toBeNull();
  expect(timezoneViewport(reported), reported).toEqual(timezoneViewport(canonical));
});

/**
 * The zones the tz database merged into a neighbour, each beside the zone that holds it today. A
 * runtime whose zone data predates the merge still reports the first name for a reader there.
 */
const MERGED_ZONES = [
  ["America/Montreal", "America/Toronto"],
  ["America/Nipigon", "America/Toronto"],
  ["America/Pangnirtung", "America/Iqaluit"],
  ["America/Rainy_River", "America/Winnipeg"],
  ["America/Thunder_Bay", "America/Toronto"],
  ["America/Yellowknife", "America/Edmonton"],
  ["Australia/Currie", "Australia/Hobart"],
  ["Europe/Uzhgorod", "Europe/Kyiv"],
  ["Europe/Zaporozhye", "Europe/Kyiv"],
] as const;

test.each(MERGED_ZONES)(
  "answers for %s, a zone merged into %s, as for that zone",
  (merged, into) => {
    expect(timezoneViewport(into), into).not.toBeNull();
    expect(timezoneViewport(merged), merged).toEqual(timezoneViewport(into));
  },
);

/**
 * Whether a zone has no country behind it: universal time, a fixed offset, or a station on a
 * continent no country administers. Macquarie Island is Australia's, and is named for the
 * continent only by the tz database's filing.
 */
const isStateless = (zone: string): boolean =>
  zone === "UTC" ||
  zone.startsWith("Etc/") ||
  (zone.startsWith("Antarctica/") && zone !== "Antarctica/Macquarie");

test("answers for every zone this runtime reports that has a country behind it", () => {
  // The list is the runtime's own, so a zone a newer release of its data gains fails here by
  // name: add its row to the tables, or its reported name beside the one they hold.
  const reported = Intl.supportedValuesOf("timeZone");
  const unanswered = reported
    .filter((zone) => !isStateless(zone))
    .filter((zone) => timezoneViewport(zone) === null);

  expect(reported.length).toBeGreaterThan(300);
  expect(unanswered).toEqual([]);
});

test("answers for the name this runtime resolves each of those zones to", () => {
  // What `Intl.DateTimeFormat().resolvedOptions().timeZone` hands a caller, read for one zone
  // of each spelling: the name asked for is the tz database's, the name answered is the runtime's.
  for (const [, canonical] of REPORTED_NAMES) {
    const resolved = new Intl.DateTimeFormat("en", { timeZone: canonical }).resolvedOptions()
      .timeZone;

    expect(timezoneViewport(resolved), `${canonical} read as ${resolved}`).toEqual(
      timezoneViewport(canonical),
    );
  }
});

test.each([
  "Antarctica/Casey",
  "Antarctica/Davis",
  "Antarctica/DumontDUrville",
  "Antarctica/Mawson",
  "Antarctica/McMurdo",
  "Antarctica/Palmer",
  "Antarctica/Rothera",
  "Antarctica/Syowa",
  "Antarctica/Troll",
  "Antarctica/Vostok",
])("answers null for %s, a station with no country behind it", (zone) => {
  // A viewport centred on the continent at the map's lowest zoom frames nothing a reader
  // recognises, and the caller's own default is the better opening.
  expect(timezoneViewport(zone)).toBeNull();
});

test("answers for Macquarie Island, which the tz database files under Antarctica", () => {
  // Australia's own centroid: the island has no regional override.
  expect(timezoneViewport("Antarctica/Macquarie")).toEqual({
    center: [133.7751, -25.2744],
    zoom: 3,
  });
});

test.each(["constructor", "toString", "__proto__", "hasOwnProperty", "valueOf"])(
  "answers null for %s, a name every object inherits",
  (name) => {
    // A plain read of the tables finds these on the prototype and answers a viewport whose
    // centre and zoom are undefined.
    expect(timezoneViewport(name)).toBeNull();
  },
);

test("answers null for a link name no runtime reports", () => {
  // `US/Pacific` and `Japan` are links of the tz database that a runtime resolves before it
  // reports a zone. A caller holding one resolves it the same way first.
  expect(timezoneViewport("US/Pacific")).toBeNull();
  expect(timezoneViewport("Japan")).toBeNull();
});
