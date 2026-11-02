/**
 * defineRegistry pins, at compile time, every registry key to the `name` of the tool it
 * points at: the parameter type requires each value `T[K]` to carry its own `name` as the key
 * `K`, so a key that drifts from its tool's name (a typo in either place) is a type error at
 * the literal rather than a drift a runtime invariant suite has to catch. It returns the
 * argument unchanged with its exact key-to-tool literal types intact (a derived input map
 * still reads the per-tool input shapes the value carries), so it is a pure compile-time guard
 * with no runtime effect.
 *
 * The constraint is the structural `{ name: string }` rather than `Tool<TCtx>`, and that is a
 * consequence of what a tool IS rather than a loosening. `Tool` is generic over its execution
 * context, and the context appears in `handler`'s parameter position, so `Tool<AppContext>`
 * is not assignable to `Tool<unknown>` under contravariance, and any context-bearing
 * constraint would force every caller to spell `TCtx` explicitly and lose the key-literal
 * inference this function exists to preserve. Nothing here reads a tool beyond its name, so
 * asking for more than a name would buy nothing and cost the inference.
 *
 * It lives in its own module, importing nothing, because more than one registry needs it and
 * a registry module already imports every tool module: defining it beside either one would
 * close a dependency cycle.
 */
export const defineRegistry = <T extends Record<string, { name: string }>>(
  registry: {
    [K in keyof T]: T[K] & { name: K };
  },
): T => registry;
