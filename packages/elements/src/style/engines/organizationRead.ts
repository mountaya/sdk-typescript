import type { Mountaya, Organization } from "@mountaya/client";

/** The origin of an API address, or the address as it stands where it is no URL to parse. */
const apiOrigin = (address: string): string => {
  try {
    return new URL(address).origin;
  } catch {
    return address;
  }
};

/**
 * OrganizationReadEngine reads the organization a publishable key belongs to, once per key and Map
 * Studio API origin for as long as the process lives, and shares the read with every map whose
 * client holds that key and sends to that origin: a staging client never shares an answer with a
 * production one under the same key.
 *
 * A read in flight is waited on rather than sent again, and an answer is kept. A read that fails
 * is kept by nobody, so every load waiting on it fails and the next one asks again; a read that
 * reaches the transport's own time budget fails as any read does. The read is
 * `postOrganizationLookup`, the core's operation, the key in its body and no credential sent.
 */
export class OrganizationReadEngine {
  /** The one engine of the process, which every map reads through. */
  static readonly shared = new OrganizationReadEngine();

  /** The organization each key belongs to at each origin, once its read answered. */
  private readonly answers = new Map<string, Organization>();
  /** The read in flight for each key at each origin. */
  private readonly reads = new Map<string, Promise<Organization>>();

  /**
   * read answers the organization a key belongs to: the one held, the read in flight, or a read
   * sent now.
   *
   * @param client The client the read is sent through.
   * @param publishableKey The key whose organization is read.
   * @returns The organization, or a rejection carrying the read's failure.
   */
  read(
    client: Pick<Mountaya, "studio" | "transport">,
    publishableKey: string,
  ): Promise<Organization> {
    // The origin and the key, a space between: an origin holds no space, so no two pairs meet.
    const held = `${apiOrigin(client.transport.restBaseUrl)} ${publishableKey}`;
    const answered = this.answers.get(held);
    if (answered !== undefined) {
      return Promise.resolve(answered);
    }

    const inFlight = this.reads.get(held);
    if (inFlight !== undefined) {
      return inFlight;
    }

    // A client that cannot send the read fails it as any failure does, rather than throwing at the
    // caller, which reads every outcome off the promise.
    let sent: ReturnType<Mountaya["studio"]["organizations"]["postOrganizationLookup"]>;
    try {
      sent = client.studio.organizations.postOrganizationLookup({
        body: { publishable_key: publishableKey },
      });
    } catch (error) {
      return Promise.reject(error);
    }

    const read = sent
      .then(({ data }) => {
        this.answers.set(held, data);

        return data;
      })
      .finally(() => {
        this.reads.delete(held);
      });
    this.reads.set(held, read);

    return read;
  }
}
