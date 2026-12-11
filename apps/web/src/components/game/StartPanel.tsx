import { useState } from "react";
import type { Mode } from "@mowfield/sim";
import { NAME_MAX } from "@mowfield/sim";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { usePrefs } from "@/lib/prefs";
import { navigate } from "@/lib/router";

const MODES: { id: Mode; title: string; line: string }[] = [
  { id: "zen", title: "Zen", line: "Nobody can mow you. Just mow." },
  { id: "classic", title: "Classic", line: "Mow smaller mowers, dodge bigger ones." },
  { id: "stripes", title: "Stripes", line: "A lawn of your own to draw on." },
];

export function StartPanel({ onMow, disabled }: { onMow: (name: string, mode: Mode) => void; disabled?: boolean }) {
  const [prefs] = usePrefs();
  const [name, setName] = useState(prefs.name);
  const [mode, setMode] = useState<Mode>(prefs.mode);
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
            placeholder="Leave blank for a mower name"
            onChange={(e) => setName(e.target.value)}
            className="bg-background text-lg"
          />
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
              <ToggleGroupItem key={m.id} value={m.id} className="label-display h-11 rounded-lg text-lg aria-pressed:bg-card">
                {m.title}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
          <p className="min-h-6 text-muted-foreground" aria-live="polite">{MODES.find((m) => m.id === mode)?.line}</p>
        </fieldset>
        <Button type="submit" size="lg" disabled={disabled} className="label-display h-14 rounded-xl text-3xl">
          Mow
        </Button>
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-sm text-muted-foreground">
          <p>Playing solo with bots in your browser. Online fields aren't open yet.</p>
          <nav className="-my-2 -mr-2 flex gap-1" aria-label="More">
            <a href="/gallery" className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-md px-2 underline underline-offset-4 hover:text-foreground" onClick={(e) => (e.preventDefault(), navigate("/gallery"))}>Gallery</a>
            <a href="/boards" className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-md px-2 underline underline-offset-4 hover:text-foreground" onClick={(e) => (e.preventDefault(), navigate("/boards"))}>Boards</a>
          </nav>
        </div>
      </form>
    </div>
  );
}
