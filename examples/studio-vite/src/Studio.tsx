import { useState } from "react";

import { useSessionToken } from "@mountaya/client-react";
import { Mountaya } from "@mountaya/client/browser";
import { frElementsStrings } from "@mountaya/elements/i18n/fr";
import { MountayaStudio, MountayaStudioHost, type StudioI18nConfig } from "@mountaya/studio-react";
import { frStudioStrings } from "@mountaya/studio/strings/fr";

const PUBLISHABLE_KEY = "pk_…";

// English is built in, and every other language is an entry of its own, so a page that reads in
// English loads no French. This page reads in French: it imports the studio's words and the map
// chrome's, and hands both over once, at module scope, where their identity holds.
const french: StudioI18nConfig = {
  language: "fr",
  studioTranslations: { fr: frStudioStrings },
  translations: { fr: frElementsStrings },
};

// Every request the studio makes, its writes, its map and its search, routing and elevation
// profile, takes a session token beside the key, minted for the studio's own surface. Minting one
// needs the secret key, so your server does it: this endpoint calls `POST /v1/sessions` with
// `{ publishable_key, surface: "studio-embedded", user_id }` and returns the
// `{ token, expires_at, user_id }` it receives. The studio refuses a token minted for any other
// surface, and what it draws and asks under this one is never counted toward your organization's
// limits. `user_id` is the member your own sign-in vouches for, read from your server's session
// and never from the request: every write the studio makes acts as the user the token names, and
// no header names one. The hook refreshes the token before it expires. An answer that is not a
// success rejects, so the hook reports it and asks again, where a body read as it came would be a
// session with no token in it.
const mintSession = async () => {
  const response = await fetch("/api/mountaya-session");
  if (!response.ok) {
    throw new Error(`The session endpoint answered ${response.status}.`);
  }

  return response.json();
};

// The key is stated once, here, and the client is built once over `session`: the studio renders
// once the first token lands, and each refresh reaches the next request and the next tile with
// nothing rebuilt. The map derives its own tile transform from this client (the
// credential, the tile origin allowed to receive it, and the language its labels are rendered
// in), so the French chrome below arrives over French tile labels.
export const Studio = () => {
  const { session } = useSessionToken({ mint: mintSession });
  const [mountaya] = useState(
    () =>
      new Mountaya({
        credential: { publishableKey: PUBLISHABLE_KEY, sessionToken: session },
      }),
  );

  return (
    <MountayaStudioHost client={mountaya} i18n={french}>
      <MountayaStudio />
    </MountayaStudioHost>
  );
};
