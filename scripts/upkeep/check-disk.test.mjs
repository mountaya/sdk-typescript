import { describe, expect, it } from "vite-plus/test";

import { diskVerdictOf, NEEDED_GIGABYTES, neededGigabytesOf } from "./check-disk.mjs";

/**
 * When `scripts/upkeep/check-disk.mjs` lets a run start, held on its verdict rather than on a disk.
 *
 * A check that passed a full disk would let a run fail part-way and stop every program on the
 * machine that writes; one that refused a disk with room would stop every gate for nothing. So the
 * verdict is held at its edge, and the figure it asks for where the environment names one.
 */

/** A gigabyte, in bytes. */
const GIGABYTE = 1024 ** 3;

describe("the figure a run asks for", () => {
  it("is the default where the environment names none", () => {
    expect(neededGigabytesOf({})).toBe(NEEDED_GIGABYTES);
    expect(neededGigabytesOf({ MOUNTAYA_MIN_FREE_GB: " " })).toBe(NEEDED_GIGABYTES);
  });

  it("is the environment's where it names a number of zero or more", () => {
    expect(neededGigabytesOf({ MOUNTAYA_MIN_FREE_GB: "40" })).toBe(40);
    expect(neededGigabytesOf({ MOUNTAYA_MIN_FREE_GB: "0" })).toBe(0);
  });

  it("is the default where the environment names something else", () => {
    expect(neededGigabytesOf({ MOUNTAYA_MIN_FREE_GB: "lots" })).toBe(NEEDED_GIGABYTES);
    expect(neededGigabytesOf({ MOUNTAYA_MIN_FREE_GB: "-1" })).toBe(NEEDED_GIGABYTES);
  });
});

describe("the verdict", () => {
  it("passes a disk with exactly what a run asks for", () => {
    expect(diskVerdictOf({ ci: false, freeBytes: 15 * GIGABYTE, neededGigabytes: 15 }).pass).toBe(
      true,
    );
  });

  it("refuses a disk with less, naming what to do", () => {
    const verdict = diskVerdictOf({ ci: false, freeBytes: 15 * GIGABYTE - 1, neededGigabytes: 15 });

    expect(verdict.pass).toBe(false);
    expect(verdict.message).toContain("14 GB free");
    expect(verdict.message).toContain("mise run clean -- --dry-run");
    expect(verdict.message).toContain("mise run clean -- --all");
    expect(verdict.message).toContain("MOUNTAYA_MIN_FREE_GB");
  });

  it("passes under CI, whose runner is sized for the gate, whatever the disk holds", () => {
    expect(diskVerdictOf({ ci: true, freeBytes: 0, neededGigabytes: 15 }).pass).toBe(true);
  });
});
