/**
 * How `@mountaya/elements/video` publishes `MapLibreViewClient` again from inside its own tree,
 * so a fly-through takes the client and the flight from one entry. `@mountaya/elements/view` is
 * the class's own entry, and its docblock says what the client is for.
 */
export { type MapLibreClientOptions, MapLibreViewClient } from "../../view/engines/viewClient.js";
