/**
 * `@mountaya/elements-react/editor`: React over a map a host drives through a `MapClient`.
 *
 * The package root gives you a map you drive yourself: `<MapView>` hands back a `MountayaMap` and
 * the controls drive it. This entry is what a host mounts when it issues commands against the map
 * instead: `<EditorMapView>` hands back the `MapClient` an editor drives, edits included, and
 * `<ViewerMapView>` the same client with every edit refused, for a map that is shown and never
 * edited. Beside them, the hooks a host of either reads: the label language and the Tile API's
 * refusal of access.
 *
 * It is a separate entry for the reason `@mountaya/elements/editor` is: an edit stands on
 * `terra-draw`, its MapLibre adapter and `@maplibre/maplibre-gl-directions`, optional peers a
 * consumer who only renders never installs. `<EditorMapView>` loads them; `<ViewerMapView>`
 * builds its client from `@mountaya/elements/view`, so a bundle that mounts it alone keeps none of
 * their code. A bundler still resolves every module this entry names, so they are installed
 * beside any import of it.
 *
 * **What is NOT here is the studio.** The hooks that bind a studio's state to this map (the edit
 * engines, the URL state, the selection and picking sessions, the peer drafts, the tile layers a
 * studio draws) are `@mountaya/studio-react`'s, because every one of them reads a tool bus or a
 * studio's store. A consumer drawing their own itinerary on a Mountaya map wants this entry and
 * none of that.
 *
 * **Capabilities the map does not carry, it takes as seams.** Glyphs arrive from the provider,
 * or from a prop, because the markup belongs to whoever licensed it; recording arrives as a
 * `VideoSeam`.
 */

export { EditorMapView, type EditorMapViewProps } from "./components/EditorMapView.js";
export { ViewerMapView, type ViewerMapViewProps } from "./components/ViewerMapView.js";
export { useMapLanguage } from "./hooks/useMapLanguage.js";
export { useTilesAccessRequired } from "./hooks/useTilesAccessRequired.js";
