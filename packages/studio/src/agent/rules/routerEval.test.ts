import { expect, test } from "vite-plus/test";

import { loadedAgentToolBus } from "../../../test/agentTestHelpers.js";
import { PLAYBOOK } from "./playbook.gen.js";
import type { RouterDecision, RouterState } from "./router.js";
import { selectSurfaces, surfaceTools } from "./studioRouter.js";

/**
 * RouterCase is one realistic turn: what the user said, what the studio was doing
 * at the time, the tools that must be reachable for the turn to be answerable at
 * all, and (the sharper half) which signal is expected to have decided it.
 *
 * `needs` names tools rather than surfaces on purpose. A surface set is an
 * implementation detail that can be renamed or resplit without any user-visible
 * change, whereas "the model could not see the tool that answers this" is the
 * failure itself. Asserting on surfaces would make this table break on refactors
 * and pass through real regressions.
 *
 * `reason` is what stops `needs` from being satisfied by accident. The wide
 * fallback hands back every surface but `video` and `advanced`, so a turn the
 * router did not understand AT ALL still carries almost every tool: `needs` alone
 * can only catch a regression whose tool lives in one of those two. Pinning the
 * decision path means a case demoted from a keyword or skill match to the fallback
 * fails here, which is the regression that actually costs tokens and prompt-cache
 * hits.
 */
interface RouterCase {
  /** What must be reachable in the routed manifest to answer the turn. */
  needs: readonly string[];
  /** The user's message. */
  message: string;
  /** Stable identifier, used to record which cases are known to miss. */
  name: string;
  /** Surfaces carried in from the previous turn. Empty means a cold start. */
  previous?: readonly string[];
  /** The signal expected to decide this turn. `wide` means the router does not understand it. */
  reason: RouterDecision["reason"];
  /** Live studio state at the moment the message arrives. */
  state?: RouterState;
}

/**
 * CASES is the router's accuracy corpus: utterances phrased the way a user
 * actually phrases them, not the way the keyword table is written.
 *
 * Cases the router gets WRONG are deliberately kept: they carry `reason: "wide"`,
 * which says plainly that the router did not recognise the turn and simply handed
 * over almost everything. A corpus pruned to what already passes measures nothing.
 */
const CASES: readonly RouterCase[] = [
  // Terrain: measuring the ground rather than looking at it.
  {
    message: "how steep is this climb?",
    name: "steepness of a climb",
    needs: ["terrainProfile"],
    reason: "skill",
  },
  {
    message: "what's the elevation gain on this one?",
    name: "elevation gain",
    needs: ["terrainProfile"],
    reason: "intent",
  },
  {
    message: "find me a north face to ski near the hut",
    name: "find a north face",
    needs: ["terrainGrid"],
    reason: "intent",
  },
  {
    message: "show me the slope overlay",
    name: "show the slope overlay",
    needs: ["studio.overlay.set"],
    reason: "intent",
  },
  {
    message: "is there any snow up there right now?",
    name: "snow conditions",
    needs: ["studio.overlay.set"],
    reason: "intent",
  },
  {
    message: "which way does this slope face?",
    name: "which way it faces",
    needs: ["terrainSamples"],
    reason: "intent",
  },

  // Routing: changing a line that already exists.
  {
    message: "make this segment steeper",
    name: "make it steeper",
    needs: ["studio.itinerary.segment.editPropose"],
    reason: "intent",
  },
  {
    message: "add a via through the col",
    name: "add a via",
    needs: ["studio.itinerary.segment.editPropose"],
    reason: "intent",
  },
  {
    message: "avoid the main road on the way down",
    name: "avoid a road",
    needs: ["studio.itinerary.segment.editPropose"],
    reason: "skill",
  },
  {
    message: "can you make the route shorter?",
    name: "make it shorter",
    needs: ["studio.itinerary.segment.editPropose"],
    reason: "intent",
  },
  {
    message: "reroute around the lake",
    name: "reroute around an obstacle",
    needs: ["studio.itinerary.segment.editPropose"],
    reason: "intent",
  },
  {
    message: "how long will this take me?",
    name: "how long it takes",
    needs: ["studio.segment.length"],
    reason: "intent",
  },
  {
    message: "compare these two routes for me",
    name: "compare two routes",
    needs: ["matrix"],
    reason: "skill",
  },

  // Discovery: finding something that is not on the map yet.
  {
    message: "find a hut near the summit",
    name: "find a hut",
    needs: ["studio.data.pois"],
    reason: "intent",
  },
  {
    message: "where is Refuge des Cosmiques?",
    name: "locate a named place",
    needs: ["studio.data.geocode"],
    reason: "intent",
  },
  {
    message: "suggest a loop starting from Chamonix",
    name: "suggest a loop",
    needs: ["suggestions"],
    reason: "intent",
  },
  {
    message: "is there parking at the trailhead?",
    name: "find parking",
    needs: ["studio.data.pois"],
    reason: "intent",
  },
  {
    message: "plan me a route up to the summit",
    name: "plan a route somewhere",
    needs: ["suggestions"],
    reason: "intent",
  },
  {
    // A route ask phrased ENTIRELY as constraints, whose one keyword that names a
    // surface ("hillshade") would route terrain alone and leave every suggest call
    // unknown. The suggest tools must be reachable for it, on a cold start, alongside
    // the overlay verb the hillshade half needs.
    message: "target 12km, 600m ascent, favorise hillshade. plan is for afternoon 3pm",
    name: "route ask phrased as constraints",
    needs: [
      "studio.itinerary.suggestOpen",
      "studio.itinerary.suggest.generate",
      "studio.overlay.set",
    ],
    reason: "intent",
  },
  {
    message: "je veux une sortie de 15km avec 800m d'ascension",
    name: "french route ask phrased as constraints",
    needs: ["studio.itinerary.suggestOpen", "studio.itinerary.suggest.generate"],
    reason: "intent",
  },

  // Zones.
  {
    message: "draw a hazard zone around the couloir",
    name: "draw a hazard zone",
    needs: ["studio.zone.create"],
    reason: "intent",
  },
  {
    message: "put a 500 m radius perimeter around the refuge",
    name: "radius perimeter",
    needs: ["studio.zone.create"],
    reason: "intent",
  },
  {
    message: "how far can I get in two hours from here?",
    name: "reachability in plain words",
    needs: ["isochrones"],
    reason: "intent",
  },

  // Sharing and import share the word GPX, which is the sharpest contested pair
  // in the keyword table.
  {
    message: "export this as GPX",
    name: "export as GPX",
    needs: ["studio.itinerary.export"],
    reason: "skill",
  },
  {
    message: "give me a download link for this",
    name: "download link",
    needs: ["studio.itinerary.export"],
    reason: "intent",
  },
  {
    message: "I want to embed this on my site",
    name: "embed on a site",
    needs: ["studio.embed.open"],
    reason: "skill",
  },
  {
    message: "import my GPX file",
    name: "import a GPX",
    needs: ["studio.itinerary.import.open"],
    reason: "intent",
  },
  {
    message: "pull this in from Strava",
    name: "import from Strava",
    needs: ["studio.itinerary.import.open"],
    reason: "intent",
  },

  // Authoring.
  {
    message: "rename this itinerary to Tour du Mont Blanc",
    name: "rename an itinerary",
    needs: ["studio.itinerary.rename"],
    reason: "intent",
  },
  {
    message: "create a new itinerary for Saturday",
    name: "create an itinerary",
    needs: ["studio.itinerary.create"],
    reason: "intent",
  },
  {
    message: "add a waypoint at the col",
    name: "add a waypoint",
    needs: ["studio.itinerary.waypoint.create"],
    reason: "intent",
  },

  // Surfaces with their own agent or their own wizard.
  {
    message: "make a flythrough video of this route",
    name: "make a video",
    needs: ["studio.video.open"],
    reason: "intent",
  },
  {
    message: "what does it look like at ground level there?",
    name: "street view",
    needs: ["studio.streetview.open"],
    reason: "intent",
  },

  // State beats text: mid-edit, the tools that finish the edit must stay reachable
  // however the user phrases their next message.
  {
    message: "actually, what's the weather like?",
    name: "off-topic mid segment edit",
    needs: ["studio.itinerary.segment.editCommit"],
    reason: "lock",
    state: { editSession: "segment" },
  },
  {
    message: "hang on, rename this to Sector 4",
    name: "off-topic mid zone edit",
    needs: ["studio.zone.editCommit"],
    reason: "lock",
    state: { editSession: "zone" },
  },

  // Stickiness: a follow-up that names nothing must not strand the task the
  // previous turn established.
  {
    message: "and a bit further along?",
    name: "bare follow-up after terrain",
    needs: ["terrainProfile"],
    previous: ["terrain"],
    reason: "sticky",
  },
  {
    message: "any others?",
    name: "bare follow-up after discovery",
    needs: ["studio.data.pois"],
    previous: ["discovery"],
    reason: "sticky",
  },

  // Turns that state an intent without naming anything the tool set is named
  // after. No keyword closes these (the word that would have to be matched is
  // one the user did not say), so they are what a model-based router would be
  // bought to solve, and the corpus would stop measuring anything if they were
  // left out.
  {
    message: "can you make it a bit less brutal?",
    name: "implied flattening",
    needs: ["studio.itinerary.segment.editPropose"],
    reason: "wide",
  },
  {
    message: "I want to be back before dark",
    name: "implied duration constraint",
    needs: ["studio.segment.length"],
    reason: "wide",
  },
  {
    message: "somewhere my kids could manage",
    name: "implied difficulty filter",
    needs: ["suggestions"],
    reason: "wide",
  },
  {
    message: "is this doable in a day?",
    name: "implied feasibility check",
    needs: ["studio.segment.length"],
    reason: "wide",
  },
  {
    message: "draw a zone around the summit",
    // After a vague opener the run went wide; the next message names its intent.
    // A wide previous must not stick, or the tool block never narrows again.
    name: "intent escapes a wide previous",
    needs: ["studio.zone.editPropose", "isochrones"],
    previous: [
      "core",
      "routing",
      "terrain",
      "authoring",
      "discovery",
      "zones",
      "collections",
      "import",
      "sharing",
      "streetview",
    ],
    reason: "intent",
  },
  {
    message: "export a video of this route",
    // Matches sharing (carried) AND video (new). A sticky rule that kept the carried
    // set on any overlap would leave out the video tools the user named.
    name: "a new surface asked for by name escapes stickiness",
    needs: ["studio.video.record"],
    previous: ["core", "sharing"],
    reason: "intent",
  },
  {
    message: "run a raw query against the data api",
    // The escape hatch is reachable only by explicit ask.
    name: "raw data api access on explicit ask",
    needs: ["data.query"],
    reason: "intent",
  },
  // French turns. Keyword matching is literal, so the router is only as
  // multilingual as its keyword table; these pin the French column of it. The
  // "évite" case is a French edit ask that must reach a manifest with segment
  // tools in it.
  {
    message: "évite la route entre les deux refuges",
    name: "french avoid-the-road edit ask",
    needs: ["studio.itinerary.segment.editPropose"],
    reason: "skill",
  },
  {
    message: "intègre la nouvelle boucle de 27 km à mon itinéraire",
    // "boucle" routes discovery: the follow-up to a suggestion the agent just
    // made. The suggest verbs are what fold it into the plan.
    name: "french integrate-the-suggested-loop ask",
    needs: ["studio.itinerary.suggest.commit"],
    reason: "skill",
  },
  {
    message: "c'est trop raide, passe par la face sud",
    name: "french reroute via the south face",
    needs: ["studio.itinerary.segment.editPropose", "terrainProfile"],
    reason: "skill",
  },
  {
    message: "montre-moi la météo sur le parcours",
    name: "french weather overlay ask",
    needs: ["studio.overlay.set"],
    reason: "intent",
  },
  {
    message: "exporte ce parcours en gpx",
    name: "french export ask",
    needs: ["studio.itinerary.export"],
    reason: "intent",
  },
  {
    message: "fais une vidéo de survol",
    name: "french flythrough video ask",
    needs: ["studio.video.record"],
    reason: "intent",
  },
  // Skill-driven routing: the retrieved card's WHOLE procedure must be
  // executable. In the generation ask the keyword "dénivelé" alone routes terrain,
  // a read-only manifest for a mutation task, and the pipeline the card instructs
  // spans discovery (generate, commit) plus authoring (openForEdit), which no
  // keyword pair could carry.
  {
    message:
      "génère des itinéraires de 12 km avec 600 m de dénivelé positif depuis mon point de départ",
    name: "french generation ask routes the whole suggest procedure",
    needs: [
      "studio.itinerary.suggest.generate",
      "studio.itinerary.suggest.commit",
      "studio.itinerary.openForEdit",
      "studio.question.ask",
    ],
    reason: "skill",
  },
  {
    message: "suggest a route with about a thousand meters of climbing",
    name: "an english generation ask routes commit and open-for-edit too",
    needs: ["studio.itinerary.suggest.generate", "studio.itinerary.openForEdit"],
    reason: "skill",
  },

  // Chain surgery: reshaping a chain that already exists. These live in `routing`
  // because every one of them re-routes geometry, which is the thing that surface
  // is for, and NOT in `authoring`, even though a user reaching for them is
  // plainly authoring. The pair below the group is what pins that boundary.
  {
    message: "split this segment in two",
    name: "split a segment",
    needs: ["studio.itinerary.segment.split"],
    reason: "intent",
  },
  {
    message: "merge these two segments",
    name: "merge a pair of segments",
    needs: ["studio.itinerary.segment.merge"],
    reason: "intent",
  },
  {
    message: "join day 2 into day 1",
    name: "merge phrased as joining two days",
    needs: ["studio.itinerary.segment.merge"],
    reason: "intent",
  },
  {
    message: "insert a segment between these two",
    name: "insert into the middle of the chain",
    needs: ["studio.itinerary.segment.insert"],
    reason: "intent",
  },
  {
    message: "switch this segment to freehand",
    name: "change the authoring engine",
    needs: ["studio.itinerary.segment.setMode"],
    reason: "intent",
  },
  {
    message: "change the engine on this one to routed",
    name: "change the engine, phrased the other way round",
    needs: ["studio.itinerary.segment.setMode"],
    reason: "intent",
  },
  {
    message: "scinder ce segment",
    name: "french split",
    needs: ["studio.itinerary.segment.split"],
    reason: "intent",
  },
  {
    message: "fusionner ces deux segments",
    name: "french merge",
    needs: ["studio.itinerary.segment.merge"],
    reason: "intent",
  },
  {
    message: "insérer un segment ici",
    name: "french insert",
    needs: ["studio.itinerary.segment.insert"],
    reason: "intent",
  },

  // Authoring: making another itinerary, or naming a run inside one. Neither
  // re-routes anything, which is why they sit apart from the chain surgery above.
  {
    message: "duplicate this route",
    name: "duplicate an itinerary",
    needs: ["studio.itinerary.duplicate"],
    reason: "intent",
  },
  {
    message: "make a copy of this itinerary",
    name: "duplicate phrased as a copy",
    needs: ["studio.itinerary.duplicate"],
    reason: "intent",
  },
  {
    message: "group these segments into a stage",
    name: "group a run of segments",
    needs: ["studio.itinerary.group.create"],
    reason: "intent",
  },
  {
    message: "dupliquer cet itinéraire",
    name: "french duplicate",
    needs: ["studio.itinerary.duplicate"],
    reason: "intent",
  },
  {
    message: "grouper ces segments",
    name: "french group",
    needs: ["studio.itinerary.group.create"],
    reason: "intent",
  },

  // The blurred edge, kept deliberately. "leg" is an authoring word and "cut" is a
  // routing one, so this turn reaches BOTH, which is the right answer, not a
  // misroute: the user could mean either and the model can see both verbs. The
  // case is here so a future keyword edit that collapses it onto one surface has
  // to be a decision rather than an accident.
  {
    message: "cut this leg at the halfway point",
    name: "a turn whose words straddle routing and authoring reaches both",
    needs: ["studio.itinerary.segment.split", "studio.itinerary.duplicate"],
    reason: "intent",
  },
];

/**
 * NearNeighbourCase is one turn that puts two interchangeable-looking tools in the
 * same manifest, plus the sentence that has to tell them apart.
 *
 * Routing and description are two halves of one problem and this is where they
 * meet. The corpus above proves the model can SEE the tool that answers a turn;
 * these prove that when it can see two, it is told which one to reach for.
 * `separatedBy` is a disambiguation.yaml rule, quoted here on purpose: this is
 * text a model reads every turn, so a reword should have to be deliberate.
 */
interface NearNeighbourCase {
  /** The user's message, which must route both tools into one manifest. */
  message: string;
  /** Stable identifier. */
  name: string;
  /** The rule both compiled descriptions must carry. */
  separatedBy: string;
  /** The two tools that look interchangeable for this turn. */
  tools: readonly [string, string];
}

/**
 * NEAR_NEIGHBOUR_CASES are the boundaries disambiguation.yaml exists to draw.
 *
 * Every pair here is one a run can get wrong: two tools reachable in the same turn
 * whose purposes read almost alike. The rules are authored against exactly these
 * confusions, and a rule that compiles into nothing makes a wrong pick
 * indistinguishable from no guidance having been written.
 */
const NEAR_NEIGHBOUR_CASES: readonly NearNeighbourCase[] = [
  {
    message: "how steep is this climb, and does any of it face north?",
    name: "sample a line or search an area",
    separatedBy: "A few known points, along a known line, or over an unknown area.",
    tools: ["terrainProfile", "terrainGrid"],
  },
  {
    message: "what is the elevation at the col and along the ridge?",
    name: "sample points or sample a line",
    separatedBy: "A few known points, along a known line, or over an unknown area.",
    tools: ["terrainSamples", "terrainProfile"],
  },
  {
    message: "where is Refuge des Cosmiques, and find me anything else around there",
    name: "a named place or free text",
    separatedBy: 'Named place, free text, category, or "propose me something".',
    tools: ["studio.data.geocode", "studio.data.search"],
  },
  {
    message: "find the huts near the route, or just suggest me something",
    name: "a category in an area or a route proposal",
    separatedBy: 'Named place, free text, category, or "propose me something".',
    tools: ["studio.data.pois", "suggestions"],
  },
  {
    message: "how steep is the section I have selected?",
    name: "the narrowest read that answers it",
    separatedBy: "The narrowest read that answers the question.",
    tools: ["studio.selection.get", "studio.state.get"],
  },
  {
    message: "how far can I get in two hours, and compare that against the tracé we have",
    name: "reachability or a travel-time grid",
    separatedBy: "Typed operation first, and anything else only when none of them fits.",
    tools: ["isochrones", "matrix"],
  },
];

/**
 * KNOWN_MISSES are the cases whose routed manifest does not carry a tool the turn
 * needs. It is empty, and what that does and does not prove is worth stating.
 *
 * It proves a narrow thing: no turn in the corpus is left holding a manifest that
 * cannot answer it. It is WEAK evidence about the router, because the wide
 * fallback returns all but `advanced` and `video`, so a turn the router failed to
 * understand at all still satisfies `needs` unless the tool it needs is in one of
 * those two. The cases in that position say so (`reason: "wide"`) rather than
 * passing quietly.
 *
 * What the corpus proves about the router understanding a turn is the per-case
 * `reason` assertion below; this set is the safety floor underneath it.
 */
const KNOWN_MISSES: readonly string[] = [];

/**
 * MISROUTE_CEILING is the standing floor under the corpus: the share of realistic
 * turns allowed to be left with a manifest that cannot answer them. It bounds the
 * damage of a routing change, not the router's accuracy: the wide fallback makes
 * a turn answerable whether or not it was understood, so this number would stay
 * green through a keyword regression that the per-case `reason` assertion catches.
 */
const MISROUTE_CEILING = 0.2;

/**
 * routedTools resolves one case to the tools its turn would actually be given.
 */
const routedTools = (item: RouterCase): ReadonlySet<string> =>
  surfaceTools(selectSurfaces(item.message, item.state ?? {}, item.previous ?? []).surfaces);

/**
 * missingFor returns the tools a case needs that its routed manifest would not
 * carry.
 */
const missingFor = (item: RouterCase): string[] => {
  const available = routedTools(item);

  return item.needs.filter((tool) => !available.has(tool));
};

test("every tool the corpus asks for is a real registered tool", () => {
  // Without this, a typo silently becomes a permanent miss: the case would fail to
  // route, get recorded in KNOWN_MISSES, and read as a router weakness forever.
  const bus = loadedAgentToolBus();
  const registered = new Set(bus.registered().map((tool) => tool.name));

  // The corpus also names server tools and Data API operations, which the browser
  // bus does not register; those are checked against surface membership instead.
  const inSomeSurface = surfaceTools([
    "core",
    "routing",
    "terrain",
    "authoring",
    "discovery",
    "zones",
    "collections",
    "import",
    "sharing",
    "streetview",
    "video",
    "advanced",
  ]);

  for (const item of CASES) {
    for (const tool of item.needs) {
      expect(
        registered.has(tool) || inSomeSurface.has(tool),
        `${item.name}: "${tool}" is not a real tool`,
      ).toBe(true);
    }
  }
});

test("the corpus records exactly the turns the router cannot answer", () => {
  const missed = CASES.filter((item) => missingFor(item).length > 0).map((item) => item.name);

  expect(missed.toSorted()).toEqual([...KNOWN_MISSES].toSorted());
});

test("every turn is decided by the signal the corpus says decides it", () => {
  // The sharp assertion of this suite, and the one the `needs` checks above cannot
  // make. A keyword dropped from the table, a skill intent that stopped matching, a
  // lock that stopped firing: each demotes its turn to the wide fallback, which
  // still carries almost every tool, so `needs` stays satisfied and the corpus stays
  // green while every one of those turns quietly pays a full manifest and a
  // prompt-cache miss. Pinning the decision path makes the demotion a failure.
  //
  // The cases declared `wide` are the router's blind spots, recorded rather than
  // hidden: paraphrase with no token to match ("back before dark" for a duration
  // constraint). Another one appearing here has to be written down.
  for (const item of CASES) {
    const decision = selectSurfaces(item.message, item.state ?? {}, item.previous ?? []);

    expect(decision.reason, item.name).toBe(item.reason);
  }
});

test("the misroute rate stays under the bar a model-based router would have to beat", () => {
  const missed = CASES.filter((item) => missingFor(item).length > 0);
  const rate = missed.length / CASES.length;

  expect(
    rate,
    `${missed.length}/${CASES.length} turns unanswerable (${(rate * 100).toFixed(1)}%)`,
  ).toBeLessThanOrEqual(MISROUTE_CEILING);
});

test("live state outranks the message for every case that is mid-task", () => {
  // This is the property that keeps a user from being stranded, and it is the one
  // a keyword router gets right by construction while a model-based one might not.
  // Recording it here means a future router has to preserve it to ship.
  const midTask = CASES.filter((item) => item.state !== undefined);
  expect(midTask.length, "no mid-task cases in the corpus").toBeGreaterThan(0);

  for (const item of midTask) {
    expect(missingFor(item), `${item.name}`).toEqual([]);
    expect(selectSurfaces(item.message, item.state, item.previous ?? []).reason).toBe("lock");
  }
});

test("a turn that reaches two near neighbours is told which one to pick", () => {
  // Both halves matter and neither is sufficient. If the tools do not land in one
  // manifest the confusion is hypothetical; if they do and the rule is missing,
  // the model is holding two descriptions that read almost alike and choosing by
  // vibe. A rule that compiles into nothing is indistinguishable from never having
  // written it.
  const described = new Map(PLAYBOOK.map((entry) => [entry.id, entry.description]));

  for (const item of NEAR_NEIGHBOUR_CASES) {
    const routed = surfaceTools(selectSurfaces(item.message).surfaces);

    for (const tool of item.tools) {
      expect(routed.has(tool), `${item.name}: "${tool}" is not reachable for this turn`).toBe(true);

      const description = described.get(tool);
      expect(description, `${item.name}: "${tool}" has no playbook description`).toBeDefined();
      expect(
        description?.includes(item.separatedBy),
        `${item.name}: "${tool}" is described as "${description}", which never says how it differs from ${item.tools.find((other) => other !== tool)}`,
      ).toBe(true);
    }
  }
});

test("every near-neighbour pair is one the corpus above actually routes", () => {
  // A pair whose turn routes wide would pass the test above for the wrong reason:
  // the wide fallback reaches almost everything, so it proves nothing about the
  // router having understood the ask.
  for (const item of NEAR_NEIGHBOUR_CASES) {
    expect(selectSurfaces(item.message).reason, item.name).not.toBe("wide");
  }
});

test("a routed manifest is a fraction of the whole registry", () => {
  // Routing that did not narrow anything would pass every case above while
  // delivering none of the point.
  //
  // The bar applies to turns the router UNDERSTOOD. A turn it did not understand
  // falls back wide on purpose, and holding those to the same bar would be
  // asserting that ignorance should be narrow, which is the failure the fallback
  // exists to remove.
  const bus = loadedAgentToolBus();
  const whole = bus.registered().length;

  let narrowed = 0;
  for (const item of CASES) {
    if (selectSurfaces(item.message, item.state ?? {}, item.previous ?? []).reason === "wide") {
      continue;
    }

    narrowed += 1;
    expect(routedTools(item).size, `${item.name} routed to nearly everything`).toBeLessThan(
      whole * 0.5,
    );
  }

  // Most turns must be understood, or the fallback is carrying the corpus and the
  // narrowing above is measured on a handful of cases.
  expect(narrowed).toBeGreaterThan(CASES.length * 0.8);
});
