import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import "@mountaya/elements-react/styles.css";

import { ItineraryMap } from "./ItineraryMap.js";

/**
 * The mount, the one stylesheet and the two values the page is configured with.
 *
 * `@mountaya/elements-react/styles.css` carries the renderer's rules and then the elements' own,
 * so it is the only stylesheet import of this application. It sits here and not beside the
 * component because it is imported once, where the application mounts.
 *
 * Vite writes both variables into the bundle as it builds or serves, so each has a placeholder
 * to fall back on: a build with neither set still compiles the whole page, and the page then
 * says which request the placeholder failed.
 *
 * StrictMode is on deliberately. It builds, tears down and rebuilds the map on a development
 * mount, which is what finds a map or a token subscription that does not survive it, and an
 * application of yours has it on.
 */
const container = document.querySelector("#root");
const publishableKey = import.meta.env.VITE_MOUNTAYA_PUBLISHABLE_KEY ?? "pk_…";
const itineraryId = import.meta.env.VITE_MOUNTAYA_ITINERARY_ID ?? "itin_…";

if (container === null) {
  throw new Error("index.html has no #root to mount into.");
}

createRoot(container).render(
  <StrictMode>
    <ItineraryMap itineraryId={itineraryId} publishableKey={publishableKey} />
  </StrictMode>,
);
