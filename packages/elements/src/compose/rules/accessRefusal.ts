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
 */

/**
 * The HTTP statuses that refuse access: 401 for a credential the API does not accept, 402 for an
 * entitlement the agreement does not include, 403 for a resource the credential may not read.
 */
const ACCESS_REFUSAL_STATUSES: readonly number[] = [401, 402, 403];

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
