import { useEffect, useState } from "react";
import { fmtMass } from "@/lib/format";
import { ERAS, MAX_TIER, TIERS, ringName, tierDef } from "@mowfield/sim";
import type { Hud as HudState } from "@/game/game";
import { EMOTES } from "@/game/art/icons";
import { Kbd } from "@/components/ui/kbd";
import { cn } from "@/lib/utils";
import { badgeUrl } from "./art";
import { Gauge } from "./Gauge";
import { Minimap } from "./Minimap";
import { StarIcon } from "./HandIcons";
import { StripesCard } from "./Stripes";

/** Re-Seed stars after a name: one star, and the count from two. */
function Stars({ n, className }: { n: number; className?: string }) {
  if (n <= 0) return null;
  return (
    <span className={cn("inline-flex shrink-0 items-center gap-0.5 text-foreground", className)} title={`Re-Seeded ${n} ${n === 1 ? "time" : "times"}`}>
      <StarIcon className="size-4" />
      {n > 1 && <span className="text-xs font-bold tabular-nums">{n}</span>}
      <span className="sr-only">{`, ${n} Re-Seed${n === 1 ? "" : "s"}`}</span>
    </span>
  );
}


function Leaderboard({ hud }: { hud: HudState }) {
  const rows = hud.board.slice(0, 10);
  const meShown = rows.some((r) => r.me);
  return (
    <section aria-label="Leaderboard" className="card-float hidden w-60 p-3 md:block">
      <div className="mb-1.5 flex items-baseline justify-between gap-2">
        <h2 className="display-caps text-lg">Leaderboard</h2>
        <span className="text-xs text-muted-foreground">{hud.online ? "Online" : "Solo"}</span>
      </div>
      <ol className="grid gap-0.5 text-sm">
        {rows.map((r, i) => (
          <li key={r.id} className={cn("flex items-center gap-2 rounded-md px-1.5 py-0.5", r.me && "bg-muted font-bold")}>
            <span className="w-5 text-right text-muted-foreground tabular-nums">{i + 1}</span>
            <span className="flex min-w-0 flex-1 items-center gap-1">
              <span className="truncate">{r.name}</span>
              <Stars n={r.stars} />
            </span>
            {r.bot && <span className="rounded-sm border border-dashed border-border px-1 text-xs text-muted-foreground" title="Bot">bot</span>}
            <span className="tabular-nums">{fmtMass(r.mass)}</span>
          </li>
        ))}
        {!meShown && hud.rank > 0 && (
          <li className="mt-1 flex items-center gap-2 rounded-md border-t border-dashed border-border bg-muted px-1.5 pt-1 font-bold">
            <span className="w-5 text-right tabular-nums">{hud.rank}</span>
            <span className="flex min-w-0 flex-1 items-center gap-1">
              <span className="truncate">{hud.name}</span>
              <Stars n={hud.stars} />
            </span>
            <span className="tabular-nums">{fmtMass(hud.mass)}</span>
          </li>
        )}
      </ol>
    </section>
  );
}

function TierRow({ tier, best }: { tier: number; best: number }) {
  const era = tierDef(tier).era;
  const tiers = TIERS.filter((t) => t.era === era || t.tier === Math.min(MAX_TIER, TIERS.filter((u) => u.era === era).at(-1)!.tier + 1));
  return (
    <ul className="flex items-center gap-1" aria-label={`${ERAS[era].name} tiers`}>
      {tiers.map((t) => {
        const locked = t.tier > Math.max(tier, best);
        return (
          <li key={t.tier}>
            <img
              src={badgeUrl(t.tier, 26, locked)}
              width={26}
              height={26}
              alt={`Tier ${t.tier}, ${t.name}${locked ? ", locked" : ""}`}
              title={`Tier ${t.tier}: ${t.name}`}
              className={cn("rounded-full", t.tier === tier && "outline-2 outline-offset-1 outline-gauge")}
            />
          </li>
        );
      })}
    </ul>
  );
}

function ReseedCard({ stars, layer }: { stars: number; layer: string }) {
  return (
    <div role="status" className="pointer-events-none absolute inset-x-0 top-[7.5rem] flex justify-center px-3 md:top-20 md:pr-[17rem] xl:pr-3 motion-safe:animate-in motion-safe:fade-in-0 motion-safe:slide-in-from-top-2">
      <div className="flex items-center gap-3 rounded-full bg-badge py-2 pr-6 pl-3 text-badge-thread shadow-card outline-2 -outline-offset-6 outline-dashed outline-badge-thread/70">
        <span className="grid size-12 place-items-center rounded-full bg-badge-thread text-badge">
          <StarIcon className="size-8" />
        </span>
        <div>
          <p className="display-caps text-xl">Re-Seeded</p>
          <p className="text-sm opacity-90">
            {layer}. Back to a reel mower on a bigger lawn. Star {stars}, +{Math.min(50, stars * 5)}% growth.
          </p>
        </div>
      </div>
    </div>
  );
}

function EvolutionCard({ tier }: { tier: number }) {
  const t = tierDef(tier);
  return (
    <div role="status" className="pointer-events-none absolute inset-x-0 top-[7.5rem] flex justify-center px-3 md:top-20 md:pr-[17rem] xl:pr-3 motion-safe:animate-in motion-safe:fade-in-0 motion-safe:slide-in-from-top-2">
      <div className="flex items-center gap-3 rounded-full bg-badge py-2 pr-6 pl-2 text-badge-thread shadow-card outline-2 -outline-offset-6 outline-dashed outline-badge-thread/70">
        <img src={badgeUrl(tier, 52)} width={52} height={52} alt="" />
        <div>
          <p className="display-caps text-xl">{t.name}</p>
          <p className="text-sm opacity-90">{t.change}</p>
        </div>
      </div>
    </div>
  );
}

export function Hud({
  hud,
  emotes,
  onEmote,
  onCloseEmotes,
  stripes,
}: {
  hud: HudState;
  emotes: { x: number; y: number } | null;
  onEmote: (n: number) => void;
  onCloseEmotes: () => void;
  /** A Stripes round: the clock and Finish take the mower card's place, and the race UI goes. */
  stripes?: { left: number; onFinish: () => void };
}) {
  const t = tierDef(hud.tier);
  const next = hud.tier < MAX_TIER ? tierDef(hud.tier + 1) : null;
  const [evo, setEvo] = useState<number | null>(null);
  useEffect(() => {
    if (!hud.evolvedTo) return;
    setEvo(hud.evolvedTo);
    const id = setTimeout(() => setEvo(null), 3200);
    return () => clearTimeout(id);
  }, [hud.evolvedTo]);
  const touch = matchMedia("(pointer: coarse)").matches;
  // Touch players get a one-line coach for the first few seconds of each round.
  const [coach, setCoach] = useState(touch);
  useEffect(() => {
    if (!touch) return;
    const id = setTimeout(() => setCoach(false), 7000);
    return () => clearTimeout(id);
  }, [touch]);

  return (
    <>
      {!stripes && <div className="pointer-events-none absolute top-[4.75rem] right-3 grid justify-items-end gap-2 sm:right-4">
        <Leaderboard hud={hud} />
        {hud.rank > 0 && (
          <p className="card-float px-3 py-1.5 text-sm font-bold md:hidden">
            #{hud.rank} of {hud.total}
          </p>
        )}
      </div>}

      {hud.mowedBy && (
        <div role="status" className="pointer-events-none absolute inset-x-0 top-[7.5rem] flex justify-center px-3 md:top-20 md:pr-[17rem] xl:pr-3">
          <p className="card-float px-4 py-2 text-center">
            Mowed by <b>{hud.mowedBy}</b>. Back to Tier 1, best tier kept.
          </p>
        </div>
      )}
      {hud.reseeded && !hud.mowedBy && <ReseedCard stars={hud.reseeded.stars} layer={hud.reseeded.layer} />}
      {evo && !hud.mowedBy && !hud.reseeded && <EvolutionCard tier={evo} />}
      {coach && !evo && !hud.mowedBy && !hud.reseeded && (
        <p className="card-float pointer-events-none absolute inset-x-3 bottom-36 mx-auto w-fit max-w-[22rem] px-3 py-2 text-center text-sm">
          {stripes ? "Drag on the left to steer." : <>Drag on the left to steer. Tap the right side to burst{hud.burstLocked ? " (from Tier 4)" : ""}.</>}
        </p>
      )}

      <div className="pointer-events-none absolute inset-x-0 bottom-0 flex items-end justify-between gap-2 p-3 sm:p-4">
        <div className="hidden w-56 lg:block" aria-hidden={touch}>
          {!touch && !stripes && (
            <ul className="card-float grid w-fit gap-1.5 px-3 py-2.5 text-sm whitespace-nowrap">
              <li>
                <Kbd>Space</Kbd> burst{hud.burstLocked && <span className="text-muted-foreground">, from Tier 4</span>}
              </li>
              <li><Kbd>W</Kbd> eject</li>
              <li><Kbd>←</Kbd><Kbd>↑</Kbd><Kbd>→</Kbd><Kbd>↓</Kbd> steer</li>
              <li><Kbd>1</Kbd><Kbd>2</Kbd><Kbd>3</Kbd> emotes</li>
            </ul>
          )}
        </div>

        {stripes ? (
          <StripesCard left={stripes.left} onFinish={stripes.onFinish} />
        ) : (
        <section aria-label="Your mower" className="card-float pointer-events-auto flex min-w-0 flex-1 items-center gap-3 p-2.5 pr-3 sm:max-w-[30rem] sm:flex-none sm:p-3">
          <img src={badgeUrl(hud.tier, 56)} width={56} height={56} alt="" className="hidden shrink-0 sm:block" />
          <div className="grid min-w-0 flex-1 gap-1">
            <p className="display-caps line-clamp-2 text-balance text-xl leading-[1.05] sm:text-2xl">{t.name}</p>
            <p className="flex items-baseline gap-2 truncate text-sm text-muted-foreground">
              <span className="hidden min-w-0 items-center gap-1 sm:inline-flex">
                <span className="truncate">{hud.name}</span>
                <Stars n={hud.stars} />
              </span>
              <span className="text-foreground font-bold tabular-nums">{fmtMass(hud.mass)}</span>
              {hud.stripe > 1.01 && <span className="tabular-nums">stripe ×{hud.stripe.toFixed(2)}</span>}
            </p>
            <TierRow tier={hud.tier} best={hud.bestTier} />
          </div>
          <Gauge value={hud.progress} label={next ? `Progress to ${next.name}` : "Top tier"} size={touch ? 72 : 88} />
        </section>
        )}

        <div className={cn("pointer-events-auto grid justify-items-center gap-1", stripes && "invisible max-sm:hidden")} aria-hidden={!!stripes}>
          <Minimap x={hud.x} y={hud.y} ring={hud.ring} size={touch ? 84 : 112} />
          <p className="display-caps text-sm text-foreground/80">{ringName(hud.ring)}</p>
        </div>
      </div>

      {emotes && (
        <div className="absolute inset-0" onPointerDown={onCloseEmotes}>
          <div className="card-float absolute flex -translate-1/2 gap-1 rounded-full p-1.5" style={{ left: emotes.x, top: emotes.y - 56 }} role="menu" aria-label="Emotes">
            {EMOTES.map((e, i) => (
              <button
                key={e}
                role="menuitem"
                className="grid size-11 place-items-center rounded-full text-sm font-bold hover:bg-muted motion-safe:active:scale-[0.96]"
                onPointerDown={(ev) => ev.stopPropagation()}
                onClick={() => onEmote(i + 1)}
              >
                {e === "Nice stripes" ? "Nice" : e}
              </button>
            ))}
          </div>
        </div>
      )}
    </>
  );
}
