// Which organization the app is working in. A user has one home organization
// and may be a guest in others. Every API call carries X-Dilarion-Org with the
// active one (apiTransport.ts adds it); the server answers 403 if the guest
// membership is gone, and we drop back to home.

export const ORG_HEADER = 'X-Dilarion-Org';
const KEY = 'dilarion.activeOrg';

export interface OrgMembership {
  id: number;
  name: string;
  role: 'home' | 'guest';
  membership_id?: number;
  expires_at?: string | null;
}

type Listener = (orgId: number | null) => void;

let active: number | null = null;
let owner: string | null = null;
const listeners = new Set<Listener>();

/** Load the last organization this user picked on this device. Null = home. */
export function initOrgContext(username: string): number | null {
  owner = username;
  try {
    const raw = localStorage.getItem(`${KEY}.${username}`);
    active = raw ? Number(raw) || null : null;
  } catch {
    active = null;
  }
  return active;
}

/** Null means home (no header is sent). */
export function activeOrgId(): number | null {
  return active;
}

export function setActiveOrg(orgId: number | null): void {
  if (orgId === active) return;
  active = orgId;
  try {
    if (owner) {
      if (orgId) localStorage.setItem(`${KEY}.${owner}`, String(orgId));
      else localStorage.removeItem(`${KEY}.${owner}`);
    }
  } catch { /* storage off */ }
  listeners.forEach(l => l(active));
}

export function onActiveOrgChange(l: Listener): () => void {
  listeners.add(l);
  return () => { listeners.delete(l); };
}

/** Headers with the org header added when a guest organization is active. */
export function withOrgHeader(init?: RequestInit): RequestInit | undefined {
  if (!active) return init;
  const headers = new Headers(init?.headers);
  if (!headers.has('Authorization') || headers.has(ORG_HEADER)) return init;
  headers.set(ORG_HEADER, String(active));
  return { ...(init ?? {}), headers };
}

/** The server refused the active organization: go home and tell the screen. */
export async function checkOrgRefused(res: Response): Promise<void> {
  if (!active || res.status !== 403) return;
  try {
    const body = await res.clone().json();
    if (typeof body?.detail === 'string' && body.detail.includes('not a member of that organization')) {
      setActiveOrg(null);
    }
  } catch { /* not JSON */ }
}

/**
 * The organization a socket event belongs to when it is not the one on screen,
 * else null. Events without a tag (or with an empty one) belong everywhere.
 */
export function eventElsewhere(msg: { organization_ids?: number[] }, homeId: number | null): number | null {
  const ids = msg.organization_ids;
  if (!Array.isArray(ids) || ids.length === 0) return null;
  const onScreen = active ?? homeId;
  if (onScreen == null || ids.includes(onScreen)) return null;
  return ids[0];
}
