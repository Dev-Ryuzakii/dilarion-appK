import { createContext, useContext, useEffect, useRef, useState } from 'react';
import { CloseIcon } from './Icons';
import MutualsRow from './MutualsRow';
import { userMessage } from '../services/errors';
import { activeOrgId, setActiveOrg, type OrgMembership } from '../services/orgContext';
import {
  acceptGuestInvite, declineGuestInvite, getUserOrganizations, leaveOrganization, previewGuestInvite,
  type InvitePreview,
} from '../services/guests';

// Cross-organization guests, the everyday parts: the org switcher, the guest
// badge, "member of" on profiles, and the accept-invite screen. The admin side
// (invite links, permission editor) is in GuestAdmin.tsx.

/** Fired on window when a guest invite link is tapped anywhere in the app. */
export const OPEN_GUEST_INVITE_EVENT = 'dilarion:open-guest-invite';

export function openGuestInvite(link: string): void {
  window.dispatchEvent(new CustomEvent(OPEN_GUEST_INVITE_EVENT, { detail: { link } }));
}

export const gs = {
  overlay: {
    position: 'fixed', inset: 0, zIndex: 960, background: 'rgba(0,0,0,0.55)',
    display: 'flex', alignItems: 'center', justifyContent: 'center',
  } as React.CSSProperties,
  modal: {
    width: 460, maxWidth: 'calc(100vw - 32px)', maxHeight: 'calc(100vh - 48px)', overflowY: 'auto',
    background: 'var(--bg-panel)', border: '1px solid var(--border-color)', borderRadius: 14,
    boxShadow: '0 20px 60px rgba(0,0,0,0.45)', display: 'flex', flexDirection: 'column',
  } as React.CSSProperties,
  head: {
    display: 'flex', alignItems: 'center', justifyContent: 'space-between',
    padding: '16px 20px', borderBottom: '1px solid var(--border-color)',
  } as React.CSSProperties,
  title: { color: 'var(--text-primary)', fontWeight: 700, fontSize: '0.95rem' } as React.CSSProperties,
  body: { padding: '16px 20px', display: 'flex', flexDirection: 'column', gap: 14 } as React.CSSProperties,
  label: {
    fontSize: '0.7rem', fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.08em',
  } as React.CSSProperties,
  input: {
    width: '100%', boxSizing: 'border-box', background: 'var(--bg-card)', border: '1px solid var(--border-color)',
    borderRadius: 8, padding: '9px 12px', color: 'var(--text-primary)', fontSize: '0.85rem', fontFamily: 'inherit', outline: 'none',
  } as React.CSSProperties,
  primaryBtn: {
    background: 'var(--accent)', border: 'none', color: '#fff', borderRadius: 999, padding: '9px 20px',
    cursor: 'pointer', fontSize: '0.84rem', fontWeight: 600, fontFamily: 'inherit',
  } as React.CSSProperties,
  ghostBtn: {
    background: 'transparent', border: '1px solid var(--border-color)', color: 'var(--text-primary)', borderRadius: 999,
    padding: '9px 18px', cursor: 'pointer', fontSize: '0.84rem', fontWeight: 500, fontFamily: 'inherit',
  } as React.CSSProperties,
  dangerBtn: {
    background: 'transparent', border: '1px solid #dc2626', color: '#dc2626', borderRadius: 999,
    padding: '6px 14px', cursor: 'pointer', fontSize: '0.78rem', fontWeight: 600, fontFamily: 'inherit',
  } as React.CSSProperties,
  iconBtn: {
    background: 'transparent', border: 'none', color: 'var(--text-muted)', cursor: 'pointer', padding: 4,
    display: 'flex', alignItems: 'center',
  } as React.CSSProperties,
  muted: { color: 'var(--text-muted)', fontSize: '0.8rem' } as React.CSSProperties,
  error: { color: '#dc2626', fontSize: '0.8rem' } as React.CSSProperties,
  row: {
    display: 'flex', alignItems: 'center', gap: 10, padding: '10px 12px', border: '1px solid var(--border-color)',
    borderRadius: 10, background: 'var(--bg-card)',
  } as React.CSSProperties,
};

/** "Guest" pill, with the home organization when known. */
export function GuestBadge({ home, compact }: { home?: string | null; compact?: boolean }) {
  return (
    <span
      title={home ? `Guest from ${home}` : 'Guest from another organization'}
      style={{
        display: 'inline-flex', alignItems: 'center', gap: 4, flexShrink: 0,
        fontSize: compact ? '0.62rem' : '0.68rem', fontWeight: 700, letterSpacing: '0.02em',
        color: '#b45309', background: 'rgba(245,158,11,0.14)', border: '1px solid rgba(245,158,11,0.45)',
        borderRadius: 999, padding: compact ? '0 6px' : '1px 8px', lineHeight: 1.6, whiteSpace: 'nowrap',
      }}
    >
      Guest{!compact && home ? ` · ${home}` : ''}
    </span>
  );
}

function OrgIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
      <rect x="4" y="3" width="16" height="18" rx="2" /><path d="M9 7h1M14 7h1M9 11h1M14 11h1M9 15h1M14 15h1M10 21v-3h4v3" />
    </svg>
  );
}

/**
 * The organization switcher. Shows only when the user belongs to more than one
 * organization or can manage guests. Switching changes X-Dilarion-Org on every
 * request; the home screen remounts so lists reload for the new organization.
 */
export function OrgSwitcher({
  orgs, unread, canManageGuests, onJoin, onManageGuests, onLeft,
}: {
  orgs: OrgMembership[];
  /** Unread counts for organizations other than the active one, by org id. */
  unread?: Record<number, number>;
  canManageGuests: boolean;
  onJoin: () => void;
  onManageGuests: () => void;
  onLeft: () => void;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const activeId = activeOrgId();
  const home = orgs.find(o => o.role === 'home');
  const current = orgs.find(o => o.id === activeId) ?? home;
  const otherUnread = Object.entries(unread ?? {}).reduce((n, [id, c]) => (Number(id) === current?.id ? n : n + c), 0);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false); };
    window.addEventListener('mousedown', close);
    return () => window.removeEventListener('mousedown', close);
  }, [open]);

  if (!current) return null;
  const pick = (o: OrgMembership) => { setOpen(false); setActiveOrg(o.role === 'home' ? null : o.id); };

  return (
    <div ref={ref} style={{ position: 'relative', margin: '6px 10px 2px' }}>
      <button
        onClick={() => setOpen(v => !v)}
        title="Switch organization"
        style={{
          width: '100%', display: 'flex', alignItems: 'center', gap: 8, padding: '8px 10px', borderRadius: 10,
          border: '1px solid var(--border-color)', background: 'var(--bg-card)', color: 'var(--text-primary)',
          cursor: 'pointer', fontFamily: 'inherit', fontSize: '0.84rem', fontWeight: 600, textAlign: 'left',
        }}
      >
        <OrgIcon />
        <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{current.name}</span>
        {current.role === 'guest' && <GuestBadge compact />}
        {otherUnread > 0 && (
          <span title="Unread in your other organizations" style={{ background: 'var(--accent)', color: '#fff', borderRadius: 999, fontSize: '0.68rem', padding: '0 6px', fontWeight: 700 }}>{otherUnread}</span>
        )}
        <span style={{ color: 'var(--text-muted)', fontSize: '0.7rem' }}>▾</span>
      </button>
      {open && (
        <div style={{
          position: 'absolute', top: 'calc(100% + 4px)', left: 0, right: 0, zIndex: 50, background: 'var(--bg-panel)',
          border: '1px solid var(--border-color)', borderRadius: 10, boxShadow: '0 12px 32px rgba(0,0,0,0.25)', padding: 4,
        }}>
          {orgs.map(o => (
            <div key={o.id} style={{ display: 'flex', alignItems: 'center' }}>
              <button
                onClick={() => pick(o)}
                style={{
                  flex: 1, display: 'flex', alignItems: 'center', gap: 8, padding: '8px 10px', border: 'none', borderRadius: 8,
                  background: o.id === current.id ? 'var(--item-active-bg)' : 'transparent', color: 'var(--text-primary)',
                  cursor: 'pointer', fontFamily: 'inherit', fontSize: '0.84rem', textAlign: 'left',
                }}
              >
                <span style={{ flex: 1 }}>{o.name}</span>
                {o.role === 'home' ? <span style={gs.muted}>Home</span> : <GuestBadge compact />}
                {(unread?.[o.id] ?? 0) > 0 && o.id !== current.id && (
                  <span style={{ background: 'var(--accent)', color: '#fff', borderRadius: 999, fontSize: '0.68rem', padding: '0 6px', fontWeight: 700 }}>{unread?.[o.id]}</span>
                )}
              </button>
              {o.role === 'guest' && (
                <LeaveButton org={o} onLeft={() => { setOpen(false); onLeft(); }} />
              )}
            </div>
          ))}
          <div style={{ borderTop: '1px solid var(--border-color)', margin: '4px 0' }} />
          <MenuItem label="Join an organization with an invite link" onClick={() => { setOpen(false); onJoin(); }} />
          {canManageGuests && current.role === 'home' && (
            <MenuItem label="Guests and invite links…" onClick={() => { setOpen(false); onManageGuests(); }} />
          )}
        </div>
      )}
    </div>
  );
}

function MenuItem({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button onClick={onClick} style={{
      width: '100%', padding: '8px 10px', border: 'none', borderRadius: 8, background: 'transparent',
      color: 'var(--text-primary)', cursor: 'pointer', fontFamily: 'inherit', fontSize: '0.82rem', textAlign: 'left',
    }}>{label}</button>
  );
}

function LeaveButton({ org, onLeft }: { org: OrgMembership; onLeft: () => void }) {
  const [busy, setBusy] = useState(false);
  // The token is read by the caller's session; leaving uses the same apiFetch.
  const token = useSessionToken();
  return (
    <button
      title={`Leave ${org.name}`}
      disabled={busy}
      onClick={async () => {
        if (!window.confirm(`Leave ${org.name}? You'll lose access to its people, groups and files until someone invites you again.`)) return;
        setBusy(true);
        try {
          await leaveOrganization(token, org.id);
          if (activeOrgId() === org.id) setActiveOrg(null);
          onLeft();
        } catch (e) {
          window.alert(userMessage(e, "Couldn't leave the organization."));
        } finally {
          setBusy(false);
        }
      }}
      style={{ ...gs.iconBtn, fontSize: '0.72rem', padding: '4px 8px' }}
    >Leave</button>
  );
}

// The switcher is rendered inside HomeScreen, which owns the token; it hands it
// down through this tiny context so the menu rows don't need prop drilling.
export const SessionTokenContext = createContext<string>('');
function useSessionToken(): string { return useContext(SessionTokenContext); }

/** "Member of" lines on a profile: home organization and shared guest memberships. */
export function MemberOf({ token, username }: { token: string; username: string }) {
  const [orgs, setOrgs] = useState<{ id: number; name: string; role: 'home' | 'guest' }[] | null>(null);
  useEffect(() => {
    let alive = true;
    getUserOrganizations(token, username).then(r => { if (alive) setOrgs(r.organizations); }).catch(() => { if (alive) setOrgs(null); });
    return () => { alive = false; };
  }, [token, username]);
  if (!orgs || orgs.length === 0) return null;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
      <div style={gs.label}>Member of</div>
      {orgs.map(o => (
        <div key={`${o.role}-${o.id}`} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: '0.84rem', color: 'var(--text-primary)' }}>
          <OrgIcon />
          <span>{o.name}</span>
          {o.role === 'home' ? <span style={gs.muted}>Home organization</span> : <GuestBadge compact />}
        </div>
      ))}
    </div>
  );
}

function describeDirectory(mode: string): string {
  switch (mode) {
    case 'everyone': return 'everyone in the organization';
    case 'departments': return 'people in selected departments';
    case 'users': return 'selected people';
    default: return 'nobody (until they add you)';
  }
}

/** Paste or open a guest invite link, see what it grants, accept or decline. */
export function AcceptGuestInviteModal({
  token, initialLink, onClose, onJoined,
}: {
  token: string;
  initialLink?: string;
  onClose: () => void;
  onJoined: (org: { id: number; name: string }) => void;
}) {
  const [link, setLink] = useState(initialLink ?? '');
  const [preview, setPreview] = useState<InvitePreview | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function load(l = link) {
    if (!l.trim()) return;
    setBusy(true);
    setError('');
    setPreview(null);
    try {
      setPreview(await previewGuestInvite(token, l));
    } catch (e) {
      setError(userMessage(e, 'This invite link is invalid.'));
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => { if (initialLink) load(initialLink); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, []);

  async function accept() {
    setBusy(true);
    setError('');
    try {
      const r = await acceptGuestInvite(token, link);
      onJoined(r.organization);
    } catch (e) {
      setError(userMessage(e, "Couldn't accept the invite."));
      setBusy(false);
    }
  }

  async function decline() {
    try { await declineGuestInvite(token, link); } catch { /* nothing to undo */ }
    onClose();
  }

  const s = preview?.summary;
  return (
    <div style={gs.overlay} onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div style={gs.modal} role="dialog" aria-label="Join an organization">
        <div style={gs.head}>
          <span style={gs.title}>Join an organization</span>
          <button style={gs.iconBtn} onClick={onClose} aria-label="Close"><CloseIcon /></button>
        </div>
        <div style={gs.body}>
          {!initialLink && (
            <div style={{ display: 'flex', gap: 8 }}>
              <input
                style={gs.input}
                placeholder="Paste the invite link"
                value={link}
                onChange={e => setLink(e.target.value)}
                onKeyDown={e => { if (e.key === 'Enter') load(); }}
                autoFocus
              />
              <button style={gs.ghostBtn} onClick={() => load()} disabled={busy || !link.trim()}>Check</button>
            </div>
          )}
          {busy && !preview && <div style={gs.muted}>Checking the invite…</div>}
          {preview && s && (
            <>
              <div>
                <div style={{ fontSize: '1.05rem', fontWeight: 700, color: 'var(--text-primary)' }}>{preview.organization.name}</div>
                {typeof preview.member_count === 'number' && (
                  <div style={gs.muted}>{preview.member_count} member{preview.member_count === 1 ? '' : 's'}</div>
                )}
                <div style={gs.muted}>
                  invites you to join as a guest. You stay a member of your own organization; switch between them from the top of the sidebar.
                </div>
              </div>
              <MutualsRow mutuals={preview.mutuals} count={preview.mutual_count} />
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: '0.84rem', color: 'var(--text-primary)' }}>
                <div>• You'll see and be seen by {describeDirectory(s.directory)}</div>
                <div>• Direct messages: {s.dm ? 'yes' : 'no'} · Calls: {s.calls ? 'yes' : 'no'}</div>
                {s.groups.length > 0 && <div>• Groups: {s.groups.join(', ')}</div>}
                <div>• Files: {s.drive === 'none' ? 'no access' : s.drive === 'shared' ? 'only files shared with you' : 'like a member'}</div>
                {s.membership_days && <div>• Access lasts {s.membership_days} day{s.membership_days === 1 ? '' : 's'}</div>}
                <div style={gs.muted}>{preview.organization.name} can change or end this access at any time. They see your name and your home organization's name, nothing else from it.</div>
              </div>
              {preview.already_member && <div style={gs.muted}>You're already a guest in {preview.organization.name}.</div>}
              {preview.blocked_reason && <div style={gs.error}>{preview.blocked_reason}</div>}
            </>
          )}
          {error && <div style={gs.error}>{error}</div>}
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            {preview && !preview.already_member && !preview.blocked_reason ? (
              <>
                <button style={gs.ghostBtn} onClick={decline} disabled={busy}>Decline</button>
                <button style={gs.primaryBtn} onClick={accept} disabled={busy}>{busy ? 'Joining…' : `Join ${preview.organization.name}`}</button>
              </>
            ) : (
              <button style={gs.ghostBtn} onClick={onClose}>Close</button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
