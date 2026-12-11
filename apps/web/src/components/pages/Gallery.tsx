import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Flag, Share2 } from "lucide-react";
import type { Drawing } from "@mowfield/sim";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { Spinner } from "@/components/ui/spinner";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { DrawingCanvas } from "@/components/game/Stripes";
import { drawingLink, itemDrawing, listGallery, reportDrawing, shareDrawing, type GalleryItem } from "@/lib/gallery";
import { setPrefs } from "@/lib/prefs";
import { navigate } from "@/lib/router";
import { ago, PageShell } from "./PageShell";

type Tab = "featured" | "new";

/** Decodes a drawing's packed grid once it's near the screen. */
export function useItemDrawing(item: GalleryItem | null, lazy = true) {
  const ref = useRef<HTMLDivElement>(null);
  const [d, setD] = useState<Drawing | null>(null);
  useEffect(() => {
    if (!item) return;
    let live = true;
    const go = () => void itemDrawing(item).then((x) => live && setD(x)).catch(() => null);
    const el = ref.current;
    if (!lazy || !el || !("IntersectionObserver" in window)) {
      go();
      return () => {
        live = false;
      };
    }
    const io = new IntersectionObserver(
      (es) => {
        if (es.some((e) => e.isIntersecting)) {
          io.disconnect();
          go();
        }
      },
      { rootMargin: "400px" },
    );
    io.observe(el);
    return () => {
      live = false;
      io.disconnect();
    };
  }, [item, lazy]);
  return [ref, d] as const;
}

export async function shareLink(item: Pick<GalleryItem, "id" | "name">) {
  const url = drawingLink(item.id);
  void shareDrawing(item.id);
  if (navigator.share && matchMedia("(pointer: coarse)").matches) {
    try {
      await navigator.share({ title: `Stripes by ${item.name} · Mowfield`, url });
      return;
    } catch {
      // Cancelled, or not allowed: fall through to copying.
    }
  }
  try {
    await navigator.clipboard.writeText(url);
    toast("Link copied.", { id: "share" });
  } catch {
    toast(url, { id: "share", duration: 10000 });
  }
}

function IconAction({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger render={<Button variant="ghost" size="icon" aria-label={label} onClick={onClick} />}>{children}</TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

/** Report with a confirm step; three reports from different people hide a drawing. */
export function ReportDialog({ item, onClose, onDone }: { item: GalleryItem | null; onClose: () => void; onDone: (id: string) => void }) {
  const [busy, setBusy] = useState(false);
  const send = async () => {
    if (!item) return;
    setBusy(true);
    const ok = await reportDrawing(item.id).catch(() => false);
    setBusy(false);
    if (ok) {
      toast("Reported. It’s hidden from you now.", { id: "report" });
      onDone(item.id);
    } else toast("The report didn’t go through. Try again in a moment.", { id: "report" });
    onClose();
  };
  return (
    <Dialog open={!!item} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="display-caps text-2xl">Report this drawing?</DialogTitle>
          <DialogDescription>
            For anything rude or unkind. After a few reports from different people it comes down until it’s been checked.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="destructive" onClick={send} disabled={busy}>
            {busy && <Spinner />}
            Report
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function DrawingMeta({ item, onReport }: { item: GalleryItem; onReport: () => void }) {
  return (
    <div className="flex items-center gap-1 pl-1">
      <div className="grid min-w-0 flex-1">
        <p className="truncate font-bold">{item.name}</p>
        <p className="text-sm text-muted-foreground">
          <time dateTime={new Date(item.created_at).toISOString()}>{ago(item.created_at)}</time>
          {item.shares > 0 && <>, {item.shares === 1 ? "shared once" : `shared ${item.shares} times`}</>}
        </p>
      </div>
      <IconAction label="Share" onClick={() => void shareLink(item)}>
        <Share2 aria-hidden />
      </IconAction>
      <IconAction label="Report" onClick={onReport}>
        <Flag aria-hidden />
      </IconAction>
    </div>
  );
}

function Tile({ item, dark, onReport }: { item: GalleryItem; dark: boolean; onReport: () => void }) {
  const [ref, d] = useItemDrawing(item);
  return (
    <li className="card-float grid gap-2 p-2">
      <div ref={ref} className={item.h > item.w ? "aspect-[50/72]" : "aspect-[72/50]"}>
        <a href={`/g/${item.id}`} aria-label={`Open the stripe drawing by ${item.name}`} onClick={(e) => (e.preventDefault(), navigate(`/g/${item.id}`))} className="block size-full rounded-[calc(var(--radius-card)-0.5rem)]">
          {d ? <DrawingCanvas drawing={d} dark={dark} label={`Stripe drawing by ${item.name}`} className="size-full" /> : <span className="block size-full rounded-[inherit] bg-muted" />}
        </a>
      </div>
      <DrawingMeta item={item} onReport={onReport} />
    </li>
  );
}

type Load = { state: "loading" } | { state: "error" } | { state: "ready"; items: GalleryItem[]; more: boolean; busy?: boolean };

export function GalleryPage({ dark }: { dark: boolean }) {
  const [tab, setTab] = useState<Tab>(() => (new URLSearchParams(location.search).get("tab") === "new" ? "new" : "featured"));
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [reporting, setReporting] = useState<GalleryItem | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let live = true;
    setLoad({ state: "loading" });
    history.replaceState(null, "", tab === "new" ? "/gallery?tab=new" : "/gallery");
    listGallery(tab)
      .then((r) => live && setLoad({ state: "ready", items: r.items, more: r.items.length >= 24 }))
      .catch(() => live && setLoad({ state: "error" }));
    return () => {
      live = false;
    };
  }, [tab, attempt]);

  const more = async () => {
    if (load.state !== "ready") return;
    const last = load.items[load.items.length - 1];
    setLoad({ ...load, busy: true });
    try {
      const r = await listGallery(tab, last.created_at);
      setLoad({ state: "ready", items: [...load.items, ...r.items], more: r.items.length >= 24 });
    } catch {
      setLoad({ ...load, busy: false });
      toast("Couldn’t load more. Try again.", { id: "more" });
    }
  };

  const drawOwn = () => {
    setPrefs({ mode: "stripes" });
    navigate("/");
  };

  return (
    <PageShell title="Stripe gallery">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="grid gap-1">
          <h1 className="display-caps text-4xl sm:text-5xl">Stripe gallery</h1>
          <p className="max-w-[60ch] text-pretty text-muted-foreground">
            Pictures mowed into a lawn in three minutes, in Stripes mode.
          </p>
        </div>
        <Button variant="outline" onClick={drawOwn}>
          Mow your own
        </Button>
      </div>
      <Tabs value={tab} onValueChange={(v) => setTab(v as Tab)}>
        <TabsList className="h-11 bg-muted">
          <TabsTrigger value="featured" className="h-full px-4 text-base">
            Featured
          </TabsTrigger>
          <TabsTrigger value="new" className="h-full px-4 text-base">
            New
          </TabsTrigger>
        </TabsList>
      </Tabs>
      <p className="-mt-3 text-sm text-muted-foreground">
        {tab === "featured"
          ? "Newest first, once a drawing has been up for 15 minutes."
          : "Straight off the lawn, newest first. Report anything unkind."}
      </p>
      {load.state === "loading" && (
        <div className="grid min-h-48 place-items-center" role="status">
          <Spinner className="size-6" />
          <span className="sr-only">Loading drawings</span>
        </div>
      )}
      {load.state === "error" && (
        <Empty>
          <EmptyHeader>
            <EmptyTitle className="display-caps text-2xl">The gallery is unavailable</EmptyTitle>
            <EmptyDescription>It lives on the game server, which isn’t answering right now. Solo mowing still works.</EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button variant="outline" onClick={() => setAttempt((n) => n + 1)}>
              Try again
            </Button>
          </EmptyContent>
        </Empty>
      )}
      {load.state === "ready" && load.items.length === 0 && (
        <Empty>
          <EmptyHeader>
            <EmptyTitle className="display-caps text-2xl">{tab === "new" ? "Nothing new" : "Nothing featured yet"}</EmptyTitle>
            <EmptyDescription>
              {tab === "new" ? "No drawings in the last little while." : "Drawings show here 15 minutes after they’re posted."} Yours could be first.
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button onClick={drawOwn}>Mow a drawing</Button>
          </EmptyContent>
        </Empty>
      )}
      {load.state === "ready" && load.items.length > 0 && (
        <>
          <ul className="grid grid-cols-[repeat(auto-fill,minmax(16rem,1fr))] items-start gap-4">
            {load.items.map((it) => (
              <Tile key={it.id} item={it} dark={dark} onReport={() => setReporting(it)} />
            ))}
          </ul>
          {load.more && (
            <Button variant="outline" className="justify-self-center" onClick={more} disabled={load.busy}>
              {load.busy && <Spinner />}
              Load more
            </Button>
          )}
        </>
      )}
      <ReportDialog
        item={reporting}
        onClose={() => setReporting(null)}
        onDone={(id) => setLoad((l) => (l.state === "ready" ? { ...l, items: l.items.filter((x) => x.id !== id) } : l))}
      />
    </PageShell>
  );
}
