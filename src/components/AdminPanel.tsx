import { useState, useEffect, useRef, useCallback } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { Shield, Eye, EyeOff, Lock, RefreshCw, Copy, Check, X, Users, Settings2, AlertCircle, Server, Loader2, Image, Upload, Trash2, Trophy, Medal, Globe, Database, LogOut, ExternalLink, MonitorSmartphone, CalendarDays, Music, Gift, Palette, ScrollText, Plus, Link } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Slider } from "@/components/ui/slider";
import { AccessMode, AdminSettings, DAYS_IN_MONTH, DEFAULT_ADMIN_SETTINGS, UserLink, UserPassword, formatMonthDay, getDisplayTitle, parseMonthDay } from "@/lib/adminStorage";
import { getDefaultYear } from "./YearSelector";
import { customAppIconUrl, defaultAppIconUrl } from "@/lib/appIcons";
import { renderAppIcons } from "@/lib/pwa";
import { AUDIO_SLOTS, type AudioSlot } from "@/lib/audio";
import { AudioSetting } from "./AudioSetting";
import { pauseBackgroundMusic } from "@/lib/sounds";
import { ImageExportDialog } from "./ImageExportDialog";
import { TautulliConnectionCard } from "./TautulliConnectionCard";
import { LocalAddressWarning, PublicUrlSetting } from "./PublicUrlSetting";
import { copyText } from "@/lib/clipboard";
import { checkLogoExists, getLogoUrl, setCachedSettings } from "@/lib/serverConfig";
import { THEMES, THEME_IDS, type ThemeId } from "@/lib/themes";
import { applyTheme } from "@/lib/applyTheme";
import { api, ApiError } from "@/lib/api";
import type { AccessLogEntry, AdditionalTautulliInfo, AdminConfig, ApiUser, CacheStatus, CustomAudioInfo, VersionInfo } from "@/types/api";
import { APP_VERSION } from "@/version";
import { toast } from "sonner";

interface AdminPanelProps {
  isOpen: boolean;
  onClose: () => void;
}

type View = "loading" | "setup" | "login" | "panel";

const ACCESS_MODES: { value: AccessMode; label: string; description: string }[] = [
  { value: "regular", label: "Regular", description: "Anyone with the link can pick any user from a dropdown" },
  { value: "discreet", label: "Discreet Mode", description: "Replace the user dropdown with a username input field" },
  { value: "plex", label: "Plex Login", description: "Viewers sign in with their Plex account and only see their own stats" },
];

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

const formatTime = (ms: number | null) => (ms ? new Date(ms).toLocaleString() : "Never");

const VersionBadge = ({ version }: { version: VersionInfo | null }) => {
  const base = "text-xs font-normal px-2 py-0.5 rounded-full";
  if (!version) return <span className={`${base} bg-muted text-muted-foreground`}>{APP_VERSION}</span>;
  switch (version.status) {
    case "update-available":
      return (
        <a
          href={version.releaseUrl}
          target="_blank"
          rel="noopener noreferrer"
          className={`${base} bg-amber-500/20 text-amber-400 hover:bg-amber-500/30 inline-flex items-center gap-1`}
        >
          {version.current} · Update available: {version.latest}
          <ExternalLink className="w-3 h-3" />
        </a>
      );
    case "up-to-date":
      return <span className={`${base} bg-green/20 text-green`}>{version.current} · Up to date</span>;
    case "develop":
      return <span className={`${base} bg-purple/20 text-purple`}>{version.current} · Develop Build</span>;
    default:
      return <span className={`${base} bg-muted text-muted-foreground`}>{version.current} · Couldn't check for updates</span>;
  }
};

export const AdminPanel = ({ isOpen, onClose }: AdminPanelProps) => {
  const [view, setView] = useState<View>("loading");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);

  const [settings, setSettings] = useState<AdminSettings>(DEFAULT_ADMIN_SETTINGS);
  const [plexServer, setPlexServer] = useState<AdminConfig["plexServer"]>(null);
  const [users, setUsers] = useState<ApiUser[]>([]);
  const [userPasswords, setUserPasswords] = useState<UserPassword[]>([]);
  const [editingUserId, setEditingUserId] = useState<number | null>(null);
  const [newPassword, setNewPassword] = useState("");
  const [userLinks, setUserLinks] = useState<UserLink[]>([]);
  // What was just copied: "password:<user id>" or "link:<user id>"
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [version, setVersion] = useState<VersionInfo | null>(null);
  const [cacheStatus, setCacheStatus] = useState<CacheStatus | null>(null);
  const [accessLog, setAccessLog] = useState<AccessLogEntry[] | null>(null);

  // Tautulli connections: the main one, and additional servers whose stats are combined with it
  const [tautulli, setTautulli] = useState<AdminConfig["tautulli"]>(null);
  const [additionalTautulli, setAdditionalTautulli] = useState<AdditionalTautulliInfo[]>([]);
  const [addingServer, setAddingServer] = useState(false);
  const connected = Boolean(tautulli);

  // Image Export state
  const [showImageExport, setShowImageExport] = useState(false);

  // Logo state
  const [logoExists, setLogoExists] = useState(false);
  const [logoPreviewUrl, setLogoPreviewUrl] = useState<string>("");
  const [isUploadingLogo, setIsUploadingLogo] = useState(false);
  const logoInputRef = useRef<HTMLInputElement>(null);

  // App (PWA) icon state
  const [appIconVersion, setAppIconVersion] = useState<number | null>(null);
  const [isUploadingIcon, setIsUploadingIcon] = useState(false);
  const iconInputRef = useRef<HTMLInputElement>(null);

  // Uploaded sounds (background music, unwrap sound)
  const [customAudio, setCustomAudio] = useState<AdminConfig["customAudio"]>({ music: null, unwrap: null });
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingPatch = useRef<Partial<AdminSettings>>({});

  const checkLogoStatus = async () => {
    const exists = await checkLogoExists();
    setLogoExists(exists);
    setLogoPreviewUrl(exists ? getLogoUrl() : "");
  };

  const loadPanel = useCallback(async () => {
    const config = await api.admin.config();
    setSettings(config.settings);
    setPlexServer(config.plexServer);
    setUserPasswords(config.userPasswords);
    setUserLinks(config.userLinks);
    setTautulli(config.tautulli);
    setAdditionalTautulli(config.additionalTautulli ?? []);
    setAppIconVersion(config.appIconVersion);
    setCustomAudio(config.customAudio);
    setView("panel");
    checkLogoStatus();
    api.admin.cacheStatus().then(setCacheStatus).catch(() => {});
    api.admin.version().then(setVersion).catch(() => {});
    if (config.tautulli) {
      api.users().then(setUsers).catch(() => setUsers([]));
      // Users who joined since the last time get their link here, so it's ready to copy
      if (config.settings.personalLinks) api.admin.generateMissingLinks().then(setUserLinks).catch(() => {});
    }
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    setView("loading");
    setPassword("");
    setConfirmPassword("");
    api.admin
      .status()
      .then((status) => {
        if (!status.passwordSet) setView("setup");
        else if (status.authenticated) loadPanel().catch(() => setView("login"));
        else setView("login");
      })
      .catch(() => {
        toast.error("Could not reach the server");
        setView("login");
      });
  }, [isOpen, loadPanel]);

  // Keep the cache status fresh while the panel is open (faster while a sync is running)
  const cacheRunning = Boolean(cacheStatus && cacheStatus.state !== "idle");
  useEffect(() => {
    if (!isOpen || view !== "panel") return;
    const interval = setInterval(() => {
      api.admin.cacheStatus().then(setCacheStatus).catch(() => {});
    }, cacheRunning ? 2000 : 10000);
    return () => clearInterval(interval);
  }, [isOpen, view, cacheRunning]);

  // Check for updates again now and then while the panel stays open
  useEffect(() => {
    if (!isOpen || view !== "panel") return;
    const interval = setInterval(() => {
      api.admin.version().then(setVersion).catch(() => {});
    }, 5 * 60 * 1000);
    return () => clearInterval(interval);
  }, [isOpen, view]);

  const handleSetPassword = async () => {
    if (password.length < 4) {
      toast.error("Password must be at least 4 characters");
      return;
    }
    if (password !== confirmPassword) {
      toast.error("Passwords do not match");
      return;
    }
    setBusy(true);
    try {
      await api.admin.setup(password);
      toast.success("Admin password set successfully");
      await loadPanel();
    } catch (error) {
      toast.error((error as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleLogin = async () => {
    setBusy(true);
    try {
      await api.admin.login(password);
      setPassword("");
      await loadPanel();
    } catch (error) {
      toast.error(error instanceof ApiError && error.status === 401 ? "Incorrect password" : (error as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleLogout = async () => {
    await api.admin.logout().catch(() => {});
    onClose();
  };

  const flushSettings = async () => {
    const patch = pendingPatch.current;
    pendingPatch.current = {};
    saveTimer.current = null;
    try {
      const saved = await api.admin.saveSettings(patch);
      setSettings(saved);
      setCachedSettings(saved);
    } catch (error) {
      toast.error((error as Error).message);
      // Re-sync with what the server has
      api.admin
        .config()
        .then((c) => {
          setSettings(c.settings);
          applyTheme(c.settings.theme);
        })
        .catch(() => {});
    }
  };

  const handleSettingChange = <K extends keyof AdminSettings>(key: K, value: AdminSettings[K], debounce = false) => {
    setSettings((prev) => ({ ...prev, [key]: value }));
    // Show a new theme right away, without waiting for the save
    if (key === "theme") applyTheme(value);
    pendingPatch.current = { ...pendingPatch.current, [key]: value };
    if (saveTimer.current) clearTimeout(saveTimer.current);
    if (debounce) saveTimer.current = setTimeout(flushSettings, 500);
    else flushSettings();

    // When enabling password protection, generate passwords for all users
    if (key === "passwordProtectUsers" && value === true) {
      api.admin
        .generateMissingPasswords()
        .then((list) => {
          setUserPasswords(list);
          toast.success("Passwords generated for all users");
        })
        .catch((error) => toast.error((error as Error).message));
    }

    if (key === "personalLinks" && value === true) {
      api.admin
        .generateMissingLinks()
        .then((list) => {
          setUserLinks(list);
          toast.success("Personal links are ready to copy in the Users tab");
        })
        .catch((error) => toast.error((error as Error).message));
    }
  };

  const handleLogoUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;

    // Validate file size (5MB max)
    if (file.size > 5 * 1024 * 1024) {
      toast.error("File size must be less than 5MB");
      return;
    }

    // Validate file type
    const allowedTypes = ['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml'];
    if (!allowedTypes.includes(file.type)) {
      toast.error("Invalid file type. Only PNG, JPEG, WebP, and SVG are allowed.");
      return;
    }

    setIsUploadingLogo(true);
    try {
      await api.admin.uploadLogo(file);
      toast.success("Logo uploaded successfully");
      await checkLogoStatus();
      // Enable custom logo if not already enabled
      if (!settings.useCustomLogo) {
        handleSettingChange('useCustomLogo', true);
      }
    } catch (error) {
      toast.error((error as Error).message || "Failed to upload logo");
    }

    setIsUploadingLogo(false);
    // Reset input
    if (logoInputRef.current) {
      logoInputRef.current.value = "";
    }
  };

  const handleDeleteLogo = async () => {
    try {
      await api.admin.deleteLogo();
      toast.success("Logo deleted successfully");
      setLogoExists(false);
      setLogoPreviewUrl("");
      // Disable custom logo setting
      handleSettingChange('useCustomLogo', false);
    } catch (error) {
      toast.error((error as Error).message || "Failed to delete logo");
    }
  };

  const handleAppIconUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;

    if (file.size > 5 * 1024 * 1024) {
      toast.error("File size must be less than 5MB");
      return;
    }
    if (!['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml'].includes(file.type)) {
      toast.error("Invalid file type. Only PNG, JPEG, WebP, and SVG are allowed.");
      return;
    }

    setIsUploadingIcon(true);
    try {
      // Resized in the browser into every icon size the app needs
      const { icons, lowResolution } = await renderAppIcons(file);
      const { version } = await api.admin.uploadAppIcon(icons);
      setAppIconVersion(version);
      toast.success("App icon updated");
      if (lowResolution) toast.warning("This image is smaller than 512×512, so the icon may look blurry");
    } catch (error) {
      toast.error((error as Error).message || "Failed to update the app icon");
    } finally {
      setIsUploadingIcon(false);
    }
  };

  const handleResetAppIcon = async () => {
    try {
      await api.admin.deleteAppIcon();
      setAppIconVersion(null);
      toast.success("Default app icon restored");
    } catch (error) {
      toast.error((error as Error).message || "Failed to restore the default icon");
    }
  };

  // Uploading or deleting a sound also switches it on the server; only that setting is taken over, so unsaved edits stay
  const handleCustomAudioChange = (slot: AudioSlot, custom: CustomAudioInfo | null, saved: AdminSettings) => {
    const key = AUDIO_SLOTS[slot].sourceSetting;
    setCustomAudio((prev) => ({ ...prev, [slot]: custom }));
    setSettings((prev) => ({ ...prev, [key]: saved[key] }));
    setCachedSettings(saved);
  };

  // Keeps the day valid when switching to a shorter month
  const handleCurrentYearFromChange = (month: number, day: number) => {
    handleSettingChange('currentYearFrom', formatMonthDay(month, Math.min(day, DAYS_IN_MONTH[month - 1])));
  };

  const handleRegeneratePassword = async (userId: number) => {
    try {
      setUserPasswords(await api.admin.setUserPassword(userId));
      toast.success("Password regenerated");
    } catch (error) {
      toast.error((error as Error).message);
    }
  };

  const handleSavePassword = async (userId: number) => {
    if (newPassword.length < 4) {
      toast.error("Password must be at least 4 characters");
      return;
    }
    try {
      setUserPasswords(await api.admin.setUserPassword(userId, newPassword));
      setEditingUserId(null);
      setNewPassword("");
      toast.success("Password updated");
    } catch (error) {
      toast.error((error as Error).message);
    }
  };

  const handleCopy = async (key: string, text: string) => {
    if (!(await copyText(text))) {
      toast.error("Your browser didn't allow copying. Copy it by hand:", { description: text, duration: 20000 });
      return;
    }
    setCopiedKey(key);
    setTimeout(() => setCopiedKey((current) => (current === key ? null : current)), 2000);
  };

  const updateUserLink = async (userId: number, change: { enabled: boolean } | { reset: true }, message: string) => {
    try {
      setUserLinks(await api.admin.updateUserLink(userId, change));
      toast.success(message);
    } catch (error) {
      toast.error((error as Error).message);
    }
  };

  const handleResetLink = (userId: number, name: string) => {
    if (!window.confirm(`Reset ${name}'s personal link? The old link stops working, and whoever used it is signed out.`)) return;
    updateUserLink(userId, { reset: true }, `${name} has a new link. Copy it and send it again.`);
  };

  const saveMainConnection = async (url: string, apiKey: string) => {
    const result = await api.admin.testTautulli(url, apiKey);
    await loadPanel();
    return result.serverName;
  };

  /** Adds (id null) or updates an additional server */
  const saveAdditionalConnection = async (id: number | null, url: string, apiKey: string) => {
    const result = id === null ? await api.admin.addTautulli(url, apiKey) : await api.admin.updateTautulli(id, url, apiKey);
    if (id === null) setAddingServer(false);
    await loadPanel();
    return result.serverName;
  };

  const removeAdditionalConnection = async (server: AdditionalTautulliInfo) => {
    if (!window.confirm(`Remove ${server.name || server.url}? Its watch history is taken out of the stats.`)) return;
    try {
      await api.admin.removeTautulli(server.id);
      toast.success("Server removed. The stats are updated in the background.");
      await loadPanel();
    } catch (error) {
      toast.error((error as Error).message);
    }
  };

  const runCacheAction = async (action: () => Promise<CacheStatus>, message: string) => {
    try {
      setCacheStatus(await action());
      toast.success(message);
    } catch (error) {
      toast.error((error as Error).message);
    }
  };

  const handleRevokeSessions = async () => {
    if (!window.confirm("Sign out every viewer? They will have to sign in again, or open their personal link again.")) return;
    try {
      await api.admin.revokeSessions();
      toast.success("All viewer sessions were signed out");
    } catch (error) {
      toast.error((error as Error).message);
    }
  };

  const loadAccessLog = async () => {
    try {
      setAccessLog(await api.admin.accessLog());
    } catch (error) {
      toast.error((error as Error).message);
    }
  };

  const handleClearAccessLog = async () => {
    if (!window.confirm("Clear the access log? This can't be undone.")) return;
    try {
      await api.admin.clearAccessLog();
      setAccessLog([]);
      toast.success("Access log cleared");
    } catch (error) {
      toast.error((error as Error).message);
    }
  };

  if (!isOpen) return null;

  const yearFrom = parseMonthDay(settings.currentYearFrom) ?? parseMonthDay(DEFAULT_ADMIN_SETTINGS.currentYearFrom)!;
  const showPasswords = settings.accessMode === "discreet" && settings.passwordProtectUsers;
  // Without a public address, the one this panel is open on (right when it's opened through the reverse proxy)
  const linkOrigin = settings.publicUrl || window.location.origin;
  const exportUsers = users.map((u) => ({ user_id: u.user_id, username: u.username, friendly_name: u.friendly_name, thumb: u.thumb }));

  return <>
      <Dialog open={isOpen} onOpenChange={open => !open && onClose()}>
        <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 flex-wrap">
              <Shield className="w-5 h-5 text-primary" />
              Admin Panel
              {view === "panel" && <VersionBadge version={version} />}
            </DialogTitle>
            <DialogDescription>
              Configure admin settings, Tautulli connection, and user access
            </DialogDescription>
          </DialogHeader>

          <AnimatePresence mode="wait">
            {view === "loading" ? <motion.div key="loading" className="py-12 flex justify-center">
                <Loader2 className="w-8 h-8 animate-spin text-primary" />
              </motion.div> : view === "setup" ? <motion.div key="setup" initial={{
            opacity: 0,
            y: 10
          }} animate={{
            opacity: 1,
            y: 0
          }} exit={{
            opacity: 0,
            y: -10
          }} className="space-y-4 py-4">
                <div className="text-center mb-6">
                  <Lock className="w-12 h-12 text-primary mx-auto mb-2" />
                  <h3 className="text-lg font-semibold">Set Admin Password</h3>
                  <p className="text-sm text-muted-foreground">
                    Create a password to protect the admin panel
                  </p>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="new-password">Password</Label>
                  <div className="relative">
                    <Input id="new-password" type={showPassword ? "text" : "password"} value={password} onChange={e => setPassword(e.target.value)} placeholder="Enter password" />
                    <Button type="button" variant="ghost" size="icon" className="absolute right-0 top-0 h-full" onClick={() => setShowPassword(!showPassword)}>
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </Button>
                  </div>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="confirm-password">Confirm Password</Label>
                  <Input id="confirm-password" type={showPassword ? "text" : "password"} value={confirmPassword} onChange={e => setConfirmPassword(e.target.value)} placeholder="Confirm password" onKeyDown={e => e.key === 'Enter' && handleSetPassword()} />
                </div>

                <DialogFooter>
                  <Button variant="outline" onClick={onClose}>Cancel</Button>
                  <Button onClick={handleSetPassword} disabled={busy}>Set Password</Button>
                </DialogFooter>
              </motion.div> : view === "login" ? <motion.div key="login" initial={{
            opacity: 0,
            y: 10
          }} animate={{
            opacity: 1,
            y: 0
          }} exit={{
            opacity: 0,
            y: -10
          }} className="space-y-4 py-4">
                <div className="text-center mb-6">
                  <Lock className="w-12 h-12 text-primary mx-auto mb-2" />
                  <h3 className="text-lg font-semibold">Enter Admin Password</h3>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="login-password">Password</Label>
                  <div className="relative">
                    <Input id="login-password" type={showPassword ? "text" : "password"} value={password} onChange={e => setPassword(e.target.value)} placeholder="Enter password" onKeyDown={e => e.key === 'Enter' && handleLogin()} />
                    <Button type="button" variant="ghost" size="icon" className="absolute right-0 top-0 h-full" onClick={() => setShowPassword(!showPassword)}>
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </Button>
                  </div>
                </div>

                <DialogFooter>
                  <Button variant="outline" onClick={onClose}>Cancel</Button>
                  <Button onClick={handleLogin} disabled={busy}>Login</Button>
                </DialogFooter>
              </motion.div> : <motion.div key="settings" initial={{
            opacity: 0,
            y: 10
          }} animate={{
            opacity: 1,
            y: 0
          }} exit={{
            opacity: 0,
            y: -10
          }} className="min-w-0 space-y-6 py-4">
                <Tabs defaultValue="connection" className="w-full" onValueChange={value => {
              if (value === "log") loadAccessLog();
            }}>
                  <TabsList className="grid w-full grid-cols-6">
                    <TabsTrigger value="connection" className="flex items-center gap-2">
                      <Server className="w-4 h-4" />
                      <span className="hidden sm:inline">Connection</span>
                    </TabsTrigger>
                    <TabsTrigger value="settings" className="flex items-center gap-2">
                      <Settings2 className="w-4 h-4" />
                      <span className="hidden sm:inline">Settings</span>
                    </TabsTrigger>
                    <TabsTrigger value="users" className="flex items-center gap-2">
                      <Users className="w-4 h-4" />
                      <span className="hidden sm:inline">Users</span>
                    </TabsTrigger>
                    <TabsTrigger value="cache" className="flex items-center gap-2">
                      <Database className="w-4 h-4" />
                      <span className="hidden sm:inline">Cache</span>
                    </TabsTrigger>
                    <TabsTrigger value="log" className="flex items-center gap-2">
                      <ScrollText className="w-4 h-4" />
                      <span className="hidden sm:inline">Log</span>
                    </TabsTrigger>
                    <TabsTrigger value="export" className="flex items-center gap-2">
                      <Image className="w-4 h-4" />
                      <span className="hidden sm:inline">Export</span>
                    </TabsTrigger>
                  </TabsList>

                  <TabsContent value="connection" className="space-y-4 mt-4">
                    <div className="space-y-4">
                      <TautulliConnectionCard
                        title="Tautulli Connection"
                        description="Configure your Tautulli connection here."
                        idPrefix="tautulli"
                        saved={tautulli}
                        serverName={plexServer?.name}
                        onSave={saveMainConnection}
                      />

                      {additionalTautulli.map(server => <TautulliConnectionCard
                          key={server.id}
                          title="Additional Tautulli Server"
                          idPrefix={`tautulli-${server.id}`}
                          saved={server}
                          serverName={server.name}
                          onSave={(url, apiKey) => saveAdditionalConnection(server.id, url, apiKey)}
                          onRemove={() => removeAdditionalConnection(server)}
                        />)}

                      {addingServer && <TautulliConnectionCard
                          title="Additional Tautulli Server"
                          description="Stats from every connected server are combined. Viewers are matched by their Plex account."
                          idPrefix="tautulli-new"
                          saved={null}
                          onSave={(url, apiKey) => saveAdditionalConnection(null, url, apiKey)}
                          onCancel={() => setAddingServer(false)}
                        />}

                      {connected && !addingServer && <Button variant="outline" className="w-full" onClick={() => setAddingServer(true)}>
                          <Plus className="mr-2 h-4 w-4" />
                          Add another Tautulli server
                        </Button>}

                      <div className="text-xs text-muted-foreground/70 p-3 bg-muted/30 rounded-lg space-y-1">
                        <p className="font-medium text-muted-foreground">💡 Connection Tips:</p>
                        <p>• Use the internal IP or hostname accessible from this server</p>
                        <p>• For Docker, use the container name or host network IP</p>
                        <p>• HTTPS is recommended for external access</p>
                      </div>
                    </div>
                  </TabsContent>

                  <TabsContent value="settings" className="space-y-4 mt-4">
                    {/* Access Mode */}
                    <div className="p-4 rounded-lg bg-muted/50 space-y-3">
                      <div className="space-y-0.5">
                        <Label className="text-base flex items-center gap-2">
                          <Lock className="w-4 h-4" />
                          Access Mode
                        </Label>
                        <p className="text-sm text-muted-foreground">Choose how visitors reach their stats</p>
                      </div>
                      <RadioGroup
                        value={settings.accessMode}
                        onValueChange={value => handleSettingChange('accessMode', value as AccessMode)}
                        className="space-y-2"
                      >
                        {ACCESS_MODES.map(mode => {
                          const disabled = mode.value === "plex" && !plexServer;
                          return (
                            <label
                              key={mode.value}
                              htmlFor={`access-${mode.value}`}
                              className={`flex items-start gap-3 p-3 rounded-md border border-border bg-background/40 ${disabled ? "opacity-50 cursor-not-allowed" : "cursor-pointer"}`}
                            >
                              <RadioGroupItem id={`access-${mode.value}`} value={mode.value} disabled={disabled} className="mt-1" />
                              <div className="space-y-0.5">
                                <span className="font-medium">{mode.label}</span>
                                <p className="text-sm text-muted-foreground">
                                  {mode.description}
                                  {disabled ? " (connect Tautulli first)" : ""}
                                </p>
                              </div>
                            </label>
                          );
                        })}
                      </RadioGroup>

                      {settings.accessMode === "plex" && plexServer && (
                        <p className="text-xs text-muted-foreground ml-4 pl-3 border-l-2 border-primary/30">
                          Only Plex accounts with access to <span className="text-foreground font-medium">{plexServer.name}</span> can sign in.
                          The server owner can view everyone's stats.
                        </p>
                      )}

                      {/* Allow All Users - applies to Discreet and Plex Login */}
                      {settings.accessMode !== "regular" && (
                        <div className="flex items-center justify-between p-4 rounded-lg bg-background/40 ml-4 border-l-2 border-primary/30">
                          <div className="space-y-0.5">
                            <Label htmlFor="allow-all-users" className="text-base">Allow 'All Users' Stats</Label>
                            <p className="text-sm text-muted-foreground">
                              Let visitors switch between their own stats and everyone's combined stats
                              {settings.accessMode === "discreet" ? ". Everyone's stats load when visiting the site" : ""}
                            </p>
                          </div>
                          <Switch
                            id="allow-all-users"
                            checked={settings.allowAllUsers}
                            onCheckedChange={checked => handleSettingChange('allowAllUsers', checked)}
                          />
                        </div>
                      )}

                      {settings.accessMode === "discreet" && (
                        <div className="flex items-center justify-between p-4 rounded-lg bg-background/40 ml-4 border-l-2 border-primary/30">
                          <div className="space-y-0.5">
                            <Label htmlFor="password-protect" className="text-base">Password Protect Users</Label>
                            <p className="text-sm text-muted-foreground">
                              Require a password to view individual user stats (see the Users tab)
                            </p>
                          </div>
                          <Switch id="password-protect" checked={settings.passwordProtectUsers} onCheckedChange={checked => handleSettingChange('passwordProtectUsers', checked)} />
                        </div>
                      )}
                    </div>

                    {/* Personal links: in every access mode */}
                    <div className="p-4 rounded-lg bg-muted/50 space-y-3">
                      <div className="flex items-center justify-between gap-4">
                        <div className="space-y-0.5">
                          <Label htmlFor="personal-links" className="text-base flex items-center gap-2">
                            <Link className="w-4 h-4" />
                            Personal Links
                          </Label>
                          <p className="text-sm text-muted-foreground">
                            Give each user a link that opens their own stats without signing in (see the Users tab).
                            Anyone who has the link can use it.
                            {settings.accessMode === "regular" && " In Regular mode visitors can still pick any other user."}
                          </p>
                        </div>
                        <Switch
                          id="personal-links"
                          checked={settings.personalLinks}
                          onCheckedChange={checked => handleSettingChange('personalLinks', checked)}
                        />
                      </div>
                      {settings.personalLinks && <PublicUrlSetting value={settings.publicUrl} onSave={value => handleSettingChange('publicUrl', value)} />}
                    </div>

                    {/* Theme: each option is drawn in its own theme (data-theme) */}
                    <div className="p-4 rounded-lg bg-muted/50 space-y-3">
                      <div className="space-y-0.5">
                        <Label className="text-base flex items-center gap-2">
                          <Palette className="w-4 h-4" />
                          Theme
                        </Label>
                        <p className="text-sm text-muted-foreground">Colours of the report and the exported images</p>
                      </div>
                      <RadioGroup
                        value={settings.theme}
                        onValueChange={value => handleSettingChange('theme', value as ThemeId)}
                        className="grid gap-2 sm:grid-cols-3"
                      >
                        {THEME_IDS.map(id => (
                          <label
                            key={id}
                            htmlFor={`theme-${id}`}
                            data-theme={id}
                            className={`flex flex-col gap-3 p-3 rounded-md border bg-background text-foreground cursor-pointer transition-colors ${
                              settings.theme === id ? "border-primary" : "border-border hover:border-muted-foreground/50"
                            }`}
                          >
                            <div className="flex items-start justify-between gap-2">
                              <span className="font-display text-3xl font-extrabold tracking-tighter leading-none gradient-text">
                                {getDefaultYear(settings.currentYearFrom)}
                              </span>
                              <RadioGroupItem id={`theme-${id}`} value={id} />
                            </div>
                            <div aria-hidden className="flex h-1.5 overflow-hidden rounded-full">
                              <span className="flex-1 bg-cyan" />
                              <span className="flex-1 bg-purple" />
                              <span className="flex-1 bg-pink" />
                            </div>
                            <div className="space-y-0.5">
                              <span className="font-medium">{THEMES[id].label}</span>
                              <p className="text-xs text-muted-foreground">{THEMES[id].description}</p>
                            </div>
                          </label>
                        ))}
                      </RadioGroup>
                    </div>

                    {/* Custom Logo Setting */}
                    <div className="p-4 rounded-lg bg-muted/50 space-y-3">
                      <div className="flex items-center justify-between">
                        <div className="space-y-0.5">
                          <Label htmlFor="custom-logo" className="text-base flex items-center gap-2">
                            <Image className="w-4 h-4" />
                            Custom Logo
                          </Label>
                          <p className="text-sm text-muted-foreground">
                            Display a custom logo on reports and exports
                          </p>
                        </div>
                        <Switch
                          id="custom-logo"
                          checked={settings.useCustomLogo}
                          onCheckedChange={checked => handleSettingChange('useCustomLogo', checked)}
                          disabled={!logoExists}
                        />
                      </div>

                      <div className="pt-2 space-y-3">
                        {/* Logo Preview */}
                        {logoExists && logoPreviewUrl && (
                          <div className="flex items-center justify-center p-4 bg-background/50 rounded-lg border border-border">
                            <img
                              src={logoPreviewUrl}
                              alt="Custom Logo Preview"
                              style={{ maxHeight: `${settings.logoMaxHeight}px`, maxWidth: '100%', objectFit: 'contain' }}
                            />
                          </div>
                        )}

                        {/* Upload/Delete Buttons */}
                        <div className="flex gap-2">
                          <input
                            ref={logoInputRef}
                            type="file"
                            accept="image/png,image/jpeg,image/webp,image/svg+xml"
                            onChange={handleLogoUpload}
                            className="hidden"
                            id="logo-upload"
                          />
                          <Button
                            variant="outline"
                            className="flex-1"
                            onClick={() => logoInputRef.current?.click()}
                            disabled={isUploadingLogo}
                          >
                            {isUploadingLogo ? (
                              <>
                                <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                                Uploading...
                              </>
                            ) : (
                              <>
                                <Upload className="w-4 h-4 mr-2" />
                                {logoExists ? 'Replace Logo' : 'Upload Logo'}
                              </>
                            )}
                          </Button>
                          {logoExists && (
                            <Button
                              variant="outline"
                              onClick={handleDeleteLogo}
                              className="text-destructive hover:text-destructive"
                            >
                              <Trash2 className="w-4 h-4" />
                            </Button>
                          )}
                        </div>

                        {/* Logo Size Slider */}
                        {logoExists && (
                          <div className="space-y-2">
                            <div className="flex items-center justify-between">
                              <Label className="text-sm">Logo Max Height</Label>
                              <span className="text-sm text-muted-foreground">{settings.logoMaxHeight}px</span>
                            </div>
                            <Slider
                              value={[settings.logoMaxHeight]}
                              onValueChange={([value]) => handleSettingChange('logoMaxHeight', value, true)}
                              min={40}
                              max={200}
                              step={10}
                              className="w-full"
                            />
                          </div>
                        )}

                        <p className="text-xs text-muted-foreground">
                          Supported formats: PNG, JPEG, WebP, SVG (max 5MB)
                        </p>
                      </div>
                    </div>

                    {/* Custom Title Setting */}
                    <div className="p-4 rounded-lg bg-muted/50 space-y-3">
                      <div className="flex items-center justify-between">
                        <div className="space-y-0.5">
                          <Label htmlFor="custom-title" className="text-base">
                            Custom Title
                          </Label>
                          <p className="text-sm text-muted-foreground">
                            Use a custom title instead of "Plex Wrapped"
                          </p>
                        </div>
                        <Switch
                          id="custom-title"
                          checked={settings.useCustomTitle}
                          onCheckedChange={checked => handleSettingChange('useCustomTitle', checked)}
                        />
                      </div>
                      {settings.useCustomTitle && (
                        <div className="pt-2">
                          <Input
                            value={settings.customTitle}
                            onChange={e => handleSettingChange('customTitle', e.target.value, true)}
                            placeholder="Plex Wrapped"
                            className="bg-background/50"
                          />
                        </div>
                      )}
                    </div>

                    {/* Installable app (PWA) */}
                    <div className="p-4 rounded-lg bg-muted/50 space-y-4">
                      <div className="space-y-0.5">
                        <Label className="text-base flex items-center gap-2">
                          <MonitorSmartphone className="w-4 h-4" />
                          Installable App
                        </Label>
                        <p className="text-sm text-muted-foreground">
                          Visitors can install the site as an app on their phone or computer (requires HTTPS)
                        </p>
                      </div>

                      <div className="space-y-2">
                        <Label htmlFor="app-name" className="text-sm">App Name</Label>
                        <Input
                          id="app-name"
                          value={settings.appName}
                          onChange={e => handleSettingChange('appName', e.target.value, true)}
                          placeholder={getDisplayTitle(settings)}
                          maxLength={60}
                          className="bg-background/50"
                        />
                        <p className="text-xs text-muted-foreground">
                          Shown under the home screen icon and on the app window. Leave empty to use the title.
                        </p>
                      </div>

                      <div className="space-y-2">
                        <Label htmlFor="app-icon-upload" className="text-sm">App Icon</Label>
                        <div className="flex items-center gap-3">
                          <img
                            src={appIconVersion === null ? defaultAppIconUrl("apple-touch-icon") : customAppIconUrl("apple-touch-icon", appIconVersion)}
                            alt="App icon preview"
                            className="w-14 h-14 shrink-0 rounded-[22%] border border-border"
                          />
                          <input
                            ref={iconInputRef}
                            type="file"
                            accept="image/png,image/jpeg,image/webp,image/svg+xml"
                            onChange={handleAppIconUpload}
                            className="hidden"
                            id="app-icon-upload"
                          />
                          <Button
                            variant="outline"
                            className="flex-1"
                            onClick={() => iconInputRef.current?.click()}
                            disabled={isUploadingIcon}
                          >
                            {isUploadingIcon ? (
                              <>
                                <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                                Uploading...
                              </>
                            ) : (
                              <>
                                <Upload className="w-4 h-4 mr-2" />
                                {appIconVersion === null ? 'Upload Icon' : 'Replace Icon'}
                              </>
                            )}
                          </Button>
                          {appIconVersion !== null && (
                            <Button
                              variant="outline"
                              onClick={handleResetAppIcon}
                              className="text-destructive hover:text-destructive"
                              aria-label="Restore the default icon"
                              title="Restore the default icon"
                            >
                              <Trash2 className="w-4 h-4" />
                            </Button>
                          )}
                        </div>
                        <p className="text-xs text-muted-foreground">
                          A square image of at least 512×512 works best (PNG, JPEG, WebP, SVG). Installed apps update their
                          icon after a while; on iPhone and iPad, add the app to the home screen again.
                        </p>
                      </div>
                    </div>

                    {/* Background music */}
                    <div className="p-4 rounded-lg bg-muted/50 space-y-4">
                      <div className="flex items-center justify-between gap-4">
                        <div className="space-y-0.5">
                          <Label htmlFor="music-enabled" className="text-base flex items-center gap-2">
                            <Music className="w-4 h-4" />
                            Background Music
                          </Label>
                          <p className="text-sm text-muted-foreground">
                            Play a song while visitors browse their stats, with a speaker button to mute it
                          </p>
                        </div>
                        <Switch
                          id="music-enabled"
                          checked={settings.musicEnabled}
                          onCheckedChange={checked => handleSettingChange('musicEnabled', checked)}
                        />
                      </div>

                      <AudioSetting
                        slot="music"
                        source={settings.musicSource}
                        custom={customAudio.music}
                        onSourceChange={source => handleSettingChange('musicSource', source)}
                        onCustomChange={(custom, saved) => handleCustomAudioChange('music', custom, saved)}
                        onPreviewPlay={pauseBackgroundMusic}
                      />

                      <div className="flex items-center justify-between gap-4">
                        <div className="space-y-0.5">
                          <Label htmlFor="music-start-unmuted" className="text-sm">Start Unmuted</Label>
                          <p className="text-xs text-muted-foreground">
                            Browsers only allow sound after the visitor's first click or tap, so the music starts then.
                            Visitors who mute it stay muted.
                          </p>
                        </div>
                        <Switch
                          id="music-start-unmuted"
                          checked={settings.musicStartUnmuted}
                          onCheckedChange={checked => handleSettingChange('musicStartUnmuted', checked)}
                          disabled={!settings.musicEnabled}
                        />
                      </div>
                    </div>

                    {/* Unwrap sound */}
                    <div className="p-4 rounded-lg bg-muted/50 space-y-4">
                      <div className="flex items-center justify-between gap-4">
                        <div className="space-y-0.5">
                          <Label htmlFor="unwrap-enabled" className="text-base flex items-center gap-2">
                            <Gift className="w-4 h-4" />
                            Unwrap Sound
                          </Label>
                          <p className="text-sm text-muted-foreground">
                            Played when visitors tap to unwrap their top movie and show
                          </p>
                        </div>
                        <Switch
                          id="unwrap-enabled"
                          checked={settings.unwrapSoundEnabled}
                          onCheckedChange={checked => handleSettingChange('unwrapSoundEnabled', checked)}
                        />
                      </div>

                      <AudioSetting
                        slot="unwrap"
                        source={settings.unwrapSoundSource}
                        custom={customAudio.unwrap}
                        onSourceChange={source => handleSettingChange('unwrapSoundSource', source)}
                        onCustomChange={(custom, saved) => handleCustomAudioChange('unwrap', custom, saved)}
                      />
                    </div>

                    <div className="flex items-center justify-between p-4 rounded-lg bg-muted/50">
                      <div className="space-y-0.5">
                        <Label htmlFor="normalize-anomalies" className="text-base">Normalize Tautulli Anomalies</Label>
                        <p className="text-sm text-muted-foreground">
                          Fix duration anomalies by capping watch times to actual runtime
                        </p>
                      </div>
                      <Switch
                        id="normalize-anomalies"
                        checked={settings.normalizeTautulliAnomalies}
                        onCheckedChange={checked => handleSettingChange('normalizeTautulliAnomalies', checked)}
                      />
                    </div>

                    <div className="flex items-center justify-between p-4 rounded-lg bg-muted/50">
                      <div className="space-y-0.5">
                        <Label htmlFor="enable-geolocation" className="text-base flex items-center gap-2">
                          <Globe className="w-4 h-4" />
                          Streaming Locations
                        </Label>
                        <p className="text-sm text-muted-foreground">
                          Show a globe of where streams originated from (requires IP geolocation)
                        </p>
                      </div>
                      <Switch
                        id="enable-geolocation"
                        checked={settings.enableGeolocation}
                        onCheckedChange={checked => handleSettingChange('enableGeolocation', checked)}
                      />
                    </div>

                    <div className="flex items-center justify-between p-4 rounded-lg bg-muted/50">
                      <div className="space-y-0.5">
                        <Label htmlFor="show-leaderboard" className="text-base flex items-center gap-2">
                          <Trophy className="w-4 h-4" />
                          Show Leaderboard
                        </Label>
                        <p className="text-sm text-muted-foreground">
                          Display the user leaderboard in "All Users" reports
                        </p>
                      </div>
                      <Switch
                        id="show-leaderboard"
                        checked={settings.showLeaderboard}
                        onCheckedChange={checked => handleSettingChange('showLeaderboard', checked)}
                      />
                    </div>

                    <div className="flex items-center justify-between p-4 rounded-lg bg-muted/50">
                      <div className="space-y-0.5">
                        <Label htmlFor="show-viewer-rank" className="text-base flex items-center gap-2">
                          <Medal className="w-4 h-4" />
                          Show Viewer Ranking
                        </Label>
                        <p className="text-sm text-muted-foreground">
                          Tell viewers in the top half how they rank, e.g. "more than 82% of viewers"
                        </p>
                      </div>
                      <Switch
                        id="show-viewer-rank"
                        checked={settings.showViewerRank}
                        onCheckedChange={checked => handleSettingChange('showViewerRank', checked)}
                      />
                    </div>

                    <div className="flex flex-col gap-3 p-4 rounded-lg bg-muted/50 sm:flex-row sm:items-center sm:justify-between">
                      <div className="space-y-0.5">
                        <Label htmlFor="current-year-month" className="text-base flex items-center gap-2">
                          <CalendarDays className="w-4 h-4" />
                          Default Year
                        </Label>
                        <p className="text-sm text-muted-foreground">
                          Reports open on the previous year until this date, then on the current year
                          (right now: {getDefaultYear(settings.currentYearFrom)}). Visitors can still pick any year.
                        </p>
                      </div>
                      <div className="flex gap-2 shrink-0">
                        <Select value={String(yearFrom.month)} onValueChange={value => handleCurrentYearFromChange(Number(value), yearFrom.day)}>
                          <SelectTrigger id="current-year-month" aria-label="Month" className="w-36 bg-background/50">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {MONTHS.map((name, i) => (
                              <SelectItem key={name} value={String(i + 1)}>{name}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                        <Select value={String(yearFrom.day)} onValueChange={value => handleCurrentYearFromChange(yearFrom.month, Number(value))}>
                          <SelectTrigger aria-label="Day" className="w-20 bg-background/50">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {Array.from({ length: DAYS_IN_MONTH[yearFrom.month - 1] }, (_, i) => (
                              <SelectItem key={i + 1} value={String(i + 1)}>{i + 1}</SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                    </div>
                  </TabsContent>

                  <TabsContent value="users" className="space-y-4 mt-4">
                    {!showPasswords && !settings.personalLinks ? <div className="text-center py-8 text-muted-foreground">
                        <AlertCircle className="w-12 h-12 mx-auto mb-4 opacity-50" />
                        <p>
                          Enable "Personal Links" in Settings to give each user their own link, or Discreet Mode with
                          "Password Protect Users" to manage user passwords
                        </p>
                      </div> : users.length === 0 ? <div className="text-center py-8 text-muted-foreground">
                        <AlertCircle className="w-12 h-12 mx-auto mb-4 opacity-50" />
                        <p>No users found. Connect to Tautulli first to see users.</p>
                      </div> : <>
                      {settings.personalLinks && <div className="p-4 rounded-lg bg-muted/50 space-y-2">
                          <p className="text-sm text-muted-foreground">
                            Personal links start with <span className="text-foreground font-medium break-all">{linkOrigin}</span>.
                            Anyone who has a link can see that user's stats. Reset it if it ends up with someone else.
                          </p>
                          <LocalAddressWarning origin={linkOrigin} />
                        </div>}
                      <div className="border rounded-lg overflow-hidden">
                        <Table>
                          <TableHeader>
                            <TableRow>
                              <TableHead>User</TableHead>
                              {showPasswords && <TableHead>Password</TableHead>}
                              {settings.personalLinks && <TableHead>Personal link</TableHead>}
                            </TableRow>
                          </TableHeader>
                          <TableBody>
                            {users.map(user => {
                        const name = user.friendly_name || user.username;
                        const userPwd = userPasswords.find(p => p.userId === user.user_id);
                        const isEditingPwd = editingUserId === user.user_id;
                        const link = userLinks.find(l => l.userId === user.user_id);
                        return <TableRow key={user.user_id}>
                                  <TableCell>
                                    <div className="font-medium">{name}</div>
                                    <div className="text-xs text-muted-foreground" title="Username">{user.username}</div>
                                  </TableCell>
                                  {showPasswords && <TableCell>
                                    {isEditingPwd ? <div className="flex items-center gap-1">
                                        <Input value={newPassword} onChange={e => setNewPassword(e.target.value)} placeholder="New password" className="h-8 w-28" />
                                        <Button size="icon" variant="ghost" className="h-8 w-8" onClick={() => handleSavePassword(user.user_id)} title="Save password">
                                          <Check className="w-4 h-4 text-green" />
                                        </Button>
                                        <Button size="icon" variant="ghost" className="h-8 w-8" onClick={() => {
                                setEditingUserId(null);
                                setNewPassword("");
                              }} title="Cancel">
                                          <X className="w-4 h-4 text-destructive" />
                                        </Button>
                                      </div> : <div className="flex items-center gap-1">
                                        <code className="bg-muted px-2 py-1 mr-1 rounded text-sm whitespace-nowrap">
                                          {userPwd?.password || 'Not set'}
                                        </code>
                                        {userPwd && <Button size="icon" variant="ghost" className="h-8 w-8" onClick={() => handleCopy(`password:${user.user_id}`, userPwd.password)} title="Copy password">
                                            {copiedKey === `password:${user.user_id}` ? <Check className="w-4 h-4 text-green" /> : <Copy className="w-4 h-4" />}
                                          </Button>}
                                        <Button size="icon" variant="ghost" className="h-8 w-8" onClick={() => {
                                setEditingUserId(user.user_id);
                                setNewPassword(userPwd?.password || "");
                              }} title="Edit password">
                                          <Eye className="w-4 h-4" />
                                        </Button>
                                        <Button size="icon" variant="ghost" className="h-8 w-8" onClick={() => handleRegeneratePassword(user.user_id)} title="Generate new password">
                                          <RefreshCw className="w-4 h-4" />
                                        </Button>
                                      </div>}
                                  </TableCell>}
                                  {settings.personalLinks && <TableCell>
                                    {link && <div className="flex items-center gap-1">
                                        <Button size="sm" variant="outline" className="h-8" disabled={!link.enabled} onClick={() => handleCopy(`link:${user.user_id}`, `${linkOrigin}/u/${link.code}`)}>
                                          {copiedKey === `link:${user.user_id}` ? <Check className="w-4 h-4 mr-2 text-green" /> : <Copy className="w-4 h-4 mr-2" />}
                                          Copy link
                                        </Button>
                                        <Button size="icon" variant="ghost" className="h-8 w-8" disabled={!link.enabled} onClick={() => handleResetLink(user.user_id, name)} title="Reset link">
                                          <RefreshCw className="w-4 h-4" />
                                        </Button>
                                        <Switch className="ml-1" checked={link.enabled} onCheckedChange={enabled => updateUserLink(user.user_id, { enabled }, enabled ? `${name}'s link works again` : `${name}'s link is turned off`)} aria-label={`Personal link of ${name}`} />
                                      </div>}
                                  </TableCell>}
                                </TableRow>;
                      })}
                          </TableBody>
                        </Table>
                      </div>
                      </>}
                  </TabsContent>

                  <TabsContent value="cache" className="space-y-4 mt-4">
                    <div className="p-4 rounded-lg bg-muted/50 space-y-4">
                      <div className="flex items-center gap-2">
                        <Database className="w-5 h-5 text-primary" />
                        <h3 className="font-semibold">Stats Cache</h3>
                        {cacheStatus && (cacheRunning ? <span className="text-xs bg-primary/20 text-primary px-2 py-0.5 rounded-full inline-flex items-center gap-1">
                              <Loader2 className="w-3 h-3 animate-spin" />
                              {cacheStatus.phase}
                              {cacheStatus.progress ? cacheStatus.progress.total > 0 ? ` ${cacheStatus.progress.done}/${cacheStatus.progress.total}` : ` (${cacheStatus.progress.done.toLocaleString()})` : ""}
                            </span> : <span className="text-xs bg-green/20 text-green px-2 py-0.5 rounded-full">Idle</span>)}
                      </div>
                      <p className="text-sm text-muted-foreground">
                        Watch history, metadata and streaming locations are cached on the server so reports load instantly.
                        Only new sessions and titles are fetched: every night, and automatically during the day.
                        Once a week the full history is re-read to pick up anything deleted in Tautulli.
                      </p>

                      {cacheStatus && <div className="grid grid-cols-2 gap-x-6 gap-y-2 text-sm">
                          <span className="text-muted-foreground">History sessions</span>
                          <span>{cacheStatus.rows.toLocaleString()}</span>
                          <span className="text-muted-foreground">Users</span>
                          <span>{cacheStatus.users}</span>
                          <span className="text-muted-foreground">Cached metadata items</span>
                          <span>{cacheStatus.metadataEntries.toLocaleString()}</span>
                          <span className="text-muted-foreground">Cached IP locations</span>
                          <span>{cacheStatus.geolocationEntries.toLocaleString()}</span>
                          <span className="text-muted-foreground">Last full sync</span>
                          <span>{formatTime(cacheStatus.lastFullSync)}</span>
                          <span className="text-muted-foreground">Last update</span>
                          <span>{formatTime(cacheStatus.lastIncrementalSync)}</span>
                          <span className="text-muted-foreground">Next nightly sync</span>
                          <span>{formatTime(cacheStatus.nextRun)}</span>
                        </div>}

                      {cacheStatus?.lastError && <p className="text-sm text-destructive">Last sync failed: {cacheStatus.lastError}</p>}

                      <div className="flex items-center justify-between gap-4 pt-2">
                        <div className="space-y-0.5">
                          <Label htmlFor="nightly-sync" className="text-base">Nightly sync time</Label>
                          <p className="text-sm text-muted-foreground">Server time (set with the TZ environment variable)</p>
                        </div>
                        <Input
                          id="nightly-sync"
                          type="time"
                          value={settings.nightlySyncTime}
                          onChange={e => e.target.value && handleSettingChange('nightlySyncTime', e.target.value, true)}
                          className="w-32 bg-background/50"
                        />
                      </div>

                      <div className="grid grid-cols-2 gap-2">
                        <Button variant="outline" disabled={!connected || cacheRunning} onClick={() => runCacheAction(() => api.admin.cacheSync(false), "Sync started")}>
                          <RefreshCw className="w-4 h-4 mr-2" />
                          Sync now
                        </Button>
                        <Button variant="outline" disabled={!connected || cacheRunning} onClick={() => runCacheAction(() => api.admin.cacheSync(true), "Full rebuild started")}>
                          <Database className="w-4 h-4 mr-2" />
                          Full rebuild
                        </Button>
                        <Button variant="outline" disabled={cacheRunning} onClick={() => window.confirm("Clear all cached metadata (runtimes, genres, cast)? It will be fetched again from Tautulli.") && runCacheAction(() => api.admin.cacheClear("metadata"), "Metadata cache cleared")}>
                          <Trash2 className="w-4 h-4 mr-2" />
                          Clear metadata
                        </Button>
                        <Button variant="outline" disabled={cacheRunning} onClick={() => window.confirm("Clear all cached IP locations? They will be looked up again.") && runCacheAction(() => api.admin.cacheClear("geolocation"), "Location cache cleared")}>
                          <Trash2 className="w-4 h-4 mr-2" />
                          Clear locations
                        </Button>
                      </div>
                    </div>

                    <div className="flex items-center justify-between p-4 rounded-lg bg-muted/50">
                      <div className="space-y-0.5">
                        <Label className="text-base">Viewer sessions</Label>
                        <p className="text-sm text-muted-foreground">Sign out everyone who signed in with Plex, a user password or a personal link. The links themselves keep working.</p>
                      </div>
                      <Button variant="outline" onClick={handleRevokeSessions}>
                        <LogOut className="w-4 h-4 mr-2" />
                        Sign out all
                      </Button>
                    </div>
                  </TabsContent>

                  <TabsContent value="log" className="space-y-4 mt-4">
                    <div className="p-4 rounded-lg bg-muted/50 space-y-4">
                      <div className="flex items-center gap-2">
                        <ScrollText className="w-5 h-5 text-primary" />
                        <h3 className="font-semibold">Access Log</h3>
                      </div>
                      <p className="text-sm text-muted-foreground">
                        Who opened Plex Wrapped, and when. Repeat visits within 30 minutes are counted once.
                        {settings.accessMode === "regular" && " In Regular mode visitors don't sign in, so the name is whose stats were opened."}
                      </p>
                      <div className="grid grid-cols-2 gap-2">
                        <Button variant="outline" onClick={loadAccessLog}>
                          <RefreshCw className="w-4 h-4 mr-2" />
                          Refresh
                        </Button>
                        <Button variant="outline" disabled={!accessLog?.length} onClick={handleClearAccessLog}>
                          <Trash2 className="w-4 h-4 mr-2" />
                          Clear log
                        </Button>
                      </div>
                    </div>

                    {accessLog === null ? <div className="py-8 flex justify-center">
                        <Loader2 className="w-6 h-6 animate-spin text-primary" />
                      </div> : accessLog.length === 0 ? <div className="text-center py-8 text-muted-foreground">
                        <AlertCircle className="w-12 h-12 mx-auto mb-4 opacity-50" />
                        <p>No visits logged yet</p>
                      </div> : <div className="border rounded-lg overflow-hidden">
                        <Table>
                          <TableHeader>
                            <TableRow>
                              <TableHead>Date / Time</TableHead>
                              <TableHead>User</TableHead>
                              <TableHead>Device</TableHead>
                            </TableRow>
                          </TableHeader>
                          <TableBody>
                            {accessLog.map((entry, index) => <TableRow key={`${entry.time}-${index}`}>
                                <TableCell className="text-muted-foreground whitespace-nowrap">{formatTime(entry.time)}</TableCell>
                                <TableCell className="font-medium">
                                  {entry.name}
                                  {entry.admin && <span className="ml-2 text-xs font-normal bg-primary/20 text-primary px-2 py-0.5 rounded-full">Admin</span>}
                                </TableCell>
                                <TableCell className="text-muted-foreground">{entry.device}</TableCell>
                              </TableRow>)}
                          </TableBody>
                        </Table>
                      </div>}
                  </TabsContent>

                  <TabsContent value="export" className="space-y-4 mt-4">
                    <div className="p-4 rounded-lg bg-muted/50 space-y-4">
                      <div className="flex items-center gap-2 mb-2">
                        <Image className="w-5 h-5 text-primary" />
                        <h3 className="font-semibold">Export as Images</h3>
                      </div>
                      <p className="text-sm text-muted-foreground">Generate beautiful PNG images of Plex Wrapped reports for selected users.</p>

                      {!connected ? <div className="text-center py-4">
                          <AlertCircle className="w-8 h-8 mx-auto mb-2 text-muted-foreground" />
                          <p className="text-sm text-muted-foreground">
                            Connect to Tautulli first to export images
                          </p>
                        </div> : users.length === 0 ? <div className="text-center py-4">
                          <AlertCircle className="w-8 h-8 mx-auto mb-2 text-muted-foreground" />
                          <p className="text-sm text-muted-foreground">
                            No users found
                          </p>
                        </div> : <Button onClick={() => setShowImageExport(true)} className="w-full">
                          <Image className="w-4 h-4 mr-2" />
                          Select Users & Export Images
                        </Button>}
                    </div>

                    <div className="text-xs text-muted-foreground/70 p-3 bg-muted/30 rounded-lg space-y-1">
                      <p className="font-medium text-muted-foreground">🖼️ Export Info:</p>
                      <p>• High-quality PNG images with all charts and visuals</p>
                      <p>• Single user exports as PNG, multiple users as ZIP</p>
                      <p>• Perfect for viewing on phones, tablets, or sharing</p>
                      {settings.useCustomLogo && logoExists && (
                        <p>• Your custom logo will appear on the first and last slides</p>
                      )}
                    </div>
                  </TabsContent>
                </Tabs>

                <DialogFooter className="gap-2">
                  <Button variant="ghost" onClick={handleLogout}>
                    <LogOut className="w-4 h-4 mr-2" />
                    Sign out
                  </Button>
                  <Button variant="outline" onClick={onClose}>Close</Button>
                </DialogFooter>
              </motion.div>}
          </AnimatePresence>
        </DialogContent>
      </Dialog>

      {/* Image Export Dialog */}
      {connected && <ImageExportDialog isOpen={showImageExport} onClose={() => setShowImageExport(false)} users={exportUsers} oldestYear={cacheStatus?.oldestYear ?? undefined} />}
    </>;
};
