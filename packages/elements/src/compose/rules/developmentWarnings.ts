/**
 * The setup mistakes a map cannot report as a failure, each said once in development.
 *
 * A map with no stylesheet, a map whose tile worker never loads and a map in a container with no
 * height all construct, all report ready, and none throws: the first lays its canvas and controls
 * out wrongly, the second draws no tile, the third draws a canvas no pixel tall. Nothing a caller
 * holds rejects, so the only place left to say it is the console, where the developer who made the
 * mistake is looking.
 *
 * Each warning is a probe, not a check. It reads one fact the browser already has (an address, a
 * computed style) and makes no request, since this package never calls `fetch`. So it recognises
 * the mistake it names and proves nothing about a setup it does not recognise.
 *
 * Development is `inDevelopment`'s answer. A production build says none of the warnings, and their
 * sentences stay in that bundle unreached, since the read of the build mode sits in a `try` a
 * minifier does not fold through. A page that loads the package from a CDN has no bundler and
 * no build mode, and it is the setup the worker warning exists for.
 */

import { inDevelopment } from "../../rules/inDevelopment.js";

/**
 * The path a worker address ends on when no bundler rewrote it: the specifier
 * `ensureMapLibreWorker` names, joined onto the address of the script that holds it.
 */
const UNREWRITTEN_WORKER_PATH = "/@mountaya/elements/maplibre-worker.mjs";

/** Whether the worker warning has been said on this page. */
let workerReported = false;

/** Whether the stylesheet warning has been said on this page. */
let stylesheetReported = false;

/** Whether the collapsed-container warning has been said on this page. */
let containerReported = false;

/**
 * isUnrewrittenWorkerUrl reports whether a worker address is the package's specifier joined onto
 * a script's own address as it is written, which is what `new URL(specifier, import.meta.url)`
 * evaluates to when no bundler resolved it.
 *
 * A bundler that resolves the expression emits the worker as an asset and writes that asset's
 * address in its place: a hashed name in a build, the package's own `dist` file on a development
 * server. Neither ends on the specifier. A build that leaves the expression alone evaluates it in
 * the browser, where it names a path beside the chunk that a server rarely answers. A module of the
 * package's own build does too, and `workerBesideBuild` has replaced that address by the time this
 * reads it.
 *
 * @param href The address MapLibre was pointed at.
 * @returns `true` when the address ends on the specifier, `false` for any other address and for a
 *   string that is no URL.
 */
export const isUnrewrittenWorkerUrl = (href: string): boolean => {
  try {
    return new URL(href).pathname.endsWith(UNREWRITTEN_WORKER_PATH);
  } catch {
    // The string that is no URL. The constructor is read in a `try` because every browser has
    // it, where `URL.canParse` is missing from browsers this package still runs in.
    return false;
  }
};

/**
 * warnOnUnrewrittenWorker says, once per page and in development only, that the worker address
 * `ensureMapLibreWorker` wrote was resolved by no bundler.
 *
 * It says nothing outside a browser, where no worker is ever started and the specifier joins onto
 * a `file:` address by design. It cannot see a rewritten address that the server does not answer:
 * that would take a request, and this package makes none.
 *
 * @param href The address MapLibre was pointed at.
 */
export const warnOnUnrewrittenWorker = (href: string): void => {
  if (
    workerReported ||
    !inDevelopment() ||
    typeof document === "undefined" ||
    !isUnrewrittenWorkerUrl(href)
  ) {
    return;
  }

  workerReported = true;
  console.warn(
    `[@mountaya/elements] No bundler resolved the MapLibre worker's address: it reads ${href}, ` +
      "the package's specifier joined onto this script's own address, which a server rarely " +
      "answers. A map then mounts and draws no tile, with nothing thrown. Serve " +
      "@mountaya/elements/maplibre-worker.mjs from an address of your own and pass that address " +
      "to maplibre-gl's setWorkerUrl() before the first map is built.",
  );
};

/**
 * warnOnMissingStylesheet says, once per page and in development only, that the map's stylesheet
 * is not loaded.
 *
 * The stylesheet places the canvas absolutely inside its container, and nothing else does, so a
 * canvas placed any other way is a map drawn without it: the attribution control is unstyled,
 * popups render as unpositioned blocks, and the canvas sits in the document's flow. Asked once
 * the map has loaded, by which time a stylesheet imported beside the map has been applied.
 *
 * A canvas that is not in the document says nothing: the browser computes no placement for it,
 * with the stylesheet or without, so a map built in a container that is attached later is one
 * this probe does not recognise.
 *
 * @param canvas The canvas the map draws into.
 */
export const warnOnMissingStylesheet = (canvas: HTMLElement): void => {
  if (
    stylesheetReported ||
    !inDevelopment() ||
    typeof getComputedStyle === "undefined" ||
    !canvas.isConnected ||
    getComputedStyle(canvas).position === "absolute"
  ) {
    return;
  }

  stylesheetReported = true;
  console.warn(
    "[@mountaya/elements] The map's stylesheet is not loaded, so its canvas, its attribution " +
      'and its popups are laid out wrongly. Import "@mountaya/elements/styles.css" once, or the ' +
      "styles.css of @mountaya/elements-react or @mountaya/studio-react, which contain it.",
  );
};

/**
 * warnOnCollapsedContainer says, once per page and in development only, that the map's container
 * has no height or no width, so the map draws a canvas nothing can be seen on.
 *
 * MapLibre sizes its canvas to the container and throws nothing for one it reads as 0 px. A block
 * element with no height of its own and nothing in its flow is that container, and it is the
 * most common blank map. Asked once the map has loaded, by which time the page's own styles have
 * been applied.
 *
 * A container the browser lays out to no box says nothing: one not in the document, and one the
 * page hides, under a `display: none` ancestor such as a closed dialog or a tab panel not shown.
 * A map built in a container that is attached or shown later is one this probe does not
 * recognise.
 *
 * @param container The element the map was built in.
 */
export const warnOnCollapsedContainer = (container: HTMLElement): void => {
  if (
    containerReported ||
    !inDevelopment() ||
    !container.isConnected ||
    container.getClientRects().length === 0
  ) {
    return;
  }

  const collapsed = [
    ...(container.clientHeight === 0 ? ["height"] : []),
    ...(container.clientWidth === 0 ? ["width"] : []),
  ];
  if (collapsed.length === 0) {
    return;
  }

  containerReported = true;
  console.warn(
    `[@mountaya/elements] The map's container has no ${collapsed.join(" and no ")}, so the map ` +
      "draws nothing a reader can see. Give the element a size in CSS (height: 400px, or a " +
      "parent laid out to fill), before or after the map is built: the map follows its container.",
  );
};
