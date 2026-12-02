// The files the repository states its terms in, named once for every gate that reads them.
//
// The root holds the Mountaya SDK License and every package ships a byte-identical copy, so the
// terms are chosen in one place. `scripts/check/packaging/packaging.test.mjs` holds the copies to
// the root's, `scripts/check/packaging/tarball.test.mjs` holds the tarball to them,
// `scripts/release/release.mjs` refuses a publish the governing text cannot stand behind, and
// `lib/proseSources.mjs` keeps the house style off them: they are the terms as Mountaya signs them,
// and an edit for style is an edit to the terms.

/**
 * The licence texts at the root and in every package, the governing text first.
 *
 * `LICENSE.txt` is the text every manifest's `license` names. A proprietary licence has no SPDX
 * identifier, so the field reads `SEE LICENSE IN LICENSE.txt`, which npm and the registry render
 * as a pointer to the file. `LICENCE.fr.txt` is its French translation: the English text names
 * it and prevails over it.
 */
export const LICENCE_FILES = ["LICENSE.txt", "LICENCE.fr.txt"];

/** The `license` member of every manifest: the governing text, by the form npm reads. */
export const LICENSE_FIELD = `SEE LICENSE IN ${LICENCE_FILES[0]}`;

/**
 * The licence of the examples under `examples/`, which a consumer copies into their own
 * application: MIT, so a copied example carries no condition of the SDK's licence.
 */
export const EXAMPLES_LICENCE = { field: "MIT", file: "examples/LICENSE" };
