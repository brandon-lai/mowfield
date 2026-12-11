import { GameView } from "@/components/game/GameView";
import { NotFound } from "@/components/NotFound";
import { Placeholder } from "@/components/Placeholder";
import { usePath } from "@/lib/router";

export default function App() {
  const path = usePath();
  if (path === "/" || path.startsWith("/p/")) return <GameView />;
  if (path === "/gallery") return <Placeholder title="Stripe gallery" line="Stripe drawings from Stripes mode will hang here." />;
  if (path === "/boards") return <Placeholder title="Daily boards" line="Today's highest tiers and most Re-Seeds will be listed here." />;
  return <NotFound />;
}
