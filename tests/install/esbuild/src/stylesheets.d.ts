/**
 * A stylesheet import, which esbuild bundles and the compiler has no declaration for.
 *
 * An application bundled by Vite or Next.js takes this declaration from the bundler. esbuild
 * ships none, so the application states it.
 */
declare module "*.css";
