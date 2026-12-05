import { useEffect, useMemo, useState } from 'react'
import logoUrl from '../logo.jpg'
import './landing.css'
import { parseStaffSheet, downloadStaffTemplate } from './staffSheet'
import { forgotOrganizationPassword, getOrganization, getOrganizationUsers, inviteOrganizationStaff, loginOrganization, resendStaffInvite, resendStaffInvites, resetOrganizationPassword, resetStaffLogin, submitOrganization, getOrgStaffPrivileges, setStaffPrivileges, sendOrgBroadcast, getOrgBroadcasts, getOrgDeletionRequests, approveOrgDeletion, denyOrgDeletion, getOrgResetRequests, approveOrgReset, denyOrgReset, getPermissionCatalog, getOrgRoles, createOrgRole, updateOrgRole, deleteOrgRole, getMemberRoles, assignMemberRole, getGroupPolicies, setGroupPolicy, getGuestOptions, getGuestInvites, createGuestInvite, updateGuestInvite, revokeGuestInvite, getGuests, updateGuest, revokeGuest, getOutboundGuests, setGuestPolicy } from './api'
// Installers are served from file storage (e.g. a public Afribase bucket) set
// in VITE_DOWNLOAD_BASE.
// Empty = same folder as the site, for local testing.
const DOWNLOAD_BASE = (import.meta.env.VITE_DOWNLOAD_BASE || '').replace(/\/$/, '')
const downloadUrl = (file) => (DOWNLOAD_BASE ? `${DOWNLOAD_BASE}/${file}` : file)

// Download cards follow the OTA releases: every version pushed to the release
// repo shows up here on its own, no copying installers to the server. Each
// platform takes the newest release that actually has its installer (a release
// whose Android build failed still offers the previous APK). The repo is
// public and api.github.com allows browser requests; if it can't be reached
// the cards keep the static files above.
const RELEASES_API = import.meta.env.VITE_RELEASES_API || 'https://api.github.com/repos/Yamikage-001/Dilarion/releases?per_page=15'
const PLATFORM_ASSETS = {
  windows: (name) => /\.msi$/i.test(name),
  mac: (name) => /\.dmg$/i.test(name),
  android: (name) => /\.apk$/i.test(name) && !/test/i.test(name),
}

function useLatestDownloads() {
  const [latest, setLatest] = useState({})
  useEffect(() => {
    const ctrl = new AbortController()
    fetch(RELEASES_API, { signal: ctrl.signal, headers: { Accept: 'application/vnd.github+json' } })
      .then(r => (r.ok ? r.json() : []))
      .then(releases => {
        const found = {}
        for (const rel of Array.isArray(releases) ? releases : []) {
          if (rel.draft || rel.prerelease) continue
          for (const [platform, matches] of Object.entries(PLATFORM_ASSETS)) {
            if (found[platform]) continue
            const asset = (rel.assets || []).find(a => matches(a.name))
            if (asset) found[platform] = { url: asset.browser_download_url, version: String(rel.tag_name || '').replace(/^v/, '') }
          }
        }
        setLatest(found)
      })
      .catch(() => {})
    return () => ctrl.abort()
  }, [])
  return latest
}

const Icon = ({ name, size = 20 }) => {
  const paths = {
    arrow: <><path d="M5 12h14"/><path d="m13 6 6 6-6 6"/></>,
    shield: <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z"/>,
    building: <><path d="M3 21h18"/><path d="M6 21V7l6-4 6 4v14"/><path d="M9 9h.01M15 9h.01M9 13h.01M15 13h.01M9 17h.01M15 17h.01"/></>,
    users: <><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/></>,
    lock: <><rect x="3" y="11" width="18" height="10" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></>,
    check: <path d="m5 12 4 4L19 6"/>,
    eye: <><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/></>,
    logout: <><path d="M10 17l5-5-5-5M15 12H3"/><path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4"/></>,
    download: <><path d="M12 3v12m0 0 4-4m-4 4-4-4"/><path d="M5 21h14"/></>,
    search: <><circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/></>,
    menu: <path d="M4 7h16M4 12h16M4 17h16"/>,
    chat: <path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12Z"/>,
    video: <><rect x="2" y="6" width="14" height="12" rx="3"/><path d="m16 10 6-3v10l-6-3"/></>,
    calendar: <><rect x="3" y="5" width="18" height="16" rx="3"/><path d="M3 10h18M8 3v4M16 3v4"/></>,
    key: <><circle cx="8" cy="15" r="4"/><path d="m11 12 9-9M17 6l3 3"/></>,
    mic: <><rect x="9" y="2" width="6" height="12" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v4"/></>,
    globe: <><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/></>,
    tasks: <><path d="m4 7 2 2 4-4M4 17l2 2 4-4M13 8h7M13 18h7"/></>,
    close: <path d="M6 6l12 12M18 6 6 18"/>,
    plus: <path d="M12 5v14M5 12h14"/>,
    send: <><path d="M22 2 11 13"/><path d="m22 2-7 20-4-9-9-4 20-7Z"/></>,
    megaphone: <><path d="m3 11 14-6v14L3 13z"/><path d="M3 11v2a2 2 0 0 0 2 2h1"/><path d="M11 18.5 9 19a2 2 0 0 1-2-2v-2"/></>,
    sliders: <><path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6"/></>,
    folder: <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/>,
    doc: <><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8Z"/><path d="M14 3v5h5M9 13h6M9 17h6"/></>,
    file: <><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8Z"/><path d="M14 3v5h5"/></>,
    cursor: <><path d="m4 4 7 17 2.5-7.5L21 11Z"/></>,
    history: <><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5M12 7v5l3 2"/></>,
    server: <><rect x="3" y="4" width="18" height="7" rx="2"/><rect x="3" y="13" width="18" height="7" rx="2"/><path d="M7 7.5h.01M7 16.5h.01"/></>,
    chevron: <path d="m6 9 6 6 6-6"/>,
  }
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths[name]}</svg>
}

// Staff use the Dilarion web app; organizations use the portal on this site.
const WEB_APP_URL = 'https://web-dilarion.eibstratoc.com/'

function Header({ navigate, authenticated }) {
  const [open, setOpen] = useState(false)
  const [scrolled, setScrolled] = useState(false)
  const [menu, setMenu] = useState(false)
  useEffect(() => { const on = () => setScrolled(scrollY > 12); on(); addEventListener('scroll', on, { passive: true }); return () => removeEventListener('scroll', on) }, [])
  const go = (next) => { setOpen(false); navigate(next) }
  const jump = (id) => { setOpen(false); const run = () => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth' }); if (document.getElementById(id)) run(); else { navigate('home'); setTimeout(run, 80) } }
  return <header className={`site-header${scrolled ? ' scrolled' : ''}`}>
    <button className="brand" onClick={() => go(authenticated ? 'dashboard' : 'home')}><img src={logoUrl} alt=""/><span>Dilarion</span></button>
    {!authenticated && <div className="header-right">
      <a className="nav-login mobile-only" href={WEB_APP_URL}>Open web app <Icon name="arrow" size={15}/></a>
      <button className="mobile-menu" onClick={() => setOpen(!open)} aria-label="Open navigation"><Icon name={open ? 'close' : 'menu'}/></button>
    </div>}
    <nav className={open ? 'nav-open' : ''}>
      {!authenticated && <>
        <div className={`nav-products${menu ? ' open' : ''}`} onMouseEnter={() => setMenu(true)} onMouseLeave={() => setMenu(false)}>
          <button aria-expanded={menu} onClick={() => setMenu(!menu)}>Products <Icon name="chevron" size={14}/></button>
          <div className="products-menu">{PRODUCTS.map(p => <button key={p.id} onClick={() => { setMenu(false); jump(p.id) }}><span><Icon name={p.icon} size={18}/></span><span><strong>Dilarion {p.name}</strong><small>{p.line}</small></span></button>)}</div>
        </div>
        <button onClick={() => jump('collaboration')}>Collaboration</button>
        <button onClick={() => jump('security')}>Security</button>
        <button onClick={() => jump('organizations')}>Organizations</button>
        <button onClick={() => jump('download')}>Download</button>
        <span className="nav-sep"/>
        <button className="nav-portal" onClick={() => go('login')}>Admin portal</button>
        <a className="nav-login" href={WEB_APP_URL}>Open web app <Icon name="arrow" size={16}/></a>
      </>}
      {authenticated && <span className="access-pill"><Icon name="users" size={15}/> Organization portal</span>}
    </nav>
  </header>
}

/** Glossy tubes drawn in SVG: a dark core, a warm rim and a moving highlight
 * fake a chrome wire without any image asset. Each path draws itself in. */
function WireArt({ variant = 'hero' }) {
  const id = variant
  const wires = variant === 'hero' ? [
    { d: 'M-60 700 C 110 590, 290 600, 400 720 S 610 900, 740 790', w: 30, delay: 0 },
    { d: 'M-80 770 C 130 660, 320 690, 420 790 S 590 900, 690 860', w: 24, delay: .18 },
    { d: 'M980 -40 C 1040 120, 1180 210, 1320 170', w: 26, delay: .3 },
    { d: 'M1020 -60 C 1100 140, 1250 260, 1360 250', w: 20, delay: .42 },
  ] : [
    { d: 'M-40 420 C 120 300, 260 320, 360 440 S 520 620, 640 520', w: 26, delay: 0 },
    { d: 'M380 -40 C 430 120, 560 200, 700 160', w: 20, delay: .25 },
  ]
  const spikes = variant === 'hero'
    ? [['M560 780 L 680 600 L 574 792 Z', .7], ['M24 700 L 6 540 L 40 700 Z', .8], ['M1090 120 L 880 250 L 1100 134 Z', .9]]
    : [['M300 470 L 380 340 L 312 480 Z', .6]]
  return <svg className={`wire-art wire-${variant}`} viewBox={variant === 'hero' ? '0 0 1300 760' : '0 0 640 560'} preserveAspectRatio="xMidYMid slice" aria-hidden="true">
    <defs>
      <linearGradient id={`rim-${id}`} x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#ffd2a6"/><stop offset=".35" stopColor="#ff6a3d"/><stop offset=".7" stopColor="#d83428"/><stop offset="1" stopColor="#7a1410"/></linearGradient>
      <linearGradient id={`shine-${id}`} x1="0" y1="0" x2="1" y2="0"><stop offset="0" stopColor="#fff" stopOpacity="0"/><stop offset=".5" stopColor="#fff" stopOpacity=".95"/><stop offset="1" stopColor="#fff" stopOpacity="0"/></linearGradient>
      <linearGradient id={`spike-${id}`} x1="0" y1="1" x2="1" y2="0"><stop offset="0" stopColor="#1a0c0a"/><stop offset=".55" stopColor="#ff8a5c"/><stop offset=".8" stopColor="#fff"/><stop offset="1" stopColor="#d83428"/></linearGradient>
      <filter id={`soft-${id}`} x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="2.2"/></filter>
      <filter id={`glow-${id}`} x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="14"/></filter>
    </defs>
    {wires.map((w, i) => <g key={i} className="wire" style={{ '--d': `${w.delay}s` }}>
      <path d={w.d} pathLength="1" stroke="#d83428" strokeWidth={w.w + 18} opacity=".18" filter={`url(#glow-${id})`}/>
      <path d={w.d} pathLength="1" stroke={`url(#rim-${id})`} strokeWidth={w.w}/>
      <path d={w.d} pathLength="1" stroke="#0a0708" strokeWidth={w.w - 7} transform="translate(1.5 2.5)"/>
      <path d={w.d} pathLength="1" stroke="#3a2a2a" strokeWidth={w.w * .34} transform="translate(-2 -5)" filter={`url(#soft-${id})`}/>
      <path d={w.d} pathLength="1" stroke="#fff" strokeWidth={Math.max(2, w.w * .1)} transform="translate(-3 -7)" opacity=".85" filter={`url(#soft-${id})`}/>
      <path className="wire-shine" d={w.d} pathLength="1" stroke={`url(#shine-${id})`} strokeWidth={w.w * .55} transform="translate(-2 -4)"/>
    </g>)}
    {spikes.map(([d, delay], i) => <path key={i} className="spike" d={d} fill={`url(#spike-${id})`} style={{ '--d': `${delay}s` }}/>)}
  </svg>
}

/** Splits a headline into lines that slide up from behind a mask. */
function RevealTitle({ lines, className = '' }) {
  return <h1 className={`reveal-title ${className}`}>{lines.map((line, i) => <span className="line" key={i}><span style={{ '--i': i }}>{line}</span></span>)}</h1>
}

function useReveal() {
  useEffect(() => {
    const items = document.querySelectorAll('.reveal')
    if (!('IntersectionObserver' in window)) { items.forEach(el => el.classList.add('in')); return }
    const io = new IntersectionObserver((entries) => entries.forEach(e => { if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target) } }), { threshold: .14, rootMargin: '0px 0px -40px 0px' })
    items.forEach(el => io.observe(el))
    return () => io.disconnect()
  }, [])
}

function Footer() {
  return <footer className="site-footer">
    <div className="footer-top">
      <div className="footer-brand"><img src={logoUrl} alt=""/><div><strong>Dilarion</strong><span>The encrypted workspace for organizations.</span></div></div>
      <div className="footer-cols">
        <div><small>Products</small><a href="/#messaging">Messaging</a><a href="/#meetings">Meetings</a><a href="/#drive">Drive</a><a href="/#docs">Docs</a></div>
        <div><small>Security</small><a href="/#security">Encryption</a><a href="/#collaboration">Private collaboration</a><a href="/#faq">FAQ</a><a href="mailto:security@dilarion.xyz">Report a vulnerability</a></div>
        <div><small>Access</small><a href="/#/request">Request account</a><a href="/#/login">Admin portal</a><a href={WEB_APP_URL}>Open web app</a></div>
        <div><small>Company</small><a href="/privacy">Privacy Policy</a><a href="/terms">Terms of Service</a><a href="mailto:support@dilarion.xyz">Contact</a></div>
      </div>
    </div>
    <div className="footer-bottom"><p>© {new Date().getFullYear()} Dilarion. All rights reserved.</p><a className="footer-web" href={WEB_APP_URL}><Icon name="globe" size={14}/> web-dilarion.eibstratoc.com</a></div>
  </footer>
}

function LegalPage({ type }) {
  const privacy = type === 'privacy'
  return <main className="legal-page">
    <div className="legal-hero"><span className="kicker">LEGAL</span><h1>{privacy ? 'Privacy Policy' : 'Terms of Service'}</h1><p>Effective October 5, 2026</p></div>
    {privacy ? <article className="legal-content">
      <section><h2>1. Introduction</h2><p>Dilarion provides secure workplace communication, calling, calendar, task, and organization-management services. This Privacy Policy explains how Dilarion collects, uses, stores, and shares information when organizations and their authorized users access our website, applications, and related services.</p><p>Organizations control which staff members receive Dilarion accounts. Where an organization provides or manages your account, that organization may act as the controller of workplace information processed through the service, while Dilarion processes that information to provide the service.</p></section>
      <section><h2>2. Information we collect</h2><p>We may collect account and profile information such as your name, work email address, telephone number, department, organization, profile photograph captured during onboarding, username, and account status.</p><p>We also process service information needed to operate Dilarion, including encrypted message payloads, message metadata, calls, meetings, calendar events, tasks, device and session information, security logs, approximate sign-in location, support requests, and organization-administration records.</p><p>We collect information that you or your organization submit directly, information produced when you use Dilarion, and information received from integrations you choose to connect.</p></section>
      <section><h2>3. How we use information</h2><p>We use information to create and secure accounts; provide messaging, calls, meetings, calendars, tasks, and organization directories; send account and security notifications; prevent abuse; troubleshoot and improve the service; respond to support requests; and meet legal obligations.</p><p>Decoy text generation uses organization context and previously generated decoy text. Dilarion does not send encrypted message contents to the decoy language model.</p></section>
      <section><h2>4. Google Calendar data</h2><p>If you connect Google Calendar, Dilarion requests permission to view and manage calendar events so it can synchronize events between your Google Calendar and the Dilarion calendar. We use Google Calendar data only to provide and maintain calendar synchronization and related features that you initiate.</p><p>Dilarion does not sell Google user data, use it for advertising, or allow humans to read it except when necessary for security, legal compliance, or support that you explicitly request. We do not transfer Google user data to third parties except service providers acting on our behalf, where required by law, or as part of a user-initiated feature.</p><p>Dilarion's use and transfer of information received from Google APIs complies with the <a href="https://developers.google.com/terms/api-services-user-data-policy" target="_blank" rel="noreferrer">Google API Services User Data Policy</a>, including its Limited Use requirements.</p></section>
      <section><h2>5. Sharing and service providers</h2><p>We may share limited information with infrastructure, email, SMS, storage, security, analytics, and communication providers that help operate Dilarion. These providers may process information only to perform services for us and are subject to applicable confidentiality and data-protection obligations.</p><p>We may disclose information when required by law, to protect users and the service, or in connection with a merger, financing, acquisition, or sale of assets, subject to appropriate safeguards.</p></section>
      <section><h2>6. Retention and deletion</h2><p>We retain information while an account is active and for as long as reasonably necessary to provide the service, maintain security and business records, resolve disputes, and comply with legal obligations. Retention periods vary according to the information and why it is processed.</p><p>You can disconnect Google Calendar from Dilarion to stop future synchronization. You may also revoke Dilarion's access through your Google Account permissions. To request deletion of your account or connected Google data, contact your organization administrator or email <a href="mailto:privacy@dilarion.xyz">privacy@dilarion.xyz</a>.</p></section>
      <section><h2>7. Security</h2><p>We use technical and organizational safeguards intended to protect information, including access controls, organization separation, authentication controls, encrypted transport, monitoring, and restricted administrative access. No online system can guarantee absolute security.</p></section>
      <section><h2>8. Your choices and rights</h2><p>Depending on your location, you may have rights to access, correct, delete, restrict, object to, or receive a copy of your personal information. You may withdraw consent where processing relies on consent. Workplace-account requests may need to be handled with your organization.</p></section>
      <section><h2>9. International processing and children</h2><p>Information may be processed in countries where Dilarion or its providers operate, subject to applicable safeguards. Dilarion is a workplace service and is not directed to children under 18.</p></section>
      <section><h2>10. Changes and contact</h2><p>We may update this policy to reflect changes to Dilarion or applicable law. We will publish the revised policy here and update its effective date. Questions or privacy requests can be sent to <a href="mailto:privacy@dilarion.xyz">privacy@dilarion.xyz</a>.</p></section>
    </article> : <article className="legal-content">
      <section><h2>1. Agreement</h2><p>These Terms of Service govern access to Dilarion's website, applications, organization portal, messaging, calling, calendar, task, and related services. By accessing Dilarion, you agree to these terms and confirm that you are authorized to act for your organization where applicable.</p></section>
      <section><h2>2. Organization accounts</h2><p>Dilarion organization accounts are created after review and approval. Organizations are responsible for providing accurate information, identifying authorized staff, promptly reporting changes, and ensuring their users comply with these terms. Organization portal access lets an organization view and invite its own staff; editing and suspending accounts is reserved to Dilarion administrators unless Dilarion expressly provides additional permissions.</p></section>
      <section><h2>3. User accounts and security</h2><p>You must provide accurate information, keep your credentials and devices secure, and promptly report suspected unauthorized access. You may not share credentials, impersonate another person, bypass security controls, or attempt to access another organization's data.</p></section>
      <section><h2>4. Acceptable use</h2><p>You may use Dilarion only for lawful organizational purposes. You must not use the service to harass others, distribute unlawful or malicious material, violate intellectual-property or privacy rights, interfere with service operation, probe or exploit vulnerabilities, reverse engineer protected components except where law permits, or facilitate unauthorized surveillance or access.</p></section>
      <section><h2>5. Customer content</h2><p>You and your organization retain rights in content submitted to Dilarion. You grant Dilarion the limited rights necessary to host, transmit, process, secure, and display that content to provide the service. You are responsible for having the rights and permissions required to submit content and staff information.</p></section>
      <section><h2>6. Third-party services</h2><p>Dilarion may integrate with services such as Google Calendar, email, SMS, calling, storage, and infrastructure providers. Your use of a third-party service is also governed by that provider's terms. Dilarion is not responsible for third-party services outside its control.</p></section>
      <section><h2>7. Availability and changes</h2><p>We work to keep Dilarion available and secure, but uninterrupted or error-free operation is not guaranteed. We may update, suspend, or discontinue features for maintenance, security, legal, or operational reasons. We will provide reasonable notice of material changes when practicable.</p></section>
      <section><h2>8. Suspension and termination</h2><p>We may restrict or terminate access where an account violates these terms, creates security or legal risk, remains unpaid under an applicable commercial agreement, or where required by law. You or your organization may request account closure by contacting Dilarion.</p></section>
      <section><h2>9. Disclaimers and liability</h2><p>To the extent permitted by law, Dilarion is provided “as is” and “as available,” without implied warranties of merchantability, fitness for a particular purpose, or non-infringement. Dilarion is not liable for indirect, incidental, special, consequential, or punitive damages, or for loss of profits, data, goodwill, or business opportunity. Any liability that cannot lawfully be excluded remains limited to the extent permitted by applicable law.</p></section>
      <section><h2>10. Governing law</h2><p>These terms are governed by the laws of the Federal Republic of Nigeria, without regard to conflict-of-law principles. Courts with jurisdiction in Lagos State, Nigeria will have exclusive jurisdiction unless applicable law requires otherwise.</p></section>
      <section><h2>11. Changes and contact</h2><p>We may revise these terms from time to time. Continued use after revised terms become effective constitutes acceptance where permitted by law. Questions can be sent to <a href="mailto:support@dilarion.xyz">support@dilarion.xyz</a>.</p></section>
    </article>}
  </main>
}

// ── Landing page ─────────────────────────────────────────────────────────────

const PRODUCTS = [
  { id: 'messaging', icon: 'chat', name: 'Messaging', line: 'End-to-end encrypted chats, groups and channels.' },
  { id: 'meetings', icon: 'video', name: 'Meetings', line: 'HD calls, meeting links and a shared calendar.' },
  { id: 'drive', icon: 'folder', name: 'Drive', line: 'Zero-access file storage with approval-gated downloads.' },
  { id: 'docs', icon: 'doc', name: 'Docs', line: 'Write together in real time, with every edit attributed.' },
]

const jumpTo = (id) => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth' })

function PhoneMock() {
  return <div className="phone">
    <div className="phone-top"><div className="phone-brand"><img src={logoUrl} alt=""/> Dilarion</div><span className="phone-pill"><Icon name="lock" size={11}/> Encrypted</span></div>
    <div className="phone-body">
      <h3>Board pack<br/>is ready to review.</h3>
      <div className="phone-thread">
        <div className="bubble in"><b>Finance</b>Draft is in Docs. Add your notes there.</div>
        <div className="bubble out">On it. Editing section 3 now.</div>
      </div>
    </div>
    <div className="phone-composer"><span>Write a message…</span><i><Icon name="send" size={14}/></i></div>
  </div>
}

/** A Dilarion Docs window with two collaborators typing at once. */
function DocMock({ compact = false }) {
  return <div className={`doc-mock${compact ? ' compact' : ''}`}>
    <div className="doc-bar">
      <span className="doc-dots"><i/><i/><i/></span>
      <span className="doc-title"><Icon name="doc" size={14}/> Q4 Strategy Brief</span>
      <span className="doc-people"><b className="p1">AO</b><b className="p2">KM</b><b className="p3">TN</b></span>
      <span className="doc-lock"><Icon name="lock" size={11}/> E2EE</span>
    </div>
    <div className="doc-page">
      <h4>Q4 Strategy Brief</h4>
      <p><span className="by-a">Revenue grew 18% this quarter, led by the new enterprise accounts.</span> <span className="by-b">We will expand the Lagos office in January</span><span className="caret c-b"><em>Kunle</em></span></p>
      <p className="line-l"/>
      <p><span className="by-c">Hiring plan: two engineers and one</span><span className="caret c-a"><em>Amaka</em></span> <span className="muted-line"/></p>
      <div className="doc-comment"><b className="p3">TN</b><span><strong>Tolu</strong>Can we add the budget table here?</span></div>
      {!compact && <><p className="line-m"/><p className="line-s"/></>}
    </div>
  </div>
}

function DriveMock() {
  const rows = [
    ['folder', 'Board meetings', 'Shared · 14 items', ''],
    ['doc', 'Q4 Strategy Brief', 'Edited 2 min ago by Kunle', 'Editing'],
    ['file', 'Vendor contract.pdf', 'Version 3 · Amaka', ''],
    ['file', 'Payroll — November.xlsx', 'Download needs approval', 'Locked'],
  ]
  return <div className="drive-mock">
    <div className="drive-head"><strong>Dilarion Drive</strong><span><Icon name="search" size={14}/> Search files</span></div>
    <div className="drive-tabs"><span className="on">My files</span><span>Shared</span><span>Organization</span><span>Recent</span></div>
    {rows.map(([icon, name, meta, tag]) => <div className="drive-row" key={name}>
      <span className={`drive-icon ${icon}`}><Icon name={icon} size={16}/></span>
      <span className="drive-name"><strong>{name}</strong><small>{meta}</small></span>
      {tag && <em className={tag.toLowerCase()}>{tag === 'Locked' ? <Icon name="lock" size={11}/> : <i/>}{tag}</em>}
    </div>)}
    <div className="drive-foot"><Icon name="lock" size={12}/> Encrypted on your device before upload</div>
  </div>
}

function MeetMock() {
  return <div className="meet-mock">
    <div className="meet-grid">{[['AO', 'Amaka'], ['KM', 'Kunle'], ['TN', 'Tolu'], ['FB', 'Funmi']].map(([ini, name], i) => <div key={ini} className={i === 1 ? 'speaking' : ''}><span>{ini}</span><small>{name}</small></div>)}</div>
    <div className="meet-bar"><span><Icon name="mic" size={15}/></span><span><Icon name="video" size={15}/></span><span className="end">Leave</span><small><Icon name="lock" size={11}/> Encrypted call</small></div>
  </div>
}

function ChatMock() {
  return <div className="chat-mock">
    <div className="chat-head"><span className="chat-avatar">#</span><span><strong>leadership</strong><small>8 members · end-to-end encrypted</small></span></div>
    <div className="chat-body">
      <div className="bubble in"><b>Amaka</b>Board meeting moved to 3pm.</div>
      <div className="bubble out">Noted. Sharing the brief from Drive.</div>
      <div className="chat-file"><Icon name="doc" size={16}/><span><strong>Q4 Strategy Brief</strong><small>Dilarion Docs · 3 editing</small></span></div>
      <div className="bubble in"><b>Kunle</b>Thanks, adding my section now.</div>
    </div>
  </div>
}

const SHOWCASE = [
  {
    id: 'messaging', kicker: 'Dilarion Messaging', title: 'Conversations only your team can read.', Visual: ChatMock,
    text: 'Chats, groups and channels encrypted on the sender’s device and opened only by the people in the conversation.',
    points: ['End-to-end encryption for every message and file', 'Company-wide announcements and broadcasts', 'Tasks and reports inside the conversation'],
  },
  {
    id: 'meetings', kicker: 'Dilarion Meetings', title: 'Meet in seconds. Privately.', Visual: MeetMock,
    text: 'HD voice and video calls, scheduled meetings and instant join links, with one calendar for the whole organization.',
    points: ['Encrypted calls and screen sharing', 'Meeting links for staff and invited guests', 'Shared calendar that syncs with Google Calendar'],
  },
  {
    id: 'drive', kicker: 'Dilarion Drive', title: 'Your files. Your keys. Nobody else’s.', Visual: DriveMock,
    text: 'Store, organize and share files with zero-access encryption. Files and file names are encrypted on your device before they reach our servers.',
    points: ['Share folders and files as viewer or editor', 'Every save kept as a version you can restore', 'Downloads leave only with an admin’s approval', 'Files shared in chat appear in Drive automatically'],
  },
  {
    id: 'docs', kicker: 'Dilarion Docs', title: 'Write together, in real time.', Visual: DocMock,
    text: 'Everyone edits the same document at once. See each person’s cursor, know who wrote what, and discuss changes right on the page.',
    points: ['Live cursors and presence for every collaborator', 'Author colours, track changes and full history', 'Comments and mentions on any line', 'Opens and saves Word documents'],
  },
]

const PILLARS = [
  ['lock', 'End-to-end encryption', 'Messages, files and documents are encrypted on your device. Only the people you share with hold the keys.'],
  ['key', 'Zero-access storage', 'Drive and Docs store only encrypted data. We cannot read your files, even if we wanted to.'],
  ['building', 'A private space per organization', 'Every organization is isolated. Your staff, files and calls are never visible to another company.'],
  ['shield', 'Approval before anything leaves', 'Downloads, exports and copies of sensitive files need approval from an admin you choose.'],
  ['eye', 'Full admin control', 'Decide who joins, who manages what and who can approve. Every sensitive action is logged.'],
  ['users', 'Verified accounts only', 'Organizations are reviewed before going live, and every staff account is activated with a private code.'],
]

const COMPARE = [
  ['End-to-end encrypted messages and calls', true, false],
  ['Zero-access encrypted files and documents', true, false],
  ['Real-time co-editing with author attribution', true, true],
  ['Downloads gated by admin approval', true, false],
  ['Isolated workspace for each organization', true, true],
  ['Your data never used for advertising or AI training', true, false],
]

const FAQ = [
  ['Can Dilarion read my files or messages?', 'No. Messages, Drive files and Docs are encrypted on your device with keys that only you and the people you share with hold. Our servers store encrypted data they cannot open.'],
  ['How does real-time editing work if documents are encrypted?', 'Each edit is encrypted on the device of the person typing, then relayed to the other editors, who decrypt it locally. The server passes edits along without being able to read them.'],
  ['Can several people edit a document at the same time?', 'Yes. Everyone sees each other’s cursors live, every change is attributed to its author, and comments sit right next to the text they discuss.'],
  ['Can staff download files from Drive?', 'Your organization decides. Sensitive files can require an admin’s approval before a copy leaves Dilarion, and approvals are tied to the exact version that was approved.'],
  ['Does it work with Word documents?', 'Yes. Upload a .docx and it opens in Dilarion Docs for editing, with its earlier versions kept in Drive.'],
  ['Which devices are supported?', 'Windows, macOS, Android and any modern web browser. Your workspace stays in sync across all of them.'],
  ['How do we get started?', 'Request a workspace for your organization. Once it is approved, invite your staff one by one or from a spreadsheet, and they can start the same day.'],
]

function Home({ navigate }) {
  useReveal()
  // Plain anchors (/#drive) land here: scroll once the sections exist.
  useEffect(() => { const id = location.hash.slice(1); if (id && !id.startsWith('/')) setTimeout(() => jumpTo(id), 120) }, [])
  const latest = useLatestDownloads()
  return <main className="landing">
    <section className="hero-shell">
      <div className="hero-frame">
        <div className="hero-card">
          <WireArt variant="hero"/>
          <div className="hero-grain"/>
          <div className="hero-copy">
            <span className="mono hero-tag">Messaging · Meetings · Drive · Docs</span>
            <RevealTitle className="hero-title" lines={['Work Together.', 'Keep It', 'Private.']}/>
            <p className="hero-sub">Dilarion is the encrypted workspace for organizations. Message, meet, store files and write documents together, while only your people hold the keys.</p>
            <div className="hero-actions">
              <button className="button primary" onClick={() => navigate('request')}>Request your workspace <Icon name="arrow" size={18}/></button>
              <a className="button glass" href={WEB_APP_URL}><Icon name="globe" size={17}/> Open web app</a>
            </div>
            <ul className="hero-proof">
              <li><Icon name="check" size={14}/> End-to-end encrypted</li>
              <li><Icon name="check" size={14}/> Zero-access Drive and Docs</li>
              <li><Icon name="check" size={14}/> Live co-editing</li>
            </ul>
          </div>
          <div className="hero-visual">
            <DocMock compact/>
            <div className="hero-visual-phone"><PhoneMock/></div>
          </div>
        </div>
      </div>
    </section>

    <section className="web-access">
      <a className="web-access-card" href={WEB_APP_URL}>
        <span className="web-access-icon"><Icon name="globe" size={22}/></span>
        <span className="web-access-text"><strong>Already on Dilarion? Sign in on the web.</strong><small>No download needed. Open your workspace in any browser.</small></span>
        <span className="web-access-url">web-dilarion.eibstratoc.com</span>
        <span className="button primary">Open web app <Icon name="arrow" size={17}/></span>
      </a>
    </section>

    <section className="trust-strip" aria-label="Dilarion at a glance">
      {[['lock', 'End-to-end encrypted'], ['key', 'Zero-access storage'], ['building', 'Isolated per organization'], ['globe', 'Windows · macOS · Android · Web']].map(([icon, t]) => <div key={t}><Icon name={icon} size={18}/><span>{t}</span></div>)}
    </section>

    <section className="section" id="products">
      <div className="section-head reveal"><span className="mono">The Dilarion suite</span><h2>One private workspace.<br/><em>Four apps that work as one.</em></h2><p>Everything your organization needs to talk, meet and get work done, protected by the same encryption and managed from one admin portal.</p></div>
      <div className="suite-grid">{PRODUCTS.map((p, i) => <button key={p.id} className="suite-card reveal" style={{ '--i': i }} onClick={() => jumpTo(p.id)}>
        <span className="suite-icon"><Icon name={p.icon} size={24}/></span>
        <span className="suite-name">Dilarion {p.name}</span>
        <span className="suite-line">{p.line}</span>
        <span className="suite-more">Learn more <Icon name="arrow" size={15}/></span>
      </button>)}</div>
    </section>

    {SHOWCASE.map(({ id, kicker, title, text, points, Visual }, i) => <section key={id} className={`section showcase${i % 2 ? ' flip' : ''}`} id={id}>
      <div className="showcase-copy reveal">
        <span className="kicker">{kicker}</span>
        <h2>{title}</h2>
        <p>{text}</p>
        <ul>{points.map(pt => <li key={pt}><span><Icon name="check" size={14}/></span>{pt}</li>)}</ul>
      </div>
      <div className="showcase-visual reveal" style={{ '--i': 1 }}><Visual/></div>
    </section>)}

    <section className="section collab" id="collaboration">
      <div className="section-head center reveal"><span className="mono">Drive + Docs</span><h2>Collaboration without<br/><em>giving up privacy.</em></h2><p>Most tools make you choose between working together and keeping work private. Dilarion Drive and Docs do both.</p></div>
      <div className="collab-grid">{[
        ['cursor', 'Live cursors and presence', 'See who is in the document and where they are typing, as it happens.'],
        ['users', 'Know who wrote what', 'Each collaborator has a colour. Turn on author view to see every contribution at a glance.'],
        ['chat', 'Comments and mentions', 'Discuss a sentence where it sits. Mention a colleague and they are notified in Dilarion.'],
        ['history', 'Full version history', 'Every save is kept. Compare versions and restore any of them in one click.'],
        ['folder', 'Organized in Drive', 'Documents live in folders with viewer and editor sharing, alongside every other file.'],
        ['lock', 'Encrypted edit by edit', 'Every keystroke is encrypted before it leaves the device. The server relays edits it cannot read.'],
      ].map(([icon, t, d], i) => <article key={t} className="collab-card reveal" style={{ '--i': i }}><span><Icon name={icon} size={20}/></span><h3>{t}</h3><p>{d}</p></article>)}</div>
    </section>

    <section className="section security" id="security">
      <div className="section-head reveal"><span className="mono">Security</span><h2>Private by default.<br/><em>Built on encryption.</em></h2><p>Privacy is not a setting in Dilarion. It is how the product is built, from the first message to the last file.</p></div>
      <div className="pillars">{PILLARS.map(([icon, t, d], i) => <article key={t} className="pillar reveal" style={{ '--i': i }}><span><Icon name={icon} size={20}/></span><h3>{t}</h3><p>{d}</p></article>)}</div>
      <div className="encrypt-flow reveal">
        <div className="flow-head"><span className="kicker">How encryption works</span><h3>Your data is locked before it leaves your device.</h3></div>
        <ol>
          <li><span className="flow-icon"><Icon name="doc" size={20}/></span><strong>You write or upload</strong><small>A message, a file or an edit to a document.</small></li>
          <li><span className="flow-icon"><Icon name="lock" size={20}/></span><strong>Encrypted on your device</strong><small>Locked with keys that only you and your collaborators hold.</small></li>
          <li><span className="flow-icon"><Icon name="server" size={20}/></span><strong>Stored as ciphertext</strong><small>Dilarion’s servers keep and relay data they cannot read.</small></li>
          <li><span className="flow-icon"><Icon name="users" size={20}/></span><strong>Opened by your team</strong><small>Only the people you share with can decrypt it.</small></li>
        </ol>
      </div>
    </section>

    <section className="section" id="organizations">
      <div className="org-card reveal">
        <div className="org-copy">
          <span className="mono">For organizations</span>
          <h2>Run your whole company<br/><em>from one portal.</em></h2>
          <p>Add staff in bulk, set roles and privileges, send official broadcasts and choose who approves sensitive actions. Everything stays inside your organization.</p>
          <div className="hero-actions center-left"><button className="button primary" onClick={() => navigate('request')}>Request your workspace <Icon name="arrow" size={18}/></button><button className="button glass" onClick={() => navigate('login')}>Admin portal</button></div>
        </div>
        <div className="steps compact">{[
          ['01', 'building', 'Tell us about your team', 'A short form with your organization’s details. About two minutes.'],
          ['02', 'shield', 'Get approved', 'We verify your organization and set up its private workspace.'],
          ['03', 'users', 'Bring everyone in', 'Invite staff one by one or from a spreadsheet. They start the same day.'],
        ].map(([n, icon, t, d], i) => <article className="step reveal" key={n} style={{ '--i': i }}><span className="step-num">{n}</span><div className="step-icon"><Icon name={icon} size={20}/></div><h3>{t}</h3><p>{d}</p></article>)}</div>
      </div>
    </section>

    <section className="section" id="compare">
      <div className="section-head reveal"><span className="mono">Why Dilarion</span><h2>Built differently<br/><em>from the ground up.</em></h2></div>
      <div className="compare reveal" role="table" aria-label="Dilarion compared with a typical cloud workspace">
        <div className="compare-row head" role="row"><span role="columnheader">Feature</span><span role="columnheader"><img src={logoUrl} alt=""/> Dilarion</span><span role="columnheader">Typical cloud workspace</span></div>
        {COMPARE.map(([t, us, them]) => <div className="compare-row" role="row" key={t}><span role="cell">{t}</span><span role="cell" className="yes"><Icon name="check" size={16}/></span><span role="cell" className={them ? 'yes dim' : 'no'}>{them ? <Icon name="check" size={16}/> : <Icon name="close" size={14}/>}</span></div>)}
      </div>
    </section>

    <section className="section" id="download">
      <div className="section-head reveal"><span className="mono">Get the app</span><h2>Work from anywhere.</h2><p>Download Dilarion for your computer and phone, or open it instantly in your browser.</p></div>
      <div className="downloads">
        <a className="download-card reveal" href={latest.windows?.url || downloadUrl('dilarion-windows.msi')} download><Icon name="download"/><strong>Windows</strong><small>.msi installer{latest.windows ? ` · v${latest.windows.version}` : ''}</small></a>
        <a className="download-card reveal" href={latest.mac?.url || downloadUrl('dilarion-mac.dmg')} download><Icon name="download"/><strong>macOS</strong><small>.dmg disk image{latest.mac ? ` · v${latest.mac.version}` : ''}</small></a>
        <a className="download-card reveal" href={latest.android?.url || downloadUrl('dilarion.apk')} download><Icon name="download"/><strong>Android</strong><small>.apk package{latest.android ? ` · v${latest.android.version}` : ''}</small></a>
        <a className="download-card web reveal" href={WEB_APP_URL}><Icon name="globe"/><strong>Web app</strong><small>Sign in from a browser</small></a>
      </div>
    </section>

    <section className="section" id="faq">
      <div className="section-head reveal"><span className="mono">FAQ</span><h2>Questions, answered.</h2></div>
      <div className="faq">{FAQ.map(([q, a]) => <details key={q} className="reveal"><summary>{q}<span><Icon name="plus" size={16}/></span></summary><p>{a}</p></details>)}</div>
    </section>

    <section className="section final">
      <div className="final-card reveal">
        <div className="final-glow"/>
        <h2>Give your team a private<br/>place to work together.</h2>
        <p>Messaging, meetings, Drive and Docs in one encrypted workspace. Set up your organization today.</p>
        <div className="hero-actions center"><button className="button primary" onClick={() => navigate('request')}>Request your workspace <Icon name="arrow" size={18}/></button><a className="button glass" href={WEB_APP_URL}><Icon name="globe" size={17}/> Open web app</a></div>
      </div>
    </section>
  </main>
}

const Field = ({ label, hint, ...props }) => <label className="field"><span>{label}</span><input {...props}/>{hint && <small>{hint}</small>}</label>

function RequestPage({ navigate }) {
  const [form,setForm] = useState({organization_name:'',contact_name:'',contact_email:'',contact_phone:'',username:'',password:'',confirm:''})
  const [state,setState] = useState({loading:false,error:'',success:false,id:null})
  const update = (key) => (e) => setForm({...form,[key]:e.target.value})
  const submit = async (e) => { e.preventDefault(); if(form.password!==form.confirm)return setState({...state,error:'Passwords do not match.'}); setState({loading:true,error:'',success:false,id:null}); try{const data=await submitOrganization({organization_name:form.organization_name,contact_name:form.contact_name,contact_email:form.contact_email,contact_phone:form.contact_phone,username:form.username,password:form.password});setState({loading:false,error:'',success:true,id:data.request_id})}catch(error){setState({loading:false,error:error.message,success:false,id:null})} }
  if(state.success)return <main className="form-page"><div className="success-card"><div className="success-icon"><Icon name="check" size={30}/></div><span className="kicker">REQUEST RECEIVED</span><h1>Your organization is in review.</h1><p>A platform administrator will review your request before the organization portal becomes available.</p><div className="reference">Request reference <strong>#{state.id}</strong></div><button className="button primary" onClick={()=>navigate('home')}>Return to overview</button></div></main>
  return <main className="form-page"><div className="form-intro"><WireArt variant="side"/><span className="kicker">ORGANIZATION ACCESS</span><h1>Request your<br/>Dilarion workspace.</h1><p>Create the credentials your organization will use to open its staff portal after approval.</p><div className="info-card"><Icon name="users"/><div><strong>View and invite your staff</strong><p>Your portal shows your staff list and lets you invite new staff. Editing or suspending accounts is handled by Dilarion administrators.</p></div></div></div><form className="request-form" onSubmit={submit}><div className="form-head"><span>01</span><div><h2>Organization details</h2><p>Tell us who is requesting access.</p></div></div><Field label="Organization name" value={form.organization_name} onChange={update('organization_name')} placeholder="e.g. Northstar Group" required/><div className="field-row"><Field label="Contact person" value={form.contact_name} onChange={update('contact_name')} placeholder="Full name" required/><Field label="Phone number" value={form.contact_phone} onChange={update('contact_phone')} placeholder="+234…" required/></div><Field label="Work email" type="email" value={form.contact_email} onChange={update('contact_email')} placeholder="name@organization.com" required/><div className="form-divider"/><div className="form-head"><span>02</span><div><h2>Portal credentials</h2><p>Use these to sign in after approval.</p></div></div><Field label="Organization username" value={form.username} onChange={update('username')} placeholder="northstar-portal" minLength="3" required hint="This identifies your organization account."/><div className="field-row"><Field label="Password" type="password" value={form.password} onChange={update('password')} placeholder="Minimum 8 characters" minLength="8" required/><Field label="Confirm password" type="password" value={form.confirm} onChange={update('confirm')} placeholder="Repeat password" minLength="8" required/></div>{state.error&&<div className="form-error">{state.error}</div>}<button className="button primary submit" disabled={state.loading}>{state.loading?'Submitting request…':'Submit for approval'} <Icon name="arrow"/></button><p className="form-foot">By submitting, you confirm that you are authorized to request access for this organization.</p></form></main>
}

function LoginPage({ navigate,onLogin }) {
  const [form,setForm]=useState({username:'',password:''}); const [state,setState]=useState({loading:false,error:''})
  const submit=async(e)=>{e.preventDefault();setState({loading:true,error:''});try{const data=await loginOrganization(form);onLogin(data.token);navigate('dashboard')}catch(error){setState({loading:false,error:error.message})}}
  return <main className="login-page"><div className="login-aside"><WireArt variant="side"/><div className="login-quote"><Icon name="shield" size={34}/><blockquote>“A clear view of your people, inside a workspace built around organizational privacy.”</blockquote><p>Dilarion organization portal</p></div></div><div className="login-panel"><div className="login-box"><span className="kicker">ORGANIZATION PORTAL</span><h1>Welcome back.</h1><p>Sign in with the credentials submitted in your approved request.</p><form onSubmit={submit}><Field label="Username or email" value={form.username} onChange={(e)=>setForm({...form,username:e.target.value})} placeholder="northstar-portal or name@organization.com" autoComplete="username" required/><Field label="Password" type="password" value={form.password} onChange={(e)=>setForm({...form,password:e.target.value})} placeholder="Your password" required/>{state.error&&<div className="form-error">{state.error}</div>}<button className="button primary submit" disabled={state.loading}>{state.loading?'Signing in…':'Open organization portal'} <Icon name="arrow"/></button></form><button className="text-button" onClick={()=>navigate('forgot')}>Forgot your password?</button><button className="text-button" onClick={()=>navigate('request')}>Don’t have an account? Request access</button><a className="staff-link" href={WEB_APP_URL}><Icon name="users" size={16}/><span><strong>Are you a staff member?</strong><small>Sign in to the Dilarion web app instead</small></span><Icon name="arrow" size={16}/></a></div></div></main>
}

const EMPTY_INVITE={full_name:'',email:'',phone_number:'',department:''}

function InviteModal({ token,onClose,onInvited }) {
  const [rows,setRows]=useState([{...EMPTY_INVITE}]); const [state,setState]=useState({loading:false,error:''})
  const update=(i,key)=>(e)=>setRows(r=>r.map((row,j)=>j===i?{...row,[key]:e.target.value}:row))
  const importSheet=async(e)=>{const file=e.target.files?.[0];e.target.value='';if(!file)return;try{const parsed=await parseStaffSheet(file);if(!parsed.length){setState({loading:false,error:'No staff rows found. Use the template headers: Full name, Email, Phone number, Department.'});return}setRows(parsed.map(p=>({full_name:p.full_name,email:p.email,phone_number:p.phone_number,department:p.department})));setState({loading:false,error:''})}catch{setState({loading:false,error:'Could not read that file. Upload an .xlsx, .xls or .csv.'})}}
  const submit=async(e)=>{e.preventDefault();setState({loading:true,error:''});try{const result=await inviteOrganizationStaff(token,rows.map(r=>({full_name:r.full_name.trim(),email:r.email.trim(),phone_number:r.phone_number.trim(),department:r.department.trim()})));onInvited(result.invited_user_count)}catch(error){setState({loading:false,error:error.message})}}
  return <div className="modal-backdrop" onClick={(e)=>{if(e.target===e.currentTarget)onClose()}}><form className="modal" onSubmit={submit}>
    <div className="modal-head"><div><span className="kicker">INVITE STAFF</span><h2>Add people to your organization</h2><p>Each person receives a private activation code by email and SMS to set up the Dilarion app.</p></div><button type="button" className="icon-button" onClick={onClose} aria-label="Close"><Icon name="close"/></button></div>
    <div className="invite-import"><div><strong>Bulk import from a spreadsheet</strong><p>Excel or CSV with columns: Full name, Email, Phone number, Department.</p></div><div className="invite-import-actions"><button type="button" className="button ghost" onClick={downloadStaffTemplate}>Template</button><label className="button primary file-label">Upload sheet<input type="file" accept=".xlsx,.xls,.csv" onChange={importSheet} hidden/></label></div></div>
    <div className="invite-rows">{rows.map((row,i)=><div className="invite-row" key={i}>
      <div className="invite-row-head"><strong>Person {i+1}</strong>{rows.length>1&&<button type="button" className="text-button inline" onClick={()=>setRows(r=>r.filter((_,j)=>j!==i))}>Remove</button>}</div>
      <div className="field-row"><Field label="Full name" value={row.full_name} onChange={update(i,'full_name')} placeholder="Full name" minLength="2" required/><Field label="Department" value={row.department} onChange={update(i,'department')} placeholder="e.g. Finance" required/></div>
      <div className="field-row"><Field label="Work email" type="email" value={row.email} onChange={update(i,'email')} placeholder="name@organization.com" required/><Field label="Phone number" value={row.phone_number} onChange={update(i,'phone_number')} placeholder="+234…" minLength="10" required/></div>
    </div>)}</div>
    <button type="button" className="text-button inline add-row" onClick={()=>setRows(r=>[...r,{...EMPTY_INVITE}])}><Icon name="plus" size={15}/> Add another person</button>
    {state.error&&<div className="form-error">{state.error}</div>}
    <div className="modal-actions"><button type="button" className="button ghost" onClick={onClose}>Cancel</button><button className="button primary" disabled={state.loading}>{state.loading?'Sending invitations…':`Send ${rows.length>1?`${rows.length} invitations`:'invitation'}`} <Icon name="send" size={16}/></button></div>
  </form></div>
}

function inviteLabel(user){
  if(user.invitation_status==='pending')return {text:'Invitation sent',cls:'pending'}
  if(user.invitation_status==='accepted'&&!user.onboarding_complete)return {text:'Setting up',cls:'pending'}
  return user.is_active?{text:'Active',cls:'active'}:{text:'Inactive',cls:'inactive'}
}

const PRIVILEGE_META = {
  broadcast: { label: 'Broadcast', desc: 'Send official company-wide messages to all staff' },
  assign_tasks: { label: 'Assign tasks', desc: 'Create and assign tasks to any staff member' },
  call_control: { label: 'Call control', desc: 'Mute or unmute people in meetings' },
  manage_staff: { label: 'Manage staff', desc: 'Grant privileges, invite and reset staff logins' },
  manage_groups: { label: 'Manage groups', desc: 'Create and manage any group' },
  approve_deletions: { label: 'Approve deletions', desc: 'Review and approve staff account-deletion requests' },
}

function DeletionRequestsView({ token }){
  const [data,setData]=useState({requests:[],loading:true,error:''}); const [busy,setBusy]=useState(null); const [notice,setNotice]=useState('')
  const load=()=>getOrgDeletionRequests(token).then(d=>setData({requests:d.requests||[],loading:false,error:''})).catch(e=>setData({requests:[],loading:false,error:e.message}))
  useEffect(()=>{load()},[token])
  const approve=async(r)=>{const name=r.full_name||r.username;if(!window.confirm(`Approve and permanently delete ${name}'s account? This cannot be undone.`))return;setBusy(r.id);setNotice('');try{await approveOrgDeletion(token,r.id);setNotice(`${name}'s account was deleted.`);load()}catch(e){setNotice(e.message)}finally{setBusy(null)}}
  const deny=async(r)=>{const reason=window.prompt(`Deny ${r.full_name||r.username}'s deletion request? Optional reason:`,'');if(reason===null)return;setBusy(r.id);setNotice('');try{await denyOrgDeletion(token,r.id,reason||undefined);setNotice('Request denied.');load()}catch(e){setNotice(e.message)}finally{setBusy(null)}}
  if(data.loading)return <div className="loader-inline"><div className="loader"/><p>Loading requests…</p></div>
  if(data.error)return <div className="form-error">{data.error}</div>
  const pending=data.requests.filter(r=>r.status==='pending')
  return <div className="roster-card"><div className="roster-tools"><div><h2>Account deletion requests</h2><span>{pending.length} pending</span></div></div>
    {notice&&<div className="notice-bar">{notice}<button className="icon-button" onClick={()=>setNotice('')} aria-label="Dismiss"><Icon name="close" size={14}/></button></div>}
    <div className="table-wrap"><table><thead><tr><th>Staff member</th><th>Reason</th><th>Requested</th><th>Status</th><th/></tr></thead><tbody>{data.requests.map(r=><tr key={r.id}><td><div className="person"><span>{(r.full_name||r.username).split(' ').map(x=>x[0]).join('').slice(0,2).toUpperCase()}</span><div><strong>{r.full_name||r.username}</strong><small>@{r.username}</small></div></div></td><td>{r.reason||'—'}</td><td><small>{r.requested_at?new Date(r.requested_at).toLocaleString():'—'}</small></td><td><span className={`status ${r.status==='pending'?'pending':r.status==='approved'?'inactive':'active'}`}>{r.status}</span></td><td className="row-action">{r.status==='pending'&&<><button className="button primary small" disabled={busy===r.id} onClick={()=>approve(r)}>{busy===r.id?'…':'Approve'}</button> <button className="text-button inline" disabled={busy===r.id} onClick={()=>deny(r)}>Deny</button></>}</td></tr>)}</tbody></table>
      {data.requests.length===0&&<div className="empty-state"><Icon name="lock" size={34}/><h3>No requests</h3><p>Staff account-deletion requests will appear here for your approval.</p></div>}</div>
    <p className="readonly-note"><Icon name="lock" size={15}/> Approving permanently deletes the staff member's account and all their data. Admins and your organization account can never be deleted here.</p></div>
}

function ResetRequestsView({ token }){
  const [data,setData]=useState({requests:[],loading:true,error:''}); const [busy,setBusy]=useState(null); const [notice,setNotice]=useState('')
  const load=()=>getOrgResetRequests(token).then(d=>setData({requests:d.requests||[],loading:false,error:''})).catch(e=>setData({requests:[],loading:false,error:e.message}))
  useEffect(()=>{load()},[token])
  const approve=async(r)=>{const name=r.full_name||r.username;if(!window.confirm(`Approve ${name}'s request? A new recovery code will be emailed to ${r.email||'them'}. Only approve if you're sure it's them.`))return;setBusy(r.id);setNotice('');try{await approveOrgReset(token,r.id);setNotice(`Approved. ${name} has been emailed a new recovery code.`);load()}catch(e){setNotice(e.message)}finally{setBusy(null)}}
  const deny=async(r)=>{const reason=window.prompt(`Deny ${r.full_name||r.username}'s request? Optional note (emailed to them):`,'');if(reason===null)return;setBusy(r.id);setNotice('');try{await denyOrgReset(token,r.id,reason||undefined);setNotice('Request denied.');load()}catch(e){setNotice(e.message)}finally{setBusy(null)}}
  if(data.loading)return <div className="loader-inline"><div className="loader"/><p>Loading requests…</p></div>
  if(data.error)return <div className="form-error">{data.error}</div>
  const pending=data.requests.filter(r=>r.status==='pending')
  return <div className="roster-card"><div className="roster-tools"><div><h2>Access reset requests</h2><span>{pending.length} pending</span></div></div>
    {notice&&<div className="notice-bar">{notice}<button className="icon-button" onClick={()=>setNotice('')} aria-label="Dismiss"><Icon name="close" size={14}/></button></div>}
    <div className="table-wrap"><table><thead><tr><th>Staff member</th><th>Reason</th><th>Requested</th><th>Status</th><th/></tr></thead><tbody>{data.requests.map(r=><tr key={r.id}><td><div className="person"><span>{(r.full_name||r.username).split(' ').map(x=>x[0]).join('').slice(0,2).toUpperCase()}</span><div><strong>{r.full_name||r.username}</strong><small>@{r.username}{r.email?` · ${r.email}`:''}</small></div></div></td><td>{r.reason||'—'}{r.email_verified?<small className="verified-note"> · Email verified</small>:<small className="verified-note"> · Email not verified</small>}</td><td><small>{r.requested_at?new Date(r.requested_at).toLocaleString():'—'}</small></td><td><span className={`status ${r.status==='pending'?'pending':r.status==='approved'?'active':'inactive'}`}>{r.status}</span></td><td className="row-action">{r.status==='pending'&&<><button className="button primary small" disabled={busy===r.id} onClick={()=>approve(r)}>{busy===r.id?'…':'Approve'}</button> <button className="text-button inline" disabled={busy===r.id} onClick={()=>deny(r)}>Deny</button></>}</td></tr>)}</tbody></table>
      {data.requests.length===0&&<div className="empty-state"><Icon name="key" size={34}/><h3>No requests</h3><p>When staff lose their recovery code and ask for a new one, their requests appear here.</p></div>}</div>
    <p className="readonly-note"><Icon name="lock" size={15}/> Approving emails the staff member a new recovery code. You never see it. They use it to set a new access token, and their old code stops working.</p></div>
}

const PERMISSION_SECTIONS = { messaging:'Messaging', groups_channels:'Groups & channels', meetings:'Meetings', whiteboard:'Whiteboard', ai:'Dilarion AI', people:'People', admin:'Administration' }
const GROUP_SETTING_LABELS = { create_channels:'Create channels', edit_channels:'Edit channels', delete_channels:'Delete channels', add_members:'Add members', edit_messages:'Edit messages', delete_messages:'Delete messages', mention_everyone:'@everyone', share_files:'Share files', start_meetings:'Start meetings', edit_whiteboard:'Edit whiteboards', use_ai:'Use AI' }
const groupSettingLabel=(key)=>GROUP_SETTING_LABELS[key.replace(/^(members|guests)_can_/,'')]||key

function RolesView({ token }){
  const [data,setData]=useState({catalog:null,roles:[],members:[],groups:[],loading:true,error:''})
  const [roleId,setRoleId]=useState(null); const [draft,setDraft]=useState(new Set()); const [tab,setTab]=useState('roles')
  const [query,setQuery]=useState(''); const [busy,setBusy]=useState(''); const [notice,setNotice]=useState('')
  const load=()=>Promise.all([getPermissionCatalog(token),getOrgRoles(token),getMemberRoles(token),getGroupPolicies(token)]).then(([catalog,r,m,g])=>{setData({catalog,roles:r.roles,members:m.members,groups:g.groups,loading:false,error:''});setRoleId(id=>r.roles.some(x=>x.id===id)?id:r.roles.find(x=>x.is_default)?.id??r.roles[0]?.id??null)}).catch(e=>setData(d=>({...d,loading:false,error:e.message})))
  useEffect(()=>{load()},[token])
  const role=data.roles.find(r=>r.id===roleId)
  useEffect(()=>{setDraft(new Set(role?.permissions||[]))},[role?.id,role?.permissions?.join(',')])
  const act=async(key,fn,ok)=>{setBusy(key);setNotice('');try{await fn();if(ok)setNotice(ok);await load()}catch(e){setNotice(e.message)}finally{setBusy('')}}
  const toggle=(p)=>setDraft(d=>{const n=new Set(d);n.has(p)?n.delete(p):n.add(p);return n})
  const newRole=()=>{const name=window.prompt('Name for the new role (e.g. Team lead). It starts with Member permissions.');if(name?.trim())act('new',async()=>{const r=await createOrgRole(token,{name:name.trim(),permissions:[],base_role:'member'});setRoleId(r.id)},`${name.trim()} created.`)}
  const renameRole=()=>{const name=window.prompt('Rename role',role.name);if(name?.trim())act('rename',()=>updateOrgRole(token,role.id,{name:name.trim()}),'Role renamed.')}
  const removeRole=()=>{if(window.confirm(`Delete the ${role.name} role? Its members move to the default role.`))act('delete',()=>deleteOrgRole(token,role.id),`${role.name} deleted.`)}
  const flipGroup=(g,key)=>act(`g${g.id}${key}`,()=>setGroupPolicy(token,g.id,{[key]:!g.settings[key]}))
  if(data.loading)return <div className="loader-inline"><div className="loader"/><p>Loading roles…</p></div>
  if(data.error)return <div className="form-error">{data.error}</div>
  const dirty=role&&[...draft].sort().join(',')!==[...role.permissions].sort().join(',')
  const members=data.members.filter(m=>`${m.full_name||''} ${m.username} ${m.role_name||''}`.toLowerCase().includes(query.toLowerCase()))
  const groups=data.groups.filter(g=>g.name.toLowerCase().includes(query.toLowerCase()))
  const settingKeys=(kind)=>Object.keys(data.catalog.group_settings[kind])
  return <>
    <div className="segmented">{[['roles','Roles'],['members','Members'],['groups','Group settings']].map(([k,l])=><button key={k} className={tab===k?'active':''} onClick={()=>{setTab(k);setQuery('')}}>{l}</button>)}</div>
    {notice&&<div className="notice-bar">{notice}<button className="icon-button" onClick={()=>setNotice('')} aria-label="Dismiss"><Icon name="close" size={14}/></button></div>}
    {tab==='roles'&&<div className="roster-card"><div className="roster-tools"><div><h2>Roles</h2><span>Everyone gets the default role until you assign another</span></div><button className="button primary small" disabled={busy==='new'} onClick={newRole}><Icon name="plus" size={15}/> New role</button></div>
      <div className="role-chips">{data.roles.map(r=><button key={r.id} className={r.id===roleId?'active':''} onClick={()=>setRoleId(r.id)}>{r.name}{r.is_default&&<em>Default</em>}<small>{r.member_count??0}</small></button>)}</div>
      {role&&<><div className="perm-sections">{Object.entries(data.catalog.permissions).map(([sec,perms])=><div className="perm-section" key={sec}><h3>{PERMISSION_SECTIONS[sec]||sec}</h3><div className="priv-grid">{Object.entries(perms).map(([p,label])=><label key={p} className="priv-check"><input type="checkbox" checked={draft.has(p)} disabled={role.key==='owner'} onChange={()=>toggle(p)}/><span>{label}</span></label>)}</div></div>)}</div>
        <div className="role-actions"><button className="button primary small" disabled={!dirty||busy==='save'} onClick={()=>act('save',()=>updateOrgRole(token,role.id,{permissions:[...draft]}),`${role.name} saved.`)}>{busy==='save'?'Saving…':dirty?'Save changes':'Saved'}</button>{!role.is_default&&!['owner','admin'].includes(role.key)&&<button className="text-button inline" onClick={()=>act('default',()=>updateOrgRole(token,role.id,{make_default:true}),`${role.name} is now the default role.`)}>Make default</button>}{!role.is_builtin&&<button className="text-button inline" onClick={renameRole}>Rename</button>}{!role.is_builtin&&<button className="text-button inline" onClick={removeRole}>Delete role</button>}</div></>}
      <p className="readonly-note"><Icon name="lock" size={15}/> The Owner role always holds every permission. Your organization account is always an owner.</p></div>}
    {tab==='members'&&<div className="roster-card"><div className="roster-tools"><div><h2>Members</h2><span>{members.length} {members.length===1?'person':'people'}</span></div><label className="search"><Icon name="search"/><input value={query} onChange={e=>setQuery(e.target.value)} placeholder="Search staff"/></label></div>
      <div className="table-wrap"><table><thead><tr><th>Staff member</th><th>Role</th></tr></thead><tbody>{members.map(m=><tr key={m.user_id}><td><div className="person"><span>{(m.full_name||m.username).split(' ').map(x=>x[0]).join('').slice(0,2).toUpperCase()}</span><div><strong>{m.full_name||m.username}</strong><small>@{m.username}</small></div></div></td><td className="row-action"><select className="role-select" value={m.role_id??''} disabled={busy===`m${m.user_id}`} onChange={e=>act(`m${m.user_id}`,()=>assignMemberRole(token,m.user_id,Number(e.target.value)),`@${m.username} is now ${data.roles.find(r=>r.id===Number(e.target.value))?.name}.`)}>{data.roles.map(r=><option key={r.id} value={r.id}>{r.name}</option>)}</select></td></tr>)}</tbody></table>
        {members.length===0&&<div className="empty-state"><Icon name="users" size={34}/><h3>{query?'No matching staff':'No staff yet'}</h3><p>{query?'Try a different search term.':'Invite staff from the directory first.'}</p></div>}</div></div>}
    {tab==='groups'&&<div className="roster-card"><div className="roster-tools"><div><h2>Group settings</h2><span>Limit what members and guests can do in each group. Group owners and admins are never limited.</span></div><label className="search"><Icon name="search"/><input value={query} onChange={e=>setQuery(e.target.value)} placeholder="Search groups"/></label></div>
      <div className="table-wrap"><table><thead><tr><th>Group</th><th>Members can</th><th>Guests can</th></tr></thead><tbody>{groups.map(g=><tr key={g.id}><td><div className="person"><span>{g.kind==='channel'?'#':g.name.slice(0,2).toUpperCase()}</span><div><strong>{g.name}</strong><small>{g.member_count} {g.member_count===1?'member':'members'}{g.kind==='channel'?' · channel':''}</small></div></div></td>
        {['member','guest'].map(kind=><td key={kind}><div className="priv-grid">{settingKeys(kind).map(k=><label key={k} className="priv-check"><input type="checkbox" checked={!!g.settings[k]} disabled={busy===`g${g.id}${k}`} onChange={()=>flipGroup(g,k)}/><span>{groupSettingLabel(k)}</span></label>)}</div></td>)}</tr>)}</tbody></table>
        {groups.length===0&&<div className="empty-state"><Icon name="users" size={34}/><h3>{query?'No matching groups':'No groups yet'}</h3><p>{query?'Try a different search term.':'Groups and channels your staff create will appear here.'}</p></div>}</div></div>}
  </>
}

function TeamAdminView({ token }){
  const [data,setData]=useState({staff:[],available:[],loading:true,error:''})
  const [draft,setDraft]=useState({}) // username -> Set-like object of privileges
  const [query,setQuery]=useState(''); const [saving,setSaving]=useState(null); const [notice,setNotice]=useState('')
  const load=()=>getOrgStaffPrivileges(token).then(d=>{setData({staff:d.staff,available:d.available_privileges,loading:false,error:''});const dr={};d.staff.forEach(s=>{dr[s.username]=new Set(s.org_privileges||[])});setDraft(dr)}).catch(e=>setData({staff:[],available:[],loading:false,error:e.message}))
  useEffect(()=>{load()},[token])
  const toggle=(username,priv)=>setDraft(d=>{const next={...d};const set=new Set(next[username]||[]);set.has(priv)?set.delete(priv):set.add(priv);next[username]=set;return next})
  const save=async(username)=>{setSaving(username);setNotice('');try{await setStaffPrivileges(token,username,[...(draft[username]||[])]);setNotice(`Saved privileges for @${username}.`);load()}catch(e){setNotice(e.message)}finally{setSaving(null)}}
  if(data.loading)return <div className="loader-inline"><div className="loader"/><p>Loading your team…</p></div>
  if(data.error)return <div className="form-error">{data.error}</div>
  const filtered=data.staff.filter(s=>`${s.full_name} ${s.username} ${s.department}`.toLowerCase().includes(query.toLowerCase()))
  return <div className="roster-card"><div className="roster-tools"><div><h2>Team admins</h2><span>Grant company-wide powers to chosen staff</span></div><label className="search"><Icon name="search"/><input value={query} onChange={e=>setQuery(e.target.value)} placeholder="Search staff"/></label></div>
    {notice&&<div className="notice-bar">{notice}<button className="icon-button" onClick={()=>setNotice('')} aria-label="Dismiss"><Icon name="close" size={14}/></button></div>}
    <div className="table-wrap"><table><thead><tr><th>Staff member</th><th>Privileges</th><th/></tr></thead><tbody>{filtered.map(s=>{const set=draft[s.username]||new Set();const dirty=[...set].sort().join(',')!==(s.org_privileges||[]).slice().sort().join(',');return <tr key={s.id}><td><div className="person"><span>{(s.full_name||s.username).split(' ').map(x=>x[0]).join('').slice(0,2).toUpperCase()}</span><div><strong>{s.full_name||s.username}</strong><small>@{s.username}{s.department?` · ${s.department}`:''}</small></div></div></td>
      <td><div className="priv-grid">{data.available.map(p=>{const meta=PRIVILEGE_META[p]||{label:p,desc:''};return <label key={p} className="priv-check" title={meta.desc}><input type="checkbox" checked={set.has(p)} onChange={()=>toggle(s.username,p)}/><span>{meta.label}</span></label>})}</div></td>
      <td className="row-action"><button className="button primary small" disabled={!dirty||saving===s.username} onClick={()=>save(s.username)}>{saving===s.username?'Saving…':dirty?'Save':'Saved'}</button></td></tr>})}</tbody></table>
      {filtered.length===0&&<div className="empty-state"><Icon name="sliders" size={34}/><h3>No staff yet</h3><p>Invite staff from the directory first, then grant them admin privileges here.</p></div>}</div>
    <p className="readonly-note"><Icon name="lock" size={15}/> Your organization account always holds every privilege. Granting a staff member any privilege makes them an org admin.</p></div>
}

function BroadcastView({ token,orgName }){
  const [form,setForm]=useState({title:'',message:''}); const [state,setState]=useState({loading:false,error:'',notice:''})
  const [history,setHistory]=useState([])
  const load=()=>getOrgBroadcasts(token).then(d=>setHistory(d.broadcasts||[])).catch(()=>{})
  useEffect(()=>{load()},[token])
  const send=async(e)=>{e.preventDefault();if(!form.message.trim())return;setState({loading:true,error:'',notice:''});try{const r=await sendOrgBroadcast(token,{title:form.title.trim()||undefined,message:form.message.trim()});setState({loading:false,error:'',notice:`Sent to ${r.recipients} staff (${r.delivered_live} online now).`});setForm({title:'',message:''});load()}catch(err){setState({loading:false,error:err.message,notice:''})}}
  return <div className="broadcast-wrap"><form className="roster-card broadcast-card" onSubmit={send}><div className="roster-tools"><div><h2>Official broadcast</h2><span>Goes to everyone in {orgName||'your organization'} on Dilarion</span></div></div>
    <div className="broadcast-body">
      <Field label="Title (optional)" value={form.title} onChange={e=>setForm({...form,title:e.target.value})} placeholder="e.g. Office closed Friday"/>
      <label className="field"><span>Message</span><textarea value={form.message} onChange={e=>setForm({...form,message:e.target.value})} placeholder="Write your official announcement…" rows={5} required/></label>
      {state.error&&<div className="form-error">{state.error}</div>}{state.notice&&<div className="notice-bar">{state.notice}</div>}
      <button className="button primary" disabled={state.loading}>{state.loading?'Sending…':'Send broadcast'} <Icon name="megaphone" size={16}/></button>
    </div></form>
    <div className="roster-card"><div className="roster-tools"><div><h2>Recent broadcasts</h2><span>{history.length} sent</span></div></div>
      {history.length===0?<div className="empty-state"><Icon name="megaphone" size={34}/><h3>No broadcasts yet</h3><p>Your official announcements will appear here.</p></div>:<ul className="broadcast-list">{history.map(b=><li key={b.id}><div className="broadcast-item-head"><strong>{b.title||'Announcement'}</strong><small>{new Date(b.created_at).toLocaleString()}</small></div><p>{b.message}</p><small className="broadcast-from">— {b.from}</small></li>)}</ul>}</div></div>
}

const DIRECTORY_MODES=[['everyone','Everyone in the organization'],['departments','Specific departments'],['users','Specific people'],['none','Nobody (only people they share a group with)']]
const guestStatus=(s)=>s==='active'?'active':s==='left'||s==='inactive'?'pending':'inactive'
const fmtDate=(d)=>d?new Date(d).toLocaleDateString():'—'
const accessSummary=(g)=>[g.directory.mode==='everyone'?'Sees everyone':g.directory.mode==='none'?'Sees nobody':`Sees ${g.directory.mode==='departments'?`${g.directory.departments.length} dept.`:''}${g.directory.user_ids.length?` ${g.directory.user_ids.length} people`:''}`.trim(),g.dm&&'DMs',g.calls&&'calls',g.groups.group_ids.length?`${g.groups.group_ids.length} group${g.groups.group_ids.length===1?'':'s'}`:null,g.drive!=='none'&&`drive: ${g.drive}`].filter(Boolean).join(' · ')

function PickList({ items,selected,onChange,placeholder }){
  const [q,setQ]=useState('')
  const shown=items.filter(i=>!q||`${i.label} ${i.sub||''}`.toLowerCase().includes(q.toLowerCase())).slice(0,80)
  const flip=(id)=>onChange(selected.includes(id)?selected.filter(x=>x!==id):[...selected,id])
  return <div className="pick-list"><label className="search"><Icon name="search" size={16}/><input value={q} onChange={e=>setQ(e.target.value)} placeholder={placeholder}/></label>
    <div className="pick-items">{shown.map(i=><label key={i.id} className="priv-check"><input type="checkbox" checked={selected.includes(i.id)} onChange={()=>flip(i.id)}/><span>{i.label}{i.sub?<small> · {i.sub}</small>:null}</span></label>)}{shown.length===0&&<small className="muted">Nothing matches.</small>}</div>
    {selected.length>0&&<small className="muted">{selected.length} selected</small>}</div>
}

function GrantEditor({ value:g,onChange,options,roleId,onRoleChange }){
  const set=(patch)=>onChange({...g,...patch})
  const check=(label,checked,fn)=><label className="priv-check"><input type="checkbox" checked={checked} onChange={e=>fn(e.target.checked)}/><span>{label}</span></label>
  const people=options.people.map(p=>({id:p.id,label:p.full_name||p.username,sub:p.department}))
  const groups=options.groups.map(x=>({id:x.id,label:x.name,sub:x.kind==='channel'?'channel':null}))
  return <div className="grant-editor">
    <div className="grant-block"><h3>Who they can see and contact</h3><select className="role-select" value={g.directory.mode} onChange={e=>set({directory:{...g.directory,mode:e.target.value}})}>{DIRECTORY_MODES.map(([k,l])=><option key={k} value={k}>{l}</option>)}</select>
      {g.directory.mode==='departments'&&<div className="priv-grid">{options.departments.length?options.departments.map(d=>check(d,g.directory.departments.includes(d),on=>set({directory:{...g.directory,departments:on?[...g.directory.departments,d]:g.directory.departments.filter(x=>x!==d)}}))):<small className="muted">No departments set on your staff yet.</small>}</div>}
      {(g.directory.mode==='departments'||g.directory.mode==='users')&&<PickList items={people} selected={g.directory.user_ids} onChange={user_ids=>set({directory:{...g.directory,user_ids}})} placeholder={g.directory.mode==='departments'?'Also add people…':'Search staff…'}/>}
      <small className="muted">Your staff only see this guest if the guest can see them.</small></div>
    <div className="grant-block"><h3>Messaging and calls</h3><div className="priv-grid">{check('Direct messages',g.dm,dm=>set({dm}))}{check('Voice and video calls',g.calls,calls=>set({calls}))}{check('Start and schedule meetings',g.start_meetings,start_meetings=>set({start_meetings}))}{check('Receive official broadcasts',g.broadcast_receive,broadcast_receive=>set({broadcast_receive}))}{check('Use Dilarion AI',g.ai,ai=>set({ai}))}</div></div>
    <div className="grant-block"><h3>Groups and channels</h3><PickList items={groups} selected={g.groups.group_ids} onChange={group_ids=>set({groups:{...g.groups,group_ids}})} placeholder="Add them to groups…"/>
      <div className="priv-grid">{check('Browse and join public channels',g.groups.join_public_channels,join_public_channels=>set({groups:{...g.groups,join_public_channels}}))}{check('Create groups and channels',g.groups.create,create=>set({groups:{...g.groups,create}}))}</div></div>
    <div className="grant-row">
      <label className="field"><span>Files (Drive)</span><select className="role-select" value={g.drive} onChange={e=>set({drive:e.target.value})}><option value="none">No access</option><option value="shared">Only files shared with them</option><option value="member">Like a member</option></select></label>
      <label className="field"><span>Whiteboards</span><select className="role-select" value={g.whiteboard} onChange={e=>set({whiteboard:e.target.value})}><option value="none">No access</option><option value="view">View</option><option value="edit">Edit</option></select></label>
      <label className="field"><span>Role</span><select className="role-select" value={roleId??options.roles.find(r=>r.key==='guest')?.id??''} onChange={e=>onRoleChange(e.target.value?Number(e.target.value):null)}>{options.roles.map(r=><option key={r.id} value={r.id}>{r.name}</option>)}</select></label>
    </div>
    <p className="readonly-note"><Icon name="lock" size={15}/> Guests never get admin powers here, whatever role you pick.</p>
  </div>
}

function GuestAccessModal({ token,guest,options,onClose,onSaved,onRevoke }){
  const [grants,setGrants]=useState(guest.grants); const [roleId,setRoleId]=useState(guest.role?.id??null)
  const [expires,setExpires]=useState(guest.expires_at?guest.expires_at.slice(0,10):''); const [state,setState]=useState({busy:false,error:''})
  const save=async(e)=>{e.preventDefault();setState({busy:true,error:''});try{await updateGuest(token,guest.id,{grants,role_id:roleId??undefined,...(expires?{expires_at:new Date(`${expires}T23:59:59`).toISOString()}:{clear_expiry:true})});onSaved()}catch(err){setState({busy:false,error:err.message})}}
  return <div className="modal-backdrop" onClick={e=>{if(e.target===e.currentTarget)onClose()}}><form className="modal" onSubmit={save}>
    <div className="modal-head"><div><span className="kicker">GUEST ACCESS</span><h2>{guest.full_name||guest.username}</h2><p>@{guest.username} · from {guest.home_organization||'another organization'}</p></div><button type="button" className="icon-button" onClick={onClose} aria-label="Close"><Icon name="close"/></button></div>
    <GrantEditor value={grants} onChange={setGrants} options={options} roleId={roleId} onRoleChange={setRoleId}/>
    <label className="field"><span>Access ends on (optional)</span><input type="date" value={expires} onChange={e=>setExpires(e.target.value)}/></label>
    {state.error&&<div className="form-error">{state.error}</div>}
    <div className="modal-actions"><button type="button" className="button ghost danger-text" onClick={()=>onRevoke(guest)}>Revoke access</button><span className="spacer"/><button type="button" className="button ghost" onClick={onClose}>Cancel</button><button className="button primary" disabled={state.busy}>{state.busy?'Saving…':'Save access'}</button></div>
  </form></div>
}

const INVITE_ACCESS_LABELS={'':'Until you remove it','7':'7 days','30':'30 days','90':'90 days','365':'1 year'}

/** Create a guest invite, or look at / copy / edit one made earlier. */
function GuestInviteModal({ token,options,invite,onClose,onChanged }){
  const [current,setCurrent]=useState(invite||null)
  const [mode,setMode]=useState(invite?'view':'form')
  const [justCreated,setJustCreated]=useState(false)
  const formFrom=(inv)=>inv?{label:inv.label||'',uses:inv.max_uses===1?'single':'multi',expires:'keep',email:inv.target_email||'',days:inv.membership_days?String(inv.membership_days):''}:{label:'',uses:'single',expires:'168',email:'',days:''}
  const [form,setForm]=useState(formFrom(invite))
  const [grants,setGrants]=useState(invite?invite.grants:options.defaults); const [roleId,setRoleId]=useState(invite?.role?.id??null)
  const [state,setState]=useState({busy:false,error:''}); const [copied,setCopied]=useState('')
  const f=(k)=>(e)=>setForm({...form,[k]:e.target.value})
  const editing=mode==='form'&&!!current
  const startEdit=()=>{setForm(formFrom(current));setGrants(current.grants);setRoleId(current.role?.id??null);setState({busy:false,error:''});setMode('form')}
  const submit=async(e)=>{e.preventDefault();setState({busy:true,error:''});try{
    let inv
    if(editing){inv=await updateGuestInvite(token,current.id,{label:form.label.trim(),max_uses:form.uses==='single'?1:null,...(form.expires==='keep'?{}:{expires_in_hours:form.expires?Number(form.expires):null}),target_email:form.email.trim(),membership_days:form.days?Number(form.days):null,...(roleId?{role_id:roleId}:{}),grants});setJustCreated(false)}
    else{inv=await createGuestInvite(token,{label:form.label.trim()||undefined,max_uses:form.uses==='single'?1:null,expires_in_hours:form.expires?Number(form.expires):null,target_email:form.email.trim()||undefined,membership_days:form.days?Number(form.days):null,role_id:roleId,grants});setJustCreated(true)}
    setCurrent(inv);setMode('view');setState({busy:false,error:''});onChanged&&onChanged()
  }catch(err){setState({busy:false,error:err.message})}}
  const copy=(text,key)=>navigator.clipboard?.writeText(text).then(()=>{setCopied(key);setTimeout(()=>setCopied(''),1500)})
  if(mode==='view'&&current){
    const g=current.grants||{}; const yes=(b)=>b?'Yes':'No'
    const rows=[
      ['Link works',current.max_uses===1?'Once':current.max_uses?`Up to ${current.max_uses} people`:'For anyone with the link'],
      ['Used',`${current.use_count}${current.max_uses?` of ${current.max_uses}`:''}`],
      ['Link expires',current.expires_at?new Date(current.expires_at.endsWith('Z')?current.expires_at:current.expires_at+'Z').toLocaleString():'Never'],
      ['Only for',current.target_email||current.target_phone||'Anyone with the link'],
      ['Guest access lasts',INVITE_ACCESS_LABELS[current.membership_days?String(current.membership_days):'']||`${current.membership_days} days`],
      ['Role',current.role?.name||'Guest'],
      ['Access',accessSummary(g)],
      ['Direct messages',yes(g.dm)],['Calls',yes(g.calls)],['Start meetings',yes(g.start_meetings)],['Broadcasts',yes(g.broadcast_receive)],
      ['Files (Drive)',g.drive==='none'?'No access':g.drive==='shared'?'Only files shared with them':'Like a member'],
      ['Whiteboard',g.whiteboard==='none'?'No access':g.whiteboard==='view'?'View':'View and edit'],
      ['Dilarion AI',yes(g.ai)],
    ]
    return <div className="modal-backdrop" onClick={e=>{if(e.target===e.currentTarget)onClose()}}><div className="modal">
      <div className="modal-head"><div><span className="kicker">{justCreated?'INVITE LINK READY':'GUEST INVITE'}</span><h2>{current.label||`Invite #${current.id}`}</h2><p>{current.revoked?'This link was revoked. Nobody new can join with it.':current.usable?'Send this link to the person you want to invite. You can come back here to copy it again.':'This link can no longer be used.'}</p></div><button type="button" className="icon-button" onClick={onClose} aria-label="Close"><Icon name="close"/></button></div>
      {current.web_link||current.link
        ?[['web_link','Web link (opens the app)'],['link','App link']].map(([k,l])=>current[k]&&<div className="link-box" key={k}><small>{l}</small><code>{current[k]}</code><button type="button" className="button small outline" onClick={()=>copy(current[k],k)}>{copied===k?'Copied':'Copy'}</button></div>)
        :<div className="form-error">This invite was created before links could be shown again, so its link can't be copied. Create a new invite if you need to send it again.</div>}
      <div className="invite-details">{rows.map(([k,v])=><div key={k}><small>{k}</small><span>{v}</span></div>)}</div>
      <div className="modal-actions"><button type="button" className="button ghost" onClick={onClose}>Close</button>{!current.revoked&&<button type="button" className="button primary" onClick={startEdit}>Edit settings</button>}</div></div></div>
  }
  return <div className="modal-backdrop" onClick={e=>{if(e.target===e.currentTarget)onClose()}}><form className="modal" onSubmit={submit}>
    <div className="modal-head"><div><span className="kicker">{editing?'EDIT INVITE':'INVITE A GUEST'}</span><h2>{editing?(current.label||`Invite #${current.id}`):'New guest invite link'}</h2><p>{editing?'The link stays the same. People who already joined keep their own access; change theirs under Guests.':'Someone from another organization joins as a guest with the access you set here. You can change it any time.'}</p></div><button type="button" className="icon-button" onClick={onClose} aria-label="Close"><Icon name="close"/></button></div>
    <div className="grant-row">
      <Field label="Name (for you)" value={form.label} onChange={f('label')} placeholder="e.g. Contractors from Acme"/>
      <Field label="Only for this email (optional)" type="email" value={form.email} onChange={f('email')} placeholder="name@company.com"/>
      <label className="field"><span>Link works</span><select className="role-select" value={form.uses} onChange={f('uses')}><option value="single">Once</option><option value="multi">For anyone with the link</option></select></label>
      <label className="field"><span>Link expires</span><select className="role-select" value={form.expires} onChange={f('expires')}>{editing&&<option value="keep">{current.expires_at?`Keep (expires ${new Date(current.expires_at.endsWith('Z')?current.expires_at:current.expires_at+'Z').toLocaleDateString()})`:'Keep (never expires)'}</option>}<option value="24">In 1 day</option><option value="168">In 7 days</option><option value="720">In 30 days</option><option value="">Never</option></select></label>
      <label className="field"><span>Guest access lasts</span><select className="role-select" value={form.days} onChange={f('days')}><option value="">Until you remove it</option><option value="7">7 days</option><option value="30">30 days</option><option value="90">90 days</option><option value="365">1 year</option></select></label>
    </div>
    <GrantEditor value={grants} onChange={setGrants} options={options} roleId={roleId} onRoleChange={setRoleId}/>
    {state.error&&<div className="form-error">{state.error}</div>}
    <div className="modal-actions"><button type="button" className="button ghost" onClick={()=>editing?setMode('view'):onClose()}>Cancel</button><button className="button primary" disabled={state.busy}>{state.busy?(editing?'Saving…':'Creating…'):(editing?'Save changes':'Create invite link')}</button></div>
  </form></div>
}

function GuestsView({ token,orgName }){
  const [data,setData]=useState({options:null,guests:[],invites:[],outbound:null,loading:true,error:''})
  const [tab,setTab]=useState('guests'); const [query,setQuery]=useState(''); const [showPast,setShowPast]=useState(false)
  const [editing,setEditing]=useState(null); const [inviting,setInviting]=useState(false); const [viewing,setViewing]=useState(null); const [copiedInvite,setCopiedInvite]=useState(null); const [busy,setBusy]=useState(''); const [notice,setNotice]=useState('')
  const load=()=>Promise.all([getGuestOptions(token),getGuests(token),getGuestInvites(token),getOutboundGuests(token)]).then(([options,g,i,outbound])=>setData({options,guests:g.guests||[],invites:i.invites||[],outbound,loading:false,error:''})).catch(e=>setData(d=>({...d,loading:false,error:e.message})))
  useEffect(()=>{load()},[token])
  const act=async(key,fn,ok)=>{setBusy(key);setNotice('');try{await fn();if(ok)setNotice(ok);await load()}catch(e){setNotice(e.message)}finally{setBusy('')}}
  const revoke=(g)=>{const name=g.full_name||g.username;if(!window.confirm(`Revoke ${name}'s guest access? They leave your groups and lose shared files here right away. Their own organization is not affected.`))return;setEditing(null);act(`r${g.id}`,()=>revokeGuest(token,g.id),`${name} is no longer a guest in ${orgName||'your organization'}.`)}
  const revokeInvite=(inv)=>{if(window.confirm(`Revoke the invite link "${inv.label||`#${inv.id}`}"? Nobody new can join with it. Guests who already joined keep their access.`))act(`i${inv.id}`,()=>revokeGuestInvite(token,inv.id),'Invite link revoked.')}
  if(data.loading)return <div className="loader-inline"><div className="loader"/><p>Loading guests…</p></div>
  if(data.error)return <div className="form-error">{data.error}</div>
  const q=query.toLowerCase()
  const guests=data.guests.filter(g=>(showPast||g.status==='active')&&`${g.full_name||''} ${g.username||''} ${g.home_organization||''}`.toLowerCase().includes(q))
  const active=data.guests.filter(g=>g.status==='active').length
  const out=data.outbound||{memberships:[],allow_external_guest_memberships:true}
  const outbound=out.memberships.filter(m=>`${m.full_name||''} ${m.username} ${m.organization}`.toLowerCase().includes(q))
  return <>
    <div className="summary-row"><div><Icon name="globe"/><span><strong>{active}</strong><small>Active guests</small></span></div><div><Icon name="send"/><span><strong>{data.invites.filter(i=>i.usable).length}</strong><small>Open invite links</small></span></div><div><Icon name="users"/><span><strong>{out.memberships.length}</strong><small>Staff who are guests elsewhere</small></span></div></div>
    <div className="segmented">{[['guests','Guests'],['invites','Invite links'],['outbound','Our staff elsewhere']].map(([k,l])=><button key={k} className={tab===k?'active':''} onClick={()=>{setTab(k);setQuery('')}}>{l}</button>)}</div>
    {notice&&<div className="notice-bar">{notice}<button className="icon-button" onClick={()=>setNotice('')} aria-label="Dismiss"><Icon name="close" size={14}/></button></div>}
    {tab==='guests'&&<div className="roster-card"><div className="roster-tools"><div><h2>Guests</h2><span>People from other organizations working in {orgName||'yours'}</span></div><div className="roster-filters"><button className={`filter-chip${showPast?' on':''}`} onClick={()=>setShowPast(v=>!v)}>Show past guests</button><label className="search"><Icon name="search"/><input value={query} onChange={e=>setQuery(e.target.value)} placeholder="Search guests"/></label><button className="button primary small" onClick={()=>{setNotice('');setInviting(true)}}><Icon name="plus" size={15}/> Invite guest</button></div></div>
      <div className="table-wrap"><table><thead><tr><th>Guest</th><th>Access</th><th>Ends</th><th>Status</th><th/></tr></thead><tbody>{guests.map(g=><tr key={g.id}><td><div className="person"><span>{(g.full_name||g.username||'?').split(' ').map(x=>x[0]).join('').slice(0,2).toUpperCase()}</span><div><strong>{g.full_name||g.username}</strong><small>@{g.username} · {g.home_organization||'another organization'}</small></div></div></td><td><small>{g.role?.name||'Guest'} · {accessSummary(g.grants)}</small></td><td>{fmtDate(g.expires_at)}</td><td><span className={`status ${guestStatus(g.status)}`}>{g.status}</span></td><td className="row-action">{g.status==='active'&&<><button className="text-button inline" onClick={()=>setEditing(g)}>Edit access</button><button className="text-button inline" disabled={busy===`r${g.id}`} onClick={()=>revoke(g)}>{busy===`r${g.id}`?'Revoking…':'Revoke'}</button></>}</td></tr>)}</tbody></table>
        {guests.length===0&&<div className="empty-state"><Icon name="globe" size={34}/><h3>{query?'No matching guests':'No guests yet'}</h3><p>{query?'Try a different search term.':'Create an invite link and send it to someone from another organization.'}</p>{!query&&<button className="button primary" onClick={()=>setInviting(true)}><Icon name="plus" size={16}/> Invite guest</button>}</div>}</div></div>}
    {tab==='invites'&&<div className="roster-card"><div className="roster-tools"><div><h2>Invite links</h2><span>Open a link to copy it again, see its settings or change them. Revoke it to stop new joins.</span></div><button className="button primary small" onClick={()=>{setNotice('');setInviting(true)}}><Icon name="plus" size={15}/> New invite link</button></div>
      <div className="table-wrap"><table><thead><tr><th>Link</th><th>Used</th><th>Expires</th><th>Status</th><th/></tr></thead><tbody>{data.invites.map(inv=><tr key={inv.id}><td><strong>{inv.label||`Invite #${inv.id}`}</strong><small className="block">{inv.target_email?`Only for ${inv.target_email} · `:''}{inv.role?.name||'Guest'} · {accessSummary(inv.grants)}</small></td><td>{inv.use_count}{inv.max_uses?` / ${inv.max_uses}`:''}</td><td>{inv.expires_at?new Date(inv.expires_at).toLocaleString():'Never'}</td><td><span className={`status ${inv.usable?'active':inv.revoked?'inactive':'pending'}`}>{inv.usable?'open':inv.revoked?'revoked':'used up'}</span></td><td className="row-action">{inv.usable&&inv.web_link&&<button className="text-button inline" onClick={()=>navigator.clipboard?.writeText(inv.web_link).then(()=>{setCopiedInvite(inv.id);setTimeout(()=>setCopiedInvite(null),1500)})}>{copiedInvite===inv.id?'Copied':'Copy link'}</button>}<button className="text-button inline" onClick={()=>{setNotice('');setViewing(inv)}}>View</button>{!inv.revoked&&<button className="text-button inline" disabled={busy===`i${inv.id}`} onClick={()=>revokeInvite(inv)}>{busy===`i${inv.id}`?'Revoking…':'Revoke'}</button>}</td></tr>)}</tbody></table>
        {data.invites.length===0&&<div className="empty-state"><Icon name="send" size={34}/><h3>No invite links yet</h3><p>Create one to bring in a guest from another organization.</p></div>}</div></div>}
    {tab==='outbound'&&<div className="roster-card"><div className="roster-tools"><div><h2>Our staff elsewhere</h2><span>Staff of {orgName||'your organization'} who are guests in other organizations</span></div><label className="search"><Icon name="search"/><input value={query} onChange={e=>setQuery(e.target.value)} placeholder="Search staff"/></label></div>
      <div className="policy-row"><label className="priv-check"><input type="checkbox" checked={!!out.allow_external_guest_memberships} disabled={busy==='policy'} onChange={e=>{const allow=e.target.checked;if(!allow&&!window.confirm('Stop your staff from joining other organizations as guests? Their current guest memberships stop working until you allow it again.'))return;act('policy',()=>setGuestPolicy(token,allow),allow?'Staff may join other organizations as guests.':'Staff can no longer join other organizations as guests.')}}/><span>Let our staff join other organizations as guests</span></label></div>
      <div className="table-wrap"><table><thead><tr><th>Staff member</th><th>Guest in</th><th>Since</th><th>Ends</th></tr></thead><tbody>{outbound.map(m=><tr key={`${m.user_id}-${m.organization}`}><td><div className="person"><span>{(m.full_name||m.username).split(' ').map(x=>x[0]).join('').slice(0,2).toUpperCase()}</span><div><strong>{m.full_name||m.username}</strong><small>@{m.username}</small></div></div></td><td>{m.organization}</td><td>{fmtDate(m.since)}</td><td>{fmtDate(m.expires_at)}</td></tr>)}</tbody></table>
        {outbound.length===0&&<div className="empty-state"><Icon name="users" size={34}/><h3>{query?'No matching staff':'None of your staff are guests elsewhere'}</h3><p>{query?'Try a different search term.':'When your staff accept another organization’s invite, they appear here.'}</p></div>}</div></div>}
    {editing&&<GuestAccessModal token={token} guest={editing} options={data.options} onClose={()=>setEditing(null)} onRevoke={revoke} onSaved={()=>{const name=editing.full_name||editing.username;setEditing(null);setNotice(`Saved ${name}'s access.`);load()}}/>}
    {inviting&&<GuestInviteModal token={token} options={data.options} onClose={()=>setInviting(false)} onChanged={load}/>}
    {viewing&&<GuestInviteModal key={viewing.id} token={token} options={data.options} invite={viewing} onClose={()=>setViewing(null)} onChanged={load}/>}
  </>
}

function Dashboard({ token,logout }) {
  const [data,setData]=useState({organization:null,users:[],loading:true,error:''}); const [query,setQuery]=useState('')
  const [inviting,setInviting]=useState(false); const [notice,setNotice]=useState(''); const [resending,setResending]=useState(null)
  const [section,setSection]=useState('staff')
  const [selected,setSelected]=useState(()=>new Set()); const [pendingOnly,setPendingOnly]=useState(false); const [bulkBusy,setBulkBusy]=useState(false)
  const load=()=>Promise.all([getOrganization(token),getOrganizationUsers(token)]).then(([organization,roster])=>setData({organization,users:roster.users,loading:false,error:''})).catch(error=>setData({organization:null,users:[],loading:false,error:error.message}))
  useEffect(()=>{load()},[token])
  const filtered=useMemo(()=>data.users.filter(u=>(!pendingOnly||u.invitation_status==='pending')&&`${u.full_name} ${u.username} ${u.email} ${u.department}`.toLowerCase().includes(query.toLowerCase())),[data.users,query,pendingOnly])
  const BULK_LIMIT=50
  const visiblePending=filtered.filter(u=>u.invitation_status==='pending')
  const toggleOne=(id)=>setSelected(prev=>{const next=new Set(prev);if(next.has(id))next.delete(id);else if(next.size<BULK_LIMIT)next.add(id);return next})
  const allVisibleSelected=visiblePending.length>0&&visiblePending.slice(0,BULK_LIMIT).every(u=>selected.has(u.id))
  const toggleAll=()=>setSelected(allVisibleSelected?new Set():new Set(visiblePending.slice(0,BULK_LIMIT).map(u=>u.id)))
  const bulkResend=async(ids)=>{setBulkBusy(true);setNotice('');try{const r=await resendStaffInvites(token,ids);const why=[...new Set(r.skipped.map(s=>s.reason))];setNotice(`Sent ${r.sent_count} new activation code${r.sent_count===1?'':'s'} by email and SMS.`+(r.skipped_count?` ${r.skipped_count} skipped (${why.join('; ')}).`:'')+` ${r.pending_total} invitation${r.pending_total===1?'':'s'} still pending.`);setSelected(new Set());load()}catch(error){setNotice(error.message)}finally{setBulkBusy(false)}}
  const resend=async(user)=>{setResending(user.id);setNotice('');try{await resendStaffInvite(token,user.id);setNotice(`A new activation code was sent to ${user.full_name||user.username}.`)}catch(error){setNotice(error.message)}finally{setResending(null)}}
  const resetLogin=async(user)=>{const name=user.full_name||user.username;if(!window.confirm(`Reset ${name}'s login? They will be signed out on every device and must set a new login token with the code sent to their email and phone.`))return;setResending(user.id);setNotice('');try{await resetStaffLogin(token,user.id);setNotice(`${name}'s login was reset. A one-time setup code was sent by email and SMS.`);load()}catch(error){setNotice(error.message)}finally{setResending(null)}}
  if(data.loading)return <main className="loading-screen"><div className="loader"/><p>Opening your organization portal…</p></main>
  if(data.error)return <main className="loading-screen"><p>{data.error}</p><button className="button primary" onClick={logout}>Return to login</button></main>
  const canInvite=data.organization?.permissions?.invite_staff!==false; const canReset=data.organization?.permissions?.reset_staff_login===true
  return <main className="dashboard"><aside className="sidebar"><div><div className="side-org"><div className="org-avatar">{data.organization?.name?.slice(0,2).toUpperCase()}</div><div><small>ORGANIZATION</small><strong>{data.organization?.name}</strong></div></div><nav><button className={section==='staff'?'active':''} onClick={()=>setSection('staff')}><Icon name="users"/> Staff directory</button><button className={section==='roles'?'active':''} onClick={()=>setSection('roles')}><Icon name="shield"/> Roles &amp; permissions</button><button className={section==='team'?'active':''} onClick={()=>setSection('team')}><Icon name="sliders"/> Team admins</button><button className={section==='guests'?'active':''} onClick={()=>setSection('guests')}><Icon name="globe"/> Guests</button><button className={section==='broadcast'?'active':''} onClick={()=>setSection('broadcast')}><Icon name="megaphone"/> Broadcast</button><button className={section==='deletions'?'active':''} onClick={()=>setSection('deletions')}><Icon name="lock"/> Deletion requests</button><button className={section==='resets'?'active':''} onClick={()=>setSection('resets')}><Icon name="key"/> Access resets</button></nav></div><button className="logout" onClick={logout}><Icon name="logout"/> Sign out</button></aside><section className="dash-content">
    {section==='roles'&&<><div className="dash-top"><div><span className="kicker">ORGANIZATION PORTAL</span><h1>Roles &amp; permissions</h1><p>Decide who can do what across {data.organization?.name}.</p></div></div><RolesView token={token}/></>}
    {section==='team'&&<><div className="dash-top"><div><span className="kicker">ORGANIZATION PORTAL</span><h1>Team admins</h1><p>Delegate company-wide powers to staff in {data.organization?.name}.</p></div></div><TeamAdminView token={token}/></>}
    {section==='guests'&&<><div className="dash-top"><div><span className="kicker">ORGANIZATION PORTAL</span><h1>Guests</h1><p>Bring in people from other organizations and decide what they can see and do in {data.organization?.name}.</p></div></div><GuestsView token={token} orgName={data.organization?.name}/></>}
    {section==='broadcast'&&<><div className="dash-top"><div><span className="kicker">ORGANIZATION PORTAL</span><h1>Broadcast</h1><p>Send an official message to everyone in {data.organization?.name}.</p></div></div><BroadcastView token={token} orgName={data.organization?.name}/></>}
    {section==='resets'&&<><div className="dash-top"><div><span className="kicker">ORGANIZATION PORTAL</span><h1>Access reset requests</h1><p>Staff of {data.organization?.name} who lost their recovery code and need a new one.</p></div></div><ResetRequestsView token={token}/></>}
    {section==='deletions'&&<><div className="dash-top"><div><span className="kicker">ORGANIZATION PORTAL</span><h1>Deletion requests</h1><p>Review staff account-deletion requests for {data.organization?.name}.</p></div></div><DeletionRequestsView token={token}/></>}
    {section==='staff'&&<>
    <div className="dash-top"><div><span className="kicker">ORGANIZATION PORTAL</span><h1>Staff directory</h1><p>Everyone currently assigned to {data.organization?.name}.</p></div><div className="dash-actions"><span className="access-pill"><Icon name="users" size={15}/> View &amp; invite access</span>{canInvite&&<button className="button primary" onClick={()=>{setNotice('');setInviting(true)}}><Icon name="plus" size={16}/> Invite staff</button>}</div></div>
    {notice&&<div className="notice-bar">{notice}<button className="icon-button" onClick={()=>setNotice('')} aria-label="Dismiss"><Icon name="close" size={14}/></button></div>}
    <div className="summary-row"><div><Icon name="users"/><span><strong>{data.users.length}</strong><small>Total staff</small></span></div><div><span className="status-dot"/><span><strong>{data.users.filter(u=>u.invitation_status!=='pending'&&u.is_active).length}</strong><small>Active accounts</small></span></div><div><Icon name="send"/><span><strong>{data.users.filter(u=>u.invitation_status==='pending').length}</strong><small>Invitations pending</small></span></div></div>
    <div className="roster-card"><div className="roster-tools"><div><h2>People</h2><span>{filtered.length} {filtered.length===1?'person':'people'}</span></div><div className="roster-filters"><button className={`filter-chip${pendingOnly?' on':''}`} onClick={()=>{setPendingOnly(v=>!v);setSelected(new Set())}}><Icon name="send" size={14}/> Pending only</button><label className="search"><Icon name="search"/><input value={query} onChange={(e)=>setQuery(e.target.value)} placeholder="Search staff"/></label></div></div>{canInvite&&data.users.some(u=>u.invitation_status==='pending')&&<div className="bulk-bar"><span>{selected.size?<><strong>{selected.size}</strong> selected{selected.size>=BULK_LIMIT?' (limit 50)':''}</>:<>Pick up to {BULK_LIMIT} pending invitations, or send the next {BULK_LIMIT} oldest.</>}</span><div className="bulk-actions">{selected.size>0&&<button className="text-button inline" disabled={bulkBusy} onClick={()=>setSelected(new Set())}>Clear</button>}<button className="button small outline" disabled={bulkBusy} onClick={()=>{if(window.confirm(`Send new activation codes to the ${BULK_LIMIT} oldest pending invitations? Their previous codes stop working.`))bulkResend(null)}}>{bulkBusy&&!selected.size?'Sending…':`Resend next ${BULK_LIMIT}`}</button><button className="button primary small" disabled={bulkBusy||!selected.size} onClick={()=>bulkResend([...selected])}>{bulkBusy&&selected.size?'Sending…':`Resend to selected${selected.size?` (${selected.size})`:''}`}</button></div></div>}<div className="table-wrap"><table><thead><tr>{canInvite&&<th className="select-col"><input type="checkbox" aria-label="Select pending invitations" checked={allVisibleSelected} disabled={!visiblePending.length} onChange={toggleAll}/></th>}<th>Staff member</th><th>Department</th><th>Contact</th><th>Status</th><th/></tr></thead><tbody>{filtered.map(user=>{const label=inviteLabel(user);const isPending=user.invitation_status==='pending';return <tr key={user.id} className={selected.has(user.id)?'selected':''}>{canInvite&&<td className="select-col">{isPending&&<input type="checkbox" aria-label={`Select ${user.full_name||user.username}`} checked={selected.has(user.id)} disabled={!selected.has(user.id)&&selected.size>=BULK_LIMIT} onChange={()=>toggleOne(user.id)}/>}</td>}<td><div className="person"><span>{(user.full_name||user.username).split(' ').map(x=>x[0]).join('').slice(0,2).toUpperCase()}</span><div><strong>{user.full_name||user.username}</strong><small>@{user.username}</small></div></div></td><td>{user.department||'—'}</td><td><strong className="contact-email">{user.email||'—'}</strong><small>{user.phone_number}</small></td><td><span className={`status ${label.cls}`}>{label.text}</span></td><td className="row-action">{canInvite&&user.invitation_status==='pending'&&<button className="text-button inline" disabled={resending===user.id} onClick={()=>resend(user)}>{resending===user.id?'Sending…':'Resend invite'}</button>}{canReset&&user.invitation_status!=='pending'&&<button className="text-button inline" disabled={resending===user.id} onClick={()=>resetLogin(user)}>{resending===user.id?'Resetting…':'Reset login'}</button>}</td></tr>})}</tbody></table>{filtered.length===0&&<div className="empty-state"><Icon name="users" size={34}/><h3>{query?'No matching staff':'No staff added yet'}</h3><p>{query?'Try a different search term.':'Invite your first staff member to get started.'}</p>{!query&&canInvite&&<button className="button primary" onClick={()=>setInviting(true)}><Icon name="plus" size={16}/> Invite staff</button>}</div>}</div></div>
    <p className="readonly-note"><Icon name="lock" size={15}/> You can view and invite staff. To edit or suspend an account, contact a Dilarion administrator.</p>
    {inviting&&<InviteModal token={token} onClose={()=>setInviting(false)} onInvited={(count)=>{setInviting(false);setNotice(`${count} invitation${count===1?'':'s'} sent by email and SMS.`);load()}}/>}
    </>}
  </section></main>
}

function ForgotPasswordPage({ navigate }){
  const [step,setStep]=useState('request') // 'request' | 'reset'
  const [form,setForm]=useState({identifier:'',code:'',new_password:'',confirm:''})
  const [state,setState]=useState({loading:false,error:'',notice:''})
  const set=(k)=>(e)=>setForm({...form,[k]:e.target.value})
  const requestCode=async(e)=>{e.preventDefault();setState({loading:true,error:'',notice:''});try{const data=await forgotOrganizationPassword({identifier:form.identifier.trim()});setState({loading:false,error:'',notice:data.message||'If the account exists, a reset code was emailed to your organization contact address.'});setStep('reset')}catch(error){setState({loading:false,error:error.message,notice:''})}}
  const doReset=async(e)=>{e.preventDefault();if(form.new_password!==form.confirm)return setState({...state,error:'Passwords do not match.'});setState({loading:true,error:'',notice:''});try{const data=await resetOrganizationPassword({identifier:form.identifier.trim(),code:form.code.trim(),new_password:form.new_password});setState({loading:false,error:'',notice:data.message||'Password reset. You can sign in now.'});setTimeout(()=>navigate('login'),1500)}catch(error){setState({loading:false,error:error.message,notice:''})}}
  return <main className="login-page"><div className="login-aside"><WireArt variant="side"/><div className="login-quote"><Icon name="shield" size={34}/><blockquote>“Reset your organization portal password securely with a one-time code.”</blockquote><p>Dilarion organization portal</p></div></div><div className="login-panel"><div className="login-box"><span className="kicker">PASSWORD RESET</span><h1>{step==='request'?'Forgot password':'Enter reset code'}</h1><p>{step==='request'?'Enter your organization username or contact email. We’ll send a 6-digit reset code to your organization’s contact email.':'We emailed a 6-digit code to your organization’s contact email. Enter it with your new password. The code is valid for 1 hour.'}</p>{step==='request'?<form onSubmit={requestCode}><Field label="Organization username or email" value={form.identifier} onChange={set('identifier')} placeholder="northstar-portal or name@organization.com" required/>{state.error&&<div className="form-error">{state.error}</div>}<button className="button primary submit" disabled={state.loading}>{state.loading?'Sending code…':'Send reset code'} <Icon name="arrow"/></button></form>:<form onSubmit={doReset}><Field label="Reset code" value={form.code} onChange={set('code')} placeholder="6-digit code" required/><div className="field-row"><Field label="New password" type="password" value={form.new_password} onChange={set('new_password')} placeholder="Minimum 8 characters" minLength="8" required/><Field label="Confirm password" type="password" value={form.confirm} onChange={set('confirm')} placeholder="Repeat password" minLength="8" required/></div>{state.notice&&<div className="notice-bar">{state.notice}</div>}{state.error&&<div className="form-error">{state.error}</div>}<button className="button primary submit" disabled={state.loading}>{state.loading?'Resetting…':'Reset password'} <Icon name="arrow"/></button></form>}{step==='request'&&state.notice&&<div className="notice-bar" style={{marginTop:'12px'}}>{state.notice}</div>}<button className="text-button" onClick={()=>navigate('login')}>Back to sign in</button></div></div></main>
}

export default function App(){
  const [token,setToken]=useState(()=>localStorage.getItem('dilarion_org_token')||'')
  const pageFromLocation=()=>{const path=location.pathname.replace(/\/$/,'');if(path==='/privacy')return 'privacy';if(path==='/terms')return 'terms';return (location.hash.startsWith('#/')&&location.hash.slice(2))||(token?'dashboard':'home')}; const [page,setPage]=useState(pageFromLocation)
  useEffect(()=>{const listener=()=>setPage(pageFromLocation());addEventListener('hashchange',listener);addEventListener('popstate',listener);return()=>{removeEventListener('hashchange',listener);removeEventListener('popstate',listener)}},[token])
  const navigate=(next)=>{if(next==='privacy'||next==='terms'){history.pushState({},'',`/${next}`);setPage(next)}else if(location.pathname!=='/'){location.assign(next==='home'?'/':`/#/${next}`);return}else{location.hash=`#/${next}`;setPage(next)}window.scrollTo(0,0)}
  const onLogin=(nextToken)=>{localStorage.setItem('dilarion_org_token',nextToken);setToken(nextToken)}
  const logout=()=>{localStorage.removeItem('dilarion_org_token');setToken('');navigate('login')}
  const authenticated=Boolean(token&&page==='dashboard')
  const publicPage=page!=='dashboard'
  return <><Header navigate={navigate} authenticated={authenticated}/>{page==='home'&&<Home navigate={navigate}/>} {page==='request'&&<RequestPage navigate={navigate}/>} {page==='login'&&<LoginPage navigate={navigate} onLogin={onLogin}/>} {page==='forgot'&&<ForgotPasswordPage navigate={navigate}/>} {page==='privacy'&&<LegalPage type="privacy"/>} {page==='terms'&&<LegalPage type="terms"/>} {page==='dashboard'&&(token?<Dashboard token={token} logout={logout}/>:<LoginPage navigate={navigate} onLogin={onLogin}/>)}{publicPage&&<Footer/>}</>
}
