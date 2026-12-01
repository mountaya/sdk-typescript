import { expect, test } from "vite-plus/test";

import { USER_WAYPOINT_ICONS, WAYPOINT_ICON_GROUPS } from "@mountaya/elements/icons";

import { userWaypointIconSchema, waypointIconSchema } from "./icons.js";

test("waypointIconSchema accepts the full renderer vocabulary including endpoint glyphs", () => {
  expect(waypointIconSchema.parse("map-pin")).toBe("map-pin");
  expect(waypointIconSchema.parse("flag-start")).toBe("flag-start");
  expect(waypointIconSchema.parse("flag-end")).toBe("flag-end");
});

test("waypointIconSchema rejects an icon name outside the vocabulary", () => {
  expect(() => waypointIconSchema.parse("rocket")).toThrow();
  expect(() => waypointIconSchema.parse("")).toThrow();
});

test("userWaypointIconSchema excludes the reserved endpoint icons", () => {
  // flag-start / flag-end are auto-emitted at the chain head/tail; a user
  // waypoint may not claim them. The bus leans on this rejection before any write.
  expect(() => userWaypointIconSchema.parse("flag-start")).toThrow();
  expect(() => userWaypointIconSchema.parse("flag-end")).toThrow();
});

test("userWaypointIconSchema still accepts every non-endpoint icon", () => {
  expect(userWaypointIconSchema.parse("flag")).toBe("flag");
  expect(userWaypointIconSchema.parse("camping")).toBe("camping");
  expect(userWaypointIconSchema.parse("droplet")).toBe("droplet");
});

test("USER_WAYPOINT_ICONS is the renderer vocabulary minus exactly the two endpoint icons", () => {
  const full = new Set<string>(waypointIconSchema.options);
  const user = new Set<string>(USER_WAYPOINT_ICONS);

  expect(user.has("flag-start")).toBe(false);
  expect(user.has("flag-end")).toBe(false);
  expect(USER_WAYPOINT_ICONS).toHaveLength(waypointIconSchema.options.length - 2);

  // Every user-pickable icon is a member of the full vocabulary.
  for (const icon of USER_WAYPOINT_ICONS) {
    expect(full.has(icon)).toBe(true);
  }
});

test("USER_WAYPOINT_ICONS contains only values the user schema accepts", () => {
  for (const icon of USER_WAYPOINT_ICONS) {
    expect(userWaypointIconSchema.parse(icon)).toBe(icon);
  }
});

test("WAYPOINT_ICON_GROUPS partition the user vocabulary exhaustively and without overlap", () => {
  // The picker renders nothing but these groups, so an icon in no group is
  // unreachable and an icon in two renders twice. TypeScript cannot express
  // either constraint over a union of arrays, which is why it is asserted here.
  const grouped = WAYPOINT_ICON_GROUPS.flatMap((group) => group.icons);

  expect(new Set(grouped).size).toBe(grouped.length);
  expect([...grouped].sort()).toEqual([...USER_WAYPOINT_ICONS].sort());
});

test("WAYPOINT_ICON_GROUPS ids are unique and every group carries icons", () => {
  const ids = WAYPOINT_ICON_GROUPS.map((group) => group.id);

  expect(new Set(ids).size).toBe(ids.length);
  for (const group of WAYPOINT_ICON_GROUPS) {
    expect(group.icons.length).toBeGreaterThan(0);
  }
});
