import { vi } from "vite-plus/test";

/**
 * importAfresh imports modules over a new module registry, so a `lazy()` boundary one of them
 * declares has loaded nothing yet.
 *
 * `lazy` suspends once per module registry: the first render of a boundary shows its stand-in
 * while the chunk loads, and every later render in the file finds the chunk loaded and mounts
 * the real control at once. Without this, a case that asserts on a stand-in would have to be the
 * first render of its file, or sit in a file of its own. Imported through here, the boundary's
 * module is evaluated again and its `lazy()` is a new one, whichever case ran before.
 *
 * Every module of the package and of the `@mountaya/*` packages is evaluated again with it, so
 * a context one of them creates is another object than the one the suite's static imports hold.
 * A case therefore takes from `load` every module whose context its render crosses: the
 * component and the provider it is mounted under, in one call. A library under `node_modules`
 * (React, Mantine) is loaded once by the runtime and is the same object on both sides.
 *
 * @param load - Imports what the case renders, each by `import()`.
 * @returns What `load` answers, over the new registry.
 */
export const importAfresh = <TModules>(load: () => Promise<TModules>): Promise<TModules> => {
  vi.resetModules();

  return load();
};
