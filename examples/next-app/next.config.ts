import type { NextConfig } from "next";

/**
 * Nothing is configured, and that is what this example holds.
 *
 * The packages are read the way a consumer's bundler finds them: their published `dist`, under
 * the default export conditions, with no `transpilePackages` entry and no alias. Every chunk of
 * `@mountaya/client-react` and `@mountaya/elements-react` is marked `"use client"` and
 * `@mountaya/client-react/query` carries no directive, so a Server Component and a Client
 * Component each import what they call with no wrapper module between them.
 *
 * The other examples build against the packages' SOURCE, through the `@mountaya/source` export
 * condition their bundler is handed. This one is handed none, so `next build` reads `dist`, and
 * `npm run build:examples` builds the packages before it for that reason.
 */
const nextConfig: NextConfig = {};

export default nextConfig;
