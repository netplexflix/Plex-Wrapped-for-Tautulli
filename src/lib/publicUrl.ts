// The address visitors open Plex Wrapped on (used for personal links)

/**
 * Turns what the admin typed into an origin like "https://wrapped.example.com", or null when it isn't
 * a web address. Only the origin is kept: the app always runs at the root of its domain.
 */
export const parsePublicUrl = (value: unknown): string | null => {
  if (typeof value !== "string") return null;
  const text = value.trim();
  if (!text || /\s/.test(text)) return null; // Chromium accepts spaces in a host name
  try {
    const url = new URL(/^[a-z][a-z\d+.-]*:\/\//i.test(text) ? text : `https://${text}`);
    if ((url.protocol !== "http:" && url.protocol !== "https:") || !url.hostname) return null;
    return url.origin;
  } catch {
    return null;
  }
};

/** Whether an address most likely only works on the admin's own network */
export const isLocalAddress = (origin: string): boolean => {
  let host: string;
  try {
    host = new URL(origin).hostname.toLowerCase();
  } catch {
    return false;
  }
  if (host.startsWith("[")) return /^\[(::1\]|f[cd]|fe[89ab])/.test(host); // IPv6: loopback, private, link-local
  if (/^\d+\.\d+\.\d+\.\d+$/.test(host)) return /^(127|10|192\.168|169\.254|172\.(1[6-9]|2\d|3[01]))\./.test(host);
  return !host.includes(".") || /\.(local|lan|home|internal|localhost|home\.arpa)$/.test(host);
};
