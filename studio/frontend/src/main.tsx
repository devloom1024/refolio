import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { DilControlsProvider } from "@refolio/core/dil";
import { shadcnDilControls } from "@refolio/ui/dil-controls";
import { App } from "./App";
import { syncWindowAppearance } from "./lib/desktop-window";
import { readStoredColorScheme } from "./lib/theme";
import "./styles.css";

syncWindowAppearance(readStoredColorScheme());

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <DilControlsProvider controls={shadcnDilControls}>
      <App />
    </DilControlsProvider>
  </StrictMode>
);
