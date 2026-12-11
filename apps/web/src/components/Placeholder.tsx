import { Button } from "@/components/ui/button";
import { navigate } from "@/lib/router";
import { Logo } from "@/components/game/Logo";

export function Placeholder({ title, line }: { title: string; line: string }) {
  return (
    <main className="mx-auto grid min-h-dvh max-w-3xl content-start gap-6 p-6">
      <a href="/" onClick={(e) => (e.preventDefault(), navigate("/"))} className="w-fit rounded-full" aria-label="Mowfield home">
        <Logo />
      </a>
      <h1 className="label-display text-4xl">{title}</h1>
      <p className="text-muted-foreground">{line} It opens with online play.</p>
      <Button variant="secondary" className="w-fit" onClick={() => navigate("/")}>Back to the lawn</Button>
    </main>
  );
}
