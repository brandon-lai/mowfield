import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Slider } from "@/components/ui/slider";
import { Label } from "@/components/ui/label";
import { sound } from "@/game/audio";
import { usePrefs } from "@/lib/prefs";

export function SoundDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const [prefs, setPrefs] = usePrefs();
  const row = (id: string, label: string, v: number, set: (n: number) => void, hint: string) => (
    <div className="grid gap-2">
      <div className="flex items-baseline justify-between">
        <Label htmlFor={id} className="text-base">{label}</Label>
        <span className="text-muted-foreground tabular-nums">{Math.round(v * 100)}%</span>
      </div>
      <Slider
        id={id}
        aria-label={label}
        value={[Math.round(v * 100)]}
        onValueChange={(x) => set((Array.isArray(x) ? x[0] : x) / 100)}
        onValueCommitted={() => sound.tick()}
      />
      <p className="text-sm text-muted-foreground">{hint}</p>
    </div>
  );
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="label-display text-2xl">Sound</DialogTitle>
          <DialogDescription>Every sound is made in your browser as you play.</DialogDescription>
        </DialogHeader>
        {row("fx", "Effects", prefs.fx, (fx) => setPrefs({ fx, muted: false }), "The cutting crunch, the motor, the chime when you grow.")}
        {row("music", "Music", prefs.music, (music) => setPrefs({ music, muted: false }), "A slow, quiet bed under the mowing.")}
      </DialogContent>
    </Dialog>
  );
}
