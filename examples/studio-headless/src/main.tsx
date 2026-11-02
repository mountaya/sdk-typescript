import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { App } from "./App.js";

/**
 * The mount, and the whole of what this file is.
 *
 * No stylesheet import, unlike `examples/studio-vite/src/main.tsx`. That difference is the
 * example: `@mountaya/studio-react/headless` brings no design system and paints nothing, so
 * there is no sheet to import and nothing to theme.
 *
 * StrictMode is on deliberately. It double-invokes effects in development, which is what finds
 * a store subscription that does not survive being mounted twice, and a consumer's application
 * will have it on.
 */
const container = document.querySelector("#root");

if (container === null) {
  throw new Error("index.html has no #root to mount into.");
}

createRoot(container).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
