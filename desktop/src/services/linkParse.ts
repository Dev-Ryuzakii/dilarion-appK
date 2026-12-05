// Pure link helpers (no DOM, no Tauri) so node's test runner can load them.
// Meeting links look like https://web-dilarion.eibstratoc.com/meet/<JOIN_CODE>.

/** The production web app. The server's join_url / web_link is preferred; this
 * only builds a link when an older server didn't send one. */
export const WEB_APP_URL = 'https://web-dilarion.eibstratoc.com';
export const MEETING_LINK_BASE = `${WEB_APP_URL}/meet`;

/** Hosts whose links are Dilarion's: the eibstratoc.com deployments (production
 * and test) and the older dilarion.xyz ones. */
export function isDilarionWebHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return host === 'dilarion.xyz' || host.endsWith('.dilarion.xyz')
    || host === 'eibstratoc.com' || host.endsWith('.eibstratoc.com');
}

export function meetingLinkFor(joinCode: string, serverUrl?: string | null): string {
  return serverUrl || `${MEETING_LINK_BASE}/${encodeURIComponent(joinCode)}`;
}

const CODE_RE = /^[A-Za-z0-9-]{4,32}$/;

/** The join code in a meeting link, or null if `url` isn't one. */
export function parseMeetingLink(url: string): string | null {
  let u: URL;
  try { u = new URL(url.trim()); } catch { return null; }
  if (!/^https?:$/.test(u.protocol) && u.protocol !== 'dilarion:') return null;
  const ours = isDilarionWebHost(u.hostname) || u.protocol === 'dilarion:';
  if (!ours) return null;
  const parts = (u.protocol === 'dilarion:' ? `${u.hostname}${u.pathname}` : u.pathname).split('/').filter(Boolean);
  const i = parts.indexOf('meet');
  const code = i >= 0 ? parts[i + 1] : undefined;
  return code && CODE_RE.test(code) ? decodeURIComponent(code) : null;
}

const TOKEN_RE = /^[A-Za-z0-9_-]{16,128}$/;

/**
 * The token in a guest invite link (dilarion://guest-invite/<token> or
 * https://web-dilarion.eibstratoc.com/guest-invite/<token>), or null. With
 * `allowBareToken`, a pasted token on its own also counts.
 */
export function parseGuestInviteLink(raw: string, allowBareToken = false): string | null {
  const text = (raw || '').trim();
  if (allowBareToken && TOKEN_RE.test(text)) return text;
  let u: URL;
  try { u = new URL(text); } catch { return null; }
  const ours = u.protocol === 'dilarion:' || (/^https?:$/.test(u.protocol) && isDilarionWebHost(u.hostname));
  if (!ours) return null;
  const parts = (u.protocol === 'dilarion:' ? `${u.hostname}${u.pathname}` : u.pathname).split('/').filter(Boolean);
  const i = parts.indexOf('guest-invite');
  const token = i >= 0 ? parts[i + 1] : undefined;
  return token && TOKEN_RE.test(token) ? token : null;
}

const URL_RE = /\b((?:https?:\/\/|www\.)[^\s<>"'`]+)/gi;
// Punctuation that ends a sentence, not the link. A ")" stays when the link
// has its own "(" (Wikipedia-style URLs).
function trimTrailing(raw: string): string {
  let s = raw;
  for (;;) {
    const c = s.slice(-1);
    if ('.,;:!?\'"]}'.includes(c) && c !== '') { s = s.slice(0, -1); continue; }
    if (c === ')' && (s.match(/\(/g)?.length ?? 0) < (s.match(/\)/g)?.length ?? 0)) { s = s.slice(0, -1); continue; }
    return s;
  }
}

export function splitLinks(text: string): Array<{ text: string; href?: string }> {
  const out: Array<{ text: string; href?: string }> = [];
  let last = 0;
  for (const m of text.matchAll(URL_RE)) {
    const start = m.index ?? 0;
    const raw = trimTrailing(m[0]);
    if (!raw || raw.length < 5) continue;
    if (start > last) out.push({ text: text.slice(last, start) });
    const href = /^www\./i.test(raw) ? `https://${raw}` : raw;
    out.push({ text: raw, href });
    last = start + raw.length;
  }
  if (last < text.length) out.push({ text: text.slice(last) });
  return out;
}

function icsDate(d: Date): string {
  return d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
}

function icsEscape(s: string): string {
  return s.replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/[,;]/g, m => `\\${m}`);
}

/** A calendar file (.ics) any calendar app can import. */
export function buildMeetingIcs(m: {
  joinCode: string; title: string; startIso: string; durationMinutes: number; url: string; host?: string;
}): string {
  const start = new Date(m.startIso);
  const end = new Date(start.getTime() + m.durationMinutes * 60000);
  const description = `Join the Dilarion meeting: ${m.url}\nJoin code: ${m.joinCode}`;
  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Dilarion//Meetings//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:meeting-${m.joinCode}@dilarion.xyz`,
    `DTSTAMP:${icsDate(new Date())}`,
    `DTSTART:${icsDate(start)}`,
    `DTEND:${icsDate(end)}`,
    `SUMMARY:${icsEscape(m.title)}`,
    `DESCRIPTION:${icsEscape(description)}`,
    `LOCATION:${icsEscape(m.url)}`,
    `URL:${m.url}`,
    'BEGIN:VALARM',
    'TRIGGER:-PT10M',
    'ACTION:DISPLAY',
    `DESCRIPTION:${icsEscape(m.title)}`,
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR',
    '',
  ].join('\r\n');
}

/** The invite text people paste into email or another chat. */
export function meetingInviteText(m: { title: string; when: string; url: string; host?: string }): string {
  const who = m.host ? `${m.host} scheduled a meeting with you` : 'You are invited to a meeting';
  return `${who}: ${m.title}\n${m.when}\nUse this link to join: ${m.url}`;
}
