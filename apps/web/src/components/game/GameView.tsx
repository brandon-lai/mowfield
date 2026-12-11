import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { STRIPES_LAWN, STRIPES_ROUND_S, T, captureDrawing, cleanName, tierDef, type Drawing, type Mode } from "@mowfield/sim";
import { fmtMass } from "@/lib/format";
import { Game, type Hud as HudState } from "@/game/game";
import { LocalTransport, SocketTransport } from "@/game/transport";
import { webgl2Available } from "@/game/lawn";
import { sound } from "@/game/audio";
import { applyTheme, usePrefs, useReducedMotion } from "@/lib/prefs";
import { matchField, partyFromUrl, partyLink, partyMode, partyWithFromUrl, serverUp, socketUrl } from "@/lib/server";
import { metrics } from "@/lib/metrics";
import { StartPanel } from "./StartPanel";
import { Hud } from "./Hud";
import { TopBar } from "./TopBar";
import { NoWebGL } from "./NoWebGL";
import { StripesEnd } from "./Stripes";

const PAGE = { light: [0.953, 0.941, 0.894], dark: [0.059, 0.086, 0.059] } as const;

/** The start screen's lawn: a small striped lawn an autopilot mows back and forth. */
export const DEMO = { w: 28, h: 17, warm: 70 };
/** Phones in portrait get a squarer demo lawn, so it fills the space above the start card. */
const DEMO_PHONE = { w: 17, h: 19 };
/** Rejoin tries after a dropped socket, and the wait before each. */
const RECONNECT_TRIES = 3;
const RECONNECT_MS = [400, 1500, 4000];

/** Resolves once the socket is open; rejects if it closes first or takes too long. */
function opened(t: SocketTransport, ms: number) {
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => (t.close(), reject(new Error("timeout"))), ms);
    t.onopen = () => (clearTimeout(timer), resolve());
    t.onclose = (why) => (clearTimeout(timer), reject(new Error(why)));
  });
}

/** While online the address bar is this field's party link, so copying it from the browser works too. */
function setUrlParty(field: string | null, withId = 0) {
  history.replaceState(null, "", field ? partyLink(field, withId).slice(location.origin.length) : "/");
}

/** My mower id once the server's welcome arrives (0 if it doesn't within 5 s). */
async function waitForId(g: Game) {
  for (let i = 0; i < 50; i++) {
    if (g.mirror.welcomed) return g.mirror.myId;
    await new Promise((r) => setTimeout(r, 100));
  }
  return 0;
}

function startDemo(g: Game) {
  const b = window.innerWidth < 640 && window.innerHeight > window.innerWidth ? DEMO_PHONE : DEMO;
  g.connect(new LocalTransport({ seed: 7, mode: "stripes", bounds: { w: b.w, h: b.h }, demo: true, warm: DEMO.warm, botMin: 0 }), "start", "", "stripes");
}

export function GameView() {
  const [prefs, setPrefs] = usePrefs();
  const reduced = useReducedMotion();
  const surface = useRef<HTMLDivElement>(null);
  const lawnCv = useRef<HTMLCanvasElement>(null);
  const actorCv = useRef<HTMLCanvasElement>(null);
  const game = useRef<Game | null>(null);
  const [gl] = useState(webgl2Available);
  const [hud, setHud] = useState<HudState | null>(null);
  const [stick, setStick] = useState<{ bx: number; by: number; kx: number; ky: number } | null>(null);
  const [emotes, setEmotes] = useState<{ x: number; y: number } | null>(null);
  const [phase, setPhase] = useState<"start" | "play">("start");
  const [party, setParty] = useState<string | null>(partyFromUrl);
  const [partyWith] = useState(partyWithFromUrl);
  const [field, setField] = useState<string | null>(null);
  const [connecting, setConnecting] = useState(false);
  /** The online field we're on, so a dropped socket can rejoin it instead of ending the game. */
  const onlineRef = useRef<{ field: string; name: string; mode: Mode; tries: number } | null>(null);
  /** A Stripes round: the sim time it started, the name it's signed with, and the finished drawing. */
  const round = useRef<{ start: number | null; name: string; w: number; h: number } | null>(null);
  const [drawing, setDrawing] = useState<{ d: Drawing; name: string; online: boolean; early: boolean; left: number } | null>(null);

  useLayoutEffect(() => {
    if (!gl) return;
    const g = new Game(
      lawnCv.current!,
      actorCv.current!,
      surface.current!,
      {
        hud: setHud,
        stick: setStick,
        emoteMenu: (open, x, y) => setEmotes(open ? { x: x ?? 0, y: y ?? 0 } : null),
        lockedBurst: () => toast("Throttle burst unlocks at Tier 4.", { id: "burst" }),
        fatal: (why) => {
          const on = g.online ? onlineRef.current : null;
          if (on && on.tries < RECONNECT_TRIES) {
            // A dropped socket (a network blip, a Cloudflare restart) rejoins the same field.
            on.tries++;
            g.input.enabled = false;
            toast("Connection dropped. Rejoining your field…", { id: "rejoin" });
            const resume = g.resumeKey;
            const was = g.mirror.myId;
            setTimeout(() => {
              if (onlineRef.current !== on || game.current !== g) return;
              const t = new SocketTransport(socketUrl(on.field));
              opened(t, 6000).then(
                () => {
                  if (onlineRef.current !== on || game.current !== g) return t.close();
                  g.connect(t, "play", on.name, on.mode, "", 0, resume);
                  void waitForId(g).then((id) => {
                    if (game.current !== g || !g.online) return;
                    on.tries = 0;
                    setUrlParty(on.field, id);
                    toast(id === was ? "Back on your field, right where you were." : "Back on your field. The server had let your mower go, so you restart at Tier 1.", { id: "rejoin" });
                  });
                },
                () => g.hooks.fatal("closed"),
              );
            }, RECONNECT_MS[on.tries - 1]);
            return;
          }
          onlineRef.current = null;
          metrics.end();
          if (on || g.online) toast.error("Lost the connection to the field. Back to the start.", { id: "rejoin" });
          else {
            console.warn("field stopped:", why);
            toast.error("The game stopped unexpectedly. Back to the start.");
          }
          g.leave();
          setField(null);
          setUrlParty(null);
          setPhase("start");
          startDemo(g);
        },
        notice: (n) => {
          if (n !== "full") return;
          toast("That field filled up just as you joined. Press Mow to try another.");
          onlineRef.current = null;
          g.leave();
          setField(null);
          setUrlParty(null);
          setPhase("start");
          startDemo(g);
        },
        evolved: (t) => metrics.tier(t),
        reseeded: (n) => metrics.reseed(n),
      },
      { reduced, dark: prefs.theme === "dark", page: [...PAGE[prefs.theme]] as [number, number, number] },
    );
    game.current = g;
    (window as unknown as { __mow: unknown }).__mow = { game: g, sound };
    void g.start(true).then(() => startDemo(g));
    const ro = new ResizeObserver(() => g.resize());
    ro.observe(surface.current!);
    const vis = () => g.local?.pause(document.visibilityState !== "visible");
    document.addEventListener("visibilitychange", vis);
    return () => {
      ro.disconnect();
      document.removeEventListener("visibilitychange", vis);
      g.dispose();
      game.current = null;
    };
    // The game lives for the page; prefs flow in through the effect below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gl]);

  useEffect(() => {
    applyTheme(prefs.theme);
    const g = game.current;
    if (g) {
      g.prefs.dark = prefs.theme === "dark";
      g.prefs.page = [...PAGE[prefs.theme]] as [number, number, number];
      g.prefs.reduced = reduced;
    }
    sound.fxVol = prefs.fx;
    sound.musicVol = prefs.music;
    sound.muted = prefs.muted;
    sound.applyVolumes();
  }, [prefs.theme, prefs.fx, prefs.music, prefs.muted, reduced]);

  const mow = async (rawName: string, mode: Mode) => {
    const g = game.current;
    if (!g || connecting) return;
    sound.unlock();
    const name = cleanName(rawName, (Math.random() * 1e6) | 0);
    setPrefs({ name: rawName.trim(), mode });
    const solo = () => {
      const devSeed = import.meta.env.DEV ? (window as { __SEED?: number }).__SEED : undefined;
      const seed = devSeed ?? (Math.random() * 2 ** 31) | 0;
      const stripes = mode === "stripes";
      // A portrait phone gets the same lawn stood upright, so it fills the screen instead of a strip of it.
      const lawn = innerHeight > innerWidth * 1.15 ? { w: STRIPES_LAWN.h, h: STRIPES_LAWN.w } : { ...STRIPES_LAWN };
      g.connect(new LocalTransport({ seed, mode, bounds: stripes ? lawn : null, botMin: stripes ? 0 : 30, startMass: stripes ? (T.STRIPES_MASS as number) : undefined }), "play", name, mode);
      round.current = stripes ? { start: null, name, ...lawn } : null;
      setDrawing(null);
    };
    let joined: string | null = null;
    if (mode === "stripes") solo();
    else {
      setConnecting(true);
      try {
        const want = party && partyMode(party) === mode ? party : null;
        const m = await matchField(mode, want);
        if (m.partyFull) toast("Your friend’s field is full, so you’re on another one.");
        const t = new SocketTransport(socketUrl(m.field));
        await opened(t, 6000);
        g.connect(t, "play", name, mode, "", want && !m.partyFull ? partyWith : 0);
        joined = m.field;
        onlineRef.current = { field: m.field, name, mode, tries: 0 };
      } catch {
        toast("Online fields are unavailable right now, so you’re mowing solo with bots.", { id: "offline" });
        solo();
      } finally {
        setConnecting(false);
      }
    }
    metrics.start(mode);
    setField(joined);
    setParty(null);
    setUrlParty(joined);
    if (joined) void waitForId(g).then((id) => game.current === g && g.online && setUrlParty(joined, id));
    setPhase("play");
    surface.current?.focus();
  };

  const copyParty = async () => {
    if (!field) return;
    const link = partyLink(field, game.current?.mirror.myId ?? 0);
    try {
      await navigator.clipboard.writeText(link);
      toast("Party link copied. Anyone who opens it joins this field.", { id: "party" });
    } catch {
      toast(`Party link: ${link}`, { id: "party", duration: 10000 });
    }
    metrics.share();
  };

  const finishRound = () => {
    const g = game.current;
    const r = round.current;
    if (!g || !r || drawing) return;
    round.current = null;
    g.local?.pause(true);
    g.input.enabled = false;
    const d = captureDrawing(g.mirror.tiles, r.w, r.h, g.mirror.serverNow);
    setDrawing({ d, name: r.name, online: true, early: (stripesLeft ?? 0) > 1, left: Math.max(0, stripesLeft ?? 0) });
    void serverUp().then((up) => !up && setDrawing((x) => x && x.d === d ? { ...x, online: false } : x));
  };

  // The round clock runs on simulation time, so a hidden tab (which pauses the sim) doesn't eat it.
  let stripesLeft: number | null = null;
  if (round.current && hud && hud.mode === "stripes" && hud.phase === "play") {
    if (round.current.start === null) round.current.start = hud.simTime;
    stripesLeft = STRIPES_ROUND_S - (hud.simTime - round.current.start);
  }
  useEffect(() => {
    if (stripesLeft !== null && stripesLeft <= 0) finishRound();
  });

  const leave = () => {
    const g = game.current;
    if (!g) return;
    round.current = null;
    setDrawing(null);
    onlineRef.current = null;
    g.leave();
    metrics.end();
    setField(null);
    setUrlParty(null);
    setPhase("start");
    setEmotes(null);
    setStick(null);
    startDemo(g);
  };

  return (
    <div className="relative h-dvh w-full overflow-hidden bg-background select-none">
      <div
        ref={surface}
        tabIndex={-1}
        aria-label="The lawn"
        className="absolute inset-0 touch-none outline-none"
        style={{ cursor: phase === "play" ? "crosshair" : "default" }}
      >
        {gl ? (
          <>
            <canvas ref={lawnCv} className="absolute inset-0 size-full" aria-hidden />
            <canvas ref={actorCv} className="absolute inset-0 size-full" aria-hidden />
          </>
        ) : (
          <NoWebGL />
        )}
      </div>

      {stick && (
        <div aria-hidden className="pointer-events-none absolute inset-0">
          <div className="absolute size-28 -translate-1/2 rounded-full border-2 border-card/70 bg-card/20" style={{ left: stick.bx, top: stick.by }} />
          <div className="absolute size-12 -translate-1/2 rounded-full bg-card shadow-card" style={{ left: stick.kx, top: stick.ky }} />
        </div>
      )}

      <TopBar
        phase={phase}
        onLeave={leave}
        onCopyParty={field ? copyParty : undefined}
        leaveWhat={
          stripesLeft !== null
            ? "Your drawing so far is lost. To post it or keep it, press Finish instead."
            : hud && hud.phase === "play"
              ? `Your ${tierDef(hud.tier).name} and its ${fmtMass(hud.mass)} mass end here.`
              : undefined
        }
      />

      {phase === "start" ? (
        gl && <StartPanel onMow={mow} busy={connecting} party={party} onClearParty={() => (setParty(null), setUrlParty(null))} />
      ) : (
        hud && hud.phase === "play" && (
          <Hud
            hud={hud}
            emotes={emotes}
            onEmote={(n) => {
              game.current?.input.sendEmote(n);
              setEmotes(null);
            }}
            onCloseEmotes={() => setEmotes(null)}
            stripes={stripesLeft !== null || drawing ? { left: drawing ? drawing.left : (stripesLeft ?? 0), onFinish: finishRound } : undefined}
          />
        )
      )}
      {drawing && (
        <StripesEnd
          key={drawing.d.grid.length + drawing.name}
          drawing={drawing.d}
          name={drawing.name}
          dark={prefs.theme === "dark"}
          online={drawing.online}
          early={drawing.early}
          onAgain={() => void mow(prefs.name ?? "", "stripes")}
          onLeave={leave}
        />
      )}
    </div>
  );
}
