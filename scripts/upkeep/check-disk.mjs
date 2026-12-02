#!/usr/bin/env node
// Stops the gate before it starts where the disk it builds on lacks room for it. A run that fills
// the disk fails part-way, can leave a file it was writing cut short, and stops every other
// program on the machine that writes. `mise run ci` runs it after `scripts/upkeep/clean.mjs`.
//
//   node scripts/upkeep/check-disk.mjs
//
// A run installs the workspace with `npm ci`, builds every package and example, and installs an
// application per leg of `npm run test:install`, whose directories alone reach 5 GB, so it asks for
// 15 GB free. MOUNTAYA_MIN_FREE_GB, when set to a number, asks for that many instead. Under CI the
// runner is sized for the gate, and the check passes saying so.

import { statfsSync } from "node:fs";
import process from "node:process";

import { isDirectRun } from "../lib/directRun.mjs";

/** The free space a run asks for, in gigabytes, where `MOUNTAYA_MIN_FREE_GB` states none. */
export const NEEDED_GIGABYTES = 15;

/**
 * neededGigabytesOf answers how much free space a run asks for in the environment `environment`:
 * `MOUNTAYA_MIN_FREE_GB` where it is a number of zero or more, else `NEEDED_GIGABYTES`.
 */
export const neededGigabytesOf = (environment) => {
  const stated = environment.MOUNTAYA_MIN_FREE_GB;
  if (stated === undefined || stated.trim() === "") return NEEDED_GIGABYTES;
  const value = Number(stated);
  return Number.isFinite(value) && value >= 0 ? value : NEEDED_GIGABYTES;
};

/**
 * diskVerdictOf answers whether a run may start with `freeBytes` free where it asks for
 * `neededGigabytes`: `{ pass, message }`, the message naming what to do where it may not. Under
 * CI (`ci`) it passes whatever the disk holds.
 */
export const diskVerdictOf = ({ ci, freeBytes, neededGigabytes }) => {
  if (ci) {
    return {
      message:
        "check-disk: CI; the runner is sized for the gate, so the free space is not checked.",
      pass: true,
    };
  }

  const free = Math.floor(freeBytes / 1024 ** 3);
  if (free >= neededGigabytes) {
    return {
      message: `check-disk: ${free} GB free on the disk this repository builds on; the gate asks for ${neededGigabytes} GB.`,
      pass: true,
    };
  }

  return {
    message: [
      `check-disk: the disk this repository builds on has ${free} GB free, and the gate asks for ${neededGigabytes} GB.`,
      "",
      "Next:",
      "  mise run clean -- --dry-run            # what the runs left behind that nothing uses",
      "  mise run clean -- --all                # every build output too, built again by the next run",
      "  MOUNTAYA_MIN_FREE_GB=<n> mise run ci   # ask for less, knowing a full disk stops a run part-way",
    ].join("\n"),
    pass: false,
  };
};

if (isDirectRun(import.meta.url)) {
  const { bavail, bsize } = statfsSync(import.meta.dirname);
  const verdict = diskVerdictOf({
    ci: Boolean(process.env.CI),
    freeBytes: bavail * bsize,
    neededGigabytes: neededGigabytesOf(process.env),
  });
  if (verdict.pass) {
    console.log(verdict.message);
  } else {
    console.error(verdict.message);
    process.exit(1);
  }
}
