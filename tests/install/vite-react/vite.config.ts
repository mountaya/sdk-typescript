import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

/**
 * The configuration a consumer's Vite application has: the React plugin and nothing else.
 *
 * The examples name the `@mountaya/source` condition so they build against the packages'
 * source. A leg leaves it out on purpose, because a consumer's bundler resolves the published
 * build under the default conditions, and that build is what the leg installs.
 */
export default defineConfig({
  plugins: [react()],
});
