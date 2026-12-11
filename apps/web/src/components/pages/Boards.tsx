import { useEffect, useState } from "react";
import { TIERS } from "@mowfield/sim";
import { Button } from "@/components/ui/button";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { Spinner } from "@/components/ui/spinner";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { badgeUrl } from "@/components/game/art";
import { StarIcon } from "@/components/game/HandIcons";
import { getBoards, type BoardRow } from "@/lib/gallery";
import { setPrefs } from "@/lib/prefs";
import { navigate } from "@/lib/router";
import { PageShell } from "./PageShell";

type Mode = "classic" | "zen";
type Data = Awaited<ReturnType<typeof getBoards>>;
type Load = { state: "loading" } | { state: "error" } | { state: "ready"; data: Data };

function untilReset(now = new Date()) {
  const next = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1);
  const m = Math.max(1, Math.round((next - now.getTime()) / 60000));
  return m < 60 ? `${m}\u00A0min` : `${Math.floor(m / 60)}\u00A0h ${m % 60}\u00A0min`;
}

function Board({ title, rows, kind, empty }: { title: string; rows: BoardRow[]; kind: "tier" | "reseeds"; empty: string }) {
  return (
    <section className="card-float grid content-start gap-2 p-4" aria-labelledby={`b-${kind}`}>
      <h2 id={`b-${kind}`} className="display-caps text-2xl">
        {title}
      </h2>
      {rows.length === 0 ? (
        <p className="py-6 text-muted-foreground">{empty}</p>
      ) : (
        <ol className="grid">
          {rows.map((r, i) => (
            <li key={`${r.name}-${i}`} className="flex min-h-14 items-center gap-3 border-t border-border py-1 first:border-t-0">
              <span className="w-6 text-right text-muted-foreground tabular-nums">{i + 1}</span>
              {kind === "tier" ? (
                <img src={badgeUrl(r.best_tier, 36)} alt="" width={36} height={36} className="size-9 shrink-0" />
              ) : (
                <StarIcon className="size-7 shrink-0 text-primary" />
              )}
              <span className="grid min-w-0 flex-1">
                <span className="truncate font-bold">{r.name}</span>
                {kind === "tier" && <span className="truncate text-sm text-muted-foreground">{TIERS[r.best_tier - 1]?.name}</span>}
              </span>
              <span className="shrink-0 text-right text-sm text-muted-foreground tabular-nums">
                {kind === "tier" ? `Tier ${r.best_tier}` : r.reseeds === 1 ? "1 Re-Seed" : `${r.reseeds} Re-Seeds`}
              </span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

export function BoardsPage() {
  const [mode, setMode] = useState<Mode>(() => (new URLSearchParams(location.search).get("mode") === "zen" ? "zen" : "classic"));
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let live = true;
    setLoad({ state: "loading" });
    history.replaceState(null, "", mode === "zen" ? "/boards?mode=zen" : "/boards");
    getBoards(mode)
      .then((data) => live && setLoad({ state: "ready", data }))
      .catch(() => live && setLoad({ state: "error" }));
    return () => {
      live = false;
    };
  }, [mode, attempt]);

  const play = () => {
    setPrefs({ mode });
    navigate("/");
  };

  return (
    <PageShell title="Daily boards">
      <div className="grid gap-1">
        <h1 className="display-caps text-4xl sm:text-5xl">Daily boards</h1>
        <p className="max-w-[60ch] text-pretty text-muted-foreground">
          Today’s best on the shared fields. The boards start fresh at midnight UTC, in {untilReset()}.
        </p>
      </div>
      <Tabs value={mode} onValueChange={(v) => setMode(v as Mode)}>
        <TabsList className="h-11 bg-muted">
          <TabsTrigger value="classic" className="h-full px-4 text-base">
            Classic
          </TabsTrigger>
          <TabsTrigger value="zen" className="h-full px-4 text-base">
            Zen
          </TabsTrigger>
        </TabsList>
      </Tabs>
      {load.state === "loading" && (
        <div className="grid min-h-48 place-items-center" role="status">
          <Spinner className="size-6" />
          <span className="sr-only">Loading the boards</span>
        </div>
      )}
      {load.state === "error" && (
        <Empty>
          <EmptyHeader>
            <EmptyTitle className="display-caps text-2xl">The boards are unavailable</EmptyTitle>
            <EmptyDescription>They live on the game server, which isn’t answering right now. Solo mowing still works.</EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button variant="outline" onClick={() => setAttempt((n) => n + 1)}>
              Try again
            </Button>
          </EmptyContent>
        </Empty>
      )}
      {load.state === "ready" && (
        <>
          <div className="grid items-start gap-4 md:grid-cols-2">
            <Board title="Highest tier" kind="tier" rows={load.data.tier} empty="Nobody has mowed here today. The top spot is open." />
            <Board title="Most Re-Seeds" kind="reseeds" rows={load.data.reseeds} empty="No Re-Seeds yet today. It takes reaching Tier 20." />
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Button onClick={play}>Mow in {mode === "zen" ? "Zen" : "Classic"}</Button>
            <p className="text-sm text-muted-foreground">Day {load.data.day}, UTC. Solo games don’t count.</p>
          </div>
        </>
      )}
    </PageShell>
  );
}
