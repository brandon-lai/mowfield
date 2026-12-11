import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { NAME_MAX, mowedCount, type Drawing } from "@mowfield/sim";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { downloadDrawing, drawingLink, paintDrawing, postDrawing } from "@/lib/gallery";
import { navigate } from "@/lib/router";
import { metrics } from "@/lib/metrics";

export function fmtClock(s: number) {
  const t = Math.max(0, Math.ceil(s));
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}`;
}

/** The Stripes round: time left and a Finish button, in the bottom card's place. */
export function StripesCard({ left, onFinish }: { left: number; onFinish: () => void }) {
  const low = left <= 15;
  return (
    <section aria-label="Stripes round" className="card-float pointer-events-auto flex min-w-0 flex-1 items-center gap-4 p-2.5 pl-4 sm:max-w-[30rem] sm:flex-none sm:p-3 sm:pl-5">
      <div className="grid min-w-0 flex-1 gap-0.5">
        <p className="display-caps text-xl leading-none sm:text-2xl">Stripes</p>
        <p className="text-sm text-muted-foreground text-pretty">Mow a picture. Nothing regrows until time’s up.</p>
      </div>
      <p className="display-caps text-3xl tabular-nums" aria-live={low ? "polite" : "off"}>
        <span className="sr-only">Time left </span>
        {fmtClock(left)}
      </p>
      <Button variant="secondary" onClick={onFinish}>
        Finish
      </Button>
    </section>
  );
}

/** A drawing painted from its tiles, sized to its box. */
export function DrawingCanvas({ drawing, dark, className, label }: { drawing: Drawing; dark: boolean; className?: string; label: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const cv = ref.current;
    if (!cv) return;
    const paint = () => {
      const r = cv.getBoundingClientRect();
      if (r.width > 0) paintDrawing(cv, drawing, r.width, r.height, { dark, clear: true });
    };
    paint();
    const ro = new ResizeObserver(paint);
    ro.observe(cv);
    return () => ro.disconnect();
  }, [drawing, dark]);
  return <canvas ref={ref} role="img" aria-label={label} className={className} />;
}

type Posting = { state: "idle" } | { state: "busy" } | { state: "done"; id: string } | { state: "error"; msg: string };

/** End of a Stripes round: the picture, a name, and Post / Download / Mow again. */
export function StripesEnd({
  drawing,
  name: initialName,
  dark,
  online,
  early,
  onAgain,
  onLeave,
}: {
  drawing: Drawing;
  name: string;
  dark: boolean;
  online: boolean;
  /** Finished before the clock ran out. */
  early: boolean;
  onAgain: () => void;
  onLeave: () => void;
}) {
  const [name, setName] = useState(initialName);
  const [post, setPost] = useState<Posting>({ state: "idle" });
  const empty = mowedCount(drawing) < 20;

  const submit = async () => {
    setPost({ state: "busy" });
    const r = await postDrawing(name, drawing);
    if (r.ok) {
      setPost({ state: "done", id: r.id });
      metrics.share();
      return;
    }
    setPost({
      state: "error",
      msg:
        r.reason === "slow"
          ? "That’s a lot of drawings from here today. Try again in an hour, or download this one."
          : r.reason === "bad"
            ? "The gallery couldn’t read this drawing. Download it instead."
            : "The gallery is unavailable right now. Download it instead.",
    });
  };

  const copy = async (id: string) => {
    try {
      await navigator.clipboard.writeText(drawingLink(id));
      toast("Link copied.", { id: "draw-link" });
    } catch {
      toast(drawingLink(id), { id: "draw-link", duration: 10000 });
    }
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onLeave()}>
      <DialogContent className="sm:max-w-2xl" showCloseButton={false}>
        <DialogHeader>
          <DialogTitle className="display-caps text-2xl">{early ? "Your lawn" : "Time’s up"}</DialogTitle>
          <DialogDescription>{empty ? "Hardly a stripe on it. Mow again?" : "Here’s your lawn. Post it to the gallery or keep it."}</DialogDescription>
        </DialogHeader>
        <DrawingCanvas drawing={drawing} dark={dark} label={`Stripe drawing by ${name || "you"}`} className={drawing.h > drawing.w ? "mx-auto aspect-[50/72] h-[min(50dvh,26rem)]" : "aspect-[72/50] w-full"} />
        {post.state === "done" ? (
          <div className="grid gap-2 rounded-xl bg-muted p-3">
            <p className="font-bold">Posted. It shows under New now, and in Featured after 15 minutes.</p>
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" onClick={() => copy(post.id)}>
                Copy link
              </Button>
              <Button variant="outline" onClick={() => navigate(`/g/${post.id}`)}>
                Open in the gallery
              </Button>
            </div>
          </div>
        ) : (
          online &&
          !empty && (
            <Field>
              <FieldLabel htmlFor="draw-name">Signed as</FieldLabel>
              <Input id="draw-name" value={name} maxLength={NAME_MAX} onChange={(e) => setName(e.target.value)} autoComplete="off" />
              <FieldDescription>Anyone can see the gallery. Names that aren’t kind get swapped for a mower name.</FieldDescription>
            </Field>
          )
        )}
        {post.state === "error" && (
          <p role="alert" className="text-sm text-destructive">
            {post.msg}
          </p>
        )}
        {!online && <p className="text-sm text-muted-foreground">The gallery is offline right now, so this drawing can only be downloaded.</p>}
        <DialogFooter className="flex-wrap gap-2 sm:justify-between">
          <Button variant="ghost" onClick={onLeave}>
            Back to start
          </Button>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => downloadDrawing(drawing, name, dark)}>
              Download PNG
            </Button>
            <Button variant="outline" onClick={onAgain}>
              Mow again
            </Button>
            {online && !empty && post.state !== "done" && (
              <Button onClick={submit} disabled={post.state === "busy"}>
                {post.state === "busy" && <Spinner />}
                Post to gallery
              </Button>
            )}
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
