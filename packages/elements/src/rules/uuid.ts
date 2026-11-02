/** UUID_BYTE_LENGTH is the size of a UUID, in bytes. */
const UUID_BYTE_LENGTH = 16;

/** VERSION_BYTE_INDEX is the byte whose high nibble states a UUID's version. */
const VERSION_BYTE_INDEX = 6;

/** VARIANT_BYTE_INDEX is the byte whose two high bits state a UUID's variant. */
const VARIANT_BYTE_INDEX = 8;

/**
 * uuidByte answers one byte of a version 4 UUID from the random byte drawn for its place: the
 * version nibble reads 4 and the variant bits read 10, as RFC 9562 lays them out, and every
 * other bit is the draw's.
 */
const uuidByte = (random: number, index: number): number => {
  if (index === VERSION_BYTE_INDEX) {
    return (random & 0x0f) | 0x40;
  }

  if (index === VARIANT_BYTE_INDEX) {
    return (random & 0x3f) | 0x80;
  }

  return random;
};

/**
 * randomUuid answers a fresh version 4 UUID, in its 36-character lower-case form, or undefined
 * where the runtime has no cryptographic random source to draw one from. It is the key a run
 * start carries, which the API deduplicates the start by, so a runtime with no such source sends
 * none rather than one drawn from a weaker source, as the client sends none for a write: two
 * starts that drew the same key would each be answered with the other's run.
 *
 * It reads `crypto.randomUUID` where the runtime has it. A browser exposes that method in a
 * secure context only, so a page served over plain HTTP from anything but localhost has
 * `crypto` and no generator: there the id is built from `crypto.getRandomValues`, which every
 * context has, with the version and the variant written over the draw. `Math.random` is never
 * the source.
 */
export const randomUuid = (): string | undefined => {
  const source: Partial<Pick<Crypto, "getRandomValues" | "randomUUID">> | undefined =
    globalThis.crypto;

  if (typeof source?.randomUUID === "function") {
    return source.randomUUID();
  }

  if (typeof source?.getRandomValues !== "function") {
    return undefined;
  }

  const hex = Array.from(
    source.getRandomValues(new Uint8Array(UUID_BYTE_LENGTH)),
    (random, index) => uuidByte(random, index).toString(16).padStart(2, "0"),
  ).join("");

  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20),
  ].join("-");
};

/** How many ids {@link localId} has counted where the runtime drew no UUID. */
let countedIds = 0;

/**
 * localId answers an id for something this package names itself and no request carries: a
 * transcript entry's render key, a scripted run's id, the id of a shape a user draws. Each has to
 * be unique wherever a map or a conversation can be opened, and none has a host seam to come
 * from. It is a version 4 UUID where the runtime draws one ({@link randomUuid}), and otherwise
 * one counted in this page, unique where the id is read and never sent anywhere, so a runtime
 * with no cryptographic source still opens a conversation and an edit. `Math.random` is never
 * the source.
 */
export const localId = (): string => {
  const drawn = randomUuid();
  if (drawn !== undefined) {
    return drawn;
  }

  countedIds += 1;

  return `local-${countedIds.toString(36)}`;
};
