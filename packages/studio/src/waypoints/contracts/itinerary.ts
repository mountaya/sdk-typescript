/**
 * The `studio.itinerary` verbs the waypoints topic implements: placing a waypoint, the
 * authoring session that drafts one, what a saved one says about its place, and the details
 * dialog.
 *
 * The schemas of what a waypoint says about the place it marks (its timing, how to reach it, its
 * photos and links, the author's own fields) are declared here, beside the verb that writes them.
 *
 * A verb's contract sits in the topic whose default handler implements it, in the module its
 * namespace names. The itinerary namespace is implemented by several topics, so each states the
 * verbs of its own handlers and `bus/contracts/studioTools.ts` assembles them into the one table.
 */

import * as z from "zod";

import type { WaypointMode } from "@mountaya/client";

import { emptyInput, lngLatSchema, toolNoDataSchema } from "../../bus/contracts/shared.js";
import { poiCategorySchema } from "../../data/contracts/data.js";
import {
  DESCRIPTION_MAX_LENGTH,
  DISPLAY_NAME_MAX_LENGTH,
  DISPLAY_NAME_MIN_LENGTH,
  displayNameSchema,
} from "../../edit/rules/draftMetadata.js";
import type { WaypointPropertyFormat } from "../../rules/types.js";
import { editCommitOutputSchema } from "../../segments/contracts/itinerary.js";
import { hexColorSchema } from "../../segments/rules/colors.js";
import { waypointAmenitySchema, waypointPropertyFormatSchema } from "../rules/amenities.js";
import {
  isWaypointPhone,
  isWaypointWebUrl,
  waypointDetailLimits,
  waypointPhoneShape,
  waypointPropertyKeyShape,
  waypointPropertyValueMatchesFormat,
} from "../rules/details.js";
import { userWaypointIconSchema } from "../rules/icons.js";
import {
  waypointEditIntentSchema,
  waypointEditModeSchema,
  waypointPoiSeedSchema,
} from "../stores/waypointEdit.js";

/**
 * A URL a renderer will turn into a link, and so one this schema will not accept loosely.
 *
 * `.url()` alone admits `javascript:` and `data:`, both of which a href would honour. The API
 * applies the same http(s)-with-a-host rule; this is the half that fails a user's edit rather than
 * merely describing it.
 *
 * The address is judged by {@link isWaypointWebUrl} alone, the predicate the form reads, so a field
 * with no error is a write this schema takes. That predicate is `isWebAddress` of
 * `@mountaya/elements/profile`, the one rule a card links an address by: the contract's own opening
 * (the scheme in lower case, then two slashes), a host, and no character the API's parser refuses.
 *
 * Every bound in the schemas of this module is read from {@link waypointDetailLimits}, the one copy
 * of the contract's numbers the form reads too, so the bus and the form cannot disagree about a
 * ceiling. Zod counts a string's length in code points, as the contract's `maxLength` does: an
 * emoji is one character to both.
 */
const webUrlSchema = z
  .string()
  .max(waypointDetailLimits.url)
  .refine(isWaypointWebUrl, "Must be a full http(s) address.");

/**
 * Cut-off and stop timing, as the studio writes it.
 *
 * Both members are `.nullable()` on purpose: the wire spells "clear this field" as an explicit
 * null, and an optional-only schema could never say it. `cutoff_at` is an RFC 3339 string here
 * because a form produces text, and the handler hands the client the instant it names.
 *
 * The details objects of `studio.itinerary.waypoint.setDetails` (this one, the contact, the media
 * and the properties) are the wire's `WaypointTiming`, `WaypointContact`, `WaypointMedia` and
 * `WaypointProperty` kept as written, as a waypoint's stored record holds them: a form reads a
 * record and writes a patch in one shape, and the verb passes each object through with that one
 * instant as the only conversion. Its own members (`itineraryId`, `waypointId`) are the studio's
 * and are camelCased.
 */
const waypointTimingSchema = z.object({
  cutoff_at: z.string().datetime({ offset: true }).nullable(),
  stop_duration: z.number().int().min(0).nullable(),
});

/**
 * A telephone number, held to the rule the form holds it to: the contract's shape, at least three
 * digits, and at most the contract's ceiling.
 *
 * The shape and the ceiling alone would admit `+((` (it matches the pattern and dials nothing), so
 * the digit floor rides with them, as it does in the API's own validation. One predicate,
 * {@link isWaypointPhone}, answers for the form and for the bus, so a value the form refuses is one
 * an agent cannot write either.
 */
const waypointPhoneSchema = z
  .string()
  .max(waypointDetailLimits.phone)
  .regex(waypointPhoneShape, "Digits, spaces and + ( ) . / - only.")
  .refine(isWaypointPhone, "Must be a telephone number with at least three digits.");

/** How to reach the place a waypoint marks. Nullable throughout, for the same reason. */
export const waypointContactSchema = z.object({
  address: z.string().max(waypointDetailLimits.address).nullable(),
  booking_url: webUrlSchema.nullable(),
  email: z.string().email().max(waypointDetailLimits.email).nullable(),
  opening_hours: z.string().max(waypointDetailLimits.openingHours).nullable(),
  phone: waypointPhoneSchema.nullable(),
  website: webUrlSchema.nullable(),
});

/** Photos and links attached to a waypoint. Each list is nullable, never merely optional. */
export const waypointMediaSchema = z.object({
  links: z
    .array(
      z.object({
        label: z.string().min(1).max(waypointDetailLimits.linkLabel),
        url: webUrlSchema,
      }),
    )
    .max(waypointDetailLimits.media)
    .nullable(),
  photos: z
    .array(
      z.object({
        caption: z.string().max(waypointDetailLimits.photoCaption).nullable(),
        url: webUrlSchema,
      }),
    )
    .max(waypointDetailLimits.media)
    .nullable(),
});

/** What a custom field's value is under each format, as a refusal states it. */
const propertyFormatShapes: Readonly<Record<WaypointPropertyFormat, string>> = {
  date: "a day written YYYY-MM-DD, or an RFC 3339 instant on such a day",
  distance: "a number of meters written in base ten, no less than zero",
  duration: "a number of seconds written in base ten, no less than zero",
  number: "a finite number written in base ten",
  text: "any text",
  url: "a full http(s) address",
};

/**
 * One customer-defined field.
 *
 * `key` is the slug the contract declares, read from {@link waypointPropertyKeyShape}, the one copy
 * of the pattern the form reads too, and `value` is the kind of thing its `format` says it is, by
 * {@link waypointPropertyValueMatchesFormat}, the rule the form reads too: a distance or a duration
 * stored negative is refused here, under the field's `value`. This schema is what REJECTS an edit
 * before any write goes out; the API applies its own rule as defense in depth.
 */
export const waypointPropertySchema = z
  .object({
    format: waypointPropertyFormatSchema.nullable(),
    key: z
      .string()
      .min(1)
      .max(waypointDetailLimits.propertyKey)
      .regex(waypointPropertyKeyShape, "Lowercase letters, digits and hyphens only."),
    label: z.string().min(1).max(waypointDetailLimits.propertyLabel),
    value: z.string().max(waypointDetailLimits.propertyValue),
  })
  .superRefine((property, issueCtx) => {
    if (
      property.format !== null &&
      !waypointPropertyValueMatchesFormat(property.value, property.format)
    ) {
      issueCtx.addIssue({
        code: "custom",
        message: `"${property.value}" is no ${property.format}: ${propertyFormatShapes[property.format]}`,
        path: ["value"],
      });
    }
  });

/** WAYPOINT_NAME_RANGE is the length a waypoint's name holds to, as a message states it. */
const WAYPOINT_NAME_RANGE = `${DISPLAY_NAME_MIN_LENGTH} to ${DISPLAY_NAME_MAX_LENGTH} characters`;

/**
 * waypointModes is every way the contract places a waypoint, each keyed by itself: on a point, or
 * on a picked POI.
 *
 * The `satisfies` clause ties it to the generated `WaypointMode` in both directions: a mode the
 * contract adds leaves a missing key, and one it does not declare is an excess property.
 */
const waypointModes = {
  point: "point",
  poi: "poi",
} as const satisfies { [K in WaypointMode]: K };

/**
 * pickedPoiSeedSchema is the POI capture a waypoint placement carries, with its category
 * narrowed to {@link poiCategorySchema}, the studio's one POI vocabulary.
 *
 * {@link waypointPoiSeedSchema} keeps `category` a plain string on purpose: it is the shape a
 * draft stores, and a whole draft is not refused over a provenance field no rule reads. This
 * input is the boundary of the producer that resolves a real tile feature, so the narrowing is
 * here, and it is the schema the pois and search contracts take: a category the Data API
 * answers and a category a pick carries are one set, stated once.
 */
const pickedPoiSeedSchema = waypointPoiSeedSchema.extend({ category: poiCategorySchema });

/**
 * Every `itinerary` verb the waypoints topic implements, keyed by the name the bus dispatches.
 */
export const itineraryWaypointsToolContracts = {
  "studio.itinerary.waypoint.create": {
    capability: "editor",
    description: `Create a waypoint at a coordinate in one shot (no authoring session): persist a point or poi waypoint with the given position, icon, color, and name. While an import or a suggestion draft shows, the waypoint joins that draft instead and is saved with it: \`color\` is ignored there, since a draft's waypoint takes its activity's color, and the create answers \`conflict\` while the draft's save is out. A \`poi\` must be named (${WAYPOINT_NAME_RANGE}); a \`point\` may pass an empty name to stay unnamed.`,
    // The caller resolves the display attributes rather than the handler, because the gestures
    // behind this verb already know them: a "add this POI to my waypoints" action seeds the icon,
    // colour and name from the POI's own category.
    //
    // The name follows the waypoint's MODE, as the API does: a `poi` always carries one, and a
    // `point` may have none, which the empty string says. A name that is there is held to
    // `displayNameSchema` either way. Refusing here turns the API's 400 into a bounded input error.
    input: z
      .object({
        color: hexColorSchema,
        icon: userWaypointIconSchema,
        itineraryId: z.string(),
        lngLat: lngLatSchema,
        mode: z.enum(waypointModes),
        name: z.string().trim().max(DISPLAY_NAME_MAX_LENGTH),
      })
      .superRefine((input, issueCtx) => {
        if (input.name === "" && input.mode === "poi") {
          issueCtx.addIssue({
            code: "custom",
            message: "a point of interest needs a name",
            path: ["name"],
          });
        } else if (input.name !== "" && !displayNameSchema.safeParse(input.name).success) {
          issueCtx.addIssue({
            code: "custom",
            message: `a waypoint name is ${WAYPOINT_NAME_RANGE}`,
            path: ["name"],
          });
        }
      }),
    output: toolNoDataSchema,
  },
  "studio.itinerary.waypoint.detailsClose": {
    capability: "embedding",
    description: "Close the waypoint details dialog.",
    input: emptyInput,
    output: toolNoDataSchema,
  },
  "studio.itinerary.waypoint.detailsOpen": {
    // `embedding` rather than `editor`, because the dialog is a READER on a surface that grants no
    // editor verb: an embed or share visitor clicking a marker gets the waypoint's services, hours
    // and links as a card, and it is the capability set the dialog itself reads that decides
    // whether the same dialog offers a form. Gating the open on `editor` would leave the most
    // direct question a visitor can ask about a pin ("what is this place?") with no answer.
    capability: "embedding",
    description:
      "Open the details dialog on one waypoint, showing what the waypoint declares about itself (its services, timing, contact, media and custom fields) as a form for an editor and as a read-only card for a viewer.",
    input: z.object({ waypointId: z.string() }),
    output: toolNoDataSchema,
  },
  "studio.itinerary.waypoint.editBegin": {
    capability: "editor",
    description:
      "Begin authoring a waypoint: opens the edit session in the chosen mode (point drop or POI pick) with the supplied initial icon/color/name. Returns `edit-in-progress` when another segment or waypoint authoring session is already armed, and `not-found` when the draft or the itinerary it was asked on is not the one open, or does not hold the saved waypoint, once the collaboration lock answers. Returns `draft-open` while the import or the suggest surface shows and it names the itinerary behind it: with no draft staged, or for a waypoint the staged draft does not hold. A POI pick returns `upgrade-required` for a viewer who does not hold `map-pois`, whose map draws no point of interest. The open itinerary of an organization whose agreement does not include Map Studio is read-only: a begin on it returns `upgrade-required` before anything is armed.",
    input: z.object({
      initialColor: hexColorSchema,
      initialIcon: userWaypointIconSchema,
      initialLngLat: lngLatSchema.nullable(),
      initialName: z.string().max(DISPLAY_NAME_MAX_LENGTH),
      intent: waypointEditIntentSchema,
      mode: waypointEditModeSchema,
      waypointId: z.string(),
    }),
    output: toolNoDataSchema,
  },
  "studio.itinerary.waypoint.editCancel": {
    capability: "editor",
    description:
      "Cancel the waypoint authoring session open when the cancel runs: discard its draft, which never reached the saved waypoint, tear the engine down, and restore the pre-session POI view (enrichment set and group visibility). The cancel names no waypoint, so it closes whichever waypoint session is open at that moment. With none open it closes no session and gives no lock back: it ends whatever edit the map still holds and asks for the itinerary's tiles again.",
    // No waypoint id, as the segment cancel takes no segment id: a reader's Escape and a model's
    // call both mean the session on screen.
    input: emptyInput,
    output: toolNoDataSchema,
  },
  "studio.itinerary.waypoint.editCommit": {
    capability: "editor",
    description:
      "Commit the active waypoint authoring session: persist the draft (create or update) and tear the session down. `itineraryId` may be left out or null: the commit saves to the itinerary open in the editor, or to the staged draft that shows, and naming another itinerary than the one open while no draft shows returns `not-found`. Leaves the session open on a failed persist so the user can retry. A commit asked again while the same write is out is answered by that write, and a new waypoint committed again with another draft while its create is out returns `conflict`. Answers `closed`: false when the draft changed while its save was out, in which case the save lands and the session stays open on the change, to be committed again: for a `create` the session then stands for the saved waypoint, as an `update` under the id the API gave it.",
    // The itinerary is stated as the segment's commit states it: a string, null, or left out.
    input: z.object({ itineraryId: z.string().nullable().optional(), waypointId: z.string() }),
    output: editCommitOutputSchema,
  },
  "studio.itinerary.waypoint.editPropose": {
    capability: "editor",
    description:
      "Propose a new position for an existing waypoint by its new [lng, lat] (longitude first, WGS84 degrees): opens a live, draggable edit session for the user to adjust and Save. It does NOT persist. Calling it again for the SAME waypoint re-seeds the open draft to the new position, so you can iterate without the user saving in between. Resolves the saved icon/color/name from the active itinerary; returns an error for an unknown waypoint, `edit-in-progress` when another waypoint or segment edit is already armed, or `collab-locked` when a collaborator is already editing that waypoint. Returns `draft-open` while the import or the suggest surface shows and it names the itinerary behind it: with no draft staged, or for a waypoint the staged draft does not hold.",
    // The id and the new position, and nothing else. The saved colour, icon and name (and the
    // snapshot a cancel restores from) are the HANDLER's to resolve, because a caller reliably
    // knows only these two.
    input: z.object({ lngLat: lngLatSchema, waypointId: z.string() }),
    output: toolNoDataSchema,
  },
  "studio.itinerary.waypoint.editRedo": {
    capability: "editor",
    description: "Redo the last undone change to the active waypoint draft.",
    input: emptyInput,
    output: toolNoDataSchema,
  },
  "studio.itinerary.waypoint.editSetColor": {
    capability: "editor",
    description: "Set the color on the active waypoint draft; re-styles the rendered draft live.",
    input: z.object({ color: hexColorSchema, waypointId: z.string() }),
    output: toolNoDataSchema,
  },
  "studio.itinerary.waypoint.editSetIcon": {
    capability: "editor",
    description: "Set the icon on the active waypoint draft; re-styles the rendered draft live.",
    input: z.object({ icon: userWaypointIconSchema, waypointId: z.string() }),
    output: toolNoDataSchema,
  },
  "studio.itinerary.waypoint.editSetName": {
    capability: "editor",
    description: "Set the display name on the active waypoint draft.",
    input: z.object({ name: displayNameSchema, waypointId: z.string() }),
    output: toolNoDataSchema,
  },
  "studio.itinerary.waypoint.editSetPosition": {
    capability: "editor",
    description:
      "Set the position on the active waypoint draft from an engine placement. When a POI seed is carried, also re-seeds the draft icon + color + name from the POI category contract: the last POI wins and manual overrides are discarded.",
    input: z.object({
      lngLat: lngLatSchema,
      poiSeed: pickedPoiSeedSchema.nullable(),
      waypointId: z.string(),
    }),
    output: toolNoDataSchema,
  },
  "studio.itinerary.waypoint.editUndo": {
    capability: "editor",
    description: "Undo the last change to the active waypoint draft.",
    input: emptyInput,
    output: toolNoDataSchema,
  },
  "studio.itinerary.waypoint.recolor": {
    capability: "editor",
    description:
      "Recolor a saved waypoint to a hex color like #4c6ef5. Persists immediately: there is no draft for the user to save.",
    input: z.object({
      color: hexColorSchema,
      itineraryId: z.string(),
      waypointId: z.string(),
    }),
    output: toolNoDataSchema,
  },
  "studio.itinerary.waypoint.setDetails": {
    capability: "editor",
    description:
      "Set what a waypoint says about the place it marks: its services, its cut-off and expected arrivals, how to reach it, its photos and links, and the author's own fields. Every field is optional and each one given REPLACES its stored value wholesale rather than merging into it; send null to clear one. Persists immediately: there is no draft for the user to save.",
    input: z
      .object({
        amenities: z
          .array(waypointAmenitySchema)
          .max(waypointDetailLimits.amenities)
          .nullable()
          .optional(),
        contact: waypointContactSchema.nullable().optional(),
        description: z.string().max(DESCRIPTION_MAX_LENGTH).nullable().optional(),
        itineraryId: z.string(),
        media: waypointMediaSchema.nullable().optional(),
        properties: z
          .array(waypointPropertySchema)
          .max(waypointDetailLimits.properties)
          .nullable()
          .optional(),
        timing: waypointTimingSchema.nullable().optional(),
        waypointId: z.string(),
      })
      // A patch naming no field would be a write that changes nothing, which reads to the agent
      // as a successful edit and to the user as a control that did not work.
      .refine(
        (input) =>
          input.amenities !== undefined ||
          input.contact !== undefined ||
          input.description !== undefined ||
          input.media !== undefined ||
          input.properties !== undefined ||
          input.timing !== undefined,
        "At least one field must be given.",
      )
      // Duplicates in either list are rejected here rather than deduped: silently dropping one
      // makes a write report success while storing something the caller did not send.
      .refine(
        (input) =>
          input.amenities == null || new Set(input.amenities).size === input.amenities.length,
        "Each service can only be listed once.",
      )
      .refine(
        (input) =>
          input.properties == null ||
          new Set(input.properties.map((property) => property.key)).size ===
            input.properties.length,
        "Each field key can only be used once.",
      ),
    output: toolNoDataSchema,
  },
  "studio.itinerary.waypoint.setIcon": {
    capability: "editor",
    description:
      "Change a saved waypoint's icon (one of the pickable waypoint icons). Persists immediately: there is no draft for the user to save.",
    input: z.object({
      icon: userWaypointIconSchema,
      itineraryId: z.string(),
      waypointId: z.string(),
    }),
    output: toolNoDataSchema,
  },
} as const;
