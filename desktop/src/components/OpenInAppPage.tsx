import { useEffect, useMemo, useState } from 'react';
import { BASE } from '../services/api';
import type { AppLink } from '../services/appLinks';
import { appSchemeUrl, androidIntentUrl, DOWNLOAD_PAGE_URL } from '../services/appLinks';

// What a guest invite or meeting link shows when it is opened in a browser,
// like WhatsApp's chat links: open the installed app (phone or desktop), get
// the app, or carry on in the browser.

type Platform = 'android' | 'ios' | 'mac' | 'windows' | 'other';

function detectPlatform(): Platform {
  const ua = navigator.userAgent || '';
  if (/Android/i.test(ua)) return 'android';
  if (/iPhone|iPad|iPod/i.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return 'ios';
  if (/Macintosh|Mac OS X/i.test(ua)) return 'mac';
  if (/Windows/i.test(ua)) return 'windows';
  return 'other';
}

const btn: React.CSSProperties = {
  display: 'block', width: '100%', boxSizing: 'border-box', padding: '13px 16px', borderRadius: 10,
  fontSize: 15, fontWeight: 600, textAlign: 'center', textDecoration: 'none', cursor: 'pointer', border: 'none',
};

export default function OpenInAppPage({ link, onContinue }: { link: AppLink; onContinue: () => void }) {
  const platform = useMemo(detectPlatform, []);
  const [tried, setTried] = useState(false);
  // Guest invites: the organization's name and size, before sign-in.
  const [org, setOrg] = useState<{ name: string; members: number } | null>(null);
  useEffect(() => {
    if (link.kind !== 'guest-invite') return;
    let live = true;
    fetch(`${BASE}/guest-invites/${encodeURIComponent(link.value)}/public`)
      .then(r => (r.ok ? r.json() : null))
      .then(d => { if (live && d?.organization?.name) setOrg({ name: d.organization.name, members: Number(d.member_count) || 0 }); })
      .catch(() => {});
    return () => { live = false; };
  }, [link]);

  const title = link.kind === 'guest-invite'
    ? (org ? `${org.name} invited you to join on Dilarion` : "You've been invited to join an organization on Dilarion")
    : "You've been invited to a meeting on Dilarion";
  const detail = link.kind === 'meet'
    ? `Meeting code ${link.value}`
    : org ? `${org.members} member${org.members === 1 ? '' : 's'}` : null;

  const openApp = () => {
    setTried(true);
    window.location.href = platform === 'android' ? androidIntentUrl(link) : appSchemeUrl(link);
  };

  const hasNativeApp = platform === 'android' || platform === 'mac' || platform === 'windows';
  const appName = platform === 'android' ? 'the Dilarion app' : 'Dilarion Desktop';
  const downloadLabel = platform === 'android' ? 'Download the Android app'
    : platform === 'mac' ? 'Download for Mac'
    : platform === 'windows' ? 'Download for Windows' : 'Download Dilarion';

  return (
    <div style={{
      minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20,
      background: 'var(--bg, #0f1115)', color: 'var(--text, #f2f3f5)', fontFamily: 'system-ui, -apple-system, Segoe UI, sans-serif',
    }}>
      <div style={{
        width: '100%', maxWidth: 400, background: 'var(--surface, #1a1d23)', borderRadius: 16, padding: '32px 24px',
        boxShadow: '0 10px 40px rgba(0,0,0,0.35)', textAlign: 'center',
      }}>
        <img src="/icon-192.png" alt="Dilarion" width={72} height={72} style={{ borderRadius: 18, marginBottom: 16 }} />
        <h1 style={{ fontSize: 20, lineHeight: 1.3, margin: '0 0 8px' }}>{title}</h1>
        {detail && <div style={{ fontSize: 14, opacity: 0.75, marginBottom: 4 }}>{detail}</div>}
        <p style={{ fontSize: 14, opacity: 0.7, margin: '8px 0 24px' }}>
          {hasNativeApp ? `Open it in ${appName}, or continue in your browser.` : 'Continue in your browser to open it.'}
        </p>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {hasNativeApp && (
            <button type="button" onClick={openApp} style={{ ...btn, background: 'var(--accent, #2f6fed)', color: '#fff' }}>
              Open in {platform === 'android' ? 'app' : 'Dilarion Desktop'}
            </button>
          )}
          <button
            type="button"
            onClick={onContinue}
            style={{
              ...btn,
              background: hasNativeApp ? 'transparent' : 'var(--accent, #2f6fed)',
              color: hasNativeApp ? 'var(--accent, #6d9bff)' : '#fff',
              border: hasNativeApp ? '1px solid var(--border, #343944)' : 'none',
            }}
          >
            Continue in browser
          </button>
        </div>

        {hasNativeApp && (
          <p style={{ fontSize: 13, opacity: 0.7, marginTop: 20, marginBottom: 0 }}>
            {tried ? 'Nothing happened? ' : "Don't have the app? "}
            <a href={DOWNLOAD_PAGE_URL} target="_blank" rel="noopener noreferrer" style={{ color: 'var(--accent, #6d9bff)' }}>
              {downloadLabel}
            </a>
          </p>
        )}
      </div>
    </div>
  );
}
