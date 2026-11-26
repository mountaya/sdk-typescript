/**
 * The admin unit's operations, bound to the transport of a client the core built.
 *
 * The contract ships the client as two units, the core and the admin unit, and an application that
 * draws a map, edits an itinerary or reads the Data API links the core alone. A language with
 * extension members declares the admin namespace on the core's client from inside the unit;
 * TypeScript has none, so the unit publishes {@link MountayaAdmin}, built over a client, and the
 * core's `Mountaya` holds no admin member of its own. What it reaches of the core is its
 * transport, the one object both entries' clients publish, so it serves a client of either.
 *
 * The table it holds is the `admin` half of the generated `bind`, built once per transport and
 * held while the transport lives: a server that writes `new MountayaAdmin(mountaya)` in every
 * handler builds the table once, and every instance over one transport holds the same namespaces.
 */

import type { MountayaTransport } from "../../core/rules/transport.js";
import { bind } from "../../rest/operations.gen.js";

/** The admin half of the generated table: the organization's operations, by resource. */
type AdminOperations = ReturnType<typeof bind>["admin"];

/** The admin half of the generated table, bound to each transport it has been asked for. */
const bound = new WeakMap<MountayaTransport, AdminOperations>();

/** adminOperationsOf answers the admin half bound to `transport`, built at the first ask. */
const adminOperationsOf = (transport: MountayaTransport): AdminOperations => {
  const held = bound.get(transport);
  if (held !== undefined) {
    return held;
  }

  // One bind call, kept whole: the table is one object literal per surface, so asking it for its
  // admin half builds the other two as well, once per transport.
  const table = bind(transport).admin;
  bound.set(transport, table);

  return table;
};

/**
 * MountayaAdmin is the Map Studio API's organization half for a client: its billing, its
 * organizations, its webhook endpoints, the acting user's memberships and preferences, its keys,
 * invitations and members, and minting a session token. Each method resolves to the response
 * envelope, with the payload at `data`, and calls through the client's own transport, under its
 * credential, retries and error classes.
 *
 * Constructing one is cheap: the operations are bound once per transport, so two instances over
 * one client hold the same namespaces.
 *
 * @example
 * ```ts
 * import { Mountaya } from "@mountaya/client";
 * import { MountayaAdmin } from "@mountaya/client/admin";
 *
 * const secretKey = process.env.MOUNTAYA_SECRET_KEY;
 * if (secretKey === undefined) {
 *   throw new Error("MOUNTAYA_SECRET_KEY is not set.");
 * }
 *
 * const server = new Mountaya({ credential: { secretKey } });
 * const { data: session } = await new MountayaAdmin(server).sessions.postSession({
 *   body: { publishable_key: "pk_…" },
 * });
 * ```
 */
export class MountayaAdmin {
  /** The organization's billing: its subscription, its payment methods, its details and invoices. */
  readonly billing: AdminOperations["billing"];
  /** The organization's invitations. */
  readonly invitations: AdminOperations["invitations"];
  /** The organization's publishable keys. */
  readonly keys: AdminOperations["keys"];
  /** The organization's members. */
  readonly members: AdminOperations["members"];
  /** The organizations themselves: their details, settings, usage and AI provider configuration. */
  readonly organizations: AdminOperations["organizations"];
  /** Minting a session token for a publishable key. */
  readonly sessions: AdminOperations["sessions"];
  /** The acting user's own memberships, invitations and preferences. */
  readonly users: AdminOperations["users"];
  /** The organization's webhook endpoints, the events it was sent and their deliveries. */
  readonly webhooks: AdminOperations["webhooks"];

  /**
   * Binds the admin unit's operations to the transport of `mountaya`.
   *
   * @param mountaya The client whose transport the operations call through: a `Mountaya` of
   *   `@mountaya/client` or of `@mountaya/client/browser`.
   */
  constructor(mountaya: { readonly transport: MountayaTransport }) {
    const operations = adminOperationsOf(mountaya.transport);

    this.billing = operations.billing;
    this.invitations = operations.invitations;
    this.keys = operations.keys;
    this.members = operations.members;
    this.organizations = operations.organizations;
    this.sessions = operations.sessions;
    this.users = operations.users;
    this.webhooks = operations.webhooks;
  }
}
