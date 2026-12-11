import { useEffect, useState } from "react";
import { Download, Flag, Share2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { Spinner } from "@/components/ui/spinner";
import { DrawingCanvas } from "@/components/game/Stripes";
import { downloadDrawing, getDrawing, type GalleryItem } from "@/lib/gallery";
import { setPrefs } from "@/lib/prefs";
import { navigate } from "@/lib/router";
import { ReportDialog, shareLink, useItemDrawing } from "./Gallery";
import { ago, PageShell } from "./PageShell";

type Load = { state: "loading" } | { state: "missing" } | { state: "error" } | { state: "ready"; item: GalleryItem };

export function DrawingPage({ id, dark }: { id: string; dark: boolean }) {
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [reporting, setReporting] = useState(false);
  const item = load.state === "ready" ? load.item : null;
  const [ref, d] = useItemDrawing(item, false);

  useEffect(() => {
    let live = true;
    setLoad({ state: "loading" });
    getDrawing(id)
      .then((it) => live && setLoad(it ? { state: "ready", item: it } : { state: "missing" }))
      .catch(() => live && setLoad({ state: "error" }));
    return () => {
      live = false;
    };
  }, [id, attempt]);

  const drawOwn = () => {
    setPrefs({ mode: "stripes" });
    navigate("/");
  };

  const title = item ? `Stripes by ${item.name}` : "Stripe drawing";
  return (
    <PageShell title={title}>
      {load.state === "loading" && (
        <div className="grid min-h-64 place-items-center" role="status">
          <Spinner className="size-6" />
          <span className="sr-only">Loading the drawing</span>
        </div>
      )}
      {(load.state === "missing" || load.state === "error") && (
        <Empty>
          <EmptyHeader>
            <EmptyTitle className="display-caps text-2xl">{load.state === "missing" ? "This drawing has grown over" : "The gallery is unavailable"}</EmptyTitle>
            <EmptyDescription>
              {load.state === "missing"
                ? "It was taken down, or the link is wrong. There are plenty more in the gallery."
                : "It lives on the game server, which isn’t answering right now."}
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent className="flex-row justify-center">
            {load.state === "error" && (
              <Button variant="outline" onClick={() => setAttempt((n) => n + 1)}>
                Try again
              </Button>
            )}
            <Button onClick={() => navigate("/gallery")}>Open the gallery</Button>
          </EmptyContent>
        </Empty>
      )}
      {item && (
        <article className="grid gap-4">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div className="grid gap-1">
              <h1 className="display-caps text-4xl text-balance sm:text-5xl">{title}</h1>
              <p className="text-muted-foreground">
                Mowed in Stripes mode, <time dateTime={new Date(item.created_at).toISOString()}>{ago(item.created_at)}</time>.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" onClick={() => void shareLink(item)}>
                <Share2 aria-hidden />
                Share
              </Button>
              <Button variant="outline" disabled={!d} onClick={() => d && void downloadDrawing(d, item.name, dark)}>
                <Download aria-hidden />
                Download
              </Button>
              <Button variant="ghost" onClick={() => setReporting(true)}>
                <Flag aria-hidden />
                Report
              </Button>
            </div>
          </div>
          <div
            ref={ref}
            className={d && d.h > d.w ? "mx-auto aspect-[50/72] w-full max-w-[min(100%,calc(70dvh*50/72))]" : "mx-auto aspect-[72/50] w-full max-w-4xl"}
          >
            {d ? (
              <DrawingCanvas drawing={d} dark={dark} label={`Stripe drawing by ${item.name}`} className="size-full" />
            ) : (
              <div className="grid size-full place-items-center">
                <Spinner className="size-6" />
              </div>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            <Button onClick={drawOwn}>Mow your own</Button>
            <Button variant="ghost" onClick={() => navigate("/gallery")}>
              More in the gallery
            </Button>
          </div>
        </article>
      )}
      <ReportDialog item={reporting ? item : null} onClose={() => setReporting(false)} onDone={() => navigate("/gallery")} />
    </PageShell>
  );
}
