// Display helpers for Tautulli data. Stats are computed server-side (see src/lib/stats.ts).

// Poster/thumbnail through the server's image proxy ("landscape" for episode stills and background art)
export const getImageUrl = (thumb: string, shape: "poster" | "landscape" = "poster"): string => {
  if (!thumb) return "";
  const params = new URLSearchParams({ thumb });
  if (shape === "landscape") params.set("shape", "landscape");
  return `/api/image?${params}`;
};

export const formatDuration = (seconds: number): string => {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);

  if (hours >= 24) {
    const days = Math.floor(hours / 24);
    const remainingHours = hours % 24;
    return `${days}d ${remainingHours}h`;
  }

  if (hours > 0) {
    return `${hours}h ${minutes}m`;
  }

  return `${minutes}m`;
};

export const formatHours = (seconds: number): number => {
  return Math.round((seconds / 3600) * 10) / 10;
};

/** The year to show below a month's bar (the past 12 months run into the next year): on the first bar and each January */
export const monthYearLabel = (month: { month: string; year?: number }, index: number): string =>
  month.year !== undefined && (index === 0 || month.month === "Jan") ? String(month.year) : "";
