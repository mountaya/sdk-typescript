// Where the gates read the contract from: the `schemas` checkout beside this repository, or the
// directory `MOUNTAYA_SCHEMAS_DIR` names, the variable every Mountaya SDK reads for it.
//
// A contract not yet on the branch the sibling checkout is on (a copy a change to the contract is
// written in, before the SDKs are ready for it) is read by naming it here, so one command runs
// every gate that reads the contract against it: the conformance fixtures, the registry's published
// names, the printed elements data, the hot-path registry.

import { join, resolve } from "node:path";

/** The environment variable naming the contract checkout read in place of `../schemas`. */
export const SCHEMAS_VARIABLE = "MOUNTAYA_SCHEMAS_DIR";

/**
 * The contract checkout a run reads: the directory {@link SCHEMAS_VARIABLE} names, or the `schemas`
 * checkout beside the repository at `root`.
 *
 * @returns The directory, and whether the variable named it: a directory named on purpose and
 *   missing is a mistake, where an absent sibling checkout is a contributor's choice.
 */
export const schemasCheckout = (root, environment = process.env) => {
  const { MOUNTAYA_SCHEMAS_DIR } = environment;

  return MOUNTAYA_SCHEMAS_DIR === undefined || MOUNTAYA_SCHEMAS_DIR === ""
    ? { directory: join(root, "..", "schemas"), named: false }
    : { directory: resolve(MOUNTAYA_SCHEMAS_DIR), named: true };
};
