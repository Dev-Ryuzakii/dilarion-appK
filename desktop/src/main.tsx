// Start Base1 Watch before anything else so early errors are caught.
import "./services/watch";
import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import CallWindowApp from "./callWindow/CallWindowApp";
import { isCallWindow } from "./services/presence";
import { isTauri } from "./services/platform";
import { applyAppearance, loadAppearance } from "./theme";
import { captureMeetingLinkFromLocation } from "./services/meetingLinks";
import { captureGuestInviteFromLocation } from "./services/guests";

// Opened on a /meet/<code> link in the browser: remember the code through sign-in.
captureMeetingLinkFromLocation();
captureGuestInviteFromLocation();

// Theme tokens before first paint, for auth and onboarding too.
applyAppearance(loadAppearance());

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    {isCallWindow() ? <CallWindowApp /> : <App />}
  </React.StrictMode>,
);

// Register the service worker only in the hosted web build — never inside the
// Tauri desktop app (its own window isn't a PWA) and only where SW is supported
// and the page is secure (https or localhost).
if (!isTauri() && "serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost")) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js").catch(() => {});
  });
}
