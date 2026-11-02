// Which keys of an `exports` map are MODULES, and which are files the package merely publishes.
//
// Every gate that walks `package.json#exports` needs this line drawn, and eight of them drew it
// themselves as `subpath !== "./package.json" && !subpath.endsWith(".css")`. That worked while
// the manifest and the stylesheet were the only two assets. It is a list, not a rule, and the
// day `@mountaya/elements` began publishing MapLibre's tile worker the list was wrong in eight
// places at once — three gates failed outright, and `generate-readme-exports.mjs` did something
// worse: it wrote a `#### @mountaya/elements/maplibre-worker.mjs` heading into the README and
// reported success, because a walker that cannot parse an entry finds no exports in it and no
// exports is not an error.
//
// **The rule is the extension.** A module subpath is named without one — `.`, `./geo`,
// `./editor` — and that is not a convention: it is what lets the conditions beneath it resolve
// to `.js`, `.cjs` or `.d.ts` depending on who is asking. A subpath that names a concrete file
// has nothing left to choose, which is exactly what makes it an asset. So the discriminator is
// already in the data, and no gate has to keep a list of the assets that exist today.

/**
 * isModuleSubpath answers whether one `exports` key is a module entry point rather than a
 * published file.
 *
 * The root `.` IS a module and answers true here. A gate that also needs to exclude the root —
 * several compare the subpaths AGAINST it — excludes it explicitly, because it is left out for
 * a different reason and a predicate that folded the two together would hide one of them.
 */
export const isModuleSubpath = (subpath) => !/\.[a-z0-9]+$/i.test(subpath);

/**
 * moduleSubpathsOf is {@link isModuleSubpath} over one manifest's whole `exports` map. A manifest
 * with no `exports` publishes no module subpath, and answers none.
 */
export const moduleSubpathsOf = (manifest) =>
  Object.keys(manifest.exports ?? {}).filter(isModuleSubpath);
