/**
 * A CommonJS program over the React elements, loaded the way Jest's default and a CommonJS server
 * render load them: every module through `require`.
 *
 * Two entries of one package are two files, and a component sees a provider only when both read
 * one context object. So the program wraps an element `./elements` publishes in the provider
 * `./headless` publishes, renders the two on the server, and fails unless the element says the
 * French bundle's words for an empty table, which it does not say unprovided. An entry that
 * carried its own copy of the provider's module would read a context nobody provides, and render
 * in English.
 *
 * `oxc.config.mjs` excuses it from the undeclared-dependency rule: the manifest beside this module is
 * the application before the SDK is installed. The install line of the React elements' README
 * brings every package named here, which is what the leg proves.
 */

const { createElement } = require("react");
const { renderToString } = require("react-dom/server");

const { frElementsStrings } = require("@mountaya/elements/i18n/fr");
const { ItinerarySegmentTable } = require("@mountaya/elements-react/elements");
const { MountayaElementsProvider } = require("@mountaya/elements-react/headless");

const table = createElement(ItinerarySegmentTable, { segments: [] });
const unprovided = renderToString(table);
const provided = renderToString(
  createElement(MountayaElementsProvider, {
    children: table,
    language: "fr",
    translations: { fr: frElementsStrings },
  }),
);

/** @type {Readonly<Record<string, string>>} */
const markupEscapes = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#x27;" };

/**
 * A text as `renderToString` writes it: React escapes these five characters in markup.
 *
 * @param {string} text
 */
const escaped = (text) =>
  text.replace(/[&<>"']/g, (character) => markupEscapes[character] ?? character);

const french = escaped(frElementsStrings.table.empty);

if (unprovided.includes(french)) {
  console.error(
    `An element rendered with no provider already says "${french}", so its French words prove ` +
      `nothing about a provider.\n${unprovided}`,
  );
  process.exitCode = 1;
} else if (!provided.includes(french)) {
  console.error(
    "An element required from @mountaya/elements-react/elements renders in English inside a " +
      "French provider required from @mountaya/elements-react/headless, so the two entries " +
      `hold two copies of the provider's context.\n${provided}`,
  );
  process.exitCode = 1;
} else {
  console.log(`One provider across two entries: ${provided}`);
}
