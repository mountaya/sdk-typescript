/**
 * The control glyph vocabulary.
 *
 * Every glyph a Mountaya control draws, named by the ROLE it plays rather than by the shape
 * it happens to have. `zoom-in` rather than `plus`, because the role is what stays fixed
 * when a glyph set is swapped: a licensee keying their table `plus` would have to know
 * which control happens to use a plus today, and would be wrong the moment one changes.
 *
 * This list is the contract between `@mountaya/elements-react`'s controls and whoever supplies
 * their glyphs. A control asking for a name that is not here has no fallback, so the list
 * is exported and covered by a test rather than left implicit in the generated table.
 */

export const UI_GLYPHS = [
  // The contextual-menu ACTION vocabulary, prefixed so it reads as one family.
  //
  // A menu action is a role in the strongest sense the rest of this list means: `action-merge`
  // is "fold this into its neighbour", and every surface that offers it (a row menu, a seam
  // between two rows, a keyboard shortcut sheet) must draw the same thing. Naming them by
  // action rather than by shape is what lets a licensee key their table once and have every
  // menu agree, and what lets the glyph change without a single call site moving.
  "action-delete",
  "action-edit",
  "action-engine",
  "action-export",
  "action-group",
  "action-insert",
  "action-insert-after",
  "action-insert-before",
  "action-merge",
  "action-merge-next",
  "action-merge-previous",
  // Repositioning an entity by pointing at where it should go. Named for the ACT rather
  // than for the four-way arrow it draws, so a set whose move glyph is a hand keys it once.
  "action-move",
  "action-rename",
  "action-add",
  "action-set-speed",
  "action-split",
  "action-split-merge",
  // The rest of the menu and button verbs the studio's surfaces draw. Each names the ACT and
  // not the drawing, so several of them resolve to one shape in any given set and stay free
  // to diverge: a set drawing `action-retry`, `route-loop` and `shot-orbit` with one clockwise
  // arrow can give the orbit its own mark without a call site moving.
  //
  // `action-add-poi` and `action-add-waypoint` are the two halves of one button: the map's
  // context menu drops a plain point where there is nothing under the cursor, and adopts
  // the place that IS under it where there is one. They differ by what the click captures,
  // which is why they are two roles rather than one with a variant.
  "action-add-poi",
  "action-add-waypoint",
  // Freezing the camera a viewer opens on, from wherever the author has it now.
  "action-capture-view",
  // Opening the settings for the thing this row IS, as opposed to `preferences`, which is
  // the application's own.
  "action-configure",
  "action-copy",
  "action-duplicate",
  "action-embed",
  "action-disable-link",
  // Authoring a shape by hand, as a choice offered before anything is drawn. Distinct from
  // `freehand`, which labels a line that ALREADY was.
  "action-draw",
  // Arming the next map click to answer a coordinate field.
  "action-publish",
  "action-pick-point",
  // Making a route pass through the same point twice.
  "action-repeat-via",
  "action-reset",
  "action-retry",
  // Issuing a replacement share link, which revokes the one before it.
  "action-rotate-link",
  "action-send",
  "action-stop",
  // Opening the street-level panorama for a point. Its own role rather than `streetview`,
  // which is the draggable figure a reader positions: the two are the same destination
  // reached two ways, and a set is free to key them alike.
  "action-streetview",
  "action-ungroup",

  // The upward trend arrow that captions an elevation gain. Named for what it MEANS beside a
  // number rather than for the arrow it draws, so a set whose ascent glyph is a mountain
  // rather than a trend line keys it here and every readout follows.
  "ascent",
  // Its twin, for the meters a leg gives back. Both roles exist because a chip stating a gain
  // and a loss side by side needs the reader to tell them apart at eleven pixels, where a sign
  // in front of the number does not survive.
  "descent",
  "check",
  "chevron-down",
  "chevron-right",
  "chevron-up",
  "back",
  "close",
  "menu",
  "scope-organization",
  "scope-personal",
  "compass",
  "directions",
  "download",
  // The three severities an alert wears: `info` and `warning` qualify an action, and `error`
  // reports one failing. The set is complete on purpose: a severity vocabulary missing its
  // worst level makes the consumer choose a substitute, and every consumer chooses a
  // different one.
  "error",
  "folder",
  "freehand",
  "geolocate",
  // The reference material a surface can send its reader to. Named for what the link OFFERS
  // rather than for the book it draws, so a set whose guide glyph is a question mark keys it
  // once and every "how does this work" affordance follows.
  "guide",
  "info",
  "itinerary",
  "layers",
  "locked",
  "more",
  "pin",
  "pin-filled",
  "preferences",
  "routed",
  "search",
  "search-empty",
  "streetview",
  "warning",
  "zoom-in",
  "zoom-out",
  "zone",

  // The outcomes a settled step can wear that `error` above does not already cover, read
  // together with it: a reader tells a success from a failure by the mark before the colour,
  // and a status missing its glyph falls back to whichever neighbour a call site reached for,
  // which reports a failure looking exactly like a success.
  //
  // `rejected` is a refusal to take something (a dropped file in the wrong format), and is
  // neither `close`, which dismisses a surface, nor `error`, which reports one failing.
  // `skipped` is the one easiest to leave out and the one that matters most: a step that
  // never ran is not a failure, and drawing it as one makes a declined tool call read as a
  // broken product.
  "rejected",
  "skipped",
  "success",

  // The assistant, wherever it appears: the entry affordance, the panel header, the badge on
  // a row it is touching, the card that offers it. One role because a reader has to
  // recognise the same thing in all four.
  "agent",
  // Aborting the assistant's turn mid-stream. Separate from `action-stop` because the two
  // are drawn on different surfaces at different weights (a composer button and a menu
  // item), and a set that keys them alike simply repeats a glyph.
  "agent-stop",
  "api-key",
  // The two verdicts a reader can give a generated answer.
  "feedback-negative",
  "feedback-positive",
  // Leaving the application. Named for what the link DOES rather than for the arrow it
  // draws, so a set marking it with a superscript keys it once.
  "external-link",

  // The `datum-*` family: a glyph that captions a MEASURED VALUE rather than an action.
  //
  // They are a family because they share a failure. A readout strip is a row of numbers,
  // and at the size those are drawn the glyph is what tells a reader which number is which,
  // so a datum whose glyph is missing does not read as "no icon", it reads as the number
  // beside it. Naming them for the quantity rather than for the picture is what lets a set
  // draw altitude as a contour line instead of a mountain and stay correct.
  //
  // Several resolve to the same shape as an action role in any one set (`datum-speed` and
  // `action-set-speed` are both a gauge in ours), and that is the point of keeping them
  // apart: one captions a reading, the other changes it.
  "datum-aspect",
  "datum-difficulty",
  "datum-distance",
  "datum-duration",
  "datum-elevation",
  // The fallback caption, for a reading a surface can display but has no glyph for. The one
  // member of this family that names no quantity, and it is deliberate: a weather overlay
  // can carry a variable this vocabulary has never heard of, and a blank cell is worse than
  // a generic dial.
  "datum-generic",
  "datum-humidity",
  "datum-slope",
  "datum-snow-depth",
  "datum-snowfall",
  "datum-speed",
  // What the ground underfoot is made of, as opposed to `layers`, which is the map's own
  // stack of them.
  "datum-surface",
  "datum-temperature",
  "datum-visibility",
  // What kind of way a leg follows: a path, a track, a road.
  "datum-waytype",
  "datum-wind",

  // The `format-*` family: the file an export produces.
  //
  // Named for the format rather than for the picture, because the picture is a metaphor
  // that does not travel: ours draws GPX as a satellite and FIT as a watch, which is
  // legible here and would be nonsense in a product whose users know those formats from
  // somewhere else. A set keys the names and chooses its own metaphors.
  "format-csv",
  "format-fit",
  "format-geojson",
  "format-gpx",
  "format-kml",
  "format-kmz",
  "format-tcx",

  // The `camera-mode-*` family: how a fly-through follows a route.
  //
  // Keyed by the published camera-mode vocabulary rather than by the drawings, so the family
  // stays complete as a set. `camera-mode-director` and `camera-mode-smart` draw the same
  // marks as `agent` and `suggest` in our set and are still their own roles, because a
  // consumer restyling the card grid should not have to restyle the assistant with it.
  "camera-mode-chase",
  "camera-mode-cinematic",
  "camera-mode-director",
  "camera-mode-drone",
  "camera-mode-helicopter",
  "camera-mode-overview",
  "camera-mode-smart",

  // The `frame-*` family: the shape of the frame a video is rendered into.
  "frame-custom",
  "frame-square",
  "frame-vertical",
  "frame-widescreen",
  // The `media-*` family: transport controls over a preview.
  "media-loop",
  "media-pause",
  "media-play",
  "media-stop",
  // The two things a shot can be beyond a move: a pause on the spot, and a turn around it.
  "shot-hold",
  "shot-orbit",
  // The `profile-*` family: how an elevation profile is drawn over a frame.
  "profile-graph",
  "profile-minimal",
  "profile-strip",
  // Rendering the video itself, on the button that starts it.
  "video",

  // The sections an embed's configuration is grouped into. They are roles rather than
  // decoration: a collapsed accordion is read by its headers alone, so the glyph is half of
  // what a reader has to find the section by.
  "appearance",
  "controls",
  "default-view",
  "profile",
  // Light and dark, on the cards that choose between them.
  "theme-dark",
  "theme-light",

  // The `zone-mode-*` family: the primitive a zone's geometry is authored as. Keyed by the
  // published mode vocabulary so the set stays complete, and named for the primitive rather
  // than the drawing: a sector is an angular wedge whether a set draws it as a pie slice or
  // as a pair of bearings.
  "zone-mode-circle",
  "zone-mode-freehand",
  "zone-mode-polygon",
  "zone-mode-sector",
  "zone-mode-sensor",
  // How far a given activity can get from a point inside a budget. One role because the idea
  // appears in two places a reader moves between in a single gesture (the map menu that
  // offers it, and the panel it lands on), and two glyphs there would read as two ideas.
  "reachability",
  // The stretch of time something is in force, beside the dates that state it.
  "time-window",

  // Creating and renaming a collection. Their own roles rather than `action-add` and
  // `action-rename` beside a `folder`, because both are single glyphs in the sets that draw
  // them and composing two would not survive at the size a card header uses.
  "collection-edit",
  "collection-new",

  // Sharing, and the destinations a share row offers.
  //
  // The networks are roles like every other name here, and naming them is what lets their
  // artwork arrive through the provider seam: a studio that draws real brand marks holds a
  // licence for them, and a licence to draw a mark is not a licence for a package to
  // redistribute one. The role is the only half that can be published.
  //
  // The bundled set answers every network with the generic share glyph, because Lucide carries
  // no brand marks and an approximation would be worse than a neutral mark: a paper plane for
  // Telegram is a guess AT the trademark rather than a substitute FOR it. Identical marks stay
  // readable because every button in the row is named, which is the property a row of
  // destinations has to keep whichever set draws it.
  "share",
  "share-email",
  "share-facebook",
  "share-linkedin",
  "share-reddit",
  "share-telegram",
  "share-whatsapp",
  "share-x",

  // Bringing a route in from somewhere else: from a file the reader drops, and from a
  // service they name. Two roles because the affordance differs (one takes a file, the
  // other an identifier), and a reader choosing between them reads the glyph first.
  "import",
  "import-external",
  "upload",
  // The hand-writing mark, for the step where the reader takes over from the machine.
  // Distinct from `action-edit`, which is the verb on a row rather than a stage in a story.
  "authoring",
  // "How does this work": a question mark rather than the `guide`'s book, because they sit
  // side by side. The guide opens reference material, this opens an explanation of the rule
  // in front of you.
  "help",

  // The things a place can say about itself, on the section headers that group them.
  "amenities",
  "contact",
  "media",
  "properties",
  "timing",
  // A located place, as opposed to `pin`, which is the marker drawn for one. The two are
  // deliberately different: a search result naming a town and a pin dropped on a map are not
  // the same idea, and our set draws them differently.
  "place",

  // Wayfinding, on the surfaces that offer to find a route for the reader rather than take
  // one they already have.
  "explore",
  // The generated-content mark: a suggestion, a draft the machine seeded, a limit on how
  // many of them are left.
  "suggest",

  // Public and private, on the control that switches between them. `visibility-private`
  // rather than `locked`: the padlock in this pair states a CHOICE the author made, where
  // `locked` states something the reader may not have, and a set may well want to draw the
  // two differently.
  "visibility-private",
  "visibility-public",

  // The two shapes a generated route can take.
  "route-loop",
  "route-point-to-point",

  // The severity above `warning`, for a hazard rather than a caution.
  "danger",
  // The negative half of a capability table: a dash rather than a cross, because an activity
  // that cannot do something is not broken. Paired with `check` for the positive half.
  "unavailable",
] as const;

/** One of the control glyph roles. */
export type UiGlyph = (typeof UI_GLYPHS)[number];
