// Start Base1 Watch before anything else so early errors are caught.
import "./services/watch";
import React, { useState } from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import CallWindowApp from "./callWindow/CallWindowApp";
import { isCallWindow } from "./services/presence";
import { isTauri } from "./services/platform";
import { applyAppearance, loadAppearance } from "./theme";
import { captureMeetingLinkFromLocation } from "./services/meetingLinks";
import { captureGuestInviteFromLocation } from "./services/guests";
import { parseAppLink, startDesktopDeepLinks } from "./services/appLinks";
import OpenInAppPage from "./components/OpenInAppPage";

// A /guest-invite or /meet link opened in the browser first offers the app
// (WhatsApp-style); "Continue in browser" keeps the code through sign-in.
const landingLink = !isTauri() && !isCallWindow()
  ? parseAppLink(`dilarion:/${window.location.pathname}`)
  : null;
function captureLinks() {
  captureMeetingLinkFromLocation();
  captureGuestInviteFromLocation();
}
if (!landingLink) captureLinks();

// Desktop app: dilarion:// links from the browser page or the OS.
if (isTauri() && !isCallWindow()) void startDesktopDeepLinks();

function Root() {
  const [landing, setLanding] = useState(landingLink);
  if (landing) {
    return <OpenInAppPage link={landing} onContinue={() => { captureLinks(); setLanding(null); }} />;
  }
  return isCallWindow() ? <CallWindowApp /> : <App />;
}

// Theme tokens before first paint, for auth and onboarding too.
applyAppearance(loadAppearance());

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <Root />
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
