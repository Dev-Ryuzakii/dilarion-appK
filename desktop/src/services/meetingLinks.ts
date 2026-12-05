import { isTauri } from './platform';
import { parseMeetingLink } from './linkParse';

export { MEETING_LINK_BASE, meetingLinkFor, parseMeetingLink, buildMeetingIcs, meetingInviteText } from './linkParse';

// Shareable meeting links: https://web-dilarion.eibstratoc.com/meet/<JOIN_CODE>.
// The server sends the same shape as `join_url`; this builds it when an older
// server didn't. Inside the app a tap on one opens the meeting lobby instead
// of a browser tab.

/** Fired on window when a meeting link is tapped anywhere in the app. */
export const OPEN_MEETING_LINK_EVENT = 'dilarion:open-meeting-link';

/** Where a /meet link opened in the browser waits until sign-in is done. */
const PENDING_KEY = 'dilarion.pendingMeetingCode';

/** Ask the home screen to open the lobby for this code. */
export function openMeetingLink(joinCode: string): void {
  window.dispatchEvent(new CustomEvent(OPEN_MEETING_LINK_EVENT, { detail: { joinCode } }));
}

/** Open any other link in the user's browser. */
export async function openExternalUrl(url: string): Promise<void> {
  if (isTauri()) {
    try {
      const { openUrl } = await import('@tauri-apps/plugin-opener');
      await openUrl(url);
      return;
    } catch (e) {
      console.warn('[links] opener failed', e);
    }
  }
  window.open(url, '_blank', 'noopener,noreferrer');
}

/**
 * In the browser build, a visit to /meet/<code> remembers the code (it has to
 * survive the sign-in screen) and puts the address bar back to "/".
 */
export function captureMeetingLinkFromLocation(): void {
  if (typeof window === 'undefined' || isTauri()) return;
  const code = parseMeetingLink(window.location.href);
  if (!code) return;
  try { sessionStorage.setItem(PENDING_KEY, code); } catch { /* storage off */ }
  try { window.history.replaceState({}, '', '/'); } catch { /* ignore */ }
}

/** Keep a meeting code until the home screen opens it (desktop deep links). */
export function rememberMeetingCode(code: string): void {
  try { sessionStorage.setItem(PENDING_KEY, code); } catch { /* storage off */ }
}

/** The code a /meet link left behind, once. */
export function takePendingMeetingCode(): string | null {
  try {
    const code = sessionStorage.getItem(PENDING_KEY);
    if (code) sessionStorage.removeItem(PENDING_KEY);
    return code;
  } catch {
    return null;
  }
}

