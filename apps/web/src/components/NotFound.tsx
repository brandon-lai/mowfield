import { Button } from "@/components/ui/button";
import { navigate } from "@/lib/router";
import { Logo } from "@/components/game/Logo";

export function NotFound() {
  return (
    <main className="grid min-h-dvh place-items-center p-6">
      <div className="grid max-w-md justify-items-center gap-4 text-center">
        <Logo />
        <h1 className="label-display text-4xl">Nothing mowed here</h1>
        <p className="text-muted-foreground">This patch of the field doesn't exist. The lawn is back where you started.</p>
        <Button onClick={() => navigate("/")}>Back to the lawn</Button>
      </div>
    </main>
  );
}
