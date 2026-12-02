// How Plex Wrapped identifies itself to plex.tv. Shared by the server and the browser:
// the browser creates the login PIN and the server checks it, so both must present
// the same client identifier.

import { APP_VERSION } from "@/version";

export const PLEX_PRODUCT = "Plex Wrapped";

export const plexClientHeaders = (clientId: string): Record<string, string> => ({
  Accept: "application/json",
  "X-Plex-Product": PLEX_PRODUCT,
  "X-Plex-Version": APP_VERSION,
  "X-Plex-Client-Identifier": clientId,
  "X-Plex-Platform": "Web",
  "X-Plex-Device-Name": PLEX_PRODUCT,
});
