import { useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import { deviceName } from '../services/device';
import { platformName } from '../services/platform';
import { generateKeyPair } from '../services/crypto';
import { saveKeypair } from '../services/keys';
import { linkStart, linkStatus } from '../services/api';
import { errorDetail, userMessage } from '../services/errors';

interface Props {
  onLinked: (token: string, username: string) => void;
  onUsePassword?: () => void;   // password fallback currently disabled
  /** Invited staff with an activation code. */
  onActivate?: () => void;
}

type Phase = 'starting' | 'waiting' | 'approved' | 'expired' | 'error';


export default function LinkDeviceScreen({ onLinked, onUsePassword, onActivate }: Props) {
  const [phase, setPhase] = useState<Phase>('starting');
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [error, setError] = useState<string>('');
  const [attempt, setAttempt] = useState(0);   // bump to retry
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    let cancelled = false;
    setPhase('starting');
    setQrDataUrl('');
    setError('');

    // Never let the screen hang on a slow/unreachable server.
    const startTimeout = setTimeout(() => {
      if (!cancelled) {
        setError('Could not reach the server. Check your connection and try again.');
        setPhase('error');
      }
    }, 15000);

    (async () => {
      try {
        // This device generates its own keypair; only the public key leaves it.
        const kp = await generateKeyPair();
        const { nonce } = await linkStart(kp.publicKey, platformName(), deviceName());
        if (cancelled) return;

        // The phone scans this nonce to approve the link.
        const url = await QRCode.toDataURL(`dilarion:link:${nonce}`, {
          width: 260,
          margin: 1,
          color: { dark: '#000000', light: '#ffffff' },
        });
        if (cancelled) return;
        clearTimeout(startTimeout);
        setQrDataUrl(url);
        setPhase('waiting');

        pollRef.current = setInterval(async () => {
          try {
            const status = await linkStatus(nonce);
            if (cancelled) return;
            if (status.status === 'approved' && status.session_token && status.username) {
              try {
                await saveKeypair(status.username, {
                  privateKey: kp.privateKey,
                  publicKey: kp.publicKey,
                  deviceUuid: status.device_uuid,
                });
              } catch {
                if (pollRef.current) clearInterval(pollRef.current);
                setError('Could not store this device’s message key. Check browser storage settings and try again.');
                setPhase('error');
                return;
              }
              if (pollRef.current) clearInterval(pollRef.current);
              setPhase('approved');
              onLinked(status.session_token, status.username);
            } else if (status.status === 'expired') {
              if (pollRef.current) clearInterval(pollRef.current);
              setPhase('expired');
            }
          } catch {
            // transient poll failure — keep trying
          }
        }, 2000);
      } catch (e: any) {
        if (!cancelled) {
          clearTimeout(startTimeout);
          const detail = errorDetail(e);
          setError(userMessage(e, "Couldn't generate a link code. Please try again in a moment.") + (detail ? ` (Details: ${detail})` : ''));
          setPhase('error');
        }
      }
    })();

    return () => {
      cancelled = true;
      clearTimeout(startTimeout);
      if (pollRef.current) clearInterval(pollRef.current);
    };
  }, [onLinked, attempt]);

  const showSpinner = phase === 'starting' || phase === 'approved';

  return (
    <div className="auth-page" style={s.root}>
      <div className="auth-card" style={s.card}>
        <h1 style={s.title}>Link this device</h1>
        <p style={s.sub}>
          On your phone open <strong>Settings → Linked devices → Link a device</strong> and scan this code.
        </p>

        <div className="link-device-qr" style={s.qrBox}>
          {phase === 'waiting' && qrDataUrl ? (
            <img src={qrDataUrl} alt="Link QR code" style={{ width: 260, height: 260, borderRadius: 8 }} />
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 14 }}>
              {showSpinner && <Spinner />}
              <span style={{
                fontSize: '0.9rem',
                textAlign: 'center',
                padding: '0 16px',
                color: phase === 'error' ? '#ef4444' : phase === 'expired' ? '#f59e0b' : phase === 'approved' ? '#25d366' : 'var(--text-muted)',
              }}>
                {phase === 'starting' ? 'Generating code…'
                  : phase === 'approved' ? 'Linked! Opening…'
                  : phase === 'expired' ? 'Code expired'
                  : error}
              </span>
            </div>
          )}
        </div>

        {phase === 'waiting' && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Spinner size={14} />
            <p style={s.hint}>Waiting for approval from your phone…</p>
          </div>
        )}
        {(phase === 'expired' || phase === 'error') && (
          <button style={s.btn} onClick={() => setAttempt(a => a + 1)}>Try again</button>
        )}
        {onActivate && (
          <button style={s.linkBtn} onClick={onActivate}>New here? Activate your account</button>
        )}
        {onUsePassword && (
          <button style={s.linkBtn} onClick={onUsePassword}>Sign in with username instead</button>
        )}
      </div>
    </div>
  );
}

function Spinner({ size = 34 }: { size?: number }) {
  return (
    <div
      style={{
        width: size,
        height: size,
        border: `${Math.max(2, size / 12)}px solid rgba(0,0,0,0.12)`,
        borderTopColor: 'var(--accent, #c0392b)',
        borderRadius: '50%',
        animation: 'spin 0.8s linear infinite',
      }}
    />
  );
}

const s: Record<string, React.CSSProperties> = {
  root: {
    flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center',
    background: 'var(--frame-bg)', padding: '1.5rem', height: '100vh',
  },
  card: {
    background: 'var(--bg-panel)', border: '1px solid var(--border-color)', borderRadius: 20, boxShadow: '0 24px 60px rgba(0,0,0,0.28)',
    padding: '2.5rem 2rem', width: '100%', maxWidth: 380,
    display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '1rem',
  },
  title: { fontSize: '1.4rem', fontWeight: 700, color: 'var(--text-primary)', margin: 0 },
  sub: { fontSize: '0.85rem', color: 'var(--text-muted)', textAlign: 'center', lineHeight: 1.5, margin: 0 },
  qrBox: {
    width: 280, height: 280, background: '#fff', borderRadius: 12, border: '1px solid var(--border-color)',
    display: 'flex', alignItems: 'center', justifyContent: 'center',
  },
  muted: { fontSize: '0.9rem', color: 'var(--text-muted)' },
  hint: { fontSize: '0.8rem', color: 'var(--text-muted)', margin: 0 },
  btn: {
    background: 'var(--accent, #c0392b)', color: '#fff', border: 'none',
    borderRadius: 10, padding: '10px 20px', fontSize: '0.9rem', fontWeight: 600, cursor: 'pointer',
  },
  linkBtn: {
    background: 'transparent', color: 'var(--text-muted)', border: 'none',
    fontSize: '0.82rem', cursor: 'pointer', textDecoration: 'underline',
  },
};
