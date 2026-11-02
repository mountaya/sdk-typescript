import * as z from "zod";

/**
 * toolNoDataSchema is the `output` of a verb that answers no data.
 *
 * Its data type is `undefined`, so the answer is a summary and nothing to read: a handler
 * returns `{ ok: true, summary }`, and a reader that reaches for `data` is told there is none.
 * One shared schema, because "no data" is a single statement. A contract that spells its own
 * says nothing more, and a second spelling is a place for the two to drift apart.
 *
 * It is not the same as leaving `output` out. A contract with no `output` has not said what its
 * tool answers, and its data is `unknown`. This one has said, and the answer is nothing.
 *
 * Declared in a module of its own that imports nothing of the package: a contract whose one
 * need of the bus is this schema reads it here, and brings none of the shared inputs into the
 * entry of an engine that reads the contract.
 */
export const toolNoDataSchema = z.undefined();
