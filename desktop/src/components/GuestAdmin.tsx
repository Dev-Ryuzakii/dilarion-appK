import { useEffect, useMemo, useState } from 'react';
import { CloseIcon } from './Icons';
import { gs, GuestBadge } from './OrgGuests';
import { userMessage } from '../services/errors';
import {
  createGuestInvite, getGuestOptions, getOutboundGuests, listGuestInvites, listGuests, revokeGuest,
  revokeGuestInvite, setGuestPolicy, updateGuest, updateGuestInvite,
  type DirectoryMode, type GuestGrants, type GuestInvite, type GuestMember, type GuestOptions, type OutboundGuests,
} from '../services/guests';

// Organization admins (the organization account, or staff with manage_staff):
// invite people from other organizations as guests, decide what each guest can
// do, change or end it at any time, and see where their own staff are guests.

type Tab = 'invites' | 'guests' | 'outbound';

const DEFAULT_GRANTS: GuestGrants = {
  directory: { mode: 'everyone', departments: [], user_ids: [] },
  dm: true, calls: true, start_meetings: false,
  groups: { group_ids: [], join_public_channels: false, create: false },
  drive: 'shared', broadcast_receive: true, whiteboard: 'view', ai: false,
};

function fmtDate(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso.endsWith('Z') || iso.includes('+') ? iso : `${iso}Z`);
  return isNaN(d.getTime()) ? '' : d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

function Toggle({ label, hint, checked, onChange }: { label: string; hint?: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label style={{ display: 'flex', alignItems: 'flex-start', gap: 10, cursor: 'pointer', fontSize: '0.84rem', color: 'var(--text-primary)' }}>
      <input type="checkbox" checked={checked} onChange={e => onChange(e.target.checked)} style={{ marginTop: 3 }} />
      <span>{label}{hint && <span style={{ ...gs.muted, display: 'block' }}>{hint}</span>}</span>
    </label>
  );
}

function Select<T extends string>({ value, onChange, options }: { value: T; onChange: (v: T) => void; options: [T, string][] }) {
  return (
    <select value={value} onChange={e => onChange(e.target.value as T)} style={{ ...gs.input, padding: '8px 10px' }}>
      {options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
    </select>
  );
}

/** Pick from a list with a filter box; used for people and groups. */
function MultiPick({ items, selected, onChange, placeholder }: {
  items: { id: number; label: string; sub?: string | null }[];
  selected: number[];
  onChange: (ids: number[]) => void;
  placeholder: string;
}) {
  const [q, setQ] = useState('');
  const shown = items.filter(i => !q || `${i.label} ${i.sub ?? ''}`.toLowerCase().includes(q.toLowerCase())).slice(0, 80);
  const set = new Set(selected);
  return (
    <div style={{ border: '1px solid var(--border-color)', borderRadius: 8, overflow: 'hidden' }}>
      <input style={{ ...gs.input, border: 'none', borderBottom: '1px solid var(--border-color)', borderRadius: 0 }}
             placeholder={placeholder} value={q} onChange={e => setQ(e.target.value)} />
      <div style={{ maxHeight: 160, overflowY: 'auto', padding: 4 }}>
        {shown.length === 0 && <div style={{ ...gs.muted, padding: 8 }}>Nothing matches.</div>}
        {shown.map(i => (
          <label key={i.id} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '5px 8px', fontSize: '0.82rem', color: 'var(--text-primary)', cursor: 'pointer' }}>
            <input type="checkbox" checked={set.has(i.id)} onChange={e => onChange(e.target.checked ? [...selected, i.id] : selected.filter(x => x !== i.id))} />
            <span style={{ flex: 1 }}>{i.label}</span>
            {i.sub && <span style={gs.muted}>{i.sub}</span>}
          </label>
        ))}
      </div>
      {selected.length > 0 && <div style={{ ...gs.muted, padding: '4px 10px', borderTop: '1px solid var(--border-color)' }}>{selected.length} selected</div>}
    </div>
  );
}

/** What a guest may do in this organization. */
export function GrantEditor({ value, onChange, options, roleId, onRoleChange }: {
  value: GuestGrants;
  onChange: (g: GuestGrants) => void;
  options: GuestOptions;
  roleId: number | null;
  onRoleChange: (id: number | null) => void;
}) {
  const g = value;
  const set = (patch: Partial<GuestGrants>) => onChange({ ...g, ...patch });
  const people = useMemo(() => options.people.map(p => ({ id: p.id, label: p.full_name || p.username, sub: p.department })), [options.people]);
  const groups = useMemo(() => options.groups.map(x => ({ id: x.id, label: x.name, sub: x.kind === 'channel' ? 'channel' : null })), [options.groups]);
  const guestRole = options.roles.find(r => r.key === 'guest');
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        <div style={gs.label}>Who they can see and contact</div>
        <Select<DirectoryMode>
          value={g.directory.mode}
          onChange={mode => set({ directory: { ...g.directory, mode } })}
          options={[['everyone', 'Everyone in the organization'], ['departments', 'Specific departments'], ['users', 'Specific people'], ['none', 'Nobody (people they are added with only)']]}
        />
        {g.directory.mode === 'departments' && (
          options.departments.length === 0
            ? <div style={gs.muted}>No departments are set on your staff yet.</div>
            : <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                {options.departments.map(d => {
                  const on = g.directory.departments.includes(d);
                  return (
                    <button key={d} onClick={() => set({ directory: { ...g.directory, departments: on ? g.directory.departments.filter(x => x !== d) : [...g.directory.departments, d] } })}
                      style={{ ...gs.ghostBtn, padding: '4px 12px', fontSize: '0.78rem', background: on ? 'var(--accent)' : 'transparent', color: on ? '#fff' : 'var(--text-primary)', borderColor: on ? 'var(--accent)' : 'var(--border-color)' }}>{d}</button>
                  );
                })}
              </div>
        )}
        {(g.directory.mode === 'users' || g.directory.mode === 'departments') && (
          <MultiPick items={people} selected={g.directory.user_ids} placeholder={g.directory.mode === 'departments' ? 'Also add people…' : 'Search people…'}
                     onChange={user_ids => set({ directory: { ...g.directory, user_ids } })} />
        )}
        <div style={gs.muted}>This works both ways: only these people see the guest.</div>
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <div style={gs.label}>Messaging and calls</div>
        <Toggle label="Direct messages" checked={g.dm} onChange={dm => set({ dm })} />
        <Toggle label="Voice and video calls" checked={g.calls} onChange={calls => set({ calls })} />
        <Toggle label="Start and schedule meetings" checked={g.start_meetings} onChange={start_meetings => set({ start_meetings })} />
        <Toggle label="Receive official broadcasts" checked={g.broadcast_receive} onChange={broadcast_receive => set({ broadcast_receive })} />
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <div style={gs.label}>Groups and channels</div>
        {groups.length > 0
          ? <MultiPick items={groups} selected={g.groups.group_ids} placeholder="Add them to groups…" onChange={group_ids => set({ groups: { ...g.groups, group_ids } })} />
          : <div style={gs.muted}>No groups yet.</div>}
        <Toggle label="Browse and join public channels" checked={g.groups.join_public_channels} onChange={join_public_channels => set({ groups: { ...g.groups, join_public_channels } })} />
        <Toggle label="Create groups and channels" checked={g.groups.create} onChange={create => set({ groups: { ...g.groups, create } })} />
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <div style={gs.label}>Files (Drive)</div>
          <Select value={g.drive} onChange={drive => set({ drive })}
                  options={[['none', 'No access'], ['shared', 'Only files shared with them'], ['member', 'Like a member']]} />
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <div style={gs.label}>Whiteboard</div>
          <Select value={g.whiteboard} onChange={whiteboard => set({ whiteboard })}
                  options={[['none', 'No access'], ['view', 'View'], ['edit', 'View and edit']]} />
        </div>
      </div>
      <Toggle label="Use Dilarion AI" checked={g.ai} onChange={ai => set({ ai })} />

      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        <div style={gs.label}>Role</div>
        <select value={roleId ?? guestRole?.id ?? ''} onChange={e => onRoleChange(e.target.value ? Number(e.target.value) : null)} style={{ ...gs.input, padding: '8px 10px' }}>
          {options.roles.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}
        </select>
        <div style={gs.muted}>Organization admin powers (broadcast, staff, call control, roles) are never given to guests.</div>
      </div>
    </div>
  );
}

export default function GuestAdminModal({ token, onClose }: { token: string; onClose: () => void }) {
  const [tab, setTab] = useState<Tab>('invites');
  const [options, setOptions] = useState<GuestOptions | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    getGuestOptions(token).then(setOptions).catch(e => setError(userMessage(e, "Couldn't load guest settings.")));
  }, [token]);

  return (
    <div style={gs.overlay} onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div style={{ ...gs.modal, width: 620 }} role="dialog" aria-label="Guests from other organizations">
        <div style={gs.head}>
          <span style={gs.title}>Guests from other organizations</span>
          <button style={gs.iconBtn} onClick={onClose} aria-label="Close"><CloseIcon /></button>
        </div>
        <div style={{ display: 'flex', gap: 4, padding: '10px 20px 0' }}>
          {([['invites', 'Invite links'], ['guests', 'Guests'], ['outbound', 'Your staff elsewhere']] as [Tab, string][]).map(([t, l]) => (
            <button key={t} onClick={() => setTab(t)} style={{
              ...gs.ghostBtn, padding: '6px 14px', fontSize: '0.8rem',
              background: tab === t ? 'var(--accent)' : 'transparent', color: tab === t ? '#fff' : 'var(--text-primary)',
              borderColor: tab === t ? 'var(--accent)' : 'var(--border-color)',
            }}>{l}</button>
          ))}
        </div>
        <div style={gs.body}>
          {error && <div style={gs.error}>{error}</div>}
          {!options && !error && <div style={gs.muted}>Loading…</div>}
          {options && tab === 'invites' && <InvitesTab token={token} options={options} />}
          {options && tab === 'guests' && <GuestsTab token={token} options={options} />}
          {tab === 'outbound' && <OutboundTab token={token} />}
        </div>
      </div>
    </div>
  );
}

type InviteForm = { label: string; uses: 'single' | 'multi'; expires: string; email: string; days: string };

const EXPIRY_OPTIONS: [string, string][] = [['24', 'In 1 day'], ['168', 'In 7 days'], ['720', 'In 30 days'], ['', 'Never']];
const ACCESS_OPTIONS: [string, string][] = [['', 'Until you remove it'], ['7', '7 days'], ['30', '30 days'], ['90', '90 days'], ['365', '1 year']];

function directorySummary(g: GuestGrants): string {
  switch (g.directory.mode) {
    case 'everyone': return 'Everyone in the organization';
    case 'departments': return `Departments: ${g.directory.departments.join(', ') || 'none picked'}${g.directory.user_ids.length ? ` + ${g.directory.user_ids.length} people` : ''}`;
    case 'users': return `${g.directory.user_ids.length} specific people`;
    default: return 'Nobody (people they are added with only)';
  }
}

function accessLabel(days: number | null): string {
  if (!days) return 'Until you remove it';
  return ACCESS_OPTIONS.find(([v]) => v === String(days))?.[1] ?? `${days} days`;
}

function InvitesTab({ token, options }: { token: string; options: GuestOptions }) {
  const [invites, setInvites] = useState<GuestInvite[]>([]);
  // 'list' | a new invite being made | an invite being looked at or edited
  const [mode, setMode] = useState<'list' | 'create' | 'view' | 'edit'>('list');
  const [current, setCurrent] = useState<GuestInvite | null>(null);
  const [grants, setGrants] = useState<GuestGrants>(options.defaults ?? DEFAULT_GRANTS);
  const [roleId, setRoleId] = useState<number | null>(null);
  const [form, setForm] = useState<InviteForm>({ label: '', uses: 'single', expires: '168', email: '', days: '' });
  const [justCreated, setJustCreated] = useState(false);
  const [copiedId, setCopiedId] = useState<number | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const reload = () => listGuestInvites(token).then(list => {
    setInvites(list);
    setCurrent(c => (c ? list.find(i => i.id === c.id) ?? c : c));
  }).catch(e => setError(userMessage(e, "Couldn't load invites.")));
  useEffect(() => { reload(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [token]);

  function startCreate() {
    setGrants(options.defaults ?? DEFAULT_GRANTS);
    setRoleId(null);
    setForm({ label: '', uses: 'single', expires: '168', email: '', days: '' });
    setError('');
    setMode('create');
  }

  function view(inv: GuestInvite) {
    setCurrent(inv);
    setJustCreated(false);
    setError('');
    setMode('view');
  }

  function startEdit(inv: GuestInvite) {
    setCurrent(inv);
    setGrants(inv.grants);
    setRoleId(inv.role?.id ?? null);
    // 'keep' leaves the expiry as it is; the other choices count from now.
    setForm({
      label: inv.label ?? '', uses: inv.max_uses === 1 ? 'single' : 'multi', expires: 'keep',
      email: inv.target_email ?? '', days: inv.membership_days ? String(inv.membership_days) : '',
    });
    setError('');
    setMode('edit');
  }

  async function create() {
    setBusy(true);
    setError('');
    try {
      const inv = await createGuestInvite(token, {
        label: form.label.trim() || undefined,
        max_uses: form.uses === 'single' ? 1 : null,
        expires_in_hours: form.expires ? Number(form.expires) : null,
        target_email: form.email.trim() || undefined,
        membership_days: form.days ? Number(form.days) : null,
        role_id: roleId,
        grants,
      });
      setCurrent(inv);
      setJustCreated(true);
      setMode('view');
      reload();
    } catch (e) {
      setError(userMessage(e, "Couldn't create the invite."));
    } finally {
      setBusy(false);
    }
  }

  async function saveEdit() {
    if (!current) return;
    setBusy(true);
    setError('');
    try {
      const inv = await updateGuestInvite(token, current.id, {
        label: form.label.trim(),
        max_uses: form.uses === 'single' ? 1 : null,
        ...(form.expires === 'keep' ? {} : { expires_in_hours: form.expires ? Number(form.expires) : null }),
        target_email: form.email.trim(),
        membership_days: form.days ? Number(form.days) : null,
        ...(roleId ? { role_id: roleId } : {}),
        grants,
      });
      setCurrent(inv);
      setJustCreated(false);
      setMode('view');
      reload();
    } catch (e) {
      setError(userMessage(e, "Couldn't save the invite."));
    } finally {
      setBusy(false);
    }
  }

  async function revoke(inv: GuestInvite) {
    try { await revokeGuestInvite(token, inv.id); reload(); } catch (e) { setError(userMessage(e, "Couldn't revoke.")); }
  }

  function copy(inv: GuestInvite) {
    if (!inv.web_link) return;
    navigator.clipboard?.writeText(inv.web_link).then(() => { setCopiedId(inv.id); setTimeout(() => setCopiedId(null), 1500); });
  }

  if (mode === 'create' || mode === 'edit') {
    const editing = mode === 'edit' && current;
    const expiryOptions: [string, string][] = editing
      ? [['keep', current!.expires_at ? `Keep (expires ${fmtDate(current!.expires_at)})` : 'Keep (never expires)'], ...EXPIRY_OPTIONS]
      : EXPIRY_OPTIONS;
    return (
      <>
        {editing && (
          <div style={{ fontSize: '0.86rem', fontWeight: 700, color: 'var(--text-primary)' }}>
            Edit {current!.label || `Invite #${current!.id}`}
            <div style={{ ...gs.muted, fontWeight: 400 }}>The link stays the same. People who already joined keep their own access; change theirs under Guests.</div>
          </div>
        )}
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <div style={gs.label}>Name (for you)</div>
            <input style={gs.input} placeholder="e.g. Contractors from Acme" value={form.label} onChange={e => setForm(f => ({ ...f, label: e.target.value }))} />
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <div style={gs.label}>Only for this email (optional)</div>
            <input style={gs.input} placeholder="name@company.com" value={form.email} onChange={e => setForm(f => ({ ...f, email: e.target.value }))} />
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <div style={gs.label}>Link works</div>
            <Select value={form.uses} onChange={uses => setForm(f => ({ ...f, uses }))} options={[['single', 'Once'], ['multi', 'For anyone with the link']]} />
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <div style={gs.label}>Link expires</div>
            <Select value={form.expires} onChange={expires => setForm(f => ({ ...f, expires }))} options={expiryOptions} />
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <div style={gs.label}>Guest access lasts</div>
            <Select value={form.days} onChange={days => setForm(f => ({ ...f, days }))} options={ACCESS_OPTIONS} />
          </div>
        </div>
        <GrantEditor value={grants} onChange={setGrants} options={options} roleId={roleId} onRoleChange={setRoleId} />
        {error && <div style={gs.error}>{error}</div>}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <button style={gs.ghostBtn} onClick={() => setMode(editing ? 'view' : 'list')}>Cancel</button>
          {editing
            ? <button style={gs.primaryBtn} onClick={saveEdit} disabled={busy}>{busy ? 'Saving…' : 'Save changes'}</button>
            : <button style={gs.primaryBtn} onClick={create} disabled={busy}>{busy ? 'Creating…' : 'Create invite link'}</button>}
        </div>
      </>
    );
  }

  if (mode === 'view' && current) {
    const inv = current;
    const g = inv.grants;
    const yes = (b: boolean) => (b ? 'Yes' : 'No');
    const rows: [string, string][] = [
      ['Link works', inv.max_uses === 1 ? 'Once' : inv.max_uses ? `Up to ${inv.max_uses} people` : 'For anyone with the link'],
      ['Used', `${inv.use_count}${inv.max_uses ? ` of ${inv.max_uses}` : ''}`],
      ['Link expires', inv.expires_at ? fmtDate(inv.expires_at) : 'Never'],
      ['Only for', inv.target_email || inv.target_phone || 'Anyone with the link'],
      ['Guest access lasts', accessLabel(inv.membership_days)],
      ['Role', inv.role?.name ?? 'Guest'],
      ['Can see and contact', directorySummary(g)],
      ['Direct messages', yes(g.dm)],
      ['Calls', yes(g.calls)],
      ['Start meetings', yes(g.start_meetings)],
      ['Broadcasts', yes(g.broadcast_receive)],
      ['Groups', `${g.groups.group_ids.length} added${g.groups.join_public_channels ? ' · can join public channels' : ''}${g.groups.create ? ' · can create' : ''}`],
      ['Files (Drive)', g.drive === 'none' ? 'No access' : g.drive === 'shared' ? 'Only files shared with them' : 'Like a member'],
      ['Whiteboard', g.whiteboard === 'none' ? 'No access' : g.whiteboard === 'view' ? 'View' : 'View and edit'],
      ['Dilarion AI', yes(g.ai)],
      ['Created', fmtDate(inv.created_at)],
    ];
    return (
      <>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
          <div style={{ fontSize: '0.95rem', fontWeight: 700, color: 'var(--text-primary)' }}>{inv.label || `Invite #${inv.id}`}</div>
          <span style={{ ...gs.muted, fontWeight: 600, color: inv.usable ? '#15803d' : 'var(--text-secondary)' }}>
            {inv.revoked ? 'Revoked' : inv.usable ? 'Active' : 'No longer usable'}
          </span>
        </div>
        <div style={{ ...gs.row, flexDirection: 'column', alignItems: 'stretch', borderColor: justCreated ? 'var(--accent)' : 'var(--border-color)' }}>
          {justCreated && <div style={{ fontSize: '0.84rem', fontWeight: 600, color: 'var(--text-primary)' }}>Invite link ready.</div>}
          {inv.web_link ? (
            <>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                <code style={{ flex: 1, fontSize: '0.76rem', wordBreak: 'break-all', color: 'var(--text-secondary)' }}>{inv.web_link}</code>
                <button style={gs.primaryBtn} onClick={() => copy(inv)}>{copiedId === inv.id ? 'Copied' : 'Copy link'}</button>
              </div>
              <div style={gs.muted}>Send it to someone in another organization. They open it in Dilarion while signed in to their own account.</div>
            </>
          ) : (
            <div style={gs.muted}>This invite was created before links could be shown again, so its link can't be copied. Create a new invite if you need to send it again.</div>
          )}
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'minmax(140px, auto) 1fr', gap: '6px 14px', fontSize: '0.82rem' }}>
          {rows.map(([k, v]) => (
            <div key={k} style={{ display: 'contents' }}>
              <span style={gs.muted}>{k}</span>
              <span style={{ color: 'var(--text-primary)' }}>{v}</span>
            </div>
          ))}
        </div>
        {error && <div style={gs.error}>{error}</div>}
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
          <button style={gs.ghostBtn} onClick={() => { setMode('list'); setJustCreated(false); }}>Back</button>
          <div style={{ display: 'flex', gap: 8 }}>
            {inv.usable && <button style={gs.dangerBtn} onClick={() => revoke(inv)}>Revoke</button>}
            {!inv.revoked && <button style={gs.primaryBtn} onClick={() => startEdit(inv)}>Edit settings</button>}
          </div>
        </div>
      </>
    );
  }

  return (
    <>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <div style={gs.muted}>{invites.length === 0 ? 'No invite links yet.' : `${invites.filter(i => i.usable).length} active link(s)`}</div>
        <button style={gs.primaryBtn} onClick={startCreate}>New invite link</button>
      </div>
      {error && <div style={gs.error}>{error}</div>}
      {invites.map(inv => (
        <div key={inv.id} style={{ ...gs.row, opacity: inv.usable ? 1 : 0.55, cursor: 'pointer' }} onClick={() => view(inv)}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: '0.86rem', fontWeight: 600, color: 'var(--text-primary)' }}>{inv.label || `Invite #${inv.id}`}</div>
            <div style={gs.muted}>
              {inv.max_uses === 1 ? 'Single use' : `${inv.use_count} used${inv.max_uses ? ` of ${inv.max_uses}` : ''}`}
              {inv.target_email ? ` · for ${inv.target_email}` : ''}
              {inv.expires_at ? ` · expires ${fmtDate(inv.expires_at)}` : ''}
              {inv.revoked ? ' · revoked' : !inv.usable ? ' · no longer usable' : ''}
            </div>
          </div>
          {inv.usable && inv.web_link && (
            <button style={gs.ghostBtn} onClick={e => { e.stopPropagation(); copy(inv); }}>{copiedId === inv.id ? 'Copied' : 'Copy link'}</button>
          )}
          <button style={gs.ghostBtn} onClick={e => { e.stopPropagation(); view(inv); }}>View</button>
        </div>
      ))}
    </>
  );
}

function GuestsTab({ token, options }: { token: string; options: GuestOptions }) {
  const [guests, setGuests] = useState<GuestMember[]>([]);
  const [editing, setEditing] = useState<GuestMember | null>(null);
  const [grants, setGrants] = useState<GuestGrants>(DEFAULT_GRANTS);
  const [roleId, setRoleId] = useState<number | null>(null);
  const [expires, setExpires] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const reload = () => listGuests(token).then(setGuests).catch(e => setError(userMessage(e, "Couldn't load guests.")));
  useEffect(() => { reload(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [token]);

  function edit(m: GuestMember) {
    setEditing(m);
    setGrants(m.grants);
    setRoleId(m.role?.id ?? null);
    setExpires(m.expires_at ? m.expires_at.slice(0, 10) : '');
    setError('');
  }

  async function save() {
    if (!editing) return;
    setBusy(true);
    setError('');
    try {
      await updateGuest(token, editing.id, {
        grants, ...(roleId ? { role_id: roleId } : {}),
        ...(expires ? { expires_at: `${expires}T23:59:59` } : { clear_expiry: true }),
      });
      setEditing(null);
      reload();
    } catch (e) {
      setError(userMessage(e, "Couldn't save."));
    } finally {
      setBusy(false);
    }
  }

  async function revoke(m: GuestMember) {
    if (!window.confirm(`End ${m.full_name || m.username}'s guest access? They leave your groups and lose files shared with them right away.`)) return;
    try { await revokeGuest(token, m.id); setEditing(null); reload(); } catch (e) { setError(userMessage(e, "Couldn't revoke access.")); }
  }

  if (editing) {
    return (
      <>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <div style={{ fontWeight: 700, color: 'var(--text-primary)' }}>{editing.full_name || editing.username}</div>
          <GuestBadge home={editing.home_organization} />
        </div>
        <GrantEditor value={grants} onChange={setGrants} options={options} roleId={roleId} onRoleChange={setRoleId} />
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <div style={gs.label}>Access ends on (optional)</div>
          <input type="date" style={gs.input} value={expires} onChange={e => setExpires(e.target.value)} />
        </div>
        {error && <div style={gs.error}>{error}</div>}
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
          <button style={gs.dangerBtn} onClick={() => revoke(editing)}>Revoke access</button>
          <div style={{ display: 'flex', gap: 8 }}>
            <button style={gs.ghostBtn} onClick={() => setEditing(null)}>Cancel</button>
            <button style={gs.primaryBtn} onClick={save} disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
          </div>
        </div>
      </>
    );
  }

  const active = guests.filter(g => g.status === 'active');
  const past = guests.filter(g => g.status !== 'active');
  return (
    <>
      {error && <div style={gs.error}>{error}</div>}
      {active.length === 0 && <div style={gs.muted}>No guests yet. Create an invite link to bring someone in from another organization.</div>}
      {active.map(m => (
        <div key={m.id} style={gs.row}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span style={{ fontSize: '0.86rem', fontWeight: 600, color: 'var(--text-primary)' }}>{m.full_name || m.username}</span>
              <GuestBadge home={m.home_organization} />
            </div>
            <div style={gs.muted}>
              {m.role?.name ?? 'Guest'} · sees {m.grants.directory.mode === 'everyone' ? 'everyone' : m.grants.directory.mode}
              {m.expires_at ? ` · until ${fmtDate(m.expires_at)}` : ''}
            </div>
          </div>
          <button style={gs.ghostBtn} onClick={() => edit(m)}>Edit access</button>
          <button style={gs.dangerBtn} onClick={() => revoke(m)}>Revoke</button>
        </div>
      ))}
      {past.length > 0 && (
        <>
          <div style={gs.label}>Past guests</div>
          {past.map(m => (
            <div key={m.id} style={{ ...gs.row, opacity: 0.6 }}>
              <span style={{ flex: 1, fontSize: '0.84rem', color: 'var(--text-primary)' }}>{m.full_name || m.username}</span>
              <span style={gs.muted}>{m.status === 'left' ? 'Left' : m.status === 'inactive' ? 'Paused or expired' : 'Revoked'}</span>
            </div>
          ))}
        </>
      )}
    </>
  );
}

function OutboundTab({ token }: { token: string }) {
  const [data, setData] = useState<OutboundGuests | null>(null);
  const [error, setError] = useState('');
  const reload = () => getOutboundGuests(token).then(setData).catch(e => setError(userMessage(e, "Couldn't load.")));
  useEffect(() => { reload(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [token]);

  if (!data) return error ? <div style={gs.error}>{error}</div> : <div style={gs.muted}>Loading…</div>;
  return (
    <>
      <Toggle
        label="Let our staff join other organizations as guests"
        hint="Turning this off pauses every guest membership your staff hold elsewhere, and stops new ones."
        checked={data.allow_external_guest_memberships}
        onChange={async allow => {
          if (!allow && !window.confirm('Pause all guest memberships your staff hold in other organizations?')) return;
          try { await setGuestPolicy(token, allow); reload(); } catch (e) { setError(userMessage(e, "Couldn't save.")); }
        }}
      />
      {error && <div style={gs.error}>{error}</div>}
      {data.memberships.length === 0
        ? <div style={gs.muted}>None of your staff are guests in other organizations.</div>
        : data.memberships.map(m => (
          <div key={`${m.user_id}-${m.organization}`} style={gs.row}>
            <span style={{ flex: 1, fontSize: '0.84rem', color: 'var(--text-primary)' }}>{m.full_name || m.username}</span>
            <span style={gs.muted}>guest in <b>{m.organization}</b>{m.since ? ` since ${fmtDate(m.since)}` : ''}</span>
          </div>
        ))}
    </>
  );
}
