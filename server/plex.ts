// Plex OAuth (PIN flow) and server-access verification against plex.tv.
// The browser creates the login PIN (so plex.tv sees the user's own IP and origin and
// doesn't warn about "another device"); the server checks it, polls it and verifies access.
// The user's Plex token is only used here during login: it never reaches the browser and is never stored.

import { PLEX_PRODUCT, plexClientHeaders } from "@/lib/plexClient";
import { getConfig } from "./config";

// Parses a JSON response from an external API (shape validated at the call site)
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const readBody = (response: Response): Promise<any> => response.json();

const plexHeaders = (token?: string): Record<string, string> => ({
  ...plexClientHeaders(getConfig().plexClientId),
  ...(token ? { "X-Plex-Token": token } : {}),
});

export class PlexError extends Error {
  constructor(
    message: string,
    public status = 502
  ) {
    super(message);
  }
}

const plexFetch = async (url: string, init: RequestInit & { token?: string } = {}) => {
  try {
    const response = await fetch(url, { ...init, headers: plexHeaders(init.token), signal: AbortSignal.timeout(15_000) });
    return response;
  } catch (error) {
    throw new PlexError(`Could not reach plex.tv: ${(error as Error).message}`);
  }
};

/**
 * Checks a PIN the browser created: it must belong to our client id (plex.tv returns 404
 * otherwise), carry the code the browser sent, and still be waiting for approval.
 * Requiring the code ties the PIN to the browser that created it.
 */
export const verifyPin = async (id: number, code: string): Promise<boolean> => {
  const response = await plexFetch(`https://plex.tv/api/v2/pins/${id}`);
  if (response.status === 404) return false;
  if (!response.ok) throw new PlexError(`plex.tv returned HTTP ${response.status} when checking the login PIN`);
  const data = await readBody(response);
  const expired = data.expiresAt ? Date.parse(data.expiresAt) < Date.now() : false;
  return data.code === code && !data.authToken && !expired;
};

export const buildAuthUrl = (code: string, forwardUrl?: string) => {
  const params = new URLSearchParams({
    clientID: getConfig().plexClientId,
    code,
    "context[device][product]": PLEX_PRODUCT,
  });
  if (forwardUrl) params.set("forwardUrl", forwardUrl);
  return `https://app.plex.tv/auth#?${params.toString().replace(/\+/g, "%20")}`;
};

/** Returns the auth token once the user has approved the PIN, null while pending */
export const checkPin = async (id: number): Promise<{ token: string | null; expired: boolean }> => {
  const response = await plexFetch(`https://plex.tv/api/v2/pins/${id}`);
  if (response.status === 404) return { token: null, expired: true };
  if (!response.ok) throw new PlexError(`plex.tv returned HTTP ${response.status} when checking the login PIN`);
  const data = await readBody(response);
  const expired = data.expiresAt ? Date.parse(data.expiresAt) < Date.now() : false;
  return { token: data.authToken || null, expired };
};

export interface PlexAccount {
  id: number;
  username: string;
  title: string;
  email: string;
  thumb: string;
}

export const getAccount = async (token: string): Promise<PlexAccount> => {
  const response = await plexFetch("https://plex.tv/api/v2/user", { token });
  if (!response.ok) throw new PlexError("Could not read your Plex account", 401);
  const data = await readBody(response);
  return { id: Number(data.id), username: data.username || "", title: data.title || data.username || "", email: data.email || "", thumb: data.thumb || "" };
};

/** Checks whether the account can access any of our Plex servers; `owned` marks an owner of one of them */
export const getServerAccess = async (token: string, machineIds: string[]): Promise<{ hasAccess: boolean; owned: boolean }> => {
  const response = await plexFetch("https://plex.tv/api/v2/resources?includeHttps=1&includeRelay=1", { token });
  if (!response.ok) throw new PlexError("Could not read your Plex servers", 502);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const resources: any[] = await readBody(response);
  const servers = resources.filter(
    (r) => machineIds.includes(r?.clientIdentifier) && String(r?.provides || "").split(",").includes("server")
  );
  return { hasAccess: servers.length > 0, owned: servers.some((r) => Boolean(r?.owned)) };
};
