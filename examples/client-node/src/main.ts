import { isMountayaApiError, Mountaya } from "@mountaya/client";
import { MountayaAdmin } from "@mountaya/client/admin";

const publishableKey = process.env.MOUNTAYA_PUBLISHABLE_KEY;
const secretKey = process.env.MOUNTAYA_SECRET_KEY;
if (publishableKey === undefined || secretKey === undefined) {
  throw new Error("Set MOUNTAYA_PUBLISHABLE_KEY (pk_…) and MOUNTAYA_SECRET_KEY (sk_…).");
}

try {
  // A server holds the secret key, and mints with it the session token the Data API requires
  // beside the publishable key on every request. The token lives minutes, not days. Minting is
  // the admin unit's, which the server imports beside the client.
  const server = new Mountaya({ credential: { secretKey } });
  const { data: session } = await new MountayaAdmin(server).sessions.postSession({
    body: { publishable_key: publishableKey },
  });

  const mountaya = new Mountaya({ credential: { publishableKey, sessionToken: session.token } });

  // Map Studio API. The most recently updated itineraries first, and `updated_at` is a Date:
  // nothing here parses a string.
  const { data: itineraries } = await mountaya.studio.itineraries.getItineraries({
    query: { limit: 5, sort: "-updated_at" },
  });

  for (const itinerary of itineraries) {
    console.log(`${itinerary.name}, updated ${itinerary.updated_at.toISOString()}`);
  }

  // Data API. `select` asks for two fields instead of the default full selection, which is
  // the difference between a summary and every coordinate's elevation.
  const { routes } = await mountaya.data.directions(
    {
      activity: "HIKING_AND_TRAIL",
      waypoints: [
        [6.8652, 45.9237],
        [6.9106, 45.901],
      ],
    },
    { select: { routes: { distance: true, duration: true } } },
  );

  // The API answers in meters and seconds, and the program prints them as they arrive.
  for (const route of routes) {
    console.log(`${Math.round(route.distance)} m in ${Math.round(route.duration)} s`);
  }
} catch (error) {
  // The platform reported it, so it carries a status and the envelope's own messages. Read by
  // the name its class declares, so an error from a second copy of the package classifies too.
  if (isMountayaApiError(error)) {
    console.error(`${error.status} ${error.code ?? ""}`.trim());
    for (const entry of error.errors) {
      console.error(`  ${entry.path?.join(".") ?? "-"}: ${entry.message}`);
    }
    process.exitCode = 1;
  } else {
    throw error;
  }
}
