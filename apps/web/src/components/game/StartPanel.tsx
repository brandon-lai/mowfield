import { useEffect, useState } from "react";
import type { Mode } from "@mowfield/sim";
import { NAME_MAX } from "@mowfield/sim";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { usePrefs } from "@/lib/prefs";
import { navigate } from "@/lib/router";
import { partyMode, serverUp } from "@/lib/server";

const MODES: { id: Mode; title: string; line: string }[] = [
  { id: "zen", title: "Zen", line: "Nobody can mow you. Just mow." },
  { id: "classic", title: "Classic", line: "Mow smaller mowers, dodge bigger ones." },
  { id: "stripes", title: "Stripes", line: "A lawn of your own to draw on." },
];

function useServerStatus() {
  const [up, setUp] = useState<boolean | null>(null);
  useEffect(() => {
    let live = true;
    void serverUp().then((u) => live && setUp(u));
    return () => {
      live = false;
    };
  }, []);
  return up;
}

export function StartPanel({
  onMow,
  busy,
  party,
  onClearParty,
}: {
  onMow: (name: string, mode: Mode) => void;
  busy?: boolean;
  party?: string | null;
  onClearParty?: () => void;
}) {
  const [prefs] = usePrefs();
  const [name, setName] = useState(prefs.name);
  const [mode, setMode] = useState<Mode>(party ? partyMode(party) : prefs.mode);
  const up = useServerStatus();
  const joining = !!party && partyMode(party) === mode;
  const status =
    mode === "stripes"
      ? "Stripes is your own lawn, in your browser."
      : up === false
        ? "Online fields are unavailable right now, so you’ll mow solo with bots."
        : joining
          ? "Joining a friend’s field."
          : "Online with other mowers. Bots keep the field busy.";
  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-0 flex justify-center p-3 sm:p-6">
      <form
        data-start-panel
        className="card-float pointer-events-auto grid w-full max-w-[34rem] gap-4 p-4 sm:p-5"
        onSubmit={(e) => {
          e.preventDefault();
          onMow(name, mode);
        }}
      >
        <div className="grid gap-1.5">
          <Label htmlFor="name" className="text-base">Your name</Label>
          <Input
            id="name"
            value={name}
            maxLength={NAME_MAX}
            autoComplete="nickname"
            spellCheck={false}
            placeholder="e.g. Clover Reel"
            aria-describedby="name-hint"
            onChange={(e) => setName(e.target.value)}
            className="bg-background text-lg"
          />
          <p id="name-hint" className="text-sm text-muted-foreground">Leave it blank and we’ll pick a mower name.</p>
        </div>
        <fieldset className="grid gap-1.5">
          <legend className="mb-1.5 text-base font-medium">Mode</legend>
          <ToggleGroup
            value={[mode]}
            onValueChange={(v) => v[0] && setMode(v[0] as Mode)}
            className="grid w-full grid-cols-3 gap-1 rounded-xl bg-muted p-1"
            aria-label="Mode"
          >
            {MODES.map((m) => (
              <ToggleGroupItem key={m.id} value={m.id} className="display-caps h-11 rounded-lg text-lg aria-pressed:bg-card">
                {m.title}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
          <p className="min-h-6 text-muted-foreground" aria-live="polite">{MODES.find((m) => m.id === mode)?.line}</p>
        </fieldset>
        <Button type="submit" size="lg" disabled={busy} aria-busy={busy} className="display-caps h-14 rounded-xl text-3xl">
          {busy ? "Finding a field…" : joining ? "Mow with friends" : "Mow"}
        </Button>
        <p className="-mt-1 flex flex-wrap items-center gap-x-2 text-sm text-muted-foreground" aria-live="polite">
          <span>{status}</span>
          {joining && onClearParty && (
            <button type="button" className="inline-flex min-h-11 items-center underline underline-offset-4 hover:text-foreground" onClick={onClearParty}>
              Join any field instead
            </button>
          )}
        </p>
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-sm text-muted-foreground">
          <p>No accounts. We keep an anonymous play log (no IPs) to see what’s fun.</p>
          <nav className="-my-2 -mr-2 flex gap-1" aria-label="More">
            <a href="/gallery" className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-md px-2 underline underline-offset-4 hover:text-foreground" onClick={(e) => (e.preventDefault(), navigate("/gallery"))}>Gallery</a>
            <a href="/boards" className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-md px-2 underline underline-offset-4 hover:text-foreground" onClick={(e) => (e.preventDefault(), navigate("/boards"))}>Boards</a>
          </nav>
        </div>
      </form>
    </div>
  );
}
