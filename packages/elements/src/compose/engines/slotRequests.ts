/**
 * Which request owns each slot of a map, what each slot asks for, and which requests a call that
 * can still be withdrawn took a slot from.
 *
 * A slot's content arrives some time after it is asked for (a specification fetched by id, an
 * overlay found in a manifest still being read, a style still loading), and a later request or a
 * clear may be made meanwhile, or the call that made the request withdrawn by its signal. This
 * engine holds the requests and answers whether one still owns its slot, so a load that lands
 * late draws nothing and a withdrawn call gives the slot back to the request it took it from. It
 * draws nothing and names no renderer: the map draws what a request that owns its slot holds.
 */

/**
 * PendingMount is a mount waiting for the style to take its layers: the request it was made
 * under, and what its slot asked for before it.
 */
export interface PendingMount<Content> {
  /**
   * What the slot asked for before the mount, and asks for again once a later request supersedes
   * the mount, until that request draws. Undefined where the slot asked for nothing.
   */
  readonly displaced: Content | undefined;
  /**
   * Ends the wait on the style the mount has open, and undefined while it has none. A mount
   * withdrawn from its slot resumes through it at once, with the style still to load, and finds
   * its request lost. Written by each wait as it begins, so a mount given its slot back waits
   * again under a new one.
   */
  endWait: (() => void) | undefined;
  /** The token of the request the mount was made under. */
  readonly token: number;
}

/** SlotClaim is one request for a slot, as the mount made under it reads it. */
export interface SlotClaim<Content> {
  /**
   * What the slot asked for before the request, the content of a mount still waiting included.
   * The mount reports the change from here, so a slot restating what it asks for reports none.
   */
  readonly before: Content | undefined;
  /** The request's token, which no other request shares. */
  readonly token: number;
}

/**
 * SupersededRequest is the request a call carrying a signal took its slot from, kept for as long
 * as that call can still be withdrawn and give the slot back.
 */
interface SupersededRequest<Content> {
  /** Resolves once the call that superseded the request has drawn, been withdrawn or ended. */
  readonly settled: Promise<void>;
  /** Settles {@link settled}. */
  readonly settle: () => void;
  /** The slot the request was made for. */
  readonly slot: string;
  /** The token of the request superseded. */
  readonly token: number;
  /** The mount the request had waiting on the style, with what it asked for, when it had one. */
  readonly waiting:
    | { readonly desired: Content; readonly mount: PendingMount<Content> }
    | undefined;
}

/**
 * SlotRequestEngine holds the requests made of a map's slots.
 *
 * @typeParam Content What a slot asks for: the map's own entry, a tile specification or a
 *   collection it builds.
 */
export class SlotRequestEngine<Content> {
  /**
   * The DESIRED content, which survives a style reload.
   *
   * `setStyle` destroys every source and layer on the map; it does not destroy the caller's
   * intent, so intent is kept here, apart from what the map has drawn, and replayed.
   */
  private readonly desired = new Map<string, Content>();

  /**
   * The latest request for each slot, by a token no other request shares.
   *
   * A slot's content arrives some time after it is asked for: a specification fetched by id, an
   * overlay found in a manifest still being read, a style still loading. A load that lands after
   * a later request for its slot, or after the slot was cleared, is stale, and drawn it would undo
   * that later request: `setItinerary("A")` then `setItinerary("B")` drawing A when A answers
   * last, or a clear coming undone as the load behind it lands. So a load draws only while its
   * token is still the slot's. A clear removes the slot's entry, which no load holds.
   */
  private readonly slotRequests = new Map<string, number>();

  /** The last token {@link take} handed out. Tokens only grow, so none is ever reused. */
  private slotRequestCount = 0;

  /**
   * The mounts waiting for the style to take their layers, by slot, until their content is live.
   *
   * A mount records what its slot asks for as it begins, so a base-map switch that lands while it
   * waits draws it. The switch draws as soon as the new style loads, before the waiting mount
   * resumes, so a mount a later request or a clear supersedes gives its slot back at once
   * ({@link take}, the map's clear), or the switch would draw it anyway. A mount the switch
   * has drawn is live, and leaves this map as the replay draws it.
   */
  private readonly pendingMounts = new Map<string, PendingMount<Content>>();

  /**
   * The requests a call carrying a signal superseded, by their token, while that call can still
   * be withdrawn.
   *
   * A request found here has not lost its slot for good. It waits for the call that superseded
   * it ({@link regains}), which gives the slot back as its signal aborts and ends the wait
   * either way as it settles.
   */
  private readonly supersededRequests = new Map<number, SupersededRequest<Content>>();

  /**
   * @param onChange Told what a slot asked for before a change the engine makes itself, and what
   *   it asks for after: a request that supersedes a mount still waiting, and a call given back.
   */
  constructor(
    private readonly onChange: (before: Content | undefined, after: Content | undefined) => void,
  ) {}

  /** What a slot asks for, and undefined for a slot that asks for nothing. */
  asked(slot: string): Content | undefined {
    return this.desired.get(slot);
  }

  /** Whether a slot asks for anything. */
  isAsked(slot: string): boolean {
    return this.desired.has(slot);
  }

  /** Records what a slot asks for, ahead of its drawing. */
  ask(slot: string, content: Content): void {
    this.desired.set(slot, content);
  }

  /** Forgets what a slot asks for, as it is cleared. */
  forget(slot: string): void {
    this.desired.delete(slot);
  }

  /** Every slot that asks for something, in the order first asked. */
  askedSlots(): IterableIterator<string> {
    return this.desired.keys();
  }

  /** What every slot asks for, in the order first asked. */
  askedContent(): IterableIterator<Content> {
    return this.desired.values();
  }

  /** Every slot that asks for something, with what it asks for, in the order first asked. */
  entries(): IterableIterator<[string, Content]> {
    return this.desired.entries();
  }

  /** Every slot a request is still out for, its content in hand or not. */
  requestedSlots(): IterableIterator<string> {
    return this.slotRequests.keys();
  }

  /** The token of the latest request for a slot, and undefined for a slot no request holds. */
  tokenOf(slot: string): number | undefined {
    return this.slotRequests.get(slot);
  }

  /** Ends the latest request for a slot, as the slot is cleared for good. */
  release(slot: string): void {
    this.slotRequests.delete(slot);
  }

  /** Whether a request lost its slot to a call that can still give it back. */
  waitsToRegain(token: number): boolean {
    return this.supersededRequests.has(token);
  }

  /** The mount waiting for the style to take a slot's layers, when one is. */
  pending(slot: string): PendingMount<Content> | undefined {
    return this.pendingMounts.get(slot);
  }

  /**
   * beginMount records a mount made under a request: the slot asks for `content` from here, and
   * the mount waits for the style with what the slot asked for before it held as displaced.
   */
  beginMount(slot: string, token: number, content: Content): PendingMount<Content> {
    const pending: PendingMount<Content> = {
      displaced: this.desired.get(slot),
      endWait: undefined,
      token,
    };
    this.pendingMounts.set(slot, pending);
    this.desired.set(slot, content);

    return pending;
  }

  /** endMount records that a slot's mount is drawn, or has nothing left to wait for. */
  endMount(slot: string): void {
    this.pendingMounts.delete(slot);
  }

  /**
   * abandon ends every request and forgets every mount still waiting, as the map is destroyed:
   * each call finds its request superseded as it resumes.
   */
  abandon(): void {
    this.slotRequests.clear();
    this.pendingMounts.clear();
  }

  /**
   * settleSuperseded ends the wait of every request a call took its slot from, as the map is
   * destroyed: none of them has a slot left to be given back.
   */
  settleSuperseded(): void {
    const superseded = [...this.supersededRequests.values()];
    this.supersededRequests.clear();
    for (const request of superseded) {
      request.settle();
    }
  }

  /**
   * take records a new request for a slot, superseding any in flight, and reports nothing:
   * the change is its caller's to report. A mount still waiting to draw into the slot is
   * superseded with the rest, and the slot asks again for what it asked for before that mount
   * ({@link pendingMounts}).
   *
   * A request no signal withdraws takes the slot for good, so the requests still waiting for a
   * call to give it back stop waiting ({@link endSupersessions}).
   *
   * @param slot The slot asked for.
   * @param withdrawable Whether the request can still be withdrawn and give the slot back: a
   *   call carrying a signal, whose caller has recorded the request it supersedes
   *   ({@link supersede}).
   * @returns The request, with what the slot asked for before it.
   */
  take(slot: string, withdrawable = false): SlotClaim<Content> {
    const before = this.desired.get(slot);
    this.withdrawMount(slot);
    if (!withdrawable) {
      this.endSupersessions(slot);
    }
    this.slotRequestCount += 1;
    this.slotRequests.set(slot, this.slotRequestCount);

    return { before, token: this.slotRequestCount };
  }
  /**
   * claim is {@link take} for a request whose content is still to be loaded. The slot
   * giving up a mount that waited is then a change of its own, reported here, and the mount made
   * as the load answers reports the next.
   *
   * @param slot The slot asked for.
   * @param withdrawable Whether the request can still be withdrawn, as {@link take} reads it.
   * @returns The request, with what the slot asks for from the claim on.
   */
  claim(slot: string, withdrawable = false): SlotClaim<Content> {
    const { before, token } = this.take(slot, withdrawable);
    const after = this.desired.get(slot);
    this.onChange(before, after);

    return { before: after, token };
  }
  /**
   * withdrawMount gives a slot back from the mount still waiting to draw into it, when one
   * is: the slot asks again for what it asked for before the mount, or for nothing. The change
   * is its caller's to report.
   *
   * The mount's wait on the style ends here, so the call behind it is answered as it is
   * withdrawn and never as late as a style that may not load.
   */
  withdrawMount(slot: string): void {
    const pending = this.pendingMounts.get(slot);
    if (pending === undefined) {
      return;
    }

    this.pendingMounts.delete(slot);
    if (pending.displaced === undefined) {
      this.desired.delete(slot);
    } else {
      this.desired.set(slot, pending.displaced);
    }

    pending.endWait?.();
  }
  /**
   * supersede records the request a slot holds as a call carrying a signal is about to claim the
   * slot, so the call can give it back ({@link giveBack}).
   *
   * @returns The request the call supersedes, or undefined for a slot no request holds.
   */
  supersede(slot: string): SupersededRequest<Content> | undefined {
    const token = this.slotRequests.get(slot);
    if (token === undefined) {
      return undefined;
    }

    const mount = this.pendingMounts.get(slot);
    const desired = this.desired.get(slot);
    let settle = (): void => {};
    const settled = new Promise<void>((resolve) => {
      settle = resolve;
    });
    const superseded: SupersededRequest<Content> = {
      settle,
      settled,
      slot,
      token,
      waiting: mount === undefined || desired === undefined ? undefined : { desired, mount },
    };
    this.supersededRequests.set(token, superseded);

    return superseded;
  }
  /**
   * giveBack withdraws a call whose signal aborted before it drew. The slot is as it was
   * before the call: it asks again for what it asked for then, and the request the call
   * superseded is the slot's latest again, its waiting mount included, so it draws as it
   * resumes.
   *
   * A call a later request superseded has no slot to give back. It stops waiting for that
   * request, and rejects as it resumes.
   *
   * @param slot The slot the call claimed.
   * @param token The call's own request.
   * @param superseded The request the call took the slot from, when the slot had one.
   */
  giveBack(slot: string, token: number, superseded: SupersededRequest<Content> | undefined): void {
    if (!this.owns(slot, token)) {
      this.endSupersession(this.supersededRequests.get(token));

      return;
    }

    const asked = this.desired.get(slot);
    // The call's own mount, when its content is in hand and waits on the style.
    this.withdrawMount(slot);

    // A request withdrawn itself since the call superseded it has left `supersededRequests`,
    // and is given nothing back.
    const regaining =
      superseded !== undefined && this.supersededRequests.get(superseded.token) === superseded
        ? superseded
        : undefined;
    if (regaining === undefined) {
      this.slotRequests.delete(slot);
    } else {
      this.slotRequests.set(slot, regaining.token);
      if (regaining.waiting !== undefined) {
        this.pendingMounts.set(slot, regaining.waiting.mount);
        this.desired.set(slot, regaining.waiting.desired);
      }
    }

    this.onChange(asked, this.desired.get(slot));
    this.endSupersession(superseded);
  }
  /**
   * endSupersession ends the wait of a superseded request, which finds as it resumes whether it
   * has its slot back.
   */
  endSupersession(superseded: SupersededRequest<Content> | undefined): void {
    if (superseded === undefined) {
      return;
    }

    if (this.supersededRequests.get(superseded.token) === superseded) {
      this.supersededRequests.delete(superseded.token);
    }
    superseded.settle();
  }
  /**
   * endSupersessions ends the wait of every request a slot was taken from by a call that could
   * still give it back. The slot is taken for good, by a request no signal withdraws or by a
   * clear, so none of them has it back: each finds its request lost as it resumes, whatever the
   * call that superseded it goes on to do.
   */
  endSupersessions(slot: string): void {
    for (const superseded of [...this.supersededRequests.values()]) {
      if (superseded.slot === slot) {
        this.endSupersession(superseded);
      }
    }
  }
  /**
   * regains resolves whether a request that lost its slot has it back. A request a call
   * carrying a signal superseded waits for that call to draw, be withdrawn or end
   * ({@link supersededRequests}); any other has lost its slot for good.
   */
  async regains(slot: string, token: number): Promise<boolean> {
    let superseded = this.supersededRequests.get(token);
    while (superseded !== undefined) {
      await superseded.settled;
      if (this.owns(slot, token)) {
        return true;
      }

      // Superseded again, by another call that can still be withdrawn, or for good.
      const next = this.supersededRequests.get(token);
      superseded = next === superseded ? undefined : next;
    }

    return this.owns(slot, token);
  }
  /** owns reports whether a request is still the latest for its slot, not superseded. */
  owns(slot: string, token: number): boolean {
    return this.slotRequests.get(slot) === token;
  }
}
