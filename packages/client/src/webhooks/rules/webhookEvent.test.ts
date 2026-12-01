import { describe, expect, it } from "vite-plus/test";

import type * as Admin from "../../admin/index.js";
import type * as Root from "../../index.js";
import type { components } from "../../rest/schema.gen.js";
import type { WebhookEvent } from "./webhookEvent.js";
import type { WebhookEventsByType } from "./webhookEvents.gen.js";

/**
 * `WebhookEvent` ties each event's `type` to the object its `data` carries, which the contract's
 * envelope alone does not: there, `type` is any public type and `data.object` any kind of object,
 * so a receiver reads `role` off a zone without the compiler noticing. These probes hold the tie
 * in both directions, and hold the union to the envelope it narrows.
 */

/** Refuses anything but `false`, so a probe that stopped being false fails to compile. */
const refuted = <T extends false>(_probe: T): void => {};

/** Requires `true`, so a positive control cannot go vacuous. */
const held = <T extends true>(_probe: T): void => {};

/** Whether two types are each assignable to the other. */
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;

type Schemas = components["schemas"];

describe("WebhookEvent", () => {
  it("names one event for every public type, and no type the contract does not declare", () => {
    held<Same<keyof WebhookEventsByType, Schemas["WebhookEventType"]>>(true);
    held<Same<WebhookEvent["type"], Schemas["WebhookEventType"]>>(true);
  });

  it("narrows data to what the type carries when the type is compared", () => {
    const roleOf = (event: WebhookEvent): string | undefined =>
      event.type === "organization.member.updated" ? event.data.object.role : undefined;

    held<
      Same<
        WebhookEvent<"organization.member.updated">["data"]["object"],
        Schemas["OrganizationMemberEventObject"]
      >
    >(true);
    held<Same<WebhookEvent<"zone.updated">["data"]["object"], Schemas["ZoneEventObject"]>>(true);
    // The tie holds the other way: an event of one type carries no other type's object.
    refuted<
      Schemas["ZoneEventObject"] extends WebhookEvent<"organization.member.updated">["data"]["object"]
        ? true
        : false
    >(false);

    expect(roleOf).toBeTypeOf("function");
  });

  it("types previous attributes as the fields the change can move, absent where it moves none", () => {
    type MemberPrevious = NonNullable<
      WebhookEvent<"organization.member.updated">["data"]["previous_attributes"]
    >;
    type ZonePrevious = NonNullable<WebhookEvent<"zone.updated">["data"]["previous_attributes"]>;

    held<Same<MemberPrevious["role"], Schemas["OrganizationRole"] | undefined>>(true);
    held<Same<keyof MemberPrevious, "role">>(true);
    // An instant the object holds is a `Date` among its previous attributes too, as it is decoded.
    held<Same<ZonePrevious["start_at"], Date | null | undefined>>(true);
    held<Same<WebhookEvent<"collection.created">["data"]["previous_attributes"], undefined>>(true);
  });

  it("is the contract's envelope, narrowed", () => {
    held<WebhookEvent extends Schemas["WebhookEvent"] ? true : false>(true);
    // The envelope is wider: its `type` is not tied to its `data`.
    refuted<Schemas["WebhookEvent"] extends WebhookEvent ? true : false>(false);
  });

  it("is the type the admin unit publishes under the name, in place of the envelope", () => {
    held<Same<Admin.WebhookEvent, WebhookEvent>>(true);
    // The whole document of the default entry keeps the contract's envelope.
    held<Same<Root.RestSchema.components["schemas"]["WebhookEvent"], Schemas["WebhookEvent"]>>(
      true,
    );
  });
});
