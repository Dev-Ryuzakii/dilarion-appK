import PersonAvatar from './PersonAvatar';

// Invite previews, WhatsApp-style: the faces of the people you know in the
// group or organization, and "Ada + 3 mutuals". Nobody else is named.

export interface MutualPerson {
  id: number;
  username: string;
  name: string;
  has_profile_picture: boolean;
}

function firstName(name: string): string {
  return (name || '').trim().split(/\s+/)[0] || name;
}

/** "Ada is a member" / "Ada + 3 mutuals"; empty when you know nobody there. */
export function mutualsText(mutuals: MutualPerson[] | undefined, count: number | undefined): string {
  const n = count ?? mutuals?.length ?? 0;
  const first = mutuals?.[0];
  if (!first || n <= 0) return '';
  if (n === 1) return `${firstName(first.name)} is a member`;
  const rest = n - 1;
  return `${firstName(first.name)} + ${rest} mutual${rest === 1 ? '' : 's'}`;
}

export default function MutualsRow({ mutuals, count }: { mutuals?: MutualPerson[]; count?: number }) {
  const text = mutualsText(mutuals, count);
  if (!text || !mutuals) return null;
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
      <div style={{ display: 'flex' }}>
        {mutuals.map((m, i) => (
          <div
            key={m.id}
            title={m.name}
            style={{ marginLeft: i === 0 ? 0 : -8, borderRadius: '50%', border: '2px solid var(--bg-secondary, #1a1d23)', zIndex: mutuals.length - i }}
          >
            <PersonAvatar username={m.username} label={m.name} hasPicture={m.has_profile_picture} size={28} />
          </div>
        ))}
      </div>
      <span style={{ fontSize: '0.82rem', color: 'var(--text-secondary)' }}>{text}</span>
    </div>
  );
}
