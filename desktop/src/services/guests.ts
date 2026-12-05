// Cross-organization guest membership: invite links, the guest list and its
// permission editor (host admins), the home organization's view, and the
// invited user's side. Server: org_guests.py.

import { apiFetch } from './apiTransport';
import type { OrgMembership } from './orgContext';
import { parseGuestInviteLink } from './linkParse';
import { isTauri } from './platform';

const BASE = import.meta.env.VITE_API_BASE || 'https://apidilarion.eibstratoc.com';

export type DirectoryMode = 'everyone' | 'departments' | 'users' | 'none';

export interface GuestGrants {
  directory: { mode: DirectoryMode; departments: string[]; user_ids: number[] };
  dm: boolean;
  calls: boolean;
  start_meetings: boolean;
  groups: { group_ids: number[]; join_public_channels: boolean; create: boolean };
  drive: 'none' | 'shared' | 'member';
  broadcast_receive: boolean;
  whiteboard: 'none' | 'view' | 'edit';
  ai: boolean;
}

export interface GuestInvite {
  id: number;
  label: string | null;
  max_uses: number | null;
  use_count: number;
  expires_at: string | null;
  revoked: boolean;
  usable: boolean;
  target_email: string | null;
  target_phone: string | null;
  role: { id: number; name: string } | null;
  grants: GuestGrants;
  membership_days: number | null;
  created_at: string | null;
  /** Only in the create response. */
  token?: string;
  /** The link, for the host's admins. Null on invites made before links were kept. */
  link?: string | null;
  web_link?: string | null;
  link_available?: boolean;
}

export interface GuestMember {
  id: number;
  user_id: number;
  username: string | null;
  full_name: string | null;
  home_organization: string | null;
  status: 'active' | 'revoked' | 'left' | 'inactive';
  role: { id: number; name: string } | null;
  grants: GuestGrants;
  expires_at: string | null;
  created_at: string | null;
}

export interface GuestOptions {
  departments: string[];
  people: { id: number; username: string; full_name: string | null; department: string | null }[];
  groups: { id: number; name: string; kind: string }[];
  roles: { id: number; key: string; name: string }[];
  defaults: GuestGrants;
}

export interface InvitePreview {
  organization: { id: number; name: string };
  label: string | null;
  already_member: boolean;
  blocked_reason: string | null;
  summary: { directory: DirectoryMode; dm: boolean; calls: boolean; groups: string[]; drive: string; membership_days: number | null };
  /** Newer servers: the organization's size and the people you know there. */
  member_count?: number;
  mutual_count?: number;
  mutuals?: import('../components/MutualsRow').MutualPerson[];
}

export interface OutboundGuests {
  allow_external_guest_memberships: boolean;
  organization: string | null;
  memberships: { user_id: number; username: string; full_name: string | null; organization: string; since: string | null; expires_at: string | null }[];
}

/** The bare token from a link or a pasted token (the server only needs the token). */
function inviteToken(link: string): string {
  const t = parseGuestInviteLink(link, true);
  if (!t) throw new Error('That is not a Dilarion organization invite link');
  return t;
}

async function call<T>(token: string, path: string, init: RequestInit = {}, fallback = 'Request failed'): Promise<T> {
  const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
  if (init.body) headers['Content-Type'] = 'application/json';
  const res = await apiFetch(`${BASE}${path}`, { ...init, headers: { ...headers, ...(init.headers as Record<string, string> | undefined) } });
  if (!res.ok) {
    let detail = fallback;
    try { const b = await res.json(); detail = typeof b.detail === 'string' ? b.detail : detail; } catch { /* not JSON */ }
    throw new Error(detail);
  }
  if (res.status === 204) return undefined as T;
  return res.json();
}

// ── Everyone ──

export async function getMyOrganizations(token: string): Promise<OrgMembership[]> {
  const b = await call<{ organizations: OrgMembership[] }>(token, '/me/organizations', {}, "Couldn't load your organizations");
  return b.organizations ?? [];
}

export async function getUserOrganizations(token: string, username: string): Promise<{ organizations: { id: number; name: string; role: 'home' | 'guest' }[]; is_guest_here: boolean }> {
  return call(token, `/users/${encodeURIComponent(username)}/organizations`, {}, "Couldn't load memberships");
}

/** Unread direct messages per organization id, for the switcher badge. */
export async function getUnreadByOrg(token: string): Promise<Record<number, number>> {
  const b = await call<{ unread: Record<string, number> }>(token, '/me/organizations/unread', {}, "Couldn't load unread counts");
  const out: Record<number, number> = {};
  for (const [k, v] of Object.entries(b.unread ?? {})) out[Number(k)] = v;
  return out;
}

export async function leaveOrganization(token: string, orgId: number): Promise<void> {
  await call(token, `/me/organizations/${orgId}/leave`, { method: 'POST' }, "Couldn't leave the organization");
}

export async function previewGuestInvite(token: string, link: string): Promise<InvitePreview> {
  return call(token, `/guest-invites/${inviteToken(link)}/preview`, {}, 'This invite link is invalid');
}

export async function acceptGuestInvite(token: string, link: string): Promise<{ organization: { id: number; name: string } }> {
  return call(token, `/guest-invites/${inviteToken(link)}/accept`, { method: 'POST' }, "Couldn't accept the invite");
}

export async function declineGuestInvite(token: string, link: string): Promise<void> {
  await call(token, `/guest-invites/${inviteToken(link)}/decline`, { method: 'POST' }, "Couldn't decline the invite");
}

// ── Host organization admins ──

export async function listGuestInvites(token: string): Promise<GuestInvite[]> {
  return (await call<{ invites: GuestInvite[] }>(token, '/organization/guest-invites', {}, "Couldn't load invites")).invites;
}

export interface InviteCreateBody {
  label?: string;
  max_uses?: number | null;
  expires_in_hours?: number | null;
  target_email?: string;
  target_phone?: string;
  role_id?: number | null;
  grants: GuestGrants;
  membership_days?: number | null;
}

export async function createGuestInvite(token: string, body: InviteCreateBody): Promise<GuestInvite> {
  return call(token, '/organization/guest-invites', { method: 'POST', body: JSON.stringify(body) }, "Couldn't create the invite");
}

/** Only the fields present change; the link stays the same. */
export type InviteUpdateBody = Partial<Omit<InviteCreateBody, 'grants'>> & { grants?: GuestGrants };

export async function updateGuestInvite(token: string, id: number, body: InviteUpdateBody): Promise<GuestInvite> {
  return call(token, `/organization/guest-invites/${id}`, { method: 'PATCH', body: JSON.stringify(body) }, "Couldn't save the invite");
}

export async function revokeGuestInvite(token: string, id: number): Promise<void> {
  await call(token, `/organization/guest-invites/${id}`, { method: 'DELETE' }, "Couldn't revoke the invite");
}

export async function listGuests(token: string): Promise<GuestMember[]> {
  return (await call<{ guests: GuestMember[] }>(token, '/organization/guests', {}, "Couldn't load guests")).guests;
}

export async function getGuestOptions(token: string): Promise<GuestOptions> {
  return call(token, '/organization/guest-options', {}, "Couldn't load options");
}

export async function updateGuest(token: string, id: number, body: { grants?: GuestGrants; role_id?: number; expires_at?: string; clear_expiry?: boolean }): Promise<GuestMember> {
  return call(token, `/organization/guests/${id}`, { method: 'PATCH', body: JSON.stringify(body) }, "Couldn't save the guest's access");
}

export async function revokeGuest(token: string, id: number): Promise<void> {
  await call(token, `/organization/guests/${id}`, { method: 'DELETE' }, "Couldn't revoke access");
}

// ── Home organization ──

export async function getOutboundGuests(token: string): Promise<OutboundGuests> {
  return call(token, '/organization/outbound-guests', {}, "Couldn't load outside memberships");
}

export async function setGuestPolicy(token: string, allow: boolean): Promise<void> {
  await call(token, '/organization/guest-policy', { method: 'PUT', body: JSON.stringify({ allow_external_guest_memberships: allow }) }, "Couldn't save the setting");
}

// ── Invite links opened in the browser build ──
// https://web-dilarion.eibstratoc.com/guest-invite/<token> loads the web app. The token
// waits in sessionStorage through the sign-in screen, then the home screen
// opens the accept dialog.

const PENDING_INVITE_KEY = 'dilarion.pendingGuestInvite';
const INVITE_PATH_RE = /^\/guest-invite\/([A-Za-z0-9_-]{16,128})\/?$/;

/** Remember a /guest-invite/<token> visit and put the address bar back to "/". */
export function captureGuestInviteFromLocation(): void {
  if (typeof window === 'undefined' || isTauri()) return;
  const m = INVITE_PATH_RE.exec(window.location.pathname);
  if (!m) return;
  try { sessionStorage.setItem(PENDING_INVITE_KEY, m[1]); } catch { /* storage off */ }
  try { window.history.replaceState({}, '', '/'); } catch { /* ignore */ }
}

/** Keep an invite token until the home screen opens it (desktop deep links). */
export function rememberGuestInvite(token: string): void {
  try { sessionStorage.setItem(PENDING_INVITE_KEY, token); } catch { /* storage off */ }
}

/** The invite token a /guest-invite visit left behind, once. */
export function takePendingGuestInvite(): string | null {
  try {
    const t = sessionStorage.getItem(PENDING_INVITE_KEY);
    if (t) sessionStorage.removeItem(PENDING_INVITE_KEY);
    return t;
  } catch {
    return null;
  }
}
