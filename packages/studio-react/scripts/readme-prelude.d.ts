// The ambient scope this package's README snippets compile against.
//
// `check-readme-snippets.mjs` reads it, and it names THIS package's surface rather than the
// family's: a shared prelude would either declare every package's exports to every one of them or
// resolve to `any` where a name does not exist, which is the exact failure the snippet gate exists
// to catch. `scripts/check/source/vendoring.test.mjs` records that as the one deliberate
// divergence.
//
// Nothing here. Every checked snippet of the README imports the names it uses, which
// resolve through the package's own `exports`: a prelude entry would be a second declaration of
// something already declared.
export {};
