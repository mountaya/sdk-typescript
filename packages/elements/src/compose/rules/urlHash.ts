/**
 * The camera in the URL.
 *
 * MapLibre owns the `#view` hash and writes it with `history.replaceState`, which most
 * routers never observe. So a navigation that serializes the router's own idea of the hash
 * writes an empty one and **drops the camera from the URL**: a shared or bookmarked link
 * then opens on the default view rather than the one that was shared.
 *
 * This is a published contract rather than an application detail: `#view` is what every
 * Mountaya embed URL carries, so a consumer building their own routing needs the same
 * value on every navigation.
 */

/**
 * currentMapHash returns the live URL hash without its leading `#`, for a router navigation
 * to carry through. Empty outside a browser.
 */
export const currentMapHash = (): string =>
  typeof globalThis.window === "undefined" ? "" : globalThis.window.location.hash.replace(/^#/, "");
