// Plex sign-in helpers. The browser creates the login PIN on plex.tv, so Plex sees the
// user's own IP and this site's origin. Created on the server, the PIN came from the
// server's IP, and Plex warned users that "another device" was signing in to their account.
// The server checks the PIN, polls it and verifies access; the Plex token never reaches the browser.

import { api, ApiError } from "@/lib/api";
import { plexClientHeaders } from "@/lib/plexClient";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** A sign-in problem whose message is safe to show as is */
export class PlexSignInError extends Error {}

/**
 * Creates a login PIN and returns its id and code.
 * Plex's sign-in page only shows its "Security Alert" when the IP that created the PIN
 * differs from the IP looking at it, and it looks the PIN up on clients.plex.tv, which
 * has IPv6. plex.tv is IPv4-only, so on IPv6 networks (most mobile carriers) a PIN
 * created there would always come from a different IP. Use the same host as Plex.
 */
export const createPlexPin = async (clientId: string): Promise<{ id: number; code: string }> => {
  let response: Response;
  try {
    response = await fetch("https://clients.plex.tv/api/v2/pins?strong=true", {
      method: "POST",
      headers: plexClientHeaders(clientId),
      // AbortSignal.timeout is missing in older Safari
      signal: typeof AbortSignal.timeout === "function" ? AbortSignal.timeout(15_000) : undefined,
    });
  } catch {
    throw new PlexSignInError("Could not reach plex.tv. Please check your connection and try again.");
  }
  if (!response.ok) throw new PlexSignInError(`plex.tv returned HTTP ${response.status} when creating a login PIN. Please try again.`);
  const data = await response.json().catch(() => null);
  if (!Number.isSafeInteger(data?.id) || typeof data?.code !== "string") {
    throw new PlexSignInError("plex.tv sent an unexpected response. Please try again.");
  }
  return { id: data.id, code: data.code };
};

/**
 * Polls a Plex login PIN until it is approved. Resolves "ok" once the server has
 * set the session cookie. Throws an ApiError when access is denied.
 */
export const waitForPlexPin = async (id: number, shouldStop: () => boolean): Promise<"ok" | "expired" | "cancelled"> => {
  const deadline = Date.now() + 10 * 60 * 1000;
  while (Date.now() < deadline) {
    if (shouldStop()) return "cancelled";
    const result = await api.plexPollPin(id);
    if (result.status === "ok") return "ok";
    if (result.status === "expired") return "expired";
    await sleep(1500);
  }
  return "expired";
};

export const plexLoginErrorMessage = (error: unknown) =>
  error instanceof ApiError || error instanceof PlexSignInError ? error.message : "Could not sign in with Plex. Please try again.";
