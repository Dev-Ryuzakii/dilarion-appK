import { useEffect, useState } from 'react';
import LoginScreen, { View as LoginView } from './screens/LoginScreen';
import LinkDeviceScreen from './screens/LinkDeviceScreen';
import HomeScreen from './screens/HomeScreen';
import SetupWizard from './screens/SetupWizard';
import { ensureDeviceRegistered } from './services/keys';
import { logoutSession } from './services/api';
import UpdateRequiredScreen from './components/UpdateRequiredScreen';
import { checkForUpdate, type AvailableUpdate } from './services/updater';
import { initOrgContext, onActiveOrgChange, setActiveOrg } from './services/orgContext';
import {
  SESSION_KEY,
  SESSION_INVALID_EVENT,
  clearStoredSession,
  takeInvalidReason,
} from './services/session';
import './App.css';

const SESSION_TTL = 7 * 24 * 60 * 60 * 1000; // 7 days

interface StoredSession {
  token: string;
  username: string;
  loginTime: number;
}

function loadSession(): { token: string; username: string } | null {
  try {
    // Older releases persisted bearer tokens beyond the browser session.
    localStorage.removeItem(SESSION_KEY);
    const raw = sessionStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const s: StoredSession = JSON.parse(raw);
    if (Date.now() - s.loginTime > SESSION_TTL) {
      sessionStorage.removeItem(SESSION_KEY);
      return null;
    }
    return { token: s.token, username: s.username };
  } catch {
    sessionStorage.removeItem(SESSION_KEY);
    return null;
  }
}

function saveSession(token: string, username: string) {
  const s: StoredSession = { token, username, loginTime: Date.now() };
  sessionStorage.setItem(SESSION_KEY, JSON.stringify(s));
}

// Idle auto-logout was removed. Forget what older releases stored for it so
// nobody stays on the old lock screen.
function clearOldIdleLock() {
  try {
    localStorage.removeItem('dilarion_last_active');
    localStorage.removeItem('dilarion_idle_locked_user');
  } catch { /* storage off */ }
}

function initialSession(): { token: string; username: string } | null {
  clearOldIdleLock();
  return loadSession();
}

export default function App() {
  const [session, setSession] = useState<{ token: string; username: string } | null>(initialSession);
  // Organization on screen (null = home). Guests of other organizations switch it.
  const [activeOrg, setActiveOrgState] = useState<number | null>(() => (session ? initOrgContext(session.username) : null));
  useEffect(() => onActiveOrgChange(setActiveOrgState), []);
  useEffect(() => {
    if (session) setActiveOrgState(initOrgContext(session.username));
  }, [session?.username]);
  // Set when the server retires the token out from under us, so the sign-in
  // screen can say why instead of the app silently emptying itself.
  const [sessionEndedNotice, setSessionEndedNotice] = useState<string | null>(() => takeInvalidReason());
  // QR linking is the default entry, username/token sign-in is the fallback.
  const [usePassword, setUsePassword] = useState(false);
  const [startView, setStartView] = useState<LoginView>('login');
  const [requiredUpdate, setRequiredUpdate] = useState<AvailableUpdate | null>(null);

  // Production desktop only. Once an update is found the screen stays up
  // until the user taps Update. Nothing else in the app is reachable.
  useEffect(() => {
    checkForUpdate().then(update => { if (update) setRequiredUpdate(update); });
  }, []);

  // ── Session retired server-side ──────────────────────────────────────────
  // A newer sign-in in the same platform group, or an expiry, deactivates this
  // token. apiFetch reports it; all we can do is drop the dead session and ask
  // the user to sign in again.
  useEffect(() => {
    const onInvalid = () => {
      const reason = takeInvalidReason();
      if (!session) return; // Nothing of ours to drop - leave the reason cleared.
      clearStoredSession();
      setSessionEndedNotice(reason);
      setStartView('login');
      setUsePassword(true);
      setSession(null);
    };
    window.addEventListener(SESSION_INVALID_EVENT, onInvalid);
    // A child can reject a restored token before this effect subscribes.
    // The notifier has already removed it from storage in that case.
    if (session && !sessionStorage.getItem(SESSION_KEY)) onInvalid();
    return () => window.removeEventListener(SESSION_INVALID_EVENT, onInvalid);
  }, [session]);

  function handleLogin(t: string, u: string) {
    saveSession(t, u);
    // Make sure this desktop has its own device key registered so others can
    // encrypt to it and it can find its own entry when decrypting.
    ensureDeviceRegistered(t, u).catch(() => {});
    setSessionEndedNotice(null);
    setSession({ token: t, username: u });
    setUsePassword(false);
  }

  function handleLogout() {
    setActiveOrg(null);
    if (session) logoutSession(session.token);
    clearStoredSession();
    setSession(null);
  }

  if (requiredUpdate) {
    return <UpdateRequiredScreen version={requiredUpdate.version} onUpdate={requiredUpdate.install} />;
  }
  if (session) {
    return (
      <SetupWizard token={session.token} username={session.username}>
        {/* Keyed by the active organization: switching remounts the home screen so
            every list reloads for the organization now on screen. */}
        <HomeScreen key={`org-${activeOrg ?? 'home'}`} token={session.token} username={session.username} onLogout={handleLogout} />
      </SetupWizard>
    );
  }
  if (usePassword) {
    return <LoginScreen onLogin={handleLogin} onBack={() => { setUsePassword(false); setStartView('login'); }} initialView={startView} notice={sessionEndedNotice} />;
  }
  return (
    <LinkDeviceScreen
      onLinked={handleLogin}
      onUsePassword={() => { setStartView('login'); setUsePassword(true); }}
      onActivate={() => { setStartView('activate'); setUsePassword(true); }}
    />
  );
}
