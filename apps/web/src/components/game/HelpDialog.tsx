import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Kbd } from "@/components/ui/kbd";

export function HelpDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="display-caps text-2xl">How to play</DialogTitle>
          <DialogDescription>Mow grass to grow. Long straight lines grow you faster.</DialogDescription>
        </DialogHeader>
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2.5 text-base">
          <dt>Mouse</dt>
          <dd className="text-muted-foreground">Your mower steers toward the pointer. Farther means faster.</dd>
          <dt>Arrow keys</dt>
          <dd className="text-muted-foreground">Drive in that direction at full speed, or combine two for a diagonal.</dd>
          <dt><Kbd>Space</Kbd></dt>
          <dd className="text-muted-foreground">Throttle burst, from Tier 4. Costs a little mass.</dd>
          <dt><Kbd>W</Kbd></dt>
          <dd className="text-muted-foreground">Eject clippings to slip away.</dd>
          <dt><Kbd>1</Kbd> <Kbd>2</Kbd> <Kbd>3</Kbd></dt>
          <dd className="text-muted-foreground">Wave, heart, nice stripes.</dd>
          <dt>Touch</dt>
          <dd className="text-muted-foreground">Drag on the left to steer. Tap the right side to burst, tap with two fingers to eject, and long-press for emotes.</dd>
        </dl>
        <p className="text-sm text-muted-foreground">In Classic, a mower can mow you if it is clearly bigger and its deck covers you. A red outline with an up arrow means bigger; blue with a down arrow means smaller.</p>
      </DialogContent>
    </Dialog>
  );
}
