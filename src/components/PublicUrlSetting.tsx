import { useEffect, useState } from "react";
import { AlertTriangle } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { isLocalAddress, parsePublicUrl } from "@/lib/publicUrl";

/** Shown when personal links would start with an address that only works at home */
export const LocalAddressWarning = ({ origin }: { origin: string }) =>
  isLocalAddress(origin) ? (
    <p className="flex items-start gap-2 text-sm text-amber-400">
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
      <span>
        <span className="break-all">{origin}</span> probably only works on your home network. Set the Public Address (in Settings) to the
        address your users open.
      </span>
    </p>
  ) : null;

interface PublicUrlSettingProps {
  /** The saved address, or "" to use the one the admin panel is open on */
  value: string;
  onSave: (value: string) => void;
}

/** The address personal links start with (the reverse proxy). Saved when done typing, since half an address isn't valid. */
export const PublicUrlSetting = ({ value, onSave }: PublicUrlSettingProps) => {
  const [draft, setDraft] = useState(value);
  const [invalid, setInvalid] = useState(false);

  useEffect(() => {
    setDraft(value);
    setInvalid(false);
  }, [value]);

  const save = () => {
    const next = draft.trim() ? parsePublicUrl(draft) : "";
    setInvalid(next === null);
    if (next === null) return;
    setDraft(next);
    if (next !== value) onSave(next);
  };

  return (
    <div className="ml-4 space-y-2 rounded-lg border-l-2 border-primary/30 bg-background/40 p-4">
      <Label htmlFor="public-url" className="text-base">Public Address</Label>
      <p id="public-url-help" className="text-sm text-muted-foreground">
        The address your users open, e.g. your reverse proxy. Leave empty to use the address this Admin Panel is open on.
      </p>
      <Input
        id="public-url"
        type="url"
        inputMode="url"
        placeholder={window.location.origin}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={save}
        onKeyDown={(e) => e.key === "Enter" && save()}
        aria-invalid={invalid}
        aria-describedby="public-url-help"
        className="bg-background/50"
      />
      {invalid ? (
        <p role="alert" className="text-sm text-destructive">Enter an address like https://wrapped.example.com</p>
      ) : (
        <LocalAddressWarning origin={value || window.location.origin} />
      )}
    </div>
  );
};
