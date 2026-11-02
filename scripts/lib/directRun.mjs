// Whether a script is the one Node was started with, or a module another one imports.
//
// A gate that is also a library guards its command-line half with this question, and the plain
// way to ask it, `fileURLToPath(import.meta.url) === argv[1]`, compares two spellings of one
// path. Node names a module by its real path and keeps the path it was started by as it was
// typed, so the two differ whenever the typed path crosses a symbolic link: `/var` and `/tmp`
// on macOS, a linked checkout anywhere. A gate started that way takes itself for an import,
// prints nothing and exits 0, which a caller reads as a clean tree.

import { existsSync, realpathSync } from "node:fs";
import { argv } from "node:process";
import { fileURLToPath } from "node:url";

/**
 * isDirectRun answers whether the module at `moduleUrl` (a caller's `import.meta.url`) is the
 * script Node was started with.
 *
 * Both paths are resolved before they are compared, so a link on either side changes nothing.
 * `started` is absent under `node -e` and in a REPL, and may name a file that is gone by the
 * time it is read: neither is this module, and neither throws.
 */
export const isDirectRun = (moduleUrl, started = argv[1]) =>
  started !== undefined &&
  existsSync(started) &&
  realpathSync(started) === realpathSync(fileURLToPath(moduleUrl));
