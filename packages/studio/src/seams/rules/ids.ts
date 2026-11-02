/**
 * StudioIds is where a client-side id comes from.
 *
 * One method, for the same reason {@link Clock} has two: everything the studio does with an
 * identifier is "give me one nobody else will produce". A seam that also offered prefixes,
 * shapes or namespaces would be three decisions where the product makes none: a client id is
 * opaque to every surface that carries it, and the backend mints its own on commit.
 *
 * **It is for ids the studio mints, not for ids it is given.** A waypoint being authored, a
 * segment being inserted, a draft keyed before it has ever been persisted: each of those needs
 * a handle before there is a resource to name, and the handle lives exactly as long as the
 * authoring session does. An id that came back from the API is data and never comes from here.
 *
 * Why it is a seam at all: `crypto.randomUUID` is not everywhere, it is not deterministic, and
 * a rule that reaches for it directly is a rule a second language cannot reproduce and a test
 * cannot pin. A handler that minted ids inline would reach the platform in the package that
 * promises to reach the browser only through a seam, and a boundary rule scanning for
 * `document`, `navigator` and `window` would not see it.
 */
export interface StudioIds {
  /** A fresh opaque id. Two calls never agree. */
  readonly next: () => string;
}

/**
 * ID_FALLBACK_PREFIX opens an id minted without `crypto.randomUUID`.
 *
 * Named rather than inlined because it is the one part of the fallback a reader can check
 * against a value they are holding: an id that opens with it was minted somewhere without a
 * secure context, which is a fact worth being able to see in a bug report.
 */
const ID_FALLBACK_PREFIX = "sid";

/** How many random digits the fallback appends after the timestamp. */
const ID_FALLBACK_RANGE = 1_000_000;

/**
 * How many ids the fallback has minted in this realm, which is the last part of each.
 *
 * The timestamp and the draw tell two realms apart, and neither tells two mints of one realm
 * apart: several are minted in one millisecond (a row id per link, photo and property of a
 * waypoint), and a draw of that range repeats. A count never does.
 */
let fallbackCount = 0;

/** fallbackId mints an id from the timestamp, a random draw and this realm's count. */
const fallbackId = (): string => {
  fallbackCount += 1;

  return [
    ID_FALLBACK_PREFIX,
    Date.now(),
    Math.floor(Math.random() * ID_FALLBACK_RANGE),
    fallbackCount,
  ].join("-");
};

/**
 * systemStudioIds mints a UUID through the platform's own generator.
 *
 * The default everywhere. `crypto.randomUUID` is in Node, in a worker, in a modern browser and
 * in React Native with a polyfill; the fallback is for the case that is left (an old Safari,
 * or any page served without a secure context), where `crypto` exists and the generator does
 * not. The fallback is a timestamp, a random suffix and a count of the ids minted so far, which
 * is weaker than a UUID and strong enough for what this is: a handle unique within one authoring
 * session. Two mints of one realm never agree, whatever the clock and the draw answer.
 */
export const systemStudioIds: StudioIds = {
  next: () =>
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : fallbackId(),
};

/**
 * sequentialStudioIds counts, so the same run produces the same ids every time.
 *
 * Published because the alternative is every consumer writing their own, and because the
 * places it is genuinely needed are not tests: the same argument {@link manualClock} makes. A
 * studio rendered into a video frame server-side, a replay tool stepping through a recorded
 * session, and a conformance suite comparing one language's output against another's all need
 * the ids to be a function of the input rather than of the machine.
 *
 * It is NOT the inert seam, and there is none: "do not mint an id" is not a state any surface
 * can render, because a draft with no handle is a draft nothing can address. This is an
 * implementation that is predictable, which is a different thing from a capability switched
 * off: the same distinction `memoryStudioStorage` draws against `inertStudioSaveFile`.
 *
 * @param prefix - What every id opens with, before a hyphen and the count: `id-1`, `id-2`.
 *   Defaults to `"id"`.
 */
export const sequentialStudioIds = (prefix = "id"): StudioIds => {
  let next = 0;

  return {
    next: () => {
      next += 1;

      return `${prefix}-${next}`;
    },
  };
};
