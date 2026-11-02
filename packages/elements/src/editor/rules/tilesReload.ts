import type { Map as MapLibreMap } from "maplibre-gl";

// Reloading a source's tiles is the platform's own concern and has no published seam:
// the façade owns which layers exist and in what order, where this re-points sources
// that already exist at a fresh token. Nothing here adds, removes or ranks a layer, so
// there is no registry for a second writer to disagree with.

/**
 * BustableTileSource is the structural subset of a manifest TileSource the
 * helper reads: the source id MapLibre tracks it under, and the tile URL
 * templates the bust rewrites with a fresh token. Modelled here rather than
 * imported from the generated TileSource so the helper has no read coupling
 * to the wire shape: callers hand whichever subset they hold (the manifest
 * type, or a hand-built `{id, tiles}` pair in a unit test) without a cast.
 */
interface BustableTileSource {
  id: string;
  tiles: readonly string[];
}

/**
 * SourceWithSetTiles is the structural subset of a MapLibre vector source the
 * helper drives. The SDK exposes `setTiles(urls: string[])` as the seam that
 * swaps the URL templates a source fetches from: changing even one character
 * evicts MapLibre's in-memory `_tiles` map AND misses the browser HTTP cache
 * for the new URLs, refetching from the network. `load()` alone re-initialises
 * the source's TileJSON but does NOT evict cached tile data, so a server-side
 * mutation to existing tile coordinates would otherwise keep painting the
 * stale geometry; this is the seam that fixes it.
 *
 * Modelling the dependency structurally means a fresh raster-DEM source (no
 * `setTiles`) is skipped rather than crashing: every itinerary overlay source
 * carries it, but the lookup still defends against a manifest entry that
 * names a non-busable id.
 */
interface SourceWithSetTiles {
  setTiles: (urls: string[]) => void;
}

/**
 * BUST_TOKEN_PARAM is the query-string key a wall-clock cache-bust appends. The
 * backend itinerary/zone tile handlers parse tile coordinates from path params
 * and ignore arbitrary query strings, so the unknown `_t` rides through verbatim:
 * the URL changes (forcing the eviction) but the tile content the backend
 * serves stays identical. A leading underscore distinguishes it from the
 * manifest's own query params (e.g. a signature or an embed key).
 */
const BUST_TOKEN_PARAM = "_t";

/**
 * REVISION_PARAM is the query-string key a change-feed bust appends. Unlike the
 * wall-clock `_t` token the backend ignores, the backend READS this one: it
 * serves the SAME latest content but caches it under a token-scoped, immutable
 * key, so every collaborator converges on one deterministic fresh read per
 * change. The token is the change frame's stream id: monotonic per itinerary
 * and unique per change, where a bare entity revision number would collide
 * across entities (segment A@2 then segment B@2 must not reuse a URL). Used
 * only when a token is supplied; otherwise the wall-clock token forces a plain
 * cache-miss.
 */
const REVISION_PARAM = "revision";

/**
 * BUST_PARAMS is every query-string key a bust may have written. A re-bust
 * strips ALL of them before appending the fresh one, so a switch from a
 * wall-clock token to a revision pin (or an advance from one revision to the
 * next) never stacks two bust params on the URL.
 */
const BUST_PARAMS: readonly string[] = [BUST_TOKEN_PARAM, REVISION_PARAM];

/**
 * appendBustParam rewrites a tile URL template to carry exactly one bust param
 * (`param=token`), dropping any bust param a previous bust left behind (both
 * `_t` and `revision`) so a re-bust replaces rather than stacks, while
 * preserving every other query param (a signature, an embed key). The token is
 * encoded so a reserved character (`&`, `=`) does not split into a separate
 * param. Returns the updated URL; the caller hands the result straight to
 * MapLibre's `setTiles`.
 */
const appendBustParam = (url: string, param: string, token: string): string => {
  const encoded = encodeURIComponent(token);
  const queryStart = url.indexOf("?");

  if (queryStart === -1) {
    return `${url}?${param}=${encoded}`;
  }

  // The URL already carries a query string. Keep every param that is NOT a bust
  // param (so any prior `_t` or `revision` is stripped), then append the fresh
  // one, so a re-bust lands exactly one bust param and never stacks.
  const base = url.slice(0, queryStart);
  const kept = url
    .slice(queryStart + 1)
    .split("&")
    .filter((entry) => entry.length > 0)
    .filter((entry) => {
      const equals = entry.indexOf("=");
      const key = equals === -1 ? entry : entry.slice(0, equals);

      return !BUST_PARAMS.includes(key);
    });

  kept.push(`${param}=${encoded}`);

  return `${base}?${kept.join("&")}`;
};

/**
 * bustItineraryTileCache forces MapLibre to evict its in-memory tile cache for
 * every named source AND miss the browser HTTP cache, so a freshly-persisted
 * segment, waypoint, or zone paints at the current camera without a pan/zoom to
 * evict the cache by hand. Each source's tile URL templates gain a single bust
 * param (any prior one replaced), then are handed to `setTiles`, the SDK's
 * eviction-on-URL-change seam.
 *
 * When `bustToken` is supplied (a collaborator change frame's stream id), the
 * refetch carries it as the `revision` param: the backend serves the latest
 * content under a token-scoped immutable cache entry, so every peer's bust for
 * one change resolves to one deterministic URL. When it is absent, a wall-clock
 * `_t` token forces a plain cache-miss on the same tiles: the local
 * post-commit / zone-refresh path, which has no change frame and where
 * Date.now() is monotonic across consecutive busts within a browser session.
 *
 * `now` is the SEAM for the wall-clock branch, defaulted to `Date.now`. It is a parameter for
 * the reason `random` is one on `pickLivelyColor`: a rule whose output depends on a global is a
 * rule a fixture cannot pin and a second language reproduces only approximately, and the token
 * this produces is part of the URL a peer resolves.
 *
 * A source absent from the current style is silently skipped, since not every
 * style carries every overlay (a 3D terrain may drop one, a freshly-loading
 * style has not added them yet). A source whose entry exposes no `setTiles`
 * (a raster-DEM, a render-only marker source) is also skipped rather than
 * crashing. The helper takes a structural subset of the MapLibre `Map` so
 * callers can wire it from the client without leaking the SDK type past the
 * map quarantine.
 */
export const bustItineraryTileCache = (
  map: Pick<MapLibreMap, "getSource">,
  sources: ReadonlyArray<BustableTileSource>,
  bustToken?: string,
  now: () => number = Date.now,
): void => {
  // A change-feed token scopes the refetch to a deterministic per-change cache
  // entry (the backend reads it); its absence falls back to a wall-clock token
  // that only forces a cache-miss.
  const [param, token] =
    bustToken === undefined ? [BUST_TOKEN_PARAM, now().toString()] : [REVISION_PARAM, bustToken];

  for (const source of sources) {
    const live = map.getSource(source.id) as SourceWithSetTiles | undefined;
    if (!live || typeof live.setTiles !== "function") {
      continue;
    }

    const next = source.tiles.map((url) => appendBustParam(url, param, token));
    live.setTiles(next);
  }
};
