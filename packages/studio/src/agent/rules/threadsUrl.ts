/**
 * The co-pilot's slice of the URL: which conversations are open, and which run each one waits
 * on.
 *
 * Declared beside the engine that reads it rather than beside a React provider, because the
 * seam is what a host answers and {@link AgentThreadsEngine} is what asks: a host that binds the
 * co-pilot to a router of its own, or drives the engine from a surface of its own, names both
 * types without installing a framework binding.
 */

/**
 * AgentThreadMirror is one in-flight conversation as a URL carries it: which thread, and which
 * run it is waiting on.
 */
export interface AgentThreadMirror {
  id: string;
  runId: string | null;
}

/**
 * AgentThreadsUrlSeam is how a host lets the co-pilot survive a reload.
 *
 * Two members and no router, for the reason {@link StudioUrlSeam} gives: a surface that mirrors
 * state would otherwise have to know a route tree, a path and a search schema by name, and none
 * of those are its own. `readOnce` is the init source, read once when the engine is constructed
 * and never subscribed: the seed creates each thread once, and a subscribing read would create
 * it again every time the mirror it just wrote came back. `write` mirrors the current set.
 *
 * A host may hand `readOnce` what its URL spelled, unbounded and unchecked. The engine restores
 * at most `MAX_OPEN_COPILOT_TABS` threads from it, none under a pseudo-tab's id (`SEARCH_TAB_ID`,
 * `WITHHELD_TAB_ID`), and none for a viewer withheld the co-pilot. It skips an entry that is no
 * thread, restores nothing from a `threads` that is no list, and throws on neither.
 *
 * It is a seam of its own rather than a widening of {@link MirroredSearch}, and that is a
 * decision about who the studio is for: the mirrored values there are scalars every studio wants
 * in its URL, where a run id is a Mountaya-shaped fact a licensee may well want nowhere near
 * theirs.
 *
 * Its absence is defined: nothing is restored and nothing is mirrored, so the co-pilot opens on
 * a fresh conversation, which is exactly right for an embed or a render-free test.
 */
export interface AgentThreadsUrlSeam {
  readOnce: () => {
    activeThreadId?: string | undefined;
    threads?: readonly AgentThreadMirror[] | undefined;
  };
  write: (next: { activeThreadId: string | null; threads: readonly AgentThreadMirror[] }) => void;
}
