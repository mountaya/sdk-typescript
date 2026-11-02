import type { StudioToolContext } from "../../viewer/rules/context.js";

/**
 * RouterState is the slice of the studio snapshot the router reads. It is
 * deliberately narrow and structural rather than the whole snapshot: the router
 * is a pure function, and a wide input would let it drift into depending on
 * things that have nothing to do with which tools a task needs.
 *
 * Every field is here because a surface lock of the compiled tables reads it, which
 * its suite asserts both ways: a lock naming a field this interface does not carry
 * fails to compile in lockHolds, and a field no lock reads is a slice the router
 * pays to assemble and never consults.
 */
export interface RouterState {
  /** The kind of edit session currently armed, if any. */
  editSession?: "segment" | "waypoint" | "zone" | null | undefined;
  /** Whether an import draft is open. */
  importDraft?: boolean | undefined;
  /**
   * The kind of resource the editor currently holds open, if any. It is distinct
   * from `editSession`, which reports only an ARMED geometry engine: a computed
   * zone is open without arming one (reshaping it by hand would replace the query
   * it is generated from), so a run about the zone the user is looking at has no
   * armed session to be recognised by.
   */
  openResource?: "itinerary" | "zone" | null | undefined;
  /** Whether a route-suggestion draft is open. */
  suggestDraft?: boolean | undefined;
  /** Whether the video wizard is open. */
  videoOpen?: boolean | undefined;
}

/**
 * routerStateFrom reads the router's inputs off the live studio context. It sits
 * here, beside the router, rather than in the surface that calls it: the ui
 * store's shape is this package's concern, and a host that had to assemble
 * RouterState itself would have to learn which slices count as "mid-task".
 */
export const routerStateFrom = (ctx: StudioToolContext): RouterState => {
  const ui = ctx.ui.getState();

  // Mutual exclusion is a store invariant: at most one edit session is armed.
  const editSession = ui.segmentEditSession
    ? "segment"
    : ui.waypointEditSession
      ? "waypoint"
      : ui.zoneEditSession
        ? "zone"
        : null;

  // The open resource, independent of whether an engine is armed over it. A zone
  // wins over an itinerary because it is the more specific thing to be looking at:
  // a zone is only ever open because the user opened it, while an itinerary can
  // sit open in the background behind it.
  const openResource =
    ui.activeZone !== null ? "zone" : ui.activeItinerary !== null ? "itinerary" : null;

  return {
    editSession,
    importDraft: ui.importSession !== null,
    openResource,
    suggestDraft: ui.suggestSession !== null,
    videoOpen: ui.videoExport !== null,
  };
};

/**
 * RouterDecision is the routed surface set plus why it was chosen. The reason is
 * not decoration: a misroute is otherwise invisible, and recording which signal
 * fired is what makes the router's accuracy measurable once telemetry carries
 * the surfaces a run actually used.
 */
export interface RouterDecision {
  reason: "lock" | "skill" | "intent" | "sticky" | "wide";
  surfaces: readonly string[];
}

/**
 * RouterSurface is one routable surface as the router reads it: what it is called, which
 * tools it permits, the keywords that reach for it, and the two flags that decide whether it
 * is always on and whether the ignorance fallback may include it.
 *
 * Declared here rather than imported from the compiled table, which is the whole point of
 * this file taking its tables as an argument: the compiled tables are generated artifacts,
 * and the model descriptions and read/write classification in them are product decisions
 * rather than a contract anyone else inherits. Naming the shape structurally lets the
 * compiled tables satisfy it without this module ever knowing they exist.
 */
interface RouterSurface {
  always: boolean;
  id: string;
  keywords: readonly string[];
  members: readonly string[];
  wideFallback: boolean;
}

/**
 * RouterSurfaceLock is one snapshot predicate that forces a surface: the state field to read,
 * and the value that arms it.
 *
 * `field` is `keyof RouterState`, which is where the compiled table's own guarantee lands. A
 * lock naming a field {@link RouterState} does not carry fails on the BINDING (one line, at the
 * point the compiled table is handed in) rather than on whichever line happens to index it.
 */
interface RouterSurfaceLock {
  equals: string | boolean | null;
  field: keyof RouterState;
  surface: string;
}

/**
 * RouterSkillRoute is one skill's routing footprint: the literal intent phrasings that
 * retrieve it and the task surfaces its procedure spans.
 */
interface RouterSkillRoute {
  id: string;
  intents: readonly string[];
  surfaces: readonly string[];
}

/** RouterRecovery is the instruction for one failure code of one tool. */
interface RouterRecovery {
  code: string;
  do: string;
}

/** RouterPlaybookEntry is the one part of a playbook entry the router reads. */
interface RouterPlaybookEntry {
  id: string;
  recovery: readonly RouterRecovery[];
}

/**
 * RouterTables are the compiled tables a router routes with: the surfaces, the locks that
 * force them, the skill routes and the playbook.
 *
 * They arrive as a value rather than as an import, which is the shape every product
 * decision a package would otherwise bake in takes: a host that authors its own surfaces
 * builds a router over them, and the studio binds the ones it ships.
 */
interface RouterTables {
  playbook: readonly RouterPlaybookEntry[];
  skillRoutes: readonly RouterSkillRoute[];
  surfaceLocks: readonly RouterSurfaceLock[];
  surfaces: readonly RouterSurface[];
}

/**
 * StudioRouter is what a bound set of tables answers: which surfaces a turn needs, which
 * tools those surfaces permit, and what to do about a named failure.
 *
 * {@link routerStateFrom} is deliberately NOT on it. It reads the live studio context and no
 * table at all, so binding it to a table set would suggest a dependence it does not have.
 */
interface StudioRouter {
  recoveryFor: (tool: string, code: string | undefined) => string | undefined;
  selectSurfaces: (
    message: string,
    state?: RouterState,
    previous?: readonly string[],
  ) => RouterDecision;
  surfaceTools: (surfaces: readonly string[]) => ReadonlySet<string>;
}

/**
 * compareIds orders two ids by their UTF-16 code units, the same on every machine.
 *
 * A tie between two routes or two surfaces is cut by id, and the cut decides which of them a
 * turn keeps. `localeCompare` reads the runtime's own language, where Estonian sorts `z` before
 * `t`, so the surfaces of one message would depend on the browser's settings. The ids are ASCII,
 * so this is also the byte order the gateway's own ranking cuts its ties by.
 */
const compareIds = (a: string, b: string): number => {
  if (a === b) {
    return 0;
  }

  return a < b ? -1 : 1;
};

/**
 * createStudioRouter binds one set of compiled tables into a router.
 *
 * The keyword patterns are compiled ONCE here rather than per call, which is why this is a
 * factory rather than functions each taking the tables: the table is static for the life of a
 * router, and compiling a pattern per keyword per message would be paid in the one pure
 * function that runs on every turn.
 *
 * It is one long closure on purpose. Each function in it is short and reads the same bound
 * tables and the same two limits, and most of its lines are the reasons beside them; a split
 * would pass the tables between modules for no reader's benefit.
 */
export const createStudioRouter = ({
  playbook,
  skillRoutes,
  surfaceLocks,
  surfaces: surfaceTable,
}: RouterTables): StudioRouter => {
  /**
   * wideFallbackSurfaces are the surfaces the fallback below may reach for. Which
   * surfaces those are is a property of the authored table, not a list written here:
   * a surface opts out with `wideFallback: false` in surfaces.yaml, beside the
   * reasoning for it. Naming the ids here instead would let a rename in the YAML
   * silently reopen a surface the fallback is supposed to withhold.
   */
  const wideFallbackSurfaces = (): readonly string[] =>
    surfaceTable.filter((surface) => surface.wideFallback).map((surface) => surface.id);

  /**
   * alwaysOn names the surfaces every manifest carries. They are resolved from the bound
   * table rather than hardcoded, so the always-on surface is a property of surfaces.yaml.
   */
  const alwaysOn = (): readonly string[] =>
    surfaceTable.filter((surface) => surface.always).map((surface) => surface.id);

  /**
   * lockHolds evaluates one generated lock against live state. State beats text: a
   * user with a segment edit armed is editing that segment whatever their next
   * message happens to mention, and routing away from the tools that finish the
   * edit would strand them mid-task.
   *
   * The lock table is compiled from surfaces.yaml rather than written here, and
   * indexing RouterState by the generated field is what makes that safe: a lock
   * naming a field this interface does not carry fails `tsc` on this line. A
   * hand-written table beside the interface would drift from the YAML with nothing
   * to catch it.
   */
  const lockHolds = (lock: RouterSurfaceLock, state: RouterState): boolean =>
    state[lock.field] === lock.equals;

  /**
   * MAX_TASK_SURFACES bounds how many surfaces KEYWORD matching rides alongside
   * core. Two keeps a routed manifest small enough to be the point of routing; a
   * message that genuinely spans more than two areas is better served by the
   * top-scoring pair than by quietly reassembling the whole registry.
   */
  const MAX_TASK_SURFACES = 2;

  /**
   * MAX_CARRIED_SURFACES bounds how many task surfaces a decision (and therefore
   * the sticky carry) can hold. Four, because a decision unions a state LOCK with
   * intent rather than choosing between them: a skill match routes the skill's whole
   * procedure (up to the three task surfaces generation permits a skill to span) and
   * one lock rides alongside it. A lower cap would hand a run a retrieved procedure
   * naming a tool the manifest excludes.
   */
  const MAX_CARRIED_SURFACES = 4;

  /**
   * foldApostrophes rewrites the typographic apostrophe (U+2019) to the ASCII one
   * the tables are authored with, so a message typed on a phone keyboard reads as
   * the same words as one typed on a laptop.
   *
   * It runs ONCE, at the entry, and both matchers read its result. Folding for the
   * skill intents alone would leave the keyword table half-folded: surfaces.yaml
   * permits an apostrophe in a keyword exactly as it does in an intent, and a
   * French keyword like "point d'eau" that matched only one of the two spellings
   * would be a silent routing hole on half the product's languages, the kind that
   * never raises an error and quietly hands the model the wrong tools.
   */
  const foldApostrophes = (message: string): string => message.replace(/’/g, "'");

  /**
   * matchSkillRoutes mirrors the gateway's skill selection exactly (lowercase,
   * literal whole-phrase containment, ranked by matched-intent count then id,
   * capped at three) and returns the task surfaces the matched skills' procedures
   * span, in rank order, capped at MAX_CARRIED_SURFACES by ordered insertion. The
   * top-ranked skill always fits whole (generation bounds one skill at three task
   * surfaces), so the procedure that will actually lead the run is never
   * truncated. It reads an already-folded message (see {@link foldApostrophes}),
   * the other half of that mirror.
   *
   * Mirroring matters more than sharing: the gateway matches the same authored
   * intents in its own code, and the two sides diverging would have retrieval
   * select a card whose tools routing never offered.
   */
  const matchSkillRoutes = (message: string): readonly string[] => {
    const lowered = message.toLowerCase();

    const hits = skillRoutes
      .map((route) => ({
        matches: route.intents.filter((intent) => intent !== "" && lowered.includes(intent)).length,
        route,
      }))
      .filter((entry) => entry.matches > 0)
      .sort((a, b) => b.matches - a.matches || compareIds(a.route.id, b.route.id))
      .slice(0, 3);

    const surfaces: string[] = [];
    for (const hit of hits) {
      for (const id of hit.route.surfaces) {
        if (surfaces.length >= MAX_CARRIED_SURFACES) {
          return surfaces;
        }
        if (!surfaces.includes(id)) {
          surfaces.push(id);
        }
      }
    }

    return surfaces;
  };

  /**
   * surfacePatterns holds one compiled whole-word pattern per keyword per surface,
   * built once per router. The keyword table is static (surfaces.gen.ts), so compiling per
   * call would pay a RegExp construction and an escape pass per keyword per message, in the
   * one pure function that runs on every turn.
   */
  const surfacePatterns: ReadonlyMap<string, readonly RegExp[]> = new Map(
    surfaceTable.map((surface) => [
      surface.id,
      surface.keywords.map(
        // Unicode-aware word boundaries, not \b. \b is defined by ASCII \w
        // transitions, so a keyword starting or ending on an accented letter
        // ("météo", "vidéo", "évite") could NEVER match: there is no \w transition
        // at "é", so \bé matches nothing. Half the product's languages is French.
        //
        // The LEADING boundary excludes letters but not digits: people glue a
        // number onto a unit ("target 12km", "600m ascent"), and a digit-blind
        // boundary would make the unit keyword unmatchable exactly in the messages
        // it exists for. A letter still blocks ("workman" does not fire "km"); the
        // trailing boundary keeps digits so "km2" stays a non-match.
        (keyword) =>
          new RegExp(
            `(?<![\\p{L}_])${keyword.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}_])`,
            "iu",
          ),
      ),
    ]),
  );

  /**
   * scoreSurface counts how many of a surface's keywords appear in the message.
   * Whole-word matching, so "route" does not fire on "router" and, more to the
   * point, a short keyword cannot match inside an unrelated longer word.
   */
  const scoreSurface = (surface: RouterSurface, message: string): number => {
    let score = 0;
    for (const pattern of surfacePatterns.get(surface.id) ?? []) {
      if (pattern.test(message)) {
        score += 1;
      }
    }

    return score;
  };

  /**
   * selectSurfaces chooses the surfaces a turn's manifest is built from.
   *
   * The order is load-bearing. Hard state locks come FIRST but they SEED the
   * selection rather than settling it: what the user is in the middle of ranks
   * above what they just typed, yet it never silences it. Intent (the skill
   * procedure, then keywords) fills the room that remains. Stickiness comes last
   * and is the difference between routing paying for itself and costing more than
   * it saves: every surface change invalidates the provider's cached prompt
   * prefix, so a router that flips freely is worse than no router at all.
   *
   * A lock that RETURNED outright would hand a run a read-only manifest for a
   * mutation task: someone mid-segment-edit who asks for route suggestions
   * ("target 12km, 600m ascent, favorise hillshade") would route to core and
   * routing before the keyword table, which scores that message for discovery and
   * terrain, is ever consulted, and the model would be told by its procedure to call
   * suggest tools whose schemas it was never shown.
   *
   * It is a pure function of its inputs (no clock, no network, no model), so it
   * is cheap enough to run per turn and can be reasoned about from its tests.
   */
  const selectSurfaces = (
    message: string,
    state: RouterState = {},
    previous: readonly string[] = [],
  ): RouterDecision => {
    const core = alwaysOn();
    const known = new Set(surfaceTable.map((surface) => surface.id));

    // One fold, both matchers. See foldApostrophes.
    const folded = foldApostrophes(message);

    const locked = surfaceLocks
      .filter((lock) => lockHolds(lock, state))
      .map((lock) => lock.surface)
      .filter((id) => known.has(id) && !core.includes(id))
      .slice(0, MAX_TASK_SURFACES);

    // A matched skill routes its PROCEDURE: retrieval (on the gateway, from the same
    // authored intents) hands the model a card instructing these surfaces' tools, and a
    // manifest that excluded any of them would teach a capability the run does not
    // have. "génère des itinéraires … dénivelé …" is the shape: the keyword table hears
    // only "dénivelé" (terrain) while the card instructs the suggest pipeline, so keywords
    // alone would hand a mutation task a read-only manifest.
    const skillDriven = matchSkillRoutes(folded).filter(
      (id) => known.has(id) && !core.includes(id),
    );

    const scored = surfaceTable
      .filter((surface) => !surface.always && surface.keywords.length > 0)
      .map((surface) => ({ id: surface.id, score: scoreSurface(surface, folded) }))
      .filter((entry) => entry.score > 0)
      .sort((a, b) => b.score - a.score || compareIds(a.id, b.id));

    const keywordMatched = scored.slice(0, MAX_TASK_SURFACES).map((entry) => entry.id);

    // The lock leads, the procedure's surfaces follow, and keyword matches fill
    // whatever room remains. A keyword surface the skill does not span is still
    // signal ("… et montre la météo" alongside a suggestion ask keeps terrain)
    // but never at the cost of evicting a surface the card is about to instruct,
    // nor of the session the user is demonstrably inside.
    const matched: string[] = [];
    for (const id of [...locked, ...skillDriven, ...keywordMatched]) {
      if (matched.length >= MAX_CARRIED_SURFACES) {
        break;
      }
      if (!matched.includes(id)) {
        matched.push(id);
      }
    }

    // Keep the previous selection unless the message asks for something it does
    // not cover. Re-affirming what is already loaded costs nothing; swapping it
    // costs a full prompt-cache miss.
    let carried = previous.filter((id) => known.has(id) && !core.includes(id));

    // A legitimate previous selection is never wider than core plus
    // MAX_CARRIED_SURFACES, because every decision below unions into a set bounded
    // by it. Anything wider is the wide fallback echoed back, and wide must not
    // stick: carried forward, one vague message would pin the thread's manifest wide
    // for its whole life, because the wide set overlaps almost any match and the
    // sticky test below would never let go. Ignoring it means the next understood
    // message routes fresh, and the next vague one simply goes wide again.
    if (carried.length > MAX_CARRIED_SURFACES) {
      carried = [];
    }

    if (matched.length === 0) {
      if (carried.length > 0) {
        return { reason: "sticky", surfaces: [...core, ...carried] };
      }

      // Nothing matched and nothing is carried, so the router has no idea what this
      // turn is about. Returning core alone is the one answer that is certainly
      // wrong: it is not a narrower guess, it is a manifest with nothing in it that
      // could answer, and the run fails having never seen the tool it needed.
      //
      // Width is the safe direction for ignorance. It costs tokens on a minority of
      // turns and makes the decision harder for the model; core-only makes the
      // decision impossible. The alternative instrument, a classifier, is narrow AND
      // can be wrong, which is this failure with more confidence behind it.
      return {
        reason: "wide",
        surfaces: wideFallbackSurfaces(),
      };
    }

    // Sticky only when the message asks for nothing NEW. An "any overlap" test would
    // discard explicit intent: "export a video" matches sharing (carried) plus video
    // (not carried), and the overlap on sharing would return the carried set without
    // the video tools the user asked for by name. What the message asks for beats the
    // cache, and anything the carried set does not cover routes as intent.
    if (carried.length > 0 && matched.every((id) => carried.includes(id))) {
      return { reason: "sticky", surfaces: [...core, ...carried] };
    }

    // A lock that contributed names the decision, because it is the strongest of
    // the three signals even when intent widened what it seeded.
    let reason: RouterDecision["reason"] = "intent";
    if (locked.length > 0) {
      reason = "lock";
    } else if (skillDriven.length > 0) {
      reason = "skill";
    }

    return { reason, surfaces: [...core, ...matched] };
  };

  /**
   * surfaceTools resolves a surface set to the tool names it permits, for
   * {@link ToolBus.manifest}. An unknown surface id contributes nothing rather
   * than throwing: routing is advisory, and a stale id should narrow the manifest,
   * never break a run.
   */
  const surfaceTools = (surfaces: readonly string[]): ReadonlySet<string> => {
    const wanted = new Set(surfaces);
    const tools = new Set<string>();
    for (const surface of surfaceTable) {
      if (!wanted.has(surface.id)) {
        continue;
      }

      for (const member of surface.members) {
        tools.add(member);
      }
    }

    return tools;
  };

  /**
   * recoveryFor returns what to do about a specific failure of a specific tool, or
   * undefined when the playbook has nothing for that pair.
   *
   * It is a lookup rather than prompt text on purpose. Stated in the system prompt,
   * every tool's every failure mode is paid for on every turn of every run, including
   * the overwhelming majority where nothing fails. Attached to the failing result it
   * costs nothing until it fires, and it arrives at the one moment it is actionable.
   */
  const recoveryFor = (tool: string, code: string | undefined): string | undefined => {
    if (!code) {
      return undefined;
    }

    return playbook.find((entry) => entry.id === tool)?.recovery.find((item) => item.code === code)
      ?.do;
  };

  return { recoveryFor, selectSurfaces, surfaceTools };
};
