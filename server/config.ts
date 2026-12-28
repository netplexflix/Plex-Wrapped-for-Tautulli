// Server-side configuration (/data/config.json), including migration of older configs

import crypto from "node:crypto";
import { dataPath, readJson, writeJsonAtomic } from "./storage";
import { DEFAULT_ADMIN_SETTINGS, parseMonthDay, type AccessMode, type AdminSettings, type EmailSettings, type UserLink, type UserPassword } from "@/lib/adminStorage";
import { AUDIO_SLOT_NAMES, AUDIO_SLOTS, type AudioSlot } from "@/lib/audio";
import { parsePublicUrl } from "@/lib/publicUrl";
import { isThemeId } from "@/lib/themes";
import type { PublicConfig } from "@/types/api";

const CONFIG_FILE = dataPath("config.json");

export const DEFAULT_EMAIL_TEMPLATE = `Hi {{friendlyName}},

Your Plex Wrapped for {{serverName}} is ready!

Visit {{appUrl}} to see your personalized viewing statistics.

Your login details:
Username: {{username}}
Password: {{password}}

Enjoy reliving your year in entertainment!

Best regards,
The {{serverName}} Team`;

/** A Tautulli connected besides the main one (`tautulli`); its stats are combined with the main server's */
export interface AdditionalTautulli {
  /** Stable id (1, 2, ...): it namespaces the server's rows and rating keys (see server/servers.ts) */
  id: number;
  url: string;
  apiKey: string;
  machineId?: string;
  name?: string;
}

export interface StoredConfig {
  tautulli?: { url: string; apiKey: string };
  additionalTautulli: AdditionalTautulli[];
  adminPassword?: string; // scrypt hash
  adminPasswordHash?: string; // legacy (pre-2026.09) client-side hash, upgraded on login
  adminSettings: AdminSettings;
  emailSettings: EmailSettings;
  userPasswords: UserPassword[];
  userLinks: UserLink[];
  plexClientId: string;
  plexServer?: { machineId: string; name: string };
  /** Uploaded sounds (stored as /data/custom-<slot>); version = upload time */
  customAudio: Partial<Record<AudioSlot, CustomAudioFile>>;
}

export interface CustomAudioFile {
  fileName: string;
  contentType: string;
  version: number;
}

let config: StoredConfig | null = null;

const ACCESS_MODES: AccessMode[] = ["regular", "discreet", "plex"];

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const normalizeSettings = (raw: any): AdminSettings => {
  const s = raw && typeof raw === "object" ? raw : {};
  const accessMode: AccessMode = ACCESS_MODES.includes(s.accessMode) ? s.accessMode : s.discreetMode ? "discreet" : "regular";
  const time = typeof s.nightlySyncTime === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(s.nightlySyncTime) ? s.nightlySyncTime : DEFAULT_ADMIN_SETTINGS.nightlySyncTime;
  const height = Number(s.logoMaxHeight);
  return {
    accessMode,
    allowAllUsers: Boolean(s.allowAllUsers ?? s.allowAllUsersInDiscreetMode ?? false),
    passwordProtectUsers: Boolean(s.passwordProtectUsers),
    personalLinks: Boolean(s.personalLinks),
    publicUrl: parsePublicUrl(s.publicUrl) ?? "",
    // On by default, but only for new installs: settings saved without it had it off
    normalizeTautulliAnomalies: raw && typeof raw === "object" ? Boolean(s.normalizeTautulliAnomalies) : DEFAULT_ADMIN_SETTINGS.normalizeTautulliAnomalies,
    useCustomTitle: Boolean(s.useCustomTitle),
    customTitle: typeof s.customTitle === "string" && s.customTitle ? s.customTitle.slice(0, 100) : DEFAULT_ADMIN_SETTINGS.customTitle,
    useCustomLogo: Boolean(s.useCustomLogo),
    logoMaxHeight: Number.isFinite(height) && height >= 20 && height <= 400 ? height : DEFAULT_ADMIN_SETTINGS.logoMaxHeight,
    enableGeolocation: Boolean(s.enableGeolocation),
    showLeaderboard: s.showLeaderboard !== false,
    showViewerRank: Boolean(s.showViewerRank),
    nightlySyncTime: time,
    // Not trimmed here: the admin panel saves while typing, trailing spaces included
    appName: typeof s.appName === "string" ? s.appName.slice(0, 60) : DEFAULT_ADMIN_SETTINGS.appName,
    currentYearFrom: parseMonthDay(s.currentYearFrom) ? s.currentYearFrom : DEFAULT_ADMIN_SETTINGS.currentYearFrom,
    musicEnabled: s.musicEnabled !== false,
    musicSource: s.musicSource === "custom" ? "custom" : "default",
    musicStartUnmuted: Boolean(s.musicStartUnmuted),
    unwrapSoundEnabled: s.unwrapSoundEnabled !== false,
    unwrapSoundSource: s.unwrapSoundSource === "custom" ? "custom" : "default",
    // Unknown ids fall back to the default, which also covers "classic" (the default theme's old id)
    theme: isThemeId(s.theme) ? s.theme : DEFAULT_ADMIN_SETTINGS.theme,
  };
};

export const loadConfig = async (): Promise<StoredConfig> => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const raw = await readJson<any>(CONFIG_FILE, {});
  const loaded: StoredConfig = {
    tautulli: raw.tautulli?.url && raw.tautulli?.apiKey ? { url: raw.tautulli.url, apiKey: raw.tautulli.apiKey } : undefined,
    additionalTautulli: (Array.isArray(raw.additionalTautulli) ? raw.additionalTautulli : [])
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      .filter((s: any) => Number.isSafeInteger(s?.id) && s.id > 0 && typeof s.url === "string" && s.url && typeof s.apiKey === "string" && s.apiKey)
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      .map((s: any): AdditionalTautulli => ({
        id: s.id,
        url: s.url,
        apiKey: s.apiKey,
        ...(typeof s.machineId === "string" && s.machineId ? { machineId: s.machineId } : {}),
        ...(typeof s.name === "string" && s.name ? { name: s.name } : {}),
      })),
    adminPassword: raw.adminPassword,
    adminPasswordHash: raw.adminPassword ? undefined : raw.adminPasswordHash,
    adminSettings: normalizeSettings(raw.adminSettings),
    emailSettings: {
      appUrl: raw.emailSettings?.appUrl ?? "",
      serverName: raw.emailSettings?.serverName ?? "Plex Server",
      emailTemplate: raw.emailSettings?.emailTemplate ?? DEFAULT_EMAIL_TEMPLATE,
    },
    userPasswords: Array.isArray(raw.userPasswords) ? raw.userPasswords : [],
    userLinks: (Array.isArray(raw.userLinks) ? raw.userLinks : [])
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      .filter((l: any) => Number.isSafeInteger(l?.userId) && typeof l.code === "string" && l.code)
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      .map((l: any): UserLink => ({ userId: l.userId, code: l.code, enabled: l.enabled !== false })),
    plexClientId: typeof raw.plexClientId === "string" && raw.plexClientId ? raw.plexClientId : crypto.randomUUID(),
    plexServer: raw.plexServer?.machineId ? raw.plexServer : undefined,
    customAudio: Object.fromEntries(
      AUDIO_SLOT_NAMES.flatMap((slot) => {
        const file = raw.customAudio?.[slot];
        if (!Number.isFinite(file?.version) || typeof file?.contentType !== "string") return [];
        return [[slot, { fileName: String(file.fileName || `Custom ${AUDIO_SLOTS[slot].noun}`), contentType: file.contentType, version: file.version }]];
      })
    ),
  };
  // Older versions kept the address of the app with the email settings
  if (raw.adminSettings?.publicUrl === undefined) loaded.adminSettings.publicUrl = parsePublicUrl(loaded.emailSettings.appUrl) ?? "";
  config = loaded;

  // Persist migrations (renamed settings, generated client id) right away
  const migrated = JSON.stringify(raw.adminSettings) !== JSON.stringify(loaded.adminSettings) || raw.plexClientId !== loaded.plexClientId;
  if (migrated) await saveConfig();
  return loaded;
};

export const getConfig = (): StoredConfig => {
  if (!config) throw new Error("Config not loaded");
  return config;
};

export const saveConfig = async (): Promise<void> => {
  await writeJsonAtomic(CONFIG_FILE, getConfig(), true);
};

export const updateConfig = async (mutate: (c: StoredConfig) => void): Promise<StoredConfig> => {
  const c = getConfig();
  mutate(c);
  await saveConfig();
  return c;
};

export const getSettings = () => getConfig().adminSettings;


export const isTautulliConfigured = () => Boolean(getConfig().tautulli);

/** The uploaded file for a slot while it is selected (a missing upload falls back to the default) */
export const selectedCustomAudio = (c: StoredConfig, slot: AudioSlot) =>
  c.adminSettings[AUDIO_SLOTS[slot].sourceSetting] === "custom" ? c.customAudio[slot] : undefined;

export const getPublicConfig = (): PublicConfig => {
  const c = getConfig();
  const { nightlySyncTime, publicUrl, ...settings } = c.adminSettings;
  return {
    configured: Boolean(c.tautulli),
    adminPasswordSet: Boolean(c.adminPassword || c.adminPasswordHash),
    settings,
    plexServerName: c.plexServer?.name ?? null,
    // Not secret: it is also in the Plex sign-in URL. The browser needs it to create login PINs.
    plexClientId: c.adminSettings.accessMode === "plex" ? c.plexClientId : null,
    customAudioVersions: Object.fromEntries(AUDIO_SLOT_NAMES.map((slot) => [slot, selectedCustomAudio(c, slot)?.version ?? null])) as Record<AudioSlot, number | null>,
  };
};
