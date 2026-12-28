import { useCallback, useEffect, useState } from "react";
import { WrappedReport } from "@/components/WrappedReport";
import { BackgroundMusic } from "@/components/BackgroundMusic";
import { AdminPanel } from "@/components/AdminPanel";
import { PlexLogin } from "@/components/PlexLogin";
import { plexLoginErrorMessage, waitForPlexPin } from "@/lib/plexAuth";
import { Button } from "@/components/ui/button";
import { Shield, Sparkles } from "lucide-react";
import { loadPublicConfig } from "@/lib/serverConfig";
import { audioUrl } from "@/lib/audio";
import { api } from "@/lib/api";
import { AmbientBackground } from "@/components/motion/AmbientBackground";
import { KineticText } from "@/components/motion/KineticText";
import type { PublicConfig, SessionInfo } from "@/types/api";
import { toast } from "sonner";

const NO_SESSION: SessionInfo = { viewer: null, isAdmin: false, canViewAnyone: false };
const INVALID_LINK = "This personal link no longer works. Ask the person who sent it for a new one.";

/** Reads a query parameter the server redirected with, and takes it out of the address bar */
const takeQueryParam = (name: string) => {
  const params = new URLSearchParams(window.location.search);
  const value = params.get(name);
  if (value === null) return null;
  params.delete(name);
  const query = params.toString();
  window.history.replaceState(null, "", `${window.location.pathname}${query ? `?${query}` : ""}`);
  return value;
};

export default function Index() {
  const [config, setConfig] = useState<PublicConfig | null>(null);
  const [session, setSession] = useState<SessionInfo>(NO_SESSION);
  const [loading, setLoading] = useState(true);
  const [showAdminPanel, setShowAdminPanel] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);
  const [pinPending, setPinPending] = useState(false);

  const refresh = useCallback(async () => {
    const [nextConfig, nextSession] = await Promise.all([loadPublicConfig(), api.session().catch(() => NO_SESSION)]);
    setConfig(nextConfig);
    setSession(nextSession);
    // Whether the Plex sign-in screen is shown
    return nextConfig.configured && nextConfig.settings.accessMode === "plex" && !nextSession.viewer && !nextSession.isAdmin;
  }, []);

  useEffect(() => {
    const init = async () => {
      const needsPlexLogin = await refresh();
      setLoading(false);

      // A personal link that was reset or turned off (?link=invalid)
      if (takeQueryParam("link") === "invalid") {
        if (needsPlexLogin) setLoginError(INVALID_LINK);
        else toast.error(INVALID_LINK, { duration: 15000 });
      }

      // Returning from a Plex sign-in redirect (?plexPin=<id>)
      const pin = Number(takeQueryParam("plexPin"));
      if (!pin) return;

      setPinPending(true);
      try {
        const result = await waitForPlexPin(pin, () => false);
        if (result === "ok") await refresh();
        else setLoginError("The Plex sign-in expired. Please try again.");
      } catch (error) {
        setLoginError(plexLoginErrorMessage(error));
      } finally {
        setPinPending(false);
      }
    };
    init();
  }, [refresh]);

  const adminPanel = (
    <AdminPanel
      isOpen={showAdminPanel}
      onClose={() => {
        setShowAdminPanel(false);
        refresh();
      }}
    />
  );

  if (loading || !config) {
    return (
      <div className="flex items-center justify-center min-h-screen">
        <AmbientBackground />
        <span className="font-display text-xl font-semibold shimmer-text">Loading Plex Wrapped…</span>
      </div>
    );
  }

  // Rendered first in every screen below, so React keeps the same player (and the song keeps playing) when switching screens
  const music = (
    <BackgroundMusic
      src={config.settings.musicEnabled ? audioUrl("music", config.customAudioVersions.music) : null}
      startUnmuted={config.settings.musicStartUnmuted}
    />
  );

  // Show setup screen if not configured
  if (!config.configured) {
    return (
      <>
        {music}
        <div className="min-h-screen flex items-center justify-center p-4">
          <AmbientBackground />

          <div className="text-center max-w-md relative z-10">
            <div className="inline-flex items-center justify-center w-20 h-20 rounded-2xl gradient-bg mb-6 glow">
              <Sparkles className="w-10 h-10 text-primary" />
            </div>

            <KineticText
              as="h1"
              text="Plex Wrapped"
              gradient
              trigger="mount"
              delay={0.1}
              className="font-display text-5xl md:text-6xl font-extrabold tracking-tighter mb-3"
            />

            <p className="text-muted-foreground text-lg mb-8">
              Plex Wrapped is not configured yet
            </p>

            <Button
              size="lg"
              onClick={() => setShowAdminPanel(true)}
              className="bg-gradient-to-r from-cyan to-pink hover:opacity-90 transition-opacity"
            >
              <Shield className="w-5 h-5 mr-2" />
              Open Admin Panel
            </Button>

            <p className="text-sm text-muted-foreground mt-6">
              Server administrators can configure Tautulli connection
            </p>
          </div>
        </div>

        {adminPanel}
      </>
    );
  }

  // Plex Login mode: sign in first (admins are let through)
  if (config.settings.accessMode === "plex" && !session.viewer && !session.isAdmin) {
    return (
      <>
        {music}
        <PlexLogin
          serverName={config.plexServerName}
          initialError={loginError}
          pending={pinPending}
          onSignedIn={refresh}
          onOpenAdmin={() => setShowAdminPanel(true)}
        />
        {adminPanel}
      </>
    );
  }

  // Remount the report whenever who is viewing (or how) changes, so no state leaks between sessions
  const reportKey = [config.settings.accessMode, session.viewer?.kind, session.viewer?.userId, session.isAdmin, session.canViewAnyone].join(":");

  return (
    <>
      {music}
      <WrappedReport key={reportKey} publicConfig={config} session={session} onRefresh={refresh} />
    </>
  );
}
