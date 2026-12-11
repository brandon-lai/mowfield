import { GameView } from "@/components/game/GameView";
import { NotFound } from "@/components/NotFound";
import { BoardsPage } from "@/components/pages/Boards";
import { DrawingPage } from "@/components/pages/DrawingPage";
import { GalleryPage } from "@/components/pages/Gallery";
import { usePrefs } from "@/lib/prefs";
import { usePath } from "@/lib/router";

export default function App() {
  const path = usePath();
  const [prefs] = usePrefs();
  const dark = prefs.theme === "dark";
  if (path === "/" || path.startsWith("/p/")) return <GameView />;
  if (path === "/gallery") return <GalleryPage dark={dark} />;
  const g = /^\/g\/([a-z0-9]{8})$/.exec(path);
  if (g) return <DrawingPage key={g[1]} id={g[1]} dark={dark} />;
  if (path === "/boards") return <BoardsPage />;
  return <NotFound />;
}
