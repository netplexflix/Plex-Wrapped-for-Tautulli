// src/lib/stats.ts
// Pure (network-free) stats logic shared by the server and the web app.
// All calendar maths takes an explicit IANA timezone so the server can build
// reports in the viewer's timezone regardless of its own.

import { format as formatDate } from "date-fns";
import type { WatchHistory, WrappedStats } from "@/types/tautulli";
import { defaultReportYear } from "@/lib/adminStorage";

// ============ Timezone helpers ============

export interface ZonedParts {
  year: number;
  month: number; // 0-11
  day: number;
  hour: number;
  minute: number;
  weekday: number; // 0 = Sunday
}

const formatterCache = new Map<string, Intl.DateTimeFormat>();
const dayOffsetCache = new Map<string, Map<number, number | null>>();

const getFormatter = (tz: string): Intl.DateTimeFormat => {
  let fmt = formatterCache.get(tz);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      hourCycle: "h23",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      second: "numeric",
    });
    formatterCache.set(tz, fmt);
  }
  return fmt;
};

export const isValidTimeZone = (tz: unknown): tz is string => {
  if (typeof tz !== "string" || !tz || tz.length > 64) return false;
  try {
    getFormatter(tz);
    return true;
  } catch {
    return false;
  }
};

// UTC offset (in seconds) of `tz` at the given instant
const rawOffsetSeconds = (epochSec: number, tz: string): number => {
  const parts = getFormatter(tz).formatToParts(new Date(epochSec * 1000));
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  const asUtc = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour") % 24, get("minute"), get("second"));
  return Math.round(asUtc / 1000 - epochSec);
};

// Offsets are cached per UTC day; days containing a DST transition fall back to
// a 15-minute resolution lookup (all real-world transitions align to 15 minutes).
const offsetSeconds = (epochSec: number, tz: string): number => {
  let cache = dayOffsetCache.get(tz);
  if (!cache) {
    cache = new Map();
    dayOffsetCache.set(tz, cache);
  }
  const day = Math.floor(epochSec / 86400);
  let entry = cache.get(day);
  if (entry === undefined) {
    const startOffset = rawOffsetSeconds(day * 86400, tz);
    const endOffset = rawOffsetSeconds((day + 1) * 86400, tz);
    entry = startOffset === endOffset ? startOffset : null;
    cache.set(day, entry);
  }
  if (entry !== null) return entry;
  return rawOffsetSeconds(Math.floor(epochSec / 900) * 900, tz);
};

export const zonedParts = (epochSec: number, tz: string): ZonedParts => {
  const local = new Date((epochSec + offsetSeconds(epochSec, tz)) * 1000);
  return {
    year: local.getUTCFullYear(),
    month: local.getUTCMonth(),
    day: local.getUTCDate(),
    hour: local.getUTCHours(),
    minute: local.getUTCMinutes(),
    weekday: local.getUTCDay(),
  };
};

// Converts a wall-clock time in `tz` to epoch seconds (month is 0-based, overflow allowed)
export const wallTimeToEpoch = (
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  second: number,
  tz: string
): number => {
  const guess = Date.UTC(year, month, day, hour, minute, second) / 1000;
  const first = guess - offsetSeconds(guess, tz);
  return guess - offsetSeconds(first, tz);
};

// A local Date carrying the calendar date of `parts` (for date-only formatting)
const calendarDate = (p: ZonedParts) => new Date(p.year, p.month, p.day, 12);

export const formatLongDate = (p: ZonedParts) => formatDate(calendarDate(p), "MMMM do yyyy");

// ============ Periods ============

export const isValidPeriod = (period: unknown): period is string =>
  typeof period === "string" && (period === "alltime" || period === "rolling" || /^\d{4}$/.test(period));

/** Inclusive [start, end] epoch-second range for a report period, in `tz` */
export const getPeriodRange = (period: string, tz: string, nowSec = Date.now() / 1000) => {
  const today = zonedParts(nowSec, tz);
  const startOfDay = (y: number, m: number, d: number) => wallTimeToEpoch(y, m, d, 0, 0, 0, tz);
  const endOfDay = (y: number, m: number, d: number) => wallTimeToEpoch(y, m, d, 23, 59, 59, tz);

  if (period === "alltime") {
    return { start: startOfDay(2000, 0, 1), end: endOfDay(today.year, today.month, today.day) };
  }
  if (period === "rolling") {
    const s = new Date(Date.UTC(today.year - 1, today.month, today.day));
    return {
      start: startOfDay(s.getUTCFullYear(), s.getUTCMonth(), s.getUTCDate()),
      end: endOfDay(today.year, today.month, today.day),
    };
  }
  const year = Number(period);
  return { start: startOfDay(year, 0, 1), end: endOfDay(year, 11, 31) };
};

// Previous year until the admin's "current year from" date (default December 1st), then the current year
export const getDefaultYear = (tz: string, currentYearFrom: string, nowSec = Date.now() / 1000): number => {
  const now = zonedParts(nowSec, tz);
  return defaultReportYear(now.year, now.month, now.day, currentYearFrom);
};

// ============ History row helpers ============

export const isVideoContent = (mediaType: string): boolean => mediaType === "movie" || mediaType === "episode";

export const normalizeEpochSeconds = (value?: number) => {
  if (!value || !Number.isFinite(value)) return 0;
  return value > 10_000_000_000 ? Math.floor(value / 1000) : value;
};

// Duration values from Tautulli history are in SECONDS. Only convert if it looks like
// milliseconds (> 10 million = > 115 days in seconds).
export const normalizeDurationSeconds = (value?: number) => {
  if (!value || !Number.isFinite(value)) return 0;
  if (value > 10_000_000) {
    return Math.round(value / 1000);
  }
  return value;
};

export const getEventSeconds = (h: WatchHistory) => {
  const started = normalizeEpochSeconds(h.started);
  const date = normalizeEpochSeconds(h.date);
  return started > 0 ? started : date;
};

export const getSessionSeconds = (h: WatchHistory) => {
  // Try play_duration first (this is what Tautulli uses for "Watch Time")
  const playDuration = normalizeDurationSeconds(h.play_duration);
  if (playDuration > 0) {
    return playDuration;
  }

  // Fallback to wall-clock time
  const started = normalizeEpochSeconds(h.started);
  const stopped = normalizeEpochSeconds(h.stopped);
  if (started > 0 && stopped > started) {
    return stopped - started;
  }

  // Last resort: duration field
  const duration = normalizeDurationSeconds(h.duration);
  if (duration > 0) {
    return duration;
  }

  return 0;
};

export const parseNumber = (v: unknown): number => {
  if (typeof v === "number") return v;
  if (typeof v === "string") {
    const s = v.trim();
    if (!s) return 0;
    if (/^\d+$/.test(s)) return Number(s);
    const ms = Date.parse(s);
    return Number.isFinite(ms) ? ms : 0;
  }
  return 0;
};

/** Parses a raw Tautulli get_history row into numeric fields */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const parseHistoryRow = (item: any): WatchHistory => ({
  ...item,
  reference_id: parseNumber(item.reference_id),
  row_id: parseNumber(item.row_id),
  id: parseNumber(item.id),
  date: parseNumber(item.date),
  started: parseNumber(item.started),
  stopped: parseNumber(item.stopped),
  duration: parseNumber(item.duration),
  play_duration: parseNumber(item.play_duration),
  paused_counter: parseNumber(item.paused_counter),
  user_id: parseNumber(item.user_id),
  rating_key: parseNumber(item.rating_key),
  parent_rating_key: parseNumber(item.parent_rating_key),
  grandparent_rating_key: parseNumber(item.grandparent_rating_key),
  group_count: parseNumber(item.group_count),
  percent_complete: parseNumber(item.percent_complete),
  live: parseNumber(item.live),
  relayed: parseNumber(item.relayed),
  secure: parseNumber(item.secure),
  watched_status: parseNumber(item.watched_status),
  media_index: parseNumber(item.media_index),
  parent_media_index: parseNumber(item.parent_media_index),
  year: parseNumber(item.year),
});

export const getHistoryKey = (h: WatchHistory) => {
  const uid = Number(h.user_id) || 0;
  const rowId = Number(h.row_id);
  if (Number.isFinite(rowId) && rowId > 0) return `row:${uid}:${rowId}`;
  const refId = Number(h.reference_id);
  if (Number.isFinite(refId) && refId > 0) return `ref:${uid}:${refId}`;
  const id = Number(h.id);
  if (Number.isFinite(id) && id > 0) return `id:${uid}:${id}`;
  return `fallback:${h.user_id}:${h.started}:${h.date}:${h.rating_key}:${h.stopped}:${h.duration}`;
};

// Plex image paths for a history row. Rows only carry one image (for an episode: its season's
// poster), so the others are built from rating keys; Plex serves the item's current image.

/** Portrait poster: the movie's, or for an episode its show's */
export const posterOf = (h: WatchHistory) =>
  h.media_type === "episode" && h.grandparent_rating_key ? `/library/metadata/${h.grandparent_rating_key}/thumb` : h.thumb;

/** Landscape image: an episode's own still, or a movie's background art */
export const bannerOf = (h: WatchHistory) => `/library/metadata/${h.rating_key}/${h.media_type === "episode" ? "thumb" : "art"}`;

/** Total watch time (seconds) for a set of history rows */
export const totalWatchSeconds = (history: WatchHistory[]) =>
  history.reduce((sum, h) => (isVideoContent(h.media_type) ? sum + getSessionSeconds(h) : sum), 0);

/**
 * Identifies one play. Tautulli stores a row for every sitting: pausing and resuming later adds
 * rows with the same reference id, which Tautulli's own history shows as a single play.
 * The rating key is included because a group can, rarely, hold more than one title.
 */
export const playKey = (h: WatchHistory) => `${h.server ?? 0}:${h.reference_id || h.row_id || h.id}:${h.rating_key}`;

/**
 * The title each episode's show is counted and ranked under: the most recent one of its library
 * item, so a show that was renamed ("Bluey", later "Bluey (2018)") isn't split in two. A show that
 * was added again, or is on two servers, is one show too as long as the title is the same.
 */
export const identifyShows = (episodes: WatchHistory[]): ((h: WatchHistory) => string) => {
  const titleOf = (h: WatchHistory) => h.grandparent_title || h.title;
  const latest = new Map<number, WatchHistory>();
  for (const h of episodes) {
    const known = latest.get(h.grandparent_rating_key);
    if (h.grandparent_rating_key && (!known || getEventSeconds(h) > getEventSeconds(known))) latest.set(h.grandparent_rating_key, h);
  }
  return (h) => titleOf(latest.get(h.grandparent_rating_key) ?? h);
};

/**
 * Tells which movie each history row belongs to, as an id per movie. Rows are the same movie when
 * they share a rating key or a title, and their release years are at most a year apart. So a movie
 * that was renamed, added again or is on two servers counts once, while remakes with the same title
 * (and a library item that was replaced by a different movie) stay apart.
 */
export const identifyMovies = (movies: WatchHistory[]): ((h: WatchHistory) => string) => {
  const titleOf = (h: WatchHistory) => h.full_title || h.title;
  const entryKey = (h: WatchHistory) => `${h.rating_key}|${h.year || 0}|${titleOf(h)}`;

  const parents = new Map<string, string>();
  const rootOf = (key: string): string => {
    let root = key;
    while (parents.get(root) !== root) root = parents.get(root)!;
    parents.set(key, root);
    return root;
  };

  const byRatingKey = new Map<number, { key: string; year: number }[]>();
  const byTitle = new Map<string, { key: string; year: number }[]>();
  const addTo = <K>(map: Map<K, { key: string; year: number }[]>, id: K, entry: { key: string; year: number }) => {
    const list = map.get(id);
    if (list) list.push(entry);
    else map.set(id, [entry]);
  };
  for (const h of movies) {
    const key = entryKey(h);
    if (parents.has(key)) continue;
    parents.set(key, key);
    const entry = { key, year: h.year || 0 };
    addTo(byRatingKey, h.rating_key, entry);
    addTo(byTitle, titleOf(h), entry);
  }

  for (const entries of [...byRatingKey.values(), ...byTitle.values()]) {
    entries.sort((a, b) => a.year - b.year);
    for (let i = 1; i < entries.length; i++) {
      // Year 0 = unknown: goes with the first known year
      if (entries[i - 1].year === 0 || entries[i].year - entries[i - 1].year <= 1) {
        parents.set(rootOf(entries[i].key), rootOf(entries[i - 1].key));
      }
    }
  }
  return (h) => rootOf(entryKey(h));
};

/** Watch time and counts, counted the same way as the totals of calculateWrappedStats */
export const summarizeHistory = (history: WatchHistory[]) => {
  const videoHistory = history.filter((h) => isVideoContent(h.media_type));
  const movies = videoHistory.filter((h) => h.media_type === "movie");
  const episodes = videoHistory.filter((h) => h.media_type === "episode");
  return {
    watchTime: videoHistory.reduce((sum, h) => sum + getSessionSeconds(h), 0),
    movies: new Set(movies.map(identifyMovies(movies))).size,
    shows: new Set(episodes.map(identifyShows(episodes))).size,
    episodes: new Set(episodes.map(playKey)).size,
  };
};

/**
 * Hours watched and number of viewers per year, from the first year with history to the
 * last (years without any as 0)
 */
export const watchByYearOf = (history: WatchHistory[], tz: string): { year: number; hours: number; viewers: number }[] => {
  const yearStats = new Map<number, { seconds: number; viewers: Set<number> }>();
  for (const h of history) {
    const t = getEventSeconds(h);
    if (t <= 0 || !isVideoContent(h.media_type)) continue;
    const year = zonedParts(t, tz).year;
    let entry = yearStats.get(year);
    if (!entry) {
      entry = { seconds: 0, viewers: new Set() };
      yearStats.set(year, entry);
    }
    entry.seconds += getSessionSeconds(h);
    entry.viewers.add(h.user_id);
  }
  if (yearStats.size === 0) return [];

  const years = [...yearStats.keys()];
  const result: { year: number; hours: number; viewers: number }[] = [];
  for (let year = Math.min(...years); year <= Math.max(...years); year++) {
    const entry = yearStats.get(year);
    result.push({
      year,
      hours: Math.round(((entry?.seconds ?? 0) / 3600) * 100) / 100,
      viewers: entry?.viewers.size ?? 0,
    });
  }
  return result;
};

// ============ Anomaly normalization ============

/** Converts a Tautulli metadata duration (normally milliseconds) to seconds */
export const runtimeSecondsFromDuration = (raw: unknown): number | null => {
  const duration = typeof raw === "string" ? parseFloat(raw) : raw;
  if (typeof duration !== "number" || !Number.isFinite(duration) || duration <= 0) return null;
  // Tautulli metadata duration is typically in milliseconds
  if (duration > 100000) return Math.floor(duration / 1000);
  if (duration > 1000) return Math.floor(duration);
  return Math.floor(duration * 60);
};

/**
 * Caps session durations that exceed 1.5x the item's runtime (sessions Tautulli
 * failed to close). Returns new row objects for corrected rows; input is not mutated.
 */
export const normalizeHistory = (
  history: WatchHistory[],
  runtimeLookup: (ratingKey: number) => number | null
): { history: WatchHistory[]; corrected: number } => {
  let corrected = 0;
  const result = history.map((original) => {
    const runtime = runtimeLookup(original.rating_key);
    if (!runtime || runtime <= 0) return original;

    const h = { ...original };
    let wasCorrected = false;

    if (h.duration && h.duration > runtime * 1.5) {
      h.duration = runtime;
      wasCorrected = true;
    }

    if (h.play_duration && h.play_duration > runtime * 1.5) {
      h.play_duration = runtime;
      wasCorrected = true;
    }

    // Wall clock time (stopped - started)
    const started = normalizeEpochSeconds(h.started);
    const stopped = normalizeEpochSeconds(h.stopped);
    if (started > 0 && stopped > started && stopped - started > runtime * 1.5) {
      h.stopped = started + runtime;
      wasCorrected = true;
    }

    if (!wasCorrected) return original;
    corrected++;
    return h;
  });
  return { history: result, corrected };
};

// ============ Wrapped stats ============

const emptyStats = (): WrappedStats => ({
  totalWatchTime: 0,
  movieWatchTime: 0,
  activeUsers: 0,
  totalMovies: 0,
  totalShows: 0,
  totalEpisodes: 0,
  topMovie: null,
  topShow: null,
  topMovies: [],
  topShows: [],
  watchByDay: [],
  watchByHour: [],
  watchByMonth: [],
  watchByYear: [],
  longestBinge: null,
  lateNightSessions: 0,
  weekendPercentage: 0,
  mostActiveDay: null,
  uniqueTitles: 0,
  avgDailyWatchTime: 0,
  avgSessionLength: 0,
  mostBingedDay: null,
  earlyBirdSessions: 0,
  platforms: [],
  firstWatch: null,
  lastWatch: null,
  longestStreak: 0,
  totalSessions: 0,
  peakHour: 0,
  morningWatchTime: 0,
  afternoonWatchTime: 0,
  eveningWatchTime: 0,
  nightWatchTime: 0,
  topGenres: [],
  topActors: [],
  topDirectors: [],
  contentDecades: [],
  mostRewatched: null,
  peakConcurrentStreams: null,
  personality: null,
});

/** Days since the epoch for a local calendar date */
export const dayNumber = (p: ZonedParts) => Date.UTC(p.year, p.month, p.day) / 86400000;

/** Most consecutive days in a list of day numbers (duplicates and any order allowed) */
export const longestStreakOf = (days: number[]) => {
  const sorted = [...new Set(days)].sort((a, b) => a - b);
  let current = 1;
  let longest = sorted.length > 0 ? 1 : 0;
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i] - sorted[i - 1] === 1) {
      current++;
      longest = Math.max(longest, current);
    } else {
      current = 1;
    }
  }
  return longest;
};

// A viewer and an episode or movie, for telling rewatches apart
const viewingKey = (h: WatchHistory) => `${h.user_id}:${h.rating_key}`;

/** The episodes and movies each viewer finished in `history` (see `finishedBefore` below) */
export const finishedViewingsOf = (history: WatchHistory[]) => {
  const keys = new Set<string>();
  for (const h of history) {
    if (isVideoContent(h.media_type) && h.watched_status >= 1) keys.add(viewingKey(h));
  }
  return keys;
};

// Least rewatching for a comfort watch. Finishing off a viewing that was already past the
// "watched" mark adds a few minutes of "rewatching" at most, so this keeps such leftovers out.
const MIN_COMFORT_REWATCH_SECONDS = 3600;

/**
 * `rankByViewers` (the Everyone report): top movies and shows are the ones the most people
 * watched, then the most watch time. Otherwise one viewer rewatching a title over and over
 * outranks titles the whole server watched.
 *
 * `finishedBefore` (finishedViewingsOf the history before the period): what each viewer had
 * already finished, so returning to an old favourite counts towards the comfort watch.
 *
 * `monthRange` (epoch seconds): list the months of this period in order, each with its year, for
 * a period that doesn't follow the calendar year (the past 12 months). Otherwise January to December.
 */
export const calculateWrappedStats = (
  history: WatchHistory[],
  tz: string,
  options: { rankByViewers?: boolean; finishedBefore?: Set<string>; monthRange?: { start: number; end: number } } = {}
): WrappedStats => {
  // Filter to only video content (movies and TV episodes)
  const videoHistory = history.filter((h) => isVideoContent(h.media_type));

  if (!videoHistory.length) {
    return emptyStats();
  }

  const partsCache = new Map<number, ZonedParts>();
  const partsOf = (h: WatchHistory) => {
    const t = getEventSeconds(h);
    let p = partsCache.get(t);
    if (!p) {
      p = zonedParts(t, tz);
      partsCache.set(t, p);
    }
    return p;
  };

  const totalWatchTime = videoHistory.reduce((sum, item) => sum + getSessionSeconds(item), 0);

  const movies = videoHistory.filter((h) => h.media_type === "movie");
  const episodes = videoHistory.filter((h) => h.media_type === "episode");
  const movieWatchTime = movies.reduce((sum, m) => sum + getSessionSeconds(m), 0);

  const totalEpisodes = new Set(episodes.map(playKey)).size;
  const uniqueTitles = new Set(videoHistory.map((h) => h.rating_key));
  const activeUsers = new Set(videoHistory.map((h) => h.user_id)).size;

  const byRank = (a: { time: number; users: Set<number> }, b: { time: number; users: Set<number> }) =>
    (options.rankByViewers ? b.users.size - a.users.size : 0) || b.time - a.time;

  // Top movies. The most recent row gives the title, year and poster: what the movie is called now
  const movieIdOf = identifyMovies(movies);
  const movieCounts = new Map<string, { latest: WatchHistory; plays: Set<string>; time: number; users: Set<number> }>();
  movies.forEach((m) => {
    const id = movieIdOf(m);
    let entry = movieCounts.get(id);
    if (!entry) {
      entry = { latest: m, plays: new Set(), time: 0, users: new Set() };
      movieCounts.set(id, entry);
    }
    if (getEventSeconds(m) > getEventSeconds(entry.latest)) entry.latest = m;
    entry.plays.add(playKey(m));
    entry.time += getSessionSeconds(m);
    entry.users.add(m.user_id);
  });

  const topMovies = [...movieCounts.values()]
    .sort(byRank)
    .slice(0, 5)
    .map(({ latest, plays, time, users }) => ({
      title: latest.full_title || latest.title,
      year: latest.year,
      watchCount: plays.size,
      totalTime: time,
      thumb: latest.thumb,
      userCount: users.size,
    }));
  const topMovie = topMovies[0] ?? null;

  // Top shows
  const showTitleOf = identifyShows(episodes);
  const showCounts = new Map<string, { plays: Set<string>; time: number; episodes: Set<number>; thumb: string; users: Set<number> }>();
  episodes.forEach((e) => {
    const title = showTitleOf(e);
    let entry = showCounts.get(title);
    if (!entry) {
      entry = { plays: new Set(), time: 0, episodes: new Set(), thumb: posterOf(e), users: new Set() };
      showCounts.set(title, entry);
    }
    entry.plays.add(playKey(e));
    entry.time += getSessionSeconds(e);
    entry.episodes.add(e.rating_key);
    entry.users.add(e.user_id);
  });

  const topShows = [...showCounts.entries()]
    .sort((a, b) => byRank(a[1], b[1]))
    .slice(0, 5)
    .map(([title, data]) => ({
      title,
      watchCount: data.plays.size,
      totalTime: data.time,
      episodeCount: data.episodes.size,
      thumb: data.thumb,
      userCount: data.users.size,
    }));
  const topShow = topShows[0] ?? null;

  // Watch by day of week - starting with Monday
  const dayNames = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
  const dayStats: Record<string, number> = {};
  dayNames.forEach((day) => {
    dayStats[day] = 0;
  });

  // Map JavaScript day (0=Sunday) to our day names
  const jsDayToName = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

  videoHistory.forEach((h) => {
    dayStats[jsDayToName[partsOf(h).weekday]] += getSessionSeconds(h);
  });

  const watchByDay = dayNames.map((day) => ({
    day,
    hours: Math.round((dayStats[day] / 3600) * 10) / 10,
  }));

  // Watch by hour
  const hourStats: Record<number, number> = {};
  for (let i = 0; i < 24; i++) {
    hourStats[i] = 0;
  }

  videoHistory.forEach((h) => {
    hourStats[partsOf(h).hour] += getSessionSeconds(h);
  });

  const watchByHour = Object.entries(hourStats).map(([hour, seconds]) => ({
    hour: parseInt(hour),
    minutes: Math.round(seconds / 60),
  }));

  // Watch by month
  const monthNames = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  // With a month range, months are numbered from its first one; without, by calendar month
  const { monthRange } = options;
  const monthIndex = (p: ZonedParts) => p.year * 12 + p.month;
  const firstMonth = monthRange ? monthIndex(zonedParts(monthRange.start, tz)) : 0;
  const monthCount = monthRange ? monthIndex(zonedParts(monthRange.end, tz)) - firstMonth + 1 : 12;
  const monthSeconds = new Array<number>(monthCount).fill(0);

  videoHistory.forEach((h) => {
    const p = partsOf(h);
    const index = monthRange ? monthIndex(p) - firstMonth : p.month;
    if (index >= 0 && index < monthCount) monthSeconds[index] += getSessionSeconds(h);
  });

  const watchByMonth = monthSeconds.map((seconds, i) => ({
    month: monthNames[(firstMonth + i) % 12],
    ...(monthRange && { year: Math.floor((firstMonth + i) / 12) }),
    hours: Math.round((seconds / 3600) * 100) / 100,
  }));

  // Watch by year
  const watchByYear = watchByYearOf(videoHistory, tz);

  // Late night sessions (after midnight, before 5am)
  const lateNightSessions = videoHistory.filter((h) => {
    const hour = partsOf(h).hour;
    return hour >= 0 && hour < 5;
  }).length;

  // Early bird sessions (5am - 8am)
  const earlyBirdSessions = videoHistory.filter((h) => {
    const hour = partsOf(h).hour;
    return hour >= 5 && hour < 8;
  }).length;

  // Weekend percentage
  const weekendHistory = videoHistory.filter((h) => {
    const day = partsOf(h).weekday;
    return day === 0 || day === 6;
  });
  const weekendPercentage = Math.round((weekendHistory.length / videoHistory.length) * 100);

  // Find longest single session
  const sessionsWithDuration = videoHistory
    .map((h) => ({
      item: h,
      duration: getSessionSeconds(h),
    }))
    .filter((s) => s.duration > 0);

  const sortedByDuration = sessionsWithDuration.sort((a, b) => b.duration - a.duration);
  const longestSession = sortedByDuration[0];
  const longestBinge = longestSession
    ? {
        title: longestSession.item.full_title || longestSession.item.title,
        duration: longestSession.duration,
        date: formatLongDate(partsOf(longestSession.item)),
      }
    : null;

  // Most active day
  const mostActiveDay = [...watchByDay].sort((a, b) => b.hours - a.hours)[0];

  // Daily watch time for average calculation
  const dailyWatchTime: Record<string, number> = {};
  videoHistory.forEach((h) => {
    const dateKey = calendarDate(partsOf(h)).toDateString();
    dailyWatchTime[dateKey] = (dailyWatchTime[dateKey] || 0) + getSessionSeconds(h);
  });
  const daysWatched = Object.keys(dailyWatchTime).length;
  const avgDailyWatchTime = daysWatched > 0 ? totalWatchTime / daysWatched : 0;

  // Most binged day
  const mostBingedDayEntry = Object.entries(dailyWatchTime).sort((a, b) => b[1] - a[1])[0];
  const mostBingedDay = mostBingedDayEntry
    ? {
        date: mostBingedDayEntry[0],
        duration: mostBingedDayEntry[1],
      }
    : null;

  // Platform stats
  const platformCounts: Record<string, number> = {};
  videoHistory.forEach((h) => {
    const platform = h.platform || "Unknown";
    platformCounts[platform] = (platformCounts[platform] || 0) + 1;
  });
  const platforms = Object.entries(platformCounts)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([name, count]) => ({ name, count, percentage: Math.round((count / videoHistory.length) * 100) }));

  // First and last watch
  const sortedByDate = [...videoHistory].sort((a, b) => getEventSeconds(a) - getEventSeconds(b));
  const firstWatchItem = sortedByDate[0];
  const lastWatchItem = sortedByDate[sortedByDate.length - 1];

  const journeyEntry = (h: WatchHistory | undefined) =>
    h
      ? {
          title: h.full_title || h.title,
          date: formatLongDate(partsOf(h)),
          year: partsOf(h).year,
          image: bannerOf(h),
        }
      : null;
  const firstWatch = journeyEntry(firstWatchItem);
  const lastWatch = journeyEntry(lastWatchItem);

  // Longest streak (consecutive calendar days)
  const longestStreak = longestStreakOf(videoHistory.map((h) => dayNumber(partsOf(h))));

  // Average session length
  const avgSessionLength = videoHistory.length > 0 ? totalWatchTime / videoHistory.length : 0;

  // Peak hour
  const peakHourEntry = Object.entries(hourStats).sort((a, b) => b[1] - a[1])[0];
  const peakHour = peakHourEntry ? parseInt(peakHourEntry[0]) : 0;

  // Watch time by time of day
  let morningWatchTime = 0;
  let afternoonWatchTime = 0;
  let eveningWatchTime = 0;
  let nightWatchTime = 0;

  Object.entries(hourStats).forEach(([hourStr, seconds]) => {
    const hour = parseInt(hourStr);
    if (hour >= 5 && hour < 12) {
      morningWatchTime += seconds;
    } else if (hour >= 12 && hour < 18) {
      afternoonWatchTime += seconds;
    } else if (hour >= 18 && hour < 22) {
      eveningWatchTime += seconds;
    } else {
      nightWatchTime += seconds;
    }
  });

  // Content decades
  const decadeCounts: Record<string, { plays: Set<string>; time: number }> = {};
  videoHistory.forEach((h) => {
    if (h.year) {
      const decade = `${Math.floor(h.year / 10) * 10}s`;
      if (!decadeCounts[decade]) {
        decadeCounts[decade] = { plays: new Set(), time: 0 };
      }
      decadeCounts[decade].plays.add(playKey(h));
      decadeCounts[decade].time += getSessionSeconds(h);
    }
  });
  const contentDecades = Object.entries(decadeCounts)
    .sort((a, b) => b[1].time - a[1].time)
    .slice(0, 5)
    .map(([decade, data]) => ({ decade, count: data.plays.size, watchTime: data.time }));

  // Comfort watch: the show or movie with the most time spent rewatching, i.e. on episodes and
  // movies the viewer had already finished (before the period, or earlier in it). Counting
  // time rather than finishes means a show returned to again and again beats a movie seen
  // twice, and a viewing spread over several sittings isn't mistaken for a rewatch.
  type Rewatched = { title: string; type: "movie" | "show"; thumb: string; time: number; items: Set<number>; users: Set<number> };
  const finishedViewings = new Set(options.finishedBefore);
  const rewatchedTitles = new Map<string, Rewatched>();
  sortedByDate.forEach((h) => {
    const key = viewingKey(h);
    if (finishedViewings.has(key)) {
      const isShow = h.media_type === "episode";
      const titleKey = isShow ? `s${h.grandparent_rating_key}` : `m${h.rating_key}`;
      let entry = rewatchedTitles.get(titleKey);
      if (!entry) {
        entry = {
          title: (isShow ? h.grandparent_title : h.full_title) || h.title,
          type: isShow ? "show" : "movie",
          thumb: posterOf(h),
          time: 0,
          items: new Set(),
          users: new Set(),
        };
        rewatchedTitles.set(titleKey, entry);
      }
      entry.time += getSessionSeconds(h);
      entry.items.add(h.rating_key);
      entry.users.add(h.user_id);
    }
    if (h.watched_status >= 1) finishedViewings.add(key);
  });
  let comfortEntry: Rewatched | null = null;
  for (const entry of rewatchedTitles.values()) {
    if (entry.time >= MIN_COMFORT_REWATCH_SECONDS && (!comfortEntry || entry.time > comfortEntry.time)) {
      comfortEntry = entry;
    }
  }
  const mostRewatched = comfortEntry
    ? {
        title: comfortEntry.title,
        type: comfortEntry.type,
        rewatchTime: comfortEntry.time,
        episodeCount: comfortEntry.type === "show" ? comfortEntry.items.size : 0,
        userCount: comfortEntry.users.size,
        thumb: comfortEntry.thumb,
      }
    : null;

  // Peak concurrent streams
  let peakConcurrentStreams: WrappedStats["peakConcurrentStreams"] = null;

  const getConcurrencyWindow = (h: WatchHistory) => {
    const started = normalizeEpochSeconds(h.started);
    const stopped = normalizeEpochSeconds(h.stopped);
    const duration = normalizeDurationSeconds(h.duration);

    const start =
      started > 0 ? started : stopped > 0 && duration > 0 ? Math.max(1, stopped - duration) : normalizeEpochSeconds(h.date);

    const rawEnd = stopped > start ? stopped : start + duration;
    const end = rawEnd > start ? rawEnd : 0;

    return start > 0 && end > start ? { start, end } : null;
  };

  const sessionsForConcurrency = videoHistory
    .map(getConcurrencyWindow)
    .filter((s): s is { start: number; end: number } => Boolean(s));

  if (sessionsForConcurrency.length > 0) {
    const events: { time: number; delta: number }[] = [];
    sessionsForConcurrency.forEach((s) => {
      events.push({ time: s.start, delta: 1 });
      events.push({ time: s.end, delta: -1 });
    });

    events.sort((a, b) => a.time - b.time || b.delta - a.delta);

    let currentConcurrent = 0;
    let maxConcurrent = 0;
    let maxTime = 0;

    for (const event of events) {
      currentConcurrent += event.delta;
      if (currentConcurrent > maxConcurrent) {
        maxConcurrent = currentConcurrent;
        maxTime = event.time;
      }
    }

    if (maxConcurrent > 1) {
      const p = zonedParts(maxTime, tz);
      peakConcurrentStreams = {
        count: maxConcurrent,
        date: formatLongDate(p),
        time: `${String(p.hour).padStart(2, "0")}:${String(p.minute).padStart(2, "0")}`,
        timestamp: maxTime,
      };
    }
  }

  return {
    totalWatchTime,
    movieWatchTime,
    activeUsers,
    totalMovies: movieCounts.size,
    totalShows: showCounts.size,
    totalEpisodes,
    topMovie,
    topShow,
    topMovies,
    topShows,
    watchByDay,
    watchByHour,
    watchByMonth,
    watchByYear,
    longestBinge,
    lateNightSessions,
    weekendPercentage,
    mostActiveDay,
    uniqueTitles: uniqueTitles.size,
    avgDailyWatchTime,
    avgSessionLength,
    mostBingedDay,
    earlyBirdSessions,
    platforms,
    firstWatch,
    lastWatch,
    longestStreak,
    totalSessions: videoHistory.length,
    peakHour,
    morningWatchTime,
    afternoonWatchTime,
    eveningWatchTime,
    nightWatchTime,
    topGenres: [],
    topActors: [],
    topDirectors: [],
    contentDecades,
    mostRewatched,
    peakConcurrentStreams,
  };
};

// ============ Genre / actor / director stats ============

export interface CreditsLookupResult {
  genres?: string[];
  actors?: string[];
  directors?: string[];
  /** null or missing when unknown */
  runtimeSeconds?: number | null;
}

// Shorter movies don't count for the top actors and directors: a handful of people made hundreds of
// classic cartoons, and would push everyone else off the lists
const MIN_MOVIE_SECONDS_FOR_PEOPLE = 40 * 60;

type Agg = Map<number, { watchTime: number; users: Set<number> }>;

// Every movie (by rating key) and show (by grandparent rating key), most watched first. Their
// metadata feeds the genre/actor/director stats
export const selectMetadataTargets = (history: WatchHistory[]) => {
  const videoHistory = history.filter((h) => isVideoContent(h.media_type));
  const movieAgg: Agg = new Map();
  const showAgg: Agg = new Map();

  const addToAgg = (map: Agg, key: number, userId: number, duration: number) => {
    const existing = map.get(key);
    if (existing) {
      existing.watchTime += duration;
      existing.users.add(userId);
    } else {
      map.set(key, { watchTime: duration, users: new Set([userId]) });
    }
  };

  videoHistory.forEach((h) => {
    let duration = normalizeDurationSeconds(h.play_duration);

    if (!duration || duration <= 0) {
      const started = normalizeEpochSeconds(h.started);
      const stopped = normalizeEpochSeconds(h.stopped);
      const diff = started > 0 && stopped > started ? stopped - started : 0;
      duration = diff > 0 ? diff : normalizeDurationSeconds(h.duration);
    }

    const userId = Number.isFinite(Number(h.user_id)) ? Number(h.user_id) : 0;

    if (h.media_type === "movie" && h.rating_key) {
      addToAgg(movieAgg, h.rating_key, userId, duration);
    } else if (h.media_type === "episode" && h.grandparent_rating_key) {
      addToAgg(showAgg, h.grandparent_rating_key, userId, duration);
    }
  });

  const movieEntries = [...movieAgg.entries()].sort((a, b) => b[1].watchTime - a[1].watchTime);
  const showEntries = [...showAgg.entries()].sort((a, b) => b[1].watchTime - a[1].watchTime);
  return { movieEntries, showEntries };
};

export const aggregateMetadataStats = (
  history: WatchHistory[],
  lookup: (ratingKey: number) => CreditsLookupResult | null
): Pick<WrappedStats, "topGenres" | "topActors" | "topDirectors"> => {
  const { movieEntries, showEntries } = selectMetadataTargets(history);

  const genreCounts: Record<string, { titles: Set<number>; watchTime: number }> = {};
  const actorCounts: Record<string, { score: number; users: Set<number>; titles: Set<number>; watchTime: number }> = {};
  const directorCounts: Record<string, { score: number; users: Set<number>; titles: Set<number>; watchTime: number }> = {};

  const applyGenres = (ratingKey: number, watchTime: number, meta: CreditsLookupResult) => {
    meta.genres?.forEach((genre) => {
      if (!genreCounts[genre]) genreCounts[genre] = { titles: new Set(), watchTime: 0 };
      genreCounts[genre].titles.add(ratingKey);
      genreCounts[genre].watchTime += watchTime;
    });
  };

  const applyPeople = (ratingKey: number, watchTime: number, users: Set<number>, meta: CreditsLookupResult) => {
    meta.actors?.forEach((actor) => {
      if (!actorCounts[actor]) {
        actorCounts[actor] = { score: 0, users: new Set(), titles: new Set(), watchTime: 0 };
      }
      actorCounts[actor].score += users.size;
      users.forEach((u) => actorCounts[actor].users.add(u));
      actorCounts[actor].titles.add(ratingKey);
      actorCounts[actor].watchTime += watchTime;
    });

    meta.directors?.forEach((director) => {
      if (!directorCounts[director]) {
        directorCounts[director] = { score: 0, users: new Set(), titles: new Set(), watchTime: 0 };
      }
      directorCounts[director].score += users.size;
      users.forEach((u) => directorCounts[director].users.add(u));
      directorCounts[director].titles.add(ratingKey);
      directorCounts[director].watchTime += watchTime;
    });
  };

  for (const [ratingKey, data] of movieEntries) {
    const meta = lookup(ratingKey);
    if (!meta) continue;
    applyGenres(ratingKey, data.watchTime, meta);
    const isShort = !!meta.runtimeSeconds && meta.runtimeSeconds < MIN_MOVIE_SECONDS_FOR_PEOPLE;
    if (!isShort) applyPeople(ratingKey, data.watchTime, data.users, meta);
  }
  for (const [ratingKey, data] of showEntries) {
    const meta = lookup(ratingKey);
    if (!meta) continue;
    applyGenres(ratingKey, data.watchTime, meta);
    applyPeople(ratingKey, data.watchTime, data.users, meta);
  }

  const topGenres = Object.entries(genreCounts)
    .sort((a, b) => b[1].watchTime - a[1].watchTime)
    .slice(0, 8)
    .map(([genre, data]) => ({ genre, count: data.titles.size, watchTime: data.watchTime }));

  const rankPeople = (counts: typeof actorCounts, limit: number) =>
    Object.entries(counts)
      .sort((a, b) => b[1].score - a[1].score || b[1].users.size - a[1].users.size || b[1].watchTime - a[1].watchTime)
      .slice(0, limit)
      .map(([name, data]) => ({
        name,
        count: data.users.size,
        titleCount: data.titles.size,
        score: data.score,
        watchTime: data.watchTime,
      }));

  return { topGenres, topActors: rankPeople(actorCounts, 8), topDirectors: rankPeople(directorCounts, 5) };
};
