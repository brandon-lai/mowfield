import { useEffect } from "react";
import { Logo } from "@/components/game/Logo";
import { MoonIcon, SunIcon } from "@/components/game/HandIcons";
import { Button } from "@/components/ui/button";
import { applyTheme, usePrefs } from "@/lib/prefs";
import { navigate, usePath } from "@/lib/router";
import { cn } from "@/lib/utils";

function NavLink({ to, children }: { to: string; children: React.ReactNode }) {
  const path = usePath();
  const here = path === to;
  return (
    <a
      href={to}
      aria-current={here ? "page" : undefined}
      onClick={(e) => (e.preventDefault(), navigate(to))}
      className={cn(
        "display-caps inline-flex min-h-11 items-center rounded-lg border border-transparent px-2.5 text-lg sm:px-3 text-muted-foreground transition-colors duration-150 ease-out hover:text-foreground",
        here && "bg-card text-foreground shadow-[var(--shadow-card)]",
      )}
    >
      {children}
    </a>
  );
}

/** The Operate surfaces (gallery, boards): the lawn steps back and the page is cream. */
export function PageShell({ title, children }: { title: string; children: React.ReactNode }) {
  const [prefs, setPrefs] = usePrefs();
  const dark = prefs.theme === "dark";
  useEffect(() => applyTheme(prefs.theme), [prefs.theme]);
  useEffect(() => {
    document.title = `${title} · Mowfield`;
    return () => {
      document.title = "Mowfield";
    };
  }, [title]);
  return (
    <div className="min-h-dvh">
      <header className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-2 gap-y-2 p-3 sm:gap-x-4 sm:p-4">
        <a href="/" className="rounded-full" aria-label="Mowfield home" onClick={(e) => (e.preventDefault(), navigate("/"))}>
          <Logo className="hidden sm:block" />
          <Logo compact className="sm:hidden" />
        </a>
        <nav aria-label="Pages" className="flex gap-0.5 sm:gap-1">
          <NavLink to="/gallery">Gallery</NavLink>
          <NavLink to="/boards">Boards</NavLink>
        </nav>
        <div className="ml-auto flex items-center gap-2">
          <Button
            variant="secondary"
            size="icon"
            className="card-float rounded-full bg-card"
            aria-label={dark ? "Use the light theme" : "Use the dark theme"}
            onClick={() => setPrefs({ theme: dark ? "light" : "dark" })}
          >
            {dark ? <SunIcon /> : <MoonIcon />}
          </Button>
          <Button onClick={() => navigate("/")}>Mow</Button>
        </div>
      </header>
      <main className="mx-auto grid max-w-6xl gap-6 px-3 pt-4 pb-16 sm:px-4">{children}</main>
    </div>
  );
}

const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });

export function ago(t: number, now = Date.now()) {
  const s = Math.round((t - now) / 1000);
  if (s > -60) return "just now";
  const m = Math.round(s / 60);
  if (m > -60) return rtf.format(m, "minute");
  const h = Math.round(m / 60);
  if (h > -24) return rtf.format(h, "hour");
  return rtf.format(Math.round(h / 24), "day");
}
