// Simple access log: who opened Plex Wrapped, when, and on what kind of device (/data/access-log.json)

import { dataPath, readJson, writeJsonAtomic } from "./storage";
import type { AccessLogEntry } from "@/types/api";

const FILE = dataPath("access-log.json");
const MAX_ENTRIES = 500;
// One visit fires several report requests (year switches, retries, exports); count it once
const REPEAT_WINDOW_MS = 30 * 60 * 1000;

let entries: AccessLogEntry[] = []; // newest first

const isEntry = (value: unknown): value is AccessLogEntry => {
  const e = value as AccessLogEntry;
  return typeof e === "object" && e !== null && typeof e.time === "number" && typeof e.name === "string";
};

export const loadAccessLog = async () => {
  const file = await readJson<{ entries?: unknown }>(FILE, {});
  entries = Array.isArray(file.entries) ? file.entries.filter(isEntry) : [];
  console.log(`[Access] Loaded ${entries.length} access log entries`);
};

const persist = () => writeJsonAtomic(FILE, { version: 1, entries });

export const getAccessLog = () => entries;

export const clearAccessLog = async () => {
  entries = [];
  await persist();
};

const BROWSERS: [RegExp, string][] = [
  [/Edg(e|A|iOS)?\//, "Edge"],
  [/OPR\/|Opera/, "Opera"],
  [/SamsungBrowser\//, "Samsung Internet"],
  [/Firefox\/|FxiOS\//, "Firefox"],
  [/Chrome\/|CriOS\//, "Chrome"],
  [/Safari\//, "Safari"],
];

const SYSTEMS: [RegExp, string][] = [
  [/iPhone|iPod/, "iPhone"],
  [/iPad/, "iPad"],
  [/Android/, "Android"],
  [/Windows/, "Windows"],
  [/CrOS/, "ChromeOS"],
  [/Macintosh|Mac OS X/, "macOS"],
  [/Linux/, "Linux"],
];

/** A short label like "Chrome on Windows"; the raw user agent is never stored */
export const describeDevice = (userAgent: string | undefined): string => {
  const ua = userAgent || "";
  const browser = BROWSERS.find(([pattern]) => pattern.test(ua))?.[1];
  const os = SYSTEMS.find(([pattern]) => pattern.test(ua))?.[1];
  if (browser && os) return `${browser} on ${os}`;
  return os || browser || "Unknown device";
};

export const recordAccess = (access: Omit<AccessLogEntry, "time">) => {
  const now = Date.now();
  const admin = Boolean(access.admin);
  const isRepeat = entries.some(
    (e) =>
      now - e.time < REPEAT_WINDOW_MS &&
      e.userId === access.userId &&
      e.name === access.name &&
      e.device === access.device &&
      Boolean(e.admin) === admin
  );
  if (isRepeat) return;

  const entry: AccessLogEntry = { time: now, userId: access.userId, name: access.name, device: access.device };
  if (admin) entry.admin = true;
  entries.unshift(entry);
  if (entries.length > MAX_ENTRIES) entries.length = MAX_ENTRIES;

  console.log(`[Access] ${entry.name}${admin ? " (admin)" : ""} opened Plex Wrapped (${entry.device})`);
  persist().catch((error) => console.error("[Access] Failed to save the access log:", error));
};
