// Every connected Tautulli. The main connection (config.tautulli) is server 0; additional
// connections have their own id (1, 2, ...) and their stats are combined with the main server's.
//
// History rows of an additional server are tagged with `server`, and their rating keys are moved
// into that server's own number range (id * KEY_SPACE + key), in the rating key fields and in
// image paths. The stats code and the report and metadata caches keep working with plain numbers
// that can't collide between servers, and server 0's data is stored exactly as it always was.
// Only the requests to Tautulli (metadata, images) translate a key back.

import { getConfig, updateConfig } from "./config";
import type { TautulliConnection, TautulliServerInfo } from "./tautulli";
import type { WatchHistory } from "@/types/tautulli";

export const KEY_SPACE = 10_000_000_000;

export interface TautulliServer {
  id: number;
  name: string;
  conn: TautulliConnection;
}

export const getServers = (): TautulliServer[] => {
  const c = getConfig();
  const servers: TautulliServer[] = [];
  if (c.tautulli) servers.push({ id: 0, name: c.plexServer?.name || c.tautulli.url, conn: c.tautulli });
  for (const s of c.additionalTautulli) servers.push({ id: s.id, name: s.name || s.url, conn: { url: s.url, apiKey: s.apiKey } });
  return servers;
};

export const connectionFor = (serverId: number): TautulliConnection | undefined => {
  const c = getConfig();
  if (serverId === 0) return c.tautulli;
  const s = c.additionalTautulli.find((a) => a.id === serverId);
  return s ? { url: s.url, apiKey: s.apiKey } : undefined;
};

export const serverOf = (row: WatchHistory) => row.server ?? 0;

export const toServerKey = (serverId: number, key: number) => (serverId > 0 && key > 0 ? serverId * KEY_SPACE + key : key);

export const fromServerKey = (key: number) =>
  key >= KEY_SPACE ? { serverId: Math.floor(key / KEY_SPACE), key: key % KEY_SPACE } : { serverId: 0, key };

const METADATA_PATH = /^\/library\/metadata\/(\d+)(\/.*)?$/;

/** Moves a row of an additional server into that server's key range (server 0 rows are returned as is) */
export const namespaceRow = (row: WatchHistory, serverId: number): WatchHistory => {
  if (serverId === 0) return row;
  const match = row.thumb ? METADATA_PATH.exec(row.thumb) : null;
  return {
    ...row,
    server: serverId,
    rating_key: toServerKey(serverId, row.rating_key),
    parent_rating_key: toServerKey(serverId, row.parent_rating_key),
    grandparent_rating_key: toServerKey(serverId, row.grandparent_rating_key),
    // An image path that can't be namespaced is dropped, so it is never requested from the wrong server
    thumb: match ? `/library/metadata/${toServerKey(serverId, Number(match[1]))}${match[2] ?? ""}` : "",
  };
};

/**
 * The connection and original path for an image path from a report, or null when its server is
 * no longer connected. `conn` is left out for server 0 (the main connection).
 */
export const resolveImagePath = (thumb: string): { conn?: TautulliConnection; path: string } | null => {
  const match = METADATA_PATH.exec(thumb);
  const { serverId, key } = fromServerKey(match ? Number(match[1]) : 0);
  if (serverId === 0) return { path: thumb };
  const conn = connectionFor(serverId);
  return conn ? { conn, path: `/library/metadata/${key}${match![2] ?? ""}` } : null;
};

/** Remembers which Plex server a connection belongs to (for Plex login and the admin panel) */
export const recordServerInfo = async (serverId: number, info: TautulliServerInfo) => {
  if (!info.pms_identifier) return;
  const machineId = info.pms_identifier;
  const name = info.pms_name || "Plex Server";
  const c = getConfig();
  if (serverId === 0) {
    if (c.plexServer?.machineId === machineId && c.plexServer.name === name) return;
    await updateConfig((cfg) => {
      cfg.plexServer = { machineId, name };
    });
    return;
  }
  const entry = c.additionalTautulli.find((s) => s.id === serverId);
  if (!entry || (entry.machineId === machineId && entry.name === name)) return;
  await updateConfig(() => {
    entry.machineId = machineId;
    entry.name = name;
  });
};

/** The Plex servers behind the connected Tautulli instances */
export const connectedPlexServers = (): { machineId: string; name: string }[] => {
  const c = getConfig();
  const list = c.plexServer ? [c.plexServer] : [];
  for (const s of c.additionalTautulli) if (s.machineId) list.push({ machineId: s.machineId, name: s.name || s.url });
  return list;
};

/**
 * The name of another connection to the same Plex server, if there is one. Connecting a Plex
 * server twice would count all its history twice.
 */
export const findDuplicate = (machineId: string | undefined, exceptId: number): string | null => {
  if (!machineId) return null;
  const c = getConfig();
  if (exceptId !== 0 && c.tautulli && c.plexServer?.machineId === machineId) return c.plexServer.name;
  const other = c.additionalTautulli.find((s) => s.id !== exceptId && s.machineId === machineId);
  return other ? other.name || other.url : null;
};
