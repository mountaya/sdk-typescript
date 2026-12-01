import { expect, test } from "vite-plus/test";

import { holds, type Same } from "../../../test/typeProbes.js";
import { type PublishableKeySeam, type StudioPublishableKey, truncateKey } from "./keys.js";

/**
 * The seam is a type, so what is worth holding is held of the type. Its absent answer is
 * expressible without lying: a host that is still loading, or that may not look, says the same
 * empty thing a keyless organization does, and the wizard cannot tell them apart because there
 * is nothing in the seam to tell them apart with.
 */
test("every way of having no key to offer is the same empty answer", () => {
  // No member says why the list is empty, and the list is the only required one: every other
  // is somewhere the host sends a publisher.
  expect(
    holds<
      Same<
        keyof PublishableKeySeam,
        "allowedDomainsHref" | "createKeyHref" | "keys" | "sessionTokenHref"
      >
    >(true),
  ).toBe(true);
  expect(holds<{ keys: readonly [] } extends PublishableKeySeam ? true : false>(true)).toBe(true);
  expect(holds<Record<never, never> extends PublishableKeySeam ? true : false>(false)).toBe(false);
});

test("a key the seam offers is the snippet value and the name it is picked by, and no more", () => {
  // Two strings and not the key record: a scope or a revocation stamp here would put key
  // management in the published contract.
  expect(holds<Same<StudioPublishableKey, { key: string; name: string }>>(true)).toBe(true);
  expect(holds<Same<keyof StudioPublishableKey, "key" | "name">>(true)).toBe(true);
  expect(holds<Same<PublishableKeySeam["keys"], readonly StudioPublishableKey[]>>(true)).toBe(true);
});

test("truncateKey keeps the environment prefix and enough tail to tell two keys apart", () => {
  // The head is the prefix that says what kind of key it is; the tail is what distinguishes
  // two keys at a glance, which is the case the abbreviation exists for.
  expect(truncateKey("pk_live_abcdefghijklmnop")).toBe("pk_live…mnop");
  expect(truncateKey("pk_live_abcdefghijklQRST")).toBe("pk_live…QRST");
});

test("a key too short to abbreviate is returned unchanged", () => {
  // Head plus tail plus the ellipsis would be longer than the value itself, so abbreviating
  // would invent characters rather than save any.
  expect(truncateKey("pk_live_x")).toBe("pk_live_x");
  expect(truncateKey("")).toBe("");
});

test("the abbreviation starts at the first length it shortens", () => {
  // Seven of head, four of tail and the ellipsis are twelve characters: a key of twelve would
  // read no shorter, and one of thirteen does.
  expect(truncateKey("pk_live_abcd")).toBe("pk_live_abcd");
  expect(truncateKey("pk_live_abcde")).toBe("pk_live…bcde");
});
