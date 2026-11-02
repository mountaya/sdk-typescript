import { isWebAddress } from "@mountaya/elements/profile";

import type { WaypointPropertyFormat } from "../../rules/types.js";

/**
 * waypointDetailLimits are the ceilings the contract declares on everything a waypoint records.
 *
 * **Restated here because a contract's `maxLength` is a number each client holds itself.** The API
 * enforces exactly these numbers, and so does this. A form reading them stops a value the API would
 * refuse before the author presses Save, which is the whole difference between a field that says
 * "200 characters" and a save that fails.
 *
 * Every one of these is per FIELD. `amenities` and `properties` count a list's entries, and `media`
 * is per list rather than across both, because photos and links are separate arrays on the wire and
 * a caller filling one has not spent the other.
 */
export const waypointDetailLimits = {
  address: 200,
  amenities: 30,
  email: 200,
  linkLabel: 60,
  media: 10,
  openingHours: 300,
  phone: 40,
  photoCaption: 200,
  properties: 20,
  propertyKey: 40,
  propertyLabel: 60,
  propertyValue: 500,
  url: 500,
} as const;

/**
 * The shape a telephone number takes, and the digit floor under it.
 *
 * Two rules rather than one because a pattern cannot count: `+` and `(((` both match the shape and
 * neither is a number. Deliberately permissive about GROUPING and strict about CONTENT: dialling
 * plans differ enough that a stricter pattern refuses valid numbers somewhere, and what has to hold
 * is that a renderer's `tel:` link is dialable at all.
 *
 * The shape is the contract's own `pattern` on `WaypointContact.phone`, and the floor is its
 * `minLength` of three, counted as the API counts it: in digits. The bus contract validates with
 * the same shape, so an agent's write and a person's are held to one rule.
 */
export const waypointPhoneShape = /^[+0-9(][0-9 ()./-]*$/;
const phoneDigits = /[0-9]/g;
const PHONE_MIN_DIGITS = 3;

/**
 * A pragmatic address shape: something, an `@`, something with a dot in it, no spaces.
 *
 * The API's parser is the authority; this is the client-side half that catches the obvious before a
 * round trip. It is deliberately looser than the parser rather than stricter: a rule that refused
 * an address the API accepts would be a field the author cannot fill.
 */
const emailShape = /^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/;

/**
 * waypointPropertyKeyShape is the lowercase slug a custom field's key takes, so it can be read
 * programmatically.
 *
 * It is the contract's own `pattern` on `WaypointProperty.key`. The bus contract validates with
 * the same shape, so the form and an agent's write are held to one rule.
 */
export const waypointPropertyKeyShape = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** A calendar day, which is the spelling a date field takes alongside a full instant. */
const calendarDay = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * An RFC 3339 instant: a calendar day, a `T`, the hour, the minute and the second, an optional
 * fraction of a second after a full stop, then `Z` or a numeric offset. Every clock field is held
 * to its range here. Whether the day exists is {@link isCalendarDay}'s to say.
 */
const instant =
  /^(\d{4})-(\d{2})-(\d{2})T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/;

/**
 * A number written in base ten: an optional sign, digits with an optional decimal point on either
 * side of them, and an optional decimal exponent, each digit one of the ten ASCII ones. The API
 * reads a custom field's number by exactly this grammar, so a value in another base (`0x1A`,
 * `0b11`, the hexadecimal float `0x1p3`), one with digit separators (`1_000`), an infinity, `NaN`
 * and a digit of another script are no number to it.
 */
const decimalNumber = /^[+-]?(?:[0-9]+\.?[0-9]*|\.[0-9]+)(?:[eE][+-]?[0-9]+)?$/;

/**
 * isDecimalNumber reports whether a trimmed, non-empty text is a finite number written in base ten.
 *
 * The shape comes first because `Number` reads `0x1A` and `0b11` as numbers. The finiteness check
 * then refuses NaN and a value past what a double holds, which `Number` reads as an infinity: a
 * renderer formatting either prints "NaN km". `Number("")` is 0, which is why a caller handles the
 * empty text before asking.
 */
const isDecimalNumber = (trimmed: string): boolean =>
  decimalNumber.test(trimmed) && Number.isFinite(Number(trimmed));

/** How many days each month holds outside a leap year, January first. */
const MONTH_LENGTHS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

/** The month a leap year lengthens by a day, counted from one. */
const LEAP_MONTH = 2;

/**
 * isCalendarDay reports whether the year, the month and the day a pattern captured name a day
 * that exists in the Gregorian calendar.
 *
 * Arithmetic and no `Date`: the answer is the same on every engine and in every port, and a
 * `Date` rolls the thirtieth of February into March where the API refuses it.
 */
const isCalendarDay = (captured: RegExpExecArray): boolean => {
  const year = Number(captured[1]);
  const month = Number(captured[2]);
  const day = Number(captured[3]);
  const length = MONTH_LENGTHS[month - 1];
  if (length === undefined || day < 1) {
    return false;
  }

  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;

  return day <= (month === LEAP_MONTH && leap ? length + 1 : length);
};

/**
 * isWaypointDate reports a value the contract reads as a date: a calendar day written
 * `YYYY-MM-DD`, or an RFC 3339 instant, on a day that exists.
 *
 * Read off the characters and never through `Date.parse`, which is defined for the ISO form alone
 * and reads `12`, `Route 66` and `March 7` as dates on one engine and not on the next.
 */
const isWaypointDate = (value: string): boolean => {
  const captured = calendarDay.exec(value) ?? instant.exec(value);

  return captured !== null && isCalendarDay(captured);
};

/** Counts a string the way the ceilings do: in code points, not bytes or UTF-16 units. */
const length = (value: string): number => [...value].length;

/**
 * isWaypointWebUrl reports whether an address a waypoint carries (a contact's `website` and
 * `booking_url`, a photo's and a link's `url`, a custom field of the `url` format) is one the API
 * accepts: an absolute `http` or `https` address, the scheme in lower case, two slashes, then a
 * host, and no character the API's parser refuses.
 *
 * The rule is `isWebAddress` of `@mountaya/elements/profile`, read here and restated nowhere: a
 * card links an address by that predicate, a form shows its field error by this one and the bus
 * contract refuses a write by it, so a field with no error is a field the save takes and the
 * card links. `javascript:` and `data:` are refused, since every one of these values is drawn as
 * something a reader acts on.
 *
 * @param value The address, as written: white space at either end is no part of it.
 */
export const isWaypointWebUrl = (value: string): boolean => isWebAddress(value);

/** isWaypointPhone reports a number that can actually be dialled. */
export const isWaypointPhone = (value: string): boolean =>
  waypointPhoneShape.test(value) &&
  (value.match(phoneDigits) ?? []).length >= PHONE_MIN_DIGITS &&
  length(value) <= waypointDetailLimits.phone;

/** isWaypointEmail reports an address the API's parser accepts. */
export const isWaypointEmail = (value: string): boolean =>
  emailShape.test(value) && length(value) <= waypointDetailLimits.email;

/** isWaypointPropertyKey reports a slug that can be lined up as a column across waypoints. */
export const isWaypointPropertyKey = (value: string): boolean =>
  waypointPropertyKeyShape.test(value) && length(value) <= waypointDetailLimits.propertyKey;

/**
 * waypointPropertyValueMatchesFormat reports whether a custom field's value is the KIND of thing
 * the format it declares says it is.
 *
 * A format nothing checks is a hint: a field declared `distance` carrying "soon" would reach every
 * renderer, and each would print the text, so the format would say one thing and the screen
 * another.
 *
 * An EMPTY value passes whatever the format. Emptiness is how a field says it has no value yet, and
 * refusing it would make an author choose the format last.
 *
 * Each format is read off the characters, so the answer is one on every engine. A `number`, a
 * `distance` and a `duration` are a finite number written in base ten, and a `distance` and a
 * `duration` are no negative one: a place is no negative distance away and a stop lasts no
 * negative time, so a value another writer stored negative is refused where it is read. A
 * `url` is an address {@link isWaypointWebUrl} accepts. A `date` is a calendar day that exists,
 * written `YYYY-MM-DD`, or an RFC 3339 instant on such a day, with its seconds and its offset.
 * `text` is anything.
 */
export const waypointPropertyValueMatchesFormat = (
  value: string,
  format: WaypointPropertyFormat,
): boolean => {
  const trimmed = value.trim();
  if (trimmed === "") {
    return true;
  }

  switch (format) {
    case "distance":
    case "duration":
      return isDecimalNumber(trimmed) && Number(trimmed) >= 0;
    case "number":
      return isDecimalNumber(trimmed);
    case "url":
      return isWaypointWebUrl(trimmed);
    case "date":
      return isWaypointDate(trimmed);
    default:
      // `text` is the open arm, and the only one.
      return true;
  }
};
