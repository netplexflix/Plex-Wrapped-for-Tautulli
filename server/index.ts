// Plex Wrapped for Tautulli - server

import express, { type NextFunction, type Request, type Response } from "express";
import multer from "multer";
import fs from "node:fs/promises";
import path from "node:path";
import { APP_VERSION } from "@/version";
import { isValidPeriod } from "@/lib/stats";
import type { AdminConfig, ApiUser, AudioUploadResponse } from "@/types/api";
import type { UserLink, UserPassword } from "@/lib/adminStorage";
import { dataPath, ensureDataDir } from "./storage";
import { getConfig, getPublicConfig, getSettings, isTautulliConfigured, loadConfig, normalizeSettings, updateConfig, type AdditionalTautulli } from "./config";
import {
  allowAttempt,
  clearAdminSession,
  clearPinCookie,
  clearViewerSession,
  findActiveLink,
  generateLinkCode,
  generatePassword,
  getPinFromCookie,
  getSessionInfo,
  getViewer,
  hashPassword,
  isAdmin,
  loadSessionSecret,
  requireAdmin,
  rotateSessionSecret,
  safeEqual,
  setAdminSession,
  setLinkSession,
  setPinCookie,
  setViewerSession,
  verifyAdminPassword,
} from "./auth";
import { getServerInfo, normalizeTautulliUrl, tautulliImage, TautulliError, type TautulliServerInfo } from "./tautulli";
import { connectedPlexServers, findDuplicate, resolveImagePath } from "./servers";
import { clearHistory, ensureUsers, getUsers, hasHistory, loadHistory } from "./historyStore";
import { clearMetadataCache, clearMetadataFor, loadMetadataCache } from "./metadataCache";
import { clearGeoCache, loadGeoCache } from "./geo";
import { clearAccessLog, describeDevice, getAccessLog, loadAccessLog, recordAccess } from "./accessLog";
import { buildReport, buildReportLocations, clearReportMemo, resolveTimeZone } from "./report";
import { getCacheStatus, maybeRefresh, runPipeline, runPipelineSoon, scheduleNightly, startScheduler } from "./scheduler";
import { buildAuthUrl, checkPin, getAccount, getServerAccess, PlexError, verifyPin } from "./plex";
import { getVersionInfo, startVersionChecks } from "./version";
import { buildManifest, deleteAppIcons, getAppIconVersion, isAppIconName, loadAppIcons, readAppIcon, renderIndexHtml, saveAppIcons } from "./pwa";
import { APP_ICON_VARIANTS } from "@/lib/appIcons";
import { AUDIO_SLOT_NAMES, isAudioSlot, MAX_AUDIO_SIZE, type AudioSlot } from "@/lib/audio";
import { customAudioFile, deleteCustomAudio, loadCustomAudio, saveCustomAudio } from "./audio";

const LOGO_FILE = dataPath("custom-logo.png");
const STATIC_DIR = path.resolve(process.env.STATIC_DIR || "dist");
const PORT = Number(process.env.PORT) || 2025;

const app = express();
// Trust reverse proxies on private networks (Docker, LAN) for req.secure / req.ip
app.set("trust proxy", "loopback, linklocal, uniquelocal");
app.disable("x-powered-by");
app.use(express.json({ limit: "1mb" }));

const api = express.Router();
api.use((_req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
});

const fail = (res: Response, status: number, error: string, extra: Record<string, unknown> = {}) => {
  res.status(status).json({ error, ...extra });
};

const toApiUser = (u: ReturnType<typeof getUsers>[number], withEmail: boolean): ApiUser => ({
  user_id: u.user_id,
  username: u.username,
  friendly_name: u.friendly_name,
  thumb: u.thumb,
  ...(withEmail ? { email: u.email } : {}),
});

// ============ Public ============

api.get("/public-config", (_req, res) => {
  res.json(getPublicConfig());
});

api.get("/session", (req, res) => {
  res.json(getSessionInfo(req));
});

api.post("/auth/logout", (_req, res) => {
  clearViewerSession(res);
  res.json({ success: true });
});

const logoContentType = (buf: Buffer) => {
  const head = buf.subarray(0, 64).toString("utf8").trimStart();
  if (head.startsWith("<")) return "image/svg+xml";
  if (buf[0] === 0xff && buf[1] === 0xd8) return "image/jpeg";
  if (buf.subarray(0, 4).toString() === "RIFF" && buf.subarray(8, 12).toString() === "WEBP") return "image/webp";
  return "image/png";
};

api.get("/logo", async (_req, res) => {
  try {
    const logo = await fs.readFile(LOGO_FILE);
    res.set("Content-Type", logoContentType(logo));
    res.set("Cache-Control", "public, max-age=3600");
    res.set("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'");
    res.send(logo);
  } catch {
    fail(res, 404, "No custom logo found");
  }
});

api.get("/logo/exists", async (_req, res) => {
  try {
    await fs.access(LOGO_FILE);
    res.json({ exists: true });
  } catch {
    res.json({ exists: false });
  }
});

// Uploaded app (PWA) icons; the defaults are static files in /icons
api.get("/pwa/icon/:file", async (req, res) => {
  const name = req.params.file.replace(/\.png$/, "");
  if (!isAppIconName(name) || getAppIconVersion() === null) return fail(res, 404, "No custom app icon");
  try {
    const icon = await readAppIcon(name);
    res.set("Content-Type", "image/png");
    res.set("Cache-Control", "public, max-age=86400");
    res.set("Content-Security-Policy", "default-src 'none'");
    res.send(icon);
  } catch {
    fail(res, 404, "No custom app icon");
  }
});

// Uploaded sounds; the defaults are static files in /audio.
// sendFile handles Range requests, which Safari needs to play audio.
api.get("/audio/:slot", (req, res) => {
  const slot = req.params.slot;
  const upload = isAudioSlot(slot) ? getConfig().customAudio[slot] : undefined;
  if (!upload) return fail(res, 404, "No custom sound");
  res.set("Content-Type", upload.contentType);
  res.set("Cache-Control", "public, max-age=86400");
  res.set("Content-Security-Policy", "default-src 'none'");
  res.sendFile(customAudioFile(slot as AudioSlot), (error) => {
    if (error && !res.headersSent) fail(res, 404, "No custom sound");
  });
});

// ============ Plex login ============

// The browser creates the PIN on plex.tv (see server/plex.ts) and registers it here
api.post("/auth/plex/pin", async (req, res) => {
  if (getSettings().accessMode !== "plex") return fail(res, 404, "Plex login is not enabled");
  if (!getConfig().plexServer) return fail(res, 503, "The Plex server has not been identified yet. Ask the admin to reconnect Tautulli.");
  if (!allowAttempt(req, "plex-pin")) return fail(res, 429, "Too many attempts, please wait a minute");

  const id = Number(req.body?.id);
  const code = req.body?.code;
  if (!Number.isSafeInteger(id) || id <= 0 || typeof code !== "string" || !code || code.length > 128) {
    return fail(res, 400, "Invalid Plex login request");
  }
  if (!(await verifyPin(id, code))) return fail(res, 400, "This login attempt has expired. Please try again.");

  // Redirect mode: send the user back here afterwards (same host only)
  let forwardBase: URL | null = null;
  if (typeof req.body?.forwardUrl === "string") {
    try {
      const url = new URL(req.body.forwardUrl);
      if ((url.protocol === "http:" || url.protocol === "https:") && url.host === req.get("host")) forwardBase = url;
    } catch {
      // ignore invalid forward URLs
    }
  }

  let forwardUrl: string | undefined;
  if (forwardBase) {
    forwardBase.search = "";
    forwardBase.hash = "";
    forwardBase.searchParams.set("plexPin", String(id));
    forwardUrl = forwardBase.toString();
  }
  setPinCookie(req, res, id);
  res.json({ id, authUrl: buildAuthUrl(code, forwardUrl) });
});

api.get("/auth/plex/pin/:id", async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || getPinFromCookie(req) !== id) {
    return fail(res, 403, "This login attempt has expired. Please try again.", { status: "expired" });
  }
  const servers = connectedPlexServers();
  if (getSettings().accessMode !== "plex" || !getConfig().plexServer) return fail(res, 404, "Plex login is not enabled");

  const { token, expired } = await checkPin(id);
  if (!token) {
    if (expired) clearPinCookie(res);
    return res.json({ status: expired ? "expired" : "pending" });
  }

  clearPinCookie(res);
  const account = await getAccount(token);
  const access = await getServerAccess(token, servers.map((s) => s.machineId));
  if (!access.hasAccess) {
    const serverName = servers.map((s) => s.name).join(" or ") || "this Plex server";
    return fail(res, 403, `Your Plex account (${account.username || account.title}) doesn't have access to ${serverName}.`, { status: "denied" });
  }

  // Tautulli user ids are Plex account ids; fall back to username/email matching
  const users = await ensureUsers();
  const lower = (s: string | undefined) => (s || "").toLowerCase();
  const tautulliUser =
    users.find((u) => u.user_id === account.id) ||
    users.find((u) => lower(u.username) && lower(u.username) === lower(account.username)) ||
    users.find((u) => lower(u.email) && lower(u.email) === lower(account.email));

  setViewerSession(req, res, {
    kind: "plex",
    userId: tautulliUser?.user_id ?? account.id,
    name: tautulliUser?.friendly_name || account.title || account.username,
    thumb: account.thumb,
    owner: access.owned,
  });
  res.json({ status: "ok" });
});

// ============ Discreet mode ============

api.get("/users/lookup", async (req, res) => {
  const settings = getSettings();
  if (settings.accessMode !== "discreet") return fail(res, 404, "Not available");
  if (!allowAttempt(req, "lookup")) return fail(res, 429, "Too many attempts, please wait a minute");
  const username = String(req.query.username || "").trim().toLowerCase();
  const users = await ensureUsers();
  const user = username ? users.find((u) => u.username.toLowerCase() === username) : undefined;
  if (!user) return fail(res, 404, "User not found");
  res.json({ userId: user.user_id, friendlyName: user.friendly_name || user.username, needsPassword: settings.passwordProtectUsers });
});

api.post("/auth/password", (req, res) => {
  const settings = getSettings();
  if (settings.accessMode !== "discreet" || !settings.passwordProtectUsers) return fail(res, 404, "Not available");
  if (!allowAttempt(req, "user-password")) return fail(res, 429, "Too many attempts, please wait a minute");
  const userId = Number(req.body?.userId);
  const password = String(req.body?.password ?? "");
  const stored = getConfig().userPasswords.find((p) => p.userId === userId);
  if (!stored || !safeEqual(stored.password, password)) return fail(res, 401, "Incorrect password");
  setViewerSession(req, res, { kind: "password", userId, name: stored.friendlyName || stored.username });
  res.json({ success: true });
});

// ============ Users & reports ============

api.get("/users", async (req, res) => {
  const session = getSessionInfo(req);
  if (!session.canViewAnyone) return fail(res, 403, "Not allowed");
  const users = await ensureUsers();
  res.json(users.map((u) => toApiUser(u, session.isAdmin)));
});

/** Resolves which user's stats may be shown (null = everyone); sends an error response and returns undefined if not allowed */
const resolveTarget = (req: Request, res: Response): number | null | undefined => {
  const settings = getSettings();
  const session = getSessionInfo(req);
  const param = String(req.query.user ?? "all");

  if (settings.accessMode === "plex" && !session.viewer && !session.isAdmin) {
    fail(res, 401, "Sign in with Plex to view stats", { needsLogin: true });
    return undefined;
  }
  if (param === "me") {
    if (!session.viewer) {
      fail(res, 400, "Not signed in");
      return undefined;
    }
    return session.viewer.userId;
  }
  if (param === "all") {
    if (session.canViewAnyone || settings.allowAllUsers) return null;
    fail(res, 403, "Viewing everyone's stats is disabled");
    return undefined;
  }

  const id = Number(param);
  if (!Number.isInteger(id)) {
    fail(res, 400, "Invalid user");
    return undefined;
  }
  if (session.canViewAnyone || session.viewer?.userId === id) return id;
  if (settings.accessMode === "discreet") {
    if (!settings.passwordProtectUsers) return id;
    fail(res, 401, "Password required", { needsPassword: true });
    return undefined;
  }
  fail(res, 403, "You can only view your own stats");
  return undefined;
};

const reportParams = (req: Request, res: Response) => {
  if (!isTautulliConfigured()) {
    fail(res, 400, "Plex Wrapped is not configured yet");
    return null;
  }
  const target = resolveTarget(req, res);
  if (target === undefined) return null;
  const period = String(req.query.period ?? "");
  if (!isValidPeriod(period)) {
    fail(res, 400, "Invalid period");
    return null;
  }
  if (!hasHistory()) {
    runPipeline("full");
    const status = getCacheStatus();
    res.status(503).json({ building: true, rows: status.progress?.done ?? 0, phase: status.phase || "Starting" });
    return null;
  }
  return { target, period, tz: resolveTimeZone(req.query.tz) };
};

const userName = (id: number | null) => {
  if (id === null) return "All Users";
  const user = getUsers().find((u) => u.user_id === id);
  return user?.friendly_name || user?.username || `User ${id}`;
};

/** Access log: the signed-in viewer, otherwise whose stats were opened (Regular mode has no sign-in) */
const logAccess = (req: Request, target: number | null) => {
  const { viewer, isAdmin: admin } = getSessionInfo(req);
  const device = describeDevice(req.get("user-agent"));
  if (viewer && !admin) recordAccess({ userId: viewer.userId, name: viewer.name, device });
  else recordAccess({ userId: target, name: userName(target), device, admin });
};

api.get("/report", async (req, res) => {
  const params = reportParams(req, res);
  if (!params) return;
  res.type("application/json").send(await buildReport(params.target, params.period, params.tz));
  logAccess(req, params.target);
  maybeRefresh();
});

api.get("/report/locations", async (req, res) => {
  if (!getSettings().enableGeolocation) return fail(res, 404, "Streaming locations are disabled");
  const params = reportParams(req, res);
  if (!params) return;
  // Not canViewAnyone: that is everyone in Regular mode. Who watched where and when is for the admin
  // and the server owner; signed-in viewers get the dates of their own sessions.
  const { viewer, isAdmin: admin } = getSessionInfo(req);
  const includeNames = admin || Boolean(viewer?.owner);
  const includeDates = includeNames || (viewer !== null && viewer.userId === params.target);
  res.json(await buildReportLocations(params.target, params.period, params.tz, { includeNames, includeDates }));
});

api.get("/image", async (req, res) => {
  const session = getSessionInfo(req);
  if (getSettings().accessMode === "plex" && !session.viewer && !session.isAdmin) return fail(res, 401, "Sign in required");
  const thumb = String(req.query.thumb || "");
  if (!thumb.startsWith("/library/") || thumb.includes("..") || thumb.length > 300) return fail(res, 400, "Invalid image");
  try {
    // Posters are portrait; episode stills and background art are landscape
    const [width, height] = req.query.shape === "landscape" ? [480, 270] : [300, 450];
    const source = resolveImagePath(thumb);
    if (!source) return fail(res, 404, "Image not available");
    const image = await tautulliImage(source.path, width, height, source.conn);
    res.set("Content-Type", image.contentType);
    res.set("Cache-Control", "private, max-age=86400");
    res.send(image.buffer);
  } catch {
    fail(res, 404, "Image not available");
  }
});

// ============ Admin ============

api.get("/admin/status", (req, res) => {
  res.json({ passwordSet: getPublicConfig().adminPasswordSet, authenticated: isAdmin(req) });
});

api.post("/admin/setup", async (req, res) => {
  if (getPublicConfig().adminPasswordSet) return fail(res, 409, "An admin password is already set");
  const password = String(req.body?.password ?? "");
  if (password.length < 4) return fail(res, 400, "Password must be at least 4 characters");
  await updateConfig((c) => {
    c.adminPassword = hashPassword(password);
    delete c.adminPasswordHash;
  });
  setAdminSession(req, res);
  res.json({ success: true });
});

api.post("/admin/login", async (req, res) => {
  if (!allowAttempt(req, "admin-login")) return fail(res, 429, "Too many attempts, please wait a minute");
  const password = String(req.body?.password ?? "");
  const result = verifyAdminPassword(password);
  if (!result) return fail(res, 401, "Incorrect password");
  if (result === "upgrade") {
    await updateConfig((c) => {
      c.adminPassword = hashPassword(password);
      delete c.adminPasswordHash;
    });
  }
  setAdminSession(req, res);
  res.json({ success: true });
});

api.post("/admin/logout", (_req, res) => {
  clearAdminSession(res);
  res.json({ success: true });
});

const admin = express.Router();
admin.use(requireAdmin);

admin.get("/config", (_req, res) => {
  const c = getConfig();
  const body: AdminConfig = {
    tautulli: c.tautulli ?? null,
    additionalTautulli: c.additionalTautulli.map((s) => ({ id: s.id, url: s.url, apiKey: s.apiKey, name: s.name ?? null })),
    settings: c.adminSettings,
    emailSettings: c.emailSettings,
    userPasswords: c.userPasswords,
    userLinks: c.userLinks,
    plexServer: c.plexServer ?? null,
    appIconVersion: getAppIconVersion(),
    customAudio: Object.fromEntries(
      AUDIO_SLOT_NAMES.map((slot) => {
        const upload = c.customAudio[slot];
        return [slot, upload ? { fileName: upload.fileName, version: upload.version } : null];
      })
    ) as AdminConfig["customAudio"],
  };
  res.json(body);
});

admin.put("/settings", async (req, res) => {
  const current = getSettings();
  const next = normalizeSettings({ ...current, ...(req.body || {}) });
  if (next.accessMode === "plex" && !getConfig().plexServer) {
    return fail(res, 400, "Connect Tautulli first so your Plex server can be identified.");
  }
  await updateConfig((c) => {
    c.adminSettings = next;
  });
  if (next.nightlySyncTime !== current.nightlySyncTime) scheduleNightly();
  // Only settings that change the numbers invalidate the prepared reports
  const reportsChanged =
    next.normalizeTautulliAnomalies !== current.normalizeTautulliAnomalies || next.showLeaderboard !== current.showLeaderboard;
  if (reportsChanged) clearReportMemo();
  const needsWarmup = reportsChanged || (next.enableGeolocation && !current.enableGeolocation);
  if (needsWarmup && hasHistory()) runPipeline("incremental");
  res.json(next);
});

const upsertUserPassword = (list: UserPassword[], entry: UserPassword) => {
  const idx = list.findIndex((p) => p.userId === entry.userId);
  if (idx >= 0) list[idx] = { ...list[idx], ...entry };
  else list.push(entry);
};

admin.put("/user-passwords/:userId", async (req, res) => {
  const userId = Number(req.params.userId);
  const user = (await ensureUsers()).find((u) => u.user_id === userId);
  if (!user) return fail(res, 404, "User not found");
  const password = req.body?.password === undefined ? generatePassword() : String(req.body.password);
  if (password.length < 4) return fail(res, 400, "Password must be at least 4 characters");
  const c = await updateConfig((cfg) => {
    upsertUserPassword(cfg.userPasswords, { userId, username: user.username, friendlyName: user.friendly_name, email: user.email || undefined, password });
  });
  res.json(c.userPasswords);
});

admin.post("/user-passwords/generate-missing", async (_req, res) => {
  const users = await ensureUsers();
  const c = await updateConfig((cfg) => {
    for (const user of users) {
      if (!cfg.userPasswords.some((p) => p.userId === user.user_id)) {
        cfg.userPasswords.push({ userId: user.user_id, username: user.username, friendlyName: user.friendly_name, email: user.email || undefined, password: generatePassword() });
      }
    }
  });
  res.json(c.userPasswords);
});

// Personal links: every user gets one, also those who join later
admin.post("/user-links/generate-missing", async (_req, res) => {
  const users = await ensureUsers();
  const isMissing = (userId: number) => !getConfig().userLinks.some((l) => l.userId === userId);
  if (users.some((u) => isMissing(u.user_id))) {
    await updateConfig((c) => {
      for (const { user_id: userId } of users) {
        if (isMissing(userId)) c.userLinks.push({ userId, code: generateLinkCode(), enabled: true });
      }
    });
  }
  res.json(getConfig().userLinks);
});

admin.put("/user-links/:userId", async (req, res) => {
  const userId = Number(req.params.userId);
  if (!getConfig().userLinks.some((l) => l.userId === userId)) return fail(res, 404, "User not found");
  const { enabled, reset } = req.body ?? {};
  const change: Partial<UserLink> = {
    ...(typeof enabled === "boolean" ? { enabled } : {}),
    ...(reset === true ? { code: generateLinkCode() } : {}),
  };
  const c = await updateConfig((cfg) => {
    cfg.userLinks = cfg.userLinks.map((l) => (l.userId === userId ? { ...l, ...change } : l));
  });
  res.json(c.userLinks);
});

/** Checks the URL and API key in the request body; sends an error response and returns null when they don't work */
const testConnection = async (req: Request, res: Response) => {
  const url = String(req.body?.url ?? "").trim();
  const apiKey = String(req.body?.apiKey ?? "").trim();
  if (!url || !apiKey) {
    fail(res, 400, "Please enter both URL and API key");
    return null;
  }
  const conn = { url: normalizeTautulliUrl(url), apiKey };
  try {
    return { conn, info: await getServerInfo(conn) };
  } catch (error) {
    const err = error as TautulliError;
    fail(res, 400, err.message || "Failed to connect", { hint: err.hint });
    return null;
  }
};

/** Sends an error response when the Plex server is already connected through another Tautulli (its history would count twice) */
const refuseDuplicate = (res: Response, info: TautulliServerInfo, exceptId: number) => {
  const other = findDuplicate(info.pms_identifier, exceptId);
  if (other) fail(res, 409, `This Plex server is already connected (${other}).`);
  return Boolean(other);
};

const plexServerOf = (info: TautulliServerInfo) =>
  info.pms_identifier ? { machineId: info.pms_identifier, name: info.pms_name || "Plex Server" } : {};

// The main connection
admin.post("/tautulli/test", async (req, res) => {
  const tested = await testConnection(req, res);
  if (!tested || refuseDuplicate(res, tested.info, 0)) return;
  const { conn, info } = tested;
  const previous = getConfig().tautulli;
  const changed = !previous || previous.url !== conn.url || previous.apiKey !== conn.apiKey;
  await updateConfig((c) => {
    c.tautulli = conn;
    if (info.pms_identifier) c.plexServer = { machineId: info.pms_identifier, name: info.pms_name || "Plex Server" };
  });
  runPipeline(changed || !hasHistory() ? "full" : "incremental");
  res.json({ success: true, serverName: info.pms_name || null });
});

// Additional servers: their history is combined with the main connection's.
// Each gets a new id; the next sync reads its history and drops that of removed servers.
const nextServerId = () => Math.max(0, ...getConfig().additionalTautulli.map((s) => s.id)) + 1;

admin.post("/tautulli/servers", async (req, res) => {
  if (!isTautulliConfigured()) return fail(res, 400, "Connect the main Tautulli server first");
  const tested = await testConnection(req, res);
  if (!tested || refuseDuplicate(res, tested.info, -1)) return;
  const id = nextServerId();
  await clearMetadataFor(id); // in case anything of a removed server with this id is left
  await updateConfig((c) => {
    c.additionalTautulli.push({ id, ...tested.conn, ...plexServerOf(tested.info) });
  });
  runPipelineSoon("incremental");
  res.json({ success: true, serverName: tested.info.pms_name || null });
});

admin.put("/tautulli/servers/:id", async (req, res) => {
  const id = Number(req.params.id);
  if (!getConfig().additionalTautulli.some((s) => s.id === id)) return fail(res, 404, "Server not found");
  const tested = await testConnection(req, res);
  if (!tested || refuseDuplicate(res, tested.info, id)) return;
  const list = getConfig().additionalTautulli;
  const index = list.findIndex((s) => s.id === id);
  if (index < 0) return fail(res, 404, "Server not found");
  // Pointed at another Plex server: it starts over under a new id, so the old server's history is dropped
  const previousMachineId = list[index].machineId;
  const replaced = Boolean(previousMachineId && tested.info.pms_identifier && previousMachineId !== tested.info.pms_identifier);
  const nextId = replaced ? nextServerId() : id;
  if (replaced) await Promise.all([clearMetadataFor(id), clearMetadataFor(nextId)]);
  const entry: AdditionalTautulli = { id: nextId, ...tested.conn, ...plexServerOf(tested.info) };
  await updateConfig((c) => {
    c.additionalTautulli = c.additionalTautulli.map((s) => (s.id === id ? entry : s));
  });
  runPipelineSoon("incremental");
  res.json({ success: true, serverName: tested.info.pms_name || null });
});

admin.delete("/tautulli/servers/:id", async (req, res) => {
  const id = Number(req.params.id);
  if (!getConfig().additionalTautulli.some((s) => s.id === id)) return fail(res, 404, "Server not found");
  await updateConfig((c) => {
    c.additionalTautulli = c.additionalTautulli.filter((s) => s.id !== id);
  });
  await clearMetadataFor(id);
  runPipelineSoon("incremental");
  res.json({ success: true });
});

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const allowed = ["image/png", "image/jpeg", "image/webp", "image/svg+xml"];
    if (allowed.includes(file.mimetype)) cb(null, true);
    else cb(new Error("Invalid file type. Only PNG, JPEG, WebP, and SVG are allowed."));
  },
});

admin.post("/logo", upload.single("logo"), async (req, res) => {
  if (!req.file) return fail(res, 400, "No file uploaded");
  await fs.writeFile(LOGO_FILE, req.file.buffer);
  res.json({ success: true });
});

admin.delete("/logo", async (_req, res) => {
  await fs.rm(LOGO_FILE, { force: true });
  res.json({ success: true });
});

// The admin panel resizes the chosen image into every variant and uploads them as PNGs
const iconUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 4 * 1024 * 1024, files: APP_ICON_VARIANTS.length },
  fileFilter: (_req, file, cb) => {
    if (file.mimetype === "image/png") cb(null, true);
    else cb(new Error("Invalid file type. App icons must be PNG."));
  },
});

admin.post("/app-icon", iconUpload.fields(APP_ICON_VARIANTS.map((v) => ({ name: v.name, maxCount: 1 }))), async (req, res) => {
  const uploaded = (req.files ?? {}) as Record<string, Express.Multer.File[]>;
  const files = Object.fromEntries(Object.entries(uploaded).map(([name, list]) => [name, list[0]?.buffer]));
  const error = await saveAppIcons(files);
  if (error) return fail(res, 400, error);
  res.json({ version: getAppIconVersion() });
});

admin.delete("/app-icon", async (_req, res) => {
  await deleteAppIcons();
  res.json({ success: true });
});

const requireAudioSlot = (req: Request, res: Response, next: NextFunction) => {
  if (isAudioSlot(String(req.params.slot))) next();
  else fail(res, 404, "Unknown sound");
};

// Checked by content instead of MIME type, which browsers report inconsistently for audio
const audioUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_AUDIO_SIZE, files: 1 },
});

admin.post("/audio/:slot", requireAudioSlot, audioUpload.single("file"), async (req, res) => {
  const slot = req.params.slot as AudioSlot;
  if (!req.file) return fail(res, 400, "No file uploaded");
  // The name is sent as its own field, since multer decodes file names as latin1
  const error = await saveCustomAudio(slot, req.file.buffer, String(req.body?.name || req.file.originalname));
  if (error) return fail(res, 400, error);
  const { fileName, version } = getConfig().customAudio[slot]!;
  const body: AudioUploadResponse = { customAudio: { fileName, version }, settings: getSettings() };
  res.json(body);
});

admin.delete("/audio/:slot", requireAudioSlot, async (req, res) => {
  await deleteCustomAudio(req.params.slot as AudioSlot);
  res.json({ settings: getSettings() });
});

admin.get("/cache/status", (_req, res) => {
  res.json(getCacheStatus());
});

admin.post("/cache/sync", (req, res) => {
  if (!isTautulliConfigured()) return fail(res, 400, "Tautulli is not configured");
  runPipeline(req.body?.full ? "full" : "incremental");
  res.json(getCacheStatus());
});

admin.post("/cache/clear", async (req, res) => {
  const target = String(req.body?.target ?? "");
  if (target === "metadata") await clearMetadataCache();
  else if (target === "geolocation") await clearGeoCache();
  else if (target === "history") await clearHistory();
  else return fail(res, 400, "Unknown cache");
  clearReportMemo();
  if (target === "history" && isTautulliConfigured()) runPipeline("full");
  res.json(getCacheStatus());
});

admin.get("/access-log", (_req, res) => {
  res.json(getAccessLog());
});

admin.delete("/access-log", async (_req, res) => {
  await clearAccessLog();
  res.json({ success: true });
});

admin.post("/sessions/revoke", async (req, res) => {
  await rotateSessionSecret();
  setAdminSession(req, res); // keep the current admin signed in
  res.json({ success: true });
});

admin.get("/version", async (_req, res) => {
  res.json(await getVersionInfo());
});

api.use("/admin", admin);

api.use((_req, res) => fail(res, 404, "Not found"));

api.use((error: Error, _req: Request, res: Response, _next: NextFunction) => {
  if (error instanceof TautulliError || error instanceof PlexError) return fail(res, error.status, error.message, { hint: (error as TautulliError).hint });
  if (error instanceof multer.MulterError || /Invalid file type/.test(error.message)) return fail(res, 400, error.message);
  if ((error as { type?: string }).type === "entity.parse.failed") return fail(res, 400, "Invalid JSON");
  console.error("[API] Unhandled error:", error);
  fail(res, 500, "Internal server error");
});

app.use("/api", api);

// ============ Web app ============

app.get("/manifest.webmanifest", (_req, res) => {
  res.set("Cache-Control", "no-cache");
  res.type("application/manifest+json").send(JSON.stringify(buildManifest(getSettings())));
});

// Personal links: sign the visitor in and continue to the report. The redirect also takes the code out of
// the address bar. Not rate limited: the codes can't be guessed, and behind some reverse proxies all
// visitors share one address.
app.get("/u/:code", async (req, res) => {
  res.set({ "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" });
  const link = findActiveLink(req.params.code);
  // Only for users who are still listed, since the admin can't turn off the links of others
  const user = link && (await ensureUsers()).find((u) => u.user_id === link.userId);
  if (!link || !user) return res.redirect("/?link=invalid");
  // Already signed in with Plex as this user: keep that session, which can have owner rights
  const viewer = getViewer(req);
  if (viewer?.kind !== "plex" || viewer.userId !== link.userId) setLinkSession(req, res, link, user.friendly_name || user.username);
  res.redirect("/");
});

// index.html carries the app name and icons, so it is rendered instead of served as-is
const sendIndex = async (_req: Request, res: Response) => {
  let template: string;
  try {
    template = await fs.readFile(path.join(STATIC_DIR, "index.html"), "utf8");
  } catch {
    return res.status(404).type("text/plain").send("The web app has not been built (npm run build)");
  }
  res.set("Cache-Control", "no-cache");
  res.type("html").send(renderIndexHtml(template, getSettings()));
};

app.get("/index.html", sendIndex);
app.use(express.static(STATIC_DIR, { index: false }));
app.use(sendIndex);

const start = async () => {
  await ensureDataDir();
  await loadConfig();
  await loadSessionSecret();
  await Promise.all([loadHistory(), loadMetadataCache(), loadGeoCache(), loadAccessLog(), loadAppIcons(), loadCustomAudio()]);
  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Plex Wrapped ${APP_VERSION} running on port ${PORT} (data: ${dataPath("")})`);
  });
  startScheduler();
  startVersionChecks();
};

start().catch((error) => {
  console.error("Failed to start:", error);
  process.exit(1);
});
