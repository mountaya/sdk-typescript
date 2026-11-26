/**
 * The studio's copy, in English, and the reference every other language is checked against.
 *
 * It has the shape of the elements' copy (`strings.ts` of `@mountaya/elements/i18n`), for the
 * same reason: **a string that needs a value is a FUNCTION, never a template with a token.** A
 * token would need an interpolator, and an interpolator is the first half of a translation
 * runtime, which is exactly what a rendering package must not carry. A function needs nothing
 * at all, its arguments are type-checked at the call site, and a plural rule is written in the
 * language it belongs to rather than guessed by a runtime that has to be told which language it
 * is in.
 *
 * That last point is worth more than it sounds. French counts zero as singular and English does
 * not, so `search.itineraryCount(0)` is "Aucun itinéraire" here and "No itinerary" there, and
 * the rule lives in each language's own file, where the person writing that language can see it.
 *
 * `StudioStrings` is DERIVED from this object rather than declared beside it. The whole of the
 * copy cannot be mirrored by hand without going stale, and deriving means the French bundle is
 * checked against the real shape: a missing key, an extra one, or an argument list that drifted
 * is a compile error naming the key.
 */

import type { DataSchema } from "@mountaya/client";

export const enStrings = {
  /**
   * The words a dialog's chrome says, and the only copy in this bundle that is not about the
   * studio in particular.
   *
   * They are here because a consumer has no shared vocabulary of ours to reach. Declared ONCE:
   * every dialog spelling its own dismiss is a copy change made once per dialog and a
   * translation revision that silently misses one.
   *
   * `cancel` labels the transparent button beside a confirm, and `close` names the corner ✕ on
   * every dialog. The section holds no word for leaving a dialog that asks nothing. A dialog
   * with no action takes no action row at all, and one with an action ends on that action: a
   * "Done" below a ✕ that already closes gives a reader two controls for one outcome.
   */
  actions: {
    cancel: "Cancel",
    close: "Close",
  },
  agentLock: {
    blockedNav: "Wait for the assistant to finish before leaving.",
    editingThis: "The co-pilot is editing this.\nTry again when they're done.",
    layersLocked: "Layers are locked while the co-pilot works.",
    preferencesLocked: "Preferences are locked while the co-pilot works.",
    rowLocked: "The co-pilot is working on this itinerary.",
    stop: "Stop",
  },
  alerts: {
    geolocate_denied:
      "Location access was denied. Enable it in your browser settings to use this feature.",
    geolocate_unavailable: "Could not determine your location. Please try again.",
    geolocate_unsupported: "This browser does not support geolocation.",
  },
  amenities: {
    accommodation: "Accommodation",
    assistance: "Personal assistance",
    "cable-car": "Cable car",
    camping: "Camping",
    drinks: "Drinks",
    "drop-bag": "Drop bag",
    "first-aid": "First aid",
    food: "Food",
    "hot-meal": "Hot meal",
    "luggage-storage": "Luggage storage",
    medical: "Medical post",
    "mobile-signal": "Mobile signal",
    parking: "Parking",
    "pet-friendly": "Pets allowed",
    picnic: "Picnic area",
    "power-charging": "Charging point",
    "public-transport": "Public transport",
    "rest-area": "Rest area",
    shelter: "Shelter",
    shop: "Shop",
    showers: "Showers",
    shuttle: "Shuttle",
    snacks: "Snacks",
    "timing-checkpoint": "Timing checkpoint",
    toilets: "Toilets",
    viewpoint: "Viewpoint",
    waste: "Waste disposal",
    water: "Water",
    "wheelchair-access": "Wheelchair access",
    wifi: "Wi-Fi",
  },
  amenityGroups: {
    access: "Getting there",
    comfort: "Comfort",
    logistics: "Logistics",
    safety: "Help and safety",
    stay: "Staying over",
    sustenance: "Food and drink",
  },
  collab: {
    locked: "A collaborator is editing this.\nTry again when they're done.",
    lockedBy: (name: string): string => `${name} is editing this.
Try again when they're done.`,
    peerViewing: (name: string): string => `${name} is viewing.`,
    roster: {
      ariaLabel: "Collaborators",
      overflow: (count: number, names: string): string =>
        count === 1
          ? `${count} more collaborator: ${names}`
          : `${count} more collaborators: ${names}`,
      unknownPeer: "Teammate",
    },
  },
  confirm: {
    confirm: "Confirm",
    delete: "Delete",
    deleteCollection: {
      body: "Delete this collection? Only the collection is removed: the itineraries and zones inside it are not deleted, and they stay in every other collection they belong to. This cannot be undone.",
      title: "Delete collection",
    },
    deleteCollectionAcknowledge:
      "I understand this permanently deletes the collection and breaks any share link or embed that points at it.",
    deleteItinerary: {
      body: "Delete this itinerary? Its segments and waypoints are deleted with it, and every share link and every embed pointing at it stops showing it. This cannot be undone.",
      title: "Delete itinerary",
    },
    deleteItineraryAcknowledge:
      "I understand this permanently deletes the itinerary and all its segments and waypoints.",
    deleteZone: {
      body: "Delete this zone? Every collection embed and every collection share link that shows it stops showing it. This cannot be undone.",
      title: "Delete zone",
    },
    deleteZoneAcknowledge: "I understand this permanently deletes the zone.",
    merge: "Merge",
    mergeSegments: {
      body: (first: string, second: string): string =>
        `Merge “${first}” and “${second}”? They become a single segment named “${first}”. Their via points are combined and the route is recalculated from end to end. Unlike grouping, which only presents segments together, merging removes the boundary between them for good. This cannot be undone.`,
      title: "Merge segments",
    },
    removeSegment: {
      body: "Delete this segment? It is removed from the itinerary, with the stretch of route it draws. This cannot be undone.",
      title: "Delete segment",
    },
    removeSegmentAcknowledge: "I understand this removes the segment from the itinerary.",
    removeWaypoint: {
      body: "Delete this waypoint? It is removed from the itinerary, with everything it records. This cannot be undone.",
      title: "Delete waypoint",
    },
    removeWaypointAcknowledge: "I understand this removes the waypoint from the itinerary.",
    serverToolFallback: (name: string): string => `Run the “${name}” action?`,
    setSegmentMode: {
      body: "Change this segment's routing engine? Its line is recomputed, so its current shape and via points may change. This cannot be undone.",
      confirm: "Change engine",
      title: "Change routing engine",
    },
    split: "Split",
    splitSegment: {
      body: (name: string, distance: string): string =>
        `Split “${name}” ${distance} from its start? It becomes two segments, and both keep the color, speed, and group of the original. This cannot be undone.`,
      title: "Split segment",
    },
    title: "Confirm action",
    unpublish: "Unpublish",
    unpublishItinerary: {
      body: "Unpublish this itinerary? Every share link and every embed pointing at it stops showing it. Your draft keeps all its segments, waypoints, and groups, and you can publish it again at any time.",
      title: "Unpublish itinerary",
    },
    unpublishItineraryAcknowledge:
      "I understand this stops every share link and every embed from showing this itinerary.",
    unpublishZone: {
      body: "Unpublish this zone? Every collection embed and every collection share link that shows it stops showing it. Your draft keeps its shape and its details, and you can publish it again at any time.",
      title: "Unpublish zone",
    },
    unpublishZoneAcknowledge:
      "I understand this stops every collection embed and every collection share link from showing this zone.",
  },
  content: {
    backToList: "Back to itineraries",
    import: {
      description: "Turn a recorded track into an itinerary you can edit.",
      title: "Import an itinerary",
    },
    suggest: {
      description:
        "Set an activity, a distance, and an ascent, and we'll draft itineraries that match.",
      title: "Suggest itineraries",
    },
  },
  contextmenu: {
    addPoiWaypoint: "Add POI to waypoints",
    coordinates: "Coordinates",
    copied: "Copied",
    copyCoordinates: "Copy coordinates",
    createWaypoint: "Create waypoint here",
    createWaypointFailed: "This waypoint could not be created.",
    googleMaps: "Open in Google Maps",
    overlayRange: (min: string, max: string): string => `Between ${min} and ${max}`,
    overlayTime: "As of",
    reachability: "Reachability from here",
    reachabilityFailed: "The zone editor could not be opened.",
    streetview: "Open in Street View",
    zoneLabel: "Zone",
    zoneWindowFrom: (start: string): string => `Active from ${start}`,
    zoneWindowRange: (start: string, end: string): string => `Active ${start} to ${end}`,
    zoneWindowUntil: (end: string): string => `Active until ${end}`,
    /** Where the map is too far out for a right-click to name a precise place. */
    zoomInForDetails: "Zoom in to see more details.",
  },
  controls: {
    layers: "Layers",
    pois: {
      categories: "Categories",
      displayOnMap: "Display on map",
      /** Shown over a map whose POI filters hide points a reader may be looking for. */
      filterWarning:
        "Some POI filters are on, so some points are hidden. Adjust them in this menu.",
      groups: {
        food: "Food & drink",
        health: "Health",
        lodging: "Lodging",
        parking: "Parking",
        toilets: "Toilets",
        viewpoints: "Viewpoints",
        water: "Water",
      },
      status: {
        all: "All",
        none: "None",
        some: "Filtered",
      },
      title: "Points of Interest",
    },
    tooltip: {
      poisDescription: "Show huts, water, shelter and more.",
      poisTitle: "Public POIs",
    },
  },
  copilot: {
    close: "Close the co-pilot",
    closeLocked: "The co-pilot is working. Closing would hide the Stop control.",
    errorNoAccess:
      "The co-pilot is available to editors of this organization. Ask an owner or admin for a non-viewer role.",
    errorNoResource: "Open an itinerary or zone to use the co-pilot.",
    errorNotConfigured: "This organization has no AI provider configured yet.",
    /**
     * What a message sent from a personal itinerary or zone is answered with. A co-pilot run
     * belongs to an organization, which brings the AI provider it runs on, so a resource in the
     * personal space has no run to open, and `errorNoResource` would tell its reader to open the
     * very thing they have open.
     */
    errorPersonalResource:
      "The co-pilot works on itineraries and zones that belong to an organization, not on those in your personal space.",
    itinerary: {
      placeholder: "Add 300 m of ascent and show the hillshade",
    },
    noAccess: {
      body: "The co-pilot edits the map for you, so it is available to members with an editor role (owner, admin, or contributor) in this organization.",
      headline: "Co-pilot needs edit access",
    },
    noResource: {
      body: "Open an itinerary or zone, then ask the co-pilot to draft, refine, or adapt it.",
      headline: "Open a resource to begin",
    },
    open: "Ask the co-pilot",
    /**
     * The body the co-pilot shows over a personal itinerary or zone, for the reason
     * `errorPersonalResource` gives: `noResource` asks for something to be opened, and here
     * something is.
     */
    personalResource: {
      body: "The co-pilot works on itineraries and zones that belong to an organization, not on those in your personal space.",
      headline: "Co-pilot needs an organization",
    },
    setup: {
      askAdmin: "Ask an owner or admin of this organization to add an AI provider.",
      body: "This organization brings its own AI provider credentials to power the co-pilot. Add a provider to get started.",
      configure: "Configure AI provider",
      headline: "Set up the co-pilot",
    },
    /** What a viewer the co-pilot is withheld from reads where a host draws nothing of its own. */
    withheld: "The co-pilot is not part of your agreement.",
    zone: {
      placeholder: "Show the area reachable in 30 min on foot",
    },
  },
  director: {
    activity: "Directing the camera…",
    directing: "Directing the camera…",
    emptyHint:
      "Describe the shots you want and I'll stage them on the preview: orbits, reveals, holds, and the pacing.",
    errorNoOrganization: "The itinerary is still loading. Try again in a moment.",
    /** The heading the video wizard's Camera step draws over the assistant, under its styles. */
    heading: "Assistant",
    placeholder: "Describe the camera moves you want…",
    stop: "Stop",
  },
  /**
   * The dialog `studio.itinerary.directions.open` opens, and the printable sheet it generates.
   *
   * `legTo` captions a maneuver with the distance to the next one, and `subtitle` is printed under
   * the itinerary's name at the top of the sheet. Every other word is the dialog's own.
   */
  directions: {
    body: "Every maneuver is listed with its running distance and time, and the waypoints you pass are marked along the route.",
    description: "Generate a printable turn-by-turn directions sheet for this itinerary.",
    descriptionSegment: "Generate a printable turn-by-turn directions sheet for this segment.",
    empty:
      "This itinerary has no turn-by-turn directions yet. Add a routed segment to generate them.",
    error: "The directions could not be generated. Please try again.",
    errorTitle: "Directions failed",
    generate: "Print directions",
    legTo: (distance: string): string => `then ${distance}`,
    loadError: "This itinerary could not be loaded. Please try again.",
    scope: {
      label: "What to include",
      whole: "Whole itinerary",
    },
    subtitle: "Turn-by-turn directions",
    title: "Print directions",
    titleSegment: "Print segment directions",
  },
  draftProvenance: {
    import: {
      description:
        "Adjust the route, then create your itinerary to start adding segments and waypoints.",
      title: "Imported draft - not saved yet",
    },
    suggest: {
      description:
        "Adjust the route, then create your itinerary to start adding segments and waypoints.",
      title: "Suggested route - not saved yet",
    },
  },
  duplicate: {
    confirm: "Duplicate",
    contiguityHint:
      "Only the first or last remaining segment can be removed, so the route stays continuous.",
    failed: "This itinerary could not be duplicated.",
    loading: "Loading the itinerary…",
    minSegments: "Keep at least one segment.",
    nameError: "Name must be between 2 and 30 characters.",
    nameLabel: "Name",
    namePrefill: (name: string): string => `${name} (copy)`,
    segmentsLabel: "Segments",
    /** Why the copy cannot be made: a partial selection names more segments than one copy may. */
    segmentsTooMany: "Keep every segment, or at most 1,000 of them.",
    title: "Duplicate itinerary",
    waypointOutOfRange: "This waypoint sits outside the segments you kept.",
    waypointsLabel: "Waypoints",
    /** Why the copy cannot be made: a partial selection names more waypoints than one copy may. */
    waypointsTooMany: "Keep every waypoint, or at most 5,000 of them.",
  },
  editCollection: {
    descriptionLabel: "Description",
    nameError: "Name must be between 2 and 30 characters.",
    nameLabel: "Name",
    namePlaceholder: "My collection",
    save: "Save changes",
    subtitle:
      "A collection groups the itineraries and zones of one organization, and every member of that organization sees it. A collection in your personal space is yours alone.",
    title: "Edit collection",
  },
  editing: {
    /**
     * What a reader is told when a save left the edit open: the draft changed while the save
     * was out, so the commit answered `closed: false`, and one more save keeps the change.
     */
    changedWhileSaving:
      "You changed this while it was saving, so it is still open. Save again to keep your latest changes.",
    /**
     * The keys an editing surface's shortcut line names, each as the reader's keyboard prints it.
     * ⌘ and ⇧ are the glyphs an Apple keyboard prints, and no language spells them otherwise.
     */
    keys: {
      command: "⌘",
      control: "Ctrl",
      enter: "Enter",
      escape: "Esc",
      shift: "⇧",
      y: "Y",
      z: "Z",
    },
    /**
     * The line the route-hazard prompt's body closes on, after the sentence of each hazard the
     * route crosses.
     */
    routeHazardClosing: "Add the point anyway, or place it elsewhere to route around.",
    routeHazardConfirm: "Use this route",
    /**
     * Each hazard a route can cross, as the route-hazard prompt tells it: the prompt's title when
     * it is the only kind the route crosses, and the sentence saying who the way is for.
     */
    routeHazards: {
      forbidden: {
        sentence: "This route goes through a way closed to everyone.",
        title: "Route through a closed way",
      },
      "local-access": {
        sentence:
          "This route goes through a way open only to people going to a place on it, such as residents, customers or deliveries.",
        title: "Route through a local-access way",
      },
      permit: {
        sentence: "This route goes through a way open only to holders of a permit.",
        title: "Route needs a permit",
      },
      private: {
        sentence: "This route goes through private land, open only to its owner and their guests.",
        title: "Route through private land",
      },
      restricted: {
        sentence:
          "This route goes through a way whose access is restricted, though the map does not say to whom.",
        title: "Route through a restricted way",
      },
      service: {
        sentence:
          "This route goes through a service way, meant for reaching or maintaining the premises along it.",
        title: "Route through a service way",
      },
      tollway: {
        sentence: "This route goes through a way that charges a toll.",
        title: "Route through a tollway",
      },
    },
    /** The route-hazard prompt's title when the route crosses more than one kind of hazard. */
    routeHazardsTitle: "Route through restricted ways",
    segmentAddPoint: "Click to add the next point",
    segmentEditBeginFailed: "This segment could not be opened for editing.",
    segmentFinishHint: "Press Enter to save, Esc to cancel",
    segmentReshape: "Click to add points, drag to reshape",
    segmentSaveFailed: "This segment could not be saved.",
    segmentSplitFailed: "This segment could not be split.",
    segmentViaCapCounter: (count: number, max: number): string => `${count} / ${max} points`,
    segmentViaCapReached: (max: number): string => `Maximum of ${max} points reached`,
    segmentViaCapRefused: (max: number): string =>
      `A routed segment holds at most ${max} points. Drag the line to reshape it instead.`,
    /** The line of keyboard shortcuts above an editing surface's save button. */
    shortcuts: {
      back: "Back",
      cancel: "Cancel",
      commit: "Save",
      label: "Keyboard shortcuts",
      redo: "Redo",
      undo: "Undo",
    },
    splitPickAt: (distance: string): string => `Cut ${distance} from the start`,
    splitPickHint: "Click the route where you want to split it",
    splitPickOnEnd: "Too close to the end: aim further along",
    splitPickTooFar: "Move closer to the route",
    suggestPickEnd: "Click on the map to set the ending point",
    suggestPickStart: "Click on the map to set the starting point",
    waypointClickAPoi: "Click a POI to capture it",
    waypointClickToCapture: "Click to capture this POI",
    waypointClickToDrop: "Click to drop the waypoint",
    waypointClickToMove: "Click to move the waypoint",
    zoneDraw: "Click to draw the zone",
    zoneFinishHint: "Press Enter to finish, Esc to cancel",
    zoneOutlineCrossing: "The outline can't cross itself",
    zonePickOrigin: "Click on the map to set the origin",
    zoneReshape: "Drag the handles to reshape the zone",
  },
  editor: {
    editInProgress: "Finish or cancel your current edit first.",
    unsavedEdits: {
      body: "Discarding clears the changes you were making. Continue editing to keep your work.",
      continue: "Continue editing",
      discard: "Discard & leave",
      leaveRefused: "This draft could not be discarded.",
      title: "Unsaved changes",
    },
  },
  embed: {
    allowlist: {
      all: "All",
      overlaysPlaceholder: "Select overlays…",
      /**
       * How a picker counts what it holds when not even one name fits whole on its line, in
       * place of a name cut short.
       */
      selectedCount: (count: number): string => `${count} selected`,
      specific: "Specific",
      terrainsPlaceholder: "Select terrains…",
    },
    /**
     * The words of the section an embed's code is read in: each step of putting the element
     * on a site, in the order a developer takes them.
     */
    code: {
      component: {
        description:
          "A React module of its own: it imports the stylesheet, builds a client on your publishable key and renders the table.",
        title: "Add the component",
      },
      copied: "Copied",
      copy: "Copy code",
      copyCommand: "Copy command",
      domainsTitle: "Check your allowed domains",
      iframe: {
        description:
          "Paste it into your page's HTML, where the map should appear. The width and the height are yours to set.",
        title: "Paste the iframe",
      },
      iframeTitle: (name: string): string => `${name} - Mountaya`,
      install: {
        description:
          "The tables are React components and need React 19. Keep every @mountaya package at the same version: they are released together.",
        title: "Install the packages",
      },
      keyTitle: "Choose a publishable key",
      /** Where a developer who does not write React finds the same rows. */
      otherFrameworks:
        "Not using React? @mountaya/elements/profile derives the same rows, for markup of your own.",
      /**
       * A step's place in the list, read before its title and ending on the mark that parts
       * the two, which is the language's to write.
       */
      step: (position: number): string => `Step ${position}:`,
    },
    collection: {
      pickerDescription:
        "Frame this itinerary's embed inside a collection it belongs to, so the collection's content renders around it.",
      pickerEmpty: "This itinerary is not in any collection yet.",
      pickerLabel: "Collection",
      pickerPlaceholder: "No collection",
    },
    /**
     * What each column of a table states, under the name the table itself heads it with, and
     * the waypoint table's service filter.
     */
    columns: {
      filter: {
        description:
          "Let visitors narrow the table to the waypoints that offer every service they pick.",
        heading: "Filter",
        label: "Filter by service",
      },
      /** Said of the column that names each row, which a table always carries. */
      locked: "Always shown: it names each row.",
      segment: {
        altitude: "The lowest and the highest altitude of the segment.",
        difficulty: "The segment's difficulty, as the itinerary states it.",
        distance: "The segment's length, then the distance covered so far.",
        duration: "The time the segment takes.",
        elevation: "The segment's ascent and descent, then the ascent so far.",
        profile: "The itinerary's profile, with the segment lit.",
      },
      waypoint: {
        altitude: "The altitude at the waypoint.",
        amenities: "The services the waypoint offers.",
        cutoff: "The time by which the waypoint must be left.",
        distance: "The distance from the start.",
        elevation: "The ascent and descent since the previous waypoint.",
        profile: "The itinerary's profile, with the stretch that reaches the waypoint lit.",
        properties: "The waypoint's custom fields.",
      },
    },
    defaultView: {
      bearingLabel: "Bearing",
      capture: "Set current view as default",
      centerLabel: "Center",
      help: "Frame the preview the way you want it to open, then capture it. Visitors land on exactly this view.",
      pitchLabel: "Pitch",
      zoomLabel: "Zoom",
    },
    /**
     * What the organization's allowed domains mean for the element at hand, in the words the
     * organization's own security page and the documentation say them in: allowed domains,
     * embedded maps, the publishable key, a listed site.
     *
     * The list answers two questions, and an empty one answers both alike. An embedded map
     * loads only on a listed site, and a table calls the API from the page with the publishable
     * key, which the API accepts only from a listed site. So with no domain listed neither works
     * on any site but Mountaya's own, and each element is warned in its own words.
     *
     * An embed is published under an agreement, which keeps the organization's sites Mountaya's
     * to list, while its owners and admins add the local addresses they develop on themselves
     * (not counted toward the limit). So every sentence that says what to do says both, as the
     * security page's agreement copy does: tell us each site, add localhost yourself. A list
     * holding local addresses alone (`isLoopbackDomain`) is warned as an empty one is: the element
     * works there while the publisher develops, and on no live site yet.
     */
    domains: {
      embedListed: (domains: string): string =>
        `This embedded map loads only on a listed site: ${domains}. Mountaya keeps your sites under your agreement: tell us any other site that shows it. While you develop, add localhost with its port to your allowed domains yourself: it does not count toward your limit.`,
      embedLocalOnly: {
        body: (domains: string): string =>
          `Only local addresses are listed: ${domains}. This embedded map loads there while you develop, but on no live site yet. Mountaya keeps your sites under your agreement: tell us each site you embed it on.`,
        title: "This embedded map loads on no live site yet",
      },
      embedNone: {
        body: "An embedded map loads only on a listed site. With no domain listed it loads on no site but Mountaya's own. Mountaya keeps your sites under your agreement: tell us each site you embed it on. While you develop, add localhost with its port to your allowed domains yourself, such as localhost:5173: it does not count toward your limit.",
        title: "This embedded map loads on none of your sites yet",
      },
      embedUnknown:
        "An embedded map loads only on a site listed in your organization's allowed domains. Mountaya keeps your sites under your agreement: tell us each site you embed it on. While you develop, add localhost with its port to your allowed domains yourself: it does not count toward your limit.",
      manage: "Manage allowed domains",
      /** Joins the domains a sentence names. */
      separator: ", ",
      tableListed: (domains: string): string =>
        `The API accepts your publishable key only from a listed site: ${domains}. Mountaya keeps your sites under your agreement: tell us any other site that shows the table. While you develop, add localhost with its port to your allowed domains yourself: it does not count toward your limit.`,
      tableLocalOnly: {
        body: (domains: string): string =>
          `Only local addresses are listed: ${domains}. The table works there while you develop, but on no live site yet, since the API accepts your publishable key only from a listed site. Mountaya keeps your sites under your agreement: tell us each site that shows the table.`,
        title: "No live site can use your publishable key yet",
      },
      tableNone: {
        body: "The API accepts your publishable key only from a listed site, so with no domain listed the table works on none of your sites. Mountaya keeps your sites under your agreement: tell us each site that shows the table. While you develop, add localhost with its port to your allowed domains yourself, such as localhost:5173: it does not count toward your limit.",
        title: "No site can use your publishable key yet",
      },
      tableUnknown:
        "The API accepts your publishable key only from a site listed in your organization's allowed domains. Mountaya keeps your sites under your agreement: tell us each site that shows the table. While you develop, add localhost with its port to your allowed domains yourself: it does not count toward your limit.",
    },
    /**
     * What an itinerary can be embedded as. `caption` is the line under the switcher, saying how
     * the open element reaches a site; `description` is what its row of the list says.
     */
    elements: {
      label: "Element",
      map: {
        caption: "An iframe, for any website.",
        description: "The interactive map and its elevation profile, in an iframe.",
        name: "Embedded map",
      },
      "segment-table": {
        caption: "A React component.",
        description: "The itinerary's segments, one per row, as a React component.",
        name: "Segment table",
      },
      switcherLabel: "Switch element",
      "waypoint-table": {
        caption: "A React component.",
        description: "The itinerary's waypoints and their services, as a React component.",
        name: "Waypoint table",
      },
    },
    fields: {
      preferred_language: "Language",
      preferred_theme: "Theme",
      preferred_unit_length: "Distance units",
      preferred_unit_pace: "Travel rate",
      preferred_unit_slope: "Slope units",
      preferred_unit_temperature: "Temperature units",
      segments_color: "Segment color",
      segments_color_clear: "Clear the segment color",
      segments_color_placeholder: "Each segment keeps its own color",
      terrain: "Terrain",
      terrain_variant: "Map tint",
      with_access_restrictions: "Access restrictions",
      with_directions_control: "Directions button",
      with_download_control: "Download button",
      with_navigation_control: "Zoom buttons",
      with_overlays: "Overlays",
      with_overlays_control: "Time slider",
      with_preferences_control: "Preferences button",
      with_profile_analysis: "Analysis",
      with_profile_characteristics: "Characteristics",
      with_profile_elevation: "Elevation graph",
      with_profile_pace_control: "Pace",
      with_streetview_control: "Street View",
      with_terrains: "Terrains",
    },
    fieldsDesc: {
      with_access_restrictions:
        "Show the stretches of a route closed or restricted to the public, with their warning icon.",
      with_directions_control: "Let viewers print the route directions.",
      with_download_control: "Let viewers download the itinerary.",
      with_navigation_control: "Show the zoom buttons and the compass.",
      with_overlays_control:
        "Let viewers move the overlays backwards or forwards in time with the time slider.",
      with_preferences_control: "Let viewers change units, theme, and terrain.",
      with_profile_analysis: "Show the surface and way-type analysis bars.",
      with_profile_characteristics:
        "Show the route's key figures, like distance and elevation gain.",
      with_profile_elevation: "Show the elevation graph.",
      with_profile_pace_control:
        "Let viewers enter their own travel pace and read the itinerary re-timed for it.",
      with_streetview_control: "Show the Street View pegman to drop into panoramas.",
    },
    gated: {
      noKey: {
        description: "Select or create a publishable key to copy the embed code.",
        title: "Select a publishable key",
      },
    },
    /** The picker of the itinerary a table lists, where the wizard is open on a collection. */
    itinerary: {
      pickerDescription:
        "A table lists one itinerary. Choose which of this collection's itineraries it shows.",
      pickerEmpty: "This collection holds no itinerary yet.",
      pickerLabel: "Itinerary",
      pickerPlaceholder: "Choose an itinerary",
    },
    key: {
      createCta: "Create a publishable key",
      description: "The key that authorizes Map Publishing on your site.",
      empty:
        "No publishable key available. Ask an organization admin to create one with the Map Publishing scope.",
      label: "Publishable key",
      placeholder: "Choose a key",
      sessionToken:
        "This organization requires a session token for Map Publishing. The snippet's script asks your page for one each time the embed needs it: set its endpoint to the one on your server that mints a token with a secret key. Or relax the requirement in security settings.",
      sessionTokenLink: "Open security settings",
      /** The same requirement, said of a table: its code keeps the token, not a script. */
      sessionTokenTable:
        "This organization requires a session token for Map Publishing. The code asks your own endpoint for one and keeps it fresh: set its address to the one on your server that mints a token with a secret key. Or relax the requirement in security settings.",
    },
    notEmbeddable:
      "This itinerary cannot be embedded. Only itineraries owned by an organization can be embedded in a website.",
    notEmbeddableCollection:
      "This collection cannot be embedded. Only collections owned by an organization can be embedded in a website.",
    /** What the wizard says in an Embedded Studio, whose page cannot preview or build an embed. */
    notOffered:
      "Embeds are configured in the Mountaya web app. This studio cannot preview or build one.",
    options: {
      terrainVariant: {
        dark: "Night",
        light: "Day",
      },
      theme: {
        dark: "Dark",
        light: "Light",
      },
    },
    overlaysOther: "Other",
    preview: {
      /** Said in a table's place when its published itinerary could not be read. */
      loadFailed: "The published itinerary could not be loaded. Reload the page and try again.",
      title: (name: string): string => `${name} preview`,
    },
    reset: {
      columns: {
        description: "Show the table's default columns again.",
        title: "Reset columns",
      },
      defaultView: {
        description: "Clear the default view and open at the route.",
        title: "Reset default view",
      },
      section: {
        description: "Reset to your organization's defaults.",
        title: "Reset section",
      },
    },
    /** Named for the control(s) that have to be on first, so the tooltip is an instruction. */
    requiresField: (fields: string): string =>
      `Turn ${fields} on first. This is shown alongside them.`,
    /** Joins the named controls inside requiresField, so the sentence reads as one list. */
    requiresFieldSeparator: " and ",
    safetyRestricted:
      "Your organization has disabled this capability for Map Publishing. Adjust it in your security settings.",
    /**
     * What stands at the end of a section's row: how far it stands from the defaults, and what
     * withholds the code.
     */
    sectionChanges: (count: number): string =>
      count === 1 ? "1 change from the defaults" : `${count} changes from the defaults`,
    /** The sentence each section opens on, under its name. */
    sectionHelp: {
      appearance: "The language, the units and the look the map opens with.",
      appearanceTable: "The language and the units the table is written in.",
      code: "What a site needs to show this map.",
      codeTable: "What a React app needs to show this table.",
      columns: "What the table states about each row.",
      controls: "The buttons visitors get on the map.",
      general: "Who may embed this itinerary, and what it is shown with.",
      generalCollection: "Which of this collection's itineraries the table lists.",
      layers: "The terrains and the overlays visitors can switch between.",
      profile: "What the panel under the map shows.",
    },
    sections: {
      appearance: "Appearance",
      code: "Code",
      collection: "Collection",
      columns: "Columns",
      controls: "Map controls",
      defaultView: "Default view",
      general: "General",
      layers: "Layers",
      profile: "Profile panel",
    },
    /** The name of the list of sections: what these are sections of. */
    sectionsLabel: "Embed sections",
    /** The stage's own name: the landmark a reader moves to, whichever element it previews. */
    stageLabel: "Preview",
    /**
     * The line beside the wizard's one action: what the code is, or what stands between the
     * reader and it.
     */
    status: {
      map: "An iframe: paste it where the map should appear.",
      noLiveSite: "This embedded map loads on no live site yet: see Code.",
      noSite: "This embedded map loads on none of your sites yet: see Code.",
      table: "A React component: the install steps are under Code.",
      tableNoLiveSite: "No live site can use your publishable key yet: see Code.",
      tableNoSite: "No site can use your publishable key yet: see Code.",
      unpublished: "Publish this itinerary to embed it.",
    },
    /** What the wizard says of a target it could not read, which is no refusal to embed it. */
    targetLoadFailed:
      "This could not be loaded, so it cannot be embedded yet. Reload the page and try again.",
    title: "Embed in my website",
  },
  export: {
    description: "Choose a format to download this itinerary.",
    descriptionSegment: "Choose a format to download this segment.",
    download: (format: string): string => `Download ${format}`,
    error: "The export could not be downloaded. Please try again.",
    errorTitle: "Export failed",
    filenameLabel: "You'll get",
    format: {
      csv: "CSV",
      fit: "FIT",
      geojson: "GeoJSON",
      gpx: "GPX",
      kml: "KML",
      kmz: "KMZ",
      tcx: "TCX",
    },
    formatHint: {
      csv: "Flat table of coordinates for spreadsheets and analysis.",
      fit: "Native format for Garmin, Coros, Wahoo, and Whoop devices.",
      geojson: "Open mapping data for GIS tools and web maps.",
      gpx: "GPS track for watches and apps like Garmin or Strava.",
      kml: "Google Earth, Maps, and mapping software.",
      kmz: "Zipped Google Earth file, smaller to share.",
      tcx: "Training file for Garmin Connect, Strava, and TrainingPeaks.",
    },
    formatLabel: "Format",
    recommendedBadge: "Most compatible",
    /** What the dialog says of a segment added, split or merged since the last publication. */
    segmentUnpublished:
      "This segment is not in the published itinerary yet. Publish the itinerary again to download it.",
    scope: {
      label: "What to download",
      whole: "Whole itinerary",
    },
    title: "Download itinerary",
    titleSegment: "Download segment",
    variant: {
      activity: "Activity",
      course: "Course",
    },
    variantHint: {
      activity: "A completed workout to upload to Garmin Connect or Strava.",
      course: "A planned route your device navigates turn by turn.",
    },
    variantLabel: "File type",
  },
  failure: {
    canceled: "That was cancelled before it finished.",
    "capability-denied": "You don't have access to this action.",
    "collab-locked": "Someone else is editing this right now.",
    "confirmation-denied": "You cancelled this action.",
    "confirmation-timeout": "The confirmation expired before it was answered.",
    conflict: "This changed since you opened it. Reload and try again.",
    createInProgress: "An itinerary is being created. Try again once it opens.",
    "draft-open": "Save or discard the proposal you're reviewing first.",
    "edit-in-progress": "Finish or cancel your current edit first.",
    forbidden: "You don't have permission to do that.",
    generic: "Something went wrong. Please try again.",
    internal: "Something went wrong. Please try again.",
    "invalid-input": "Some details are invalid. Check the fields and try again.",
    "limit-reached": "You've reached a limit.",
    "no-api": "The studio isn't connected to your account. Reload the page and try again.",
    "no-map": "The map isn't ready yet. Try again in a moment.",
    "no-session": "That isn't open any more. Reopen it and try again.",
    "not-found": "That item no longer exists.",
    "rate-limited": "Too many requests. Wait a moment and try again.",
    "split-on-end": "That point is the very start or end of the segment. Aim further along it.",
    "split-too-far": "You clicked too far from the segment. Click on its line.",
    timeout: "That took too long to finish. Try it over a smaller stretch.",
    unavailable: "That isn't available on this device or in this browser.",
    "unknown-tool": "That action isn't available.",
    "upgrade-required": "This action is not part of your agreement.",
    /** What a reader is told of a write the API made and could not answer again. */
    writeMade: "This was saved, but the studio could not read it back. Reload to see it.",
    /** What a reader is told of a write whose first request is still running. */
    writeRunning:
      "This is still being saved. Reload in a moment to see it, rather than saving it again.",
  },
  /**
   * What a form says when an action did not take, resolved by `mapToolError` and `mapRestError`.
   *
   * A resource's own `conflict` is the 409 its form meets, and for an itinerary, a collection and
   * a zone that is a taken name: creating or renaming one under a name another one already
   * carries. A 409 that is a concurrent change, such as a segment write, a merge or a
   * publication, is not a form's to answer: the failure alert reports it with
   * `failure.conflict`, which asks for a reload. A 409 refused for a collaborator's lock answers
   * `collab-locked` instead, which the failure alert reports with the API's own sentence or
   * `failure["collab-locked"]`.
   */
  formError: {
    canceled: "That was cancelled before it finished.",
    "capability-denied": "You don't have access to this action.",
    "collab-locked": "Someone else is editing this right now.",
    collection: {
      conflict: "Another collection already has this name. Choose a different one.",
    },
    "confirmation-denied": "You cancelled this action.",
    "confirmation-timeout": "The confirmation expired before it was answered.",
    conflict: "This changed since you opened it. Reload and try again.",
    createInProgress: "An itinerary is being created. Try again once it opens.",
    "draft-open": "Save or discard the proposal you're reviewing first.",
    "edit-in-progress": "Finish or cancel your current edit first.",
    forbidden: "You don't have permission to do that.",
    generic: "Something went wrong. Please try again.",
    internal: "Something went wrong. Please try again.",
    "invalid-input": "Some details are invalid. Check the fields and try again.",
    itinerary: {
      conflict: "Another itinerary already has this name. Choose a different one.",
    },
    "limit-reached": "You've reached a limit.",
    "no-api": "The studio isn't connected to your account. Reload the page and try again.",
    "no-map": "The map isn't ready yet. Try again in a moment.",
    "no-session": "That isn't open any more. Reopen it and try again.",
    "not-found": "That item no longer exists.",
    organization: {
      conflict: "This organization changed since you opened it. Reload and try again.",
    },
    "rate-limited": "Too many requests. Wait a moment and try again.",
    "split-on-end": "That point is the very start or end of the segment. Aim further along it.",
    "split-too-far": "You clicked too far from the segment. Click on its line.",
    timeout: "That took too long to finish. Try it over a smaller stretch.",
    unavailable: "That isn't available on this device or in this browser.",
    "unknown-tool": "That action isn't available.",
    "upgrade-required": "This action is not part of your agreement.",
    writeMade: "This was saved, but the studio could not read it back. Reload to see it.",
    writeRunning:
      "This is still being saved. Reload in a moment to see it, rather than saving it again.",
    zone: {
      conflict: "Another zone already has this name. Choose a different one.",
    },
  },
  geolocate: {
    deniedNote: "Your browser blocks location access. Open site settings to enable it.",
    enable: "Share location",
    modalDescription: "We use your location to center the map and show nearby routes.",
    modalTitle: "Share your location",
  },
  import: {
    dropzone: {
      blockedActivity: "Choose an activity first",
      blockedLimit: "You've reached the itinerary limit",
      hint: (formats: string, size: number): string => `${formats} · up to ${size} MB`,
      idle: "Drop a track or click to browse",
      rejected: (formats: string, size: number): string =>
        `That file can't be imported. Use a ${formats} file under ${size} MB.`,
      timeout:
        "This track took too long to analyze. Try the single-segment granularity, or split the file into shorter tracks.",
    },
    education: {
      editTitle: "Distance and climb come off the mapped trail, and every segment stays editable",
      matchTitle:
        "We match it to the real trail network, so a drifting line lands back on the path",
      readTitle: "We read your track and the elevation along it",
      title: "What happens next",
    },
    fileLabel: "File",
    guide: {
      comparison: {
        fewPointsAlt:
          "The same climb matched to the trails, carrying two large draggable points at the ends of the stretch.",
        fewPointsCaption: "Matched: a few points to drag",
        manyPointsAlt:
          "The same recorded climb drawn as an unbroken chain of hundreds of tiny points, dense enough to hide the line under them.",
        manyPointsCaption: "Recorded: thousands of points",
        matchedAlt:
          "The same hillside with the route matched to the mapped path, following the climb cleanly.",
        matchedCaption: "Matched to the trails",
        recordedAlt:
          "A hillside where the raw GPS trace zigzags off the mapped path, cutting the corners of the climb.",
        recordedCaption: "Your recording",
      },
      description:
        "What matching a recorded track to the trail network gives you, and when to keep the recording instead.",
      editableBody:
        "A matched segment carries only a few points. Drag one and the route re-follows the trails to it, so tens of kilometers are reshaped in a couple of minutes. The same stretch as a raw recording runs to thousands of points: a line you can keep, but not one anyone edits by hand.",
      editableTitle: "An itinerary you can actually edit",
      exactBody:
        "Off-trail ground, terrain the network does not cover, or a recording you need preserved as-is. Those parts stay on your line automatically when routing cannot follow them.",
      exactTitle: "When to keep your recording",
      precisionBody:
        "A GPS trace drifts and cuts corners. Matching it to the trail network puts the route back on the path that exists, so a switchback reads as a switchback.",
      precisionTitle: "A more precise line",
      title: "How the route is drawn",
      trigger: "What trail matching does",
      yourFile: "On your file",
      yourFileMatched: (count: number, total: number): string =>
        total === 1
          ? `${count} of ${total} segment could be matched to the trail network.`
          : `${count} of ${total} segments could be matched to the trail network.`,
    },
    legend: {
      chosen: "Solid: what will be created",
      other: "Dashed: the option not chosen",
      title: "Legend",
    },
    providers: {
      fit: "FIT",
      geojson: "GeoJSON",
      gpx: "GPX",
      kml: "KML",
      kmz: "KMZ",
      tcx: "TCX",
    },
    reason: {
      directionsUnsupported: "This activity isn't routable.",
      offTrail: "Routing left your track here.",
      routeDeviates: "Routing differs from your track here.",
      routeFailed: "Couldn't be routed for this activity.",
    },
    /**
     * The import review above the proposed segments: how many the routing found no route for at
     * all, which keep the recording whatever the reader chooses, and the heading over what the
     * preview noticed about the file.
     */
    review: {
      unroutableDetail: (count: number): string =>
        count === 1
          ? "No trail network covers it, so it keeps your recording."
          : "No trail network covers them, so they keep your recording.",
      unroutableTitle: (count: number): string =>
        count === 1 ? "1 segment can't be routed" : `${count} segments can't be routed`,
      warningsTitle: "Heads up",
    },
    segmentMode: {
      exactTooltip: "Keep exact track",
      snapTooltip: "Snap to trails",
    },
    warning: {
      trackEmpty: "One track in this file held nothing usable and was skipped.",
      waypointsTruncated:
        "This file held more than 5,000 waypoints. Only the first 5,000 were kept.",
    },
  },
  /**
   * The three-dots action menu on an itinerary: every verb a reader can reach without opening
   * the editor.
   *
   * `menu` is the trigger's accessible name rather than a visible label, and `exportDisabledHint`
   * is why an item that produces the itinerary's geometry (Download, Share, Print directions,
   * Export as video) stands down: an itinerary with no segment has no geometry to produce, so
   * the item explains itself on hover instead of opening an empty dialog.
   */
  itineraryActions: {
    collections: "Manage collections",
    delete: "Delete",
    directions: "Print directions",
    duplicate: "Duplicate",
    embedInWebsite: "Embed in my website",
    export: "Download",
    exportAsVideo: "Export as video",
    // Why Export as video stands down over a personal itinerary, and all the video wizard shows
    // when reached over one: no video is made of one. A sentence of its own, beside the outputs
    // `personalScopeHint` names.
    exportAsVideoPersonalHint:
      "This itinerary is personal. Only an organization's itineraries can be exported as a video.",
    exportDisabledHint: "Add a segment to export.",
    menu: "Itinerary actions",
    // ONE key for Download, Share and Print directions. They refuse for the same reason, and a
    // near-identical sentence per item is how the wording drifts apart.
    personalScopeHint:
      "This itinerary is personal. Only an organization's itineraries can be published, downloaded, or shared.",
    rename: "Rename",
    share: "Share",
  },
  itineraryForm: {
    activityGuide: {
      activity: {
        "backcountry-skiing": "Off-piste descents",
        "cross-country-skiing": "Groomed nordic tracks",
        "gravel-bike": "Mixed-surface roads and tracks",
        "hiking-and-trail": "Marked trails and footpaths",
        "mountain-bike": "Off-road trails and singletrack",
        "professional-trail": "Off-trail and unmapped terrain",
        "road-cycling": "Paved roads and cycleways",
        running: "Roads, parks and paths",
        "ski-touring": "Off-piste climbs and descents",
        "snowshoe-walking": "Snowy trails and gentle slopes",
      },
      description:
        "Every activity plans routes its own way. Pick the one that matches your terrain.",
      detail: {
        "backcountry-skiing":
          "Steep, open faces with no set line. You draw the descent yourself, turn by turn.",
        "cross-country-skiing": "Groomed nordic tracks, at the resort or down the valley.",
        "hiking-and-trail":
          "Marked, mapped paths. Drop your points and get a route that sticks to the trails.",
        "professional-trail":
          "No trail to follow? Drop points anywhere and still get a route. Made for guides, trail builders and race organisers.",
        running:
          "Roads and parks, taking the quickest line between your points. For trails, pick Hiking and trail.",
        "ski-touring":
          "Climbs to cols and summits well away from marked paths. Route the trail parts, draw the rest yourself.",
        "snowshoe-walking":
          "Winter walking on packed snow and gentle slopes, with room to wander off the trail.",
      },
      title: "How activities work",
      trigger: "How it works",
    },
    activityLabel: "Activity",
    activityLocked:
      "The activity drives smart routing and recommendations and can't be changed after creation.",
    activityPlaceholder: "Pick an activity",
    capability: {
      freeline: {
        gloss: "you draw it yourself",
        label: "Freehand",
        supported: "You can draw this one's segments by hand.",
        unsupported: "No drawing by hand here: its routes always follow trails.",
      },
      routing: {
        gloss: "we find the trails for you",
        label: "Auto-routing",
        supported: "Routes follow the trails this one can actually use.",
        unsupported: "We can't route this one for you, so draw its segments by hand.",
      },
      zone: {
        gloss: "how far you can get",
        label: "Reachability",
        supported: "You can map how far you would get from a point.",
        unsupported: "Not here: this needs an activity we can route for you.",
      },
    },
    collectionAttachWarning: (count: number): string =>
      count === 1
        ? `The itinerary was created, but it couldn't be added to ${count} collection.`
        : `The itinerary was created, but it couldn't be added to ${count} collections.`,
    collectionsSelect: {
      create: (name: string): string => `Create "${name}"`,
      createIncomplete:
        "The collection was created, but nothing was filed into it. Open it from the sidebar and add this there.",
      label: "Collections",
      more: (count: number): string => `+${count} more`,
      nothingFound: "No collections yet",
      placeholder: "Add to a collection",
    },
    create: "Create and draw on map",
    createDraft: "Create itinerary",
    /** The map alert's opening when a staged draft's Create is refused before it is sent. */
    createFailed: "This itinerary could not be created.",
    createFromSuggestion: "Create itinerary",
    /**
     * A generated name, written from one word of `nameAdjectives` and one of `nameNouns`: the
     * adjective first, as English reads. Each language states its own order here, and its
     * agreement where it has one.
     */
    friendlyName: (adjective: string, noun: string): string => `${adjective} ${noun}`,
    limit: {
      guard: (limit: number): string => `You've reached the limit of ${limit} itineraries.`,
    },
    nameAdjectives: [
      "Golden",
      "Misty",
      "Wild",
      "Hidden",
      "Sunlit",
      "Rugged",
      "Windswept",
      "Silent",
      "Frosted",
      "Emerald",
      "Lofty",
      "Rolling",
    ],
    nameError: "Name must be between 2 and 30 characters.",
    nameLabel: "Name",
    nameNouns: [
      "Ridge",
      "Traverse",
      "Summit",
      "Valley",
      "Trail",
      "Pass",
      "Crossing",
      "Ascent",
      "Loop",
      "Crest",
      "Meadow",
      "Gorge",
    ],
    /**
     * What a staged import says while a change of its options waits for its preview, settling or
     * out: beside the form the change was made in, and as the reason Create is held. The draft on
     * screen is the one that preview replaces.
     */
    previewPending: "Updating the segments for your changes…",
  },
  layers: {
    baseMapLocked: "Finish editing the segment to switch the terrain.",
    /**
     * Shown beside the overlay, enrichment and time sections a viewer who does not hold the
     * overlays sees locked: their personal space, or an organization whose agreement does not
     * include Map Studio.
     */
    overlaysWithheld:
      "Overlays, enrichments and the time come with Map Studio. Switch to an organization whose agreement includes it to use them.",
    sections: {
      enrichment: "Enrichment",
      overlays: "Overlays",
      terrain: "Terrain",
    },
    timestamp: {
      relative: {
        now: "Now",
      },
    },
    timestampHint: "Choose the time for time-aware layers and zones.",
    timestampKeyboard: "Use ← → to adjust by the hour.",
    timestampLabel: "Time",
    timestampMinus2d: "-2d",
    timestampNote: "Times shown in your local time zone.",
    timestampNow: "Now",
    timestampPlus2d: "+2d",
    timestampPlus5d: "+5d",
    /** Shown beside a time slider held off because the clock reads no instant. */
    timestampUnavailable: "The current time could not be read, so the time can't be changed.",
    title: "Layers",
  },
  manageCollections: {
    create: {
      action: "Create a new collection",
      descriptionLabel: "Description",
      descriptionMax: "Description must be 100 characters or fewer.",
      incomplete:
        "The collection was created, but nothing was filed into it. Open it from the sidebar and add this there.",
      nameLabel: "Name",
      nameLength: "Name must be between 2 and 30 characters.",
      scopeError:
        "We couldn't tell which organization this belongs to, so there is nowhere to create a collection. Reload the page and try again.",
      scopePending: "Still loading which organization this belongs to.",
      submit: (resource: string): string => `Create collection and add ${resource}`,
    },
    description:
      "Choose the collections this itinerary belongs to. Only collections owned by the same organization are listed, because a collection holds only that organization's itineraries and zones.",
    descriptionZone:
      "Choose the collections this zone belongs to. Only collections owned by the same organization are listed, because a collection holds only that organization's itineraries and zones.",
    empty:
      "No collection here yet. A collection only holds itineraries and zones from the same organization.",
    emptyHint: 'Use "Create a new collection" to add the first one.',
    emptyNoWritable:
      "Every collection here is read-only for you. Filing an itinerary or a zone into one needs a write role in the organization that owns it.",
    error: "Couldn't load your collections.",
    resource: {
      itinerary: "itinerary",
      zone: "zone",
    },
    retry: "Try again",
    title: "Manage collections",
  },
  maneuver: {
    continue: (name: string): string => `Continue on ${name}`,
    continuePlain: "Continue straight",
    depart: (name: string): string => `Head out on ${name}`,
    departPlain: "Head out",
    "enter-roundabout": (name: string): string => `Enter the roundabout onto ${name}`,
    "enter-roundaboutPlain": "Enter the roundabout",
    "exit-roundabout": (name: string): string => `Exit the roundabout onto ${name}`,
    "exit-roundaboutPlain": "Exit the roundabout",
    goal: (name: string): string => `Arrive at your destination on ${name}`,
    goalPlain: "Arrive at your destination",
    "keep-left": (name: string): string => `Keep left onto ${name}`,
    "keep-leftPlain": "Keep left",
    "keep-right": (name: string): string => `Keep right onto ${name}`,
    "keep-rightPlain": "Keep right",
    roundaboutExit: (exit: number, name: string): string =>
      `At the roundabout, take exit ${exit} onto ${name}`,
    roundaboutExitPlain: (exit: number): string => `At the roundabout, take exit ${exit}`,
    "sharp-left": (name: string): string => `Make a sharp left onto ${name}`,
    "sharp-leftPlain": "Make a sharp left",
    "sharp-right": (name: string): string => `Make a sharp right onto ${name}`,
    "sharp-rightPlain": "Make a sharp right",
    "slight-left": (name: string): string => `Bear left onto ${name}`,
    "slight-leftPlain": "Bear left",
    "slight-right": (name: string): string => `Bear right onto ${name}`,
    "slight-rightPlain": "Bear right",
    "turn-left": (name: string): string => `Turn left onto ${name}`,
    "turn-leftPlain": "Turn left",
    "turn-right": (name: string): string => `Turn right onto ${name}`,
    "turn-rightPlain": "Turn right",
    unknown: (name: string): string => `Continue on ${name}`,
    unknownPlain: "Continue",
    uturn: (name: string): string => `Make a U-turn onto ${name}`,
    uturnPlain: "Make a U-turn",
    waypoint: (name: string): string => `Pass ${name}`,
    waypointPlain: "Pass the waypoint",
  },
  map: {
    ariaLabel: "Interactive map",
  },
  newCollection: {
    create: "Create collection",
    descriptionLabel: "Description",
    nameError: "Name must be between 2 and 30 characters.",
    nameLabel: "Name",
    namePlaceholder: "My collection",
    subtitle:
      "A collection groups the itineraries and zones of one organization, and every member of that organization sees it. A collection in your personal space is yours alone.",
    title: "Create collection",
  },
  /**
   * The words the full-screen waypoint editor's own chrome says, on top of the section names
   * and field labels it takes from `waypointDetails`: what its rail says while a move to another
   * waypoint is held, and the heading of the summary beside its stage.
   */
  placeEditor: {
    moveBlocked: "Save or cancel to move to another waypoint.",
    summarySection: "Waypoint summary",
  },
  organizationScope: {
    /**
     * What the personal space says where an organization says a role.
     *
     * A sentence rather than a blank, because the caption slot is the same one a role fills:
     * a row whose second line disappeared would read as a role that failed to load.
     */
    personalCaption: "Your personal space",
    /**
     * A membership role, in the reader's language.
     *
     * A closed record over the wire enum, so a role the contract gains fails to compile here
     * rather than rendering its raw slug beside somebody's name.
     */
    roles: {
      admin: "Admin",
      contributor: "Contributor",
      owner: "Owner",
      viewer: "Viewer",
    },
  },
  organizationSelect: {
    helpDescription:
      "Keeps your maps private to your organization. The co-pilot, real-time collaboration and Map Publishing work on an organization's itineraries.",
    helpTitle: "Create in your organization",
    label: "Organization",
  },
  panelError: {
    retry: "Reload panel",
    title: "This panel ran into a problem.",
  },
  preferences: {
    language: "Language",
    length: "Distance",
    pace: "Travel rate",
    slope: "Slope",
    temperature: "Temperature",
    title: "Preferences",
    units: {
      celsius: {
        name: "Celsius",
        symbol: "°C",
      },
      degrees: {
        name: "Degrees",
        symbol: "°",
      },
      fahrenheit: {
        name: "Fahrenheit",
        symbol: "°F",
      },
      imperial: {
        name: "Imperial",
        symbol: "mi · ft",
      },
      metric: {
        name: "Metric",
        symbol: "km · m",
      },
      percentage: {
        name: "Percentage",
        symbol: "%",
      },
      perDistance: {
        name: "Pace",
        symbol: "min/km",
        symbolImperial: "min/mi",
      },
      perTime: {
        name: "Speed",
        symbol: "km/h",
        symbolImperial: "mph",
      },
    },
  },
  privacy: {
    collection: {
      privateHint:
        "Only your organization's members can view or edit this collection. Its address opens nothing for anyone else. To let someone outside your organization view it, share a link from the collection's menu. A personal collection is yours alone, and it has no share link: share links belong to organizations. A publishable key can never discover it in Map Publishing or the Tile and Data APIs. It stays out of every listing and search. Your own organization's key still renders it by id, so you can embed it on your own site. No other organization's key reaches it.",
      publicHint:
        "A publishable key can serve a public collection. Map Publishing and the Tile and Data APIs then render it to anonymous visitors on your site. It is not discoverable: it never appears in another organization's library or search. Editing still needs a write role in your organization. To send it to one person instead, share a link. That works whether the collection is private or public. Share links belong to organizations, so a personal collection has none.",
    },
    confirm: {
      toPrivate: {
        acknowledge: "I understand other organizations will lose Map Publishing access.",
        body: "Make this itinerary private? Only your organization will be able to embed it. Any other organization that embeds it today, with a publishable key, will lose access, and their embeds will stop loading it.",
        confirm: "Make private",
        title: "Make itinerary private",
      },
      toPublic: {
        acknowledge: "I understand any organization with a key will be able to embed it.",
        body: "Make this itinerary public? Any organization will be able to embed it with a publishable key, and anyone holding the link can view it. It stays out of other organizations' libraries and search.",
        confirm: "Make public",
        title: "Make itinerary public",
      },
    },
    embedScope: "Saved to the itinerary and applied to all its embeds",
    helpLabel: "About visibility",
    itinerary: {
      privateHint:
        "Only your organization's members can view or edit this itinerary. A personal itinerary is yours alone. No other organization can open it, even with the link. A publishable key can never discover it in Map Publishing or the Tile and Data APIs. It stays out of every listing and search. Your own organization's key still renders it by id, so you can embed it on your own site. No other organization's key reaches it.",
      publicHint:
        "A publishable key can serve a public itinerary. Map Publishing and the Tile and Data APIs then render it to anonymous visitors on your site. Anyone holding its address can open it read-only, from any organization. It is not discoverable: it never appears in another organization's library or search. Editing still needs a write role in your organization. To send it to one person instead, share a link. That works whether the itinerary is private or public.",
    },
    label: "Visibility",
    private: "Private",
    public: "Public",
    zone: {
      confirm: {
        toPrivate: {
          acknowledge: "I understand collection embeds will stop showing this zone.",
          body: "Make this zone private? It leaves every collection embed, listing and search a publishable key reads, at once and whether or not it is published. A share link to a collection that holds it still shows its published version.",
          confirm: "Make private",
          title: "Make zone private",
        },
        toPublic: {
          acknowledge: "I understand anonymous visitors will see this zone once it is published.",
          body: "Make this zone public? A publishable key can then serve its published version: a collection embed that holds it draws it, and the Tile and Data APIs render it to anonymous visitors. Anyone holding its address can open it read-only. It stays out of other organizations' libraries and search.",
          confirm: "Make public",
          title: "Make zone public",
        },
      },
      privateHint:
        "Only your organization's members can view or edit this zone. A personal zone is yours alone. A publishable key never discovers it: collection embeds, listings and search leave it out, published or not. Your own organization's key still reads its published version by id, and a share link to a collection that holds it shows that version. No other organization's key reaches it.",
      publicHint:
        "Once it is published, a publishable key can serve a public zone: a collection embed that holds it draws it, where your organization draws collection zones, and the Tile and Data APIs render it to anonymous visitors on your site. Anyone holding its address can open it read-only, from any organization. It is not discoverable: it never appears in another organization's library or search. Editing still needs a write role in your organization. A zone has no link of its own. To show one to someone outside your organization, share a link to a collection that contains it.",
      scope: "Saved to the zone as soon as you confirm, apart from Save zone.",
    },
  },
  profile: {
    altitude: "Altitude",
    ascent: "Ascent",
    aspect: "Aspect",
    aspectName: {
      E: "East",
      N: "North",
      NE: "North-East",
      NW: "North-West",
      S: "South",
      SE: "South-East",
      SW: "South-West",
      W: "West",
    },
    /** A band's tooltip on the profile's category strip: its label, then its share of the route. */
    bandShare: (label: string, percent: string): string => `${label}: ${percent}`,
    descent: "Descent",
    distance: "Distance",
    duration: "Duration",
    durationPartial: "Duration (partial)",
    // The invitation the profile shows while a segment is being authored and nothing has been
    // drawn yet. It is not `empty` above, which is a finished route that carries no altitude:
    // this one is a route that does not exist yet, and its answer is an action rather than a
    // fact.
    draw: {
      description: "Place your first points on the map to see the climbs and descents here.",
      title: "Your elevation profile starts here",
    },
    pending: "Drawing the elevation profile\u2026",
    progress: "Progress",
    sheet: {
      handle: "Resize the elevation profile",
    },
    slope: "Slope",
    /**
     * The pace control's placeholder: the pace the AUTHOR committed, which is what the figures
     * beside it are showing while the field is empty.
     */
    paceAuthorPlaceholder: (value: string): string => `${value} (author's pace)`,
    paceUseAuthor: "Use the author's pace",
    speed: "Speed",
    surface: {
      asphalt: "Asphalt",
      cobblestone: "Cobblestone",
      "compacted-gravel": "Compacted gravel",
      concrete: "Concrete",
      dirt: "Dirt",
      "fine-gravel": "Fine gravel",
      grass: "Grass",
      "grass-paver": "Grass paver",
      gravel: "Gravel",
      ground: "Ground",
      ice: "Ice",
      metal: "Metal",
      paved: "Paved",
      "paving-stones": "Paving stones",
      sand: "Sand",
      unknown: "Unknown",
      unpaved: "Unpaved",
      wood: "Wood",
      woodchips: "Woodchips",
    },
    surfaceLabel: "Surface",
    trailDifficultyLabel: "Difficulty",
    trailDifficultyShort: {
      "alpine-hiking": "T4",
      "demanding-alpine-hiking": "T5",
      "demanding-mountain-hiking": "T3",
      "difficult-alpine-hiking": "T6",
      hiking: "T1",
      "mountain-hiking": "T2",
      "mtb-0": "S0",
      "mtb-1": "S1",
      "mtb-2": "S2",
      "mtb-3": "S3",
      "mtb-4": "S4",
      "mtb-5": "S5",
      "mtb-6": "S6",
      unknown: "Unclassified",
    },
    waytype: {
      construction: "Construction",
      cycleway: "Cycleway",
      ferry: "Ferry",
      footway: "Footway",
      path: "Path",
      road: "Road",
      "state-road": "State road",
      steps: "Steps",
      street: "Street",
      track: "Track",
      unknown: "Unknown",
    },
    waytypeLabel: "Way type",
    waytypeLegend: "Way type",
  },
  prompt: {
    activityDone: "Action completed",
    activityFailed: "Action failed",
    activityHide: (name: string): string => `Hide details for ${name}`,
    activityNoResponse: "No response in time",
    activityNotRun: "Action not run",
    activityRunning: "Action in progress",
    activityShow: (name: string): string => `Show details for ${name}`,
    budgetCost:
      "This conversation reached its usage limit. Start a new chat to continue where you left off.",
    budgetDraftOpen:
      "There is still an unsaved draft on the map. Save or discard it before starting a new chat, or the work is lost.",
    budgetGeneric:
      "This conversation reached its limit. Start a new chat to continue where you left off.",
    budgetTurns:
      "This conversation reached its length limit. Start a new chat to continue where you left off.",
    checksUnmetTitle: "The workspace doesn't back part of this answer",
    composerAria: "Message the assistant",
    composerHint: "Enter to send · Shift+Enter for a new line",
    confirmApprove: "Approve",
    confirmDeny: "Deny",
    confirmTitle: (name: string): string => `Approve “${name}”`,
    emptyHint: "Describe a change and I'll apply it on the itinerary, segments, waypoints.",
    /**
     * What a run reads when the gateway stopped it because the member who started it may not run
     * it in its organization any more: they hold no write role there, or the organization's
     * agreement does not include Map Studio. One sentence for both, so it names no cause.
     */
    errorAccessRevoked:
      "The assistant stopped: you no longer have access to it in this organization.",
    errorGeneric: "The assistant ran into a problem. Please try again.",
    errorLooping:
      "The assistant kept repeating the same action without making progress, so it stopped. Try rephrasing what you need.",
    errorRateLimited: "The assistant is busy right now. Please try again in a moment.",
    errorTooLarge:
      "The assistant cannot take a request this large, the tools this page gives it included. Try a shorter message, and if this keeps happening, tell whoever runs this page.",
    feedbackDown: "Not helpful",
    feedbackUp: "Helpful",
    placeholder: "Add 600 m of ascent and keep the route in the shade",
    questionCaption: "Choose one, or reply in your own words.",
    send: "Send",
    suggestionsCaption: "Hover to preview on the map. Pick one to start editing.",
    suggestionsHint: "Pin up to three to carry them into the next set.",
    suggestionsMore: "Show different options",
    suggestionsMoreMessage: "Show me different route options.",
    suggestionsPickMessage: (index: number, metrics: string): string =>
      `I picked route ${index} (${metrics}).`,
    suggestionsPickMessageBare: (index: number): string => `I picked route ${index}.`,
    suggestionsPinAria: "Pin this route",
    suggestionsRowAria: (index: number): string => `Route ${index}`,
    suggestionsStageError:
      "That route couldn't be prepared for editing. Pick another one or try again.",
    suggestionsTitle: "Suggested routes",
    thinking: "Thinking…",
    transcriptLabel: "Conversation",
  },
  publish: {
    action: "Publish",
    actionDirty: "Publish changes",
    blockedByAgent: "The co-pilot is working on this itinerary.",
    blockedByEdit: "Finish or discard your open edit first.",
    blockedByPeer: (name: string): string => `${name} is still editing part of this itinerary.`,
    blockedByUnpublished:
      "Publish this itinerary first: a recording captures the published version.",
    dirty: "Modified",
    dirtyHint: "Edited since you last published.",
    draft: "Draft",
    draftHint: "Not visible to anyone with the link.",
    errorHint: "This itinerary could not be loaded, so its publication state is unknown.",
    failed: "This itinerary could not be published.",
    notice: {
      dirty: "This is the published itinerary. Your changes since then are not live yet.",
      unpublished:
        "This itinerary has never been published. Visitors will see nothing until you publish it.",
    },
    // The faces of one rule: the band's pill and its tooltip, and the two lines a blocked
    // panel shows in place of its Publish button.
    personal: {
      description: "Only an organization's itineraries can be published, and this one is personal.",
      hint: "Only an organization's itineraries can be published.",
      label: "Personal",
      title: "This itinerary is personal",
    },
    preview: {
      unpublishedDescription:
        "This itinerary has never been published, so there is nothing for visitors to see. Publish it to continue.",
      unpublishedTitle: "Nothing published yet",
    },
    /** The state's one word while the itinerary's detail has not landed. */
    loading: "Loading",
    published: "Published",
    publishedAt: (when: string): string => `Last published ${when}.`,
    unavailable: "Unavailable",
    unpublish: "Unpublish",
    upToDate: "Up to date",
    /**
     * The words a zone's publication band and menu say where an itinerary's would name an
     * itinerary. The state's words, the act and the age are the section's own, shared by both.
     */
    zone: {
      blockedByAgent: "The co-pilot is working on this zone.",
      blockedByEdit: "Save or discard your changes to the zone's shape first.",
      blockedByPeer: (name: string): string => `${name} is editing this zone.`,
      draftHint: "Not shown in any collection embed or collection share link.",
      failed: "This zone could not be published.",
      personalHint: "Only an organization's zones can be published.",
      unpublish: "Unpublish",
    },
  },
  roadAccess: {
    /** The note under every kind: where the access comes from, and what to trust over it. */
    caution: "Access comes from map data and may be out of date. Follow the signs on the ground.",
    /**
     * Each kind of restricted stretch the map draws, as the dialog opened from its warning icon
     * tells it: the title, and the sentence saying who the way is open to.
     */
    kinds: {
      forbidden: {
        sentence: "This stretch of the route goes through a way closed to everyone.",
        title: "Closed way",
      },
      "local-access": {
        sentence:
          "This stretch of the route goes through a way open only to people going to a place on it, such as residents, customers or deliveries.",
        title: "Local-access way",
      },
      permit: {
        sentence: "This stretch of the route goes through a way open only to holders of a permit.",
        title: "Permit required",
      },
      private: {
        sentence:
          "This stretch of the route goes through private land, open only to its owner and their guests.",
        title: "Private land",
      },
      restricted: {
        sentence:
          "This stretch of the route goes through a way whose access is restricted, though the map does not say to whom.",
        title: "Restricted way",
      },
      service: {
        sentence:
          "This stretch of the route goes through a service way, meant for reaching or maintaining the premises along it.",
        title: "Service way",
      },
    },
  },
  search: {
    activitiesAria: "Compatible activities",
    category: {
      all: "All",
      collections: "Collections",
      itineraries: "Itineraries",
      places: "Places",
      pois: "Points of interest",
      ways: "Trails & roads",
      zones: "Zones",
    },
    clearAria: "Clear search",
    empty: {
      description: "Try a different keyword or broaden the area.",
      title: "No matches",
    },
    error: "Couldn't reach the search service. Try again.",
    itineraryCount: (count: number): string =>
      count === 0 ? `No itinerary` : count === 1 ? `${count} itinerary` : `${count} itineraries`,
    /**
     * The word a result's title or second line reads for one wire value: a place's or a POI's
     * category as the Data API spells it, and a way's `highway`, `sac_scale` and `surface` tags
     * as OpenStreetMap spells them. `searchLabelWord` reads it.
     *
     * The two categories are closed sets and every member has a word. A way's tags are open, so
     * these are the values worth wording, and any other reads as the English title of the tag.
     * A `surface` is the whole token, since where the word for "surface" goes is the language's.
     */
    labels: {
      highway: {
        bridleway: "Bridleway",
        cycleway: "Cycleway",
        footway: "Footway",
        living_street: "Living street",
        motorway: "Motorway",
        path: "Path",
        pedestrian: "Pedestrian street",
        primary: "Primary road",
        residential: "Residential street",
        road: "Road",
        secondary: "Secondary road",
        service: "Service road",
        steps: "Steps",
        tertiary: "Tertiary road",
        track: "Track",
        trunk: "Trunk road",
        unclassified: "Minor road",
        via_ferrata: "Via ferrata",
      },
      placeCategory: {
        ADDRESS: "Address",
        ADMINISTRATIVE_AREA: "Administrative area",
        AMENITY: "Amenity",
        COUNTRY: "Country",
        NATURAL_FEATURE: "Natural feature",
        OTHER: "Other",
        POPULATED_PLACE: "Populated place",
        TRANSIT_STATION: "Transit station",
      } satisfies Record<DataSchema.PlaceCategory, string>,
      poiCategory: {
        ACCOMMODATION: "Accommodation",
        AIRPORT: "Airport",
        BUS_STATION: "Bus station",
        CABLE_CAR: "Cable car",
        CAFE: "Cafe",
        CAMPSITE: "Campsite",
        CARAVAN_SITE: "Caravan site",
        HOSPITAL: "Hospital",
        HUT: "Mountain hut",
        PARKING: "Parking",
        PASS: "Mountain pass",
        PEAK: "Peak",
        PHARMACY: "Pharmacy",
        RESTAURANT: "Restaurant",
        SHELTER: "Shelter",
        SUPERMARKET: "Supermarket",
        TOILETS: "Toilets",
        TRAIN_STATION: "Train station",
        VIEWPOINT: "Viewpoint",
        WATER_SOURCE: "Water source",
      } satisfies Record<DataSchema.PoiCategory, string>,
      sacScale: {
        alpine_hiking: "Alpine hiking",
        demanding_alpine_hiking: "Demanding alpine hiking",
        demanding_mountain_hiking: "Demanding mountain hiking",
        difficult_alpine_hiking: "Difficult alpine hiking",
        hiking: "Hiking",
        mountain_hiking: "Mountain hiking",
      },
      surface: {
        asphalt: "asphalt surface",
        cobblestone: "cobblestone surface",
        compacted: "compacted surface",
        concrete: "concrete surface",
        dirt: "dirt surface",
        fine_gravel: "fine gravel surface",
        grass: "grass surface",
        gravel: "gravel surface",
        ground: "natural ground",
        paved: "paved surface",
        paving_stones: "paving stones",
        rock: "rock surface",
        sand: "sand surface",
        unpaved: "unpaved surface",
        wood: "wood surface",
      },
    },
    pickFailed: "This result could not be opened.",
    placeholder: "Search trails, itineraries, places…",
    retry: "Retry",
    selectAria: (name: string): string => `Select ${name}`,
    viewportFallback: "No matches in view, showing the nearest results.",
    viewportScope: "Search in this area only",
  },
  segment: {
    allSegments: "All segments",
    label: "Segment",
    none: "No segment",
  },
  segmentEditing: {
    viaPrompt: {
      body: "Pass through it again to close a loop, or take it out of the route.",
      remove: "Remove this point",
      removeRefused:
        "This point cannot be removed: a segment needs at least two points, and the ones that meet the neighboring segments are fixed.",
      repeat: "Pass through it again",
      repeatRefused: "This segment already holds the most points a route can carry.",
      title: "You clicked an existing point",
    },
  },
  segmentEditor: {
    deleteFailed: "This segment could not be deleted.",
    /**
     * What a refused delete of a middle segment reads as when the refusal carries no sentence
     * of its own, which is the case over a persistence seam that states none.
     */
    deleteNotEdge:
      "Only the first or the last segment can be deleted, so the route stays continuous. Delete from one end, or merge this segment with a neighbor.",
    editGeometryFailed: "This segment's shape could not be edited.",
    emptyDescription: "A segment is a routed or drawn portion of your itinerary.",
    emptyDescriptionChoice:
      "A segment is a routed or drawn portion of your itinerary. Smart routing follows paths and trails; Freehand sketches a line by hand.",
    emptyTitle: "No segments yet",
    insertFailed: "A segment could not be inserted here.",
    listLabel: "Segments",
    mergeFailed: "These two segments could not be merged.",
    saveFailed: "This segment could not be saved.",
    setModeFailed: "This segment could not be routed along the line you drew.",
    splitFailed: "This segment could not be split.",
    unsavedRowHint: "This segment isn't saved yet. Finish or cancel the edit first.",
  },
  segmentGroup: {
    alreadyGrouped: (name: string): string => `Already in “${name}”`,
    colorLabel: "Color",
    create: "Group segments",
    createFailed: "This group could not be created.",
    explainerBody:
      "Grouping gives a run of neighboring segments one name and one color. Every segment stays intact: this is not merging.",
    extendDown: "Add the segment below",
    extendUp: "Add the segment above",
    minMembers: "A group needs at least two segments.",
    modalTitleCreate: "Group segments",
    modalTitleEdit: "Edit group",
    nameError: "Name must be between 2 and 30 characters.",
    nameLabel: "Group name",
    openFailed: "This group could not be opened.",
    rangeAnnouncement: (count: number, first: string, last: string): string =>
      count === 1
        ? `${count} segment in this group: “${first}”.`
        : `${count} segments in this group, from “${first}” to “${last}”.`,
    rangeFailed: "The segments in this group could not be changed, so nothing was saved.",
    rangeLabel: "Segments in this group",
    rangeSummary: (count: number): string =>
      count === 1 ? `${count} segment` : `${count} segments`,
    save: "Save changes",
    saveFailed: "This group could not be saved.",
    shrinkDown: "Remove the last segment",
    shrinkUp: "Remove the first segment",
    speedPlaceholder: "Each segment's own speed",
    ungroup: "Ungroup",
    ungroupFailed: "This group could not be dissolved.",
  },
  segmentMenu: {
    editInProgress: "Finish or cancel your current edit first.",
    mergeDisabledEngineHint: "Only neighboring segments using the same engine can be merged.",
    mergeDisabledGroupHint:
      "Only neighboring segments in the same group can be merged. Remove one from its group first.",
    mergeDisabledHeadHint: "The first segment has nothing before it to merge with.",
    mergeDisabledLockedHint: "Someone else is editing one of these two segments.",
    mergeDisabledTailHint: "The last segment has nothing after it to merge with.",
    mergeDisabledWaypointsHint:
      "These two segments have too many via points between them to be routed as one. Remove a few from either segment first.",
    deleteDisabledHint: "Only the first or last segment can be deleted.",
    groupDisabledHint:
      "Grouping needs at least two neighboring segments that are not already grouped.",
    menuChangeEngine: "Change engine",
    menuDelete: "Delete",
    menuEdit: "Edit",
    menuEditGroup: "Edit group",
    menuExport: "Download",
    menuGroup: "Group segments",
    menuGroupSection: "Group",
    menuInsertAfter: "Insert segment after",
    menuInsertBefore: "Insert segment before",
    menuLabel: "Segment actions",
    menuMergeNext: "Merge with next segment",
    menuMergePrevious: "Merge with previous segment",
    menuRemoveFromGroup: "Remove from group",
    menuRename: "Rename",
    menuSetSpeed: "Set speed",
    menuSplit: "Split",
    menuSplitMerge: "Split & merge",
    removeDisabledHint:
      "Only the first or last segment of a group can be removed, so the group stays continuous.",
    ungroup: "Ungroup",
    ungroupHint:
      "A group needs at least two segments, so removing this one dissolves the group and drops its name, color, and speed.",
  },
  segmentSeam: {
    editGroup: "Edit this group",
    insert: "Insert a segment here",
    insertFreehand: "Freehand",
    insertFreehandHint: "Follows the points you place.",
    insertRouted: "Smart routing",
    insertRoutedHint: "Follows trails and paths.",
    merge: "Merge these two segments",
  },
  segments: {
    colorHex: "Hex color",
    // The rate control names what the reader chose to read rates IN: a value in km/h is a
    // speed, a value in min/km is a pace, and they are two words in the product's own
    // vocabulary (the preferences screen offers them by these names). A reader who picked
    // Pace meets a field called Pace holding `13:20`, never one called Speed.
    paceLabel: "Pace",
    speedLabel: "Speed",
    speedPlaceholder: "Activity default",
    speedPlaceholderDefault: (value: string): string => `${value} (activity default)`,
    speedUnitKmh: "km/h",
    speedUnitMinKm: "min/km",
    speedUnitMinMi: "min/mi",
    speedUnitMph: "mph",
    engineHeading: "Change engine",
    engineFreehand: "Freehand",
    engineRouted: "Smart routing",
    durationHours: (count: number): string => `${count} h`,
    durationMinutes: (count: number): string => `${count} min`,
    durationHint: (duration: string): string => `≈ ${duration} at this speed`,
    add: "Add segment",
    addRouted: "Smart routing",
    addRoutedSub: "Follows trails and paths.",
    addFreehand: "Freehand",
    addFreehandSub: "Follows the points you place.",
    addEngineGuide: "How do these differ?",
    /** The empty state of a segment list whose activity no engine serves. */
    addUnavailable: "No segment can be drawn for this activity.",
    recolor: "Change segment color",
    renameError: "Name must be between 2 and 30 characters.",
    renameLabel: "Segment name",
    saveSegment: "Save segment",
    saveWaypoint: "Save waypoint",
    speedSet: "Set speed",
    speedUseDefault: "Use activity default speed",
  },
  share: {
    collectionNote:
      "This link is live: anyone who has it can view every itinerary and zone in the collection, read-only, with no Mountaya account.",
    collectionTitle: "Share collection",
    collectionViewNote:
      "You are viewing a shared collection, read-only. Every itinerary and zone it contains is open to you, and nothing here can be changed. Pass this link on to show someone else the same thing.",
    copied: "Copied",
    copy: "Copy",
    copyAriaLabel: "Copy share link",
    /** The action that creates the share link of a resource that has none. */
    create: "Create link",
    description: "A read-only link to this itinerary, the same one every time you open this.",
    disable: "Disable link",
    disableConfirm: {
      body: "Disable this share link? Every existing link will stop working and anyone using one will lose access.",
      confirm: "Disable",
      title: "Disable share link",
    },
    disableError: "We couldn't disable this share link. Please try again.",
    disabled: "Share link disabled.",
    /** What a share dialog says where the resource has no share link yet. */
    empty:
      "There is no share link yet. Create one to let anyone who has it open this, read-only, with no Mountaya account.",
    error: "We couldn't create a share link. Please try again.",
    linkLabel: "Share link",
    linkReady: "The share link is ready to copy.",
    /**
     * Why an organization's link is not this reader's to share, reset or disable: every verb of
     * the link takes the edit grant.
     */
    manageDenied:
      "Sharing, resetting or disabling this link needs a write role in the organization that owns it.",
    /**
     * Why a personal itinerary's or collection's link offers no disable to this reader: no
     * organization owns it, so the person who created it is the one who manages it.
     */
    manageDeniedPersonal: "Only the person who created this can disable its link.",
    /** What a share dialog says when the record that answers who may share failed to load. */
    manageUnknown:
      "We couldn't load what you're sharing, so we can't tell whether you may share it. Reload the page to try again.",
    noActiveLink: "No share link was active, so there was nothing to disable.",
    note: "Anyone with this link can view the published version of the itinerary, even if it is private. Unpublished changes stay hidden.",
    personalNote:
      "Share links belong to organizations, so a personal itinerary or collection cannot have one. Any link created for it before no longer opens.",
    /** What a share dialog says where it could not read whether a link is set. */
    readError: "We couldn't load this share link. Please try again.",
    retry: "Try again",
    rotate: "Reset link",
    rotateConfirm: {
      body: "Reset this share link? The current link will stop working and anyone using it will lose access.",
      confirm: "Reset",
      title: "Reset share link",
    },
    rotateError: "We couldn't reset this share link. Please try again.",
    rotated: "Share link reset.",
    social: {
      email: "Share by email",
      facebook: "Share on Facebook",
      label: "Share to",
      linkedin: "Share on LinkedIn",
      reddit: "Share on Reddit",
      telegram: "Share on Telegram",
      whatsapp: "Share on WhatsApp",
      x: "Share on X",
    },
    title: "Share itinerary",
    unpublishedDescription:
      "This itinerary has not been published yet. Once its owner publishes it, this link will show the published version.",
    unpublishedTitle: "This itinerary is not published yet",
    viewDescription: "You are viewing an itinerary someone shared with you, read-only.",
    viewNote:
      "You are viewing a shared itinerary, read-only. It is the published version, and nothing here can be changed. Pass this link on to show someone else the same thing.",
  },
  subject: {
    loading: "Loading the itinerary…",
  },
  suggest: {
    ascent: {
      label: "Ascent",
      placeholder: "Any",
    },
    distance: {
      label: "Distance",
      placeholder: "Target distance",
    },
    empty: {
      description: "Try a longer distance, a different activity, or move the start point.",
      title: "No itineraries found",
    },
    end: {
      label: "End point",
    },
    exhausted: {
      description:
        "That's every distinct route we found for these settings. Adjust the distance or ascent to discover more.",
      title: "No more suggestions",
    },
    pinAria: "Pin this itinerary",
    positioning: "Positioning…",
    resultsHint: "Pin up to three to carry them into the next set.",
    resultsTitle: "Suggested itineraries",
    routeType: {
      label: "Route shape",
      loop: "Loop",
      pointToPoint: "Point to point",
    },
    setOnMap: "Set on map",
    start: {
      label: "Start point",
    },
    startFrom: "Start from this itinerary",
    suggest: "Suggest itineraries",
    suggestMore: "Suggest more itineraries",
    suggestMoreKeep: (fresh: number, kept: number): string =>
      `Suggest ${fresh} more · ${kept} pinned`,
    units: {
      feet: "ft",
      kilometers: "km",
      meters: "m",
      miles: "mi",
    },
  },
  tabs: {
    copilot: "AI co-pilot",
  },
  video: {
    footer: {
      back: "Back",
      next: "Next",
    },
    format: {
      length: {
        label: "Length",
        suggested: (count: number): string => `Use suggested (${count}s)`,
        unit: "s",
      },
      lengthSeconds: (count: number): string =>
        count === 1 ? `${count} second` : `${count} seconds`,
      matrix: {
        aspectLabel: "Aspect",
        bitrateLabel: "Bitrate",
        bitrateValue: (count: number): string => `${count} Mbps`,
        formatLabel: "Container",
        formatMp4: "MP4",
        formatWebmVp8: "WebM (VP8)",
        formatWebmVp9: "WebM (VP9)",
        fps24: "24 fps (cinema)",
        fps30: "30 fps",
        fps60: "60 fps",
        fpsLabel: "Frame rate",
        qualityHigh: "High",
        qualityLabel: "Quality",
        qualityLow: "Low",
        qualityMedium: "Medium",
        resolutionLabel: "Resolution",
      },
      preset: {
        custom: {
          description: "Set the container, resolution, frame rate, quality, and aspect yourself.",
          title: "Custom",
        },
        groupLabel: "Preset",
        specs: (resolution: string, aspect: string, fps: number, bitrate: number): string =>
          `${resolution} · ${aspect} · ${fps} fps · ${bitrate} Mbps`,
        square: {
          description: "Feed posts.",
          title: "Square (1:1)",
        },
        vertical: {
          description: "Stories, Reels, Shorts, and TikTok.",
          title: "Vertical (9:16)",
        },
        widescreen: {
          description: "YouTube and the web.",
          title: "Widescreen (16:9)",
        },
      },
    },
    mode: {
      chase: {
        description: "A low chase camera riding just behind you, action-cam energy.",
        title: "Chase",
      },
      cinematic: {
        description: "Grounded, reactive shots that hug the terrain.",
        title: "Cinematic",
      },
      director: {
        description: "Describe the shots you want and let the assistant compose them.",
        title: "AI Director",
      },
      directorHint: "Pick a starting style, then refine it with the assistant below.",
      drone: {
        description: "High, wide aerial sweeps over the route.",
        title: "Drone",
      },
      groupLabel: "Camera style",
      helicopter: {
        description: "High lateral sweeps that track alongside the route, broadcast style.",
        title: "Helicopter",
      },
      overview: {
        description: "A map-style reveal: the whole route from above, then a dive down the trail.",
        title: "Overview",
      },
      smart: {
        description: "Framing adapts to the slope along the route.",
        title: "Smart",
      },
    },
    preview: {
      empty: "This itinerary has no route to fly.",
      error: "This itinerary could not be loaded.",
      /** The stage's own name: the landmark a reader moves to. */
      label: "Preview",
      loading: "Preparing the flight…",
      loop: "Loop preview",
      pause: "Pause preview",
      play: "Play preview",
      scrub: "Seek preview",
      stop: "Stop preview",
    },
    profile: {
      design: {
        graph: {
          description: "An elevation curve with a moving readout, like a stage profile.",
          title: "Graph",
        },
        minimal: {
          description: "A single distance-to-go chip that stays out of the frame.",
          title: "Minimal",
        },
        strip: {
          description: "A compact band of live stats along the bottom edge.",
          title: "Strip",
        },
      },
      designLabel: "Overlay design",
      enable: "Show the data overlay",
      hint: "Changes show live on the preview.",
      languageLabel: "Overlay language",
      lengthLabel: "Distance units",
      paceLabel: "Travel rate",
      slopeLabel: "Slope units",
    },
    record: {
      done: "Your video is ready to download.",
      doneTitle: "Recording complete",
      download: "Download video",
      error: "The video could not be recorded.",
      errorTitle: "Recording failed",
      phase: {
        encoding: "Encoding…",
        preparing: "Preparing…",
        recording: "Recording…",
      },
      start: "Record",
    },
    review: {
      edit: "Edit",
      editSection: (section: string): string => `Edit ${section}`,
      estimatedSize: "Estimated size",
      estimatedSizeValue: (count: number): string => `≈ ${count} MB`,
      fpsValue: (count: number): string => `${count} fps`,
      length: "Length",
      mode: "Camera style",
      off: "Off",
      on: "On",
      overlay: "Data overlay",
      preset: "Preset",
      sections: {
        camera: "Camera",
        format: "Format",
        overlay: "Overlay",
      },
      shots: (count: number): string => (count === 1 ? `${count} shot` : `${count} shots`),
      shotsLabel: "Shots",
    },
    shots: {
      add: "Add shot at playhead",
      addHold: "Add hold",
      addOrbit: "Add orbit",
      at: "Position",
      bearing: {
        follow: "Follow",
        locked: "Locked",
        value: "Fixed",
      },
      bearingDeg: "Heading",
      bearingLabel: "Bearing",
      editShot: (index: number): string => `Edit shot ${index}`,
      empty: "No shots yet. Describe them to the assistant, or add one at the playhead.",
      hold: "Hold",
      holdSummary: (count: number): string => `${count}s hold`,
      jumpTo: (index: number): string => `Preview shot ${index}`,
      more: "More shot actions",
      pitch: "Pitch",
      remove: (index: number): string => `Remove shot ${index}`,
      speed: "Approach speed",
      title: "Shot list",
      zoom: "Zoom",
    },
    /** Each step's name in the wizard's list, and the sentence the step opens on. */
    steps: {
      camera: {
        description: "How the camera follows the route.",
        label: "Camera",
      },
      format: {
        description: "The shape of the frame and the length of the video.",
        label: "Format",
      },
      profile: {
        description: "Live figures drawn over the video as it plays.",
        label: "Overlay",
      },
      review: {
        description: "Check every setting, then record.",
        label: "Review",
      },
    },
    /** The heading drawn over the list of steps. */
    stepsHeading: "Steps",
    /** The name of the list of steps: what these are steps of. */
    stepsLabel: "Video export steps",
    title: "Export as video",
  },
  waypointDetails: {
    addLink: "Add link",
    addPhoto: "Add photo",
    addProperty: "Add field",
    addressLabel: "Address",
    addressPlaceholder: "Street, postcode, town",
    amenitiesHelp:
      "Everything a visitor finds once they get here. Pick every service the place offers.",
    amenitiesSection: "Services",
    appearanceHelp: "What this waypoint is called and how it is marked on the map.",
    appearanceSection: "General",
    bookingUrlLabel: "Booking page",
    contactHelp: "How to reach the place before setting off. Every line here is shown as written.",
    contactSection: "Contact",
    cutoffAtLabel: "Cut-off time",
    cutoffHelp: "The latest time to leave the place. Leave it empty if there is no cut-off.",
    descriptionInvalid: "A description must be 100 characters or fewer.",
    descriptionLabel: "Description",
    descriptionPlaceholder: "What is here, in one line.",
    emailInvalid: "Not a valid email address.",
    emailLabel: "Email",
    emailPlaceholder: "name@example.com",
    emptyDescription: "Services, opening hours, photos and your own fields all show here.",
    emptyTitle: "Nothing recorded yet",
    fieldFormat: "Format",
    fieldKey: "Key",
    fieldLabel: "Label",
    fieldValue: "Value",
    formats: {
      date: "Date",
      distance: "Distance",
      duration: "Duration",
      number: "Number",
      text: "Text",
      url: "Link",
    },
    identityCard: "Identity",
    identityHelp: "What the waypoint is called, and the line a reader gets under that name.",
    keyInvalid: "Lowercase letters, digits and hyphens.",
    limitReached: (limit: number): string =>
      `Limit of ${limit} reached. Remove one to add another.`,
    linkLabel: (position: number): string => `Label of link ${position}`,
    linkLabelPlaceholder: "Label",
    linksEmpty: "No links yet",
    linksHelp:
      "Anything a reader should be able to open: a booking page, a live tracker, a plan. A link needs an address and a label.",
    linksLabel: "Links",
    linkUrl: (position: number): string => `Address of link ${position}`,
    markCard: "Marker",
    markHelp:
      "The pin this waypoint shows on the map, in the waypoint list and on the elevation profile.",
    mediaHelp: "Photos and web pages shown with this waypoint.",
    mediaSection: "Photos and links",
    menuItem: "Edit details",
    metersSuffix: " m",
    minutesPlaceholder: "Minutes",
    minutesSuffix: " min",
    nameInvalid: "A name needs at least two characters.",
    nameLabel: "Name",
    openingHoursLabel: "Opening hours",
    openingHoursPlaceholder: "Mon–Fri 8:00–18:00",
    opensInNewTab: "opens in a new tab",
    phoneInvalid: "Use digits, spaces and + - . ( ) /",
    phoneLabel: "Phone",
    phonePlaceholder: "+33 4 50 12 34 56",
    photoCaption: (position: number): string => `Caption of photo ${position}`,
    photoCaptionPlaceholder: "Caption",
    photoOpen: (position: number): string => `Open photo ${position}`,
    photosEmpty: "No photos yet",
    photosHelp: "Add each photo by its web address. Photos are shown in this order.",
    photosLabel: "Photos",
    photoUrl: (position: number): string => `Address of photo ${position}`,
    position: (index: number, total: number): string => `Waypoint ${index} of ${total}`,
    propertiesEmpty: "No custom fields yet",
    propertiesHelp:
      "Your own labelled values, such as a bib check or a number of beds. The key is how a field is matched across waypoints, in tables and in the API.",
    propertiesSection: "Custom fields",
    propertyDatePlaceholder: "Pick a date and time",
    propertyDistancePlaceholder: "Meters",
    propertyFormat: (position: number): string => `Format of field ${position}`,
    propertyKey: (position: number): string => `Key of field ${position}`,
    propertyKeyPlaceholder: "bib-check",
    propertyLabel: (position: number): string => `Label of field ${position}`,
    propertyLabelPlaceholder: "Bib check",
    propertyNumberPlaceholder: "Number",
    propertyValue: (position: number): string => `Value of field ${position}`,
    propertyValuePlaceholder: "Mandatory",
    removeLink: (position: number): string => `Remove link ${position}`,
    removePhoto: (position: number): string => `Remove photo ${position}`,
    removeProperty: (position: number): string => `Remove field ${position}`,
    save: "Save changes",
    saveFailed: "Could not save this waypoint's details.",
    sectionAttention: "A field needs attention",
    sectionItems: (count: number): string => (count === 1 ? "1 item" : `${count} items`),
    sectionsLabel: "Waypoint sections",
    stopHelp: "Time spent at the place itself, on top of the time it takes to reach it.",
    stopLabel: "Planned stop",
    switcherLabel: "Switch waypoint",
    timingHelp: "When the place can be used, and how long to allow there.",
    timingSection: "Timing",
    title: "Edit waypoint details",
    urlInvalid: "Must be a full http:// or https:// address.",
    urlPlaceholder: "https://…",
    valueFormatInvalid: "Does not match the format chosen beside it.",
    viewEmptyDescription:
      "This waypoint has no services, timing, contact details, photos or custom fields yet.",
    viewEmptyTitle: "No details yet",
    websiteLabel: "Website",
  },
  waypointEditor: {
    add: "Add waypoint",
    addDrawPoint: "Draw a point",
    addDrawPointSub: "Drop a custom marker.",
    addPickPoi: "Pick from a POI",
    addPickPoiSub: "Use an existing point of interest.",
    colorLabel: "Color",
    deleteFailed: "This waypoint could not be deleted.",
    emptyDescription:
      "A waypoint is a point of interest or custom marker pinned along your itinerary.",
    emptyTitle: "No waypoints yet",
    iconCircleLabel: "Change waypoint color and icon",
    iconGroup: {
      access: "Getting there",
      facilities: "Facilities",
      markers: "Markers",
      safety: "Safety",
      stay: "Staying over",
    },
    iconLabel: "Icon",
    iconName: {
      "apartment-building": "Building",
      bed: "Accommodation",
      bus: "Bus stop",
      "cable-car": "Cable car",
      "camper-van": "Motorhome area",
      camping: "Campsite",
      "charging-station": "Charging point",
      "circle-check": "Checkpoint",
      "circle-info": "Information",
      "circle-warning": "Warning",
      climbing: "Climbing section",
      cutlery: "Food",
      droplet: "Water",
      eye: "Viewpoint",
      flag: "Flag",
      "flag-end": "Finish",
      "flag-start": "Start",
      gate: "Gate",
      helicopter: "Helicopter landing",
      hut: "Mountain hut",
      ladder: "Ladder or cable",
      "map-pin": "Point",
      "medical-cross": "First aid",
      megaphone: "Notice",
      "parking-sign": "Parking",
      picnic: "Picnic area",
      shop: "Shop",
      shower: "Showers",
      signal: "Call point",
      toilet: "Toilets",
      train: "Station",
      trash: "Waste disposal",
      trophy: "Summit",
    },
    listLabel: "Waypoints",
    moveFailed: "This waypoint could not be moved.",
    saveFailed: "This waypoint could not be saved.",
  },
  zoneForm: {
    availabilityToggle: "Limit when this zone is active",
    collectionAttachWarning: (count: number): string =>
      count === 1
        ? `The zone was created, but it couldn't be added to ${count} collection.`
        : `The zone was created, but it couldn't be added to ${count} collections.`,
    create: "Create zone",
    createAndDraw: "Create and draw on map",
    dateError: "The end must be on or after the start.",
    descriptionError: "Description must be at most 100 characters.",
    descriptionLabel: "Description",
    descriptionPlaceholder: "Describe the zone",
    endLabel: "End",
    inheritedFrom: (name: string): string => `From “${name}”`,
    levelLabel: "Severity",
    deleteFailed: "This zone could not be deleted.",
    menuDelete: "Delete",
    menuLabel: "Zone actions",
    levels: {
      danger: "Danger",
      info: "Info",
      resolved: "Resolved",
      warning: "Warning",
    },
    measureLabel: "Measure by",
    methodHint: "Draw the area yourself, or compute how far you can get from a point.",
    methodLabel: "Define by",
    methods: {
      draw: "Draw",
      reachability: "Reachability",
    },
    modeLabel: "Shape",
    modeLocked: "The shape type is fixed once drawing starts and can't be changed.",
    modes: {
      circle: "Circle",
      freehand: "Freehand",
      polygon: "Polygon",
      sector: "Sector",
      sensor: "Sensor",
    },
    nameError: "Name must be between 2 and 30 characters.",
    nameLabel: "Name",
    namePlaceholder: "Name the zone",
    originLabel: "Origin",
    rangeHours: (count: number): string => `${count} h`,
    rangeKilometers: (count: number): string => `${count} km`,
    rangeLabel: "Within",
    rangeMeters: (count: number): string => `${count} m`,
    rangeMinutes: (count: number): string => `${count} min`,
    rangeUnitMinutes: "min",
    reachabilityName: (range: string, activity: string): string => `${range} by ${activity}`,
    readOnly: "You don't have permission to edit this zone.",
    reshapeByHand: "Reshape by hand",
    reshapeConfirmAction: "Reshape by hand",
    reshapeConfirmBody:
      "Reshape this zone by hand? Its shape is computed from its reachability query. The shape you draw replaces that query, and it can't be refreshed afterwards.",
    reshapeConfirmTitle: "Reshape zone by hand",
    save: "Save zone",
    /**
     * Why the zone surface takes no write, by the reason the host's scope seam gives: the
     * personal space holds no zone, and an organization whose agreement does not include Map
     * Studio takes none. A zone kept there stays readable and can be deleted.
     */
    scopeRefused: {
      agreement:
        "This organization's agreement doesn't include Map Studio, so its zones can be viewed and deleted but not created or edited.",
      personal:
        "Zones are kept in an organization whose agreement includes Map Studio. Your personal space holds none: a zone kept there can be viewed and deleted, not created or edited.",
    },
    sectionAvailability: "Availability",
    startLabel: "Start",
    timeBoundDescription:
      "The zone is active only between these times. The time slider in the Layers panel sets the moment shown on the map. Outside its window the zone stays visible, marked with diagonal stripes and a clock icon.",
  },
};

/**
 * StudioStrings is the shape of the studio's copy, derived from the English bundle.
 *
 * Derived rather than declared: a hand-written mirror of the whole of the copy is a
 * transcription that goes stale silently. Every other language is annotated with it.
 */
export type StudioStrings = typeof enStrings;
