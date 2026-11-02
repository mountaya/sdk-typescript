import type { Mountaya } from "@mountaya/client";

/**
 * DataOperationStubs is the set of Data-API operations a test may stand in for: every key is
 * a name `@mountaya/client` publishes, and every value is a function.
 *
 * The published operations are generic over the field selection (`<S>(input, options?) =>
 * Promise<DataResult<R, S>>`), and no `vi.fn` is assignable to a generic signature: an
 * un-annotated one only slips through on `any`. So the check kept here is the one that
 * catches something: the NAME. An operation renamed or dropped from the contract fails to
 * compile at every stub site, which is exactly the drift a module mock could not see. The
 * argument and result shapes are pinned per test instead, by typing the `vi.fn` against the
 * published input and result types, as `zones.test.ts` does.
 */
type DataOperationStubs = Partial<Record<keyof Mountaya["data"], (...args: never[]) => unknown>>;

/**
 * dataClientStub builds the Data-API half of a `Mountaya` for a test that drives a tool
 * through one or two operations.
 *
 * The tools call `client.data.<operation>(input, options)` (the generated operation), so a
 * test stubs the operation on the client it already hands to the bus, rather than mocking a
 * module. A module mock intercepts by NAME, which means it goes on passing after whatever it
 * named is renamed or gone: the tool underneath issues a real request, and the only signal is
 * a timeout in whichever suite ran it. Stubbing the client cannot fail that way, because the
 * object the tool reaches is the object the test built.
 *
 * `admin`, `studio`, `tiles` and `transport` are absent because a Data-API tool touches none
 * of them; a test that needs those builds its own.
 */
export const dataClientStub = (data: DataOperationStubs): Mountaya => ({ data }) as Mountaya;
