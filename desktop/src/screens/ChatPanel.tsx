import React, { useEffect, useRef, useState, useCallback } from 'react';
import LinkifiedText from '../components/LinkifiedText';
import {
  ChatMessage,
  DecoyKind,
  getConversation,
  sendText,
  uploadMedia,
  downloadMedia,
  markRead,
  getUserDevices,
  getAdminPublicKey,
  decryptChatMessage,
  confirmMasterToken,
  toggleReaction,
  editMessage,
  deleteMessage,
  pinMessage,
  unpinMessage,
  starMessage,
  unstarMessage,
  getStarredMessages,
} from '../services/api';
import { encryptMessage } from '../services/crypto';
import { generateDecoy } from '../services/decoy';
import { loadKeypair } from '../services/keys';
import { presenceService, WsMessage } from '../services/presence';
import { MicIcon as MicIconSvg, PaperclipIcon as PaperclipIconSvg, CameraIcon, CloseIcon, PinIcon, SparkleIcon } from '../components/Icons';
import MediaBubble, { DocumentBubble } from '../components/MediaBubble';
import MeetingCard, { JoinMeetingHandler } from '../components/MeetingCard';
import SelfCardBubble, { isSelfCard } from '../components/SelfCards';
import { MessageMenuTrigger, MessageReactionPills, TrashIcon, SmileyIcon } from '../components/MessageMenu';
import CopilotResultModal from '../components/CopilotResultModal';
import MasterTokenPromptModal from '../components/MasterTokenPromptModal';
import DeleteMessageDialog, { DeleteScope } from '../components/DeleteMessageDialog';
import MediaPicker from '../components/MediaPicker';
import { getSticker } from '../components/stickers';
import ContactInfoPanel from '../components/ContactInfoPanel';
import ForwardRecipientPicker from '../components/ForwardRecipientPicker';
import { summarizeThreadCopilot, composeReplyCopilot, translateCopilot, clearConversation, GifResult } from '../services/api';
import { userMessage } from '../services/errors';
import { usePeople, firstNameOf, aboutLineOf } from '../services/people';
import PersonAvatar from '../components/PersonAvatar';

interface Props {
  token: string;
  myUsername: string;
  partner: string;
  partnerOnline: boolean;
  masterToken: string | null;
  onMasterTokenSaved: (t: string) => void;
  onCall: (partner: string, type: 'audio' | 'video') => void;
  onJoinMeeting: JoinMeetingHandler;
  /** Leave the conversation and go back to the list. */
  onBack?: () => void;
  /** Contact-info panel state/actions — owned by HomeScreen so the chat list
      stays in sync with changes made from inside the chat too. */
  isMuted?: boolean;
  isArchived?: boolean;
  isLocked?: boolean;
  onToggleMute?: () => void;
  onToggleArchive?: () => void;
  onToggleLock?: () => void;
  onDeleteChat?: () => void;
}

// ── Helpers ────────────────────────────────────────────────────────────────────

function isEncrypted(ct: string | null | undefined): boolean {
  return ct === 'encrypted';
}
function isMeeting(ct: string | null | undefined): boolean {
  return ct === 'meeting';
}
// GIF/sticker carry the exact same encrypted_content/key/iv/decoy shape as
// plain text — content_type is the only difference, so they share
// EncryptedBubble's decrypt gate and just render the revealed string differently.
function isGifOrSticker(ct: string | null | undefined): boolean {
  return ct === 'gif' || ct === 'sticker';
}

// Legacy rows written by the old server fallback. These strings must never reach
// the screen — a decoy that says "encrypted" is not a decoy.
const DECOY_PLACEHOLDERS = [
  '[ENCRYPTED MESSAGE] Tap to decrypt',
  '[ENCRYPTED GROUP MESSAGE] Tap to decrypt',
];
function isPlaceholderDecoy(text: string | null | undefined): boolean {
  return !!text && DECOY_PLACEHOLDERS.includes(text.trim());
}
function isVoice(ct: string | null | undefined): boolean {
  return !!(ct === 'media/voice' || ct?.startsWith('audio/'));
}
function isImage(ct: string | null | undefined): boolean {
  return !!(ct?.startsWith('image/') || ct === 'media/photo');
}
function isMedia(ct: string | null | undefined): boolean {
  return !!(ct?.startsWith('media/') || ct?.startsWith('application/'));
}
// Generic files/documents, as opposed to photos and voice notes: these get a
// decoy document on first tap rather than a plain lock gate (see DocumentBubble).
function isDocument(ct: string | null | undefined): boolean {
  return isMedia(ct) && !isImage(ct) && !isVoice(ct);
}
// A reasonable filename for a forwarded media blob re-uploaded under a new
// message — the server only needs a plausible extension, not the original name.
function extensionForContentType(ct: string | null | undefined): string {
  if (!ct) return '.bin';
  const map: Record<string, string> = {
    'image/jpeg': '.jpg', 'image/png': '.png', 'image/gif': '.gif', 'image/webp': '.webp',
    'audio/mp4': '.m4a', 'audio/mpeg': '.mp3', 'audio/webm': '.webm', 'media/voice': '.m4a',
    'application/pdf': '.pdf',
  };
  if (map[ct]) return map[ct];
  const slash = ct.split('/')[1];
  return slash ? `.${slash.split(';')[0]}` : '.bin';
}

/** Every device of every given username, plus the admin master key (if
 * reachable) under the reserved "__admin__" entry — a failed admin-key fetch
 * just means that one send isn't admin-decryptable, never blocks sending.
 * Throws `noDevicesError` if none of the real recipients have any device —
 * the admin key alone is never enough to consider a send valid. */
export async function buildRecipientKeys(token: string, usernames: string[], noDevicesError: string): Promise<Record<string, string>> {
  const deviceLists = await Promise.all(usernames.map(u => getUserDevices(token, u)));
  const deviceKeys: Record<string, string> = {};
  for (const devices of deviceLists) {
    for (const d of devices) {
      if (d.public_key) deviceKeys[d.device_uuid] = d.public_key;
    }
  }
  if (Object.keys(deviceKeys).length === 0) throw new Error(noDevicesError);
  const adminKey = await getAdminPublicKey(token).catch(() => null);
  if (adminKey) deviceKeys['__admin__'] = adminKey;
  return deviceKeys;
}

const DECOY_KIND_LABELS: [DecoyKind, string][] = [
  ['invoice', 'Invoice'],
  ['delivery', 'Delivery note'],
  ['minutes', 'Meeting minutes'],
  ['memo', 'Memo'],
];

// Stable, readable avatar tint per username for the flat message layout.
const AVATAR_TINTS = ['#c0392b', '#b45309', '#0f766e', '#1d4ed8', '#7c3aed', '#be185d', '#4d7c0f', '#0369a1'];
export function avatarTint(name: string): string {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) | 0;
  return AVATAR_TINTS[Math.abs(h) % AVATAR_TINTS.length];
}

function initials(name: string): string {
  return name
    .split(/[\s_-]+/)
    .map(w => w[0] ?? '')
    .join('')
    .toUpperCase()
    .slice(0, 2);
}

function fmtTime(ts: string): string {
  try {
    return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

// ── Date helpers ──────────────────────────────────────────────────────────────

function isSameDay(a: string, b: string): boolean {
  return new Date(a).toDateString() === new Date(b).toDateString();
}

function dateSepLabel(ts: string): string {
  const d = new Date(ts);
  const today = new Date();
  const yest = new Date();
  yest.setDate(today.getDate() - 1);
  if (d.toDateString() === today.toDateString()) return 'Today';
  if (d.toDateString() === yest.toDateString()) return 'Yesterday';
  return d.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' });
}

function DateSeparator({ ts }: { ts: string }) {
  return (
    <div style={{ display: 'flex', justifyContent: 'center', margin: '14px 0 8px' }}>
      <span style={{
        background: 'var(--bg-card)',
        color: 'var(--text-muted)',
        fontSize: '0.68rem',
        fontWeight: 600,
        padding: '4px 14px',
        borderRadius: 12,
        letterSpacing: '0.4px',
        textTransform: 'uppercase',
        userSelect: 'none',
      }}>{dateSepLabel(ts)}</span>
    </div>
  );
}

// ── Shimmer ────────────────────────────────────────────────────────────────────

function Shimmer({ w, h, r = 8 }: { w: string | number; h: number; r?: number }) {
  return (
    <div
      className="shimmer"
      style={{ width: w, height: h, borderRadius: r, flexShrink: 0 }}
    />
  );
}

// ── EncryptedBubble ────────────────────────────────────────────────────────────

interface EncryptedBubbleProps {
  token: string;
  messageId: number;
  decoyContent: string;
  masterToken: string | null;
  isMine: boolean;
  onDecrypt: (masterToken: string, messageId: number) => Promise<string>;
  onMasterTokenSaved: (t: string) => void;
  onRevealed?: (text: string) => void;
  contentType?: string | null;
}

function EncryptedBubble({ token, messageId, decoyContent, masterToken, isMine, onDecrypt, onMasterTokenSaved, onRevealed, contentType }: EncryptedBubbleProps) {
  const [decryptedContent, setDecryptedContent] = useState<string | null>(null);
  const [showing, setShowing] = useState(false);
  const [inputVisible, setInputVisible] = useState(false);
  const [inputValue, setInputValue] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  // Guard: only decrypt when user explicitly taps — never auto-decrypt on prop/state changes
  const userTappedRef = useRef(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => { if (timerRef.current) clearTimeout(timerRef.current); };
  }, []);

  async function handleBubbleTap() {
    if (showing || loading) return;
    userTappedRef.current = true;
    if (masterToken) {
      await runDecrypt(masterToken);
    } else {
      setInputVisible(v => !v);
    }
  }

  async function runDecrypt(mToken: string) {
    if (!userTappedRef.current) return;   // never decrypt without an explicit tap
    setLoading(true);
    setError(null);
    try {
      // If masterToken was already validated this session, skip the server round-trip
      const valid = masterToken === mToken
        ? true
        : await confirmMasterToken(token, mToken);
      if (!valid) {
        setError('Invalid master token');
        setLoading(false);
        userTappedRef.current = false;
        return;
      }
      const content = await onDecrypt(mToken, messageId);
      onMasterTokenSaved(mToken);
      setDecryptedContent(content);
      onRevealed?.(content);
      setShowing(true);
      setInputVisible(false);
      setInputValue('');
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => {
        setShowing(false);
        setDecryptedContent(null);
        userTappedRef.current = false;
      }, 30000);
    } catch (err: any) {
      setError(userMessage(err, "Couldn't unlock this message. Check your master token and try again."));
    } finally {
      setLoading(false);
      userTappedRef.current = false;
    }
  }

  async function handleSubmitToken() {
    const trimmed = inputValue.trim();
    if (!trimmed) return;
    userTappedRef.current = true;
    await runDecrypt(trimmed);
  }

  // Showing decrypted content
  if (showing && decryptedContent !== null) {
    if (contentType === 'gif') {
      return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <img src={decryptedContent} alt="GIF" style={{ maxWidth: 220, maxHeight: 220, borderRadius: 10, display: 'block' }} />
          <span style={{ fontSize: '0.65rem', color: '#6b7280', fontStyle: 'italic' }}>Clears in 30s</span>
        </div>
      );
    }
    if (contentType === 'sticker') {
      const sticker = getSticker(decryptedContent.replace(/^sticker:/, ''));
      return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4, alignItems: isMine ? 'flex-end' : 'flex-start' }}>
          {sticker ? sticker.render() : <span style={{ fontSize: '0.82rem', color: '#6b7280' }}>[sticker]</span>}
          <span style={{ fontSize: '0.65rem', color: '#6b7280', fontStyle: 'italic' }}>Clears in 30s</span>
        </div>
      );
    }
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
        <span style={{ fontSize: '0.88rem', lineHeight: 1.5, whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
          <LinkifiedText text={decryptedContent} />
        </span>
        <span style={{ fontSize: '0.65rem', color: '#6b7280', fontStyle: 'italic' }}>
          Clears in 30s
        </span>
      </div>
    );
  }

  // Show decoy text — tapping triggers decrypt. Older rows may still carry the
  // server's old placeholder, which defeats the point of a decoy by advertising
  // that the message is encrypted; never render it.
  const displayText = isPlaceholderDecoy(decoyContent) ? '…' : (decoyContent || '…');

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      <div
        onClick={handleBubbleTap}
        style={{
          cursor: loading ? 'wait' : 'pointer',
          opacity: loading ? 0.7 : 1,
          display: 'flex',
          flexDirection: 'column',
          gap: 4,
        }}
      >
        <span style={{
          fontSize: '0.88rem',
          lineHeight: 1.5,
          whiteSpace: 'pre-wrap',
          wordBreak: 'break-word',
          color: 'var(--text-secondary)',
          userSelect: 'none',
        }}>
          {loading ? '…' : displayText}
        </span>
      </div>

      {inputVisible && !masterToken && (
        <div style={{ display: 'flex', gap: 6, marginTop: 2 }}>
          <input
            type="password"
            placeholder="Master token"
            value={inputValue}
            onChange={e => setInputValue(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter') handleSubmitToken(); }}
            style={{
              flex: 1,
              background: 'var(--input-field-bg)',
              border: '1px solid var(--border-color)',
              borderRadius: 8,
              color: 'var(--text-primary)',
              fontSize: '0.8rem',
              padding: '6px 10px',
            }}
            autoFocus
            onClick={e => e.stopPropagation()}
          />
          <button
            style={{
              background: 'var(--accent)',
              color: '#fff',
              fontSize: '0.75rem',
              borderRadius: 8,
              padding: '6px 12px',
              cursor: 'pointer',
              border: 'none',
            }}
            onClick={e => { e.stopPropagation(); handleSubmitToken(); }}
          >
            OK
          </button>
        </div>
      )}
      {error && <span style={{ fontSize: '0.72rem', color: '#ef4444' }}>{error}</span>}
    </div>
  );
}

// ── LockedContent ──────────────────────────────────────────────────────────────

interface LockedContentProps {
  apiToken: string;
  masterToken: string | null;
  onMasterTokenSaved: (t: string) => void;
  children: React.ReactNode;
}

export function LockedContent({ apiToken, masterToken, onMasterTokenSaved, children }: LockedContentProps) {
  const [showing, setShowing] = useState(false);
  const [inputVisible, setInputVisible] = useState(false);
  const [inputValue, setInputValue] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [countdown, setCountdown] = useState(30);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const countdownRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
      if (countdownRef.current) clearInterval(countdownRef.current);
    };
  }, []);

  function startHideTimer() {
    setCountdown(30);
    if (timerRef.current) clearTimeout(timerRef.current);
    if (countdownRef.current) clearInterval(countdownRef.current);
    timerRef.current = setTimeout(() => { setShowing(false); setInputVisible(false); }, 30000);
    countdownRef.current = setInterval(() => {
      setCountdown(c => {
        if (c <= 1) { if (countdownRef.current) clearInterval(countdownRef.current); return 0; }
        return c - 1;
      });
    }, 1000);
  }

  function handleTap() {
    if (showing || loading) return;
    if (masterToken) {
      setShowing(true);
      startHideTimer();
    } else {
      setInputVisible(v => !v);
    }
  }

  async function handleSubmit() {
    const trimmed = inputValue.trim();
    if (!trimmed) return;
    setLoading(true);
    setError(null);
    try {
      const valid = await confirmMasterToken(apiToken, trimmed);
      if (!valid) { setError('Invalid master token'); setLoading(false); return; }
      onMasterTokenSaved(trimmed);
      setInputVisible(false);
      setInputValue('');
      setShowing(true);
      startHideTimer();
    } catch {
      setError('Invalid master token');
    } finally {
      setLoading(false);
    }
  }

  if (showing) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
        {children}
        <span style={{ fontSize: '0.62rem', color: 'var(--text-muted)', fontStyle: 'italic' }}>
          Hides in {countdown}s
        </span>
      </div>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      <div
        onClick={handleTap}
        style={{ cursor: loading ? 'wait' : 'pointer', opacity: loading ? 0.7 : 1, display: 'flex', alignItems: 'center', gap: 6, padding: '2px 0' }}
      >
        <span style={{ fontSize: '0.82rem', color: 'var(--text-secondary)', userSelect: 'none' }}>
          {loading ? 'Verifying…' : 'Tap to view'}
        </span>
      </div>
      {inputVisible && (
        <div style={{ display: 'flex', gap: 6, marginTop: 2 }}>
          <input
            type="password"
            placeholder="Master token"
            value={inputValue}
            onChange={e => setInputValue(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter') handleSubmit(); }}
            style={{
              flex: 1,
              background: 'var(--input-field-bg)',
              border: '1px solid var(--border-color)',
              borderRadius: 8,
              color: 'var(--text-primary)',
              fontSize: '0.8rem',
              padding: '6px 10px',
            }}
            autoFocus
            onClick={e => e.stopPropagation()}
          />
          <button
            style={{ background: 'var(--accent)', color: '#fff', fontSize: '0.75rem', borderRadius: 8, padding: '6px 12px', cursor: 'pointer', border: 'none' }}
            onClick={e => { e.stopPropagation(); handleSubmit(); }}
          >OK</button>
        </div>
      )}
      {error && <span style={{ fontSize: '0.72rem', color: '#ef4444' }}>{error}</span>}
    </div>
  );
}

// ── Message bubble ─────────────────────────────────────────────────────────────

interface MessageBubbleProps {
  msg: ChatMessage;
  isMine: boolean;
  /** First message in a run from one sender: show avatar, name and time. */
  showHeader?: boolean;
  token: string;
  masterToken: string | null;
  onDecrypt: (masterToken: string, messageId: number) => Promise<string>;
  onMasterTokenSaved: (t: string) => void;
  onJoinMeeting: JoinMeetingHandler;
  replyToMsg?: ChatMessage | null;
  onReact: (emoji: string) => void;
  onReply: () => void;
  onForward: () => void;
  onPinToggle: () => void;
  onStarToggle: () => void;
  onEdit: () => void;
  onDelete: () => void;
  onTranslate: (text: string) => void;
  isStarred: boolean;
}

function MessageBubble({
  msg, isMine: isMineReal, showHeader = true, token, masterToken, onDecrypt, onMasterTokenSaved, onJoinMeeting,
  replyToMsg, onReact, onReply, onForward, onPinToggle, onStarToggle, onEdit, onDelete, onTranslate, isStarred,
}: MessageBubbleProps) {
  // Flat layout: every message is left-aligned on a neutral card, so the
  // visual "mine" styling is off. Ownership still drives edit, delete and
  // read receipts through isMineReal.
  const isMine = false;
  const ct = msg.content_type;
  const mediaId = msg.content;
  const [hovered, setHovered] = useState(false);
  const [revealedText, setRevealedText] = useState<string | null>(null);
  const [showInfo, setShowInfo] = useState(false);
  const [copyHint, setCopyHint] = useState<string | null>(null);

  function handleCopy() {
    const text = revealedText ?? (isEncrypted(ct) ? null : msg.content);
    if (!text) {
      setCopyHint('Unlock the message first');
    } else {
      navigator.clipboard.writeText(text).catch(() => {});
      setCopyHint('Copied');
    }
    setTimeout(() => setCopyHint(null), 1500);
  }

  const isTextish = !isMeeting(ct) && !isSelfCard(ct) && !isDocument(ct) && !isVoice(ct) && !isImage(ct) && !isMedia(ct);

  function handleTranslateClick() {
    const text = revealedText ?? (isEncrypted(ct) ? null : msg.content);
    if (!text) {
      setCopyHint('Unlock the message first');
      setTimeout(() => setCopyHint(null), 1500);
      return;
    }
    onTranslate(text);
  }

  if (msg.is_deleted) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: isMine ? 'flex-end' : 'flex-start', marginBottom: 4 }}>
        <div style={{ ...(isMine ? ms.bubbleMine : ms.bubbleTheirs), background: 'transparent', border: '1px dashed var(--border-color)' }}>
          <span style={{ fontSize: '0.82rem', fontStyle: 'italic', color: 'var(--text-muted)' }}>This message was deleted</span>
        </div>
      </div>
    );
  }

  let body: React.ReactNode;
  if (isSelfCard(ct)) {
    body = (
      <SelfCardBubble
        token={token}
        msg={msg}
        masterToken={masterToken}
        onDecrypt={onDecrypt}
        onMasterTokenSaved={onMasterTokenSaved}
      />
    );
  } else if (isMeeting(ct)) {
    body = <MeetingCard content={msg.content} senderUsername={msg.sender} isMine={isMineReal} onJoin={onJoinMeeting} />;
  } else if (isEncrypted(ct) || isGifOrSticker(ct)) {
    body = (
      <EncryptedBubble
        token={token}
        messageId={msg.id}
        decoyContent={msg.decoy_content || ''}
        masterToken={masterToken}
        isMine={isMine}
        onDecrypt={onDecrypt}
        onMasterTokenSaved={onMasterTokenSaved}
        onRevealed={setRevealedText}
        contentType={ct}
      />
    );
  } else if (isDocument(ct)) {
    body = (
      <DocumentBubble
        token={token}
        mediaId={mediaId}
        masterToken={masterToken}
        onMasterTokenSaved={onMasterTokenSaved}
      />
    );
  } else if (isVoice(ct)) {
    // Voice notes self-gate (decoy-first, no lock wrapper) — see VoiceBubble
    // inside MediaBubble.tsx. Sender and receiver both get the decoy until
    // the master token reveals the real note; there's no isMine bypass.
    body = (
      <MediaBubble
        token={token}
        mediaId={mediaId}
        contentType={ct}
        masterToken={masterToken}
        onMasterTokenSaved={onMasterTokenSaved}
        isMine={isMine}
        sender={msg.sender || '?'}
      />
    );
  } else if (isImage(ct) || isMedia(ct)) {
    // Photos/videos self-gate (decoy-first, no lock wrapper) — see
    // VisualMediaBubble inside MediaBubble.tsx, same model as voice notes above.
    body = (
      <MediaBubble
        token={token}
        mediaId={mediaId}
        contentType={ct}
        masterToken={masterToken}
        onMasterTokenSaved={onMasterTokenSaved}
      />
    );
  } else {
    body = (
      <LockedContent apiToken={token} masterToken={masterToken} onMasterTokenSaved={onMasterTokenSaved}>
        <span style={{ fontSize: '0.88rem', lineHeight: 1.5, whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
          <LinkifiedText text={msg.content} />
        </span>
      </LockedContent>
    );
  }

  const encryptedStyle: React.CSSProperties = isEncrypted(ct)
    ? { background: 'var(--bubble-theirs-bg)', border: '1px solid var(--border-color)' }
    : {};

  const sender = msg.sender || '?';
  return (
    <div
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      style={{ ...ms.row, marginTop: showHeader ? 14 : 2, background: hovered ? 'var(--item-hover)' : 'transparent' }}
    >
      <div style={ms.avatarCol}>
        {showHeader && <div style={{ ...ms.avatar, background: avatarTint(sender) }}>{initials(sender)}</div>}
      </div>
      <div style={ms.content}>
      {showHeader && (
        <div style={ms.header}>
          <span style={ms.senderName}>{sender}</span>
          <span style={ms.headerTime}>{fmtTime(msg.timestamp)}</span>
        </div>
      )}
      {hovered && (
        <div style={{ position: 'absolute', top: -14, right: 12, zIndex: 15 }}>
          <MessageMenuTrigger
            isMine={isMineReal}
            onReact={onReact}
            onReply={onReply}
            onForward={onForward}
            onCopy={handleCopy}
            onInfo={() => setShowInfo(v => !v)}
            onPinToggle={onPinToggle}
            onStarToggle={onStarToggle}
            onEdit={isMineReal ? onEdit : undefined}
            onDelete={onDelete}
            onTranslate={isTextish ? handleTranslateClick : undefined}
            isPinned={!!msg.is_pinned}
            isStarred={isStarred}
          />
        </div>
      )}

      {copyHint && (
        <div style={{ position: 'absolute', top: -30, [isMine ? 'right' : 'left']: 0, zIndex: 16, background: 'var(--bg-panel)', border: '1px solid var(--border-color)', borderRadius: 6, padding: '2px 8px', fontSize: '0.7rem', color: 'var(--text-secondary)' } as React.CSSProperties}>
          {copyHint}
        </div>
      )}

      {showInfo && (
        <div style={{
          position: 'absolute', top: '100%', marginTop: 4, [isMine ? 'right' : 'left']: 0, zIndex: 20,
          background: 'var(--bg-panel)', border: '1px solid var(--border-color)', borderRadius: 8,
          padding: 10, fontSize: '0.72rem', color: 'var(--text-secondary)', minWidth: 160, boxShadow: '0 6px 18px rgba(0,0,0,0.35)',
        } as React.CSSProperties}>
          <div>Sent: {new Date(msg.timestamp).toLocaleString()}</div>
          <div>Delivered: {msg.delivered ? 'Yes' : 'No'}</div>
          <div>Read: {msg.read ? 'Yes' : 'No'}</div>
          {msg.is_edited && <div>Edited</div>}
          <button onClick={() => setShowInfo(false)} style={{ marginTop: 6, background: 'transparent', border: 'none', color: 'var(--accent)', cursor: 'pointer', fontSize: '0.7rem', padding: 0 }}>Close</button>
        </div>
      )}

      {msg.forwarded_from_message_id && (
        <span style={{ fontSize: '0.65rem', color: 'var(--text-muted)', fontStyle: 'italic', marginBottom: 2 }}>Forwarded</span>
      )}

      {replyToMsg && (
        <div style={{
          fontSize: '0.72rem', color: 'var(--text-muted)', borderLeft: '2px solid var(--accent)',
          paddingLeft: 6, marginBottom: 3, maxWidth: '68%', opacity: 0.85,
        }}>
          <div style={{ fontWeight: 600 }}>{replyToMsg.sender}</div>
          <div style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {replyToMsg.is_deleted ? 'Message deleted' : (replyToMsg.decoy_content || '…')}
          </div>
        </div>
      )}

      <div style={isMine
        ? { ...ms.bubbleMine, ...encryptedStyle }
        : { ...ms.bubbleTheirs, ...encryptedStyle }
      }>
        {body}
      </div>

      <MessageReactionPills reactions={msg.reactions} onToggle={onReact} />

      <div style={{ display: 'flex', alignItems: 'center', gap: 3, marginTop: 2, minHeight: 0 }}>
        {msg.is_pinned && <span title="Pinned" style={{ display: 'inline-flex' }}><PinIcon size={11} color="var(--text-muted)" /></span>}
        {isStarred && <span title="Starred" style={{ display: 'inline-flex', color: '#f59e0b', fontSize: '0.72rem', lineHeight: 1 }}>★</span>}
        {msg.is_edited && <span style={{ fontSize: '0.65rem', color: 'var(--text-muted)', fontStyle: 'italic' }}>edited</span>}
        {!showHeader && <span style={ms.ts}>{fmtTime(msg.timestamp)}</span>}
        {isMineReal && <MsgStatusIcon delivered={msg.delivered} read={msg.read} />}
      </div>
      </div>
    </div>
  );
}

// ── Pending bubble (clock icon while sending) ──────────────────────────────────

export function PendingBubble({ content, timestamp, kind = 'text', filename }: { content: string; timestamp: string; kind?: PendingMsg['kind']; filename?: string }) {
  const isMedia = kind && kind !== 'text';
  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', margin: '2px 0', paddingLeft: 60 }}>
      <div style={{ ...ms.bubbleTheirs, opacity: 0.65, ...(isMedia ? { display: 'flex', alignItems: 'center', gap: 8 } : {}) }}>
        {isMedia ? (
          <>
            {kind === 'image' && <CameraIcon size={20} color="#9ca3af" />}
            {kind === 'document' && <PaperclipIconSvg size={20} color="#9ca3af" />}
            {kind === 'voice' && <MicIconSvg size={20} color="#9ca3af" />}
            <div style={{ display: 'flex', flexDirection: 'column' }}>
              <span style={{ fontSize: '0.85rem' }}>{filename || 'Attachment'}</span>
              <span style={{ fontSize: '0.72rem', opacity: 0.7 }}>Sending…</span>
            </div>
          </>
        ) : (
          <span style={{ fontSize: '0.88rem', lineHeight: 1.5, whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
            <LinkifiedText text={content} />
          </span>
        )}
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 3, marginTop: 3 }}>
        <span style={ms.ts}>{fmtTime(timestamp)}</span>
        <ClockSvgIcon />
      </div>
    </div>
  );
}

// ── Skeleton loader ────────────────────────────────────────────────────────────

function MessageSkeleton() {
  const items = [
    { mine: false, w: 180 },
    { mine: true, w: 120 },
    { mine: false, w: 240 },
    { mine: true, w: 160 },
    { mine: false, w: 200 },
  ];
  return (
    <>
      {items.map((it, i) => (
        <div key={i} style={{ display: 'flex', justifyContent: it.mine ? 'flex-end' : 'flex-start', marginBottom: 8 }}>
          <Shimmer w={it.w} h={40} r={14} />
        </div>
      ))}
    </>
  );
}

// ── Main ChatPanel ─────────────────────────────────────────────────────────────

// Fake pending message while sending — text, or a WhatsApp-style optimistic
// bubble for an in-flight image/document/voice upload.
export interface PendingMsg {
  localId: string;
  content: string;
  timestamp: string;
  kind?: 'text' | 'image' | 'document' | 'voice';
  filename?: string;
}

export default function ChatPanel({
  token, myUsername, partner, partnerOnline, masterToken, onMasterTokenSaved, onCall, onJoinMeeting, onBack,
  isMuted, isArchived, isLocked, onToggleMute, onToggleArchive, onToggleLock, onDeleteChat,
}: Props) {
  // The personal "You" chat: sender and recipient are both me.
  const isSelfChat = partner === myUsername;
  const people = usePeople(token);
  const partnerPerson = people[partner];
  const partnerAbout = aboutLineOf(partnerPerson);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [pending, setPending] = useState<PendingMsg[]>([]);
  const [loading, setLoading] = useState(true);
  const [text, setText] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [showMediaPicker, setShowMediaPicker] = useState(false);
  const [showContactInfo, setShowContactInfo] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [recording, setRecording] = useState(false);
  const [recSeconds, setRecSeconds] = useState(0);
  const [partnerTyping, setPartnerTyping] = useState(false);
  const typingExpiryRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [pendingDocFile, setPendingDocFile] = useState<File | null>(null);
  const [replyTarget, setReplyTarget] = useState<ChatMessage | null>(null);
  const [starredIds, setStarredIds] = useState<Set<number>>(new Set());
  const [editingMessage, setEditingMessage] = useState<ChatMessage | null>(null);
  const [forwardTarget, setForwardTarget] = useState<ChatMessage | null>(null);
  const [forwardError, setForwardError] = useState<string | null>(null);
  const [forwardBusy, setForwardBusy] = useState(false);

  const [copilotResult, setCopilotResult] = useState<{ title: string; loading: boolean; error: string | null; content: string | null } | null>(null);
  const [tokenGateOpen, setTokenGateOpen] = useState(false);
  const tokenGateResolveRef = useRef<((t: string | null) => void) | null>(null);
  const [replySuggestions, setReplySuggestions] = useState<string[] | null>(null);
  const [suggestLoading, setSuggestLoading] = useState(false);

  const bottomRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const recChunksRef = useRef<Blob[]>([]);
  const recTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const typingStopTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isTypingSent = useRef(false);

  // Load conversation
  const loadConversation = useCallback(async () => {
    try {
      const msgs = await getConversation(token, partner);
      setMessages(msgs);
      msgs
        .filter(m => m.sender === partner && !m.read)
        .forEach(m => markRead(token, m.id).catch(() => {}));
    } catch {
      // silently fail
    } finally {
      setLoading(false);
    }
  }, [token, partner]);

  useEffect(() => {
    setLoading(true);
    setMessages([]);
    loadConversation();
    getStarredMessages(token).then(list => setStarredIds(new Set(list.map(m => m.id)))).catch(() => {});
  }, [loadConversation]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  useEffect(() => {
    const handler = (msg: WsMessage) => {
      if (msg.type === 'connected') {
        // The socket just (re)connected. Messages sent while it was down were
        // never pushed, so catch up now instead of waiting for a chat reopen.
        loadConversation();
        return;
      }
      if (msg.type === 'new_message') {
        const sender = msg.data?.sender_username as string | undefined;
        if (sender === partner) {
          setPartnerTyping(false);
          loadConversation();
        }
      } else if (msg.type === 'typing') {
        const sender = (msg as any).sender as string | undefined;
        const isTyping = (msg as any).is_typing as boolean | undefined;
        if (sender === partner) {
          setPartnerTyping(!!isTyping);
          // A lost "stopped typing" event must not leave the label up forever.
          if (typingExpiryRef.current) clearTimeout(typingExpiryRef.current);
          typingExpiryRef.current = isTyping ? setTimeout(() => setPartnerTyping(false), 6000) : null;
        }
      } else if (msg.type === 'conversation_cleared') {
        const withUsername = msg.data?.with_username as string | undefined;
        if (withUsername === partner) setMessages([]);
      } else if (msg.type === 'message_deleted') {
        const mid = msg.data?.message_id as number | undefined;
        if (mid && !msg.data?.group_id) {
          setMessages(prev => prev.map(m => (m.id === mid ? { ...m, is_deleted: true } : m)));
        }
      }
    };
    presenceService.addListener(handler);
    return () => presenceService.removeListener(handler);
  }, [partner, loadConversation]);

  // Decrypt handler (called from EncryptedBubble). The master token only gates the
  // reveal in the UI — the actual decryption uses the device's private key.
  async function handleDecrypt(_mToken: string, messageId: number): Promise<string> {
    const msg = messages.find(m => m.id === messageId);
    if (!msg) throw new Error('Message not found');
    const kp = loadKeypair(myUsername);
    return decryptChatMessage(msg, kp?.privateKey ?? null, myUsername, kp?.deviceUuid ?? null);
  }

  // ── Copilot actions ──────────────────────────────────────────────────────────
  // Summarize/suggest-reply need bulk plaintext, which decryptChatMessage will
  // hand over on just the device key — no master token required. Gating these
  // behind ensureMasterToken() re-adds the ceremony so a device without the
  // token can't get a plaintext summary that bypasses deniability.

  function ensureMasterToken(): Promise<string | null> {
    if (masterToken) return Promise.resolve(masterToken);
    return new Promise(resolve => {
      tokenGateResolveRef.current = resolve;
      setTokenGateOpen(true);
    });
  }

  async function getRecentPlaintext(limit = 40): Promise<string[]> {
    const kp = loadKeypair(myUsername);
    const recent = messages.filter(m => !m.is_deleted && !isMeeting(m.content_type) && !isSelfCard(m.content_type)).slice(-limit);
    const lines: string[] = [];
    for (const m of recent) {
      const who = m.sender === myUsername ? 'You' : m.sender;
      if (isEncrypted(m.content_type)) {
        try {
          const text = await decryptChatMessage(m, kp?.privateKey ?? null, myUsername, kp?.deviceUuid ?? null);
          lines.push(`${who}: ${text}`);
        } catch {
          // skip messages this device can't decrypt
        }
      } else if (m.content && !isDocument(m.content_type) && !isVoice(m.content_type) && !isImage(m.content_type) && !isMedia(m.content_type)) {
        lines.push(`${who}: ${m.content}`);
      }
    }
    return lines;
  }

  async function handleSummarize() {
    const mt = await ensureMasterToken();
    if (!mt) return;
    setCopilotResult({ title: 'Thread summary', loading: true, error: null, content: null });
    try {
      const lines = await getRecentPlaintext();
      if (lines.length === 0) {
        setCopilotResult({ title: 'Thread summary', loading: false, error: 'Nothing to summarize yet.', content: null });
        return;
      }
      const summary = await summarizeThreadCopilot(token, lines.join('\n'));
      setCopilotResult({ title: 'Thread summary', loading: false, error: null, content: summary });
    } catch (err: any) {
      setCopilotResult({ title: 'Thread summary', loading: false, error: userMessage(err, "Couldn't summarize this thread. Please try again."), content: null });
    }
  }

  async function handleSuggestReply() {
    const lastFromPartner = [...messages].reverse().find(m => m.sender === partner && !m.is_deleted);
    if (!lastFromPartner) return;
    const mt = await ensureMasterToken();
    if (!mt) return;

    let contextText = lastFromPartner.content || '';
    if (isEncrypted(lastFromPartner.content_type)) {
      try {
        const kp = loadKeypair(myUsername);
        contextText = await decryptChatMessage(lastFromPartner, kp?.privateKey ?? null, myUsername, kp?.deviceUuid ?? null);
      } catch {
        setSendError('Could not decrypt that message to suggest a reply');
        return;
      }
    }
    setSuggestLoading(true);
    setReplySuggestions(null);
    try {
      const suggestions = await composeReplyCopilot(token, contextText);
      setReplySuggestions(suggestions);
    } catch (err: any) {
      setSendError(userMessage(err, "Copilot couldn't draft a reply. Please try again."));
    } finally {
      setSuggestLoading(false);
    }
  }

  async function handleClearChat() {
    if (!window.confirm(`Clear this entire conversation with ${partner}? This deletes it for both of you and can't be undone.`)) return;
    try {
      await clearConversation(token, partner);
      setMessages([]);
    } catch (err: any) {
      setSendError(userMessage(err, "Couldn't clear this conversation. Please try again."));
    }
  }

  async function handleTranslateMessage(text: string) {
    const target = window.prompt('Translate to which language?', 'English');
    if (!target || !target.trim()) return;
    setCopilotResult({ title: `Translation (${target.trim()})`, loading: true, error: null, content: null });
    try {
      const translated = await translateCopilot(token, text, target.trim());
      setCopilotResult({ title: `Translation (${target.trim()})`, loading: false, error: null, content: translated });
    } catch (err: any) {
      setCopilotResult({ title: `Translation (${target.trim()})`, loading: false, error: userMessage(err, "Couldn't translate this message. Please try again."), content: null });
    }
  }

  // ── Collaboration actions ────────────────────────────────────────────────────

  async function handleReact(messageId: number, emoji: string) {
    try {
      await toggleReaction(token, messageId, emoji);
      await loadConversation();
    } catch {
      // silently fail — reaction toggle isn't worth surfacing an error toast for
    }
  }

  async function handlePinToggle(msg: ChatMessage) {
    try {
      if (msg.is_pinned) await unpinMessage(token, msg.id);
      else await pinMessage(token, msg.id);
      await loadConversation();
    } catch {}
  }

  async function handleStarToggle(msg: ChatMessage) {
    const isStarred = starredIds.has(msg.id);
    try {
      if (isStarred) {
        await unstarMessage(token, msg.id);
        setStarredIds(prev => { const next = new Set(prev); next.delete(msg.id); return next; });
      } else {
        await starMessage(token, msg.id);
        setStarredIds(prev => new Set(prev).add(msg.id));
      }
    } catch {}
  }

  const [deleteTarget, setDeleteTarget] = useState<ChatMessage | null>(null);

  function handleDeleteMessage(msg: ChatMessage) {
    setDeleteTarget(msg);
  }

  async function confirmDelete(scope: DeleteScope) {
    const msg = deleteTarget;
    setDeleteTarget(null);
    if (!msg) return;
    try {
      await deleteMessage(token, msg.id, scope);
      if (scope === 'me') setMessages(prev => prev.filter(m => m.id !== msg.id));
      else setMessages(prev => prev.map(m => (m.id === msg.id ? { ...m, is_deleted: true } : m)));
      loadConversation();
    } catch (err: any) {
      setSendError(userMessage(err, "Couldn't delete that message. Please try again."));
    }
  }

  async function handleEditStart(msg: ChatMessage) {
    if (!masterToken) {
      setSendError('Unlock a message with your master token first, then edit it');
      return;
    }
    try {
      const plaintext = await handleDecrypt(masterToken, msg.id);
      setEditingMessage(msg);
      setReplyTarget(null);
      setText(plaintext);
    } catch (err: any) {
      setSendError(userMessage(err, "Couldn't open this message to edit it. Please try again."));
    }
  }

  async function handleForwardConfirm(targetUsername: string) {
    const target = forwardTarget;
    if (!target || !targetUsername) return;
    setForwardError(null);
    setForwardBusy(true);
    const ct = target.content_type;
    try {
      if (isImage(ct) || isMedia(ct) || isVoice(ct) || isDocument(ct)) {
        // Media isn't end-to-end encrypted client-side the way text is — it's
        // master-token-gated storage (see MediaBubble's reveal()). Forwarding
        // it is just moving the bytes to a new recipient, not a decrypt step,
        // so this never needed the master token at all.
        const blob = await downloadMedia(token, target.content);
        const filename = `forwarded${extensionForContentType(ct)}`;
        await uploadMedia(token, targetUsername, blob, ct, filename, undefined, target.id);
      } else {
        if (!masterToken) {
          setForwardError('Unlock this message with your master token first');
          return;
        }
        const plaintext = await handleDecrypt(masterToken, target.id);
        const deviceKeys = await buildRecipientKeys(
          token, [targetUsername, myUsername],
          `${targetUsername} has no linked devices with encryption keys yet`,
        );
        const { ciphertext, encryptedKeys, iv } = await encryptMessage(plaintext, deviceKeys);
        await sendText(token, targetUsername, ciphertext, {
          encryptedKey: JSON.stringify(encryptedKeys), iv, decoyContent: generateDecoy(),
          forwardedFromMessageId: target.id,
        });
      }
      setForwardTarget(null);
    } catch (err: any) {
      setForwardError(userMessage(err, "Couldn't forward that message. Please try again."));
    } finally {
      setForwardBusy(false);
    }
  }

  // ── Typing indicators ────────────────────────────────────────────────────────

  function sendTypingStart() {
    if (!isTypingSent.current) {
      isTypingSent.current = true;
      presenceService.send({ type: 'typing', recipient: partner, is_typing: true });
    }
    if (typingStopTimer.current) clearTimeout(typingStopTimer.current);
    typingStopTimer.current = setTimeout(sendTypingStop, 2000);
  }

  function sendTypingStop() {
    if (isTypingSent.current) {
      isTypingSent.current = false;
      presenceService.send({ type: 'typing', recipient: partner, is_typing: false });
    }
    if (typingStopTimer.current) { clearTimeout(typingStopTimer.current); typingStopTimer.current = null; }
  }

  // ── Send text ────────────────────────────────────────────────────────────────

  async function handleSend() {
    const trimmed = text.trim();
    if (!trimmed || isSending) return;
    sendTypingStop();
    setText('');
    setIsSending(true);

    const editTarget = editingMessage;
    const replyId = replyTarget?.id;
    setEditingMessage(null);
    setReplyTarget(null);

    const localId = `pending-${Date.now()}`;
    const pendingMsg: PendingMsg = { localId, content: trimmed, timestamp: new Date().toISOString() };
    if (!editTarget) setPending(prev => [...prev, pendingMsg]);

    try {
      // Wrap the AES key once per active device of the recipient AND of ourselves,
      // so every one of our devices can also read what we sent. The map is keyed by
      // device_uuid; each device unwraps its own entry.
      const deviceKeys = await buildRecipientKeys(
        token, [partner, myUsername],
        `${partner} has no linked devices with encryption keys yet`,
      );

      const { ciphertext, encryptedKeys, iv } = await encryptMessage(trimmed, deviceKeys);
      if (editTarget) {
        await editMessage(token, editTarget.id, ciphertext, {
          encryptedKey: JSON.stringify(encryptedKeys), iv, decoyContent: generateDecoy(),
        });
      } else {
        await sendText(token, partner, ciphertext, {
          encryptedKey: JSON.stringify(encryptedKeys),
          iv,
          decoyContent: generateDecoy(),
          replyToMessageId: replyId,
        });
      }
      setPending(prev => prev.filter(p => p.localId !== localId));
      await loadConversation();
    } catch (err: any) {
      setPending(prev => prev.filter(p => p.localId !== localId));
      setText(trimmed);
      if (editTarget) setEditingMessage(editTarget);
      setSendError(userMessage(err, "Couldn't send your message. Check your connection and try again."));
    } finally {
      setIsSending(false);
    }
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  }

  /** GIF/sticker share the exact same E2EE + decoy pipeline as text — only
   * the carried string (a GIF URL, or "sticker:<id>") and content_type differ. */
  async function handleSendSpecial(content: string, contentType: 'gif' | 'sticker') {
    if (isSending) return;
    setIsSending(true);
    try {
      const deviceKeys = await buildRecipientKeys(
        token, [partner, myUsername],
        `${partner} has no linked devices with encryption keys yet`,
      );
      const { ciphertext, encryptedKeys, iv } = await encryptMessage(content, deviceKeys);
      await sendText(token, partner, ciphertext, {
        encryptedKey: JSON.stringify(encryptedKeys),
        iv,
        decoyContent: generateDecoy(),
        contentType,
      });
      await loadConversation();
    } catch (err: any) {
      setSendError(userMessage(err, `Couldn't send that ${contentType}. Check your connection and try again.`));
    } finally {
      setIsSending(false);
    }
  }

  // ── File attach ──────────────────────────────────────────────────────────────

  async function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = '';
    const ct = file.type || 'application/octet-stream';
    // Documents get a decoy — ask which kind before uploading. Photos/videos
    // upload immediately, same as before.
    if (isDocument(ct)) {
      setPendingDocFile(file);
      return;
    }
    const localId = `pending-${Date.now()}`;
    setPending(prev => [...prev, { localId, content: '', timestamp: new Date().toISOString(), kind: 'image', filename: file.name }]);
    try {
      await uploadMedia(token, partner, file, ct, file.name);
      await loadConversation();
    } catch (err: any) {
      // Surface the failure instead of letting the bubble silently vanish.
      setSendError(userMessage(err, "Couldn't send that file. Check your connection and try again."));
    } finally {
      setPending(prev => prev.filter(p => p.localId !== localId));
    }
  }

  async function sendPendingDoc(kind?: DecoyKind) {
    const file = pendingDocFile;
    if (!file) return;
    setPendingDocFile(null);
    const ct = file.type || 'application/octet-stream';
    const localId = `pending-${Date.now()}`;
    setPending(prev => [...prev, { localId, content: '', timestamp: new Date().toISOString(), kind: 'document', filename: file.name }]);
    try {
      await uploadMedia(token, partner, file, ct, file.name, kind);
      await loadConversation();
    } catch (err: any) {
      // Previously swallowed — a failed document upload just disappeared with no
      // explanation. Show why so it's actionable.
      setSendError(userMessage(err, "Couldn't send that document. Check your connection and try again."));
    } finally {
      setPending(prev => prev.filter(p => p.localId !== localId));
    }
  }

  // ── Voice recording ──────────────────────────────────────────────────────────

  async function startRecording() {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      recChunksRef.current = [];
      const rec = new MediaRecorder(stream);
      recorderRef.current = rec;
      rec.ondataavailable = e => { if (e.data.size) recChunksRef.current.push(e.data); };
      rec.start(100);
      setRecording(true);
      setRecSeconds(0);
      recTimerRef.current = setInterval(() => setRecSeconds(s => s + 1), 1000);
    } catch {
      // mic not available
    }
  }

  async function stopRecording() {
    if (!recorderRef.current) return;
    if (recTimerRef.current) { clearInterval(recTimerRef.current); recTimerRef.current = null; }
    setRecording(false);
    setRecSeconds(0);

    await new Promise<void>(resolve => {
      recorderRef.current!.onstop = () => resolve();
      recorderRef.current!.stop();
      recorderRef.current!.stream.getTracks().forEach(t => t.stop());
    });

    const blob = new Blob(recChunksRef.current, { type: 'audio/webm' });
    recChunksRef.current = [];
    recorderRef.current = null;

    if (blob.size > 0) {
      const localId = `pending-${Date.now()}`;
      setPending(prev => [...prev, { localId, content: '', timestamp: new Date().toISOString(), kind: 'voice', filename: 'Voice message' }]);
      try {
        await uploadMedia(token, partner, blob, 'audio/webm', 'voice_note.webm');
        await loadConversation();
      } catch {
        // silently fail
      } finally {
        setPending(prev => prev.filter(p => p.localId !== localId));
      }
    }
  }

  function toggleRecording() {
    if (recording) {
      stopRecording();
    } else {
      startRecording();
    }
  }

  const fmtRec = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

  // ── Render ───────────────────────────────────────────────────────────────────

  return (
    <div className="chat-panel" style={cs.root}>

      {/* Header */}
      <div className="chat-header" style={cs.header}>
        <div className="chat-header-identity" style={cs.headerLeft}>
          {onBack && (
            <button onClick={onBack} style={cs.backBtn} title="Back to conversations" aria-label="Back">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M19 12H5M12 19l-7-7 7-7" />
              </svg>
            </button>
          )}
          <button
            onClick={() => { if (!isSelfChat) setShowContactInfo(true); }}
            style={{ display: 'flex', alignItems: 'center', gap: 10, background: 'transparent', border: 'none', cursor: 'pointer', padding: 0, textAlign: 'left' }}
            title="Contact info"
          >
          {isSelfChat ? (
            <div style={{ ...cs.avatar, background: 'var(--accent, #c0392b)', color: '#fff' }}><SelfChatGlyph /></div>
          ) : (
            <PersonAvatar username={partner} label={firstNameOf(partnerPerson, partner)} hasPicture={partnerPerson?.has_profile_picture} size={40} />
          )}
          <div>
            <div style={cs.partnerName}>{isSelfChat ? 'You' : partner}</div>
            {isSelfChat ? (
              <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)', marginTop: 2 }}>
                Notes, meeting recordings and notes · only you can read this
              </div>
            ) : partnerTyping ? (
              <div style={{ display: 'flex', alignItems: 'center', gap: 5, marginTop: 2 }}>
                <TypingDots />
                <span style={{ fontSize: '0.72rem', color: '#25d366', fontStyle: 'italic' }}>typing…</span>
              </div>
            ) : (
              <div style={cs.partnerStatus} title={partnerOnline ? 'online' : 'offline'}>
                <div style={{ width: 7, height: 7, borderRadius: '50%', flexShrink: 0, background: partnerOnline ? '#25d366' : '#6b7280', boxShadow: partnerOnline ? '0 0 5px #25d366' : 'none' }} />
                {partnerAbout ? (
                  <span style={{ fontSize: '0.72rem', color: 'var(--text-secondary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: 320 }}>
                    {partnerAbout}
                  </span>
                ) : (
                  <span style={{ fontSize: '0.72rem', color: partnerOnline ? '#25d366' : '#6b7280' }}>
                    {partnerOnline ? 'online' : 'offline'}
                  </span>
                )}
              </div>
            )}
          </div>
          </button>
        </div>
        {/* Call buttons */}
        <div className="chat-header-actions" style={{ display: 'flex', gap: 6 }}>
          <button onClick={handleClearChat} style={cs.callBtn} title="Clear chat">
            <TrashIcon />
          </button>
          <button onClick={handleSummarize} style={cs.callBtn} title="Summarize thread">
            <SparkleIcon size={17} color="#9ca3af" />
          </button>
          {!isSelfChat && (<>
          <button onClick={() => onCall(partner, 'audio')} style={cs.callBtn} title="Voice call">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#9ca3af" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07A19.5 19.5 0 0 1 4.69 12a19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 3.6 1h3a2 2 0 0 1 2 1.72c.127.96.361 1.903.7 2.81a2 2 0 0 1-.45 2.11L7.91 8.64a16 16 0 0 0 6 6l.95-.95a2 2 0 0 1 2.11-.45c.907.339 1.85.573 2.81.7A2 2 0 0 1 22 16.92z"/>
            </svg>
          </button>
          <button onClick={() => onCall(partner, 'video')} style={cs.callBtn} title="Video call">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#9ca3af" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M15 10l4.553-2.553A1 1 0 0 1 21 8.382v7.236a1 1 0 0 1-1.447.894L15 14M3 8a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>
            </svg>
          </button>
          </>)}
        </div>
      </div>

      {/* Messages area */}
      <div className="chat-messages" style={cs.messagesArea}>
        {loading ? (
          <MessageSkeleton />
        ) : messages.length === 0 && pending.length === 0 ? (
          <div style={cs.emptyChat}>
            <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="#374151" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
              <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
            </svg>
            <p style={{ color: '#6b7280', fontSize: '0.85rem', marginTop: 8, textAlign: 'center', maxWidth: 320 }}>
              {isSelfChat
                ? 'Your private space. Jot notes to yourself — meeting recordings and meeting notes land here too, locked like every other chat.'
                : 'No messages yet. Say hello!'}
            </p>
          </div>
        ) : (
          <>
            {messages.map((msg, i) => {
              const showSep = i === 0 || !isSameDay(msg.timestamp, messages[i - 1].timestamp);
              const prev = messages[i - 1];
              const showHeader = showSep || !prev || prev.sender !== msg.sender
                || new Date(msg.timestamp).getTime() - new Date(prev.timestamp).getTime() > 5 * 60_000;
              return (
                <React.Fragment key={msg.id}>
                  {showSep && <DateSeparator ts={msg.timestamp} />}
                  <MessageBubble
                    msg={msg}
                    showHeader={showHeader}
                    isMine={msg.sender === myUsername}
                    token={token}
                    masterToken={masterToken}
                    onDecrypt={handleDecrypt}
                    onMasterTokenSaved={onMasterTokenSaved}
                    onJoinMeeting={onJoinMeeting}
                    replyToMsg={msg.reply_to_message_id ? messages.find(m => m.id === msg.reply_to_message_id) ?? null : null}
                    onReact={emoji => handleReact(msg.id, emoji)}
                    onReply={() => { setReplyTarget(msg); setEditingMessage(null); }}
                    onForward={() => { setForwardTarget(msg); setForwardError(null); }}
                    onPinToggle={() => handlePinToggle(msg)}
                    onStarToggle={() => handleStarToggle(msg)}
                    isStarred={starredIds.has(msg.id)}
                    onEdit={() => handleEditStart(msg)}
                    onDelete={() => handleDeleteMessage(msg)}
                    onTranslate={text => handleTranslateMessage(text)}
                  />
                </React.Fragment>
              );
            })}
            {pending.map(p => (
              <PendingBubble key={p.localId} content={p.content} timestamp={p.timestamp} kind={p.kind} filename={p.filename} />
            ))}
          </>
        )}
        <div ref={bottomRef} />
      </div>

      {sendError && (
        <div style={{
          padding: '8px 16px',
          background: 'rgba(239,68,68,0.12)',
          borderTop: '1px solid rgba(239,68,68,0.3)',
          color: '#fca5a5',
          fontSize: '0.78rem',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: 12,
        }}>
          <span>{sendError}</span>
          <button
            onClick={() => setSendError(null)}
            style={{ background: 'none', border: 'none', color: '#fca5a5', cursor: 'pointer', display: 'flex' }}
          >
            <CloseIcon size={14} color="#fca5a5" />
          </button>
        </div>
      )}

      {pendingDocFile && (
        <div style={{
          padding: '10px 16px',
          background: 'var(--bg-card)',
          borderTop: '1px solid var(--border-color)',
          display: 'flex',
          flexDirection: 'column',
          gap: 8,
        }}>
          <span style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>
            Decoy for "{pendingDocFile.name}":
          </span>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {DECOY_KIND_LABELS.map(([kind, label]) => (
              <button
                key={kind}
                onClick={() => sendPendingDoc(kind)}
                style={cs.decoyKindBtn}
              >
                {label}
              </button>
            ))}
            <button onClick={() => sendPendingDoc()} style={cs.decoyKindBtn}>
              Random
            </button>
            <button
              onClick={() => setPendingDocFile(null)}
              style={{ ...cs.decoyKindBtn, color: '#ef4444', border: '1px solid rgba(239,68,68,0.4)' }}
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {(suggestLoading || replySuggestions) && (
        <div style={{
          display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap',
          padding: '8px 16px', background: 'var(--bg-card)', borderTop: '1px solid var(--border-color)',
        }}>
          {suggestLoading ? (
            <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>Copilot is drafting replies…</span>
          ) : (
            <>
              {replySuggestions!.map((s, i) => (
                <button
                  key={i}
                  onClick={() => { setText(s); setReplySuggestions(null); }}
                  style={{ background: 'var(--input-field-bg)', border: '1px solid var(--border-color)', borderRadius: 14, color: 'var(--text-primary)', padding: '6px 12px', fontSize: '0.78rem', cursor: 'pointer', maxWidth: 260, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                >
                  {s}
                </button>
              ))}
              <button
                onClick={() => setReplySuggestions(null)}
                style={{ background: 'transparent', border: 'none', color: 'var(--text-muted)', cursor: 'pointer', display: 'flex' }}
              ><CloseIcon size={14} color="var(--text-muted)" /></button>
            </>
          )}
        </div>
      )}

      {(replyTarget || editingMessage) && (
        <div style={{
          display: 'flex', alignItems: 'center', justifyContent: 'space-between',
          padding: '8px 16px', background: 'var(--bg-card)', borderTop: '1px solid var(--border-color)',
        }}>
          <div style={{ borderLeft: '2px solid var(--accent)', paddingLeft: 8, minWidth: 0 }}>
            <div style={{ fontSize: '0.72rem', fontWeight: 600, color: 'var(--accent)' }}>
              {editingMessage ? 'Editing message' : `Replying to ${replyTarget?.sender}`}
            </div>
            {replyTarget && (
              <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {replyTarget.decoy_content || '…'}
              </div>
            )}
          </div>
          <button
            onClick={() => { setReplyTarget(null); setEditingMessage(null); setText(''); }}
            style={{ background: 'transparent', border: 'none', color: 'var(--text-muted)', cursor: 'pointer', display: 'flex' }}
          ><CloseIcon size={14} color="var(--text-muted)" /></button>
        </div>
      )}

      {forwardTarget && (
        <ForwardRecipientPicker
          token={token}
          onCancel={() => setForwardTarget(null)}
          onConfirm={handleForwardConfirm}
          busy={forwardBusy}
          error={forwardError}
        />
      )}

      {/* Input bar */}
      <div className="chat-input-bar" style={{ ...cs.inputBar, position: 'relative' }}>
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*,video/*,application/pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.csv,.zip,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          style={{ display: 'none' }}
          onChange={handleFileChange}
        />

        {showMediaPicker && (
          <MediaPicker
            token={token}
            anchorStyle={{ bottom: 52, left: 0 }}
            onClose={() => setShowMediaPicker(false)}
            onPickEmoji={emoji => setText(t => t + emoji)}
            onPickGif={(gif: GifResult) => { setShowMediaPicker(false); handleSendSpecial(gif.url, 'gif'); }}
            onPickSticker={stickerId => { setShowMediaPicker(false); handleSendSpecial(`sticker:${stickerId}`, 'sticker'); }}
          />
        )}
        <div style={cs.composer}>
          <div style={cs.toolbar}>
            <button style={cs.iconBtn} onClick={() => setShowMediaPicker(v => !v)} title="Emoji, GIFs & stickers">
              <SmileyIcon />
            </button>
            <button style={cs.iconBtn} onClick={() => fileInputRef.current?.click()} title="Attach file">
              <PaperclipIconSvg size={18} color="var(--text-secondary)" />
            </button>
            <button
              style={{ ...cs.iconBtn, color: recording ? '#ef4444' : 'var(--text-secondary)' }}
              onClick={toggleRecording}
              title={recording ? 'Stop recording' : 'Record voice note'}
            >
              {recording ? <StopIcon /> : <MicIconSvg size={18} color={recording ? '#ef4444' : 'var(--text-secondary)'} />}
            </button>
            <span style={cs.toolbarDivider} />
            <button style={cs.iconBtn} onClick={handleSuggestReply} disabled={suggestLoading} title="Suggest a reply">
              <SparkleIcon size={17} color="var(--text-secondary)" />
            </button>
          </div>
          <div style={{ display: 'flex', alignItems: 'flex-end', gap: 8 }}>
            {recording ? (
              <div style={cs.recIndicator}>
                <div style={cs.recDot} />
                <span style={{ fontSize: '0.83rem', color: '#ef4444', fontWeight: 600 }}>
                  Recording {fmtRec(recSeconds)}
                </span>
              </div>
            ) : (
              <textarea
                style={cs.textInput}
                placeholder={`Message ${partner}`}
                value={text}
                onChange={e => { setText(e.target.value); sendTypingStart(); }}
                onKeyDown={handleKeyDown}
                rows={1}
              />
            )}
            <button
              style={{ ...cs.sendBtn, opacity: text.trim() && !recording ? 1 : 0.35, cursor: text.trim() && !recording ? 'pointer' : 'default' }}
              onClick={handleSend}
              disabled={isSending || !text.trim() || recording}
              title="Send"
            >
              <SendIcon />
            </button>
          </div>
        </div>
      </div>

      {deleteTarget && (
        <DeleteMessageDialog
          isMine={deleteTarget.sender === myUsername}
          canDeleteForEveryone={deleteTarget.sender === myUsername && !deleteTarget.is_deleted}
          onPick={confirmDelete}
          onCancel={() => setDeleteTarget(null)}
        />
      )}

      {tokenGateOpen && (
        <MasterTokenPromptModal
          token={token}
          onConfirmed={mt => {
            onMasterTokenSaved(mt);
            setTokenGateOpen(false);
            tokenGateResolveRef.current?.(mt);
            tokenGateResolveRef.current = null;
          }}
          onCancel={() => {
            setTokenGateOpen(false);
            tokenGateResolveRef.current?.(null);
            tokenGateResolveRef.current = null;
          }}
        />
      )}

      {copilotResult && (
        <CopilotResultModal
          title={copilotResult.title}
          loading={copilotResult.loading}
          error={copilotResult.error}
          content={copilotResult.content}
          onClose={() => setCopilotResult(null)}
        />
      )}

      {showContactInfo && (
        <ContactInfoPanel
          token={token}
          username={partner}
          online={partnerOnline}
          mediaCount={messages.filter(m => isImage(m.content_type) || isMedia(m.content_type)).length}
          starredCount={starredIds.size}
          isMuted={!!isMuted}
          isArchived={!!isArchived}
          isLocked={!!isLocked}
          onCall={type => { setShowContactInfo(false); onCall(partner, type); }}
          onToggleMute={onToggleMute}
          onToggleArchive={onToggleArchive}
          onToggleLock={onToggleLock}
          onDeleteChat={() => { onDeleteChat?.(); setShowContactInfo(false); }}
          onClose={() => setShowContactInfo(false)}
        />
      )}
    </div>
  );
}

// ── Icons ──────────────────────────────────────────────────────────────────────

function ClockSvgIcon() {
  return (
    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="#4b5563" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="10"/>
      <polyline points="12 6 12 12 16 14"/>
    </svg>
  );
}

function MsgStatusIcon({ delivered, read }: { delivered: boolean; read: boolean }) {
  if (read) {
    return (
      <svg width="18" height="11" viewBox="0 0 26 14" fill="none">
        <polyline points="1,7 5,11 13,1" stroke="#ef4444" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"/>
        <polyline points="7,7 11,11 19,1" stroke="#ef4444" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"/>
      </svg>
    );
  }
  return (
    <svg width="13" height="11" viewBox="0 0 16 14" fill="none">
      <polyline points="1,7 6,12 15,1" stroke={delivered ? '#6b7280' : '#4b5563'} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"/>
    </svg>
  );
}

function TypingDots() {
  return (
    <div style={{ display: 'flex', gap: 3, alignItems: 'center' }}>
      {[0, 1, 2].map(i => (
        <div key={i} style={{
          width: 5, height: 5, borderRadius: '50%', background: '#25d366',
          animation: `pulse 1.2s ease-in-out ${i * 0.2}s infinite`,
        }} />
      ))}
    </div>
  );
}

function StopIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" stroke="none">
      <rect x="4" y="4" width="16" height="16" rx="2" />
    </svg>
  );
}

function SendIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <line x1="22" y1="2" x2="11" y2="13" />
      <polygon points="22 2 15 22 11 13 2 9 22 2" />
    </svg>
  );
}

// ── Styles ─────────────────────────────────────────────────────────────────────

export const ms: Record<string, React.CSSProperties> = {
  row: { display: 'flex', gap: 12, padding: '2px 12px', borderRadius: 10, position: 'relative', transition: 'background 0.1s' },
  avatarCol: { width: 36, flexShrink: 0 },
  avatar: {
    width: 36, height: 36, borderRadius: '50%', color: '#fff', display: 'flex', alignItems: 'center',
    justifyContent: 'center', fontWeight: 700, fontSize: '0.72rem',
  },
  content: { flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', alignItems: 'flex-start' },
  header: { display: 'flex', alignItems: 'baseline', gap: 8, marginBottom: 4 },
  senderName: { fontSize: '0.92rem', fontWeight: 650, color: 'var(--text-primary)' },
  headerTime: { fontSize: '0.78rem', color: 'var(--text-muted)' },
  // Shared with GroupPanel's composer.
  composer: {
    display: 'flex', flexDirection: 'column', gap: 4, border: '1.5px solid var(--border-color)', borderRadius: 14,
    padding: '6px 8px 8px 8px', background: 'var(--input-field-bg)', boxShadow: '0 1px 2px rgba(0,0,0,0.04)', flex: 1,
  },
  toolbar: { display: 'flex', alignItems: 'center', gap: 2, paddingBottom: 4, borderBottom: '1px solid var(--border-color)' },
  toolbarDivider: { width: 1, height: 18, background: 'var(--border-color)', margin: '0 6px' },
  bubbleMine: {
    background: 'var(--bubble-theirs-bg)',
    borderRadius: 10,
    padding: '8px 12px',
    maxWidth: '85%',
    color: 'var(--bubble-theirs-text)',
    wordBreak: 'break-word',
  },
  bubbleTheirs: {
    background: 'var(--bubble-theirs-bg)',
    borderRadius: 10,
    padding: '8px 12px',
    maxWidth: '85%',
    color: 'var(--bubble-theirs-text)',
    wordBreak: 'break-word',
  },
  ts: {
    fontSize: '0.67rem',
    color: 'var(--text-muted)',
    marginTop: 3,
    marginLeft: 4,
    marginRight: 4,
  },
};

const cs: Record<string, React.CSSProperties> = {
  root: {
    display: 'flex',
    flexDirection: 'column',
    height: '100%',
    overflow: 'hidden',
    background: 'var(--chat-bg)',
  },

  header: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: '12px 24px',
    minHeight: 64,
    borderBottom: '1px solid var(--border-color)',
    background: 'var(--header-bg)',
    flexShrink: 0,
  },
  headerLeft: {
    display: 'flex',
    alignItems: 'center',
    gap: 12,
  },
  backBtn: {
    background: 'transparent',
    border: 'none',
    color: 'var(--text-secondary)',
    cursor: 'pointer',
    padding: 4,
    borderRadius: 8,
    display: 'flex',
    alignItems: 'center',
    flexShrink: 0,
  },
  avatar: {
    width: 34,
    height: 34,
    borderRadius: '50%',
    background: 'var(--accent)',
    color: '#fff',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    fontWeight: 700,
    fontSize: '0.85rem',
    flexShrink: 0,
  },
  partnerName: {
    fontSize: '0.92rem',
    fontWeight: 700,
    color: 'var(--text-primary)',
  },
  partnerStatus: {
    display: 'flex',
    alignItems: 'center',
    gap: 5,
    marginTop: 2,
  },

  messagesArea: {
    flex: 1,
    overflowY: 'auto',
    padding: '12px 12px 16px',
    display: 'flex',
    flexDirection: 'column',
    gap: 2,
    background: 'var(--chat-bg)',
    backgroundImage: 'var(--chat-bg-image)',
    backgroundSize: '512px 512px',
    backgroundRepeat: 'repeat',
  },
  emptyChat: {
    flex: 1,
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 80,
  },

  inputBar: {
    padding: '8px 24px 20px',
    background: 'var(--input-bar-bg)',
    flexShrink: 0,
  },
  composer: {
    display: 'flex',
    flexDirection: 'column',
    gap: 4,
    border: '1.5px solid var(--border-color)',
    borderRadius: 14,
    padding: '6px 8px 8px 8px',
    background: 'var(--input-field-bg)',
    boxShadow: '0 1px 2px rgba(0,0,0,0.04)',
  },
  toolbar: {
    display: 'flex',
    alignItems: 'center',
    gap: 2,
    paddingBottom: 4,
    borderBottom: '1px solid var(--border-color)',
  },
  toolbarDivider: { width: 1, height: 18, background: 'var(--border-color)', margin: '0 6px' },
  textInput: {
    flex: 1,
    background: 'transparent',
    border: 'none',
    color: 'var(--text-primary)',
    fontSize: '0.92rem',
    padding: '8px 6px',
    resize: 'none',
    lineHeight: 1.45,
    maxHeight: 160,
    overflowY: 'auto',
    fontFamily: 'inherit',
  },
  iconBtn: {
    background: 'transparent',
    color: 'var(--text-secondary)',
    padding: 7,
    borderRadius: 8,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
    transition: 'color 0.15s',
    border: 'none',
  },
  decoyKindBtn: {
    background: 'var(--input-field-bg)',
    border: '1px solid var(--border-color)',
    borderRadius: 8,
    color: 'var(--text-primary)',
    fontSize: '0.78rem',
    padding: '6px 12px',
    cursor: 'pointer',
  },
  sendBtn: {
    background: 'var(--accent)',
    color: '#fff',
    width: 36,
    height: 36,
    borderRadius: 10,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
    transition: 'background 0.15s',
    border: 'none',
  },
  recIndicator: {
    flex: 1,
    display: 'flex',
    alignItems: 'center',
    gap: 10,
    padding: '8px 6px',
  },
  callBtn: {
    background: 'transparent',
    border: 'none',
    borderRadius: '50%',
    width: 36,
    height: 36,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    cursor: 'pointer',
    transition: 'background 0.15s',
  },
  recDot: {
    width: 10,
    height: 10,
    borderRadius: '50%',
    background: '#ef4444',
    animation: 'pulse 1s infinite',
    flexShrink: 0,
  },
};

function SelfChatGlyph() {
  return (
    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z" />
    </svg>
  );
}
