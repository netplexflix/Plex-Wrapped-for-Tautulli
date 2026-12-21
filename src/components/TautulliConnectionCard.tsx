import { useEffect, useState } from "react";
import { Key, Loader2, RefreshCw, Server, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ApiError } from "@/lib/api";
import { toast } from "sonner";

interface TautulliConnectionCardProps {
  title: string;
  description?: string;
  /** Prefix for the input ids */
  idPrefix: string;
  /** The saved connection, or null when nothing is saved yet */
  saved: { url: string; apiKey: string } | null;
  /** The Plex server's name, shown in the "Connected" badge */
  serverName?: string | null;
  /** Tests and saves the connection; resolves to the Plex server's name */
  onSave: (url: string, apiKey: string) => Promise<string | null>;
  onRemove?: () => void;
  onCancel?: () => void;
}

export const TautulliConnectionCard = ({ title, description, idPrefix, saved, serverName, onSave, onRemove, onCancel }: TautulliConnectionCardProps) => {
  const [url, setUrl] = useState(saved?.url ?? "");
  const [apiKey, setApiKey] = useState(saved?.apiKey ?? "");
  const [isTesting, setIsTesting] = useState(false);

  // Show what was saved (the server normalizes the URL)
  useEffect(() => {
    setUrl(saved?.url ?? "");
    setApiKey(saved?.apiKey ?? "");
  }, [saved?.url, saved?.apiKey]);

  const handleSave = async () => {
    if (!url || !apiKey) {
      toast.error("Please enter both URL and API key");
      return;
    }
    setIsTesting(true);
    try {
      const name = await onSave(url.trim(), apiKey.trim());
      toast.success(`Connected to ${name || "Tautulli"}! Building the stats cache in the background.`);
    } catch (error) {
      const hint = error instanceof ApiError ? (error.data?.hint as string | undefined) : undefined;
      toast.error(`${(error as Error).message || "Failed to connect. Check your URL and API key."}${hint ? ` ${hint}` : ""}`, {
        duration: 8000
      });
    }
    setIsTesting(false);
  };

  return (
    <div className="p-4 rounded-lg bg-muted/50 space-y-4">
      <div className="flex items-center gap-2 mb-2">
        <Server className="w-5 h-5 text-primary" />
        <h3 className="font-semibold">{title}</h3>
        {saved && <span className="text-xs bg-green/20 text-green px-2 py-0.5 rounded-full">
            Connected{serverName ? ` · ${serverName}` : ""}
          </span>}
        {onRemove && <Button variant="ghost" size="icon" className="ml-auto h-8 w-8 text-muted-foreground hover:text-destructive" onClick={onRemove} aria-label="Remove this server">
            <Trash2 className="w-4 h-4" />
          </Button>}
      </div>
      {description && <p className="text-sm text-muted-foreground">
          {description}
        </p>}

      <div className="space-y-2">
        <Label htmlFor={`${idPrefix}-url`} className="flex items-center gap-2">
          <Server className="w-4 h-4 text-primary" />
          Tautulli URL
        </Label>
        <Input id={`${idPrefix}-url`} type="url" placeholder="http://localhost:8181" value={url} onChange={e => setUrl(e.target.value)} className="bg-background/50" />
      </div>

      <div className="space-y-2">
        <Label htmlFor={`${idPrefix}-api`} className="flex items-center gap-2">
          <Key className="w-4 h-4 text-primary" />
          API Key
        </Label>
        <Input id={`${idPrefix}-api`} type="password" placeholder="Your Tautulli API key" value={apiKey} onChange={e => setApiKey(e.target.value)} className="bg-background/50" />
        <p className="text-xs text-muted-foreground">
          Find this in Tautulli → Settings → Web Interface → API Key
        </p>
      </div>

      <div className="flex gap-2">
        <Button onClick={handleSave} disabled={isTesting} className="flex-1">
          {isTesting ? <>
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              Testing Connection...
            </> : saved ? <>
              <RefreshCw className="mr-2 h-4 w-4" />
              Update Connection
            </> : <>
              <Server className="mr-2 h-4 w-4" />
              Test & Save Connection
            </>}
        </Button>
        {onCancel && <Button variant="outline" onClick={onCancel} disabled={isTesting}>
            Cancel
          </Button>}
      </div>
    </div>
  );
};
