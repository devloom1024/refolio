import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { DilControlsProvider } from "@refolio/core/dil";
import { shadcnDilControls } from "@refolio/ui/dil-controls";
import { App } from "./App";
import "./styles.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <DilControlsProvider controls={shadcnDilControls}>
      <App />
    </DilControlsProvider>
  </StrictMode>
);
