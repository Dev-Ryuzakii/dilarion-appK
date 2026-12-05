import { parseGuestInviteLink, parseMeetingLink } from './linkParse';

// Guest invite and meeting links, in the browser and in the desktop app.
//
// Browser: https://web-dilarion.eibstratoc.com/guest-invite/<token> and
// /meet/<code> first show OpenInAppPage (open the app, get it, or continue
// in the browser).
// Desktop app: the OS hands it dilarion://guest-invite/<token> and
// dilarion://meet/<code> through the deep-link plugin.

export type AppLink = { kind: 'guest-invite' | 'meet'; value: string };

/** Where people get the desktop and Android apps (the OTA release). */
export const DOWNLOAD_PAGE_URL = 'https://github.com/Yamikage-001/Dilarion/releases/latest';
const ANDROID_PACKAGE = 'com.dilarion.app';

/** The guest invite or meeting link in `url`, or null. */
export function parseAppLink(url: string): AppLink | null {
  const token = parseGuestInviteLink(url);
  if (token) return { kind: 'guest-invite', value: token };
  const code = parseMeetingLink(url);
  if (code) return { kind: 'meet', value: code };
  return null;
}

export function appSchemeUrl(link: AppLink): string {
  return `dilarion://${link.kind}/${encodeURIComponent(link.value)}`;
}

/**
 * Chrome on Android: open the app if it is installed, else the download page.
 * The app already handles dilarion://guest-invite and dilarion://meet.
 */
export function androidIntentUrl(link: AppLink): string {
  return `intent://${link.kind}/${encodeURIComponent(link.value)}#Intent;scheme=dilarion;package=${ANDROID_PACKAGE};`
    + `S.browser_fallback_url=${encodeURIComponent(DOWNLOAD_PAGE_URL)};end`;
}

/** Hand a link that reached the desktop app to the home screen. */
export async function handleDesktopAppLinks(urls: string[] | null | undefined): Promise<void> {
  for (const url of urls || []) {
    const link = parseAppLink(url);
    if (!link) continue;
    if (link.kind === 'guest-invite') {
      const { rememberGuestInvite } = await import('./guests');
      const { OPEN_GUEST_INVITE_EVENT } = await import('../components/OrgGuests');
      rememberGuestInvite(link.value);
      window.dispatchEvent(new CustomEvent(OPEN_GUEST_INVITE_EVENT, { detail: { link: link.value } }));
    } else {
      const { rememberMeetingCode, openMeetingLink } = await import('./meetingLinks');
      rememberMeetingCode(link.value);
      openMeetingLink(link.value);
    }
  }
}

/** Desktop app only: listen for dilarion:// links, including the one it was started with. */
export async function startDesktopDeepLinks(): Promise<void> {
  try {
    const { getCurrent, onOpenUrl } = await import('@tauri-apps/plugin-deep-link');
    await onOpenUrl((urls) => { void handleDesktopAppLinks(urls); });
    await handleDesktopAppLinks(await getCurrent());
  } catch (e) {
    console.warn('[links] deep links unavailable', e);
  }
}
