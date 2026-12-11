import { createRoot } from "react-dom/client";
import "./index.css";
import App from "./App.tsx";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { applyTheme, getPrefs } from "@/lib/prefs";

applyTheme(getPrefs().theme);

// No StrictMode: its double mount would create two WebGL contexts and Pixi apps on the same canvases.
createRoot(document.getElementById("root")!).render(
  <TooltipProvider>
    <App />
    <Toaster position="top-center" />
  </TooltipProvider>,
);
