// GENERATED FILE. DO NOT EDIT.
//
// Types for the public 'tiles' surface, generated from
// the mountaya/schemas contract (openapi/tiles.yaml).
//
// Edit the spec in mountaya/schemas, not this file.
export interface paths {
    "/v1/tile-layers": {
        parameters: {
            query?: {
                /**
                 * @description The studio scope the map draws in, named by the organization's identifier. A
                 *     value that is not a UUID in its canonical form, or the nil UUID, is a `400`
                 *     naming `organization_id`.
                 *
                 *     Under a publishable key or a share token it may name only the credential's
                 *     own organization: any other identifier is a `403`, whether or not it exists.
                 *     It changes nothing but being echoed, so a request sending it is answered as
                 *     one that omits it, and every URL template an answer returns under
                 *     `sources[].tiles` for a layer that takes it carries the same
                 *     `organization_id`.
                 *
                 *     A request from Mountaya's web application, which carries the person's own
                 *     session rather than a key or a share token, uses it to choose the scope it
                 *     draws in. Omitted, the scope is the person's own space, which has no
                 *     identifier of its own to send. Naming an organization the person is a member
                 *     of makes that organization the scope. Any other identifier, an organization
                 *     the person is not a member of or one that does not exist, is a `404`, so the
                 *     parameter cannot be used to learn which organizations exist.
                 *
                 *     What a scope draws depends on the layer. The overlays served under a key or a
                 *     share token are the ones the organization's overlay allowlist admits. From
                 *     Mountaya's web application, the person's own space draws the points of
                 *     interest alone, and an organization draws every overlay when it holds Map
                 *     Studio and the points of interest alone when it does not, an overlay outside
                 *     the scope being a `403`. The itinerary and zone tiles draw what the scope
                 *     holds: in the person's own space, their own itineraries and zones, which
                 *     belong to no organization, and in an organization, its itineraries and zones,
                 *     never those of another space the person belongs to.
                 * @example d5a83e17-92c6-4b0f-a7d3-1e6482f9c05b
                 */
                organization_id?: components["parameters"]["OrganizationIdQuery"] | undefined;
            } | undefined;
            header?: {
                /**
                 * @description The languages the caller reads, as an HTTP language preference list. It
                 *     selects the language of each error `message`, and of the names a read
                 *     localizes, from the languages Mountaya translates into; a language it does
                 *     not translate into, or no header at all, is answered in English. It never
                 *     changes a shape, an identifier or a code, so a client branches on
                 *     `extensions.code` whatever it asks for. An SDK sets it once for the client
                 *     rather than taking it on each call.
                 * @example fr-CH, fr;q=0.9, en;q=0.8
                 */
                "Accept-Language"?: components["parameters"]["AcceptLanguageHeader"] | undefined;
            } | undefined;
            path?: undefined;
            cookie?: undefined;
        };
        /**
         * List the terrains, overlays and layers this API draws.
         * @description Returns the map layer catalog this API draws from: the terrain base maps,
         *     the elevation raster the terrains are shaded from, the grouped overlay
         *     layers, and the two layers that draw itineraries and zones. It is the
         *     catalog the Map Studio API's `getLayers` answers at its `/v1/layers`, in the
         *     same shape, served here under the `tiles` scope, so a map drawn with the
         *     Tile API alone finds every layer by its slug without Map Publishing.
         *
         *     Under a publishable key or a share token, `overlays` lists only the
         *     overlays the organization's overlay allowlist admits, the ones this API
         *     draws for the credential, and a group left with none is dropped: the
         *     allowlist starts empty on a new organization, so the groups are empty until
         *     Mountaya sets it as the organization's agreement states. An overlay listed
         *     here may still be drawn only at the present instant: the organization's
         *     overlay time control decides whether one whose `capabilities.server.timestamp`
         *     is true is drawn more than 15 minutes from the current instant, which this
         *     catalog does not report. The terrains, the elevation raster and the
         *     itinerary and zone layers are listed for every credential.
         *
         *     The optional `organization_id` names the studio scope the catalog is drawn
         *     for, as on the overlay routes. Under a publishable key or a share token it
         *     may name only the credential's own organization and changes nothing. From
         *     Mountaya's web application it chooses between the person's own space and an
         *     organization they are a member of, and `overlays` lists every overlay in
         *     either, so the studio can show the ones the scope does not draw, locked.
         *     This API draws the points of interest alone in the person's own space and
         *     in an organization that does not hold Map Studio, and every overlay in one
         *     that does, and the itinerary and zone layers draw the scope's own
         *     itineraries and zones. When it is sent, the tile URL template of every
         *     overlay and of the itinerary and zone layers carries it on, so the tiles a
         *     map fetches are drawn in the scope the catalog was served for.
         *
         *     Like a specification, the catalog is never recorded, and it counts toward
         *     the per-minute bounds "What is counted" lists for its surface.
         *
         *     A publishable key needs the `tiles` scope, or `publishing` on a request from
         *     a page on Mountaya's own domain. A share token carries its own authority and
         *     needs none.
         */
        get: operations["getTileLayers"];
        put?: undefined;
        post?: undefined;
        delete?: undefined;
        options?: undefined;
        head?: undefined;
        patch?: undefined;
        trace?: undefined;
    };
    "/v1/terrains/{terrain}/{variant}/style": {
        parameters: {
            query?: undefined;
            header?: {
                /**
                 * @description The languages the caller reads, as an HTTP language preference list. It
                 *     selects the language of each error `message`, and of the names a read
                 *     localizes, from the languages Mountaya translates into; a language it does
                 *     not translate into, or no header at all, is answered in English. It never
                 *     changes a shape, an identifier or a code, so a client branches on
                 *     `extensions.code` whatever it asks for. An SDK sets it once for the client
                 *     rather than taking it on each call.
                 * @example fr-CH, fr;q=0.9, en;q=0.8
                 */
                "Accept-Language"?: components["parameters"]["AcceptLanguageHeader"] | undefined;
            } | undefined;
            path: {
                /**
                 * @description Terrain slug, such as `topo` or `winter`. It is the `slug` this API's
                 *     `getTileLayers`, and the Map Studio API's `getLayers`, report for each
                 *     terrain, and it carries that field's shape exactly: lowercase letters,
                 *     digits and single hyphens. A slug the catalog does not list is a `404`.
                 *     Every terrain the catalog lists is served to every credential this API
                 *     takes: a base map carries no organization's data, so no safety rule
                 *     narrows which terrain is drawn.
                 * @example topo
                 */
                terrain: components["parameters"]["TerrainPath"];
                /**
                 * @description The rendition of the terrain: `light` for a light color scheme, `dark` for a
                 *     dark one. Every terrain the catalog lists publishes both.
                 * @example light
                 */
                variant: components["parameters"]["TerrainVariantPath"];
            };
            cookie?: undefined;
        };
        /**
         * Retrieve a terrain rendition as a map style document.
         * @description Returns one rendition of a terrain, light or dark, as a complete map style
         *     document in the MapLibre Style Specification, ready to hand to a map
         *     renderer unmodified. It is the address the layer catalog answers under
         *     `terrains[].variants.<variant>.style.url`, so a client reads it from the
         *     catalog rather than writing it.
         *
         *     Mountaya fetches it from its base-map provider and answers it with every
         *     address it holds rewritten to point at this API, so a map renderer reaches
         *     the whole base map here, under the credential it sends here, and no answer
         *     carries a credential of Mountaya's. Every source of the style that fetches
         *     tiles carries its `tiles` template on `getTerrainSourceTile` rather than a
         *     `url` of its own, its `sprite` names `getTerrainSprite` and its `glyphs`
         *     names `getTerrainGlyph`, each under the same terrain and rendition as the
         *     style. A source that names no address, such as the provider's
         *     attribution-only source, reaches a client as the provider wrote it.
         *
         *     The answer is the style document itself, not wrapped in this API's envelope,
         *     because a renderer reads it as it arrives. This route is consumed as an
         *     address handed to a map renderer rather than called directly, so the
         *     generated SDKs bind no method for it.
         *
         *     A publishable key needs the `tiles` scope, or `publishing` on a request from
         *     a page on Mountaya's own domain, exactly as an overlay tile does. A share
         *     token carries its own authority and needs none. A session token beside the
         *     key changes nothing about what is served: a base map is the same for every
         *     caller.
         *
         *     Recorded as the organization's Tile API usage under the resource type
         *     `terrain`, on the surface the request comes from, and never counted toward
         *     the organization's per-minute limit or its monthly allowance: a base map is
         *     the frame every other layer is drawn in, and drawing it is Mountaya's cost
         *     rather than the organization's, so a spent monthly allowance never
         *     refuses it either. One bound holds it instead, on every surface and in
         *     place of the surface's others: 6,000 a minute per client IP address, policy
         *     `"address"`, and a request past it is a `429` with `Retry-After`. The
         *     organization's zoom bounds and geographic boundaries do not apply to it.
         */
        get: operations["getTerrainStyle"];
        put?: undefined;
        post?: undefined;
        delete?: undefined;
        options?: undefined;
        head?: undefined;
        patch?: undefined;
        trace?: undefined;
    };
    "/v1/terrains/{terrain}/{variant}/tiles.json": {
        parameters: {
            query?: undefined;
            header?: {
                /**
                 * @description The languages the caller reads, as an HTTP language preference list. It
                 *     selects the language of each error `message`, and of the names a read
                 *     localizes, from the languages Mountaya translates into; a language it does
                 *     not translate into, or no header at all, is answered in English. It never
                 *     changes a shape, an identifier or a code, so a client branches on
                 *     `extensions.code` whatever it asks for. An SDK sets it once for the client
                 *     rather than taking it on each call.
                 * @example fr-CH, fr;q=0.9, en;q=0.8
                 */
                "Accept-Language"?: components["parameters"]["AcceptLanguageHeader"] | undefined;
            } | undefined;
            path: {
                /**
                 * @description Terrain slug, such as `topo` or `winter`. It is the `slug` this API's
                 *     `getTileLayers`, and the Map Studio API's `getLayers`, report for each
                 *     terrain, and it carries that field's shape exactly: lowercase letters,
                 *     digits and single hyphens. A slug the catalog does not list is a `404`.
                 *     Every terrain the catalog lists is served to every credential this API
                 *     takes: a base map carries no organization's data, so no safety rule
                 *     narrows which terrain is drawn.
                 * @example topo
                 */
                terrain: components["parameters"]["TerrainPath"];
                /**
                 * @description The rendition of the terrain: `light` for a light color scheme, `dark` for a
                 *     dark one. Every terrain the catalog lists publishes both.
                 * @example light
                 */
                variant: components["parameters"]["TerrainVariantPath"];
            };
            cookie?: undefined;
        };
        /**
         * Retrieve a terrain rendition as a TileJSON tile source.
         * @description Returns one rendition of a terrain, light or dark, as a raster tile source
         *     described by a TileJSON document, for a client composing a style of its
         *     own rather than drawing the terrain's. It is the address the layer catalog
         *     answers under `terrains[].variants.<variant>.tiles.url`, so a client reads
         *     it from the catalog rather than writing it.
         *
         *     Mountaya fetches it from its base-map provider and answers it with every
         *     address it holds rewritten to point at this API, so a map renderer reaches
         *     the whole base map here, under the credential it sends here, and no answer
         *     carries a credential of Mountaya's. The document's `tiles` template is
         *     `getTerrainTile`.
         *
         *     The answer is the TileJSON document itself, not wrapped in this API's
         *     envelope, because a renderer reads it as it arrives. This route is consumed
         *     as an address handed to a map renderer rather than called directly, so the
         *     generated SDKs bind no method for it.
         *
         *     A publishable key needs the `tiles` scope, or `publishing` on a request from
         *     a page on Mountaya's own domain, exactly as an overlay tile does. A share
         *     token carries its own authority and needs none. A session token beside the
         *     key changes nothing about what is served: a base map is the same for every
         *     caller.
         *
         *     Recorded as the organization's Tile API usage under the resource type
         *     `terrain`, on the surface the request comes from, and never counted toward
         *     the organization's per-minute limit or its monthly allowance: a base map is
         *     the frame every other layer is drawn in, and drawing it is Mountaya's cost
         *     rather than the organization's, so a spent monthly allowance never
         *     refuses it either. One bound holds it instead, on every surface and in
         *     place of the surface's others: 6,000 a minute per client IP address, policy
         *     `"address"`, and a request past it is a `429` with `Retry-After`. The
         *     organization's zoom bounds and geographic boundaries do not apply to it.
         */
        get: operations["getTerrainTileJson"];
        put?: undefined;
        post?: undefined;
        delete?: undefined;
        options?: undefined;
        head?: undefined;
        patch?: undefined;
        trace?: undefined;
    };
    "/v1/terrains/{terrain}/{variant}/{z}/{x}/{y}": {
        parameters: {
            query?: undefined;
            header?: {
                /**
                 * @description The languages the caller reads, as an HTTP language preference list. It
                 *     selects the language of each error `message`, and of the names a read
                 *     localizes, from the languages Mountaya translates into; a language it does
                 *     not translate into, or no header at all, is answered in English. It never
                 *     changes a shape, an identifier or a code, so a client branches on
                 *     `extensions.code` whatever it asks for. An SDK sets it once for the client
                 *     rather than taking it on each call.
                 * @example fr-CH, fr;q=0.9, en;q=0.8
                 */
                "Accept-Language"?: components["parameters"]["AcceptLanguageHeader"] | undefined;
            } | undefined;
            path: {
                /**
                 * @description Terrain slug, such as `topo` or `winter`. It is the `slug` this API's
                 *     `getTileLayers`, and the Map Studio API's `getLayers`, report for each
                 *     terrain, and it carries that field's shape exactly: lowercase letters,
                 *     digits and single hyphens. A slug the catalog does not list is a `404`.
                 *     Every terrain the catalog lists is served to every credential this API
                 *     takes: a base map carries no organization's data, so no safety rule
                 *     narrows which terrain is drawn.
                 * @example topo
                 */
                terrain: components["parameters"]["TerrainPath"];
                /**
                 * @description The rendition of the terrain: `light` for a light color scheme, `dark` for a
                 *     dark one. Every terrain the catalog lists publishes both.
                 * @example light
                 */
                variant: components["parameters"]["TerrainVariantPath"];
                /**
                 * @description Zoom level. Higher values show more detail over a smaller area. On a
                 *     publishable-key request for anything but the base map (a terrain's tiles,
                 *     the tiles of the sources its style draws and the elevation raster's), the
                 *     organization's zoom-bounds safety rule narrows the accepted range, and a `z`
                 *     outside it is a 400 naming `z`, so a structurally valid value can still be
                 *     refused. Each layer's `zoom_min` and `zoom_max` in the specification say
                 *     where a map should ask for tiles; they are not a refusal. A specification served to a publishable key reports them
                 *     already narrowed to that rule, so a map that follows it asks only for a `z`
                 *     the rule accepts.
                 * @example 12
                 */
                z: components["parameters"]["ZPath"];
                /**
                 * @description Tile column index at the given zoom level, from 0 to 2^z - 1 inclusive.
                 *     An index at or past 2^z addresses no tile and is a `400` naming `x`,
                 *     as a negative or non-integer one is, so an index computed wrongly is
                 *     refused before anything is drawn or fetched for it.
                 * @example 2126
                 */
                x: components["parameters"]["XPath"];
                /**
                 * @description Tile row index at the given zoom level, from 0 to 2^z - 1 inclusive.
                 *     An index at or past 2^z addresses no tile and is a `400` naming `y`,
                 *     as a negative or non-integer one is, so an index computed wrongly is
                 *     refused before anything is drawn or fetched for it.
                 * @example 1458
                 */
                y: components["parameters"]["YPath"];
            };
            cookie?: undefined;
        };
        /**
         * Retrieve a raster tile of a terrain rendition.
         * @description Returns one raster tile of a terrain rendition at the given zoom level, x
         *     and y coordinates, as an image whose format the `Content-Type` header says.
         *     It is the `tiles` template of the rendition's TileJSON document,
         *     `getTerrainTileJson`, with the `{z}`, `{x}` and `{y}` placeholders intact,
         *     and a map library expands and fetches it on its own schedule, so the
         *     generated SDKs bind no method for it.
         *
         *     Mountaya fetches it from its base-map provider and answers it with every
         *     address it holds rewritten to point at this API, so a map renderer reaches
         *     the whole base map here, under the credential it sends here, and no answer
         *     carries a credential of Mountaya's.
         *
         *     A publishable key needs the `tiles` scope, or `publishing` on a request from
         *     a page on Mountaya's own domain, exactly as an overlay tile does. A share
         *     token carries its own authority and needs none. A session token beside the
         *     key changes nothing about what is served: a base map is the same for every
         *     caller.
         *
         *     Recorded as the organization's Tile API usage under the resource type
         *     `terrain`, on the surface the request comes from, and never counted toward
         *     the organization's per-minute limit or its monthly allowance: a base map is
         *     the frame every other layer is drawn in, and drawing it is Mountaya's cost
         *     rather than the organization's, so a spent monthly allowance never
         *     refuses it either. One bound holds it instead, on every surface and in
         *     place of the surface's others: 6,000 a minute per client IP address, policy
         *     `"address"`, and a request past it is a `429` with `Retry-After`. The
         *     organization's zoom bounds and geographic boundaries do not apply to it.
         */
        get: operations["getTerrainTile"];
        put?: undefined;
        post?: undefined;
        delete?: undefined;
        options?: undefined;
        head?: undefined;
        patch?: undefined;
        trace?: undefined;
    };
    "/v1/terrains/{terrain}/{variant}/sprites/{sprite_file}": {
        parameters: {
            query?: undefined;
            header?: {
                /**
                 * @description The languages the caller reads, as an HTTP language preference list. It
                 *     selects the language of each error `message`, and of the names a read
                 *     localizes, from the languages Mountaya translates into; a language it does
                 *     not translate into, or no header at all, is answered in English. It never
                 *     changes a shape, an identifier or a code, so a client branches on
                 *     `extensions.code` whatever it asks for. An SDK sets it once for the client
                 *     rather than taking it on each call.
                 * @example fr-CH, fr;q=0.9, en;q=0.8
                 */
                "Accept-Language"?: components["parameters"]["AcceptLanguageHeader"] | undefined;
            } | undefined;
            path: {
                /**
                 * @description Terrain slug, such as `topo` or `winter`. It is the `slug` this API's
                 *     `getTileLayers`, and the Map Studio API's `getLayers`, report for each
                 *     terrain, and it carries that field's shape exactly: lowercase letters,
                 *     digits and single hyphens. A slug the catalog does not list is a `404`.
                 *     Every terrain the catalog lists is served to every credential this API
                 *     takes: a base map carries no organization's data, so no safety rule
                 *     narrows which terrain is drawn.
                 * @example topo
                 */
                terrain: components["parameters"]["TerrainPath"];
                /**
                 * @description The rendition of the terrain: `light` for a light color scheme, `dark` for a
                 *     dark one. Every terrain the catalog lists publishes both.
                 * @example light
                 */
                variant: components["parameters"]["TerrainVariantPath"];
                /**
                 * @description The sprite file a map renderer asks for: `sprite.json` and `sprite.png`, the
                 *     index and the sheet of the terrain's icons, or `sprite@2x.json` and
                 *     `sprite@2x.png`, the same at twice the pixel density. A renderer derives all
                 *     four from the `sprite` URL of the terrain's style, so read them from there
                 *     rather than writing them. Any other name is a `400` naming `sprite_file`.
                 * @example sprite@2x.png
                 */
                sprite_file: components["parameters"]["TerrainSpriteFilePath"];
            };
            cookie?: undefined;
        };
        /**
         * Retrieve a terrain rendition's sprite index or sprite sheet.
         * @description Returns one of the four sprite files of a terrain rendition: `sprite.json`,
         *     the index of the icons the style draws, `sprite.png`, the sheet they are cut
         *     from, and `sprite@2x.json` and `sprite@2x.png`, the same at twice the pixel
         *     density. A map renderer derives all four from the `sprite` address of the
         *     terrain's style, `getTerrainStyle`, and fetches the ones the screen needs on
         *     its own, so the generated SDKs bind no method for it.
         *
         *     Mountaya fetches it from its base-map provider and answers it with every
         *     address it holds rewritten to point at this API, so a map renderer reaches
         *     the whole base map here, under the credential it sends here, and no answer
         *     carries a credential of Mountaya's.
         *
         *     A publishable key needs the `tiles` scope, or `publishing` on a request from
         *     a page on Mountaya's own domain, exactly as an overlay tile does. A share
         *     token carries its own authority and needs none. A session token beside the
         *     key changes nothing about what is served: a base map is the same for every
         *     caller.
         *
         *     Recorded as the organization's Tile API usage under the resource type
         *     `terrain`, on the surface the request comes from, and never counted toward
         *     the organization's per-minute limit or its monthly allowance: a base map is
         *     the frame every other layer is drawn in, and drawing it is Mountaya's cost
         *     rather than the organization's, so a spent monthly allowance never
         *     refuses it either. One bound holds it instead, on every surface and in
         *     place of the surface's others: 6,000 a minute per client IP address, policy
         *     `"address"`, and a request past it is a `429` with `Retry-After`. The
         *     organization's zoom bounds and geographic boundaries do not apply to it.
         */
        get: operations["getTerrainSprite"];
        put?: undefined;
        post?: undefined;
        delete?: undefined;
        options?: undefined;
        head?: undefined;
        patch?: undefined;
        trace?: undefined;
    };
    "/v1/terrains/{terrain}/{variant}/sources/{terrain_source}/{z}/{x}/{y}": {
        parameters: {
            query?: undefined;
            header?: {
                /**
                 * @description The languages the caller reads, as an HTTP language preference list. It
                 *     selects the language of each error `message`, and of the names a read
                 *     localizes, from the languages Mountaya translates into; a language it does
                 *     not translate into, or no header at all, is answered in English. It never
                 *     changes a shape, an identifier or a code, so a client branches on
                 *     `extensions.code` whatever it asks for. An SDK sets it once for the client
                 *     rather than taking it on each call.
                 * @example fr-CH, fr;q=0.9, en;q=0.8
                 */
                "Accept-Language"?: components["parameters"]["AcceptLanguageHeader"] | undefined;
            } | undefined;
            path: {
                /**
                 * @description Terrain slug, such as `topo` or `winter`. It is the `slug` this API's
                 *     `getTileLayers`, and the Map Studio API's `getLayers`, report for each
                 *     terrain, and it carries that field's shape exactly: lowercase letters,
                 *     digits and single hyphens. A slug the catalog does not list is a `404`.
                 *     Every terrain the catalog lists is served to every credential this API
                 *     takes: a base map carries no organization's data, so no safety rule
                 *     narrows which terrain is drawn.
                 * @example topo
                 */
                terrain: components["parameters"]["TerrainPath"];
                /**
                 * @description The rendition of the terrain: `light` for a light color scheme, `dark` for a
                 *     dark one. Every terrain the catalog lists publishes both.
                 * @example light
                 */
                variant: components["parameters"]["TerrainVariantPath"];
                /**
                 * @description The identifier of one of the tile sources the rendition's style draws from,
                 *     as the `tiles` URL template of that source in the style names it. The set
                 *     follows the terrains and changes with them, so read it from the style
                 *     rather than writing it. An identifier the rendition's style does not name is
                 *     a `404`, even when another terrain's style names it.
                 * @example topo-planet
                 */
                terrain_source: components["parameters"]["TerrainSourcePath"];
                /**
                 * @description Zoom level. Higher values show more detail over a smaller area. On a
                 *     publishable-key request for anything but the base map (a terrain's tiles,
                 *     the tiles of the sources its style draws and the elevation raster's), the
                 *     organization's zoom-bounds safety rule narrows the accepted range, and a `z`
                 *     outside it is a 400 naming `z`, so a structurally valid value can still be
                 *     refused. Each layer's `zoom_min` and `zoom_max` in the specification say
                 *     where a map should ask for tiles; they are not a refusal. A specification served to a publishable key reports them
                 *     already narrowed to that rule, so a map that follows it asks only for a `z`
                 *     the rule accepts.
                 * @example 12
                 */
                z: components["parameters"]["ZPath"];
                /**
                 * @description Tile column index at the given zoom level, from 0 to 2^z - 1 inclusive.
                 *     An index at or past 2^z addresses no tile and is a `400` naming `x`,
                 *     as a negative or non-integer one is, so an index computed wrongly is
                 *     refused before anything is drawn or fetched for it.
                 * @example 2126
                 */
                x: components["parameters"]["XPath"];
                /**
                 * @description Tile row index at the given zoom level, from 0 to 2^z - 1 inclusive.
                 *     An index at or past 2^z addresses no tile and is a `400` naming `y`,
                 *     as a negative or non-integer one is, so an index computed wrongly is
                 *     refused before anything is drawn or fetched for it.
                 * @example 1458
                 */
                y: components["parameters"]["YPath"];
            };
            cookie?: undefined;
        };
        /**
         * Retrieve a tile of a source a terrain rendition's style draws.
         * @description Returns one tile of one of the sources a terrain rendition's style draws
         *     from, vector or raster, at the given zoom level, x and y coordinates. It is
         *     the `tiles` template every source of `getTerrainStyle` that fetches tiles
         *     carries, under the same terrain and rendition as the style, with the `{z}`,
         *     `{x}` and `{y}` placeholders intact, and a map renderer expands and fetches
         *     it on its own schedule, so the generated SDKs bind no method for it.
         *
         *     A vector source answers a Mapbox Vector Tile (`application/x-protobuf`), and
         *     a raster one an image, as the `Content-Type` header says. A zero-length
         *     vector tile is a valid empty one, and is the answer for a square inside the
         *     source's range that the source holds nothing on.
         *
         *     Mountaya fetches it from its base-map provider and answers it with every
         *     address it holds rewritten to point at this API, so a map renderer reaches
         *     the whole base map here, under the credential it sends here, and no answer
         *     carries a credential of Mountaya's.
         *
         *     A publishable key needs the `tiles` scope, or `publishing` on a request from
         *     a page on Mountaya's own domain, exactly as an overlay tile does. A share
         *     token carries its own authority and needs none. A session token beside the
         *     key changes nothing about what is served: a base map is the same for every
         *     caller.
         *
         *     Recorded as the organization's Tile API usage under the resource type
         *     `terrain`, on the surface the request comes from, and never counted toward
         *     the organization's per-minute limit or its monthly allowance: a base map is
         *     the frame every other layer is drawn in, and drawing it is Mountaya's cost
         *     rather than the organization's, so a spent monthly allowance never
         *     refuses it either. One bound holds it instead, on every surface and in
         *     place of the surface's others: 6,000 a minute per client IP address, policy
         *     `"address"`, and a request past it is a `429` with `Retry-After`. The
         *     organization's zoom bounds and geographic boundaries do not apply to it.
         */
        get: operations["getTerrainSourceTile"];
        put?: undefined;
        post?: undefined;
        delete?: undefined;
        options?: undefined;
        head?: undefined;
        patch?: undefined;
        trace?: undefined;
    };
    "/v1/terrains/{terrain}/{variant}/glyphs/{fontstack}/{glyph_range}": {
        parameters: {
            query?: undefined;
            header?: {
                /**
                 * @description The languages the caller reads, as an HTTP language preference list. It
                 *     selects the language of each error `message`, and of the names a read
                 *     localizes, from the languages Mountaya translates into; a language it does
                 *     not translate into, or no header at all, is answered in English. It never
                 *     changes a shape, an identifier or a code, so a client branches on
                 *     `extensions.code` whatever it asks for. An SDK sets it once for the client
                 *     rather than taking it on each call.
                 * @example fr-CH, fr;q=0.9, en;q=0.8
                 */
                "Accept-Language"?: components["parameters"]["AcceptLanguageHeader"] | undefined;
            } | undefined;
            path: {
                /**
                 * @description Terrain slug, such as `topo` or `winter`. It is the `slug` this API's
                 *     `getTileLayers`, and the Map Studio API's `getLayers`, report for each
                 *     terrain, and it carries that field's shape exactly: lowercase letters,
                 *     digits and single hyphens. A slug the catalog does not list is a `404`.
                 *     Every terrain the catalog lists is served to every credential this API
                 *     takes: a base map carries no organization's data, so no safety rule
                 *     narrows which terrain is drawn.
                 * @example topo
                 */
                terrain: components["parameters"]["TerrainPath"];
                /**
                 * @description The rendition of the terrain: `light` for a light color scheme, `dark` for a
                 *     dark one. Every terrain the catalog lists publishes both.
                 * @example light
                 */
                variant: components["parameters"]["TerrainVariantPath"];
                /**
                 * @description The font stack a style's text layer names under `text-font`, its fonts
                 *     joined by commas, as a map renderer puts it in the `glyphs` URL template of
                 *     the terrain's style. A rendition publishes a stack when each of its fonts is
                 *     one the rendition's style names under `text-font`, or one of the fonts a map
                 *     renderer asks for a text layer that names none (`Open Sans Regular` and
                 *     `Arial Unicode MS Regular`). A stack naming any other font is a `404`, even
                 *     when another terrain's style names it.
                 * @example Noto Sans Regular,Noto Sans Bold
                 */
                fontstack: components["parameters"]["GlyphFontstackPath"];
                /**
                 * @description The block of 256 Unicode code points the glyphs are asked for, as a map
                 *     renderer writes it into the `glyphs` URL template: its first and last code
                 *     points joined by a hyphen, with the `.pbf` extension, such as `0-255.pbf`
                 *     or `256-511.pbf`. A block that does not start at a multiple of 256 and end
                 *     255 later, or one past `65280-65535.pbf`, is a `400` naming `glyph_range`.
                 * @example 0-255.pbf
                 */
                glyph_range: components["parameters"]["GlyphRangePath"];
            };
            cookie?: undefined;
        };
        /**
         * Retrieve a range of glyphs for a terrain style's labels.
         * @description Returns the glyphs of one font stack for a block of 256 Unicode code points,
         *     as the protocol-buffer glyph format a map renderer draws text with. It is
         *     the `glyphs` template every terrain style, `getTerrainStyle`, carries, under
         *     the same terrain and rendition as the style, and a renderer expands it with
         *     the font stack and the code-point range each label needs and fetches it on
         *     its own, so the generated SDKs bind no method for it.
         *
         *     Mountaya fetches it from its base-map provider and answers it with every
         *     address it holds rewritten to point at this API, so a map renderer reaches
         *     the whole base map here, under the credential it sends here, and no answer
         *     carries a credential of Mountaya's.
         *
         *     A publishable key needs the `tiles` scope, or `publishing` on a request from
         *     a page on Mountaya's own domain, exactly as an overlay tile does. A share
         *     token carries its own authority and needs none. A session token beside the
         *     key changes nothing about what is served: a base map is the same for every
         *     caller.
         *
         *     Recorded as the organization's Tile API usage under the resource type
         *     `terrain`, on the surface the request comes from, and never counted toward
         *     the organization's per-minute limit or its monthly allowance: a base map is
         *     the frame every other layer is drawn in, and drawing it is Mountaya's cost
         *     rather than the organization's, so a spent monthly allowance never
         *     refuses it either. One bound holds it instead, on every surface and in
         *     place of the surface's others: 6,000 a minute per client IP address, policy
         *     `"address"`, and a request past it is a `429` with `Retry-After`. The
         *     organization's zoom bounds and geographic boundaries do not apply to it.
         */
        get: operations["getTerrainGlyph"];
        put?: undefined;
        post?: undefined;
        delete?: undefined;
        options?: undefined;
        head?: undefined;
        patch?: undefined;
        trace?: undefined;
    };
    "/v1/elevation/tiles.json": {
        parameters: {
            query?: undefined;
            header?: {
                /**
                 * @description The languages the caller reads, as an HTTP language preference list. It
                 *     selects the language of each error `message`, and of the names a read
                 *     localizes, from the languages Mountaya translates into; a language it does
                 *     not translate into, or no header at all, is answered in English. It never
                 *     changes a shape, an identifier or a code, so a client branches on
                 *     `extensions.code` whatever it asks for. An SDK sets it once for the client
                 *     rather than taking it on each call.
                 * @example fr-CH, fr;q=0.9, en;q=0.8
                 */
                "Accept-Language"?: components["parameters"]["AcceptLanguageHeader"] | undefined;
            } | undefined;
            path?: undefined;
            cookie?: undefined;
        };
        /**
         * Retrieve the elevation raster as a TileJSON tile source.
         * @description Returns the elevation raster a renderer reads heights out of as a
         *     `raster-dem` source described by a TileJSON document, with the
         *     `encoding` its pixels are decoded with. It is the address the layer catalog
         *     answers under `elevation.url`, so a client reads it from the catalog rather
         *     than writing it.
         *
         *     Mountaya fetches it from its base-map provider and answers it with every
         *     address it holds rewritten to point at this API, so a map renderer reaches
         *     the whole base map here, under the credential it sends here, and no answer
         *     carries a credential of Mountaya's. The document's `tiles` template is
         *     `getElevationTile`.
         *
         *     The answer is the TileJSON document itself, not wrapped in this API's
         *     envelope, because a renderer reads it as it arrives. This route is consumed
         *     as an address handed to a map renderer rather than called directly, so the
         *     generated SDKs bind no method for it.
         *
         *     A publishable key needs the `tiles` scope, or `publishing` on a request from
         *     a page on Mountaya's own domain, exactly as an overlay tile does. A share
         *     token carries its own authority and needs none. A session token beside the
         *     key changes nothing about what is served: a base map is the same for every
         *     caller.
         *
         *     Recorded as the organization's Tile API usage under the resource type
         *     `terrain`, on the surface the request comes from, and never counted toward
         *     the organization's per-minute limit or its monthly allowance: a base map is
         *     the frame every other layer is drawn in, and drawing it is Mountaya's cost
         *     rather than the organization's, so a spent monthly allowance never
         *     refuses it either. One bound holds it instead, on every surface and in
         *     place of the surface's others: 6,000 a minute per client IP address, policy
         *     `"address"`, and a request past it is a `429` with `Retry-After`. The
         *     organization's zoom bounds and geographic boundaries do not apply to it.
         */
        get: operations["getElevationTileJson"];
        put?: undefined;
        post?: undefined;
        delete?: undefined;
        options?: undefined;
        head?: undefined;
        patch?: undefined;
        trace?: undefined;
    };
    "/v1/elevation/{z}/{x}/{y}": {
        parameters: {
            query?: undefined;
            header?: {
                /**
                 * @description The languages the caller reads, as an HTTP language preference list. It
                 *     selects the language of each error `message`, and of the names a read
                 *     localizes, from the languages Mountaya translates into; a language it does
                 *     not translate into, or no header at all, is answered in English. It never
                 *     changes a shape, an identifier or a code, so a client branches on
                 *     `extensions.code` whatever it asks for. An SDK sets it once for the client
                 *     rather than taking it on each call.
                 * @example fr-CH, fr;q=0.9, en;q=0.8
                 */
                "Accept-Language"?: components["parameters"]["AcceptLanguageHeader"] | undefined;
            } | undefined;
            path: {
                /**
                 * @description Zoom level. Higher values show more detail over a smaller area. On a
                 *     publishable-key request for anything but the base map (a terrain's tiles,
                 *     the tiles of the sources its style draws and the elevation raster's), the
                 *     organization's zoom-bounds safety rule narrows the accepted range, and a `z`
                 *     outside it is a 400 naming `z`, so a structurally valid value can still be
                 *     refused. Each layer's `zoom_min` and `zoom_max` in the specification say
                 *     where a map should ask for tiles; they are not a refusal. A specification served to a publishable key reports them
                 *     already narrowed to that rule, so a map that follows it asks only for a `z`
                 *     the rule accepts.
                 * @example 12
                 */
                z: components["parameters"]["ZPath"];
                /**
                 * @description Tile column index at the given zoom level, from 0 to 2^z - 1 inclusive.
                 *     An index at or past 2^z addresses no tile and is a `400` naming `x`,
                 *     as a negative or non-integer one is, so an index computed wrongly is
                 *     refused before anything is drawn or fetched for it.
                 * @example 2126
                 */
                x: components["parameters"]["XPath"];
                /**
                 * @description Tile row index at the given zoom level, from 0 to 2^z - 1 inclusive.
                 *     An index at or past 2^z addresses no tile and is a `400` naming `y`,
                 *     as a negative or non-integer one is, so an index computed wrongly is
                 *     refused before anything is drawn or fetched for it.
                 * @example 1458
                 */
                y: components["parameters"]["YPath"];
            };
            cookie?: undefined;
        };
        /**
         * Retrieve a tile of the elevation raster.
         * @description Returns one tile of the elevation raster at the given zoom level, x and y
         *     coordinates: an image whose pixels encode height rather than colour, in the
         *     `encoding` the elevation TileJSON document, `getElevationTileJson`, names.
         *     It is that document's `tiles` template, with the `{z}`, `{x}` and `{y}`
         *     placeholders intact, and a map renderer expands and fetches it on its own
         *     schedule, so the generated SDKs bind no method for it.
         *
         *     Mountaya fetches it from its base-map provider and answers it with every
         *     address it holds rewritten to point at this API, so a map renderer reaches
         *     the whole base map here, under the credential it sends here, and no answer
         *     carries a credential of Mountaya's.
         *
         *     A publishable key needs the `tiles` scope, or `publishing` on a request from
         *     a page on Mountaya's own domain, exactly as an overlay tile does. A share
         *     token carries its own authority and needs none. A session token beside the
         *     key changes nothing about what is served: a base map is the same for every
         *     caller.
         *
         *     Recorded as the organization's Tile API usage under the resource type
         *     `terrain`, on the surface the request comes from, and never counted toward
         *     the organization's per-minute limit or its monthly allowance: a base map is
         *     the frame every other layer is drawn in, and drawing it is Mountaya's cost
         *     rather than the organization's, so a spent monthly allowance never
         *     refuses it either. One bound holds it instead, on every surface and in
         *     place of the surface's others: 6,000 a minute per client IP address, policy
         *     `"address"`, and a request past it is a `429` with `Retry-After`. The
         *     organization's zoom bounds and geographic boundaries do not apply to it.
         */
        get: operations["getElevationTile"];
        put?: undefined;
        post?: undefined;
        delete?: undefined;
        options?: undefined;
        head?: undefined;
        patch?: undefined;
        trace?: undefined;
    };
    "/v1/overlays/{overlay}/specification": {
        parameters: {
            query?: {
                /**
                 * @description The studio scope the map draws in, named by the organization's identifier. A
                 *     value that is not a UUID in its canonical form, or the nil UUID, is a `400`
                 *     naming `organization_id`.
                 *
                 *     Under a publishable key or a share token it may name only the credential's
                 *     own organization: any other identifier is a `403`, whether or not it exists.
                 *     It changes nothing but being echoed, so a request sending it is answered as
                 *     one that omits it, and every URL template an answer returns under
                 *     `sources[].tiles` for a layer that takes it carries the same
                 *     `organization_id`.
                 *
                 *     A request from Mountaya's web application, which carries the person's own
                 *     session rather than a key or a share token, uses it to choose the scope it
                 *     draws in. Omitted, the scope is the person's own space, which has no
                 *     identifier of its own to send. Naming an organization the person is a member
                 *     of makes that organization the scope. Any other identifier, an organization
                 *     the person is not a member of or one that does not exist, is a `404`, so the
                 *     parameter cannot be used to learn which organizations exist.
                 *
                 *     What a scope draws depends on the layer. The overlays served under a key or a
                 *     share token are the ones the organization's overlay allowlist admits. From
                 *     Mountaya's web application, the person's own space draws the points of
                 *     interest alone, and an organization draws every overlay when it holds Map
                 *     Studio and the points of interest alone when it does not, an overlay outside
                 *     the scope being a `403`. The itinerary and zone tiles draw what the scope
                 *     holds: in the person's own space, their own itineraries and zones, which
                 *     belong to no organization, and in an organization, its itineraries and zones,
                 *     never those of another space the person belongs to.
                 * @example d5a83e17-92c6-4b0f-a7d3-1e6482f9c05b
                 */
                organization_id?: components["parameters"]["OrganizationIdQuery"] | undefined;
            } | undefined;
            header?: {
                /**
                 * @description The languages the caller reads, as an HTTP language preference list. It
                 *     selects the language of each error `message`, and of the names a read
                 *     localizes, from the languages Mountaya translates into; a language it does
                 *     not translate into, or no header at all, is answered in English. It never
                 *     changes a shape, an identifier or a code, so a client branches on
                 *     `extensions.code` whatever it asks for. An SDK sets it once for the client
                 *     rather than taking it on each call.
                 * @example fr-CH, fr;q=0.9, en;q=0.8
                 */
                "Accept-Language"?: components["parameters"]["AcceptLanguageHeader"] | undefined;
            } | undefined;
            path: {
                /**
                 * @description Overlay slug, such as `wind` or `snowdepth`. It is the `slug` this API's
                 *     `getTileLayers`, and the Map Studio API's `getLayers`, report for each
                 *     overlay, and it carries that field's shape
                 *     exactly: lowercase letters, digits and single hyphens. Which overlays a
                 *     publishable key or a share token may draw is set by the organization's
                 *     overlay allowlist safety rule, and an overlay outside it answers 403 rather
                 *     than 404. The allowlist starts empty on a new organization, which admits no
                 *     overlay, so every slug answers 403 under a key until the allowlist names
                 *     slugs or `*`, which Mountaya sets as the organization's agreement states.
                 *     From Mountaya's web application the studio scope `organization_id` names
                 *     decides instead, and an overlay outside it answers 403 as well. Read the
                 *     matching specification endpoint for the ones it serves.
                 * @example wind
                 */
                overlay: components["parameters"]["OverlayPath"];
            };
            cookie?: undefined;
        };
        /**
         * Retrieve the tile specification for a map overlay.
         * @description Returns the tile specification (sources and layers) for rendering a map
         *     overlay on a MapLibre GL map. The response includes tile URLs, layer
         *     configuration, paint properties, legend data with units, and zoom range
         *     constraints needed to add the overlay as a source.
         *
         *     Overlays can be either vector or raster sources depending on the data type.
         *     The specification includes legend information with color scales and unit
         *     labels (e.g., km/h for wind speed, meters for snow depth).
         *
         *     The optional `organization_id` names the studio scope the overlay is drawn
         *     for, and the URL templates the specification returns carry it on to every
         *     tile.
         *
         *     A publishable key needs the `tiles` scope, or `publishing` on a request from
         *     a page on Mountaya's own domain. A share token carries its own authority and
         *     needs none.
         */
        get: operations["getOverlaySpecification"];
        put?: undefined;
        post?: undefined;
        delete?: undefined;
        options?: undefined;
        head?: undefined;
        patch?: undefined;
        trace?: undefined;
    };
    "/v1/overlays/{overlay}/{z}/{x}/{y}": {
        parameters: {
            query?: {
                /**
                 * @description The studio scope the map draws in, named by the organization's identifier. A
                 *     value that is not a UUID in its canonical form, or the nil UUID, is a `400`
                 *     naming `organization_id`.
                 *
                 *     Under a publishable key or a share token it may name only the credential's
                 *     own organization: any other identifier is a `403`, whether or not it exists.
                 *     It changes nothing but being echoed, so a request sending it is answered as
                 *     one that omits it, and every URL template an answer returns under
                 *     `sources[].tiles` for a layer that takes it carries the same
                 *     `organization_id`.
                 *
                 *     A request from Mountaya's web application, which carries the person's own
                 *     session rather than a key or a share token, uses it to choose the scope it
                 *     draws in. Omitted, the scope is the person's own space, which has no
                 *     identifier of its own to send. Naming an organization the person is a member
                 *     of makes that organization the scope. Any other identifier, an organization
                 *     the person is not a member of or one that does not exist, is a `404`, so the
                 *     parameter cannot be used to learn which organizations exist.
                 *
                 *     What a scope draws depends on the layer. The overlays served under a key or a
                 *     share token are the ones the organization's overlay allowlist admits. From
                 *     Mountaya's web application, the person's own space draws the points of
                 *     interest alone, and an organization draws every overlay when it holds Map
                 *     Studio and the points of interest alone when it does not, an overlay outside
                 *     the scope being a `403`. The itinerary and zone tiles draw what the scope
                 *     holds: in the person's own space, their own itineraries and zones, which
                 *     belong to no organization, and in an organization, its itineraries and zones,
                 *     never those of another space the person belongs to.
                 * @example d5a83e17-92c6-4b0f-a7d3-1e6482f9c05b
                 */
                organization_id?: components["parameters"]["OrganizationIdQuery"] | undefined;
                /**
                 * @description Selects the instant the tile is drawn for. When absent it is NOW: an overlay
                 *     is a field of values over time, so there is no such thing as drawing one
                 *     outside time, and this is where the parameter reads differently from the
                 *     zone routes, where absence disables a filter instead.
                 *
                 *     The window it accepts is 3 days into the past and 6 days into the future,
                 *     measured from the moment the request arrives. It is relative rather than
                 *     fixed, which is why it is stated here and not as a `minimum` and `maximum`:
                 *     a value outside it is a 400 naming `timestamp`. On an overlay whose
                 *     `capabilities.server.timestamp` is true, an instant inside the window but
                 *     more than 15 minutes from the current one, either way, is a `403` under a
                 *     publishable key or a share token unless the organization's overlay time
                 *     control safety rule allows it. A request from Mountaya's web application
                 *     is held to no time control and is drawn for any instant inside the window.
                 *     That comparison is made on the instant sent; the tile itself is drawn for
                 *     that instant rounded down to the hour, in UTC.
                 *
                 *     It only changes what is drawn on the overlays whose
                 *     `capabilities.server.timestamp` is true, which are the weather and snow
                 *     ones, and only those are held to the overlay time control. A static overlay
                 *     is drawn the same whatever instant is sent, though a malformed value or one
                 *     outside the window is a `400` on every overlay.
                 * @example 2026-09-04T12:00:00Z
                 */
                timestamp?: string | undefined;
            } | undefined;
            header?: {
                /**
                 * @description The languages the caller reads, as an HTTP language preference list. It
                 *     selects the language of each error `message`, and of the names a read
                 *     localizes, from the languages Mountaya translates into; a language it does
                 *     not translate into, or no header at all, is answered in English. It never
                 *     changes a shape, an identifier or a code, so a client branches on
                 *     `extensions.code` whatever it asks for. An SDK sets it once for the client
                 *     rather than taking it on each call.
                 * @example fr-CH, fr;q=0.9, en;q=0.8
                 */
                "Accept-Language"?: components["parameters"]["AcceptLanguageHeader"] | undefined;
            } | undefined;
            path: {
                /**
                 * @description Overlay slug, such as `wind` or `snowdepth`. It is the `slug` this API's
                 *     `getTileLayers`, and the Map Studio API's `getLayers`, report for each
                 *     overlay, and it carries that field's shape
                 *     exactly: lowercase letters, digits and single hyphens. Which overlays a
                 *     publishable key or a share token may draw is set by the organization's
                 *     overlay allowlist safety rule, and an overlay outside it answers 403 rather
                 *     than 404. The allowlist starts empty on a new organization, which admits no
                 *     overlay, so every slug answers 403 under a key until the allowlist names
                 *     slugs or `*`, which Mountaya sets as the organization's agreement states.
                 *     From Mountaya's web application the studio scope `organization_id` names
                 *     decides instead, and an overlay outside it answers 403 as well. Read the
                 *     matching specification endpoint for the ones it serves.
                 * @example wind
                 */
                overlay: components["parameters"]["OverlayPath"];
                /**
                 * @description Zoom level. Higher values show more detail over a smaller area. On a
                 *     publishable-key request for anything but the base map (a terrain's tiles,
                 *     the tiles of the sources its style draws and the elevation raster's), the
                 *     organization's zoom-bounds safety rule narrows the accepted range, and a `z`
                 *     outside it is a 400 naming `z`, so a structurally valid value can still be
                 *     refused. Each layer's `zoom_min` and `zoom_max` in the specification say
                 *     where a map should ask for tiles; they are not a refusal. A specification served to a publishable key reports them
                 *     already narrowed to that rule, so a map that follows it asks only for a `z`
                 *     the rule accepts.
                 * @example 12
                 */
                z: components["parameters"]["ZPath"];
                /**
                 * @description Tile column index at the given zoom level, from 0 to 2^z - 1 inclusive.
                 *     An index at or past 2^z addresses no tile and is a `400` naming `x`,
                 *     as a negative or non-integer one is, so an index computed wrongly is
                 *     refused before anything is drawn or fetched for it.
                 * @example 2126
                 */
                x: components["parameters"]["XPath"];
                /**
                 * @description Tile row index at the given zoom level, from 0 to 2^z - 1 inclusive.
                 *     An index at or past 2^z addresses no tile and is a `400` naming `y`,
                 *     as a negative or non-integer one is, so an index computed wrongly is
                 *     refused before anything is drawn or fetched for it.
                 * @example 1458
                 */
                y: components["parameters"]["YPath"];
            };
            cookie?: undefined;
        };
        /**
         * Retrieve a tile of a map overlay.
         * @description Returns a tile (raster or vector) for a map overlay at the given zoom
         *     level, x, and y coordinates. Overlays include weather layers such as wind
         *     speed and snow depth, terrain analyses such as slope steepness, and points
         *     of interest.
         *
         *     The weather, snow and points-of-interest overlays return Mapbox Vector Tile
         *     (MVT) binary data and must be used as a `vector` source. The terrain
         *     overlays return raster images, WebP or PNG as the `Content-Type` header
         *     says: hillshade must be used as a `raster-dem` source with a `hillshade`
         *     layer, and slope steepness and aspect/slope as a `raster` source with a
         *     `raster` layer. A tile asked for past its source's `zoom_max` is cut from
         *     the source's tile at that zoom, as a map library overzooms it on its own,
         *     so no `z` from 0 to 22 is refused for its depth: a raster overlay's cut is
         *     always PNG, and a vector overlay's is a vector tile.
         *
         *     Details for consuming an overlay can be found in [the specification
         *     endpoint](#tag/Overlays/paths/~1v1~1overlays~1{overlay}~1specification/get).
         *
         *     This route is consumed as a URL template rather than called directly. The
         *     matching specification endpoint returns it under `sources[].tiles` with the
         *     `{z}`, `{x}` and `{y}` placeholders intact, and a map library (MapLibre GL JS,
         *     Mapbox GL JS, or `@mountaya/elements`) expands and fetches them on its own
         *     schedule. The generated SDKs bind no method for it.
         *
         *     Every overlay starts at zoom 7; the ceiling is what differs, and it is 18
         *     for the weather overlays, 14 for hillshade, and 22 for the terrain analyses
         *     and POIs. Those are the layers' ceilings: the sources of the terrain
         *     analyses stop at 14 and that of the POIs at 15, and a map overzooms their
         *     tiles past it. Read the specification endpoint for the exact `zoom_min` and
         *     `zoom_max` of each layer rather than those figures: they say where a map
         *     should ask for tiles, and a specification served to a publishable key
         *     reports them already narrowed to the organization's zoom-bounds safety
         *     rule. What refuses a `z` is that rule: a publishable-key request for a tile
         *     outside the organization's zoom bounds or geographic boundaries is a
         *     `400`.
         *
         *     The optional `organization_id` names the studio scope the tile is drawn
         *     for. A map that follows the specification sends the value the
         *     specification was served for, because its URL templates carry it.
         *
         *     A publishable key needs the `tiles` scope, or `publishing` on a request from
         *     a page on Mountaya's own domain. A share token carries its own authority and
         *     needs none.
         */
        get: operations["getOverlayTile"];
        put?: undefined;
        post?: undefined;
        delete?: undefined;
        options?: undefined;
        head?: undefined;
        patch?: undefined;
        trace?: undefined;
    };
    "/v1/itineraries/specification": {
        parameters: {
            query?: undefined;
            header?: {
                /**
                 * @description The languages the caller reads, as an HTTP language preference list. It
                 *     selects the language of each error `message`, and of the names a read
                 *     localizes, from the languages Mountaya translates into; a language it does
                 *     not translate into, or no header at all, is answered in English. It never
                 *     changes a shape, an identifier or a code, so a client branches on
                 *     `extensions.code` whatever it asks for. An SDK sets it once for the client
                 *     rather than taking it on each call.
                 * @example fr-CH, fr;q=0.9, en;q=0.8
                 */
                "Accept-Language"?: components["parameters"]["AcceptLanguageHeader"] | undefined;
            } | undefined;
            path?: undefined;
            cookie?: undefined;
        };
        /**
         * Retrieve the tile specification for the organization's itineraries.
         * @description Returns the tile specification (sources and layers) for rendering the
         *     organization's itineraries on a MapLibre GL map. The response includes
         *     tile URLs, layer configuration, paint properties, and zoom range
         *     constraints needed to add itineraries as a vector source.
         *
         *     Itinerary tiles contain three source layers: `itinerary_lines` for segment
         *     line geometries, `itinerary_points` for point geometries and
         *     `itinerary_restrictions` for the restricted stretches of a segment, which
         *     no layer of this specification draws (see the tile route). The
         *     `itinerary_points` layer carries both true waypoints and the per-itinerary
         *     start and end markers, all rendered by a single symbol layer keyed on
         *     `section-icon-<icon>-<hex>`. Every feature exposes `icon` and `color`, with
         *     `icon = 'flag-start' | 'flag-end'` for endpoint markers. Endpoint marker
         *     features also carry an informational `marker_role` (`start` / `end`) that
         *     is absent on waypoints. The itineraries the tiles draw are the ones
         *     `getItineraries` lists for the same credential: the organization's public
         *     itineraries as last published under a key alone or with a session token
         *     minted without `user_id`; its public and private itineraries as drafts when
         *     a session token naming a member accompanies the key; and none under a share
         *     token.
         *
         *     A publishable key needs the `tiles` scope, or `publishing` on a request from
         *     a page on Mountaya's own domain. A share token carries its own authority and
         *     needs none.
         */
        get: operations["getItinerariesSpecification"];
        put?: undefined;
        post?: undefined;
        delete?: undefined;
        options?: undefined;
        head?: undefined;
        patch?: undefined;
        trace?: undefined;
    };
    "/v1/itineraries/{z}/{x}/{y}": {
        parameters: {
            query?: {
                /**
                 * @description Reads the published snapshot rather than the draft. `published` is the only
                 *     accepted value: there is deliberately no `draft` spelling, because the param
                 *     only ever narrows what the caller is served. An unrecognized value is rejected
                 *     with a validation error rather than silently ignored. A read of one itinerary,
                 *     or of one zone, refuses it with `403` when it is personal, owned by no
                 *     organization, to the person whose it is: the published surface is what a
                 *     video and an embed are made of, and a personal itinerary or zone makes
                 *     neither. Every other caller reads a personal itinerary or zone as published,
                 *     and since one is never published it is answered as one that does not exist.
                 * @example published
                 */
                surface?: components["parameters"]["SurfaceQuery"] | undefined;
                /**
                 * @description The studio scope the map draws in, named by the organization's identifier. A
                 *     value that is not a UUID in its canonical form, or the nil UUID, is a `400`
                 *     naming `organization_id`.
                 *
                 *     Under a publishable key or a share token it may name only the credential's
                 *     own organization: any other identifier is a `403`, whether or not it exists.
                 *     It changes nothing but being echoed, so a request sending it is answered as
                 *     one that omits it, and every URL template an answer returns under
                 *     `sources[].tiles` for a layer that takes it carries the same
                 *     `organization_id`.
                 *
                 *     A request from Mountaya's web application, which carries the person's own
                 *     session rather than a key or a share token, uses it to choose the scope it
                 *     draws in. Omitted, the scope is the person's own space, which has no
                 *     identifier of its own to send. Naming an organization the person is a member
                 *     of makes that organization the scope. Any other identifier, an organization
                 *     the person is not a member of or one that does not exist, is a `404`, so the
                 *     parameter cannot be used to learn which organizations exist.
                 *
                 *     What a scope draws depends on the layer. The overlays served under a key or a
                 *     share token are the ones the organization's overlay allowlist admits. From
                 *     Mountaya's web application, the person's own space draws the points of
                 *     interest alone, and an organization draws every overlay when it holds Map
                 *     Studio and the points of interest alone when it does not, an overlay outside
                 *     the scope being a `403`. The itinerary and zone tiles draw what the scope
                 *     holds: in the person's own space, their own itineraries and zones, which
                 *     belong to no organization, and in an organization, its itineraries and zones,
                 *     never those of another space the person belongs to.
                 * @example d5a83e17-92c6-4b0f-a7d3-1e6482f9c05b
                 */
                organization_id?: components["parameters"]["OrganizationIdQuery"] | undefined;
            } | undefined;
            header?: {
                /**
                 * @description The languages the caller reads, as an HTTP language preference list. It
                 *     selects the language of each error `message`, and of the names a read
                 *     localizes, from the languages Mountaya translates into; a language it does
                 *     not translate into, or no header at all, is answered in English. It never
                 *     changes a shape, an identifier or a code, so a client branches on
                 *     `extensions.code` whatever it asks for. An SDK sets it once for the client
                 *     rather than taking it on each call.
                 * @example fr-CH, fr;q=0.9, en;q=0.8
                 */
                "Accept-Language"?: components["parameters"]["AcceptLanguageHeader"] | undefined;
            } | undefined;
            path: {
                /**
                 * @description Zoom level. Higher values show more detail over a smaller area. On a
                 *     publishable-key request for anything but the base map (a terrain's tiles,
                 *     the tiles of the sources its style draws and the elevation raster's), the
                 *     organization's zoom-bounds safety rule narrows the accepted range, and a `z`
                 *     outside it is a 400 naming `z`, so a structurally valid value can still be
                 *     refused. Each layer's `zoom_min` and `zoom_max` in the specification say
                 *     where a map should ask for tiles; they are not a refusal. A specification served to a publishable key reports them
                 *     already narrowed to that rule, so a map that follows it asks only for a `z`
                 *     the rule accepts.
                 * @example 12
                 */
                z: components["parameters"]["ZPath"];
                /**
                 * @description Tile column index at the given zoom level, from 0 to 2^z - 1 inclusive.
                 *     An index at or past 2^z addresses no tile and is a `400` naming `x`,
                 *     as a negative or non-integer one is, so an index computed wrongly is
                 *     refused before anything is drawn or fetched for it.
                 * @example 2126
                 */
                x: components["parameters"]["XPath"];
                /**
                 * @description Tile row index at the given zoom level, from 0 to 2^z - 1 inclusive.
                 *     An index at or past 2^z addresses no tile and is a `400` naming `y`,
                 *     as a negative or non-integer one is, so an index computed wrongly is
                 *     refused before anything is drawn or fetched for it.
                 * @example 1458
                 */
                y: components["parameters"]["YPath"];
            };
            cookie?: undefined;
        };
        /**
         * Retrieve a vector tile of the organization's itineraries.
         * @description Returns a vector tile of the organization's itineraries at the given zoom
         *     level, x, and y coordinates. The response is Mapbox Vector Tile (MVT) binary
         *     data. The itineraries it draws are the ones `getItineraries` lists for the
         *     same credential: the organization's public itineraries as last published
         *     under a key alone or with a session token minted without `user_id`; its
         *     public and private itineraries as drafts when a session token naming a
         *     member accompanies the key; and none under a share token, which is answered
         *     an empty tile. A publishable-key request for a tile outside the
         *     organization's zoom bounds or geographic boundaries is a `400`.
         *
         *     The optional `organization_id` names the studio scope the tile is drawn
         *     in. Under a publishable key or a share token it may name only the
         *     credential's own organization and changes nothing. From Mountaya's web
         *     application it chooses which itineraries are drawn: the person's own,
         *     which belong to no organization, when it is omitted, and the itineraries
         *     of an organization the person is a member of when it names one, never
         *     those of another space the person belongs to. A map that follows the layer
         *     catalog sends the value the catalog was served for, because the itinerary
         *     layer's URL template carries it.
         *
         *     Itinerary tiles are returned as vector data. They must be used as a `vector`
         *     source. Three source layers are exposed: `itinerary_lines` for segment
         *     geometries, `itinerary_points` for both true waypoints and the derived
         *     per-itinerary start and end markers, and `itinerary_restrictions` for the
         *     stretches of a segment that follow a way restricting who may pass. Every
         *     point feature carries `icon` and `color` so a single symbol layer keyed on
         *     `section-icon-<icon>-<hex>` covers waypoints (each waypoint's own `icon`)
         *     and the endpoint markers (`icon = 'flag-start' | 'flag-end'`). Endpoint
         *     marker features also carry an informational `marker_role` (`start` / `end`)
         *     that is absent on waypoints and can be used to disambiguate clicks; it is
         *     not needed for rendering.
         *
         *     `itinerary_restrictions` carries, from zoom 9, one line feature for
         *     each stretch of a segment's `road_access_info` that restricts who may
         *     pass: the segment's line cut between the stretch's two indexes, never
         *     across two of its lines. A feature carries `segment_id`, `itinerary_id`
         *     and `kind`, the most severe of the stretch's restrictions: `forbidden`
         *     for `no`, `private` for `private`, `permit` for `permit`, `service` for
         *     `service`, `local-access` for `destination`, `customers` and `delivery`,
         *     and `restricted` for `restricted`, `unknown` and any value this list does
         *     not name. A stretch whose restrictions are only `permissive`,
         *     `agricultural` or `forestry` has no kind and is not drawn. The
         *     specification declares no layer for it: a map that draws restricted
         *     stretches adds layers of its own over it, as `@mountaya/elements` does.
         *
         *     Details for consuming itineraries can be found in [the specification
         *     endpoint](#tag/Itineraries/paths/~1v1~1itineraries~1specification/get).
         *
         *     This route is consumed as a URL template rather than called directly. The
         *     matching specification endpoint returns it under `sources[].tiles` with the
         *     `{z}`, `{x}` and `{y}` placeholders intact, and a map library (MapLibre GL JS,
         *     Mapbox GL JS, or `@mountaya/elements`) expands and fetches them on its own
         *     schedule. The generated SDKs bind no method for it.
         *
         *     A publishable key needs the `tiles` scope, or `publishing` on a request from
         *     a page on Mountaya's own domain. A share token carries its own authority and
         *     needs none.
         */
        get: operations["getItinerariesTile"];
        put?: undefined;
        post?: undefined;
        delete?: undefined;
        options?: undefined;
        head?: undefined;
        patch?: undefined;
        trace?: undefined;
    };
    "/v1/itineraries/{itinerary_id}/specification": {
        parameters: {
            query?: undefined;
            header?: {
                /**
                 * @description The languages the caller reads, as an HTTP language preference list. It
                 *     selects the language of each error `message`, and of the names a read
                 *     localizes, from the languages Mountaya translates into; a language it does
                 *     not translate into, or no header at all, is answered in English. It never
                 *     changes a shape, an identifier or a code, so a client branches on
                 *     `extensions.code` whatever it asks for. An SDK sets it once for the client
                 *     rather than taking it on each call.
                 * @example fr-CH, fr;q=0.9, en;q=0.8
                 */
                "Accept-Language"?: components["parameters"]["AcceptLanguageHeader"] | undefined;
            } | undefined;
            path: {
                /**
                 * @description Identifier of the itinerary the operation acts on. An itinerary this
                 *     credential does not reach is a 404 rather than a 403, and so is one that does
                 *     not exist, so the parameter cannot be used to learn which itinerary ids exist.
                 * @example 9c2a7f60-1d4b-4e83-a5c7-6f0b8e91d245
                 */
                itinerary_id: components["parameters"]["ItineraryIdPath"];
            };
            cookie?: undefined;
        };
        /**
         * Retrieve the tile specification for a single itinerary.
         * @description Returns the tile specification (sources and layers) for rendering a single
         *     itinerary on a MapLibre GL map. The response includes tile URLs, layer
         *     configuration, paint properties, and zoom range constraints needed to add
         *     the itinerary as a vector source.
         *
         *     Itinerary tiles contain three source layers: `itinerary_lines` for line
         *     geometries, `itinerary_points` for point geometries (waypoints and the
         *     per-itinerary endpoint markers), and `itinerary_restrictions` for the
         *     restricted stretches of a segment, which no layer of this specification
         *     draws (see the tile route).
         *
         *     A publishable key needs the `tiles` scope, or `publishing` on a request from
         *     a page on Mountaya's own domain. A share token carries its own authority and
         *     needs none.
         */
        get: operations["getItinerarySpecification"];
        put?: undefined;
        post?: undefined;
        delete?: undefined;
        options?: undefined;
        head?: undefined;
        patch?: undefined;
        trace?: undefined;
    };
    "/v1/itineraries/{itinerary_id}/{z}/{x}/{y}": {
        parameters: {
            query?: {
                /**
                 * @description Opaque change-feed token from the collaboration event stream. It never
                 *     changes what is drawn: the tile is always the latest content. It changes
                 *     only how the response may be cached: a draft's response to a URL carrying
                 *     a token may be kept for good when the tile was cut from the version of
                 *     the itinerary's tiles the server holds, and is `private` otherwise, while
                 *     a published snapshot's is cached as it would be without one (see the
                 *     `Cache-Control` response header), and an
                 *     itinerary's tokens only move forward, so every peer that asks for the same
                 *     `?revision=<token>` URL after a change event asks for a URL no cache has
                 *     seen before. Accepted syntax is a plain integer or an event stream id (two
                 *     integers joined by a hyphen, e.g. `1720512345678-0`), at most 64
                 *     characters.
                 * @example 128-3
                 */
                revision?: string | undefined;
                /**
                 * @description Reads the published snapshot rather than the draft. `published` is the only
                 *     accepted value: there is deliberately no `draft` spelling, because the param
                 *     only ever narrows what the caller is served. An unrecognized value is rejected
                 *     with a validation error rather than silently ignored. A read of one itinerary,
                 *     or of one zone, refuses it with `403` when it is personal, owned by no
                 *     organization, to the person whose it is: the published surface is what a
                 *     video and an embed are made of, and a personal itinerary or zone makes
                 *     neither. Every other caller reads a personal itinerary or zone as published,
                 *     and since one is never published it is answered as one that does not exist.
                 * @example published
                 */
                surface?: components["parameters"]["SurfaceQuery"] | undefined;
            } | undefined;
            header?: {
                /**
                 * @description The languages the caller reads, as an HTTP language preference list. It
                 *     selects the language of each error `message`, and of the names a read
                 *     localizes, from the languages Mountaya translates into; a language it does
                 *     not translate into, or no header at all, is answered in English. It never
                 *     changes a shape, an identifier or a code, so a client branches on
                 *     `extensions.code` whatever it asks for. An SDK sets it once for the client
                 *     rather than taking it on each call.
                 * @example fr-CH, fr;q=0.9, en;q=0.8
                 */
                "Accept-Language"?: components["parameters"]["AcceptLanguageHeader"] | undefined;
            } | undefined;
            path: {
                /**
                 * @description Identifier of the itinerary the operation acts on. An itinerary this
                 *     credential does not reach is a 404 rather than a 403, and so is one that does
                 *     not exist, so the parameter cannot be used to learn which itinerary ids exist.
                 * @example 9c2a7f60-1d4b-4e83-a5c7-6f0b8e91d245
                 */
                itinerary_id: components["parameters"]["ItineraryIdPath"];
                /**
                 * @description Zoom level. Higher values show more detail over a smaller area. On a
                 *     publishable-key request for anything but the base map (a terrain's tiles,
                 *     the tiles of the sources its style draws and the elevation raster's), the
                 *     organization's zoom-bounds safety rule narrows the accepted range, and a `z`
                 *     outside it is a 400 naming `z`, so a structurally valid value can still be
                 *     refused. Each layer's `zoom_min` and `zoom_max` in the specification say
                 *     where a map should ask for tiles; they are not a refusal. A specification served to a publishable key reports them
                 *     already narrowed to that rule, so a map that follows it asks only for a `z`
                 *     the rule accepts.
                 * @example 12
                 */
                z: components["parameters"]["ZPath"];
                /**
                 * @description Tile column index at the given zoom level, from 0 to 2^z - 1 inclusive.
                 *     An index at or past 2^z addresses no tile and is a `400` naming `x`,
                 *     as a negative or non-integer one is, so an index computed wrongly is
                 *     refused before anything is drawn or fetched for it.
                 * @example 2126
                 */
                x: components["parameters"]["XPath"];
                /**
                 * @description Tile row index at the given zoom level, from 0 to 2^z - 1 inclusive.
                 *     An index at or past 2^z addresses no tile and is a `400` naming `y`,
                 *     as a negative or non-integer one is, so an index computed wrongly is
                 *     refused before anything is drawn or fetched for it.
                 * @example 1458
                 */
                y: components["parameters"]["YPath"];
            };
            cookie?: undefined;
        };
        /**
         * Retrieve a vector tile of a single itinerary.
         * @description Returns a vector tile for a single itinerary at the given zoom level, x,
         *     and y coordinates. The response is Mapbox Vector Tile (MVT) binary data.
         *
         *     Itinerary tiles contain three source layers: `itinerary_lines` for line
         *     geometries, `itinerary_points` for point geometries (waypoints and the
         *     per-itinerary endpoint markers), and `itinerary_restrictions` for the
         *     stretches of a segment that follow a way restricting who may pass. A
         *     publishable-key request for a tile outside the organization's zoom bounds
         *     is a `400`; this route is not held to the geographic boundaries.
         *
         *     `itinerary_restrictions` carries, from zoom 9, one line feature for
         *     each stretch of a segment's `road_access_info` that restricts who may
         *     pass: the segment's line cut between the stretch's two indexes, never
         *     across two of its lines. A feature carries `segment_id`, `itinerary_id`
         *     and `kind`, the most severe of the stretch's restrictions: `forbidden`
         *     for `no`, `private` for `private`, `permit` for `permit`, `service` for
         *     `service`, `local-access` for `destination`, `customers` and `delivery`,
         *     and `restricted` for `restricted`, `unknown` and any value this list does
         *     not name. A stretch whose restrictions are only `permissive`,
         *     `agricultural` or `forestry` has no kind and is not drawn. The
         *     specification declares no layer for it: a map that draws restricted
         *     stretches adds layers of its own over it, as `@mountaya/elements` does.
         *
         *     Details for consuming an itinerary tile can be found in [the specification
         *     endpoint](#tag/Itineraries/paths/~1v1~1itineraries~1{itinerary_id}~1specification/get).
         *
         *     This route is consumed as a URL template rather than called directly. The
         *     matching specification endpoint returns it under `sources[].tiles` with the
         *     `{z}`, `{x}` and `{y}` placeholders intact, and a map library (MapLibre GL JS,
         *     Mapbox GL JS, or `@mountaya/elements`) expands and fetches them on its own
         *     schedule. The generated SDKs bind no method for it.
         *
         *     A publishable key needs the `tiles` scope, or `publishing` on a request from
         *     a page on Mountaya's own domain. A share token carries its own authority and
         *     needs none.
         *
         *     Refused with 403 when `surface=published` names a PERSONAL itinerary, that
         *     is, one owned by no organization. The published-surface opt-in is how the
         *     studio's video and embed previews read the tiles of an itinerary, and a
         *     video and an embed are outputs of an organization's products, which a
         *     personal itinerary, owned by none, never has, whatever the credential. A
         *     request without the opt-in is not refused this way. Only the person whose
         *     itinerary it is reads it as its draft and is refused this way; every other
         *     caller, every publishable key included, reads it as published, is served
         *     nothing of a personal itinerary, which is never published, and is answered
         *     `404` before this refusal is reached, as a caller who cannot view it is.
         */
        get: operations["getItineraryTile"];
        put?: undefined;
        post?: undefined;
        delete?: undefined;
        options?: undefined;
        head?: undefined;
        patch?: undefined;
        trace?: undefined;
    };
    "/v1/collections/{collection_id}/specification": {
        parameters: {
            query?: {
                /**
                 * @description Reads the published snapshot rather than the draft. `published` is the only
                 *     accepted value: there is deliberately no `draft` spelling, because the param
                 *     only ever narrows what the caller is served. An unrecognized value is rejected
                 *     with a validation error rather than silently ignored. A read of one itinerary,
                 *     or of one zone, refuses it with `403` when it is personal, owned by no
                 *     organization, to the person whose it is: the published surface is what a
                 *     video and an embed are made of, and a personal itinerary or zone makes
                 *     neither. Every other caller reads a personal itinerary or zone as published,
                 *     and since one is never published it is answered as one that does not exist.
                 * @example published
                 */
                surface?: components["parameters"]["SurfaceQuery"] | undefined;
                /**
                 * @description Whether the collection's zones are part of the answer. On this route that
                 *     is the zone layers the specification declares.
                 *
                 *     It declares no `default`, and that is deliberate rather than an omission:
                 *     the value when the parameter is absent is the organization's own default for
                 *     this layer, clamped to its safety rules for a publishable-key caller, so
                 *     there is no one figure this document could publish. For a request from
                 *     Mountaya's web application, which names no organization of its own, that
                 *     organization is Mountaya's own, and its default is not clamped. Sending it
                 *     explicitly is the way to decide it per request, within the rule: on a
                 *     publishable-key request an explicit `true` is still capped by the
                 *     organization's safety rule.
                 * @example true
                 */
                with_zones?: boolean | undefined;
                /**
                 * @description Whether the collection's itineraries are part of the answer. On this route
                 *     that is the itinerary layers the specification declares, `itinerary_lines`
                 *     and `itinerary_points`.
                 *
                 *     It declares no `default`, and that is deliberate rather than an omission:
                 *     the value when the parameter is absent is the organization's own default for
                 *     this layer, clamped to its safety rules for a publishable-key caller, so
                 *     there is no one figure this document could publish. For a request from
                 *     Mountaya's web application, which names no organization of its own, that
                 *     organization is Mountaya's own, and its default is not clamped. Sending it
                 *     explicitly is the way to decide it per request, within the rule: on a
                 *     publishable-key request an explicit `true` is still capped by the
                 *     organization's safety rule.
                 * @example true
                 */
                with_itineraries?: boolean | undefined;
            } | undefined;
            header?: {
                /**
                 * @description The languages the caller reads, as an HTTP language preference list. It
                 *     selects the language of each error `message`, and of the names a read
                 *     localizes, from the languages Mountaya translates into; a language it does
                 *     not translate into, or no header at all, is answered in English. It never
                 *     changes a shape, an identifier or a code, so a client branches on
                 *     `extensions.code` whatever it asks for. An SDK sets it once for the client
                 *     rather than taking it on each call.
                 * @example fr-CH, fr;q=0.9, en;q=0.8
                 */
                "Accept-Language"?: components["parameters"]["AcceptLanguageHeader"] | undefined;
            } | undefined;
            path: {
                /**
                 * @description Identifier of the collection the operation acts on. A collection this
                 *     credential does not reach is a 404 rather than a 403, and so is one that does
                 *     not exist, so the parameter cannot be used to learn which collection ids
                 *     exist.
                 * @example 3f1b9c42-8a6e-4d55-9f1a-2c7e5b0d4a13
                 */
                collection_id: components["parameters"]["CollectionIdPath"];
            };
            cookie?: undefined;
        };
        /**
         * Retrieve the tile specification for a collection.
         * @description Returns the tile specification (sources and layers) for rendering a
         *     collection on a MapLibre GL map. The response includes tile URLs, layer
         *     configuration, paint properties, and zoom range constraints needed to add
         *     the collection as a vector source.
         *
         *     Collection tiles carry zone and itinerary layers. Zone layers are painted by
         *     zone level (info, warning, danger, resolved); itinerary layers take their
         *     color per feature, and a feature that carries none falls back to a fixed
         *     default color, the last argument of the `coalesce` in the layer's `paint`.
         *
         *     The declared layers are narrowed by the resolved `with_zones` and
         *     `with_itineraries` toggles, whatever the credential, and on a
         *     publishable-key request those toggles are clamped to the organization's
         *     safety rules, so the specification never declares a layer the toggles
         *     switch off. They are not narrowed by what the credential may see: the tile
         *     draws only the members this credential could list, so the zone layer
         *     declared to a publishable key without a session token naming a member
         *     draws the collection's published public zones alone, and every layer of
         *     another organization's collection stays empty.
         *
         *     The answer also carries `bbox`, the extent of the itineraries the tiles
         *     draw for this same credential, the same `surface` and the same
         *     `with_itineraries`, so an embed opens on the whole collection: fit the
         *     map's camera to it once the sources are registered. Zones do not count
         *     toward it, it is not clipped to the organization's geographic boundaries,
         *     and it is null when the tiles draw no itinerary. Ask for the
         *     specification with the `surface` the tiles are asked for with, so the
         *     two agree.
         *
         *     A publishable key needs the `tiles` scope, or `publishing` on a request from
         *     a page on Mountaya's own domain. A share token carries its own authority and
         *     needs none.
         */
        get: operations["getCollectionSpecification"];
        put?: undefined;
        post?: undefined;
        delete?: undefined;
        options?: undefined;
        head?: undefined;
        patch?: undefined;
        trace?: undefined;
    };
    "/v1/collections/{collection_id}/{z}/{x}/{y}": {
        parameters: {
            query?: {
                /**
                 * @description Selects the instant the tile is drawn for. When absent it defaults to the
                 *     current date-time, so a tile asked for with no timestamp carries the zones
                 *     active now. When present, only zones active at that instant are returned.
                 *     Either way the instant is rounded down to the hour, in UTC, first.
                 *
                 *     The window it accepts is 3 days into the past and 6 days into the future,
                 *     measured from the moment the request arrives. It is relative rather than
                 *     fixed, which is why it is stated here and not as a `minimum` and `maximum`:
                 *     a value outside it is a 400 naming `timestamp`.
                 *
                 *     It only affects time-bound zones. Permanent zones are returned either way.
                 *
                 *     Absence means something different here from what it means on
                 *     `getZonesTile`, where it disables the filter and returns every zone
                 *     whatever its validity window. A collection is a trip with dates on it, so
                 *     what it looks like changes continuously and the useful default is the
                 *     instant the request is made. The organization-wide zone tile is a reference
                 *     layer a client styles for itself, and it has no instant of its own, so the
                 *     useful default there is no filter at all.
                 * @example 2026-09-04T12:00:00Z
                 */
                timestamp?: string | undefined;
                /**
                 * @description Reads the published snapshot rather than the draft. `published` is the only
                 *     accepted value: there is deliberately no `draft` spelling, because the param
                 *     only ever narrows what the caller is served. An unrecognized value is rejected
                 *     with a validation error rather than silently ignored. A read of one itinerary,
                 *     or of one zone, refuses it with `403` when it is personal, owned by no
                 *     organization, to the person whose it is: the published surface is what a
                 *     video and an embed are made of, and a personal itinerary or zone makes
                 *     neither. Every other caller reads a personal itinerary or zone as published,
                 *     and since one is never published it is answered as one that does not exist.
                 * @example published
                 */
                surface?: components["parameters"]["SurfaceQuery"] | undefined;
                /**
                 * @description Identifier of one itinerary inside this collection, to draw it alone. It
                 *     only filters, and marks nothing as selected: with `with_itineraries` set to
                 *     `false`, the tile carries that one itinerary and no other, and with
                 *     `with_itineraries` set to `true` every itinerary of the collection is drawn
                 *     and this parameter changes nothing. The layers that paint it are the
                 *     itinerary layers of a specification read with `with_itineraries` on, so
                 *     read it that way: one read with it `false` declares none. An identifier
                 *     that names no itinerary of the collection is not an error; it matches
                 *     nothing, so the tile carries no itinerary. The nil UUID, like any spelling
                 *     but the canonical one, is a `400` naming this parameter. It draws nothing
                 *     the organization's safety rule withholds: on a publishable-key request
                 *     whose organization keeps collection itineraries off, the tile carries no
                 *     itinerary whatever this names.
                 * @example 9c2a7f60-1d4b-4e83-a5c7-6f0b8e91d245
                 */
                itinerary_id?: string | undefined;
                /**
                 * @description Whether the collection's zones are part of the answer. On this route that
                 *     is the zone features the tile carries.
                 *
                 *     It declares no `default`, and that is deliberate rather than an omission:
                 *     the value when the parameter is absent is the organization's own default for
                 *     this layer, clamped to its safety rules for a publishable-key caller, so
                 *     there is no one figure this document could publish. For a request from
                 *     Mountaya's web application, which names no organization of its own, that
                 *     organization is Mountaya's own, and its default is not clamped. Sending it
                 *     explicitly is the way to decide it per request, within the rule: on a
                 *     publishable-key request an explicit `true` is still capped by the
                 *     organization's safety rule.
                 * @example true
                 */
                with_zones?: boolean | undefined;
                /**
                 * @description Whether the collection's itineraries are part of the answer. On this route
                 *     that is the itinerary features the tile carries, split across three source
                 *     layers: `itinerary_lines` for line geometries, `itinerary_points` for
                 *     point geometries and `itinerary_restrictions` for the restricted
                 *     stretches. Setting it to `false` still leaves in the one itinerary
                 *     `itinerary_id` names, unless it is the organization's safety rule that
                 *     keeps the itineraries off.
                 *
                 *     It declares no `default`, and that is deliberate rather than an omission:
                 *     the value when the parameter is absent is the organization's own default for
                 *     this layer, clamped to its safety rules for a publishable-key caller, so
                 *     there is no one figure this document could publish. For a request from
                 *     Mountaya's web application, which names no organization of its own, that
                 *     organization is Mountaya's own, and its default is not clamped. Sending it
                 *     explicitly is the way to decide it per request, within the rule: on a
                 *     publishable-key request an explicit `true` is still capped by the
                 *     organization's safety rule.
                 * @example true
                 */
                with_itineraries?: boolean | undefined;
            } | undefined;
            header?: {
                /**
                 * @description The languages the caller reads, as an HTTP language preference list. It
                 *     selects the language of each error `message`, and of the names a read
                 *     localizes, from the languages Mountaya translates into; a language it does
                 *     not translate into, or no header at all, is answered in English. It never
                 *     changes a shape, an identifier or a code, so a client branches on
                 *     `extensions.code` whatever it asks for. An SDK sets it once for the client
                 *     rather than taking it on each call.
                 * @example fr-CH, fr;q=0.9, en;q=0.8
                 */
                "Accept-Language"?: components["parameters"]["AcceptLanguageHeader"] | undefined;
            } | undefined;
            path: {
                /**
                 * @description Identifier of the collection the operation acts on. A collection this
                 *     credential does not reach is a 404 rather than a 403, and so is one that does
                 *     not exist, so the parameter cannot be used to learn which collection ids
                 *     exist.
                 * @example 3f1b9c42-8a6e-4d55-9f1a-2c7e5b0d4a13
                 */
                collection_id: components["parameters"]["CollectionIdPath"];
                /**
                 * @description Zoom level. Higher values show more detail over a smaller area. On a
                 *     publishable-key request for anything but the base map (a terrain's tiles,
                 *     the tiles of the sources its style draws and the elevation raster's), the
                 *     organization's zoom-bounds safety rule narrows the accepted range, and a `z`
                 *     outside it is a 400 naming `z`, so a structurally valid value can still be
                 *     refused. Each layer's `zoom_min` and `zoom_max` in the specification say
                 *     where a map should ask for tiles; they are not a refusal. A specification served to a publishable key reports them
                 *     already narrowed to that rule, so a map that follows it asks only for a `z`
                 *     the rule accepts.
                 * @example 12
                 */
                z: components["parameters"]["ZPath"];
                /**
                 * @description Tile column index at the given zoom level, from 0 to 2^z - 1 inclusive.
                 *     An index at or past 2^z addresses no tile and is a `400` naming `x`,
                 *     as a negative or non-integer one is, so an index computed wrongly is
                 *     refused before anything is drawn or fetched for it.
                 * @example 2126
                 */
                x: components["parameters"]["XPath"];
                /**
                 * @description Tile row index at the given zoom level, from 0 to 2^z - 1 inclusive.
                 *     An index at or past 2^z addresses no tile and is a `400` naming `y`,
                 *     as a negative or non-integer one is, so an index computed wrongly is
                 *     refused before anything is drawn or fetched for it.
                 * @example 1458
                 */
                y: components["parameters"]["YPath"];
            };
            cookie?: undefined;
        };
        /**
         * Retrieve a vector tile of a collection's itineraries and zones.
         * @description Returns a vector tile for a collection at the given zoom level, x, and y
         *     coordinates. The response is Mapbox Vector Tile (MVT) binary data containing
         *     the zones and itineraries tied to the collection that this credential could
         *     list: under a publishable key alone, the organization's public itineraries
         *     and zones, each as last published, so a member never published draws
         *     nothing, and the same under a key with a session token minted without
         *     `user_id`; with a session token naming a member, every member the key's
         *     organization owns, as drafts unless `surface=published` asks for the
         *     published snapshots; under a collection share token, the itineraries and
         *     zones that collection contains, each as last published. Another
         *     organization's public collection is reachable, but its tile draws nothing.
         *
         *     Collection tiles are returned as vector data. They must be used as a
         *     `vector` source. The tile carries exactly four source-layers: `fills` for
         *     zones, and `itinerary_lines`, `itinerary_points` and
         *     `itinerary_restrictions` for itineraries. A publishable-key request for a
         *     tile outside the organization's zoom bounds or geographic boundaries is a
         *     `400`.
         *
         *     `itinerary_restrictions` carries, from zoom 9, one line feature for
         *     each stretch of a segment's `road_access_info` that restricts who may
         *     pass: the segment's line cut between the stretch's two indexes, never
         *     across two of its lines. A feature carries `segment_id`, `itinerary_id`
         *     and `kind`, the most severe of the stretch's restrictions: `forbidden`
         *     for `no`, `private` for `private`, `permit` for `permit`, `service` for
         *     `service`, `local-access` for `destination`, `customers` and `delivery`,
         *     and `restricted` for `restricted`, `unknown` and any value this list does
         *     not name. A stretch whose restrictions are only `permissive`,
         *     `agricultural` or `forestry` has no kind and is not drawn. The
         *     specification declares no layer for it: a map that draws restricted
         *     stretches adds layers of its own over it, as `@mountaya/elements` does.
         *
         *     In `fills`, a zone is one feature for each of its polygons. A feature's
         *     geometry is that polygon clipped exactly to a window around the tile,
         *     however intricate it is, from two tiles' width before its square to one
         *     tile's width past it, -8192 to 8191 in the tile's 4,096-unit coordinates,
         *     so it may extend past the tile's square and is not the zone's whole
         *     outline. Draw it clipped to the tile, as a map library does, and take a
         *     zone's outline from the zone itself, never from a tile. A zone stored
         *     before outlines were checked on write is checked by Mountaya shortly
         *     after the release; until it has been, and for good when its outline breaks
         *     a rule a write now holds it to (a valid polygon, at most 10,000 positions,
         *     no meridian or parallel crossing it more than 512 times, which a zone
         *     computed from a source was not held to), it is carried as it is stored and
         *     approximated where it passes through that window many times. The work of one tile is bounded:
         *     a tile whose zones take longer than that to draw is the `504` of a spent
         *     budget.
         *
         *     A zone drawn from its draft carries its `id`, `name`, `level`, `mode`,
         *     `is_private`, `revision` and `created_by` as properties, and its
         *     `organization_id`, `description`, `start_at` and `end_at` when it has them: a
         *     personal zone, owned by no organization, carries no `organization_id`. A zone
         *     drawn from its publication carries what a published itinerary does: its
         *     `id`, `name`, `level` and `mode`, and its `description`, `start_at` and
         *     `end_at` when the publication has them, never who made it, which
         *     organization holds it, its privacy or its revision. The two bounds are Unix
         *     seconds, so a style can filter on a zone's validity window.
         *
         *     Details for consuming a collection can be found in [the specification
         *     endpoint](#tag/Collections/paths/~1v1~1collections~1{collection_id}~1specification/get).
         *
         *     This route is consumed as a URL template rather than called directly. The
         *     matching specification endpoint returns it under `sources[].tiles` with the
         *     `{z}`, `{x}` and `{y}` placeholders intact, and a map library (MapLibre GL JS,
         *     Mapbox GL JS, or `@mountaya/elements`) expands and fetches them on its own
         *     schedule. The generated SDKs bind no method for it.
         *
         *     A publishable key needs the `tiles` scope, or `publishing` on a request from
         *     a page on Mountaya's own domain. A share token carries its own authority and
         *     needs none.
         */
        get: operations["getCollectionTile"];
        put?: undefined;
        post?: undefined;
        delete?: undefined;
        options?: undefined;
        head?: undefined;
        patch?: undefined;
        trace?: undefined;
    };
    "/v1/zones/specification": {
        parameters: {
            query?: undefined;
            header?: {
                /**
                 * @description The languages the caller reads, as an HTTP language preference list. It
                 *     selects the language of each error `message`, and of the names a read
                 *     localizes, from the languages Mountaya translates into; a language it does
                 *     not translate into, or no header at all, is answered in English. It never
                 *     changes a shape, an identifier or a code, so a client branches on
                 *     `extensions.code` whatever it asks for. An SDK sets it once for the client
                 *     rather than taking it on each call.
                 * @example fr-CH, fr;q=0.9, en;q=0.8
                 */
                "Accept-Language"?: components["parameters"]["AcceptLanguageHeader"] | undefined;
            } | undefined;
            path?: undefined;
            cookie?: undefined;
        };
        /**
         * Retrieve the tile specification for the organization's zones.
         * @description Returns the tile specification (sources and layers) for rendering zone
         *     annotations on a MapLibre GL map. The response includes tile URLs, layer
         *     configuration, paint properties, and zoom range constraints needed to add
         *     zones as a vector source.
         *
         *     Zone tiles carry one source-layer, `fills`, holding each zone's polygon,
         *     color-coded by severity level (info, warning, danger, resolved): one
         *     feature for each of its polygons, clipped exactly to a window from two
         *     tiles' width before the tile's square to one past it, so a feature may
         *     extend past the square and is not the zone's whole outline. A zone stored
         *     before outlines were checked on write is approximated where it passes
         *     through that window many times until Mountaya has checked it, shortly
         *     after the release, and for good when its outline breaks a rule a write now
         *     holds it to: a valid polygon of at most 10,000 positions that no meridian
         *     or parallel crosses more than 512 times.
         *
         *     A zone drawn from its draft carries its `id`, `name`, `level`, `mode`,
         *     `is_private`, `revision` and `created_by` as properties, and its
         *     `organization_id`, `description`, `start_at` and `end_at` when it has them: a
         *     personal zone, owned by no organization, carries no `organization_id`. A zone
         *     drawn from its publication carries what a published itinerary does: its
         *     `id`, `name`, `level` and `mode`, and its `description`, `start_at` and
         *     `end_at` when the publication has them, never who made it, which
         *     organization holds it, its privacy or its revision. The two bounds are Unix
         *     seconds, so a style can filter on a zone's validity window. The
         *     zones the tiles draw are the ones `getZones` lists for the same
         *     credential: the organization's public zones as last published under a key
         *     alone or with a session token minted without `user_id`; its public and
         *     private zones as drafts when a session token naming a member accompanies
         *     the key; and none under a share token.
         *
         *     A publishable key needs the `tiles` scope, or `publishing` on a request from
         *     a page on Mountaya's own domain. A share token carries its own authority and
         *     needs none.
         */
        get: operations["getZonesSpecification"];
        put?: undefined;
        post?: undefined;
        delete?: undefined;
        options?: undefined;
        head?: undefined;
        patch?: undefined;
        trace?: undefined;
    };
    "/v1/zones/{z}/{x}/{y}": {
        parameters: {
            query?: {
                /**
                 * @description Reads the published snapshot rather than the draft. `published` is the only
                 *     accepted value: there is deliberately no `draft` spelling, because the param
                 *     only ever narrows what the caller is served. An unrecognized value is rejected
                 *     with a validation error rather than silently ignored. A read of one itinerary,
                 *     or of one zone, refuses it with `403` when it is personal, owned by no
                 *     organization, to the person whose it is: the published surface is what a
                 *     video and an embed are made of, and a personal itinerary or zone makes
                 *     neither. Every other caller reads a personal itinerary or zone as published,
                 *     and since one is never published it is answered as one that does not exist.
                 * @example published
                 */
                surface?: components["parameters"]["SurfaceQuery"] | undefined;
                /**
                 * @description Selects the instant the tile is drawn for. When absent, the time filter is
                 *     disabled and EVERY zone is returned whatever its validity window, which is
                 *     the usual choice for a client that styles out-of-window zones itself. When
                 *     present, only zones active at that instant are returned, the instant being
                 *     rounded down to the hour, in UTC, first.
                 *
                 *     The window it accepts is 3 days into the past and 6 days into the future,
                 *     measured from the moment the request arrives. It is relative rather than
                 *     fixed, which is why it is stated here and not as a `minimum` and `maximum`:
                 *     a value outside it is a 400 naming `timestamp`.
                 *
                 *     It only affects time-bound zones. Permanent zones are returned either way.
                 * @example 2026-09-04T12:00:00Z
                 */
                timestamp?: string | undefined;
                /**
                 * @description The studio scope the map draws in, named by the organization's identifier. A
                 *     value that is not a UUID in its canonical form, or the nil UUID, is a `400`
                 *     naming `organization_id`.
                 *
                 *     Under a publishable key or a share token it may name only the credential's
                 *     own organization: any other identifier is a `403`, whether or not it exists.
                 *     It changes nothing but being echoed, so a request sending it is answered as
                 *     one that omits it, and every URL template an answer returns under
                 *     `sources[].tiles` for a layer that takes it carries the same
                 *     `organization_id`.
                 *
                 *     A request from Mountaya's web application, which carries the person's own
                 *     session rather than a key or a share token, uses it to choose the scope it
                 *     draws in. Omitted, the scope is the person's own space, which has no
                 *     identifier of its own to send. Naming an organization the person is a member
                 *     of makes that organization the scope. Any other identifier, an organization
                 *     the person is not a member of or one that does not exist, is a `404`, so the
                 *     parameter cannot be used to learn which organizations exist.
                 *
                 *     What a scope draws depends on the layer. The overlays served under a key or a
                 *     share token are the ones the organization's overlay allowlist admits. From
                 *     Mountaya's web application, the person's own space draws the points of
                 *     interest alone, and an organization draws every overlay when it holds Map
                 *     Studio and the points of interest alone when it does not, an overlay outside
                 *     the scope being a `403`. The itinerary and zone tiles draw what the scope
                 *     holds: in the person's own space, their own itineraries and zones, which
                 *     belong to no organization, and in an organization, its itineraries and zones,
                 *     never those of another space the person belongs to.
                 * @example d5a83e17-92c6-4b0f-a7d3-1e6482f9c05b
                 */
                organization_id?: components["parameters"]["OrganizationIdQuery"] | undefined;
            } | undefined;
            header?: {
                /**
                 * @description The languages the caller reads, as an HTTP language preference list. It
                 *     selects the language of each error `message`, and of the names a read
                 *     localizes, from the languages Mountaya translates into; a language it does
                 *     not translate into, or no header at all, is answered in English. It never
                 *     changes a shape, an identifier or a code, so a client branches on
                 *     `extensions.code` whatever it asks for. An SDK sets it once for the client
                 *     rather than taking it on each call.
                 * @example fr-CH, fr;q=0.9, en;q=0.8
                 */
                "Accept-Language"?: components["parameters"]["AcceptLanguageHeader"] | undefined;
            } | undefined;
            path: {
                /**
                 * @description Zoom level. Higher values show more detail over a smaller area. On a
                 *     publishable-key request for anything but the base map (a terrain's tiles,
                 *     the tiles of the sources its style draws and the elevation raster's), the
                 *     organization's zoom-bounds safety rule narrows the accepted range, and a `z`
                 *     outside it is a 400 naming `z`, so a structurally valid value can still be
                 *     refused. Each layer's `zoom_min` and `zoom_max` in the specification say
                 *     where a map should ask for tiles; they are not a refusal. A specification served to a publishable key reports them
                 *     already narrowed to that rule, so a map that follows it asks only for a `z`
                 *     the rule accepts.
                 * @example 12
                 */
                z: components["parameters"]["ZPath"];
                /**
                 * @description Tile column index at the given zoom level, from 0 to 2^z - 1 inclusive.
                 *     An index at or past 2^z addresses no tile and is a `400` naming `x`,
                 *     as a negative or non-integer one is, so an index computed wrongly is
                 *     refused before anything is drawn or fetched for it.
                 * @example 2126
                 */
                x: components["parameters"]["XPath"];
                /**
                 * @description Tile row index at the given zoom level, from 0 to 2^z - 1 inclusive.
                 *     An index at or past 2^z addresses no tile and is a `400` naming `y`,
                 *     as a negative or non-integer one is, so an index computed wrongly is
                 *     refused before anything is drawn or fetched for it.
                 * @example 1458
                 */
                y: components["parameters"]["YPath"];
            };
            cookie?: undefined;
        };
        /**
         * Retrieve a vector tile of the organization's zones.
         * @description Returns a vector tile for zones at the given zoom level, x, and y
         *     coordinates. The response is Mapbox Vector Tile (MVT) binary data. The
         *     zones it draws are the ones `getZones` lists for the same credential: the
         *     organization's public zones as last published under a key alone or with a
         *     session token minted without `user_id`; its public and private zones as
         *     drafts when a session token naming a member accompanies the key, unless
         *     `surface=published` asks for the published snapshots; and none under a
         *     share token, which is answered an empty tile. A collection holding a zone
         *     adds nothing to this aggregate. A collection's zones are drawn by [the
         *     collection tile
         *     endpoint](#/paths/~1v1~1collections~1{collection_id}~1{z}~1{x}~1{y}/get)
         *     with `with_zones=true`, which renders a single collection in isolation, and
         *     only for a credential that could list them. There is no tile of one zone
         *     alone. A publishable-key request for a tile outside the organization's
         *     zoom bounds or geographic boundaries is a `400`.
         *
         *     The optional `organization_id` names the studio scope the tile is drawn
         *     in. Under a publishable key or a share token it may name only the
         *     credential's own organization and changes nothing. From Mountaya's web
         *     application it chooses which zones are drawn: the person's own, which
         *     belong to no organization, when it is omitted, and the zones of an
         *     organization the person is a member of when it names one, never those of
         *     another space the person belongs to. A map that follows the layer catalog
         *     sends the value the catalog was served for, because the zone layer's URL
         *     template carries it.
         *
         *     Zone tiles are returned as vector data. They must be used as a `vector`
         *     source. The tile carries one source-layer, `fills`, holding each zone's
         *     polygon. A zone is one feature for each of its polygons. A feature's
         *     geometry is that polygon clipped exactly to a window around the tile,
         *     however intricate it is, from two tiles' width before its square to one
         *     tile's width past it, -8192 to 8191 in the tile's 4,096-unit coordinates,
         *     so it may extend past the tile's square and is not the zone's whole
         *     outline. Draw it clipped to the tile, as a map library does, and take a
         *     zone's outline from the zone itself, never from a tile. A zone stored
         *     before outlines were checked on write is checked by Mountaya shortly
         *     after the release; until it has been, and for good when its outline breaks
         *     a rule a write now holds it to (a valid polygon, at most 10,000 positions,
         *     no meridian or parallel crossing it more than 512 times, which a zone
         *     computed from a source was not held to), it is carried as it is stored and
         *     approximated where it passes through that window many times. The work of one tile is bounded:
         *     a tile whose zones take longer than that to draw is the `504` of a spent
         *     budget.
         *
         *     A zone drawn from its draft carries its `id`, `name`, `level`, `mode`,
         *     `is_private`, `revision` and `created_by` as properties, and its
         *     `organization_id`, `description`, `start_at` and `end_at` when it has them: a
         *     personal zone, owned by no organization, carries no `organization_id`. A zone
         *     drawn from its publication carries what a published itinerary does: its
         *     `id`, `name`, `level` and `mode`, and its `description`, `start_at` and
         *     `end_at` when the publication has them, never who made it, which
         *     organization holds it, its privacy or its revision. The two bounds are Unix
         *     seconds, so a style can filter on a zone's validity window.
         *
         *     Details for consuming zones can be found in [the specification
         *     endpoint](#tag/Zones/paths/~1v1~1zones~1specification/get).
         *
         *     This route is consumed as a URL template rather than called directly. The
         *     matching specification endpoint returns it under `sources[].tiles` with the
         *     `{z}`, `{x}` and `{y}` placeholders intact, and a map library (MapLibre GL JS,
         *     Mapbox GL JS, or `@mountaya/elements`) expands and fetches them on its own
         *     schedule. The generated SDKs bind no method for it.
         *
         *     A publishable key needs the `tiles` scope, or `publishing` on a request from
         *     a page on Mountaya's own domain. A share token carries its own authority and
         *     needs none.
         */
        get: operations["getZonesTile"];
        put?: undefined;
        post?: undefined;
        delete?: undefined;
        options?: undefined;
        head?: undefined;
        patch?: undefined;
        trace?: undefined;
    };
}
export type webhooks = Record<string, never>;
export interface components {
    schemas: {
        /**
         * @description A successful response. The payload is at `data`, and `extensions` carries any response-scoped metadata the operation documents.
         * @example {
         *       "data": null
         *     }
         */
        OkResponse: components["schemas"]["SuccessExtensions"] & {
            /** @description The operation's payload. Its shape is per-operation (the schema shown for this response is the one this operation returns), and it is `null` on the operations that report success without a body. */
            data: unknown;
        };
        /**
         * @description The request was rejected before it was acted on: a parameter that did not parse or is out of range, or a tile outside the organization's zoom bounds or geographic boundaries. Every rejected parameter gets its own entry with a `path`; an entry about the request as a whole, such as a tile outside the boundaries, carries none. Retrying without changing the request produces the same answer.
         * @example {
         *       "errors": [
         *         {
         *           "message": "Request is invalid",
         *           "extensions": {
         *             "code": "BAD_REQUEST"
         *           }
         *         }
         *       ]
         *     }
         */
        BadRequestResponse: components["schemas"]["Errors"];
        /**
         * @description The credential was missing, malformed, or is not one this operation accepts. Indistinguishable by design from a credential that was rotated or disabled, so a client cannot use this status to probe which keys exist.
         * @example {
         *       "errors": [
         *         {
         *           "message": "Authentication is required",
         *           "extensions": {
         *             "code": "UNAUTHORIZED"
         *           }
         *         }
         *       ]
         *     }
         */
        UnauthorizedResponse: components["schemas"]["Errors"];
        /**
         * @description The organization does not hold the product this request needs: the Tile API, or Map Publishing for a tile Mountaya's hosted embed draws, both granted by its agreement with Mountaya. Not a permissions failure and not retryable: it clears when the agreement changes, not when the request does.
         * @example {
         *       "errors": [
         *         {
         *           "message": "Payment is required",
         *           "extensions": {
         *             "code": "PAYMENT_REQUIRED"
         *           }
         *         }
         *       ]
         *     }
         */
        PaymentRequiredResponse: components["schemas"]["Errors"];
        /**
         * @description The credential is valid and does not carry what this operation needs: a scope, a role, or the organization the request names. Retrying with the same credential produces the same answer.
         * @example {
         *       "errors": [
         *         {
         *           "message": "Access is forbidden",
         *           "extensions": {
         *             "code": "FORBIDDEN"
         *           }
         *         }
         *       ]
         *     }
         */
        ForbiddenResponse: components["schemas"]["Errors"];
        /**
         * @description No resource answers to that identifier, or none this credential can view. The two are deliberately the same answer, so this status cannot be used to discover which identifiers exist.
         * @example {
         *       "errors": [
         *         {
         *           "message": "Resource does not exist",
         *           "extensions": {
         *             "code": "NOT_FOUND"
         *           }
         *         }
         *       ]
         *     }
         */
        NotFoundResponse: components["schemas"]["Errors"];
        /**
         * @description The path exists and does not take the method the request used. The `Allow` response header names the methods it does take. Retrying the same method produces the same answer.
         * @example {
         *       "errors": [
         *         {
         *           "message": "Method is not allowed for this resource",
         *           "extensions": {
         *             "code": "METHOD_NOT_ALLOWED"
         *           }
         *         }
         *       ]
         *     }
         */
        MethodNotAllowedResponse: components["schemas"]["Errors"];
        /**
         * @description A limit on the organization's requests is spent. The answer carries `Retry-After`, the whole seconds until it lifts: the end of the minute for a per-minute limit, and the start of the organization's next billing period for a spent monthly allowance, until which every request is refused.
         * @example {
         *       "errors": [
         *         {
         *           "message": "Rate limit has been exceeded",
         *           "extensions": {
         *             "code": "TOO_MANY_REQUESTS"
         *           }
         *         }
         *       ]
         *     }
         */
        TooManyRequestsResponse: components["schemas"]["Errors"];
        /**
         * @description Something failed on our side. Opaque by construction (one entry, a generic message, no field path and no metadata), so there is nothing in it to branch on, and it does not say whether the request had any effect.
         * @example {
         *       "errors": [
         *         {
         *           "message": "Internal server error",
         *           "extensions": {
         *             "code": "INTERNAL_ERROR"
         *           }
         *         }
         *       ]
         *     }
         */
        InternalErrorResponse: components["schemas"]["Errors"];
        /**
         * @description The request ran out of its time budget before finishing. It replaces whichever error was in flight when the budget expired, so it says the request took too long rather than what went wrong inside it. Retrying a smaller request is more likely to succeed than retrying the same one.
         * @example {
         *       "errors": [
         *         {
         *           "message": "Upstream gateway timed out",
         *           "extensions": {
         *             "code": "GATEWAY_TIMEOUT"
         *           }
         *         }
         *       ]
         *     }
         */
        GatewayTimeoutResponse: components["schemas"]["Errors"];
        /**
         * @description Which snapshot of a resource to read. `published` is the only accepted value:
         *     there is deliberately no `draft` spelling, because the parameter only ever
         *     narrows what the caller is served, and omitting it already means "whatever I
         *     am authorized to see". An unrecognized value is rejected with a validation
         *     error rather than silently ignored.
         *
         *     Declared once and shared, because the same single-value vocabulary is accepted
         *     by the itinerary and zone reads on the Map Studio API and by the itinerary,
         *     zone and collection tiles and the collection's specification on the Tile
         *     API. A second value added here has to mean the same thing on both.
         *
         *     It is one of two vocabularies spelled `surface` on this contract, and the one
         *     about CONTENT. `UsageTileSurface` names where a counted request came from,
         *     decided by the server after the fact. This one names which snapshot a single
         *     read returns, and is decided by the caller on every request.
         * @example published
         * @enum {string}
         */
        ReadSurface: "published";
        /**
         * @description Rendering specification for a tile resource. Returned by every
         *     `/specification` endpoint and consumed once while a map is initializing:
         *     iterate `sources` and call `map.addSource()` for each, then iterate the
         *     `layers` inside each source and call `map.addLayer()` for each. The map
         *     library then fetches the `{z}/{x}/{y}` tiles automatically. A collection's
         *     specification also carries `bbox`, the extent of the itineraries its tiles
         *     draw, which is where to fit the camera once the sources are registered.
         *
         *     Served to a publishable key, every `zoom_min` and `zoom_max` in it is already
         *     narrowed to the organization's zoom-bounds safety rule, so a map that follows
         *     it asks only for tiles that rule serves. A layer's range is intersected with
         *     the bounds, and a layer whose range lies wholly outside them is left out, as
         *     is a source left with no layer. A source's own range is clamped into the
         *     bounds rather than intersected, so a source whose tiles stop below the
         *     bounds still reports a range inside them, and the tiles past its own ceiling
         *     are cut from their ancestors.
         * @example {
         *       "sources": [
         *         {
         *           "id": "fc79978a-0e9c-4491-a5e4-b0de35a8b508",
         *           "type": "vector",
         *           "attribution": "<a href=\"https://mountaya.com/\" target=\"_blank\">&copy; Mountaya</a>",
         *           "tiles": [
         *             "https://tiles.mountaya.com/v1/zones/{z}/{x}/{y}"
         *           ],
         *           "zoom_min": 5,
         *           "zoom_max": 18,
         *           "layers": [
         *             {
         *               "id": "zones/fc79978a-0e9c-4491-a5e4-b0de35a8b508/fills",
         *               "key": "",
         *               "type": "fill",
         *               "source": "fc79978a-0e9c-4491-a5e4-b0de35a8b508",
         *               "source_layer": "fills",
         *               "zoom_min": 5,
         *               "zoom_max": 18,
         *               "layout": null,
         *               "paint": {
         *                 "fill-color": [
         *                   "match",
         *                   [
         *                     "get",
         *                     "level"
         *                   ],
         *                   "info",
         *                   "#1c7ed6",
         *                   "warning",
         *                   "#f59f00",
         *                   "danger",
         *                   "#f03e3e",
         *                   "resolved",
         *                   "#37b24d",
         *                   "#1c7ed6"
         *                 ],
         *                 "fill-opacity": 0.3
         *               }
         *             }
         *           ]
         *         }
         *       ]
         *     }
         */
        TileSpecification: {
            /**
             * @description The extent of the itineraries this specification's tiles draw, as
             *     [west, south, east, north] in WGS 84 decimal degrees. This is the flat
             *     four-tuple every bounding box on every Mountaya surface uses. Exactly four
             *     numbers, longitude first in each pair, every longitude between -180 and
             *     180.
             *
             *     Of the two boxes the longitudes allow, read as written and read across
             *     the antimeridian, it is the narrower, the one as written when they are
             *     as wide. One across the antimeridian has west greater than east, as RFC
             *     7946 section 5.2 writes such a box: itineraries near 179.8 and -179.9
             *     degrees answer `[179.8, s, -179.9, n]`, a box 0.3 degrees wide, rather
             *     than the 359.7 degrees the same longitudes span as written. Any other
             *     box this answers has west at or below east, the minimum corner first. A
             *     map library that takes a box only with west below east, MapLibre's
             *     `fitBounds()` among them, is handed east plus 360 for one that crosses:
             *     `[179.8, s, 180.1, n]`.
             *
             *     Fit the map's camera to it once the sources are registered, with
             *     MapLibre's `fitBounds()` for instance, so the map opens on every
             *     itinerary the tiles draw rather than on the `center` and `zoom` it was
             *     created with. When it is null there is nothing to fit to, and the map
             *     keeps its own camera.
             *
             *     Carried by a collection's specification and by no other: every other
             *     specification leaves it out. On a collection's it is always present. It
             *     spans every line and point of the collection's itineraries that its
             *     tiles draw for the same credential, the same `surface` and the same
             *     resolved `with_itineraries`, each as it is drawn: under a publishable
             *     key alone, and under a key with a session token minted without
             *     `user_id`, the public ones of the key's organization, as last
             *     published; under a key with a session token naming a member, every one
             *     the key's organization owns, as its draft, or as last published when
             *     `surface=published` asks for the published snapshots; under a
             *     collection share token, every one the collection holds, as last
             *     published. Zones never count toward it, drawn or not. It is not clipped
             *     to the organization's geographic boundaries, so under a publishable key
             *     it can reach past them, where a tile is refused.
             *
             *     Null when none of those itineraries is drawn: the collection holds none
             *     this credential is served, none it is served has a geometry yet, or
             *     `with_itineraries` resolves to off, which on a publishable-key request
             *     includes the organization's safety rule keeping collection itineraries
             *     off. Under a key, another organization's collection draws none, so its
             *     box is null.
             */
            bbox?: [
                number,
                number,
                number,
                number
            ] | null | undefined;
            /**
             * @description Map sources to register, in order. Each becomes one `map.addSource()` call
             *     and carries the render-layers to draw from it.
             */
            sources: components["schemas"]["TileSource"][];
        };
        /**
         * @description A single map source to register with `map.addSource()`. Bundles the
         *     `{z}/{x}/{y}` tile URL template, the source kind, its zoom bounds, and the
         *     render-layers that draw from it.
         * @example {
         *       "id": "fc79978a-0e9c-4491-a5e4-b0de35a8b508",
         *       "type": "vector",
         *       "attribution": "<a href=\"https://mountaya.com/\" target=\"_blank\">&copy; Mountaya</a>",
         *       "tiles": [
         *         "https://tiles.mountaya.com/v1/zones/{z}/{x}/{y}"
         *       ],
         *       "zoom_min": 5,
         *       "zoom_max": 18,
         *       "layers": [
         *         {
         *           "id": "zones/fc79978a-0e9c-4491-a5e4-b0de35a8b508/fills",
         *           "key": "",
         *           "type": "fill",
         *           "source": "fc79978a-0e9c-4491-a5e4-b0de35a8b508",
         *           "source_layer": "fills",
         *           "zoom_min": 5,
         *           "zoom_max": 18,
         *           "layout": null,
         *           "paint": {
         *             "fill-color": [
         *               "match",
         *               [
         *                 "get",
         *                 "level"
         *               ],
         *               "info",
         *               "#1c7ed6",
         *               "warning",
         *               "#f59f00",
         *               "danger",
         *               "#f03e3e",
         *               "resolved",
         *               "#37b24d",
         *               "#1c7ed6"
         *             ],
         *             "fill-opacity": 0.3
         *           }
         *         }
         *       ]
         *     }
         */
        TileSource: {
            /**
             * @description Attribution HTML to display on the map for this source: the credit of
             *     whoever supplies its data, Mountaya for a resource source and the data
             *     provider for an overlay. Pass through to the `attribution` option of
             *     `map.addSource()`.
             */
            attribution?: string | undefined;
            /**
             * @description Unique source identifier. Use it as the first argument to
             *     `map.addSource()` and as the `source` of every layer that draws from it.
             *
             *     Declared as a string rather than a UUID so that it stays opaque: a
             *     resource source is named by the resource's id, and an overlay or
             *     aggregate source by a fixed identifier of its own. Every one of them is
             *     spelled as a UUID, but that shape is not part of this contract, so treat
             *     it as an opaque string and match it against a layer's `source` rather
             *     than parsing it.
             */
            id: string;
            /**
             * @description Render-layers to draw from this source, in paint order. Each becomes one
             *     `map.addLayer()` call.
             */
            layers: components["schemas"]["TileLayer"][];
            /**
             * @description Edge length in pixels of one raster tile, for `map.addSource()`'s
             *     `tileSize`. Omitted for vector sources, which have no pixel size of their
             *     own.
             */
            size?: components["schemas"]["TileSourceSize"] | undefined;
            /**
             * @description Tile URL templates with `{z}`, `{x}`, and `{y}` placeholders that the map
             *     library expands per tile. Usually a single entry pointing at the matching
             *     `{z}/{x}/{y}` endpoint. Hand the template to the map library with its
             *     placeholders intact: the library substitutes them as it pans and zooms, so
             *     a template expanded before it is handed over produces one tile rather
             *     than a map. An overlay's template, and in a layer catalog the itinerary
             *     and zone layers' templates, carry the `organization_id` the
             *     specification or the catalog was asked for with, when one was sent, as a
             *     query string of its own, so a credential added to such a template joins
             *     it with `&` rather than starting a second `?`.
             * @example [
             *       "https://tiles.mountaya.com/v1/zones/{z}/{x}/{y}"
             *     ]
             */
            tiles: string[];
            /**
             * @description What kind of data the source serves, which decides how a map library reads
             *     its tiles. A `raster-dem` source carries elevation rather than pixels, so
             *     it feeds terrain and hillshade rather than being drawn directly.
             */
            type: components["schemas"]["TileSourceType"];
            /**
             * Format: int32
             * @description Deepest zoom a map library requests this source's tiles at. A layer drawn
             *     from the source can reach deeper, and a map overzooms the source's tiles
             *     for it. It says where to ask rather than what is refused: a tile asked for
             *     deeper is still served, and on a specification served to a publishable
             *     key the value is brought within the organization's zoom bounds.
             */
            zoom_max: number;
            /**
             * Format: int32
             * @description Shallowest zoom a map library requests this source's tiles at. Like
             *     `zoom_max`, it says where to ask rather than what is refused, and on a
             *     specification served to a publishable key it is brought within the
             *     organization's zoom bounds.
             */
            zoom_min: number;
        };
        /**
         * Format: int32
         * @description Edge length in pixels of one raster tile. Pass it to the `tileSize` option of
         *     `map.addSource()`. Omitted for vector sources, which have no pixel size of
         *     their own.
         *
         *     These two values are the only ones a source can carry, and the raster
         *     overlay sources all carry 512, so a client may switch on them exhaustively
         *     rather than treating this as an open integer. Declaring a size
         *     the source does not serve offsets every zoom level rather than failing, which
         *     is why the set is closed: read it off the source instead of assuming one.
         *
         *     The terrain sources publish 512 alone, which `TerrainTileSize` declares on its
         *     own for the variant that carries nothing else.
         * @example 512
         * @enum {integer}
         */
        TileSourceSize: 256 | 512;
        /**
         * @description Source kind. `vector` for Mapbox Vector Tile sources (itineraries, zones, and
         *     the weather, snow and POI overlays), `raster` for image overlays (the
         *     terrain analyses, such as slope steepness and aspect/slope), and
         *     `raster-dem` for elevation-encoded sources that drive hillshade and terrain.
         * @example vector
         * @enum {string}
         */
        TileSourceType: "vector" | "raster" | "raster-dem";
        /**
         * @description A single render-layer to add with `map.addLayer()`. Carries the style type,
         *     paint and layout objects, the source it draws from, the vector `source_layer`
         *     to pull, the zoom bounds, and an optional legend.
         * @example {
         *       "id": "itineraries/0e9788ba-f680-4a74-8354-e7b7fe5ee061/lines",
         *       "key": "",
         *       "type": "line",
         *       "source": "0e9788ba-f680-4a74-8354-e7b7fe5ee061",
         *       "source_layer": "itinerary_lines",
         *       "zoom_min": 5,
         *       "zoom_max": 18,
         *       "filter": [
         *         "!=",
         *         [
         *           "get",
         *           "dashed"
         *         ],
         *         true
         *       ],
         *       "layout": {
         *         "line-cap": "round",
         *         "line-join": "round"
         *       },
         *       "paint": {
         *         "line-color": [
         *           "coalesce",
         *           [
         *             "get",
         *             "color"
         *           ],
         *           "#1c7ed6"
         *         ],
         *         "line-width": [
         *           "interpolate",
         *           [
         *             "linear"
         *           ],
         *           [
         *             "zoom"
         *           ],
         *           7,
         *           2,
         *           10,
         *           2,
         *           13,
         *           3,
         *           16,
         *           5
         *         ]
         *       }
         *     }
         */
        TileLayer: {
            /**
             * @description Optional MapLibre/Mapbox filter expression restricting which features the
             *     layer renders. Pass through to the `filter` option of `map.addLayer()`.
             *     Omitted when no filter applies; never null and never an empty array.
             */
            filter?: unknown[] | undefined;
            /**
             * @description Unique layer identifier. Use it as the first argument to `map.addLayer()`.
             *
             *     A composite path rather than a UUID, for example
             *     `itineraries/<itinerary_id>/lines`. Treat it as an opaque string: the
             *     shape is a rendering detail and is free to change, and it is the only
             *     kind of `id` on this surface that a UUID parser would reject.
             */
            id: string;
            /**
             * @description Stable, human-readable concept slug grouping render-layers that depict the
             *     same map concept (e.g. "parking", "hillshade"). Unlike `id`, which is the
             *     per-layer unique identifier, `key` MAY repeat across several layers of the
             *     same overlay when one concept is rendered with multiple layers (a fill
             *     plus a symbol, for instance). Clients group and toggle layers by `key`;
             *     `id` remains the uniqueness guarantee.
             *
             *     The empty string is a real value, and means this layer belongs to no
             *     named concept: an itinerary's own line layers carry it. Group by `key`
             *     only after discarding the empty ones, or every unnamed layer collapses
             *     into one group.
             */
            key: string;
            /**
             * @description MapLibre/Mapbox layout properties for this layer (e.g. `visibility`,
             *     symbol placement). Pass through to the `layout` option of
             *     `map.addLayer()`. Null when the layer needs no layout overrides.
             */
            layout: {
                [key: string]: unknown;
            } | null;
            /**
             * @description Optional legend describing how to read the layer's colors or scale. Drives
             *     the map UI legend; not consumed by `map.addLayer()`. Omitted when the
             *     layer has no legend; never null.
             */
            legend?: components["schemas"]["TileLegend"] | undefined;
            /**
             * @description MapLibre/Mapbox paint properties for this layer (colors, opacity, widths,
             *     data-driven expressions). Pass through to the `paint` option of
             *     `map.addLayer()`. Null when the layer relies on style defaults.
             */
            paint: {
                [key: string]: unknown;
            } | null;
            /**
             * @description Identifier of the source this layer draws from. Matches the `id` of the
             *     enclosing tile source.
             */
            source?: string | undefined;
            /**
             * @description Name of the layer within a vector tile to render (e.g. "fills", "points",
             *     "lines"). Pass through to the `source-layer` option of `map.addLayer()`.
             *     Only meaningful for vector sources.
             */
            source_layer: string;
            /**
             * @description How this layer draws, and what `paint` may carry: a map library maps it
             *     onto its own layer type, so pass it through rather than inferring one from
             *     the source.
             */
            type: components["schemas"]["TileLayerType"];
            /**
             * Format: int32
             * @description Highest zoom level at which the layer is drawn. Pass to the `maxzoom`
             *     option of `map.addLayer()`.
             */
            zoom_max: number;
            /**
             * Format: int32
             * @description Lowest zoom level at which the layer is drawn. Pass to the `minzoom`
             *     option of `map.addLayer()`.
             */
            zoom_min: number;
        };
        /**
         * @description MapLibre/Mapbox layer style type determining how features are drawn.
         * @example line
         * @enum {string}
         */
        TileLayerType: "raster" | "hillshade" | "fill" | "line" | "circle" | "symbol";
        /**
         * @description Legend describing how to read a layer's symbology: the localized title, the
         *     measurement unit, and the ordered color steps. Used to render a map legend UI;
         *     not consumed by the map style itself.
         * @example {
         *       "kind": "row",
         *       "unit": "km/h",
         *       "locales": {
         *         "en": {
         *           "name": "Wind speed"
         *         },
         *         "fr": {
         *           "name": "Vitesse du vent"
         *         },
         *         "es": null,
         *         "it": null,
         *         "de": null,
         *         "zh": null,
         *         "ja": null
         *       },
         *       "steps": [
         *         {
         *           "step": "0",
         *           "color": "#8383b1"
         *         },
         *         {
         *           "step": "12",
         *           "color": "#5f8f77"
         *         },
         *         {
         *           "step": "40",
         *           "color": "#fbf3cf"
         *         }
         *       ]
         *     }
         */
        TileLegend: {
            /**
             * @description How the legend is laid out: `row` draws the steps below as an ordered row
             *     of color swatches, and `compass` as a compass dial, for a directional
             *     overlay such as aspect/slope.
             */
            kind?: components["schemas"]["TileLegendKind"] | undefined;
            /**
             * @description The legend's title and step labels per language. A language absent here is
             *     null rather than missing, which is the case to fall back from.
             */
            locales: components["schemas"]["Locales"];
            /**
             * @description Ordered color stops mapping a value (or bucket) to the color the layer
             *     paints for it, from low to high. Drives a graduated or categorical legend.
             */
            steps?: components["schemas"]["TileLegendStep"][] | undefined;
            /**
             * @description The unit the step values are measured in, for the suffix a legend prints
             *     beside each one. Absent when the steps are categories rather than
             *     quantities.
             */
            unit?: components["schemas"]["UnitLegend"] | undefined;
        };
        /**
         * @description A single legend entry pairing a color with the value or bucket it represents.
         * @example {
         *       "step": "12",
         *       "color": "#5f8f77"
         *     }
         */
        TileLegendStep: {
            /**
             * @description CSS color the layer paints for this step (e.g. "#1c7ed6"). Matches the
             *     color used in the layer's paint expression.
             *
             *     Case-insensitive, unlike the colors on an itinerary's segments, waypoints
             *     and segment groups. Those are values a caller wrote, normalized to the
             *     six-digit lowercase form on the
             *     way in; this one is read from the layer's own palette and served in
             *     whatever case that palette is written in. Compare these case-insensitively
             *     rather than by string equality.
             */
            color: string;
            /**
             * @description Label for the value or bucket this color represents, such as a threshold
             *     like "20" or a range like "25 - 30". It is the same in every language:
             *     the legend's translated text is in its `locales`.
             */
            step: string;
        };
        /**
         * @description Layout hint for rendering a tile legend: a horizontal/vertical row of color
         *     steps, or a compass dial (used for directional overlays such as
         *     aspect/slope).
         * @example row
         * @enum {string}
         */
        TileLegendKind: "row" | "compass";
        /**
         * @description Localized text for a tile legend, keyed by language code. Each language maps
         *     to a set of named strings (see LocaleMap); a language is null when no
         *     translation is provided for it.
         * @example {
         *       "en": {
         *         "name": "Wind"
         *       },
         *       "fr": {
         *         "name": "Vent"
         *       },
         *       "es": null,
         *       "it": null,
         *       "de": null,
         *       "zh": null,
         *       "ja": null
         *     }
         */
        Locales: {
            /**
             * @description The German strings for this legend. Null when the legend carries no German
             *     translation, which is the case a client falls back from rather than
             *     renders.
             */
            de: components["schemas"]["LocaleMap"] | null;
            /**
             * @description The English strings for this legend. Null when the legend carries no
             *     English translation, which is the case a client falls back from rather
             *     than renders.
             */
            en: components["schemas"]["LocaleMap"] | null;
            /**
             * @description The Spanish strings for this legend. Null when the legend carries no
             *     Spanish translation, which is the case a client falls back from rather
             *     than renders.
             */
            es: components["schemas"]["LocaleMap"] | null;
            /**
             * @description The French strings for this legend. Null when the legend carries no French
             *     translation, which is the case a client falls back from rather than
             *     renders.
             */
            fr: components["schemas"]["LocaleMap"] | null;
            /**
             * @description The Italian strings for this legend. Null when the legend carries no
             *     Italian translation, which is the case a client falls back from rather
             *     than renders.
             */
            it: components["schemas"]["LocaleMap"] | null;
            /**
             * @description The Japanese strings for this legend. Null when the legend carries no
             *     Japanese translation, which is the case a client falls back from rather
             *     than renders.
             */
            ja: components["schemas"]["LocaleMap"] | null;
            /**
             * @description The Chinese strings for this legend. Null when the legend carries no
             *     Chinese translation, which is the case a client falls back from rather
             *     than renders.
             */
            zh: components["schemas"]["LocaleMap"] | null;
        };
        /**
         * @description A map of locale keys (e.g. "name", "description") to nullable string values.
         * @example {
         *       "name": "Wind",
         *       "description": "Wind speed and direction 10 meters above ground."
         *     }
         */
        LocaleMap: {
            [key: string]: string | null;
        };
        /**
         * @description Measurement unit a legend's values are expressed in. Determines the unit
         *     suffix shown next to each legend step.
         * @example km/h
         * @enum {string}
         */
        UnitLegend: "km/h" | "degrees" | "m" | "cm" | "celsius" | "percent";
        /**
         * @description The built-in map layer catalog: the terrain base maps, the grouped overlay
         *     layers, and the two layers that render itineraries and zones. `itineraries`
         *     and `zones` are typed as overlays because that is what they are to a map: one
         *     tile source each, registered the same way. But they are singular and always
         *     present, so they sit beside the `overlays` groups rather than inside them.
         *
         *     `elevation` is the one entry that draws nothing. It is the height raster the
         *     terrains bake their relief from, and it is always present: the terrains and
         *     the raster they are shaded from are published together, so a catalog that
         *     offers a terrain offers the heights that terrain is drawn against.
         * @example {
         *       "elevation": {
         *         "id": "55763749-32b4-42d5-9f62-b6c51ef54d99",
         *         "tile_size": 512,
         *         "url": "https://tiles.mountaya.com/v1/elevation/tiles.json"
         *       },
         *       "terrains": [
         *         {
         *           "id": "cad23e29-49da-4009-9f99-63dbcd963dc0",
         *           "slug": "topo",
         *           "locales": {
         *             "de": null,
         *             "en": {
         *               "name": "Summer topo"
         *             },
         *             "es": null,
         *             "fr": {
         *               "name": "Topo été"
         *             },
         *             "it": null,
         *             "ja": null,
         *             "zh": null
         *           },
         *           "variants": {
         *             "light": {
         *               "style": {
         *                 "url": "https://tiles.mountaya.com/v1/terrains/topo/light/style"
         *               },
         *               "tiles": {
         *                 "url": "https://tiles.mountaya.com/v1/terrains/topo/light/tiles.json",
         *                 "size": 512
         *               }
         *             },
         *             "dark": {
         *               "style": {
         *                 "url": "https://tiles.mountaya.com/v1/terrains/topo/dark/style"
         *               },
         *               "tiles": {
         *                 "url": "https://tiles.mountaya.com/v1/terrains/topo/dark/tiles.json",
         *                 "size": 512
         *               }
         *             }
         *           }
         *         }
         *       ],
         *       "overlays": [
         *         {
         *           "id": "1b7e4d92-6c03-4f85-a2d7-9e0b5c8a3f14",
         *           "slug": "weather",
         *           "locales": {
         *             "de": null,
         *             "en": {
         *               "name": "Weather"
         *             },
         *             "es": null,
         *             "fr": {
         *               "name": "Météo"
         *             },
         *             "it": null,
         *             "ja": null,
         *             "zh": null
         *           },
         *           "children": [
         *             {
         *               "id": "5e1de8a6-7930-445a-8145-5301cf3c25f7",
         *               "slug": "wind",
         *               "content_type": "application/x-protobuf",
         *               "capabilities": {
         *                 "client": {
         *                   "timestamp": false
         *                 },
         *                 "server": {
         *                   "timestamp": true
         *                 }
         *               },
         *               "locales": {
         *                 "de": null,
         *                 "en": {
         *                   "name": "Wind"
         *                 },
         *                 "es": null,
         *                 "fr": {
         *                   "name": "Vent"
         *                 },
         *                 "it": null,
         *                 "ja": null,
         *                 "zh": null
         *               },
         *               "sources": [
         *                 {
         *                   "id": "5e1de8a6-7930-445a-8145-5301cf3c25f7",
         *                   "type": "vector",
         *                   "attribution": "<a href=\"https://www.meteoblue.com/\" target=\"_blank\">&copy; meteoblue</a>",
         *                   "tiles": [
         *                     "https://tiles.mountaya.com/v1/overlays/wind/{z}/{x}/{y}"
         *                   ],
         *                   "zoom_min": 7,
         *                   "zoom_max": 18,
         *                   "layers": [
         *                     {
         *                       "id": "overlay/b2618568-38a1-449b-8318-386b9b42cb4e",
         *                       "key": "wind",
         *                       "type": "fill",
         *                       "source": "5e1de8a6-7930-445a-8145-5301cf3c25f7",
         *                       "source_layer": "windLayer",
         *                       "zoom_min": 7,
         *                       "zoom_max": 18,
         *                       "layout": null,
         *                       "paint": {
         *                         "fill-color": "#5D8DBD",
         *                         "fill-opacity": 0.6
         *                       }
         *                     }
         *                   ]
         *                 }
         *               ]
         *             }
         *           ]
         *         }
         *       ],
         *       "itineraries": {
         *         "id": "2d8f4e6a-1b3c-4d5e-9f8a-7c6b5a4d3e2f",
         *         "slug": "itineraries",
         *         "content_type": "application/x-protobuf",
         *         "capabilities": {
         *           "client": {
         *             "timestamp": false
         *           },
         *           "server": {
         *             "timestamp": false
         *           }
         *         },
         *         "locales": {
         *           "de": null,
         *           "en": {
         *             "name": "Itineraries"
         *           },
         *           "es": null,
         *           "fr": {
         *             "name": "Itinéraires"
         *           },
         *           "it": null,
         *           "ja": null,
         *           "zh": null
         *         },
         *         "sources": [
         *           {
         *             "id": "9a1b2c3d-4e5f-4a6b-8c7d-0e1f2a3b4c5d",
         *             "type": "vector",
         *             "attribution": "<a href=\"https://mountaya.com/\" target=\"_blank\">&copy; Mountaya</a>",
         *             "tiles": [
         *               "https://tiles.mountaya.com/v1/itineraries/{z}/{x}/{y}"
         *             ],
         *             "zoom_min": 5,
         *             "zoom_max": 18,
         *             "layers": [
         *               {
         *                 "id": "itineraries/9a1b2c3d-4e5f-4a6b-8c7d-0e1f2a3b4c5d/lines",
         *                 "key": "",
         *                 "type": "line",
         *                 "source": "9a1b2c3d-4e5f-4a6b-8c7d-0e1f2a3b4c5d",
         *                 "source_layer": "itinerary_lines",
         *                 "zoom_min": 5,
         *                 "zoom_max": 18,
         *                 "layout": {
         *                   "line-cap": "round",
         *                   "line-join": "round"
         *                 },
         *                 "paint": {
         *                   "line-color": "#2f80ed",
         *                   "line-width": 3
         *                 }
         *               }
         *             ]
         *           }
         *         ]
         *       },
         *       "zones": {
         *         "id": "58e506ec-06dd-44ef-8924-5c90ee360fe2",
         *         "slug": "zones",
         *         "content_type": "application/x-protobuf",
         *         "capabilities": {
         *           "client": {
         *             "timestamp": false
         *           },
         *           "server": {
         *             "timestamp": true
         *           }
         *         },
         *         "locales": {
         *           "de": null,
         *           "en": {
         *             "name": "Zones"
         *           },
         *           "es": null,
         *           "fr": {
         *             "name": "Zones"
         *           },
         *           "it": null,
         *           "ja": null,
         *           "zh": null
         *         },
         *         "sources": [
         *           {
         *             "id": "fc79978a-0e9c-4491-a5e4-b0de35a8b508",
         *             "type": "vector",
         *             "attribution": "<a href=\"https://mountaya.com/\" target=\"_blank\">&copy; Mountaya</a>",
         *             "tiles": [
         *               "https://tiles.mountaya.com/v1/zones/{z}/{x}/{y}"
         *             ],
         *             "zoom_min": 5,
         *             "zoom_max": 18,
         *             "layers": [
         *               {
         *                 "id": "zones/fc79978a-0e9c-4491-a5e4-b0de35a8b508/fills",
         *                 "key": "",
         *                 "type": "fill",
         *                 "source": "fc79978a-0e9c-4491-a5e4-b0de35a8b508",
         *                 "source_layer": "fills",
         *                 "zoom_min": 5,
         *                 "zoom_max": 18,
         *                 "layout": null,
         *                 "paint": {
         *                   "fill-color": "#F03E3E",
         *                   "fill-opacity": 0.25
         *                 }
         *               }
         *             ]
         *           }
         *         ]
         *       }
         *     }
         */
        Layers: {
            /**
             * @description The height raster a renderer turns into three-dimensional relief. Every
             *     catalog carries one, so a client registers the terrain source
             *     unconditionally rather than branching on whether heights are available.
             */
            elevation: components["schemas"]["Elevation"];
            /**
             * @description The single layer that draws the itineraries this credential reaches, in
             *     the studio scope `organization_id` names when the catalog was asked for
             *     one, which its URL template then carries. It is typed as an overlay because that is what it is to a map, one tile source
             *     registered the same way, and it sits here rather than inside `overlays`
             *     because it is singular and always present: there is one of it, for every
             *     caller, and no group to file it under.
             */
            itineraries: components["schemas"]["Overlay"];
            /**
             * @description The overlay catalog, grouped. Each group holds the overlays a caller can
             *     add to a map. Under a publishable key or a share token the overlays a map
             *     draws are the ones the organization's overlay allowlist admits, and the
             *     Tile API holds every overlay tile to it. The Tile API's own catalog,
             *     `getTileLayers`, lists only those, dropping a group left with none; the
             *     Map Studio API's `getLayers` lists every overlay whatever the allowlist
             *     says. From Mountaya's web application both list every overlay, in the
             *     person's own space and in each organization they are a member of, while
             *     the Tile API draws in the studio scope `organization_id` names: the points
             *     of interest alone in the person's own space and in an organization that
             *     does not hold Map Studio, and every overlay in one that does.
             */
            overlays: components["schemas"]["CategoryOverlays"][];
            /** @description The terrain base maps a caller can draw itineraries and zones on. */
            terrains: components["schemas"]["Terrain"][];
            /**
             * @description The single layer that draws the zones this credential reaches, in the
             *     studio scope `organization_id` names when the catalog was asked for one,
             *     which its URL template then carries. Typed as an overlay and kept outside
             *     the `overlays` groups for the reason `itineraries` gives.
             */
            zones: components["schemas"]["Overlay"];
        };
        /**
         * @description A named group of overlay layers in the built-in layer catalog. The group is
         *     not itself renderable: `children` holds the overlays that can be added to a
         *     map, and `locales` carries the group's display name per language.
         * @example {
         *       "id": "3c8f1a25-6e07-4d93-b5a2-91f4c0d7e682",
         *       "slug": "weather",
         *       "locales": {
         *         "en": {
         *           "name": "Weather"
         *         },
         *         "fr": {
         *           "name": "Meteo"
         *         },
         *         "es": null,
         *         "it": null,
         *         "de": null,
         *         "zh": null,
         *         "ja": null
         *       },
         *       "children": [
         *         {
         *           "id": "5e1de8a6-7930-445a-8145-5301cf3c25f7",
         *           "slug": "wind",
         *           "content_type": "application/x-protobuf",
         *           "sources": [
         *             {
         *               "id": "0e9788ba-f680-4a74-8354-e7b7fe5ee061",
         *               "type": "vector",
         *               "attribution": "<a href=\"https://www.meteoblue.com/\" target=\"_blank\">&copy; meteoblue</a>",
         *               "tiles": [
         *                 "https://tiles.mountaya.com/v1/overlays/wind/{z}/{x}/{y}"
         *               ],
         *               "zoom_min": 7,
         *               "zoom_max": 18,
         *               "layers": [
         *                 {
         *                   "id": "overlay/b2618568-38a1-449b-8318-386b9b42cb4e",
         *                   "key": "wind",
         *                   "type": "fill",
         *                   "source": "0e9788ba-f680-4a74-8354-e7b7fe5ee061",
         *                   "source_layer": "windLayer",
         *                   "zoom_min": 7,
         *                   "zoom_max": 18,
         *                   "layout": null,
         *                   "paint": {
         *                     "fill-antialias": false
         *                   }
         *                 }
         *               ]
         *             }
         *           ],
         *           "capabilities": {
         *             "client": {
         *               "timestamp": false
         *             },
         *             "server": {
         *               "timestamp": true
         *             }
         *           },
         *           "locales": {
         *             "en": {
         *               "name": "Wind"
         *             },
         *             "fr": {
         *               "name": "Vent"
         *             },
         *             "es": null,
         *             "it": null,
         *             "de": null,
         *             "zh": null,
         *             "ja": null
         *           }
         *         }
         *       ]
         *     }
         */
        CategoryOverlays: {
            /**
             * @description The overlays in this group. These are the renderable entries; the group
             *     itself is not.
             */
            children: components["schemas"]["Overlay"][];
            /**
             * Format: uuid
             * @description Identifier of the overlay group.
             */
            id: string;
            /**
             * @description The category's display name per language. Render from here rather than
             *     from `slug`: the slug is a stable identifier and is not translated.
             */
            locales: components["schemas"]["Locales"];
            /**
             * @description Stable, URL-safe identifier of the overlay group. Unlike the display name
             *     in `locales`, it does not change between languages or releases. Lowercase
             *     letters, digits and single hyphens, the same shape every slug on this
             *     surface carries.
             */
            slug: string;
        };
        /**
         * @description The elevation raster a map bakes its relief from: a `raster-dem` source whose
         *     pixels encode height rather than colour.
         *
         *     It is not a layer a caller turns on. Nothing draws it, and a map that adds it
         *     as an ordinary source shows a garish false-colour image. It is consumed as the
         *     terrain source a renderer reads heights out of, which is what turns a flat base
         *     map into a three-dimensional one and what a hillshade or a slope reading is
         *     computed against.
         *
         *     Served through a TileJSON document rather than a tile template, because a
         *     renderer needs the encoding, bounds and zoom range before it can decode a
         *     single pixel.
         * @example {
         *       "id": "55763749-32b4-42d5-9f62-b6c51ef54d99",
         *       "tile_size": 512,
         *       "url": "https://tiles.mountaya.com/v1/elevation/tiles.json"
         *     }
         */
        Elevation: {
            /**
             * Format: uuid
             * @description Identifier of the elevation raster. It belongs to no terrain, so it has an
             *     identifier of its own, which stays the same across releases.
             */
            id: string;
            /**
             * @description The tile size to declare when this source is added to a map. Only one
             *     value is served, and declaring a different one offsets every zoom level.
             */
            tile_size: components["schemas"]["ElevationTileSize"];
            /**
             * Format: uri
             * @description URL of the TileJSON document describing the elevation source, ready to
             *     hand to a map renderer unmodified. It is the Tile API's
             *     `getElevationTileJson`, whose tile template is the Tile API's
             *     `getElevationTile`, so the heights are drawn under the credential a map
             *     sends there, and no URL carries a credential of Mountaya's. Uncapped,
             *     unlike a URL a caller supplies: Mountaya issues this one, so there is no
             *     untrusted input for a ceiling to bound.
             */
            url: string;
        };
        /**
         * Format: int32
         * @description Edge length in pixels of one elevation raster tile. Only 512 is served, and a
         *     client that assumed 256 would request four times as many tiles for the same
         *     ground and read every height off by a zoom level.
         * @example 512
         * @enum {integer}
         */
        ElevationTileSize: 512;
        /**
         * @description A built-in overlay layer drawn on top of a terrain base map, such as slope
         *     steepness or snow depth. Carries everything needed to add it to a map: the
         *     tile sources to register and which side of the wire handles each optional
         *     capability.
         * @example {
         *       "id": "5e1de8a6-7930-445a-8145-5301cf3c25f7",
         *       "slug": "wind",
         *       "content_type": "application/x-protobuf",
         *       "capabilities": {
         *         "client": {
         *           "timestamp": false
         *         },
         *         "server": {
         *           "timestamp": true
         *         }
         *       },
         *       "locales": {
         *         "de": null,
         *         "en": {
         *           "name": "Wind"
         *         },
         *         "es": null,
         *         "fr": {
         *           "name": "Vent"
         *         },
         *         "it": null,
         *         "ja": null,
         *         "zh": null
         *       },
         *       "sources": [
         *         {
         *           "id": "5e1de8a6-7930-445a-8145-5301cf3c25f7",
         *           "type": "vector",
         *           "attribution": "<a href=\"https://www.meteoblue.com/\" target=\"_blank\">&copy; meteoblue</a>",
         *           "tiles": [
         *             "https://tiles.mountaya.com/v1/overlays/wind/{z}/{x}/{y}"
         *           ],
         *           "zoom_min": 7,
         *           "zoom_max": 18,
         *           "layers": [
         *             {
         *               "id": "overlay/b2618568-38a1-449b-8318-386b9b42cb4e",
         *               "key": "wind",
         *               "type": "fill",
         *               "source": "5e1de8a6-7930-445a-8145-5301cf3c25f7",
         *               "source_layer": "windLayer",
         *               "zoom_min": 7,
         *               "zoom_max": 18,
         *               "layout": null,
         *               "paint": {
         *                 "fill-color": "#5D8DBD",
         *                 "fill-opacity": 0.6
         *               }
         *             }
         *           ]
         *         }
         *       ]
         *     }
         */
        Overlay: {
            /**
             * @description Which of this overlay's options each side of the wire resolves, so read
             *     this before building the control. Where `server.timestamp` is true, a
             *     tile's `timestamp` selects the instant it depicts. Where it is false, the
             *     instant sent is ignored, and any change over time is the client's to draw
             *     from what it already holds. Two settings are refused. A `timestamp` that
             *     is not an RFC 3339 instant, or that lies more than three days before or
             *     six days after the request, is a `400` on every overlay tile, whether or
             *     not the overlay has a time dimension. Where `server.timestamp` is true, an
             *     instant more than 15 minutes from the current one is a `403` unless the
             *     organization's `with_overlays_control` safety rule allows it, a
             *     share-token request included.
             */
            capabilities: components["schemas"]["OverlayCapabilities"];
            /**
             * @description What the overlay's tiles carry, which decides how they are drawn: a raster
             *     overlay is an image layer, a vector one is styled by the layers its
             *     specification declares. For a raster overlay it names the format of the
             *     tiles within its source's zoom range; a tile asked for deeper than that
             *     is cut from its ancestor and is always PNG, so read each tile's
             *     `Content-Type` header rather than this.
             */
            content_type: components["schemas"]["OverlayContentType"];
            /**
             * Format: uuid
             * @description Identifier of the overlay. `slug` is the value the Tile API takes; this is
             *     the one the catalog keys on.
             */
            id: string;
            /**
             * @description The overlay's display name and blurb per language. A language absent here
             *     is null rather than missing, which is the case to fall back from.
             */
            locales: components["schemas"]["Locales"];
            /**
             * @description Stable, URL-safe identifier of the overlay, and the value the Tile API
             *     takes in `/v1/overlays/{overlay}/...`. Lowercase letters, digits and
             *     single hyphens, so it is safe in a path segment without escaping. The
             *     shape is declared here and on that path parameter identically, because a
             *     value this read hands a client is a value that client sends straight back.
             */
            slug: string;
            /**
             * @description Tile sources to register with the map renderer before this overlay can be
             *     drawn.
             */
            sources: components["schemas"]["TileSource"][];
        };
        /**
         * @description Where each of an overlay's optional capabilities is handled. The two sides are
         *     declared separately because they are independent: the same capability can be
         *     answered in the tile, answered by the client, answered by both, or answered by
         *     neither.
         * @example {
         *       "client": {
         *         "timestamp": false
         *       },
         *       "server": {
         *         "timestamp": true
         *       }
         *     }
         */
        OverlayCapabilities: {
            /**
             * @description Which of the optional behaviours the CLIENT is expected to provide for
             *     this overlay, such as restyling data it already holds when the moment
             *     changes.
             */
            client: components["schemas"]["OverlaySupportedCapabilities"];
            /**
             * @description Which of the optional behaviours the SERVER provides for this overlay,
             *     such as serving the tile for a requested instant.
             */
            server: components["schemas"]["OverlaySupportedCapabilities"];
        };
        /**
         * @description MIME type of overlay tile content.
         * @example image/png
         * @enum {string}
         */
        OverlayContentType: "image/png" | "application/x-protobuf" | "image/webp";
        /**
         * @description The optional overlay behaviours one side of the wire supports. `timestamp`
         *     means that side resolves the moment the overlay depicts: server-side by
         *     serving the tile for a requested instant, client-side by restyling data it
         *     already holds. False on both sides means the overlay has no time dimension.
         * @example {
         *       "timestamp": true
         *     }
         */
        OverlaySupportedCapabilities: {
            /** @description Whether this side of the wire resolves the moment the overlay depicts. */
            timestamp: boolean;
        };
        /**
         * @description A built-in terrain: the base map itineraries and zones are drawn on, such as
         *     the summer topographic map or satellite imagery. `variants` carries its light
         *     and dark renditions, `locales` its display name per language.
         * @example {
         *       "id": "cad23e29-49da-4009-9f99-63dbcd963dc0",
         *       "slug": "topo",
         *       "locales": {
         *         "de": null,
         *         "en": {
         *           "name": "Summer topo"
         *         },
         *         "es": null,
         *         "fr": {
         *           "name": "Topo été"
         *         },
         *         "it": null,
         *         "ja": null,
         *         "zh": null
         *       },
         *       "variants": {
         *         "light": {
         *           "style": {
         *             "url": "https://tiles.mountaya.com/v1/terrains/topo/light/style"
         *           },
         *           "tiles": {
         *             "url": "https://tiles.mountaya.com/v1/terrains/topo/light/tiles.json",
         *             "size": 512
         *           }
         *         },
         *         "dark": {
         *           "style": {
         *             "url": "https://tiles.mountaya.com/v1/terrains/topo/dark/style"
         *           },
         *           "tiles": {
         *             "url": "https://tiles.mountaya.com/v1/terrains/topo/dark/tiles.json",
         *             "size": 512
         *           }
         *         }
         *       }
         *     }
         */
        Terrain: {
            /**
             * Format: uuid
             * @description Identifier of the terrain. `slug` is the value a person reads; this is the
             *     one the catalog keys on.
             */
            id: string;
            /**
             * @description The terrain's display name per language. Render from here rather than from
             *     `slug`: the slug is a stable identifier and is not translated.
             */
            locales: components["schemas"]["Locales"];
            /**
             * @description Stable, URL-safe identifier of the terrain. Unlike the display name in
             *     `locales`, it does not change between languages or releases. Lowercase
             *     letters, digits and single hyphens, the same shape every slug on this
             *     surface carries.
             */
            slug: string;
            /**
             * @description The light and dark renditions of this terrain. Both are always present, so
             *     a client follows the user's color scheme without fetching the catalog
             *     again.
             */
            variants: components["schemas"]["TerrainVariants"];
        };
        /**
         * Format: int32
         * @description Edge length in pixels of one terrain raster tile. Only 512 is served: the
         *     terrain sources are published as 512px tiles, and a client that assumed 256
         *     would request four times as many tiles for the same ground.
         * @example 512
         * @enum {integer}
         */
        TerrainTileSize: 512;
        /**
         * @description One rendition of a terrain, offered in both consumable forms. `style` is a
         *     complete map style document, for a client that renders the terrain as-is;
         *     `tiles` is the tile source alone, described by a TileJSON document, for a
         *     client composing its own style. The two describe the same map, so consume
         *     one, not both.
         * @example {
         *       "style": {
         *         "url": "https://tiles.mountaya.com/v1/terrains/topo/light/style"
         *       },
         *       "tiles": {
         *         "size": 512,
         *         "url": "https://tiles.mountaya.com/v1/terrains/topo/light/tiles.json"
         *       }
         *     }
         */
        TerrainVariantConfig: {
            /**
             * @description This rendition as a complete map style document, for a client that renders
             *     the terrain as it is given.
             */
            style: components["schemas"]["TerrainVariantAsStyle"];
            /**
             * @description This rendition as a tile source alone, described by a TileJSON document,
             *     for a client composing a style of its own.
             */
            tiles: components["schemas"]["TerrainVariantAsTiles"];
        };
        /**
         * @description A terrain rendition as a complete map style document, referenced by URL and
         *     ready to hand to a map renderer unmodified. The URL is the Tile API's
         *     `getTerrainStyle`, and every address the style holds is the Tile API's as
         *     well, so a map draws the whole base map under the credential it sends there,
         *     and no URL carries a credential of Mountaya's.
         * @example {
         *       "url": "https://tiles.mountaya.com/v1/terrains/topo/light/style"
         *     }
         */
        TerrainVariantAsStyle: {
            /**
             * Format: uri
             * @description URL of the style document, ready to hand to a map renderer unmodified.
             *     Uncapped, unlike a URL a caller supplies: Mountaya issues this one, so
             *     there is no untrusted input for a ceiling to bound.
             */
            url: string;
        };
        /**
         * @description A terrain rendition as a tile source alone, referenced by the URL of its
         *     TileJSON document, together with the tile size to declare when the source is
         *     added to a map. Declaring a different size offsets every zoom level.
         * @example {
         *       "size": 512,
         *       "url": "https://tiles.mountaya.com/v1/terrains/topo/light/tiles.json"
         *     }
         */
        TerrainVariantAsTiles: {
            /**
             * @description The tile size to declare when this source is added to a map. Only one
             *     value is served, and declaring a different one offsets every zoom level.
             */
            size: components["schemas"]["TerrainTileSize"];
            /**
             * Format: uri
             * @description URL of the TileJSON document describing this rendition's tiles: where
             *     they are fetched from, their zoom range and their attribution. It is the
             *     Tile API's `getTerrainTileJson`, whose tile template is the Tile API's
             *     `getTerrainTile`, so the tiles are drawn under the credential a map
             *     sends there, and no URL carries a credential of Mountaya's. It is a
             *     resolvable address rather than a tile template, so register it as the
             *     source's `url` rather than among its `tiles`, and hand it to the map
             *     renderer unmodified. Uncapped, unlike a URL a caller supplies: Mountaya
             *     issues this one, so there is no untrusted input for a ceiling to bound.
             */
            url: string;
        };
        /**
         * @description The light and dark renditions of a terrain. Both are always present, so a
         *     client can follow the user's color scheme without refetching the catalog.
         * @example {
         *       "light": {
         *         "style": {
         *           "url": "https://tiles.mountaya.com/v1/terrains/topo/light/style"
         *         },
         *         "tiles": {
         *           "size": 512,
         *           "url": "https://tiles.mountaya.com/v1/terrains/topo/light/tiles.json"
         *         }
         *       },
         *       "dark": {
         *         "style": {
         *           "url": "https://tiles.mountaya.com/v1/terrains/topo/dark/style"
         *         },
         *         "tiles": {
         *           "size": 512,
         *           "url": "https://tiles.mountaya.com/v1/terrains/topo/dark/tiles.json"
         *         }
         *       }
         *     }
         */
        TerrainVariants: {
            /** @description The rendition to draw under a dark color scheme. */
            dark: components["schemas"]["TerrainVariantConfig"];
            /** @description The rendition to draw under a light color scheme. */
            light: components["schemas"]["TerrainVariantConfig"];
        };
        /**
         * @description Visual style variant for terrain map tiles.
         * @example light
         * @enum {string}
         */
        TerrainVariant: "light" | "dark";
        /**
         * @description A terrain rendition as a map style document, in the MapLibre Style
         *     Specification (https://maplibre.org/maplibre-style-spec/), ready to hand to
         *     a map renderer unmodified. It is the base-map provider's own style with every
         *     address rewritten to point at this API: each source that fetches tiles
         *     carries its `tiles` template on `getTerrainSourceTile` rather than a `url` of
         *     its own (a source naming no address, such as an attribution-only one, is left
         *     as the provider wrote it), `sprite` names `getTerrainSprite`, and `glyphs`
         *     names `getTerrainGlyph`, each under the same terrain and rendition as the style. So
         *     a renderer that loads it reaches the base map through this API alone, under
         *     the credential it sends here, and no address in it carries a credential of
         *     Mountaya's.
         *
         *     The document is the provider's format rather than this contract's, so its
         *     members are not declared here, and a member the style specification adds
         *     reaches a client unchanged.
         * @example {
         *       "version": 8,
         *       "name": "Summer topo",
         *       "sources": {
         *         "topo-planet": {
         *           "type": "vector",
         *           "tiles": [
         *             "https://tiles.mountaya.com/v1/terrains/topo/light/sources/topo-planet/{z}/{x}/{y}"
         *           ],
         *           "minzoom": 0,
         *           "maxzoom": 14,
         *           "attribution": "<a href=\"https://www.openstreetmap.org/copyright\" target=\"_blank\">&copy; OpenStreetMap contributors</a>"
         *         }
         *       },
         *       "sprite": "https://tiles.mountaya.com/v1/terrains/topo/light/sprites/sprite",
         *       "glyphs": "https://tiles.mountaya.com/v1/terrains/topo/light/glyphs/{fontstack}/{range}.pbf",
         *       "layers": [
         *         {
         *           "id": "background",
         *           "type": "background",
         *           "paint": {
         *             "background-color": "#f8f4f0"
         *           }
         *         }
         *       ]
         *     }
         */
        TerrainStyle: {
            [key: string]: unknown;
        };
        /**
         * @description The index of a terrain's sprite sheet, in the sprite format of the MapLibre
         *     Style Specification: one entry per icon, keyed by the icon's name, giving
         *     where the icon sits on the sheet `getTerrainSprite` serves beside it as a
         *     PNG. A map renderer reads it on its own; a client never needs to.
         * @example {
         *       "mountain_peak": {
         *         "x": 0,
         *         "y": 0,
         *         "width": 15,
         *         "height": 15,
         *         "pixelRatio": 1
         *       }
         *     }
         */
        TerrainSpriteIndex: {
            [key: string]: unknown;
        };
        /**
         * @description A tile source described by a TileJSON document
         *     (https://github.com/mapbox/tilejson-spec), ready to hand to a map renderer
         *     unmodified: where its tiles are fetched from, its zoom range, its bounds and
         *     its attribution. Its `tiles` templates point at this API, so a renderer that
         *     registers the source reaches its tiles through this API alone, under the
         *     credential it sends here, and no address in it carries a credential of
         *     Mountaya's.
         *
         *     The document is the TileJSON format rather than this contract's, so its
         *     members are not declared here, and a member that format adds reaches a
         *     client unchanged. It declares its own version in its `tilejson` member: the
         *     version the base-map provider's document carries, which Mountaya does not
         *     set. The elevation source's document also carries the `encoding` its pixels
         *     are decoded with.
         * @example {
         *       "tilejson": "2.0.0",
         *       "tiles": [
         *         "https://tiles.mountaya.com/v1/terrains/topo/light/{z}/{x}/{y}"
         *       ],
         *       "minzoom": 0,
         *       "maxzoom": 22,
         *       "bounds": [
         *         -180,
         *         -85.0511,
         *         180,
         *         85.0511
         *       ],
         *       "attribution": "<a href=\"https://www.openstreetmap.org/copyright\" target=\"_blank\">&copy; OpenStreetMap contributors</a>"
         *     }
         */
        TileJson: {
            [key: string]: unknown;
        };
        /**
         * @description The `extensions` map every 2xx response carries. Mirrors the GraphQL-spec response extensions: response-scoped metadata that is not part of the payload.
         * @example {
         *       "extensions": {
         *         "metadata": {
         *           "trace_id": "4bf92f3577b34da6a3ce929d0e0e4736"
         *         }
         *       }
         *     }
         */
        SuccessExtensions: {
            /**
             * @description Top-level extensions map for 2xx responses. Mirrors the GraphQL-spec
             *     response extensions: a free-form map for response-scoped metadata.
             */
            extensions?: ({
                /** @description Response-scoped metadata. Its shape is per-operation: the operation that emits it names the schema, and an operation that documents none never emits this field. */
                metadata?: {
                    [key: string]: unknown;
                } | undefined;
            } & {
                [key: string]: unknown;
            }) | undefined;
        };
        /**
         * @description One failure. `message` is for a person, `extensions.code` is for a program, and `path` (when present) names the field of the request this entry is about.
         * @example {
         *       "message": "Name must be at most 30 characters.",
         *       "path": [
         *         "request",
         *         "body",
         *         "name"
         *       ],
         *       "extensions": {
         *         "code": "VALIDATION_FAILED"
         *       }
         *     }
         */
        Error: {
            /**
             * @description Human-readable description of this failure, localized by the `Accept-Language` header. Written for a person; branch on `extensions.code` instead of matching on this text, which is free to change and differs by language.
             * @example Must be a valid email address
             */
            message: string;
            /**
             * @description Which field of the request this entry is about, as a path from the root of the request. The first segments say where the field came from: `["request", "body", …]` for a body field, `["request", "params", …]` for a path parameter, `["request", "query", …]` for a query parameter, `["request", "headers", …]` for a header and `["request", "cookies", …]` for a cookie; a bare `["request"]` names the request as a whole. Absent on entries that are not about a particular field.
             * @example [
             *       "request",
             *       "body",
             *       "email"
             *     ]
             */
            path?: (string | number)[] | undefined;
            /** @description Machine-readable detail for this entry. Always carries `code`, drawn from the closed vocabulary listed in this document's introduction, which is what a client should branch on. */
            extensions: {
                /**
                 * @description Machine-readable error code identifying the failure category.
                 * @example VALIDATION_FAILED
                 * @enum {string}
                 */
                code: "BAD_REQUEST" | "VALIDATION_FAILED" | "UNAUTHORIZED" | "PAYMENT_REQUIRED" | "FORBIDDEN" | "NOT_FOUND" | "METHOD_NOT_ALLOWED" | "TOO_MANY_REQUESTS" | "INTERNAL_ERROR" | "GATEWAY_TIMEOUT";
            };
        };
        /**
         * @description The failure envelope, used by every non-2xx response on this surface. Carries one entry per failed validation rather than one per request, so a request with three rejected parameters answers with three entries.
         * @example {
         *       "errors": [
         *         {
         *           "message": "Name must be at most 30 characters.",
         *           "path": [
         *             "request",
         *             "body",
         *             "name"
         *           ],
         *           "extensions": {
         *             "code": "VALIDATION_FAILED"
         *           }
         *         },
         *         {
         *           "message": "Itinerary not found.",
         *           "extensions": {
         *             "code": "NOT_FOUND"
         *           }
         *         }
         *       ]
         *     }
         */
        Errors: {
            /** @description Every failure this request produced, in the order they were found. One entry per failed validation rather than one per request, so a body with three rejected fields answers with three entries. Never empty on a failure. */
            errors: [
                components["schemas"]["Error"],
                ...components["schemas"]["Error"][]
            ];
            /**
             * @description Top-level extensions map for 4xx and 5xx responses. Mirrors the
             *     GraphQL-spec response extensions: a free-form map for
             *     response-scoped metadata. Present only when the operation documents it.
             */
            extensions?: ({
                /** @description Response-scoped metadata. Its shape is per-operation: the operation that emits it names the schema, and an operation that documents none never emits this field. */
                metadata?: {
                    [key: string]: unknown;
                } | undefined;
            } & {
                [key: string]: unknown;
            }) | undefined;
        };
    };
    responses: {
        /** @description Bad Request */
        BadRequest: {
            headers: {
                "X-Request-Id": components["headers"]["XRequestId"];
                [name: string]: unknown;
            };
            content: {
                "application/json": components["schemas"]["BadRequestResponse"];
            };
        };
        /** @description Unauthorized */
        Unauthorized: {
            headers: {
                "X-Request-Id": components["headers"]["XRequestId"];
                "WWW-Authenticate": components["headers"]["WWWAuthenticate"];
                [name: string]: unknown;
            };
            content: {
                "application/json": components["schemas"]["UnauthorizedResponse"];
            };
        };
        /**
         * @description A bound the request's surface is held to is spent: for the organization's
         *     own clients and its hosted embed, the organization's per-minute limit or its
         *     monthly allowance, or, under a key sent without a session token or with one
         *     minted without `user_id`, the bound on the client's IP address, an IPv6
         *     address counted by its `/64` prefix; for an Embedded Studio, the bound of the
         *     member its session names, or of its client IP address for a session minted
         *     without `user_id`, or its organization's; for a share link, the bound on the
         *     client's IP address or the bound of the organization that owns the link; for
         *     Mountaya's web application, the 6,000 a minute of the person signed in to it,
         *     which carries no rate-limit fields. Or the client's IP address has had 60
         *     unknown share tokens refused within the minute, or 60 unknown publishable
         *     keys, a key refused again within seconds counted once, and the token or the
         *     key it sends was not resolved moments earlier. Every one carries
         *     `Retry-After`: for a per-minute bound, the seconds left in the minute; for a
         *     spent monthly allowance, the whole seconds until the organization's next
         *     billing period begins, until which every request of the organization's own
         *     clients and of its hosted embed, specifications included, is refused; for a
         *     share token or a publishable key refused because its address had 60 unknown
         *     ones refused, the seconds left in that minute. A share token or a publishable
         *     key resolved moments earlier is never refused that last way.
         *     `RateLimit-Policy` and `RateLimit` say which bound was spent, except on the
         *     refusal of an unknown share token or of an unknown publishable key, which no
         *     bound of the organization's counts: that answer carries no `RateLimit-Policy`
         *     or `RateLimit` field.
         */
        TooManyRequests: {
            headers: {
                "Retry-After": components["headers"]["RetryAfter"];
                "RateLimit-Policy": components["headers"]["RateLimitPolicy"];
                RateLimit: components["headers"]["RateLimit"];
                "X-Request-Id": components["headers"]["XRequestId"];
                [name: string]: unknown;
            };
            content: {
                "application/json": components["schemas"]["TooManyRequestsResponse"];
            };
        };
        /** @description Internal Server Error */
        InternalError: {
            headers: {
                "X-Request-Id": components["headers"]["XRequestId"];
                [name: string]: unknown;
            };
            content: {
                "application/json": components["schemas"]["InternalErrorResponse"];
            };
        };
        /** @description Gateway Timeout */
        GatewayTimeout: {
            headers: {
                "X-Request-Id": components["headers"]["XRequestId"];
                [name: string]: unknown;
            };
            content: {
                "application/json": components["schemas"]["GatewayTimeoutResponse"];
            };
        };
    };
    parameters: {
        /**
         * @description Identifier of the itinerary the operation acts on. An itinerary this
         *     credential does not reach is a 404 rather than a 403, and so is one that does
         *     not exist, so the parameter cannot be used to learn which itinerary ids exist.
         * @example 9c2a7f60-1d4b-4e83-a5c7-6f0b8e91d245
         */
        ItineraryIdPath: string;
        /**
         * @description Zoom level. Higher values show more detail over a smaller area. On a
         *     publishable-key request for anything but the base map (a terrain's tiles,
         *     the tiles of the sources its style draws and the elevation raster's), the
         *     organization's zoom-bounds safety rule narrows the accepted range, and a `z`
         *     outside it is a 400 naming `z`, so a structurally valid value can still be
         *     refused. Each layer's `zoom_min` and `zoom_max` in the specification say
         *     where a map should ask for tiles; they are not a refusal. A specification served to a publishable key reports them
         *     already narrowed to that rule, so a map that follows it asks only for a `z`
         *     the rule accepts.
         * @example 12
         */
        ZPath: number;
        /**
         * @description Tile column index at the given zoom level, from 0 to 2^z - 1 inclusive.
         *     An index at or past 2^z addresses no tile and is a `400` naming `x`,
         *     as a negative or non-integer one is, so an index computed wrongly is
         *     refused before anything is drawn or fetched for it.
         * @example 2126
         */
        XPath: number;
        /**
         * @description Tile row index at the given zoom level, from 0 to 2^z - 1 inclusive.
         *     An index at or past 2^z addresses no tile and is a `400` naming `y`,
         *     as a negative or non-integer one is, so an index computed wrongly is
         *     refused before anything is drawn or fetched for it.
         * @example 1458
         */
        YPath: number;
        /**
         * @description Reads the published snapshot rather than the draft. `published` is the only
         *     accepted value: there is deliberately no `draft` spelling, because the param
         *     only ever narrows what the caller is served. An unrecognized value is rejected
         *     with a validation error rather than silently ignored. A read of one itinerary,
         *     or of one zone, refuses it with `403` when it is personal, owned by no
         *     organization, to the person whose it is: the published surface is what a
         *     video and an embed are made of, and a personal itinerary or zone makes
         *     neither. Every other caller reads a personal itinerary or zone as published,
         *     and since one is never published it is answered as one that does not exist.
         * @example published
         */
        SurfaceQuery: components["schemas"]["ReadSurface"];
        /**
         * @description Identifier of the collection the operation acts on. A collection this
         *     credential does not reach is a 404 rather than a 403, and so is one that does
         *     not exist, so the parameter cannot be used to learn which collection ids
         *     exist.
         * @example 3f1b9c42-8a6e-4d55-9f1a-2c7e5b0d4a13
         */
        CollectionIdPath: string;
        /**
         * @description Overlay slug, such as `wind` or `snowdepth`. It is the `slug` this API's
         *     `getTileLayers`, and the Map Studio API's `getLayers`, report for each
         *     overlay, and it carries that field's shape
         *     exactly: lowercase letters, digits and single hyphens. Which overlays a
         *     publishable key or a share token may draw is set by the organization's
         *     overlay allowlist safety rule, and an overlay outside it answers 403 rather
         *     than 404. The allowlist starts empty on a new organization, which admits no
         *     overlay, so every slug answers 403 under a key until the allowlist names
         *     slugs or `*`, which Mountaya sets as the organization's agreement states.
         *     From Mountaya's web application the studio scope `organization_id` names
         *     decides instead, and an overlay outside it answers 403 as well. Read the
         *     matching specification endpoint for the ones it serves.
         * @example wind
         */
        OverlayPath: string;
        /**
         * @description Terrain slug, such as `topo` or `winter`. It is the `slug` this API's
         *     `getTileLayers`, and the Map Studio API's `getLayers`, report for each
         *     terrain, and it carries that field's shape exactly: lowercase letters,
         *     digits and single hyphens. A slug the catalog does not list is a `404`.
         *     Every terrain the catalog lists is served to every credential this API
         *     takes: a base map carries no organization's data, so no safety rule
         *     narrows which terrain is drawn.
         * @example topo
         */
        TerrainPath: string;
        /**
         * @description The rendition of the terrain: `light` for a light color scheme, `dark` for a
         *     dark one. Every terrain the catalog lists publishes both.
         * @example light
         */
        TerrainVariantPath: components["schemas"]["TerrainVariant"];
        /**
         * @description The sprite file a map renderer asks for: `sprite.json` and `sprite.png`, the
         *     index and the sheet of the terrain's icons, or `sprite@2x.json` and
         *     `sprite@2x.png`, the same at twice the pixel density. A renderer derives all
         *     four from the `sprite` URL of the terrain's style, so read them from there
         *     rather than writing them. Any other name is a `400` naming `sprite_file`.
         * @example sprite@2x.png
         */
        TerrainSpriteFilePath: string;
        /**
         * @description The identifier of one of the tile sources the rendition's style draws from,
         *     as the `tiles` URL template of that source in the style names it. The set
         *     follows the terrains and changes with them, so read it from the style
         *     rather than writing it. An identifier the rendition's style does not name is
         *     a `404`, even when another terrain's style names it.
         * @example topo-planet
         */
        TerrainSourcePath: string;
        /**
         * @description The font stack a style's text layer names under `text-font`, its fonts
         *     joined by commas, as a map renderer puts it in the `glyphs` URL template of
         *     the terrain's style. A rendition publishes a stack when each of its fonts is
         *     one the rendition's style names under `text-font`, or one of the fonts a map
         *     renderer asks for a text layer that names none (`Open Sans Regular` and
         *     `Arial Unicode MS Regular`). A stack naming any other font is a `404`, even
         *     when another terrain's style names it.
         * @example Noto Sans Regular,Noto Sans Bold
         */
        GlyphFontstackPath: string;
        /**
         * @description The block of 256 Unicode code points the glyphs are asked for, as a map
         *     renderer writes it into the `glyphs` URL template: its first and last code
         *     points joined by a hyphen, with the `.pbf` extension, such as `0-255.pbf`
         *     or `256-511.pbf`. A block that does not start at a multiple of 256 and end
         *     255 later, or one past `65280-65535.pbf`, is a `400` naming `glyph_range`.
         * @example 0-255.pbf
         */
        GlyphRangePath: string;
        /**
         * @description The studio scope the map draws in, named by the organization's identifier. A
         *     value that is not a UUID in its canonical form, or the nil UUID, is a `400`
         *     naming `organization_id`.
         *
         *     Under a publishable key or a share token it may name only the credential's
         *     own organization: any other identifier is a `403`, whether or not it exists.
         *     It changes nothing but being echoed, so a request sending it is answered as
         *     one that omits it, and every URL template an answer returns under
         *     `sources[].tiles` for a layer that takes it carries the same
         *     `organization_id`.
         *
         *     A request from Mountaya's web application, which carries the person's own
         *     session rather than a key or a share token, uses it to choose the scope it
         *     draws in. Omitted, the scope is the person's own space, which has no
         *     identifier of its own to send. Naming an organization the person is a member
         *     of makes that organization the scope. Any other identifier, an organization
         *     the person is not a member of or one that does not exist, is a `404`, so the
         *     parameter cannot be used to learn which organizations exist.
         *
         *     What a scope draws depends on the layer. The overlays served under a key or a
         *     share token are the ones the organization's overlay allowlist admits. From
         *     Mountaya's web application, the person's own space draws the points of
         *     interest alone, and an organization draws every overlay when it holds Map
         *     Studio and the points of interest alone when it does not, an overlay outside
         *     the scope being a `403`. The itinerary and zone tiles draw what the scope
         *     holds: in the person's own space, their own itineraries and zones, which
         *     belong to no organization, and in an organization, its itineraries and zones,
         *     never those of another space the person belongs to.
         * @example d5a83e17-92c6-4b0f-a7d3-1e6482f9c05b
         */
        OrganizationIdQuery: string;
        /**
         * @description The languages the caller reads, as an HTTP language preference list. It
         *     selects the language of each error `message`, and of the names a read
         *     localizes, from the languages Mountaya translates into; a language it does
         *     not translate into, or no header at all, is answered in English. It never
         *     changes a shape, an identifier or a code, so a client branches on
         *     `extensions.code` whatever it asks for. An SDK sets it once for the client
         *     rather than taking it on each call.
         * @example fr-CH, fr;q=0.9, en;q=0.8
         */
        AcceptLanguageHeader: string;
    };
    requestBodies: never;
    headers: {
        /**
         * @description The identifier of this request, 32 lowercase hexadecimal characters, on
         *     every answer: a success, a refusal, a redirect and the opening of a stream
         *     alike. Mountaya chooses it; a value a request sends, in this header or in a
         *     trace context, is never echoed back as it. Quote it when reporting a
         *     problem, which is what lets one request be found among the rest.
         * @example 4bf92f3577b34da6a3ce929d0e0e4736
         */
        XRequestId: string;
        /**
         * @description The challenge HTTP asks a `401` to carry, naming the credential to send:
         *     `ApiKey realm="mountaya"` for a request made with a publishable key or with
         *     no credential at all, `ShareToken realm="mountaya"` for one made with a
         *     share token, and `Bearer realm="mountaya"` for one that carries neither but
         *     sends an `Authorization: Bearer` header, which is read as the session of
         *     Mountaya's web application whatever token it carries, or is made signed in
         *     to that application. It is the same whatever the credential lacked, so it
         *     says what to send and never why the one sent was refused. A client need not
         *     parse it.
         * @example ApiKey realm="mountaya"
         */
        WWWAuthenticate: string;
        /**
         * @description The methods the path does take, comma separated, as HTTP asks a `405` to
         *     carry. A path that takes `GET` always takes `HEAD` as well, and every path
         *     answers a CORS preflight.
         * @example GET, HEAD, OPTIONS
         */
        Allow: string;
        /**
         * @description The whole seconds until the refusal lifts, rounded up, so it is at least 1.
         *     For a per-minute limit it counts to the end of the minute the request was
         *     counted in, so it is at most 60; for a daily bound, such as the
         *     organizations one user creates or the invitations one organization sends,
         *     to the next day in UTC, so it is at most 86400; for a spent monthly
         *     allowance, to the start of the organization's next billing period, the
         *     first day after the days its Data API subscription's current invoice
         *     bills, the next occurrence of the day of the month its agreement names, or
         *     else the first day of the next calendar month, each at midnight in UTC.
         *     Send the request again once it has passed, with a little jitter of your
         *     own; a request sent before then is refused again and counts toward the
         *     same window.
         * @example 17
         */
        RetryAfter: number;
        /**
         * @description The limits this request was counted against, as an HTTP structured-field
         *     list: one entry per limit. A request of the organization's own clients,
         *     and on the Tile API one of its hosted embed, is counted against
         *     `"minute"`, the per-minute limit, and `"month"`, the monthly allowance,
         *     which is listed unless the organization's agreement leaves it unlimited and
         *     whose window is the organization's current billing period, 28 to 31 days, and, on
         *     the Tile API alone, `"address"`, the per-minute bound of one client IP
         *     address, which a request under a key sent without a session token, or with
         *     one minted without `user_id`, is held to. A request of a surface that is
         *     never counted is held to bounds of its own instead: on both APIs, a session
         *     token minted for `studio-embedded` is counted against `"member"`, the bound
         *     of the member it names, or `"address"` for a token minted without
         *     `user_id`, and `"studio-embedded"`, the bound every such token of the
         *     organization's keys shares; on the Tile API, a share token is counted
         *     against `"address"` and `"share"`, the bound every share link of the
         *     organization that owns it shares. Each entry carries `q`, the quota, and
         *     `w`, the window in seconds. Sent on every answer the limits weighed under a
         *     key or a share token, a refusal made after them included; absent on a
         *     refusal made before them, on a request from Mountaya's web application,
         *     whose bound sends no rate-limit fields, and on an answer a shared cache may
         *     store, which is the same for everyone, so the fields would show one
         *     organization's figures to every reader; a copy a shared cache serves never
         *     reaches Mountaya and counts toward no limit.
         * @example "minute";q=600;w=60, "month";q=2000000;w=2678400
         */
        RateLimitPolicy: string;
        /**
         * @description Where this request left each limit `RateLimit-Policy` names, as an HTTP
         *     structured-field list with one entry per policy, in the same order: `r`, the
         *     requests left in the window, and `t`, the seconds until the window resets.
         *     The request is counted before it is answered, so a refused request has
         *     already spent its place and `r` reads `0` on a `429`. A figure that cannot
         *     be read at that moment leaves its entry out rather than guessing. Absent
         *     wherever `RateLimit-Policy` is.
         * @example "minute";r=412;t=23, "month";r=1873540;t=1036800
         */
        RateLimit: string;
    };
    pathItems: never;
}
export type $defs = Record<string, never>;
export interface operations {
    getTileLayers: {
        parameters: {
            query?: {
                /**
                 * @description The studio scope the map draws in, named by the organization's identifier. A
                 *     value that is not a UUID in its canonical form, or the nil UUID, is a `400`
                 *     naming `organization_id`.
                 *
                 *     Under a publishable key or a share token it may name only the credential's
                 *     own organization: any other identifier is a `403`, whether or not it exists.
                 *     It changes nothing but being echoed, so a request sending it is answered as
                 *     one that omits it, and every URL template an answer returns under
                 *     `sources[].tiles` for a layer that takes it carries the same
                 *     `organization_id`.
                 *
                 *     A request from Mountaya's web application, which carries the person's own
                 *     session rather than a key or a share token, uses it to choose the scope it
                 *     draws in. Omitted, the scope is the person's own space, which has no
                 *     identifier of its own to send. Naming an organization the person is a member
                 *     of makes that organization the scope. Any other identifier, an organization
                 *     the person is not a member of or one that does not exist, is a `404`, so the
                 *     parameter cannot be used to learn which organizations exist.
                 *
                 *     What a scope draws depends on the layer. The overlays served under a key or a
                 *     share token are the ones the organization's overlay allowlist admits. From
                 *     Mountaya's web application, the person's own space draws the points of
                 *     interest alone, and an organization draws every overlay when it holds Map
                 *     Studio and the points of interest alone when it does not, an overlay outside
                 *     the scope being a `403`. The itinerary and zone tiles draw what the scope
                 *     holds: in the person's own space, their own itineraries and zones, which
                 *     belong to no organization, and in an organization, its itineraries and zones,
                 *     never those of another space the person belongs to.
                 * @example d5a83e17-92c6-4b0f-a7d3-1e6482f9c05b
                 */
                organization_id?: components["parameters"]["OrganizationIdQuery"] | undefined;
            } | undefined;
            header?: {
                /**
                 * @description The languages the caller reads, as an HTTP language preference list. It
                 *     selects the language of each error `message`, and of the names a read
                 *     localizes, from the languages Mountaya translates into; a language it does
                 *     not translate into, or no header at all, is answered in English. It never
                 *     changes a shape, an identifier or a code, so a client branches on
                 *     `extensions.code` whatever it asks for. An SDK sets it once for the client
                 *     rather than taking it on each call.
                 * @example fr-CH, fr;q=0.9, en;q=0.8
                 */
                "Accept-Language"?: components["parameters"]["AcceptLanguageHeader"] | undefined;
            } | undefined;
            path?: undefined;
            cookie?: undefined;
        };
        requestBody?: undefined;
        responses: {
            /**
             * @description The layer catalog: the terrains, the elevation raster, the overlay
             *     groups, and the itinerary and zone layers, each with the tile sources
             *     and styling it resolves to, the overlays narrowed to the ones this API
             *     draws for the credential. When the request named an `organization_id`,
             *     the tile URL template of every overlay and of the itinerary and zone
             *     layers carries the same `organization_id` under `sources[].tiles`.
             */
            200: {
                headers: {
                    /**
                     * @description `public, max-age=300` on a publishable-key or share-token request:
                     *     it carries nothing private, only the catalog narrowed to the
                     *     organization's overlay allowlist, so a change Mountaya makes to the
                     *     allowlist reaches a map within five minutes. Every response that
                     *     carries it also carries `Vary` naming `Origin`, `X-API-Key`,
                     *     `X-Session-Token` and `X-Share-Token`, so a shared cache never hands
                     *     one credential's answer to another.
                     */
                    "Cache-Control"?: string | undefined;
                    "RateLimit-Policy": components["headers"]["RateLimitPolicy"];
                    RateLimit: components["headers"]["RateLimit"];
                    "X-Request-Id": components["headers"]["XRequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["OkResponse"] & {
                        data: components["schemas"]["Layers"];
                    };
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthorized"];
            /**
             * @description A publishable-key request from an organization whose entitlements do not
             *     grant the capability the request needs: `tiles`, or `publishing` on a
             *     request from a page on Mountaya's own domain. Both are granted by the
             *     organization's agreement with Mountaya, so this clears when the
             *     agreement changes rather than when the request does. No catalog is
             *     served for it. The capability is checked before the key's scope, so a
             *     key that lacks the scope as well is answered this rather than a `403`.
             *     It is not a permissions failure and does not clear by changing the
             *     request. A share-token request is never answered with this status: a
             *     share link is never refused for a capability.
             */
            402: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PaymentRequiredResponse"];
                };
            };
            /**
             * @description The credential is valid and this operation is not open to it: the key
             *     does not carry the scope the request needs (`tiles`, or `publishing` on a
             *     request from a page on Mountaya's own domain), or the request's page is
             *     not an allowed one: under a key, one outside the organization's allowed
             *     domains, and under a share token, any page not on Mountaya's own domain.
             *     So is an `organization_id` naming an organization other than the
             *     credential's own, whether or not it exists. An allowlist that admits no
             *     overlay is not refused here: the catalog is served with no overlay
             *     group.
             */
            403: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ForbiddenResponse"];
                };
            };
            /**
             * @description Answered only from Mountaya's web application: `organization_id` names
             *     an organization the person is not a member of, or one that does not
             *     exist. The two answer alike, so the parameter cannot be used to learn
             *     which organizations exist. Under a publishable key or a share token an
             *     identifier other than the credential's own organization is a `403`
             *     instead, whether or not it exists.
             */
            404: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["NotFoundResponse"];
                };
            };
            /**
             * @description The path takes `GET`, `HEAD`, which answers the headers a `GET` would
             *     with no body, and `OPTIONS` as a CORS preflight, and nothing else.
             *     Every route on this surface reads, so a write method is refused before
             *     the credential is even looked at, which is why this answers ahead of
             *     `401`. The `Allow` response header names the methods the path does
             *     take.
             */
            405: {
                headers: {
                    Allow: components["headers"]["Allow"];
                    "X-Request-Id": components["headers"]["XRequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["MethodNotAllowedResponse"];
                };
            };
            429: components["responses"]["TooManyRequests"];
            500: components["responses"]["InternalError"];
            504: components["responses"]["GatewayTimeout"];
        };
    };
    getTerrainStyle: {
        parameters: {
            query?: undefined;
            header?: {
                /**
                 * @description The languages the caller reads, as an HTTP language preference list. It
                 *     selects the language of each error `message`, and of the names a read
                 *     localizes, from the languages Mountaya translates into; a language it does
                 *     not translate into, or no header at all, is answered in English. It never
                 *     changes a shape, an identifier or a code, so a client branches on
                 *     `extensions.code` whatever it asks for. An SDK sets it once for the client
                 *     rather than taking it on each call.
                 * @example fr-CH, fr;q=0.9, en;q=0.8
                 */
                "Accept-Language"?: components["parameters"]["AcceptLanguageHeader"] | undefined;
            } | undefined;
            path: {
                /**
                 * @description Terrain slug, such as `topo` or `winter`. It is the `slug` this API's
                 *     `getTileLayers`, and the Map Studio API's `getLayers`, report for each
                 *     terrain, and it carries that field's shape exactly: lowercase letters,
                 *     digits and single hyphens. A slug the catalog does not list is a `404`.
                 *     Every terrain the catalog lists is served to every credential this API
                 *     takes: a base map carries no organization's data, so no safety rule
                 *     narrows which terrain is drawn.
                 * @example topo
                 */
                terrain: components["parameters"]["TerrainPath"];
                /**
                 * @description The rendition of the terrain: `light` for a light color scheme, `dark` for a
                 *     dark one. Every terrain the catalog lists publishes both.
                 * @example light
                 */
                variant: components["parameters"]["TerrainVariantPath"];
            };
            cookie?: undefined;
        };
        requestBody?: undefined;
        responses: {
            /**
             * @description The style document, with every source, sprite and glyph address on this
             *     API.
             */
            200: {
                headers: {
                    /**
                     * @description The base-map provider's own `Cache-Control`, passed through: the answer
                     *     carries no organization's data, so it is stored for as long as the
                     *     provider says it may be. Every response that carries it also carries
                     *     `Vary` naming `Origin`, `X-API-Key`, `X-Session-Token` and
                     *     `X-Share-Token`, so a shared cache never hands one credential's answer
                     *     to another.
                     */
                    "Cache-Control"?: string | undefined;
                    "RateLimit-Policy": components["headers"]["RateLimitPolicy"];
                    RateLimit: components["headers"]["RateLimit"];
                    "X-Request-Id": components["headers"]["XRequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["TerrainStyle"];
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthorized"];
            /**
             * @description A publishable-key request from an organization whose entitlements do not
             *     grant the capability the request needs: `tiles`, or `publishing` on a
             *     request from a page on Mountaya's own domain. Both are granted by the
             *     organization's agreement with Mountaya, so this clears when the
             *     agreement changes rather than when the request does. The capability is
             *     checked before the key's scope, so a key that lacks the scope as well is
             *     answered this rather than a `403`. A share-token request is never
             *     answered with this status: a share link is never refused for a
             *     capability.
             */
            402: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PaymentRequiredResponse"];
                };
            };
            /**
             * @description The credential is valid and this operation is not open to it: the key
             *     does not carry the scope the request needs (`tiles`, or `publishing` on a
             *     request from a page on Mountaya's own domain), or the request's page is
             *     not an allowed one: under a key, one outside the organization's allowed
             *     domains, and under a share token, any page not on Mountaya's own domain.
             *     No overlay allowlist and no overlay time control applies here: a base map
             *     is not an overlay.
             */
            403: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ForbiddenResponse"];
                };
            };
            /** @description No terrain is published under that slug. */
            404: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["NotFoundResponse"];
                };
            };
            /**
             * @description The path takes `GET`, `HEAD`, which answers the headers a `GET` would
             *     with no body, and `OPTIONS` as a CORS preflight, and nothing else.
             *     Every route on this surface reads, so a write method is refused before
             *     the credential is even looked at, which is why this answers ahead of
             *     `401`. The `Allow` response header names the methods the path does
             *     take.
             */
            405: {
                headers: {
                    Allow: components["headers"]["Allow"];
                    "X-Request-Id": components["headers"]["XRequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["MethodNotAllowedResponse"];
                };
            };
            429: components["responses"]["TooManyRequests"];
            500: components["responses"]["InternalError"];
            504: components["responses"]["GatewayTimeout"];
        };
    };
    getTerrainTileJson: {
        parameters: {
            query?: undefined;
            header?: {
                /**
                 * @description The languages the caller reads, as an HTTP language preference list. It
                 *     selects the language of each error `message`, and of the names a read
                 *     localizes, from the languages Mountaya translates into; a language it does
                 *     not translate into, or no header at all, is answered in English. It never
                 *     changes a shape, an identifier or a code, so a client branches on
                 *     `extensions.code` whatever it asks for. An SDK sets it once for the client
                 *     rather than taking it on each call.
                 * @example fr-CH, fr;q=0.9, en;q=0.8
                 */
                "Accept-Language"?: components["parameters"]["AcceptLanguageHeader"] | undefined;
            } | undefined;
            path: {
                /**
                 * @description Terrain slug, such as `topo` or `winter`. It is the `slug` this API's
                 *     `getTileLayers`, and the Map Studio API's `getLayers`, report for each
                 *     terrain, and it carries that field's shape exactly: lowercase letters,
                 *     digits and single hyphens. A slug the catalog does not list is a `404`.
                 *     Every terrain the catalog lists is served to every credential this API
                 *     takes: a base map carries no organization's data, so no safety rule
                 *     narrows which terrain is drawn.
                 * @example topo
                 */
                terrain: components["parameters"]["TerrainPath"];
                /**
                 * @description The rendition of the terrain: `light` for a light color scheme, `dark` for a
                 *     dark one. Every terrain the catalog lists publishes both.
                 * @example light
                 */
                variant: components["parameters"]["TerrainVariantPath"];
            };
            cookie?: undefined;
        };
        requestBody?: undefined;
        responses: {
            /** @description The TileJSON document, its `tiles` template on this API. */
            200: {
                headers: {
                    /**
                     * @description The base-map provider's own `Cache-Control`, passed through: the answer
                     *     carries no organization's data, so it is stored for as long as the
                     *     provider says it may be. Every response that carries it also carries
                     *     `Vary` naming `Origin`, `X-API-Key`, `X-Session-Token` and
                     *     `X-Share-Token`, so a shared cache never hands one credential's answer
                     *     to another.
                     */
                    "Cache-Control"?: string | undefined;
                    "RateLimit-Policy": components["headers"]["RateLimitPolicy"];
                    RateLimit: components["headers"]["RateLimit"];
                    "X-Request-Id": components["headers"]["XRequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["TileJson"];
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthorized"];
            /**
             * @description A publishable-key request from an organization whose entitlements do not
             *     grant the capability the request needs: `tiles`, or `publishing` on a
             *     request from a page on Mountaya's own domain. Both are granted by the
             *     organization's agreement with Mountaya, so this clears when the
             *     agreement changes rather than when the request does. The capability is
             *     checked before the key's scope, so a key that lacks the scope as well is
             *     answered this rather than a `403`. A share-token request is never
             *     answered with this status: a share link is never refused for a
             *     capability.
             */
            402: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PaymentRequiredResponse"];
                };
            };
            /**
             * @description The credential is valid and this operation is not open to it: the key
             *     does not carry the scope the request needs (`tiles`, or `publishing` on a
             *     request from a page on Mountaya's own domain), or the request's page is
             *     not an allowed one: under a key, one outside the organization's allowed
             *     domains, and under a share token, any page not on Mountaya's own domain.
             *     No overlay allowlist and no overlay time control applies here: a base map
             *     is not an overlay.
             */
            403: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ForbiddenResponse"];
                };
            };
            /** @description No terrain is published under that slug. */
            404: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["NotFoundResponse"];
                };
            };
            /**
             * @description The path takes `GET`, `HEAD`, which answers the headers a `GET` would
             *     with no body, and `OPTIONS` as a CORS preflight, and nothing else.
             *     Every route on this surface reads, so a write method is refused before
             *     the credential is even looked at, which is why this answers ahead of
             *     `401`. The `Allow` response header names the methods the path does
             *     take.
             */
            405: {
                headers: {
                    Allow: components["headers"]["Allow"];
                    "X-Request-Id": components["headers"]["XRequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["MethodNotAllowedResponse"];
                };
            };
            429: components["responses"]["TooManyRequests"];
            500: components["responses"]["InternalError"];
            504: components["responses"]["GatewayTimeout"];
        };
    };
    getTerrainTile: {
        parameters: {
            query?: undefined;
            header?: {
                /**
                 * @description The languages the caller reads, as an HTTP language preference list. It
                 *     selects the language of each error `message`, and of the names a read
                 *     localizes, from the languages Mountaya translates into; a language it does
                 *     not translate into, or no header at all, is answered in English. It never
                 *     changes a shape, an identifier or a code, so a client branches on
                 *     `extensions.code` whatever it asks for. An SDK sets it once for the client
                 *     rather than taking it on each call.
                 * @example fr-CH, fr;q=0.9, en;q=0.8
                 */
                "Accept-Language"?: components["parameters"]["AcceptLanguageHeader"] | undefined;
            } | undefined;
            path: {
                /**
                 * @description Terrain slug, such as `topo` or `winter`. It is the `slug` this API's
                 *     `getTileLayers`, and the Map Studio API's `getLayers`, report for each
                 *     terrain, and it carries that field's shape exactly: lowercase letters,
                 *     digits and single hyphens. A slug the catalog does not list is a `404`.
                 *     Every terrain the catalog lists is served to every credential this API
                 *     takes: a base map carries no organization's data, so no safety rule
                 *     narrows which terrain is drawn.
                 * @example topo
                 */
                terrain: components["parameters"]["TerrainPath"];
                /**
                 * @description The rendition of the terrain: `light` for a light color scheme, `dark` for a
                 *     dark one. Every terrain the catalog lists publishes both.
                 * @example light
                 */
                variant: components["parameters"]["TerrainVariantPath"];
                /**
                 * @description Zoom level. Higher values show more detail over a smaller area. On a
                 *     publishable-key request for anything but the base map (a terrain's tiles,
                 *     the tiles of the sources its style draws and the elevation raster's), the
                 *     organization's zoom-bounds safety rule narrows the accepted range, and a `z`
                 *     outside it is a 400 naming `z`, so a structurally valid value can still be
                 *     refused. Each layer's `zoom_min` and `zoom_max` in the specification say
                 *     where a map should ask for tiles; they are not a refusal. A specification served to a publishable key reports them
                 *     already narrowed to that rule, so a map that follows it asks only for a `z`
                 *     the rule accepts.
                 * @example 12
                 */
                z: components["parameters"]["ZPath"];
                /**
                 * @description Tile column index at the given zoom level, from 0 to 2^z - 1 inclusive.
                 *     An index at or past 2^z addresses no tile and is a `400` naming `x`,
                 *     as a negative or non-integer one is, so an index computed wrongly is
                 *     refused before anything is drawn or fetched for it.
                 * @example 2126
                 */
                x: components["parameters"]["XPath"];
                /**
                 * @description Tile row index at the given zoom level, from 0 to 2^z - 1 inclusive.
                 *     An index at or past 2^z addresses no tile and is a `400` naming `y`,
                 *     as a negative or non-integer one is, so an index computed wrongly is
                 *     refused before anything is drawn or fetched for it.
                 * @example 1458
                 */
                y: components["parameters"]["YPath"];
            };
            cookie?: undefined;
        };
        requestBody?: undefined;
        responses: {
            /**
             * @description The tile, as a PNG (`image/png`), a JPEG (`image/jpeg`) or a WebP
             *     (`image/webp`) image, as the `Content-Type` header says.
             */
            200: {
                headers: {
                    /**
                     * @description The base-map provider's own `Cache-Control`, passed through: the answer
                     *     carries no organization's data, so it is stored for as long as the
                     *     provider says it may be. Every response that carries it also carries
                     *     `Vary` naming `Origin`, `X-API-Key`, `X-Session-Token` and
                     *     `X-Share-Token`, so a shared cache never hands one credential's answer
                     *     to another.
                     */
                    "Cache-Control"?: string | undefined;
                    "RateLimit-Policy": components["headers"]["RateLimitPolicy"];
                    RateLimit: components["headers"]["RateLimit"];
                    "X-Request-Id": components["headers"]["XRequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "image/png": string;
                    "image/jpeg": string;
                    "image/webp": string;
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthorized"];
            /**
             * @description A publishable-key request from an organization whose entitlements do not
             *     grant the capability the request needs: `tiles`, or `publishing` on a
             *     request from a page on Mountaya's own domain. Both are granted by the
             *     organization's agreement with Mountaya, so this clears when the
             *     agreement changes rather than when the request does. The capability is
             *     checked before the key's scope, so a key that lacks the scope as well is
             *     answered this rather than a `403`. A share-token request is never
             *     answered with this status: a share link is never refused for a
             *     capability.
             */
            402: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PaymentRequiredResponse"];
                };
            };
            /**
             * @description The credential is valid and this operation is not open to it: the key
             *     does not carry the scope the request needs (`tiles`, or `publishing` on a
             *     request from a page on Mountaya's own domain), or the request's page is
             *     not an allowed one: under a key, one outside the organization's allowed
             *     domains, and under a share token, any page not on Mountaya's own domain.
             *     No overlay allowlist and no overlay time control applies here: a base map
             *     is not an overlay.
             */
            403: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ForbiddenResponse"];
                };
            };
            /**
             * @description No terrain is published under that slug, or the rendition holds no tile at
             *     those coordinates: a square past the zoom range or outside the bounds its
             *     TileJSON document declares, which a renderer that follows that document
             *     never asks for, or a square inside them that the provider holds no tile
             *     on, in whose place a renderer draws the parent tile. The tile
             *     coordinates are checked before the slug, so a request failing them is a
             *     `400` even when the slug names no terrain.
             */
            404: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["NotFoundResponse"];
                };
            };
            /**
             * @description The path takes `GET`, `HEAD`, which answers the headers a `GET` would
             *     with no body, and `OPTIONS` as a CORS preflight, and nothing else.
             *     Every route on this surface reads, so a write method is refused before
             *     the credential is even looked at, which is why this answers ahead of
             *     `401`. The `Allow` response header names the methods the path does
             *     take.
             */
            405: {
                headers: {
                    Allow: components["headers"]["Allow"];
                    "X-Request-Id": components["headers"]["XRequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["MethodNotAllowedResponse"];
                };
            };
            429: components["responses"]["TooManyRequests"];
            500: components["responses"]["InternalError"];
            504: components["responses"]["GatewayTimeout"];
        };
    };
    getTerrainSprite: {
        parameters: {
            query?: undefined;
            header?: {
                /**
                 * @description The languages the caller reads, as an HTTP language preference list. It
                 *     selects the language of each error `message`, and of the names a read
                 *     localizes, from the languages Mountaya translates into; a language it does
                 *     not translate into, or no header at all, is answered in English. It never
                 *     changes a shape, an identifier or a code, so a client branches on
                 *     `extensions.code` whatever it asks for. An SDK sets it once for the client
                 *     rather than taking it on each call.
                 * @example fr-CH, fr;q=0.9, en;q=0.8
                 */
                "Accept-Language"?: components["parameters"]["AcceptLanguageHeader"] | undefined;
            } | undefined;
            path: {
                /**
                 * @description Terrain slug, such as `topo` or `winter`. It is the `slug` this API's
                 *     `getTileLayers`, and the Map Studio API's `getLayers`, report for each
                 *     terrain, and it carries that field's shape exactly: lowercase letters,
                 *     digits and single hyphens. A slug the catalog does not list is a `404`.
                 *     Every terrain the catalog lists is served to every credential this API
                 *     takes: a base map carries no organization's data, so no safety rule
                 *     narrows which terrain is drawn.
                 * @example topo
                 */
                terrain: components["parameters"]["TerrainPath"];
                /**
                 * @description The rendition of the terrain: `light` for a light color scheme, `dark` for a
                 *     dark one. Every terrain the catalog lists publishes both.
                 * @example light
                 */
                variant: components["parameters"]["TerrainVariantPath"];
                /**
                 * @description The sprite file a map renderer asks for: `sprite.json` and `sprite.png`, the
                 *     index and the sheet of the terrain's icons, or `sprite@2x.json` and
                 *     `sprite@2x.png`, the same at twice the pixel density. A renderer derives all
                 *     four from the `sprite` URL of the terrain's style, so read them from there
                 *     rather than writing them. Any other name is a `400` naming `sprite_file`.
                 * @example sprite@2x.png
                 */
                sprite_file: components["parameters"]["TerrainSpriteFilePath"];
            };
            cookie?: undefined;
        };
        requestBody?: undefined;
        responses: {
            /**
             * @description The sprite index (`application/json`) for a `.json` file, or the sprite
             *     sheet (`image/png`) for a `.png` one.
             */
            200: {
                headers: {
                    /**
                     * @description The base-map provider's own `Cache-Control`, passed through: the answer
                     *     carries no organization's data, so it is stored for as long as the
                     *     provider says it may be. Every response that carries it also carries
                     *     `Vary` naming `Origin`, `X-API-Key`, `X-Session-Token` and
                     *     `X-Share-Token`, so a shared cache never hands one credential's answer
                     *     to another.
                     */
                    "Cache-Control"?: string | undefined;
                    "RateLimit-Policy": components["headers"]["RateLimitPolicy"];
                    RateLimit: components["headers"]["RateLimit"];
                    "X-Request-Id": components["headers"]["XRequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["TerrainSpriteIndex"];
                    "image/png": string;
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthorized"];
            /**
             * @description A publishable-key request from an organization whose entitlements do not
             *     grant the capability the request needs: `tiles`, or `publishing` on a
             *     request from a page on Mountaya's own domain. Both are granted by the
             *     organization's agreement with Mountaya, so this clears when the
             *     agreement changes rather than when the request does. The capability is
             *     checked before the key's scope, so a key that lacks the scope as well is
             *     answered this rather than a `403`. A share-token request is never
             *     answered with this status: a share link is never refused for a
             *     capability.
             */
            402: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PaymentRequiredResponse"];
                };
            };
            /**
             * @description The credential is valid and this operation is not open to it: the key
             *     does not carry the scope the request needs (`tiles`, or `publishing` on a
             *     request from a page on Mountaya's own domain), or the request's page is
             *     not an allowed one: under a key, one outside the organization's allowed
             *     domains, and under a share token, any page not on Mountaya's own domain.
             *     No overlay allowlist and no overlay time control applies here: a base map
             *     is not an overlay.
             */
            403: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ForbiddenResponse"];
                };
            };
            /**
             * @description No terrain is published under that slug, or the rendition's style
             *     names no sprite.
             */
            404: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["NotFoundResponse"];
                };
            };
            /**
             * @description The path takes `GET`, `HEAD`, which answers the headers a `GET` would
             *     with no body, and `OPTIONS` as a CORS preflight, and nothing else.
             *     Every route on this surface reads, so a write method is refused before
             *     the credential is even looked at, which is why this answers ahead of
             *     `401`. The `Allow` response header names the methods the path does
             *     take.
             */
            405: {
                headers: {
                    Allow: components["headers"]["Allow"];
                    "X-Request-Id": components["headers"]["XRequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["MethodNotAllowedResponse"];
                };
            };
            429: components["responses"]["TooManyRequests"];
            500: components["responses"]["InternalError"];
            504: components["responses"]["GatewayTimeout"];
        };
    };
    getTerrainSourceTile: {
        parameters: {
            query?: undefined;
            header?: {
                /**
                 * @description The languages the caller reads, as an HTTP language preference list. It
                 *     selects the language of each error `message`, and of the names a read
                 *     localizes, from the languages Mountaya translates into; a language it does
                 *     not translate into, or no header at all, is answered in English. It never
                 *     changes a shape, an identifier or a code, so a client branches on
                 *     `extensions.code` whatever it asks for. An SDK sets it once for the client
                 *     rather than taking it on each call.
                 * @example fr-CH, fr;q=0.9, en;q=0.8
                 */
                "Accept-Language"?: components["parameters"]["AcceptLanguageHeader"] | undefined;
            } | undefined;
            path: {
                /**
                 * @description Terrain slug, such as `topo` or `winter`. It is the `slug` this API's
                 *     `getTileLayers`, and the Map Studio API's `getLayers`, report for each
                 *     terrain, and it carries that field's shape exactly: lowercase letters,
                 *     digits and single hyphens. A slug the catalog does not list is a `404`.
                 *     Every terrain the catalog lists is served to every credential this API
                 *     takes: a base map carries no organization's data, so no safety rule
                 *     narrows which terrain is drawn.
                 * @example topo
                 */
                terrain: components["parameters"]["TerrainPath"];
                /**
                 * @description The rendition of the terrain: `light` for a light color scheme, `dark` for a
                 *     dark one. Every terrain the catalog lists publishes both.
                 * @example light
                 */
                variant: components["parameters"]["TerrainVariantPath"];
                /**
                 * @description The identifier of one of the tile sources the rendition's style draws from,
                 *     as the `tiles` URL template of that source in the style names it. The set
                 *     follows the terrains and changes with them, so read it from the style
                 *     rather than writing it. An identifier the rendition's style does not name is
                 *     a `404`, even when another terrain's style names it.
                 * @example topo-planet
                 */
                terrain_source: components["parameters"]["TerrainSourcePath"];
                /**
                 * @description Zoom level. Higher values show more detail over a smaller area. On a
                 *     publishable-key request for anything but the base map (a terrain's tiles,
                 *     the tiles of the sources its style draws and the elevation raster's), the
                 *     organization's zoom-bounds safety rule narrows the accepted range, and a `z`
                 *     outside it is a 400 naming `z`, so a structurally valid value can still be
                 *     refused. Each layer's `zoom_min` and `zoom_max` in the specification say
                 *     where a map should ask for tiles; they are not a refusal. A specification served to a publishable key reports them
                 *     already narrowed to that rule, so a map that follows it asks only for a `z`
                 *     the rule accepts.
                 * @example 12
                 */
                z: components["parameters"]["ZPath"];
                /**
                 * @description Tile column index at the given zoom level, from 0 to 2^z - 1 inclusive.
                 *     An index at or past 2^z addresses no tile and is a `400` naming `x`,
                 *     as a negative or non-integer one is, so an index computed wrongly is
                 *     refused before anything is drawn or fetched for it.
                 * @example 2126
                 */
                x: components["parameters"]["XPath"];
                /**
                 * @description Tile row index at the given zoom level, from 0 to 2^z - 1 inclusive.
                 *     An index at or past 2^z addresses no tile and is a `400` naming `y`,
                 *     as a negative or non-integer one is, so an index computed wrongly is
                 *     refused before anything is drawn or fetched for it.
                 * @example 1458
                 */
                y: components["parameters"]["YPath"];
            };
            cookie?: undefined;
        };
        requestBody?: undefined;
        responses: {
            /**
             * @description The tile: a Mapbox Vector Tile (`application/x-protobuf`) for a vector
             *     source, or a PNG (`image/png`), JPEG (`image/jpeg`) or WebP (`image/webp`)
             *     image for a raster one, as the `Content-Type` header says. A square
             *     inside the vector source's range that it holds nothing on, open sea or
             *     past the poles, is a zero-length vector tile.
             */
            200: {
                headers: {
                    /**
                     * @description The base-map provider's own `Cache-Control`, passed through: the answer
                     *     carries no organization's data, so it is stored for as long as the
                     *     provider says it may be. Every response that carries it also carries
                     *     `Vary` naming `Origin`, `X-API-Key`, `X-Session-Token` and
                     *     `X-Share-Token`, so a shared cache never hands one credential's answer
                     *     to another.
                     */
                    "Cache-Control"?: string | undefined;
                    "RateLimit-Policy": components["headers"]["RateLimitPolicy"];
                    RateLimit: components["headers"]["RateLimit"];
                    "X-Request-Id": components["headers"]["XRequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/x-protobuf": string;
                    "image/png": string;
                    "image/jpeg": string;
                    "image/webp": string;
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthorized"];
            /**
             * @description A publishable-key request from an organization whose entitlements do not
             *     grant the capability the request needs: `tiles`, or `publishing` on a
             *     request from a page on Mountaya's own domain. Both are granted by the
             *     organization's agreement with Mountaya, so this clears when the
             *     agreement changes rather than when the request does. The capability is
             *     checked before the key's scope, so a key that lacks the scope as well is
             *     answered this rather than a `403`. A share-token request is never
             *     answered with this status: a share link is never refused for a
             *     capability.
             */
            402: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PaymentRequiredResponse"];
                };
            };
            /**
             * @description The credential is valid and this operation is not open to it: the key
             *     does not carry the scope the request needs (`tiles`, or `publishing` on a
             *     request from a page on Mountaya's own domain), or the request's page is
             *     not an allowed one: under a key, one outside the organization's allowed
             *     domains, and under a share token, any page not on Mountaya's own domain.
             *     No overlay allowlist and no overlay time control applies here: a base map
             *     is not an overlay.
             */
            403: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ForbiddenResponse"];
                };
            };
            /**
             * @description No terrain is published under that slug, the rendition's style does not
             *     name that source, or the source holds no tile at those coordinates: a
             *     square past the zoom range or outside the bounds the style declares for
             *     it, which a renderer that follows the style never asks for, or, for a
             *     raster or raster-dem source, a square inside them that the provider holds
             *     no tile on, in whose place a renderer draws the parent tile. A vector
             *     source's square of that kind is a zero-length tile instead. The tile
             *     coordinates are checked before the terrain and the source, so a request
             *     failing them is a `400` even when neither is published.
             */
            404: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["NotFoundResponse"];
                };
            };
            /**
             * @description The path takes `GET`, `HEAD`, which answers the headers a `GET` would
             *     with no body, and `OPTIONS` as a CORS preflight, and nothing else.
             *     Every route on this surface reads, so a write method is refused before
             *     the credential is even looked at, which is why this answers ahead of
             *     `401`. The `Allow` response header names the methods the path does
             *     take.
             */
            405: {
                headers: {
                    Allow: components["headers"]["Allow"];
                    "X-Request-Id": components["headers"]["XRequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["MethodNotAllowedResponse"];
                };
            };
            429: components["responses"]["TooManyRequests"];
            500: components["responses"]["InternalError"];
            504: components["responses"]["GatewayTimeout"];
        };
    };
    getTerrainGlyph: {
        parameters: {
            query?: undefined;
            header?: {
                /**
                 * @description The languages the caller reads, as an HTTP language preference list. It
                 *     selects the language of each error `message`, and of the names a read
                 *     localizes, from the languages Mountaya translates into; a language it does
                 *     not translate into, or no header at all, is answered in English. It never
                 *     changes a shape, an identifier or a code, so a client branches on
                 *     `extensions.code` whatever it asks for. An SDK sets it once for the client
                 *     rather than taking it on each call.
                 * @example fr-CH, fr;q=0.9, en;q=0.8
                 */
                "Accept-Language"?: components["parameters"]["AcceptLanguageHeader"] | undefined;
            } | undefined;
            path: {
                /**
                 * @description Terrain slug, such as `topo` or `winter`. It is the `slug` this API's
                 *     `getTileLayers`, and the Map Studio API's `getLayers`, report for each
                 *     terrain, and it carries that field's shape exactly: lowercase letters,
                 *     digits and single hyphens. A slug the catalog does not list is a `404`.
                 *     Every terrain the catalog lists is served to every credential this API
                 *     takes: a base map carries no organization's data, so no safety rule
                 *     narrows which terrain is drawn.
                 * @example topo
                 */
                terrain: components["parameters"]["TerrainPath"];
                /**
                 * @description The rendition of the terrain: `light` for a light color scheme, `dark` for a
                 *     dark one. Every terrain the catalog lists publishes both.
                 * @example light
                 */
                variant: components["parameters"]["TerrainVariantPath"];
                /**
                 * @description The font stack a style's text layer names under `text-font`, its fonts
                 *     joined by commas, as a map renderer puts it in the `glyphs` URL template of
                 *     the terrain's style. A rendition publishes a stack when each of its fonts is
                 *     one the rendition's style names under `text-font`, or one of the fonts a map
                 *     renderer asks for a text layer that names none (`Open Sans Regular` and
                 *     `Arial Unicode MS Regular`). A stack naming any other font is a `404`, even
                 *     when another terrain's style names it.
                 * @example Noto Sans Regular,Noto Sans Bold
                 */
                fontstack: components["parameters"]["GlyphFontstackPath"];
                /**
                 * @description The block of 256 Unicode code points the glyphs are asked for, as a map
                 *     renderer writes it into the `glyphs` URL template: its first and last code
                 *     points joined by a hyphen, with the `.pbf` extension, such as `0-255.pbf`
                 *     or `256-511.pbf`. A block that does not start at a multiple of 256 and end
                 *     255 later, or one past `65280-65535.pbf`, is a `400` naming `glyph_range`.
                 * @example 0-255.pbf
                 */
                glyph_range: components["parameters"]["GlyphRangePath"];
            };
            cookie?: undefined;
        };
        requestBody?: undefined;
        responses: {
            /** @description The glyph range, as protocol-buffer bytes (`application/x-protobuf`). */
            200: {
                headers: {
                    /**
                     * @description The base-map provider's own `Cache-Control`, passed through: the answer
                     *     carries no organization's data, so it is stored for as long as the
                     *     provider says it may be. Every response that carries it also carries
                     *     `Vary` naming `Origin`, `X-API-Key`, `X-Session-Token` and
                     *     `X-Share-Token`, so a shared cache never hands one credential's answer
                     *     to another.
                     */
                    "Cache-Control"?: string | undefined;
                    "RateLimit-Policy": components["headers"]["RateLimitPolicy"];
                    RateLimit: components["headers"]["RateLimit"];
                    "X-Request-Id": components["headers"]["XRequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/x-protobuf": string;
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthorized"];
            /**
             * @description A publishable-key request from an organization whose entitlements do not
             *     grant the capability the request needs: `tiles`, or `publishing` on a
             *     request from a page on Mountaya's own domain. Both are granted by the
             *     organization's agreement with Mountaya, so this clears when the
             *     agreement changes rather than when the request does. The capability is
             *     checked before the key's scope, so a key that lacks the scope as well is
             *     answered this rather than a `403`. A share-token request is never
             *     answered with this status: a share link is never refused for a
             *     capability.
             */
            402: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PaymentRequiredResponse"];
                };
            };
            /**
             * @description The credential is valid and this operation is not open to it: the key
             *     does not carry the scope the request needs (`tiles`, or `publishing` on a
             *     request from a page on Mountaya's own domain), or the request's page is
             *     not an allowed one: under a key, one outside the organization's allowed
             *     domains, and under a share token, any page not on Mountaya's own domain.
             *     No overlay allowlist and no overlay time control applies here: a base map
             *     is not an overlay.
             */
            403: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ForbiddenResponse"];
                };
            };
            /**
             * @description No terrain is published under that slug, or the stack names a font the
             *     rendition does not publish: one its style does not name under
             *     `text-font`, and not one of the fonts a map renderer asks for a text
             *     layer that names none.
             */
            404: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["NotFoundResponse"];
                };
            };
            /**
             * @description The path takes `GET`, `HEAD`, which answers the headers a `GET` would
             *     with no body, and `OPTIONS` as a CORS preflight, and nothing else.
             *     Every route on this surface reads, so a write method is refused before
             *     the credential is even looked at, which is why this answers ahead of
             *     `401`. The `Allow` response header names the methods the path does
             *     take.
             */
            405: {
                headers: {
                    Allow: components["headers"]["Allow"];
                    "X-Request-Id": components["headers"]["XRequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["MethodNotAllowedResponse"];
                };
            };
            429: components["responses"]["TooManyRequests"];
            500: components["responses"]["InternalError"];
            504: components["responses"]["GatewayTimeout"];
        };
    };
    getElevationTileJson: {
        parameters: {
            query?: undefined;
            header?: {
                /**
                 * @description The languages the caller reads, as an HTTP language preference list. It
                 *     selects the language of each error `message`, and of the names a read
                 *     localizes, from the languages Mountaya translates into; a language it does
                 *     not translate into, or no header at all, is answered in English. It never
                 *     changes a shape, an identifier or a code, so a client branches on
                 *     `extensions.code` whatever it asks for. An SDK sets it once for the client
                 *     rather than taking it on each call.
                 * @example fr-CH, fr;q=0.9, en;q=0.8
                 */
                "Accept-Language"?: components["parameters"]["AcceptLanguageHeader"] | undefined;
            } | undefined;
            path?: undefined;
            cookie?: undefined;
        };
        requestBody?: undefined;
        responses: {
            /** @description The TileJSON document, its `tiles` template on this API. */
            200: {
                headers: {
                    /**
                     * @description The base-map provider's own `Cache-Control`, passed through: the answer
                     *     carries no organization's data, so it is stored for as long as the
                     *     provider says it may be. Every response that carries it also carries
                     *     `Vary` naming `Origin`, `X-API-Key`, `X-Session-Token` and
                     *     `X-Share-Token`, so a shared cache never hands one credential's answer
                     *     to another.
                     */
                    "Cache-Control"?: string | undefined;
                    "RateLimit-Policy": components["headers"]["RateLimitPolicy"];
                    RateLimit: components["headers"]["RateLimit"];
                    "X-Request-Id": components["headers"]["XRequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["TileJson"];
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthorized"];
            /**
             * @description A publishable-key request from an organization whose entitlements do not
             *     grant the capability the request needs: `tiles`, or `publishing` on a
             *     request from a page on Mountaya's own domain. Both are granted by the
             *     organization's agreement with Mountaya, so this clears when the
             *     agreement changes rather than when the request does. The capability is
             *     checked before the key's scope, so a key that lacks the scope as well is
             *     answered this rather than a `403`. A share-token request is never
             *     answered with this status: a share link is never refused for a
             *     capability.
             */
            402: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PaymentRequiredResponse"];
                };
            };
            /**
             * @description The credential is valid and this operation is not open to it: the key
             *     does not carry the scope the request needs (`tiles`, or `publishing` on a
             *     request from a page on Mountaya's own domain), or the request's page is
             *     not an allowed one: under a key, one outside the organization's allowed
             *     domains, and under a share token, any page not on Mountaya's own domain.
             *     No overlay allowlist and no overlay time control applies here: a base map
             *     is not an overlay.
             */
            403: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ForbiddenResponse"];
                };
            };
            /**
             * @description The path takes `GET`, `HEAD`, which answers the headers a `GET` would
             *     with no body, and `OPTIONS` as a CORS preflight, and nothing else.
             *     Every route on this surface reads, so a write method is refused before
             *     the credential is even looked at, which is why this answers ahead of
             *     `401`. The `Allow` response header names the methods the path does
             *     take.
             */
            405: {
                headers: {
                    Allow: components["headers"]["Allow"];
                    "X-Request-Id": components["headers"]["XRequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["MethodNotAllowedResponse"];
                };
            };
            429: components["responses"]["TooManyRequests"];
            500: components["responses"]["InternalError"];
            504: components["responses"]["GatewayTimeout"];
        };
    };
    getElevationTile: {
        parameters: {
            query?: undefined;
            header?: {
                /**
                 * @description The languages the caller reads, as an HTTP language preference list. It
                 *     selects the language of each error `message`, and of the names a read
                 *     localizes, from the languages Mountaya translates into; a language it does
                 *     not translate into, or no header at all, is answered in English. It never
                 *     changes a shape, an identifier or a code, so a client branches on
                 *     `extensions.code` whatever it asks for. An SDK sets it once for the client
                 *     rather than taking it on each call.
                 * @example fr-CH, fr;q=0.9, en;q=0.8
                 */
                "Accept-Language"?: components["parameters"]["AcceptLanguageHeader"] | undefined;
            } | undefined;
            path: {
                /**
                 * @description Zoom level. Higher values show more detail over a smaller area. On a
                 *     publishable-key request for anything but the base map (a terrain's tiles,
                 *     the tiles of the sources its style draws and the elevation raster's), the
                 *     organization's zoom-bounds safety rule narrows the accepted range, and a `z`
                 *     outside it is a 400 naming `z`, so a structurally valid value can still be
                 *     refused. Each layer's `zoom_min` and `zoom_max` in the specification say
                 *     where a map should ask for tiles; they are not a refusal. A specification served to a publishable key reports them
                 *     already narrowed to that rule, so a map that follows it asks only for a `z`
                 *     the rule accepts.
                 * @example 12
                 */
                z: components["parameters"]["ZPath"];
                /**
                 * @description Tile column index at the given zoom level, from 0 to 2^z - 1 inclusive.
                 *     An index at or past 2^z addresses no tile and is a `400` naming `x`,
                 *     as a negative or non-integer one is, so an index computed wrongly is
                 *     refused before anything is drawn or fetched for it.
                 * @example 2126
                 */
                x: components["parameters"]["XPath"];
                /**
                 * @description Tile row index at the given zoom level, from 0 to 2^z - 1 inclusive.
                 *     An index at or past 2^z addresses no tile and is a `400` naming `y`,
                 *     as a negative or non-integer one is, so an index computed wrongly is
                 *     refused before anything is drawn or fetched for it.
                 * @example 1458
                 */
                y: components["parameters"]["YPath"];
            };
            cookie?: undefined;
        };
        requestBody?: undefined;
        responses: {
            /**
             * @description The tile, as a WebP (`image/webp`) or PNG (`image/png`) image, as the
             *     `Content-Type` header says.
             */
            200: {
                headers: {
                    /**
                     * @description The base-map provider's own `Cache-Control`, passed through: the answer
                     *     carries no organization's data, so it is stored for as long as the
                     *     provider says it may be. Every response that carries it also carries
                     *     `Vary` naming `Origin`, `X-API-Key`, `X-Session-Token` and
                     *     `X-Share-Token`, so a shared cache never hands one credential's answer
                     *     to another.
                     */
                    "Cache-Control"?: string | undefined;
                    "RateLimit-Policy": components["headers"]["RateLimitPolicy"];
                    RateLimit: components["headers"]["RateLimit"];
                    "X-Request-Id": components["headers"]["XRequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "image/webp": string;
                    "image/png": string;
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthorized"];
            /**
             * @description A publishable-key request from an organization whose entitlements do not
             *     grant the capability the request needs: `tiles`, or `publishing` on a
             *     request from a page on Mountaya's own domain. Both are granted by the
             *     organization's agreement with Mountaya, so this clears when the
             *     agreement changes rather than when the request does. The capability is
             *     checked before the key's scope, so a key that lacks the scope as well is
             *     answered this rather than a `403`. A share-token request is never
             *     answered with this status: a share link is never refused for a
             *     capability.
             */
            402: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PaymentRequiredResponse"];
                };
            };
            /**
             * @description The credential is valid and this operation is not open to it: the key
             *     does not carry the scope the request needs (`tiles`, or `publishing` on a
             *     request from a page on Mountaya's own domain), or the request's page is
             *     not an allowed one: under a key, one outside the organization's allowed
             *     domains, and under a share token, any page not on Mountaya's own domain.
             *     No overlay allowlist and no overlay time control applies here: a base map
             *     is not an overlay.
             */
            403: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ForbiddenResponse"];
                };
            };
            /**
             * @description The raster holds no tile at those coordinates: a square past the zoom
             *     range or outside the bounds its TileJSON document declares, which a
             *     renderer that follows that document never asks for, or a square inside
             *     them that the provider holds no tile on, in whose place a renderer draws
             *     the parent tile.
             */
            404: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["NotFoundResponse"];
                };
            };
            /**
             * @description The path takes `GET`, `HEAD`, which answers the headers a `GET` would
             *     with no body, and `OPTIONS` as a CORS preflight, and nothing else.
             *     Every route on this surface reads, so a write method is refused before
             *     the credential is even looked at, which is why this answers ahead of
             *     `401`. The `Allow` response header names the methods the path does
             *     take.
             */
            405: {
                headers: {
                    Allow: components["headers"]["Allow"];
                    "X-Request-Id": components["headers"]["XRequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["MethodNotAllowedResponse"];
                };
            };
            429: components["responses"]["TooManyRequests"];
            500: components["responses"]["InternalError"];
            504: components["responses"]["GatewayTimeout"];
        };
    };
    getOverlaySpecification: {
        parameters: {
            query?: {
                /**
                 * @description The studio scope the map draws in, named by the organization's identifier. A
                 *     value that is not a UUID in its canonical form, or the nil UUID, is a `400`
                 *     naming `organization_id`.
                 *
                 *     Under a publishable key or a share token it may name only the credential's
                 *     own organization: any other identifier is a `403`, whether or not it exists.
                 *     It changes nothing but being echoed, so a request sending it is answered as
                 *     one that omits it, and every URL template an answer returns under
                 *     `sources[].tiles` for a layer that takes it carries the same
                 *     `organization_id`.
                 *
                 *     A request from Mountaya's web application, which carries the person's own
                 *     session rather than a key or a share token, uses it to choose the scope it
                 *     draws in. Omitted, the scope is the person's own space, which has no
                 *     identifier of its own to send. Naming an organization the person is a member
                 *     of makes that organization the scope. Any other identifier, an organization
                 *     the person is not a member of or one that does not exist, is a `404`, so the
                 *     parameter cannot be used to learn which organizations exist.
                 *
                 *     What a scope draws depends on the layer. The overlays served under a key or a
                 *     share token are the ones the organization's overlay allowlist admits. From
                 *     Mountaya's web application, the person's own space draws the points of
                 *     interest alone, and an organization draws every overlay when it holds Map
                 *     Studio and the points of interest alone when it does not, an overlay outside
                 *     the scope being a `403`. The itinerary and zone tiles draw what the scope
                 *     holds: in the person's own space, their own itineraries and zones, which
                 *     belong to no organization, and in an organization, its itineraries and zones,
                 *     never those of another space the person belongs to.
                 * @example d5a83e17-92c6-4b0f-a7d3-1e6482f9c05b
                 */
                organization_id?: components["parameters"]["OrganizationIdQuery"] | undefined;
            } | undefined;
            header?: {
                /**
                 * @description The languages the caller reads, as an HTTP language preference list. It
                 *     selects the language of each error `message`, and of the names a read
                 *     localizes, from the languages Mountaya translates into; a language it does
                 *     not translate into, or no header at all, is answered in English. It never
                 *     changes a shape, an identifier or a code, so a client branches on
                 *     `extensions.code` whatever it asks for. An SDK sets it once for the client
                 *     rather than taking it on each call.
                 * @example fr-CH, fr;q=0.9, en;q=0.8
                 */
                "Accept-Language"?: components["parameters"]["AcceptLanguageHeader"] | undefined;
            } | undefined;
            path: {
                /**
                 * @description Overlay slug, such as `wind` or `snowdepth`. It is the `slug` this API's
                 *     `getTileLayers`, and the Map Studio API's `getLayers`, report for each
                 *     overlay, and it carries that field's shape
                 *     exactly: lowercase letters, digits and single hyphens. Which overlays a
                 *     publishable key or a share token may draw is set by the organization's
                 *     overlay allowlist safety rule, and an overlay outside it answers 403 rather
                 *     than 404. The allowlist starts empty on a new organization, which admits no
                 *     overlay, so every slug answers 403 under a key until the allowlist names
                 *     slugs or `*`, which Mountaya sets as the organization's agreement states.
                 *     From Mountaya's web application the studio scope `organization_id` names
                 *     decides instead, and an overlay outside it answers 403 as well. Read the
                 *     matching specification endpoint for the ones it serves.
                 * @example wind
                 */
                overlay: components["parameters"]["OverlayPath"];
            };
            cookie?: undefined;
        };
        requestBody?: undefined;
        responses: {
            /**
             * @description Tile specification: the sources and render-layers to register before the
             *     map starts fetching this overlay's `{z}/{x}/{y}` tiles. When the request
             *     named an `organization_id`, every URL template under `sources[].tiles`
             *     carries the same `organization_id`, so the tiles a map fetches are
             *     drawn in the scope the specification was served for.
             */
            200: {
                headers: {
                    /**
                     * @description `public, max-age=300` on a publishable-key request: it carries
                     *     nothing private, only the overlay brought within the key's
                     *     organization's zoom bounds. Every response that carries it also
                     *     carries `Vary` naming `Origin`, `X-API-Key`, `X-Session-Token` and
                     *     `X-Share-Token`, so a shared cache never hands one credential's
                     *     answer to another.
                     */
                    "Cache-Control"?: string | undefined;
                    "RateLimit-Policy": components["headers"]["RateLimitPolicy"];
                    RateLimit: components["headers"]["RateLimit"];
                    "X-Request-Id": components["headers"]["XRequestId"];
                    [name: string]: unknown;
                };
                content: {
                    /**
                     * @example {
                     *       "data": {
                     *         "sources": [
                     *           {
                     *             "attribution": "<a href=\"https://www.meteoblue.com/\" target=\"_blank\">&copy; meteoblue</a>",
                     *             "id": "5e1de8a6-7930-445a-8145-5301cf3c25f7",
                     *             "zoom_min": 7,
                     *             "zoom_max": 18,
                     *             "type": "vector",
                     *             "tiles": [
                     *               "https://tiles.mountaya.com/v1/overlays/wind/{z}/{x}/{y}"
                     *             ],
                     *             "layers": [
                     *               {
                     *                 "id": "overlay/b2618568-38a1-449b-8318-386b9b42cb4e",
                     *                 "layout": null,
                     *                 "key": "wind",
                     *                 "type": "fill",
                     *                 "source": "5e1de8a6-7930-445a-8145-5301cf3c25f7",
                     *                 "source_layer": "windLayer",
                     *                 "zoom_min": 7,
                     *                 "zoom_max": 18,
                     *                 "paint": {
                     *                   "fill-antialias": false,
                     *                   "fill-color": [
                     *                     "interpolate",
                     *                     [
                     *                       "linear"
                     *                     ],
                     *                     [
                     *                       "get",
                     *                       "minValue"
                     *                     ],
                     *                     0,
                     *                     "#8383B1",
                     *                     1,
                     *                     "#5D77A4",
                     *                     2,
                     *                     "#5D8DBD",
                     *                     3,
                     *                     "#63A1CF",
                     *                     4,
                     *                     "#6BB6D4",
                     *                     6,
                     *                     "#7DC5C9",
                     *                     8,
                     *                     "#66A8B3",
                     *                     10,
                     *                     "#619999",
                     *                     12,
                     *                     "#5F8F77",
                     *                     14,
                     *                     "#6EA87B",
                     *                     16,
                     *                     "#85B983",
                     *                     20,
                     *                     "#B5D198",
                     *                     25,
                     *                     "#CEDB8F",
                     *                     30,
                     *                     "#E7E572",
                     *                     35,
                     *                     "#FBF392",
                     *                     40,
                     *                     "#FBF3CF",
                     *                     45,
                     *                     "#F5DCAF",
                     *                     50,
                     *                     "#EED173",
                     *                     60,
                     *                     "#E59F5E",
                     *                     70,
                     *                     "#E08C62",
                     *                     80,
                     *                     "#DB7565",
                     *                     100,
                     *                     "#D65B62",
                     *                     120,
                     *                     "#C55A62",
                     *                     140,
                     *                     "#AD6165",
                     *                     160,
                     *                     "#986564",
                     *                     180,
                     *                     "#836C68"
                     *                   ],
                     *                   "fill-opacity": 0.8
                     *                 },
                     *                 "legend": {
                     *                   "kind": "row",
                     *                   "unit": "km/h",
                     *                   "steps": [
                     *                     {
                     *                       "step": "0",
                     *                       "color": "#8383B1"
                     *                     },
                     *                     {
                     *                       "step": "1",
                     *                       "color": "#5D77A4"
                     *                     },
                     *                     {
                     *                       "step": "2",
                     *                       "color": "#5D8DBD"
                     *                     },
                     *                     {
                     *                       "step": "3",
                     *                       "color": "#63A1CF"
                     *                     },
                     *                     {
                     *                       "step": "4",
                     *                       "color": "#6BB6D4"
                     *                     },
                     *                     {
                     *                       "step": "6",
                     *                       "color": "#7DC5C9"
                     *                     },
                     *                     {
                     *                       "step": "8",
                     *                       "color": "#66A8B3"
                     *                     },
                     *                     {
                     *                       "step": "10",
                     *                       "color": "#619999"
                     *                     },
                     *                     {
                     *                       "step": "12",
                     *                       "color": "#5F8F77"
                     *                     },
                     *                     {
                     *                       "step": "14",
                     *                       "color": "#6EA87B"
                     *                     },
                     *                     {
                     *                       "step": "16",
                     *                       "color": "#85B983"
                     *                     },
                     *                     {
                     *                       "step": "20",
                     *                       "color": "#B5D198"
                     *                     },
                     *                     {
                     *                       "step": "25",
                     *                       "color": "#CEDB8F"
                     *                     },
                     *                     {
                     *                       "step": "30",
                     *                       "color": "#E7E572"
                     *                     },
                     *                     {
                     *                       "step": "35",
                     *                       "color": "#FBF392"
                     *                     },
                     *                     {
                     *                       "step": "40",
                     *                       "color": "#FBF3CF"
                     *                     },
                     *                     {
                     *                       "step": "45",
                     *                       "color": "#F5DCAF"
                     *                     },
                     *                     {
                     *                       "step": "50",
                     *                       "color": "#EED173"
                     *                     },
                     *                     {
                     *                       "step": "60",
                     *                       "color": "#E59F5E"
                     *                     },
                     *                     {
                     *                       "step": "70",
                     *                       "color": "#E08C62"
                     *                     },
                     *                     {
                     *                       "step": "80",
                     *                       "color": "#DB7565"
                     *                     },
                     *                     {
                     *                       "step": "100",
                     *                       "color": "#D65B62"
                     *                     },
                     *                     {
                     *                       "step": "120",
                     *                       "color": "#C55A62"
                     *                     },
                     *                     {
                     *                       "step": "140",
                     *                       "color": "#AD6165"
                     *                     },
                     *                     {
                     *                       "step": "160",
                     *                       "color": "#986564"
                     *                     },
                     *                     {
                     *                       "step": "180",
                     *                       "color": "#836C68"
                     *                     }
                     *                   ],
                     *                   "locales": {
                     *                     "en": {
                     *                       "description": "The wind overlay show the wind speed and direction at 10\nmeters above ground."
                     *                     },
                     *                     "fr": {
                     *                       "description": "Ce calque montre la vitesse du vent et sa direction à 10\nmètres du sol."
                     *                     },
                     *                     "es": null,
                     *                     "it": null,
                     *                     "de": null,
                     *                     "zh": null,
                     *                     "ja": null
                     *                   }
                     *                 }
                     *               },
                     *               {
                     *                 "id": "overlay/e77adcc9-77ff-46bf-9dfc-6fa5d9c096ec",
                     *                 "layout": null,
                     *                 "key": "wind",
                     *                 "type": "line",
                     *                 "source": "5e1de8a6-7930-445a-8145-5301cf3c25f7",
                     *                 "source_layer": "arrowshourly",
                     *                 "zoom_min": 7,
                     *                 "zoom_max": 18,
                     *                 "paint": null
                     *               }
                     *             ]
                     *           }
                     *         ]
                     *       }
                     *     }
                     */
                    "application/json": components["schemas"]["OkResponse"] & {
                        data: components["schemas"]["TileSpecification"];
                    };
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthorized"];
            /**
             * @description A publishable-key request from an organization whose entitlements do not
             *     grant the capability the request needs: `tiles`, or `publishing` on a
             *     request from a page on Mountaya's own domain. Both are granted by the
             *     organization's agreement with Mountaya, so this clears when the
             *     agreement changes rather than when the request does. No tile and no
             *     specification is served for it. The capability is checked before the
             *     key's scope, so a key that lacks the scope as well is answered this
             *     rather than a `403`. It is not a permissions failure and does not
             *     clear by changing the request. A share-token request is never answered
             *     with this status: a share link is never refused for a capability.
             */
            402: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PaymentRequiredResponse"];
                };
            };
            /**
             * @description The credential is valid and this operation is not open to it: the key
             *     does not carry the scope the request needs (`tiles`, or `publishing` on a
             *     request from a page on Mountaya's own domain), or the request's page is
             *     not an allowed one: under a key, one outside the organization's allowed
             *     domains, and under a share token, any page not on Mountaya's own domain.
             *     An overlay outside the organization's overlay allowlist is refused here
             *     as well, under a key or a share token. The allowlist starts empty on a
             *     new organization, which admits no overlay, so every overlay is refused
             *     here until it names slugs or `*`, which Mountaya sets as the
             *     organization's agreement states. So is an `organization_id` naming an
             *     organization other than the credential's own, whether or not it
             *     exists, and, from Mountaya's web application, an overlay outside the
             *     studio scope `organization_id` names: every overlay but the points of
             *     interest in the person's own space, or in an organization that does
             *     not hold Map Studio.
             */
            403: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ForbiddenResponse"];
                };
            };
            /**
             * @description No overlay is published under that slug. An overlay that exists but is
             *     not on the organization's allowlist is a 403 rather than this, so the
             *     two questions stay apart. From Mountaya's web application, an
             *     `organization_id` naming an organization the person is not a member
             *     of, or one that does not exist, is answered this as well.
             */
            404: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["NotFoundResponse"];
                };
            };
            /**
             * @description The path takes `GET`, `HEAD`, which answers the headers a `GET` would
             *     with no body, and `OPTIONS` as a CORS preflight, and nothing else.
             *     Every route on this surface reads, so a write method is refused before
             *     the credential is even looked at, which is why this answers ahead of
             *     `401`. The `Allow` response header names the methods the path does
             *     take.
             */
            405: {
                headers: {
                    Allow: components["headers"]["Allow"];
                    "X-Request-Id": components["headers"]["XRequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["MethodNotAllowedResponse"];
                };
            };
            429: components["responses"]["TooManyRequests"];
            500: components["responses"]["InternalError"];
            504: components["responses"]["GatewayTimeout"];
        };
    };
    getOverlayTile: {
        parameters: {
            query?: {
                /**
                 * @description The studio scope the map draws in, named by the organization's identifier. A
                 *     value that is not a UUID in its canonical form, or the nil UUID, is a `400`
                 *     naming `organization_id`.
                 *
                 *     Under a publishable key or a share token it may name only the credential's
                 *     own organization: any other identifier is a `403`, whether or not it exists.
                 *     It changes nothing but being echoed, so a request sending it is answered as
                 *     one that omits it, and every URL template an answer returns under
                 *     `sources[].tiles` for a layer that takes it carries the same
                 *     `organization_id`.
                 *
                 *     A request from Mountaya's web application, which carries the person's own
                 *     session rather than a key or a share token, uses it to choose the scope it
                 *     draws in. Omitted, the scope is the person's own space, which has no
                 *     identifier of its own to send. Naming an organization the person is a member
                 *     of makes that organization the scope. Any other identifier, an organization
                 *     the person is not a member of or one that does not exist, is a `404`, so the
                 *     parameter cannot be used to learn which organizations exist.
                 *
                 *     What a scope draws depends on the layer. The overlays served under a key or a
                 *     share token are the ones the organization's overlay allowlist admits. From
                 *     Mountaya's web application, the person's own space draws the points of
                 *     interest alone, and an organization draws every overlay when it holds Map
                 *     Studio and the points of interest alone when it does not, an overlay outside
                 *     the scope being a `403`. The itinerary and zone tiles draw what the scope
                 *     holds: in the person's own space, their own itineraries and zones, which
                 *     belong to no organization, and in an organization, its itineraries and zones,
                 *     never those of another space the person belongs to.
                 * @example d5a83e17-92c6-4b0f-a7d3-1e6482f9c05b
                 */
                organization_id?: components["parameters"]["OrganizationIdQuery"] | undefined;
                /**
                 * @description Selects the instant the tile is drawn for. When absent it is NOW: an overlay
                 *     is a field of values over time, so there is no such thing as drawing one
                 *     outside time, and this is where the parameter reads differently from the
                 *     zone routes, where absence disables a filter instead.
                 *
                 *     The window it accepts is 3 days into the past and 6 days into the future,
                 *     measured from the moment the request arrives. It is relative rather than
                 *     fixed, which is why it is stated here and not as a `minimum` and `maximum`:
                 *     a value outside it is a 400 naming `timestamp`. On an overlay whose
                 *     `capabilities.server.timestamp` is true, an instant inside the window but
                 *     more than 15 minutes from the current one, either way, is a `403` under a
                 *     publishable key or a share token unless the organization's overlay time
                 *     control safety rule allows it. A request from Mountaya's web application
                 *     is held to no time control and is drawn for any instant inside the window.
                 *     That comparison is made on the instant sent; the tile itself is drawn for
                 *     that instant rounded down to the hour, in UTC.
                 *
                 *     It only changes what is drawn on the overlays whose
                 *     `capabilities.server.timestamp` is true, which are the weather and snow
                 *     ones, and only those are held to the overlay time control. A static overlay
                 *     is drawn the same whatever instant is sent, though a malformed value or one
                 *     outside the window is a `400` on every overlay.
                 * @example 2026-09-04T12:00:00Z
                 */
                timestamp?: string | undefined;
            } | undefined;
            header?: {
                /**
                 * @description The languages the caller reads, as an HTTP language preference list. It
                 *     selects the language of each error `message`, and of the names a read
                 *     localizes, from the languages Mountaya translates into; a language it does
                 *     not translate into, or no header at all, is answered in English. It never
                 *     changes a shape, an identifier or a code, so a client branches on
                 *     `extensions.code` whatever it asks for. An SDK sets it once for the client
                 *     rather than taking it on each call.
                 * @example fr-CH, fr;q=0.9, en;q=0.8
                 */
                "Accept-Language"?: components["parameters"]["AcceptLanguageHeader"] | undefined;
            } | undefined;
            path: {
                /**
                 * @description Overlay slug, such as `wind` or `snowdepth`. It is the `slug` this API's
                 *     `getTileLayers`, and the Map Studio API's `getLayers`, report for each
                 *     overlay, and it carries that field's shape
                 *     exactly: lowercase letters, digits and single hyphens. Which overlays a
                 *     publishable key or a share token may draw is set by the organization's
                 *     overlay allowlist safety rule, and an overlay outside it answers 403 rather
                 *     than 404. The allowlist starts empty on a new organization, which admits no
                 *     overlay, so every slug answers 403 under a key until the allowlist names
                 *     slugs or `*`, which Mountaya sets as the organization's agreement states.
                 *     From Mountaya's web application the studio scope `organization_id` names
                 *     decides instead, and an overlay outside it answers 403 as well. Read the
                 *     matching specification endpoint for the ones it serves.
                 * @example wind
                 */
                overlay: components["parameters"]["OverlayPath"];
                /**
                 * @description Zoom level. Higher values show more detail over a smaller area. On a
                 *     publishable-key request for anything but the base map (a terrain's tiles,
                 *     the tiles of the sources its style draws and the elevation raster's), the
                 *     organization's zoom-bounds safety rule narrows the accepted range, and a `z`
                 *     outside it is a 400 naming `z`, so a structurally valid value can still be
                 *     refused. Each layer's `zoom_min` and `zoom_max` in the specification say
                 *     where a map should ask for tiles; they are not a refusal. A specification served to a publishable key reports them
                 *     already narrowed to that rule, so a map that follows it asks only for a `z`
                 *     the rule accepts.
                 * @example 12
                 */
                z: components["parameters"]["ZPath"];
                /**
                 * @description Tile column index at the given zoom level, from 0 to 2^z - 1 inclusive.
                 *     An index at or past 2^z addresses no tile and is a `400` naming `x`,
                 *     as a negative or non-integer one is, so an index computed wrongly is
                 *     refused before anything is drawn or fetched for it.
                 * @example 2126
                 */
                x: components["parameters"]["XPath"];
                /**
                 * @description Tile row index at the given zoom level, from 0 to 2^z - 1 inclusive.
                 *     An index at or past 2^z addresses no tile and is a `400` naming `y`,
                 *     as a negative or non-integer one is, so an index computed wrongly is
                 *     refused before anything is drawn or fetched for it.
                 * @example 1458
                 */
                y: components["parameters"]["YPath"];
            };
            cookie?: undefined;
        };
        requestBody?: undefined;
        responses: {
            /**
             * @description Tile data for the requested `{z}/{x}/{y}` tile. Vector overlays
             *     (weather, snow and POIs) return a Mapbox Vector Tile
             *     (`application/x-protobuf`); raster overlays (hillshade, slope steepness
             *     and aspect/slope) return an image, WebP (`image/webp`) or PNG
             *     (`image/png`) as the `Content-Type` header says. Which kind an overlay
             *     serves is given by its source `type` in the specification. A square its
             *     upstream holds no tile on is a zero-length vector tile for a vector
             *     overlay, which is a valid empty one, and a `404` for a raster one.
             */
            200: {
                headers: {
                    /**
                     * @description `public, max-age=300` on a publishable-key request: an overlay
                     *     carries no organization's data. Every response that carries it also
                     *     carries `Vary` naming `Origin`, `X-API-Key`, `X-Session-Token` and
                     *     `X-Share-Token`, so a shared cache never hands one credential's
                     *     answer to another.
                     */
                    "Cache-Control"?: string | undefined;
                    "RateLimit-Policy": components["headers"]["RateLimitPolicy"];
                    RateLimit: components["headers"]["RateLimit"];
                    "X-Request-Id": components["headers"]["XRequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/x-protobuf": string;
                    "image/png": string;
                    "image/webp": string;
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthorized"];
            /**
             * @description A publishable-key request from an organization whose entitlements do not
             *     grant the capability the request needs: `tiles`, or `publishing` on a
             *     request from a page on Mountaya's own domain. Both are granted by the
             *     organization's agreement with Mountaya, so this clears when the
             *     agreement changes rather than when the request does. No tile and no
             *     specification is served for it. The capability is checked before the
             *     key's scope, so a key that lacks the scope as well is answered this
             *     rather than a `403`. It is not a permissions failure and does not
             *     clear by changing the request. A share-token request is never answered
             *     with this status: a share link is never refused for a capability.
             */
            402: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PaymentRequiredResponse"];
                };
            };
            /**
             * @description The credential is valid and this operation is not open to it: the key
             *     does not carry the scope the request needs (`tiles`, or `publishing` on a
             *     request from a page on Mountaya's own domain), or the request's page is
             *     not an allowed one: under a key, one outside the organization's allowed
             *     domains, and under a share token, any page not on Mountaya's own domain.
             *     An overlay outside the organization's overlay allowlist is refused here
             *     as well, under a key or a share token. The allowlist starts empty on a
             *     new organization, which admits no overlay, so every overlay is refused
             *     here until it names slugs or `*`, which Mountaya sets as the
             *     organization's agreement states. So is an `organization_id` naming an
             *     organization other than the credential's own, whether or not it
             *     exists, and, from Mountaya's web application, an overlay outside the
             *     studio scope `organization_id` names: every overlay but the points of
             *     interest in the person's own space, or in an organization that does
             *     not hold Map Studio.
             *     On an overlay that varies with time, so is a `timestamp` more than 15
             *     minutes from the current instant when the organization's overlay time
             *     control does not allow one, a refusal that holds for a publishable key
             *     and a share token alike. A request from Mountaya's web application,
             *     drawing in a space the person belongs to, is held to no time control.
             */
            403: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ForbiddenResponse"];
                };
            };
            /**
             * @description No overlay is published under that slug, or the slug names a raster
             *     overlay whose upstream holds no tile on that square, in whose place a
             *     renderer draws the parent tile. An overlay that exists but is
             *     not on the organization's allowlist is a 403 rather than this, so the
             *     two questions stay apart. From Mountaya's web application, an
             *     `organization_id` naming an organization the person is not a member
             *     of, or one that does not exist, is answered this as well. The tile coordinates, the `timestamp` and,
             *     under a key, the organization's zoom bounds and geographic boundaries
             *     are checked before the slug, so a request failing one of those is a
             *     `400` even when the slug names no overlay.
             */
            404: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["NotFoundResponse"];
                };
            };
            /**
             * @description The path takes `GET`, `HEAD`, which answers the headers a `GET` would
             *     with no body, and `OPTIONS` as a CORS preflight, and nothing else.
             *     Every route on this surface reads, so a write method is refused before
             *     the credential is even looked at, which is why this answers ahead of
             *     `401`. The `Allow` response header names the methods the path does
             *     take.
             */
            405: {
                headers: {
                    Allow: components["headers"]["Allow"];
                    "X-Request-Id": components["headers"]["XRequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["MethodNotAllowedResponse"];
                };
            };
            429: components["responses"]["TooManyRequests"];
            500: components["responses"]["InternalError"];
            504: components["responses"]["GatewayTimeout"];
        };
    };
    getItinerariesSpecification: {
        parameters: {
            query?: undefined;
            header?: {
                /**
                 * @description The languages the caller reads, as an HTTP language preference list. It
                 *     selects the language of each error `message`, and of the names a read
                 *     localizes, from the languages Mountaya translates into; a language it does
                 *     not translate into, or no header at all, is answered in English. It never
                 *     changes a shape, an identifier or a code, so a client branches on
                 *     `extensions.code` whatever it asks for. An SDK sets it once for the client
                 *     rather than taking it on each call.
                 * @example fr-CH, fr;q=0.9, en;q=0.8
                 */
                "Accept-Language"?: components["parameters"]["AcceptLanguageHeader"] | undefined;
            } | undefined;
            path?: undefined;
            cookie?: undefined;
        };
        requestBody?: undefined;
        responses: {
            /**
             * @description Tile specification: the sources and render-layers to register before the
             *     map starts fetching these itineraries' `{z}/{x}/{y}` tiles.
             */
            200: {
                headers: {
                    /**
                     * @description `public, max-age=300` when the request is answered from published
                     *     snapshots of public itineraries alone, which is what a publishable
                     *     key alone, or with a session token minted without `user_id`, is
                     *     served; `private` when a session token naming a member brings
                     *     drafts and private itineraries into it. Every response that
                     *     carries it also carries `Vary` naming `Origin`, `X-API-Key`,
                     *     `X-Session-Token` and `X-Share-Token`, so a shared cache never
                     *     hands one credential's answer to another.
                     */
                    "Cache-Control"?: string | undefined;
                    "RateLimit-Policy": components["headers"]["RateLimitPolicy"];
                    RateLimit: components["headers"]["RateLimit"];
                    "X-Request-Id": components["headers"]["XRequestId"];
                    [name: string]: unknown;
                };
                content: {
                    /**
                     * @example {
                     *       "data": {
                     *         "sources": [
                     *           {
                     *             "attribution": "<a href=\"https://mountaya.com/\" target=\"_blank\">&copy; Mountaya</a>",
                     *             "id": "9a1b2c3d-4e5f-4a6b-8c7d-0e1f2a3b4c5d",
                     *             "zoom_min": 5,
                     *             "zoom_max": 18,
                     *             "type": "vector",
                     *             "tiles": [
                     *               "https://tiles.mountaya.com/v1/itineraries/{z}/{x}/{y}"
                     *             ],
                     *             "layers": [
                     *               {
                     *                 "id": "itineraries/9a1b2c3d-4e5f-4a6b-8c7d-0e1f2a3b4c5d/lines-casing",
                     *                 "key": "",
                     *                 "type": "line",
                     *                 "source": "9a1b2c3d-4e5f-4a6b-8c7d-0e1f2a3b4c5d",
                     *                 "source_layer": "itinerary_lines",
                     *                 "zoom_min": 5,
                     *                 "zoom_max": 18,
                     *                 "layout": {
                     *                   "line-cap": "round",
                     *                   "line-join": "round"
                     *                 },
                     *                 "paint": {
                     *                   "line-color": "#ffffff",
                     *                   "line-opacity": 0.9,
                     *                   "line-width": [
                     *                     "interpolate",
                     *                     [
                     *                       "linear"
                     *                     ],
                     *                     [
                     *                       "zoom"
                     *                     ],
                     *                     7,
                     *                     4,
                     *                     10,
                     *                     4,
                     *                     13,
                     *                     5,
                     *                     16,
                     *                     7
                     *                   ]
                     *                 }
                     *               },
                     *               {
                     *                 "id": "itineraries/9a1b2c3d-4e5f-4a6b-8c7d-0e1f2a3b4c5d/lines",
                     *                 "key": "",
                     *                 "type": "line",
                     *                 "source": "9a1b2c3d-4e5f-4a6b-8c7d-0e1f2a3b4c5d",
                     *                 "source_layer": "itinerary_lines",
                     *                 "zoom_min": 5,
                     *                 "zoom_max": 18,
                     *                 "filter": [
                     *                   "!=",
                     *                   [
                     *                     "get",
                     *                     "dashed"
                     *                   ],
                     *                   true
                     *                 ],
                     *                 "layout": {
                     *                   "line-cap": "round",
                     *                   "line-join": "round"
                     *                 },
                     *                 "paint": {
                     *                   "line-color": [
                     *                     "coalesce",
                     *                     [
                     *                       "get",
                     *                       "color"
                     *                     ],
                     *                     "#1c7ed6"
                     *                   ],
                     *                   "line-width": [
                     *                     "interpolate",
                     *                     [
                     *                       "linear"
                     *                     ],
                     *                     [
                     *                       "zoom"
                     *                     ],
                     *                     7,
                     *                     2,
                     *                     10,
                     *                     2,
                     *                     13,
                     *                     3,
                     *                     16,
                     *                     5
                     *                   ]
                     *                 }
                     *               },
                     *               {
                     *                 "id": "itineraries/9a1b2c3d-4e5f-4a6b-8c7d-0e1f2a3b4c5d/lines-dashed",
                     *                 "key": "",
                     *                 "type": "line",
                     *                 "source": "9a1b2c3d-4e5f-4a6b-8c7d-0e1f2a3b4c5d",
                     *                 "source_layer": "itinerary_lines",
                     *                 "zoom_min": 5,
                     *                 "zoom_max": 18,
                     *                 "filter": [
                     *                   "==",
                     *                   [
                     *                     "get",
                     *                     "dashed"
                     *                   ],
                     *                   true
                     *                 ],
                     *                 "layout": {
                     *                   "line-cap": "round",
                     *                   "line-join": "round"
                     *                 },
                     *                 "paint": {
                     *                   "line-color": [
                     *                     "coalesce",
                     *                     [
                     *                       "get",
                     *                       "color"
                     *                     ],
                     *                     "#1c7ed6"
                     *                   ],
                     *                   "line-dasharray": [
                     *                     2,
                     *                     2
                     *                   ],
                     *                   "line-width": [
                     *                     "interpolate",
                     *                     [
                     *                       "linear"
                     *                     ],
                     *                     [
                     *                       "zoom"
                     *                     ],
                     *                     7,
                     *                     2,
                     *                     10,
                     *                     2,
                     *                     13,
                     *                     3,
                     *                     16,
                     *                     5
                     *                   ]
                     *                 }
                     *               },
                     *               {
                     *                 "id": "itineraries/9a1b2c3d-4e5f-4a6b-8c7d-0e1f2a3b4c5d/points",
                     *                 "paint": null,
                     *                 "key": "",
                     *                 "type": "symbol",
                     *                 "source": "9a1b2c3d-4e5f-4a6b-8c7d-0e1f2a3b4c5d",
                     *                 "source_layer": "itinerary_points",
                     *                 "zoom_min": 9,
                     *                 "zoom_max": 18,
                     *                 "layout": {
                     *                   "icon-allow-overlap": true,
                     *                   "icon-anchor": "center",
                     *                   "icon-image": [
                     *                     "concat",
                     *                     "section-icon-",
                     *                     [
                     *                       "coalesce",
                     *                       [
                     *                         "get",
                     *                         "icon"
                     *                       ],
                     *                       "map-pin"
                     *                     ],
                     *                     "-",
                     *                     [
                     *                       "downcase",
                     *                       [
                     *                         "slice",
                     *                         [
                     *                           "coalesce",
                     *                           [
                     *                             "get",
                     *                             "color"
                     *                           ],
                     *                           "#3b82f6"
                     *                         ],
                     *                         1
                     *                       ]
                     *                     ]
                     *                   ],
                     *                   "icon-size": 0.7
                     *                 }
                     *               }
                     *             ]
                     *           }
                     *         ]
                     *       }
                     *     }
                     */
                    "application/json": components["schemas"]["OkResponse"] & {
                        data: components["schemas"]["TileSpecification"];
                    };
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthorized"];
            /**
             * @description A publishable-key request from an organization whose entitlements do not
             *     grant the capability the request needs: `tiles`, or `publishing` on a
             *     request from a page on Mountaya's own domain. Both are granted by the
             *     organization's agreement with Mountaya, so this clears when the
             *     agreement changes rather than when the request does. No tile and no
             *     specification is served for it. The capability is checked before the
             *     key's scope, so a key that lacks the scope as well is answered this
             *     rather than a `403`. It is not a permissions failure and does not
             *     clear by changing the request. A share-token request is never answered
             *     with this status: a share link is never refused for a capability.
             */
            402: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PaymentRequiredResponse"];
                };
            };
            /**
             * @description The credential is valid and this operation is not open to it: the key
             *     does not carry the scope the request needs (`tiles`, or `publishing` on a
             *     request from a page on Mountaya's own domain), or the request's page is
             *     not an allowed one: under a key, one outside the organization's allowed
             *     domains, and under a share token, any page not on Mountaya's own domain.
             *     A share token is otherwise never refused here: the specification
             *     describes layers rather than content, and is served to it as to any
             *     caller.
             */
            403: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ForbiddenResponse"];
                };
            };
            /**
             * @description The path takes `GET`, `HEAD`, which answers the headers a `GET` would
             *     with no body, and `OPTIONS` as a CORS preflight, and nothing else.
             *     Every route on this surface reads, so a write method is refused before
             *     the credential is even looked at, which is why this answers ahead of
             *     `401`. The `Allow` response header names the methods the path does
             *     take.
             */
            405: {
                headers: {
                    Allow: components["headers"]["Allow"];
                    "X-Request-Id": components["headers"]["XRequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["MethodNotAllowedResponse"];
                };
            };
            429: components["responses"]["TooManyRequests"];
            500: components["responses"]["InternalError"];
            504: components["responses"]["GatewayTimeout"];
        };
    };
    getItinerariesTile: {
        parameters: {
            query?: {
                /**
                 * @description Reads the published snapshot rather than the draft. `published` is the only
                 *     accepted value: there is deliberately no `draft` spelling, because the param
                 *     only ever narrows what the caller is served. An unrecognized value is rejected
                 *     with a validation error rather than silently ignored. A read of one itinerary,
                 *     or of one zone, refuses it with `403` when it is personal, owned by no
                 *     organization, to the person whose it is: the published surface is what a
                 *     video and an embed are made of, and a personal itinerary or zone makes
                 *     neither. Every other caller reads a personal itinerary or zone as published,
                 *     and since one is never published it is answered as one that does not exist.
                 * @example published
                 */
                surface?: components["parameters"]["SurfaceQuery"] | undefined;
                /**
                 * @description The studio scope the map draws in, named by the organization's identifier. A
                 *     value that is not a UUID in its canonical form, or the nil UUID, is a `400`
                 *     naming `organization_id`.
                 *
                 *     Under a publishable key or a share token it may name only the credential's
                 *     own organization: any other identifier is a `403`, whether or not it exists.
                 *     It changes nothing but being echoed, so a request sending it is answered as
                 *     one that omits it, and every URL template an answer returns under
                 *     `sources[].tiles` for a layer that takes it carries the same
                 *     `organization_id`.
                 *
                 *     A request from Mountaya's web application, which carries the person's own
                 *     session rather than a key or a share token, uses it to choose the scope it
                 *     draws in. Omitted, the scope is the person's own space, which has no
                 *     identifier of its own to send. Naming an organization the person is a member
                 *     of makes that organization the scope. Any other identifier, an organization
                 *     the person is not a member of or one that does not exist, is a `404`, so the
                 *     parameter cannot be used to learn which organizations exist.
                 *
                 *     What a scope draws depends on the layer. The overlays served under a key or a
                 *     share token are the ones the organization's overlay allowlist admits. From
                 *     Mountaya's web application, the person's own space draws the points of
                 *     interest alone, and an organization draws every overlay when it holds Map
                 *     Studio and the points of interest alone when it does not, an overlay outside
                 *     the scope being a `403`. The itinerary and zone tiles draw what the scope
                 *     holds: in the person's own space, their own itineraries and zones, which
                 *     belong to no organization, and in an organization, its itineraries and zones,
                 *     never those of another space the person belongs to.
                 * @example d5a83e17-92c6-4b0f-a7d3-1e6482f9c05b
                 */
                organization_id?: components["parameters"]["OrganizationIdQuery"] | undefined;
            } | undefined;
            header?: {
                /**
                 * @description The languages the caller reads, as an HTTP language preference list. It
                 *     selects the language of each error `message`, and of the names a read
                 *     localizes, from the languages Mountaya translates into; a language it does
                 *     not translate into, or no header at all, is answered in English. It never
                 *     changes a shape, an identifier or a code, so a client branches on
                 *     `extensions.code` whatever it asks for. An SDK sets it once for the client
                 *     rather than taking it on each call.
                 * @example fr-CH, fr;q=0.9, en;q=0.8
                 */
                "Accept-Language"?: components["parameters"]["AcceptLanguageHeader"] | undefined;
            } | undefined;
            path: {
                /**
                 * @description Zoom level. Higher values show more detail over a smaller area. On a
                 *     publishable-key request for anything but the base map (a terrain's tiles,
                 *     the tiles of the sources its style draws and the elevation raster's), the
                 *     organization's zoom-bounds safety rule narrows the accepted range, and a `z`
                 *     outside it is a 400 naming `z`, so a structurally valid value can still be
                 *     refused. Each layer's `zoom_min` and `zoom_max` in the specification say
                 *     where a map should ask for tiles; they are not a refusal. A specification served to a publishable key reports them
                 *     already narrowed to that rule, so a map that follows it asks only for a `z`
                 *     the rule accepts.
                 * @example 12
                 */
                z: components["parameters"]["ZPath"];
                /**
                 * @description Tile column index at the given zoom level, from 0 to 2^z - 1 inclusive.
                 *     An index at or past 2^z addresses no tile and is a `400` naming `x`,
                 *     as a negative or non-integer one is, so an index computed wrongly is
                 *     refused before anything is drawn or fetched for it.
                 * @example 2126
                 */
                x: components["parameters"]["XPath"];
                /**
                 * @description Tile row index at the given zoom level, from 0 to 2^z - 1 inclusive.
                 *     An index at or past 2^z addresses no tile and is a `400` naming `y`,
                 *     as a negative or non-integer one is, so an index computed wrongly is
                 *     refused before anything is drawn or fetched for it.
                 * @example 1458
                 */
                y: components["parameters"]["YPath"];
            };
            cookie?: undefined;
        };
        requestBody?: undefined;
        responses: {
            /**
             * @description Mapbox Vector Tile (MVT) binary for the requested `{z}/{x}/{y}` tile.
             *     Empty (zero-length) when no features fall inside the tile.
             */
            200: {
                headers: {
                    /**
                     * @description `public, max-age=300` when the tile holds published snapshots of
                     *     public itineraries alone, which is what a publishable key alone, or
                     *     with a session token minted without `user_id`, is served; `private`
                     *     when a session token naming a member brings drafts and private
                     *     itineraries into it, and on every request from Mountaya's web
                     *     application, whose tile follows the person and the scope
                     *     `organization_id` names. Every response that carries it also carries
                     *     `Vary` naming `Origin`, `X-API-Key`, `X-Session-Token` and
                     *     `X-Share-Token`, so a shared cache never hands one credential's
                     *     answer to another.
                     */
                    "Cache-Control"?: string | undefined;
                    "RateLimit-Policy": components["headers"]["RateLimitPolicy"];
                    RateLimit: components["headers"]["RateLimit"];
                    "X-Request-Id": components["headers"]["XRequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/x-protobuf": string;
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthorized"];
            /**
             * @description A publishable-key request from an organization whose entitlements do not
             *     grant the capability the request needs: `tiles`, or `publishing` on a
             *     request from a page on Mountaya's own domain. Both are granted by the
             *     organization's agreement with Mountaya, so this clears when the
             *     agreement changes rather than when the request does. No tile and no
             *     specification is served for it. The capability is checked before the
             *     key's scope, so a key that lacks the scope as well is answered this
             *     rather than a `403`. It is not a permissions failure and does not
             *     clear by changing the request. A share-token request is never answered
             *     with this status: a share link is never refused for a capability.
             */
            402: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PaymentRequiredResponse"];
                };
            };
            /**
             * @description The credential is valid and this operation is not open to it: the key
             *     does not carry the scope the request needs (`tiles`, or `publishing` on a
             *     request from a page on Mountaya's own domain), or the request's page is
             *     not an allowed one: under a key, one outside the organization's allowed
             *     domains, and under a share token, any page not on Mountaya's own domain.
             *     So is an `organization_id` naming an organization other than the
             *     credential's own, whether or not it exists. A share token is otherwise
             *     never refused here: this aggregate answers it empty rather than
             *     refusing it.
             */
            403: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ForbiddenResponse"];
                };
            };
            /**
             * @description Answered only from Mountaya's web application: `organization_id` names
             *     an organization the person is not a member of, or one that does not
             *     exist. The two answer alike, so the parameter cannot be used to learn
             *     which organizations exist. Under a publishable key or a share token an
             *     identifier other than the credential's own organization is a `403`
             *     instead, whether or not it exists. The tile coordinates are checked
             *     first, so a request failing them is a `400` whatever it names.
             */
            404: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["NotFoundResponse"];
                };
            };
            /**
             * @description The path takes `GET`, `HEAD`, which answers the headers a `GET` would
             *     with no body, and `OPTIONS` as a CORS preflight, and nothing else.
             *     Every route on this surface reads, so a write method is refused before
             *     the credential is even looked at, which is why this answers ahead of
             *     `401`. The `Allow` response header names the methods the path does
             *     take.
             */
            405: {
                headers: {
                    Allow: components["headers"]["Allow"];
                    "X-Request-Id": components["headers"]["XRequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["MethodNotAllowedResponse"];
                };
            };
            429: components["responses"]["TooManyRequests"];
            500: components["responses"]["InternalError"];
            504: components["responses"]["GatewayTimeout"];
        };
    };
    getItinerarySpecification: {
        parameters: {
            query?: undefined;
            header?: {
                /**
                 * @description The languages the caller reads, as an HTTP language preference list. It
                 *     selects the language of each error `message`, and of the names a read
                 *     localizes, from the languages Mountaya translates into; a language it does
                 *     not translate into, or no header at all, is answered in English. It never
                 *     changes a shape, an identifier or a code, so a client branches on
                 *     `extensions.code` whatever it asks for. An SDK sets it once for the client
                 *     rather than taking it on each call.
                 * @example fr-CH, fr;q=0.9, en;q=0.8
                 */
                "Accept-Language"?: components["parameters"]["AcceptLanguageHeader"] | undefined;
            } | undefined;
            path: {
                /**
                 * @description Identifier of the itinerary the operation acts on. An itinerary this
                 *     credential does not reach is a 404 rather than a 403, and so is one that does
                 *     not exist, so the parameter cannot be used to learn which itinerary ids exist.
                 * @example 9c2a7f60-1d4b-4e83-a5c7-6f0b8e91d245
                 */
                itinerary_id: components["parameters"]["ItineraryIdPath"];
            };
            cookie?: undefined;
        };
        requestBody?: undefined;
        responses: {
            /**
             * @description Tile specification: the sources and render-layers to register before the
             *     map starts fetching this resource's `{z}/{x}/{y}` tiles.
             */
            200: {
                headers: {
                    /**
                     * @description `public, max-age=300` when the itinerary is public and the response
                     *     is its published snapshot; `private` for a draft or a private
                     *     itinerary. Every response that carries it also carries `Vary` naming
                     *     `Origin`, `X-API-Key`, `X-Session-Token` and `X-Share-Token`, so a
                     *     shared cache never hands one credential's answer to another.
                     */
                    "Cache-Control"?: string | undefined;
                    "RateLimit-Policy": components["headers"]["RateLimitPolicy"];
                    RateLimit: components["headers"]["RateLimit"];
                    "X-Request-Id": components["headers"]["XRequestId"];
                    [name: string]: unknown;
                };
                content: {
                    /**
                     * @example {
                     *       "data": {
                     *         "sources": [
                     *           {
                     *             "attribution": "<a href=\"https://mountaya.com/\" target=\"_blank\">&copy; Mountaya</a>",
                     *             "id": "b3f2a1c4-5d67-4e89-a0b1-c2d3e4f56789",
                     *             "zoom_min": 5,
                     *             "zoom_max": 18,
                     *             "type": "vector",
                     *             "tiles": [
                     *               "https://tiles.mountaya.com/v1/itineraries/b3f2a1c4-5d67-4e89-a0b1-c2d3e4f56789/{z}/{x}/{y}"
                     *             ],
                     *             "layers": [
                     *               {
                     *                 "id": "itineraries/b3f2a1c4-5d67-4e89-a0b1-c2d3e4f56789/lines-casing",
                     *                 "key": "",
                     *                 "type": "line",
                     *                 "source": "b3f2a1c4-5d67-4e89-a0b1-c2d3e4f56789",
                     *                 "source_layer": "itinerary_lines",
                     *                 "zoom_min": 5,
                     *                 "zoom_max": 18,
                     *                 "layout": {
                     *                   "line-cap": "round",
                     *                   "line-join": "round"
                     *                 },
                     *                 "paint": {
                     *                   "line-color": "#ffffff",
                     *                   "line-opacity": 0.9,
                     *                   "line-width": [
                     *                     "interpolate",
                     *                     [
                     *                       "linear"
                     *                     ],
                     *                     [
                     *                       "zoom"
                     *                     ],
                     *                     7,
                     *                     4,
                     *                     10,
                     *                     4,
                     *                     13,
                     *                     5,
                     *                     16,
                     *                     7
                     *                   ]
                     *                 }
                     *               },
                     *               {
                     *                 "id": "itineraries/b3f2a1c4-5d67-4e89-a0b1-c2d3e4f56789/lines",
                     *                 "key": "",
                     *                 "type": "line",
                     *                 "source": "b3f2a1c4-5d67-4e89-a0b1-c2d3e4f56789",
                     *                 "source_layer": "itinerary_lines",
                     *                 "zoom_min": 5,
                     *                 "zoom_max": 18,
                     *                 "filter": [
                     *                   "!=",
                     *                   [
                     *                     "get",
                     *                     "dashed"
                     *                   ],
                     *                   true
                     *                 ],
                     *                 "layout": {
                     *                   "line-cap": "round",
                     *                   "line-join": "round"
                     *                 },
                     *                 "paint": {
                     *                   "line-color": [
                     *                     "coalesce",
                     *                     [
                     *                       "get",
                     *                       "color"
                     *                     ],
                     *                     "#1c7ed6"
                     *                   ],
                     *                   "line-width": [
                     *                     "interpolate",
                     *                     [
                     *                       "linear"
                     *                     ],
                     *                     [
                     *                       "zoom"
                     *                     ],
                     *                     7,
                     *                     2,
                     *                     10,
                     *                     2,
                     *                     13,
                     *                     3,
                     *                     16,
                     *                     5
                     *                   ]
                     *                 }
                     *               },
                     *               {
                     *                 "id": "itineraries/b3f2a1c4-5d67-4e89-a0b1-c2d3e4f56789/lines-dashed",
                     *                 "key": "",
                     *                 "type": "line",
                     *                 "source": "b3f2a1c4-5d67-4e89-a0b1-c2d3e4f56789",
                     *                 "source_layer": "itinerary_lines",
                     *                 "zoom_min": 5,
                     *                 "zoom_max": 18,
                     *                 "filter": [
                     *                   "==",
                     *                   [
                     *                     "get",
                     *                     "dashed"
                     *                   ],
                     *                   true
                     *                 ],
                     *                 "layout": {
                     *                   "line-cap": "round",
                     *                   "line-join": "round"
                     *                 },
                     *                 "paint": {
                     *                   "line-color": [
                     *                     "coalesce",
                     *                     [
                     *                       "get",
                     *                       "color"
                     *                     ],
                     *                     "#1c7ed6"
                     *                   ],
                     *                   "line-dasharray": [
                     *                     2,
                     *                     2
                     *                   ],
                     *                   "line-width": [
                     *                     "interpolate",
                     *                     [
                     *                       "linear"
                     *                     ],
                     *                     [
                     *                       "zoom"
                     *                     ],
                     *                     7,
                     *                     2,
                     *                     10,
                     *                     2,
                     *                     13,
                     *                     3,
                     *                     16,
                     *                     5
                     *                   ]
                     *                 }
                     *               },
                     *               {
                     *                 "id": "itineraries/b3f2a1c4-5d67-4e89-a0b1-c2d3e4f56789/points",
                     *                 "paint": null,
                     *                 "key": "",
                     *                 "type": "symbol",
                     *                 "source": "b3f2a1c4-5d67-4e89-a0b1-c2d3e4f56789",
                     *                 "source_layer": "itinerary_points",
                     *                 "zoom_min": 9,
                     *                 "zoom_max": 18,
                     *                 "layout": {
                     *                   "icon-allow-overlap": true,
                     *                   "icon-anchor": "center",
                     *                   "icon-image": [
                     *                     "concat",
                     *                     "section-icon-",
                     *                     [
                     *                       "coalesce",
                     *                       [
                     *                         "get",
                     *                         "icon"
                     *                       ],
                     *                       "map-pin"
                     *                     ],
                     *                     "-",
                     *                     [
                     *                       "downcase",
                     *                       [
                     *                         "slice",
                     *                         [
                     *                           "coalesce",
                     *                           [
                     *                             "get",
                     *                             "color"
                     *                           ],
                     *                           "#3b82f6"
                     *                         ],
                     *                         1
                     *                       ]
                     *                     ]
                     *                   ],
                     *                   "icon-size": 0.7
                     *                 }
                     *               }
                     *             ]
                     *           }
                     *         ]
                     *       }
                     *     }
                     */
                    "application/json": components["schemas"]["OkResponse"] & {
                        data: components["schemas"]["TileSpecification"];
                    };
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthorized"];
            /**
             * @description A publishable-key request from an organization whose entitlements do not
             *     grant the capability the request needs: `tiles`, or `publishing` on a
             *     request from a page on Mountaya's own domain. Both are granted by the
             *     organization's agreement with Mountaya, so this clears when the
             *     agreement changes rather than when the request does. No tile and no
             *     specification is served for it. The capability is checked before the
             *     key's scope, so a key that lacks the scope as well is answered this
             *     rather than a `403`. It is not a permissions failure and does not
             *     clear by changing the request. A share-token request is never answered
             *     with this status: a share link is never refused for a capability.
             */
            402: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PaymentRequiredResponse"];
                };
            };
            /**
             * @description The credential is valid and this operation is not open to it: the key
             *     does not carry the scope the request needs (`tiles`, or `publishing` on a
             *     request from a page on Mountaya's own domain), or the request's page is
             *     not an allowed one: under a key, one outside the organization's allowed
             *     domains, and under a share token, any page not on Mountaya's own domain.
             *     A share token used outside its grant is not refused here: it is a `404`,
             *     exactly as a resource that does not exist is.
             */
            403: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ForbiddenResponse"];
                };
            };
            /**
             * @description No itinerary with that identifier is reachable: either none exists, or
             *     this credential does not reach it. The two answer alike, so this status
             *     cannot be used to learn which itinerary ids exist. So does an itinerary
             *     that has never been published, or has been taken down, or whose
             *     organization's agreement does not include Map Publishing, when this
             *     credential reads it as published rather than as its draft: the
             *     specification answers it as the itinerary's own read does, so it never
             *     describes tiles for an itinerary that read answers as absent.
             */
            404: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["NotFoundResponse"];
                };
            };
            /**
             * @description The path takes `GET`, `HEAD`, which answers the headers a `GET` would
             *     with no body, and `OPTIONS` as a CORS preflight, and nothing else.
             *     Every route on this surface reads, so a write method is refused before
             *     the credential is even looked at, which is why this answers ahead of
             *     `401`. The `Allow` response header names the methods the path does
             *     take.
             */
            405: {
                headers: {
                    Allow: components["headers"]["Allow"];
                    "X-Request-Id": components["headers"]["XRequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["MethodNotAllowedResponse"];
                };
            };
            429: components["responses"]["TooManyRequests"];
            500: components["responses"]["InternalError"];
            504: components["responses"]["GatewayTimeout"];
        };
    };
    getItineraryTile: {
        parameters: {
            query?: {
                /**
                 * @description Opaque change-feed token from the collaboration event stream. It never
                 *     changes what is drawn: the tile is always the latest content. It changes
                 *     only how the response may be cached: a draft's response to a URL carrying
                 *     a token may be kept for good when the tile was cut from the version of
                 *     the itinerary's tiles the server holds, and is `private` otherwise, while
                 *     a published snapshot's is cached as it would be without one (see the
                 *     `Cache-Control` response header), and an
                 *     itinerary's tokens only move forward, so every peer that asks for the same
                 *     `?revision=<token>` URL after a change event asks for a URL no cache has
                 *     seen before. Accepted syntax is a plain integer or an event stream id (two
                 *     integers joined by a hyphen, e.g. `1720512345678-0`), at most 64
                 *     characters.
                 * @example 128-3
                 */
                revision?: string | undefined;
                /**
                 * @description Reads the published snapshot rather than the draft. `published` is the only
                 *     accepted value: there is deliberately no `draft` spelling, because the param
                 *     only ever narrows what the caller is served. An unrecognized value is rejected
                 *     with a validation error rather than silently ignored. A read of one itinerary,
                 *     or of one zone, refuses it with `403` when it is personal, owned by no
                 *     organization, to the person whose it is: the published surface is what a
                 *     video and an embed are made of, and a personal itinerary or zone makes
                 *     neither. Every other caller reads a personal itinerary or zone as published,
                 *     and since one is never published it is answered as one that does not exist.
                 * @example published
                 */
                surface?: components["parameters"]["SurfaceQuery"] | undefined;
            } | undefined;
            header?: {
                /**
                 * @description The languages the caller reads, as an HTTP language preference list. It
                 *     selects the language of each error `message`, and of the names a read
                 *     localizes, from the languages Mountaya translates into; a language it does
                 *     not translate into, or no header at all, is answered in English. It never
                 *     changes a shape, an identifier or a code, so a client branches on
                 *     `extensions.code` whatever it asks for. An SDK sets it once for the client
                 *     rather than taking it on each call.
                 * @example fr-CH, fr;q=0.9, en;q=0.8
                 */
                "Accept-Language"?: components["parameters"]["AcceptLanguageHeader"] | undefined;
            } | undefined;
            path: {
                /**
                 * @description Identifier of the itinerary the operation acts on. An itinerary this
                 *     credential does not reach is a 404 rather than a 403, and so is one that does
                 *     not exist, so the parameter cannot be used to learn which itinerary ids exist.
                 * @example 9c2a7f60-1d4b-4e83-a5c7-6f0b8e91d245
                 */
                itinerary_id: components["parameters"]["ItineraryIdPath"];
                /**
                 * @description Zoom level. Higher values show more detail over a smaller area. On a
                 *     publishable-key request for anything but the base map (a terrain's tiles,
                 *     the tiles of the sources its style draws and the elevation raster's), the
                 *     organization's zoom-bounds safety rule narrows the accepted range, and a `z`
                 *     outside it is a 400 naming `z`, so a structurally valid value can still be
                 *     refused. Each layer's `zoom_min` and `zoom_max` in the specification say
                 *     where a map should ask for tiles; they are not a refusal. A specification served to a publishable key reports them
                 *     already narrowed to that rule, so a map that follows it asks only for a `z`
                 *     the rule accepts.
                 * @example 12
                 */
                z: components["parameters"]["ZPath"];
                /**
                 * @description Tile column index at the given zoom level, from 0 to 2^z - 1 inclusive.
                 *     An index at or past 2^z addresses no tile and is a `400` naming `x`,
                 *     as a negative or non-integer one is, so an index computed wrongly is
                 *     refused before anything is drawn or fetched for it.
                 * @example 2126
                 */
                x: components["parameters"]["XPath"];
                /**
                 * @description Tile row index at the given zoom level, from 0 to 2^z - 1 inclusive.
                 *     An index at or past 2^z addresses no tile and is a `400` naming `y`,
                 *     as a negative or non-integer one is, so an index computed wrongly is
                 *     refused before anything is drawn or fetched for it.
                 * @example 1458
                 */
                y: components["parameters"]["YPath"];
            };
            cookie?: undefined;
        };
        requestBody?: undefined;
        responses: {
            /**
             * @description Mapbox Vector Tile (MVT) binary for the requested `{z}/{x}/{y}` tile.
             *     Empty (zero-length) when no features fall inside the tile. An itinerary
             *     this credential is served nothing of is the `404` below, never an empty
             *     tile.
             */
            200: {
                headers: {
                    /**
                     * @description For the published snapshot of a public itinerary, `public,
                     *     max-age=300`, and for that of a private one, `private`. A draft is
                     *     answered `private`, or `private, max-age=31536000, immutable` when
                     *     the request carries a `revision` token and the tile was cut from
                     *     the version of the itinerary's tiles the server holds for it, since
                     *     a given token is never requested again once a newer one exists, so
                     *     only the browser's own cache keeps it. A draft tile the server
                     *     could not tie to that version, as when the version cannot be read
                     *     at that moment, is answered `private` alone, token or not, so the
                     *     browser asks for it again rather than keeping it for good.
                     *     `immutable` is sent on a draft alone: a published snapshot is
                     *     cached as above whether or not the request carries a token. Every response that carries it also carries `Vary`
                     *     naming `Origin`, `X-API-Key`, `X-Session-Token` and
                     *     `X-Share-Token`, so a shared cache never hands one credential's
                     *     answer to another.
                     */
                    "Cache-Control"?: string | undefined;
                    "RateLimit-Policy": components["headers"]["RateLimitPolicy"];
                    RateLimit: components["headers"]["RateLimit"];
                    "X-Request-Id": components["headers"]["XRequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/x-protobuf": string;
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthorized"];
            /**
             * @description A publishable-key request from an organization whose entitlements do not
             *     grant the capability the request needs: `tiles`, or `publishing` on a
             *     request from a page on Mountaya's own domain. Both are granted by the
             *     organization's agreement with Mountaya, so this clears when the
             *     agreement changes rather than when the request does. No tile and no
             *     specification is served for it. The capability is checked before the
             *     key's scope, so a key that lacks the scope as well is answered this
             *     rather than a `403`. It is not a permissions failure and does not
             *     clear by changing the request. A share-token request is never answered
             *     with this status: a share link is never refused for a capability.
             */
            402: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PaymentRequiredResponse"];
                };
            };
            /**
             * @description The credential is valid and this operation is not open to it: the key
             *     does not carry the scope the request needs (`tiles`, or `publishing` on a
             *     request from a page on Mountaya's own domain), or the request's page is
             *     not an allowed one: under a key, one outside the organization's allowed
             *     domains, and under a share token, any page not on Mountaya's own domain.
             *     A share token used outside its grant is not refused here: it is a `404`,
             *     exactly as a resource that does not exist is.
             *     A request that passes `surface=published` for a personal itinerary, one
             *     owned by no organization, is refused here as well: see the description
             *     above.
             */
            403: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ForbiddenResponse"];
                };
            };
            /**
             * @description No itinerary with that identifier is reachable: either none exists, or
             *     this credential does not reach it. The two answer alike, so this status
             *     cannot be used to learn which itinerary ids exist. So does an itinerary
             *     that has never been published, or has been taken down, or whose
             *     organization's agreement does not include Map Publishing, when this
             *     credential reads it as published rather than as its draft: the tile
             *     answers it as the itinerary's own read does. A personal itinerary is
             *     never published, so it answers here to every caller but the person whose
             *     itinerary it is, with or without `surface=published`.
             */
            404: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["NotFoundResponse"];
                };
            };
            /**
             * @description The path takes `GET`, `HEAD`, which answers the headers a `GET` would
             *     with no body, and `OPTIONS` as a CORS preflight, and nothing else.
             *     Every route on this surface reads, so a write method is refused before
             *     the credential is even looked at, which is why this answers ahead of
             *     `401`. The `Allow` response header names the methods the path does
             *     take.
             */
            405: {
                headers: {
                    Allow: components["headers"]["Allow"];
                    "X-Request-Id": components["headers"]["XRequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["MethodNotAllowedResponse"];
                };
            };
            429: components["responses"]["TooManyRequests"];
            500: components["responses"]["InternalError"];
            504: components["responses"]["GatewayTimeout"];
        };
    };
    getCollectionSpecification: {
        parameters: {
            query?: {
                /**
                 * @description Reads the published snapshot rather than the draft. `published` is the only
                 *     accepted value: there is deliberately no `draft` spelling, because the param
                 *     only ever narrows what the caller is served. An unrecognized value is rejected
                 *     with a validation error rather than silently ignored. A read of one itinerary,
                 *     or of one zone, refuses it with `403` when it is personal, owned by no
                 *     organization, to the person whose it is: the published surface is what a
                 *     video and an embed are made of, and a personal itinerary or zone makes
                 *     neither. Every other caller reads a personal itinerary or zone as published,
                 *     and since one is never published it is answered as one that does not exist.
                 * @example published
                 */
                surface?: components["parameters"]["SurfaceQuery"] | undefined;
                /**
                 * @description Whether the collection's zones are part of the answer. On this route that
                 *     is the zone layers the specification declares.
                 *
                 *     It declares no `default`, and that is deliberate rather than an omission:
                 *     the value when the parameter is absent is the organization's own default for
                 *     this layer, clamped to its safety rules for a publishable-key caller, so
                 *     there is no one figure this document could publish. For a request from
                 *     Mountaya's web application, which names no organization of its own, that
                 *     organization is Mountaya's own, and its default is not clamped. Sending it
                 *     explicitly is the way to decide it per request, within the rule: on a
                 *     publishable-key request an explicit `true` is still capped by the
                 *     organization's safety rule.
                 * @example true
                 */
                with_zones?: boolean | undefined;
                /**
                 * @description Whether the collection's itineraries are part of the answer. On this route
                 *     that is the itinerary layers the specification declares, `itinerary_lines`
                 *     and `itinerary_points`.
                 *
                 *     It declares no `default`, and that is deliberate rather than an omission:
                 *     the value when the parameter is absent is the organization's own default for
                 *     this layer, clamped to its safety rules for a publishable-key caller, so
                 *     there is no one figure this document could publish. For a request from
                 *     Mountaya's web application, which names no organization of its own, that
                 *     organization is Mountaya's own, and its default is not clamped. Sending it
                 *     explicitly is the way to decide it per request, within the rule: on a
                 *     publishable-key request an explicit `true` is still capped by the
                 *     organization's safety rule.
                 * @example true
                 */
                with_itineraries?: boolean | undefined;
            } | undefined;
            header?: {
                /**
                 * @description The languages the caller reads, as an HTTP language preference list. It
                 *     selects the language of each error `message`, and of the names a read
                 *     localizes, from the languages Mountaya translates into; a language it does
                 *     not translate into, or no header at all, is answered in English. It never
                 *     changes a shape, an identifier or a code, so a client branches on
                 *     `extensions.code` whatever it asks for. An SDK sets it once for the client
                 *     rather than taking it on each call.
                 * @example fr-CH, fr;q=0.9, en;q=0.8
                 */
                "Accept-Language"?: components["parameters"]["AcceptLanguageHeader"] | undefined;
            } | undefined;
            path: {
                /**
                 * @description Identifier of the collection the operation acts on. A collection this
                 *     credential does not reach is a 404 rather than a 403, and so is one that does
                 *     not exist, so the parameter cannot be used to learn which collection ids
                 *     exist.
                 * @example 3f1b9c42-8a6e-4d55-9f1a-2c7e5b0d4a13
                 */
                collection_id: components["parameters"]["CollectionIdPath"];
            };
            cookie?: undefined;
        };
        requestBody?: undefined;
        responses: {
            /**
             * @description Tile specification: the sources and render-layers to register before the
             *     map starts fetching this resource's `{z}/{x}/{y}` tiles, and `bbox`, the
             *     extent of the itineraries they draw, to fit the camera to.
             */
            200: {
                headers: {
                    /**
                     * @description `private`, on every response: a collection has no published
                     *     snapshot, and what its tiles draw follows the credential. Every
                     *     response that carries it also carries `Vary` naming `Origin`,
                     *     `X-API-Key`, `X-Session-Token` and `X-Share-Token`, so a shared
                     *     cache never hands one credential's answer to another.
                     */
                    "Cache-Control"?: string | undefined;
                    "RateLimit-Policy": components["headers"]["RateLimitPolicy"];
                    RateLimit: components["headers"]["RateLimit"];
                    "X-Request-Id": components["headers"]["XRequestId"];
                    [name: string]: unknown;
                };
                content: {
                    /**
                     * @example {
                     *       "data": {
                     *         "bbox": [
                     *           6.8634,
                     *           45.8326,
                     *           7.0442,
                     *           45.9237
                     *         ],
                     *         "sources": [
                     *           {
                     *             "attribution": "<a href=\"https://mountaya.com/\" target=\"_blank\">&copy; Mountaya</a>",
                     *             "id": "0e9788ba-f680-4a74-8354-e7b7fe5ee061",
                     *             "zoom_min": 5,
                     *             "zoom_max": 18,
                     *             "type": "vector",
                     *             "tiles": [
                     *               "https://tiles.mountaya.com/v1/collections/0e9788ba-f680-4a74-8354-e7b7fe5ee061/{z}/{x}/{y}"
                     *             ],
                     *             "layers": [
                     *               {
                     *                 "id": "zones/0e9788ba-f680-4a74-8354-e7b7fe5ee061/fills",
                     *                 "layout": null,
                     *                 "key": "",
                     *                 "type": "fill",
                     *                 "source": "0e9788ba-f680-4a74-8354-e7b7fe5ee061",
                     *                 "source_layer": "fills",
                     *                 "zoom_min": 5,
                     *                 "zoom_max": 18,
                     *                 "paint": {
                     *                   "fill-color": [
                     *                     "match",
                     *                     [
                     *                       "get",
                     *                       "level"
                     *                     ],
                     *                     "info",
                     *                     "#1c7ed6",
                     *                     "warning",
                     *                     "#f59f00",
                     *                     "danger",
                     *                     "#f03e3e",
                     *                     "resolved",
                     *                     "#37b24d",
                     *                     "#1c7ed6"
                     *                   ],
                     *                   "fill-opacity": 0.3
                     *                 }
                     *               },
                     *               {
                     *                 "id": "itineraries/0e9788ba-f680-4a74-8354-e7b7fe5ee061/lines-casing",
                     *                 "key": "",
                     *                 "type": "line",
                     *                 "source": "0e9788ba-f680-4a74-8354-e7b7fe5ee061",
                     *                 "source_layer": "itinerary_lines",
                     *                 "zoom_min": 5,
                     *                 "zoom_max": 18,
                     *                 "layout": {
                     *                   "line-cap": "round",
                     *                   "line-join": "round"
                     *                 },
                     *                 "paint": {
                     *                   "line-color": "#ffffff",
                     *                   "line-opacity": 0.9,
                     *                   "line-width": [
                     *                     "interpolate",
                     *                     [
                     *                       "linear"
                     *                     ],
                     *                     [
                     *                       "zoom"
                     *                     ],
                     *                     7,
                     *                     4,
                     *                     10,
                     *                     4,
                     *                     13,
                     *                     5,
                     *                     16,
                     *                     7
                     *                   ]
                     *                 }
                     *               },
                     *               {
                     *                 "id": "itineraries/0e9788ba-f680-4a74-8354-e7b7fe5ee061/lines",
                     *                 "key": "",
                     *                 "type": "line",
                     *                 "source": "0e9788ba-f680-4a74-8354-e7b7fe5ee061",
                     *                 "source_layer": "itinerary_lines",
                     *                 "zoom_min": 5,
                     *                 "zoom_max": 18,
                     *                 "filter": [
                     *                   "!=",
                     *                   [
                     *                     "get",
                     *                     "dashed"
                     *                   ],
                     *                   true
                     *                 ],
                     *                 "layout": {
                     *                   "line-cap": "round",
                     *                   "line-join": "round"
                     *                 },
                     *                 "paint": {
                     *                   "line-color": [
                     *                     "coalesce",
                     *                     [
                     *                       "get",
                     *                       "color"
                     *                     ],
                     *                     "#1c7ed6"
                     *                   ],
                     *                   "line-width": [
                     *                     "interpolate",
                     *                     [
                     *                       "linear"
                     *                     ],
                     *                     [
                     *                       "zoom"
                     *                     ],
                     *                     7,
                     *                     2,
                     *                     10,
                     *                     2,
                     *                     13,
                     *                     3,
                     *                     16,
                     *                     5
                     *                   ]
                     *                 }
                     *               },
                     *               {
                     *                 "id": "itineraries/0e9788ba-f680-4a74-8354-e7b7fe5ee061/lines-dashed",
                     *                 "key": "",
                     *                 "type": "line",
                     *                 "source": "0e9788ba-f680-4a74-8354-e7b7fe5ee061",
                     *                 "source_layer": "itinerary_lines",
                     *                 "zoom_min": 5,
                     *                 "zoom_max": 18,
                     *                 "filter": [
                     *                   "==",
                     *                   [
                     *                     "get",
                     *                     "dashed"
                     *                   ],
                     *                   true
                     *                 ],
                     *                 "layout": {
                     *                   "line-cap": "round",
                     *                   "line-join": "round"
                     *                 },
                     *                 "paint": {
                     *                   "line-color": [
                     *                     "coalesce",
                     *                     [
                     *                       "get",
                     *                       "color"
                     *                     ],
                     *                     "#1c7ed6"
                     *                   ],
                     *                   "line-dasharray": [
                     *                     2,
                     *                     2
                     *                   ],
                     *                   "line-width": [
                     *                     "interpolate",
                     *                     [
                     *                       "linear"
                     *                     ],
                     *                     [
                     *                       "zoom"
                     *                     ],
                     *                     7,
                     *                     2,
                     *                     10,
                     *                     2,
                     *                     13,
                     *                     3,
                     *                     16,
                     *                     5
                     *                   ]
                     *                 }
                     *               },
                     *               {
                     *                 "id": "itineraries/0e9788ba-f680-4a74-8354-e7b7fe5ee061/points",
                     *                 "paint": null,
                     *                 "key": "",
                     *                 "type": "symbol",
                     *                 "source": "0e9788ba-f680-4a74-8354-e7b7fe5ee061",
                     *                 "source_layer": "itinerary_points",
                     *                 "zoom_min": 9,
                     *                 "zoom_max": 18,
                     *                 "layout": {
                     *                   "icon-allow-overlap": true,
                     *                   "icon-anchor": "center",
                     *                   "icon-image": [
                     *                     "concat",
                     *                     "section-icon-",
                     *                     [
                     *                       "coalesce",
                     *                       [
                     *                         "get",
                     *                         "icon"
                     *                       ],
                     *                       "map-pin"
                     *                     ],
                     *                     "-",
                     *                     [
                     *                       "downcase",
                     *                       [
                     *                         "slice",
                     *                         [
                     *                           "coalesce",
                     *                           [
                     *                             "get",
                     *                             "color"
                     *                           ],
                     *                           "#3b82f6"
                     *                         ],
                     *                         1
                     *                       ]
                     *                     ]
                     *                   ],
                     *                   "icon-size": 0.7
                     *                 }
                     *               }
                     *             ]
                     *           }
                     *         ]
                     *       }
                     *     }
                     */
                    "application/json": components["schemas"]["OkResponse"] & {
                        data: components["schemas"]["TileSpecification"];
                    };
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthorized"];
            /**
             * @description A publishable-key request from an organization whose entitlements do not
             *     grant the capability the request needs: `tiles`, or `publishing` on a
             *     request from a page on Mountaya's own domain. Both are granted by the
             *     organization's agreement with Mountaya, so this clears when the
             *     agreement changes rather than when the request does. No tile and no
             *     specification is served for it. The capability is checked before the
             *     key's scope, so a key that lacks the scope as well is answered this
             *     rather than a `403`. It is not a permissions failure and does not
             *     clear by changing the request. A share-token request is never answered
             *     with this status: a share link is never refused for a capability.
             */
            402: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PaymentRequiredResponse"];
                };
            };
            /**
             * @description The credential is valid and this operation is not open to it: the key
             *     does not carry the scope the request needs (`tiles`, or `publishing` on a
             *     request from a page on Mountaya's own domain), or the request's page is
             *     not an allowed one: under a key, one outside the organization's allowed
             *     domains, and under a share token, any page not on Mountaya's own domain.
             *     A share token used outside its grant is not refused here: it is a `404`,
             *     exactly as a resource that does not exist is.
             */
            403: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ForbiddenResponse"];
                };
            };
            /**
             * @description No collection with that identifier is reachable: either none exists, or
             *     this credential does not reach it. The two answer alike, so this status
             *     cannot be used to learn which collection ids exist.
             */
            404: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["NotFoundResponse"];
                };
            };
            /**
             * @description The path takes `GET`, `HEAD`, which answers the headers a `GET` would
             *     with no body, and `OPTIONS` as a CORS preflight, and nothing else.
             *     Every route on this surface reads, so a write method is refused before
             *     the credential is even looked at, which is why this answers ahead of
             *     `401`. The `Allow` response header names the methods the path does
             *     take.
             */
            405: {
                headers: {
                    Allow: components["headers"]["Allow"];
                    "X-Request-Id": components["headers"]["XRequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["MethodNotAllowedResponse"];
                };
            };
            429: components["responses"]["TooManyRequests"];
            500: components["responses"]["InternalError"];
            504: components["responses"]["GatewayTimeout"];
        };
    };
    getCollectionTile: {
        parameters: {
            query?: {
                /**
                 * @description Selects the instant the tile is drawn for. When absent it defaults to the
                 *     current date-time, so a tile asked for with no timestamp carries the zones
                 *     active now. When present, only zones active at that instant are returned.
                 *     Either way the instant is rounded down to the hour, in UTC, first.
                 *
                 *     The window it accepts is 3 days into the past and 6 days into the future,
                 *     measured from the moment the request arrives. It is relative rather than
                 *     fixed, which is why it is stated here and not as a `minimum` and `maximum`:
                 *     a value outside it is a 400 naming `timestamp`.
                 *
                 *     It only affects time-bound zones. Permanent zones are returned either way.
                 *
                 *     Absence means something different here from what it means on
                 *     `getZonesTile`, where it disables the filter and returns every zone
                 *     whatever its validity window. A collection is a trip with dates on it, so
                 *     what it looks like changes continuously and the useful default is the
                 *     instant the request is made. The organization-wide zone tile is a reference
                 *     layer a client styles for itself, and it has no instant of its own, so the
                 *     useful default there is no filter at all.
                 * @example 2026-09-04T12:00:00Z
                 */
                timestamp?: string | undefined;
                /**
                 * @description Reads the published snapshot rather than the draft. `published` is the only
                 *     accepted value: there is deliberately no `draft` spelling, because the param
                 *     only ever narrows what the caller is served. An unrecognized value is rejected
                 *     with a validation error rather than silently ignored. A read of one itinerary,
                 *     or of one zone, refuses it with `403` when it is personal, owned by no
                 *     organization, to the person whose it is: the published surface is what a
                 *     video and an embed are made of, and a personal itinerary or zone makes
                 *     neither. Every other caller reads a personal itinerary or zone as published,
                 *     and since one is never published it is answered as one that does not exist.
                 * @example published
                 */
                surface?: components["parameters"]["SurfaceQuery"] | undefined;
                /**
                 * @description Identifier of one itinerary inside this collection, to draw it alone. It
                 *     only filters, and marks nothing as selected: with `with_itineraries` set to
                 *     `false`, the tile carries that one itinerary and no other, and with
                 *     `with_itineraries` set to `true` every itinerary of the collection is drawn
                 *     and this parameter changes nothing. The layers that paint it are the
                 *     itinerary layers of a specification read with `with_itineraries` on, so
                 *     read it that way: one read with it `false` declares none. An identifier
                 *     that names no itinerary of the collection is not an error; it matches
                 *     nothing, so the tile carries no itinerary. The nil UUID, like any spelling
                 *     but the canonical one, is a `400` naming this parameter. It draws nothing
                 *     the organization's safety rule withholds: on a publishable-key request
                 *     whose organization keeps collection itineraries off, the tile carries no
                 *     itinerary whatever this names.
                 * @example 9c2a7f60-1d4b-4e83-a5c7-6f0b8e91d245
                 */
                itinerary_id?: string | undefined;
                /**
                 * @description Whether the collection's zones are part of the answer. On this route that
                 *     is the zone features the tile carries.
                 *
                 *     It declares no `default`, and that is deliberate rather than an omission:
                 *     the value when the parameter is absent is the organization's own default for
                 *     this layer, clamped to its safety rules for a publishable-key caller, so
                 *     there is no one figure this document could publish. For a request from
                 *     Mountaya's web application, which names no organization of its own, that
                 *     organization is Mountaya's own, and its default is not clamped. Sending it
                 *     explicitly is the way to decide it per request, within the rule: on a
                 *     publishable-key request an explicit `true` is still capped by the
                 *     organization's safety rule.
                 * @example true
                 */
                with_zones?: boolean | undefined;
                /**
                 * @description Whether the collection's itineraries are part of the answer. On this route
                 *     that is the itinerary features the tile carries, split across three source
                 *     layers: `itinerary_lines` for line geometries, `itinerary_points` for
                 *     point geometries and `itinerary_restrictions` for the restricted
                 *     stretches. Setting it to `false` still leaves in the one itinerary
                 *     `itinerary_id` names, unless it is the organization's safety rule that
                 *     keeps the itineraries off.
                 *
                 *     It declares no `default`, and that is deliberate rather than an omission:
                 *     the value when the parameter is absent is the organization's own default for
                 *     this layer, clamped to its safety rules for a publishable-key caller, so
                 *     there is no one figure this document could publish. For a request from
                 *     Mountaya's web application, which names no organization of its own, that
                 *     organization is Mountaya's own, and its default is not clamped. Sending it
                 *     explicitly is the way to decide it per request, within the rule: on a
                 *     publishable-key request an explicit `true` is still capped by the
                 *     organization's safety rule.
                 * @example true
                 */
                with_itineraries?: boolean | undefined;
            } | undefined;
            header?: {
                /**
                 * @description The languages the caller reads, as an HTTP language preference list. It
                 *     selects the language of each error `message`, and of the names a read
                 *     localizes, from the languages Mountaya translates into; a language it does
                 *     not translate into, or no header at all, is answered in English. It never
                 *     changes a shape, an identifier or a code, so a client branches on
                 *     `extensions.code` whatever it asks for. An SDK sets it once for the client
                 *     rather than taking it on each call.
                 * @example fr-CH, fr;q=0.9, en;q=0.8
                 */
                "Accept-Language"?: components["parameters"]["AcceptLanguageHeader"] | undefined;
            } | undefined;
            path: {
                /**
                 * @description Identifier of the collection the operation acts on. A collection this
                 *     credential does not reach is a 404 rather than a 403, and so is one that does
                 *     not exist, so the parameter cannot be used to learn which collection ids
                 *     exist.
                 * @example 3f1b9c42-8a6e-4d55-9f1a-2c7e5b0d4a13
                 */
                collection_id: components["parameters"]["CollectionIdPath"];
                /**
                 * @description Zoom level. Higher values show more detail over a smaller area. On a
                 *     publishable-key request for anything but the base map (a terrain's tiles,
                 *     the tiles of the sources its style draws and the elevation raster's), the
                 *     organization's zoom-bounds safety rule narrows the accepted range, and a `z`
                 *     outside it is a 400 naming `z`, so a structurally valid value can still be
                 *     refused. Each layer's `zoom_min` and `zoom_max` in the specification say
                 *     where a map should ask for tiles; they are not a refusal. A specification served to a publishable key reports them
                 *     already narrowed to that rule, so a map that follows it asks only for a `z`
                 *     the rule accepts.
                 * @example 12
                 */
                z: components["parameters"]["ZPath"];
                /**
                 * @description Tile column index at the given zoom level, from 0 to 2^z - 1 inclusive.
                 *     An index at or past 2^z addresses no tile and is a `400` naming `x`,
                 *     as a negative or non-integer one is, so an index computed wrongly is
                 *     refused before anything is drawn or fetched for it.
                 * @example 2126
                 */
                x: components["parameters"]["XPath"];
                /**
                 * @description Tile row index at the given zoom level, from 0 to 2^z - 1 inclusive.
                 *     An index at or past 2^z addresses no tile and is a `400` naming `y`,
                 *     as a negative or non-integer one is, so an index computed wrongly is
                 *     refused before anything is drawn or fetched for it.
                 * @example 1458
                 */
                y: components["parameters"]["YPath"];
            };
            cookie?: undefined;
        };
        requestBody?: undefined;
        responses: {
            /**
             * @description Mapbox Vector Tile (MVT) binary for the requested `{z}/{x}/{y}` tile.
             *     Empty (zero-length) when no features fall inside the tile.
             */
            200: {
                headers: {
                    /**
                     * @description `private`, on every response: a collection has no published
                     *     snapshot, and what its tiles draw follows the credential. Every
                     *     response that carries it also carries `Vary` naming `Origin`,
                     *     `X-API-Key`, `X-Session-Token` and `X-Share-Token`, so a shared
                     *     cache never hands one credential's answer to another.
                     */
                    "Cache-Control"?: string | undefined;
                    "RateLimit-Policy": components["headers"]["RateLimitPolicy"];
                    RateLimit: components["headers"]["RateLimit"];
                    "X-Request-Id": components["headers"]["XRequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/x-protobuf": string;
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthorized"];
            /**
             * @description A publishable-key request from an organization whose entitlements do not
             *     grant the capability the request needs: `tiles`, or `publishing` on a
             *     request from a page on Mountaya's own domain. Both are granted by the
             *     organization's agreement with Mountaya, so this clears when the
             *     agreement changes rather than when the request does. No tile and no
             *     specification is served for it. The capability is checked before the
             *     key's scope, so a key that lacks the scope as well is answered this
             *     rather than a `403`. It is not a permissions failure and does not
             *     clear by changing the request. A share-token request is never answered
             *     with this status: a share link is never refused for a capability.
             */
            402: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PaymentRequiredResponse"];
                };
            };
            /**
             * @description The credential is valid and this operation is not open to it: the key
             *     does not carry the scope the request needs (`tiles`, or `publishing` on a
             *     request from a page on Mountaya's own domain), or the request's page is
             *     not an allowed one: under a key, one outside the organization's allowed
             *     domains, and under a share token, any page not on Mountaya's own domain.
             *     A share token used outside its grant is not refused here: it is a `404`,
             *     exactly as a resource that does not exist is.
             */
            403: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ForbiddenResponse"];
                };
            };
            /**
             * @description No collection with that identifier is reachable: either none exists, or
             *     this credential cannot view it, a share token used outside its grant
             *     included. The two answer alike, so this status cannot be used to learn
             *     which collection ids exist.
             */
            404: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["NotFoundResponse"];
                };
            };
            /**
             * @description The path takes `GET`, `HEAD`, which answers the headers a `GET` would
             *     with no body, and `OPTIONS` as a CORS preflight, and nothing else.
             *     Every route on this surface reads, so a write method is refused before
             *     the credential is even looked at, which is why this answers ahead of
             *     `401`. The `Allow` response header names the methods the path does
             *     take.
             */
            405: {
                headers: {
                    Allow: components["headers"]["Allow"];
                    "X-Request-Id": components["headers"]["XRequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["MethodNotAllowedResponse"];
                };
            };
            429: components["responses"]["TooManyRequests"];
            500: components["responses"]["InternalError"];
            504: components["responses"]["GatewayTimeout"];
        };
    };
    getZonesSpecification: {
        parameters: {
            query?: undefined;
            header?: {
                /**
                 * @description The languages the caller reads, as an HTTP language preference list. It
                 *     selects the language of each error `message`, and of the names a read
                 *     localizes, from the languages Mountaya translates into; a language it does
                 *     not translate into, or no header at all, is answered in English. It never
                 *     changes a shape, an identifier or a code, so a client branches on
                 *     `extensions.code` whatever it asks for. An SDK sets it once for the client
                 *     rather than taking it on each call.
                 * @example fr-CH, fr;q=0.9, en;q=0.8
                 */
                "Accept-Language"?: components["parameters"]["AcceptLanguageHeader"] | undefined;
            } | undefined;
            path?: undefined;
            cookie?: undefined;
        };
        requestBody?: undefined;
        responses: {
            /**
             * @description Tile specification: the sources and render-layers to register before the
             *     map starts fetching the zones `{z}/{x}/{y}` tiles.
             */
            200: {
                headers: {
                    /**
                     * @description `public, max-age=300` when the request is answered from published
                     *     snapshots of public zones alone, which is what a publishable key
                     *     alone, or with a session token minted without `user_id`, is
                     *     served; `private` when a session token naming a member brings
                     *     drafts and private zones into it. Every response that carries it
                     *     also carries `Vary` naming `Origin`, `X-API-Key`,
                     *     `X-Session-Token` and `X-Share-Token`, so a shared cache never
                     *     hands one credential's answer to another.
                     */
                    "Cache-Control"?: string | undefined;
                    "RateLimit-Policy": components["headers"]["RateLimitPolicy"];
                    RateLimit: components["headers"]["RateLimit"];
                    "X-Request-Id": components["headers"]["XRequestId"];
                    [name: string]: unknown;
                };
                content: {
                    /**
                     * @example {
                     *       "data": {
                     *         "sources": [
                     *           {
                     *             "attribution": "<a href=\"https://mountaya.com/\" target=\"_blank\">&copy; Mountaya</a>",
                     *             "id": "fc79978a-0e9c-4491-a5e4-b0de35a8b508",
                     *             "zoom_min": 5,
                     *             "zoom_max": 18,
                     *             "type": "vector",
                     *             "tiles": [
                     *               "https://tiles.mountaya.com/v1/zones/{z}/{x}/{y}"
                     *             ],
                     *             "layers": [
                     *               {
                     *                 "id": "zones/fc79978a-0e9c-4491-a5e4-b0de35a8b508/fills",
                     *                 "layout": null,
                     *                 "key": "",
                     *                 "type": "fill",
                     *                 "source": "fc79978a-0e9c-4491-a5e4-b0de35a8b508",
                     *                 "source_layer": "fills",
                     *                 "zoom_min": 5,
                     *                 "zoom_max": 18,
                     *                 "paint": {
                     *                   "fill-color": [
                     *                     "match",
                     *                     [
                     *                       "get",
                     *                       "level"
                     *                     ],
                     *                     "info",
                     *                     "#1c7ed6",
                     *                     "warning",
                     *                     "#f59f00",
                     *                     "danger",
                     *                     "#f03e3e",
                     *                     "resolved",
                     *                     "#37b24d",
                     *                     "#1c7ed6"
                     *                   ],
                     *                   "fill-opacity": 0.3
                     *                 }
                     *               }
                     *             ]
                     *           }
                     *         ]
                     *       }
                     *     }
                     */
                    "application/json": components["schemas"]["OkResponse"] & {
                        data: components["schemas"]["TileSpecification"];
                    };
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthorized"];
            /**
             * @description A publishable-key request from an organization whose entitlements do not
             *     grant the capability the request needs: `tiles`, or `publishing` on a
             *     request from a page on Mountaya's own domain. Both are granted by the
             *     organization's agreement with Mountaya, so this clears when the
             *     agreement changes rather than when the request does. No tile and no
             *     specification is served for it. The capability is checked before the
             *     key's scope, so a key that lacks the scope as well is answered this
             *     rather than a `403`. It is not a permissions failure and does not
             *     clear by changing the request. A share-token request is never answered
             *     with this status: a share link is never refused for a capability.
             */
            402: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PaymentRequiredResponse"];
                };
            };
            /**
             * @description The credential is valid and this operation is not open to it: the key
             *     does not carry the scope the request needs (`tiles`, or `publishing` on a
             *     request from a page on Mountaya's own domain), or the request's page is
             *     not an allowed one: under a key, one outside the organization's allowed
             *     domains, and under a share token, any page not on Mountaya's own domain.
             *     A share token is otherwise never refused here: the specification
             *     describes layers rather than content, and is served to it as to any
             *     caller.
             */
            403: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ForbiddenResponse"];
                };
            };
            /**
             * @description The path takes `GET`, `HEAD`, which answers the headers a `GET` would
             *     with no body, and `OPTIONS` as a CORS preflight, and nothing else.
             *     Every route on this surface reads, so a write method is refused before
             *     the credential is even looked at, which is why this answers ahead of
             *     `401`. The `Allow` response header names the methods the path does
             *     take.
             */
            405: {
                headers: {
                    Allow: components["headers"]["Allow"];
                    "X-Request-Id": components["headers"]["XRequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["MethodNotAllowedResponse"];
                };
            };
            429: components["responses"]["TooManyRequests"];
            500: components["responses"]["InternalError"];
            504: components["responses"]["GatewayTimeout"];
        };
    };
    getZonesTile: {
        parameters: {
            query?: {
                /**
                 * @description Reads the published snapshot rather than the draft. `published` is the only
                 *     accepted value: there is deliberately no `draft` spelling, because the param
                 *     only ever narrows what the caller is served. An unrecognized value is rejected
                 *     with a validation error rather than silently ignored. A read of one itinerary,
                 *     or of one zone, refuses it with `403` when it is personal, owned by no
                 *     organization, to the person whose it is: the published surface is what a
                 *     video and an embed are made of, and a personal itinerary or zone makes
                 *     neither. Every other caller reads a personal itinerary or zone as published,
                 *     and since one is never published it is answered as one that does not exist.
                 * @example published
                 */
                surface?: components["parameters"]["SurfaceQuery"] | undefined;
                /**
                 * @description Selects the instant the tile is drawn for. When absent, the time filter is
                 *     disabled and EVERY zone is returned whatever its validity window, which is
                 *     the usual choice for a client that styles out-of-window zones itself. When
                 *     present, only zones active at that instant are returned, the instant being
                 *     rounded down to the hour, in UTC, first.
                 *
                 *     The window it accepts is 3 days into the past and 6 days into the future,
                 *     measured from the moment the request arrives. It is relative rather than
                 *     fixed, which is why it is stated here and not as a `minimum` and `maximum`:
                 *     a value outside it is a 400 naming `timestamp`.
                 *
                 *     It only affects time-bound zones. Permanent zones are returned either way.
                 * @example 2026-09-04T12:00:00Z
                 */
                timestamp?: string | undefined;
                /**
                 * @description The studio scope the map draws in, named by the organization's identifier. A
                 *     value that is not a UUID in its canonical form, or the nil UUID, is a `400`
                 *     naming `organization_id`.
                 *
                 *     Under a publishable key or a share token it may name only the credential's
                 *     own organization: any other identifier is a `403`, whether or not it exists.
                 *     It changes nothing but being echoed, so a request sending it is answered as
                 *     one that omits it, and every URL template an answer returns under
                 *     `sources[].tiles` for a layer that takes it carries the same
                 *     `organization_id`.
                 *
                 *     A request from Mountaya's web application, which carries the person's own
                 *     session rather than a key or a share token, uses it to choose the scope it
                 *     draws in. Omitted, the scope is the person's own space, which has no
                 *     identifier of its own to send. Naming an organization the person is a member
                 *     of makes that organization the scope. Any other identifier, an organization
                 *     the person is not a member of or one that does not exist, is a `404`, so the
                 *     parameter cannot be used to learn which organizations exist.
                 *
                 *     What a scope draws depends on the layer. The overlays served under a key or a
                 *     share token are the ones the organization's overlay allowlist admits. From
                 *     Mountaya's web application, the person's own space draws the points of
                 *     interest alone, and an organization draws every overlay when it holds Map
                 *     Studio and the points of interest alone when it does not, an overlay outside
                 *     the scope being a `403`. The itinerary and zone tiles draw what the scope
                 *     holds: in the person's own space, their own itineraries and zones, which
                 *     belong to no organization, and in an organization, its itineraries and zones,
                 *     never those of another space the person belongs to.
                 * @example d5a83e17-92c6-4b0f-a7d3-1e6482f9c05b
                 */
                organization_id?: components["parameters"]["OrganizationIdQuery"] | undefined;
            } | undefined;
            header?: {
                /**
                 * @description The languages the caller reads, as an HTTP language preference list. It
                 *     selects the language of each error `message`, and of the names a read
                 *     localizes, from the languages Mountaya translates into; a language it does
                 *     not translate into, or no header at all, is answered in English. It never
                 *     changes a shape, an identifier or a code, so a client branches on
                 *     `extensions.code` whatever it asks for. An SDK sets it once for the client
                 *     rather than taking it on each call.
                 * @example fr-CH, fr;q=0.9, en;q=0.8
                 */
                "Accept-Language"?: components["parameters"]["AcceptLanguageHeader"] | undefined;
            } | undefined;
            path: {
                /**
                 * @description Zoom level. Higher values show more detail over a smaller area. On a
                 *     publishable-key request for anything but the base map (a terrain's tiles,
                 *     the tiles of the sources its style draws and the elevation raster's), the
                 *     organization's zoom-bounds safety rule narrows the accepted range, and a `z`
                 *     outside it is a 400 naming `z`, so a structurally valid value can still be
                 *     refused. Each layer's `zoom_min` and `zoom_max` in the specification say
                 *     where a map should ask for tiles; they are not a refusal. A specification served to a publishable key reports them
                 *     already narrowed to that rule, so a map that follows it asks only for a `z`
                 *     the rule accepts.
                 * @example 12
                 */
                z: components["parameters"]["ZPath"];
                /**
                 * @description Tile column index at the given zoom level, from 0 to 2^z - 1 inclusive.
                 *     An index at or past 2^z addresses no tile and is a `400` naming `x`,
                 *     as a negative or non-integer one is, so an index computed wrongly is
                 *     refused before anything is drawn or fetched for it.
                 * @example 2126
                 */
                x: components["parameters"]["XPath"];
                /**
                 * @description Tile row index at the given zoom level, from 0 to 2^z - 1 inclusive.
                 *     An index at or past 2^z addresses no tile and is a `400` naming `y`,
                 *     as a negative or non-integer one is, so an index computed wrongly is
                 *     refused before anything is drawn or fetched for it.
                 * @example 1458
                 */
                y: components["parameters"]["YPath"];
            };
            cookie?: undefined;
        };
        requestBody?: undefined;
        responses: {
            /**
             * @description Mapbox Vector Tile (MVT) binary for the requested `{z}/{x}/{y}` tile.
             *     Empty (zero-length) when no features fall inside the tile.
             */
            200: {
                headers: {
                    /**
                     * @description `public, max-age=300` when the tile holds published snapshots of
                     *     public zones alone, which is what a publishable key alone, or with
                     *     a session token minted without `user_id`, is served; `private`
                     *     when a session token naming a member brings drafts and private
                     *     zones into it, and on every request from Mountaya's web
                     *     application, whose tile follows the person and the scope
                     *     `organization_id` names. Every response that carries it also
                     *     carries `Vary` naming `Origin`, `X-API-Key`, `X-Session-Token` and
                     *     `X-Share-Token`, so a shared cache never hands one credential's
                     *     answer to another.
                     */
                    "Cache-Control"?: string | undefined;
                    "RateLimit-Policy": components["headers"]["RateLimitPolicy"];
                    RateLimit: components["headers"]["RateLimit"];
                    "X-Request-Id": components["headers"]["XRequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/x-protobuf": string;
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["Unauthorized"];
            /**
             * @description A publishable-key request from an organization whose entitlements do not
             *     grant the capability the request needs: `tiles`, or `publishing` on a
             *     request from a page on Mountaya's own domain. Both are granted by the
             *     organization's agreement with Mountaya, so this clears when the
             *     agreement changes rather than when the request does. No tile and no
             *     specification is served for it. The capability is checked before the
             *     key's scope, so a key that lacks the scope as well is answered this
             *     rather than a `403`. It is not a permissions failure and does not
             *     clear by changing the request. A share-token request is never answered
             *     with this status: a share link is never refused for a capability.
             */
            402: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["PaymentRequiredResponse"];
                };
            };
            /**
             * @description The credential is valid and this operation is not open to it: the key
             *     does not carry the scope the request needs (`tiles`, or `publishing` on a
             *     request from a page on Mountaya's own domain), or the request's page is
             *     not an allowed one: under a key, one outside the organization's allowed
             *     domains, and under a share token, any page not on Mountaya's own domain.
             *     So is an `organization_id` naming an organization other than the
             *     credential's own, whether or not it exists. A share token is otherwise
             *     never refused here: this aggregate answers it empty rather than
             *     refusing it.
             */
            403: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ForbiddenResponse"];
                };
            };
            /**
             * @description Answered only from Mountaya's web application: `organization_id` names
             *     an organization the person is not a member of, or one that does not
             *     exist. The two answer alike, so the parameter cannot be used to learn
             *     which organizations exist. Under a publishable key or a share token an
             *     identifier other than the credential's own organization is a `403`
             *     instead, whether or not it exists. The tile coordinates and the
             *     `timestamp` are checked first, so a request failing them is a `400`
             *     whatever it names.
             */
            404: {
                headers: {
                    "X-Request-Id": components["headers"]["XRequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["NotFoundResponse"];
                };
            };
            /**
             * @description The path takes `GET`, `HEAD`, which answers the headers a `GET` would
             *     with no body, and `OPTIONS` as a CORS preflight, and nothing else.
             *     Every route on this surface reads, so a write method is refused before
             *     the credential is even looked at, which is why this answers ahead of
             *     `401`. The `Allow` response header names the methods the path does
             *     take.
             */
            405: {
                headers: {
                    Allow: components["headers"]["Allow"];
                    "X-Request-Id": components["headers"]["XRequestId"];
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["MethodNotAllowedResponse"];
                };
            };
            429: components["responses"]["TooManyRequests"];
            500: components["responses"]["InternalError"];
            504: components["responses"]["GatewayTimeout"];
        };
    };
}

// Named schema exports, so a caller writes Itinerary rather than
// components["schemas"]["Itinerary"].
type _schemas = components["schemas"];
export type OkResponse = _schemas["OkResponse"];
export type BadRequestResponse = _schemas["BadRequestResponse"];
export type UnauthorizedResponse = _schemas["UnauthorizedResponse"];
export type PaymentRequiredResponse = _schemas["PaymentRequiredResponse"];
export type ForbiddenResponse = _schemas["ForbiddenResponse"];
export type NotFoundResponse = _schemas["NotFoundResponse"];
export type MethodNotAllowedResponse = _schemas["MethodNotAllowedResponse"];
export type TooManyRequestsResponse = _schemas["TooManyRequestsResponse"];
export type InternalErrorResponse = _schemas["InternalErrorResponse"];
export type GatewayTimeoutResponse = _schemas["GatewayTimeoutResponse"];
export type ReadSurface = _schemas["ReadSurface"];
export type TileSpecification = _schemas["TileSpecification"];
export type TileSource = _schemas["TileSource"];
export type TileSourceSize = _schemas["TileSourceSize"];
export type TileSourceType = _schemas["TileSourceType"];
export type TileLayer = _schemas["TileLayer"];
export type TileLayerType = _schemas["TileLayerType"];
export type TileLegend = _schemas["TileLegend"];
export type TileLegendStep = _schemas["TileLegendStep"];
export type TileLegendKind = _schemas["TileLegendKind"];
export type Locales = _schemas["Locales"];
export type LocaleMap = _schemas["LocaleMap"];
export type UnitLegend = _schemas["UnitLegend"];
export type Layers = _schemas["Layers"];
export type CategoryOverlays = _schemas["CategoryOverlays"];
export type Elevation = _schemas["Elevation"];
export type ElevationTileSize = _schemas["ElevationTileSize"];
export type Overlay = _schemas["Overlay"];
export type OverlayCapabilities = _schemas["OverlayCapabilities"];
export type OverlayContentType = _schemas["OverlayContentType"];
export type OverlaySupportedCapabilities = _schemas["OverlaySupportedCapabilities"];
export type Terrain = _schemas["Terrain"];
export type TerrainTileSize = _schemas["TerrainTileSize"];
export type TerrainVariantConfig = _schemas["TerrainVariantConfig"];
export type TerrainVariantAsStyle = _schemas["TerrainVariantAsStyle"];
export type TerrainVariantAsTiles = _schemas["TerrainVariantAsTiles"];
export type TerrainVariants = _schemas["TerrainVariants"];
export type TerrainVariant = _schemas["TerrainVariant"];
export type TerrainStyle = _schemas["TerrainStyle"];
export type TerrainSpriteIndex = _schemas["TerrainSpriteIndex"];
export type TileJson = _schemas["TileJson"];
export type SuccessExtensions = _schemas["SuccessExtensions"];
export type Errors = _schemas["Errors"];

// Named HTTPError, to avoid shadowing the JS global Error.
export type HTTPError = _schemas["Error"];
