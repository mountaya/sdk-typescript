/**
 * What counts as a refusal of access, stated once for every surface that reports one.
 *
 * A map makes requests with no call of the caller's on the stack: MapLibre fetches tiles, sprites,
 * glyphs and styles on its own schedule, and the map reads the layers manifest for itself when it
 * is built without a style. A refusal among them is product state (a credential the API does not
 * accept, an entitlement the agreement does not include, a resource the credential may not read)
 * where every other failure is a fault, so both the map's `accessrequired` event and the
 * editor's `onTilesAccessRequired` signal read it here. Two definitions would let one surface
 * show an access notice for a request the other reports as broken.
 *
 * One refusal among them is told to nobody: a refusal of a credential the map has already
 * replaced ({@link refusesSupersededCredential}). The map reads each request's credential as the
 * request leaves, so a request that left before the client's first token arrived, or before the
 * client replaced its token, can be refused once the map sends the token the client holds now.
 */

/**
 * ACCESS_REFUSAL_STATUSES are the HTTP statuses that refuse access: 401 for a credential the API
 * does not accept, 402 for an entitlement the agreement does not include, 403 for a resource the
 * credential may not read.
 */
export const ACCESS_REFUSAL_STATUSES: readonly number[] = [401, 402, 403];

/**
 * CREDENTIAL_REFUSAL_STATUSES are the refusals of access that refuse the credential a request
 * carried: 401 for one the API does not accept, 403 for one that may not read the resource. A 402
 * refuses the organization's agreement, whatever credential asked.
 */
export const CREDENTIAL_REFUSAL_STATUSES: readonly number[] = [401, 403];

/**
 * refusesSupersededCredential answers whether a refusal of access refuses a credential the map has
 * already replaced: a 401 or a 403 answering a request that left under a credential other than the
 * one the map sends as the refusal arrives, a session token since replaced, or a token minted
 * after the request left under the key alone.
 *
 * Such a refusal is told to nobody, neither as a refusal nor as an error, and starts no standing
 * refusal: it refuses a credential the map has given up, and told, it would show a refusal, at a
 * map's start above all, that the next request lifts. A style refused so is asked for again. A
 * 402 refuses the organization rather than its credential, and is told whatever credential the
 * request left under, as is a refusal of a request that left under the credential sent now.
 *
 * @param status The refusal's status, one of {@link ACCESS_REFUSAL_STATUSES}.
 * @param superseded Whether the refused request left under a credential other than the one the
 *   map sends now, as the request side of the map works it out: false where it cannot tell.
 * @returns Whether the refusal is told to nobody.
 */
export const refusesSupersededCredential = (status: number, superseded: boolean): boolean =>
  superseded && CREDENTIAL_REFUSAL_STATUSES.includes(status);

/**
 * accessRefusalStatus reads the HTTP status off a failure and answers it when it refuses access,
 * and `null` for every other failure.
 *
 * The status is read structurally, as a numeric `status` member, because the failures come from
 * two families that share nothing else: MapLibre's own request error, and the error the client
 * raises for a refused read. A failure with no status (a style that does not parse, a lost WebGL
 * context) refuses nothing, and neither does any other status (a missing tile, a server error),
 * which a map recovers from.
 *
 * @param error The failure as it was thrown or reported, of any shape.
 * @returns 401, 402 or 403 when the failure carries one of them, otherwise `null`.
 */
export const accessRefusalStatus = (error: unknown): number | null => {
  if (typeof error !== "object" || error === null || !("status" in error)) {
    return null;
  }

  const status: unknown = error.status;

  return typeof status === "number" && ACCESS_REFUSAL_STATUSES.includes(status) ? status : null;
};

/**
 * accessRefusalUrl reads the address a refused request was made to off the failure that reports
 * it, as a string `url` member, and an empty string where the failure states none.
 *
 * @param error The failure as it was reported, of any shape.
 * @returns The address, or `""`.
 */
export const accessRefusalUrl = (error: unknown): string => {
  if (typeof error !== "object" || error === null || !("url" in error)) {
    return "";
  }

  const url: unknown = error.url;

  return typeof url === "string" ? url : "";
};

/**
 * accessRefusalSource reads the id of the source a renderer's failure came from, or null where it
 * names none.
 *
 * MapLibre stamps `sourceId` on every event a source raises, a failed tile and a failed source
 * description alike, and declares it on none of them: its `ErrorEvent` type holds the error alone.
 * A style and a sprite are requested by no source, so their failures carry no id.
 *
 * @param event The failure as the renderer reported it, of any shape.
 * @returns The source's id, or null.
 */
export const accessRefusalSource = (event: unknown): string | null =>
  typeof event === "object" &&
  event !== null &&
  "sourceId" in event &&
  typeof event.sourceId === "string"
    ? event.sourceId
    : null;
