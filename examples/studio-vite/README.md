# studio-vite

A Vite application that mounts the Mountaya studio, and the thing
`packages/studio-react/README.md`'s getting-started snippet is checked against.

```bash
npm install
npm run dev --workspace @mountaya/example-studio-vite
```

Replace `pk_…` and `user_…` in `src/Studio.tsx` with a publishable key and the id of the member
the writes act as, and serve `/api/mountaya-session` from your own backend, and the studio is
live. That endpoint is the one piece this example cannot hold: it mints the session token the
studio runs on, which takes your secret key, so it runs on your server and nowhere else
(`@mountaya/client`'s README shows the call). It mints with `surface: "studio-embedded"`, the
only surface a studio host takes: what the studio draws and asks under that token is never
counted toward your organization's limits. The page fetches the token as it loads, the studio
mounts once the first token lands, and the token is refreshed before it expires.

The key carries the `studio-embedded`, `tiles` and `data` scopes: the studio's writes take the
first, which includes the `publishing` scope its reads take, its map takes the second, and the
Data API's routes and places the third.

## What here a real application would not copy

`vite.config.ts` names the `@mountaya/source` export condition, so this builds against the packages'
TypeScript rather than their `dist`. That is what makes the example a gate: a change to a component
is compiled by the next build with nothing in between. A consumer's bundler resolves `dist` under
the default conditions, which is what `scripts/check/packaging/packaging.test.mjs` holds every
package to.

The dependency versions are exact and match the workspace, because npm links them from the
repository rather than fetching them. The names are `@mountaya/studio-react`'s install line,
the package and every peer it reaches, with `react-dom` for the page it renders into. The
example imports several of them by name (`@mountaya/client/browser`, the French bundles), and a
strict installer places only what an application declares.

## Why the component is its own file

`src/Studio.tsx` is byte-identical to a fenced block in `packages/studio-react/README.md`, and
`scripts/check/readme/readme-examples.test.mjs` fails if the two drift. A README snippet nobody
compiles is the documentation that goes wrong first, and one that is compiled but never run is the
second.
