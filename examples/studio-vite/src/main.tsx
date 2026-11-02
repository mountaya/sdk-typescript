import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import "@mountaya/studio-react/styles.css";

import { Studio } from "./Studio.js";

/**
 * The mount, which is all this file is.
 *
 * The stylesheet is here rather than beside the component because it is an application-level
 * decision, one import, once, wherever the studio is mounted, and putting it in the component
 * would make it look like something to repeat per surface.
 *
 * StrictMode is on deliberately. It double-invokes effects in development, which is exactly
 * what finds a map, a store subscription or a collaboration session that does not survive being
 * mounted twice, and a consumer's application will have it on.
 */
const container = document.querySelector("#root");

if (container === null) {
  throw new Error("index.html has no #root to mount into.");
}

createRoot(container).render(
  <StrictMode>
    <Studio />
  </StrictMode>,
);
