import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { initializeErrorTelemetry } from "./lib/errorTelemetry";

import App from "./App.tsx";

import "@fontsource/dm-sans";
import "@fontsource/playfair-display";
import "./index.css";

// Register Service Worker for offline support and performance optimizations
if ("serviceWorker" in navigator && import.meta.env.PROD) {
  window.addEventListener("load", () => {
    navigator.serviceWorker
      .register("/sw.js")
      .catch((error) => {
        console.error("Service Worker registration failed:", error);
      });
  });
}

initializeErrorTelemetry();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>
);
