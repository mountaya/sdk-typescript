/**
 * How `@mountaya/elements/view` publishes `MapLibreViewClient` from inside its own tree. The class
 * is declared in `editor/engines/viewClient.ts`, where the editor's `MapLibreClient` extends it;
 * the entry's docblock says what the client is for.
 */
export { type MapLibreClientOptions, MapLibreViewClient } from "../../editor/engines/viewClient.js";
