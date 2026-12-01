import { useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { Room, RoomEvent, Track, RemoteParticipant, TrackPublication, Participant, DisconnectReason } from 'livekit-client';
import { CloseIcon as SharedCloseIcon } from './Icons';
import {
  getUsers, conferenceInvite as apiConferenceInvite, conferenceLeave, Contact,
  getWaitingRoom, admitFromWaitingRoom, denyFromWaitingRoom, WaitingParticipant,
  muteConferenceParticipant, getMyOrgPrivileges,
  startConferenceRecording, stopConferenceRecording,
  sendWhiteboardOpen, sendWhiteboardClose,
  requestRemoteControl, respondRemoteControl, endRemoteControl, relayRustdeskSession,
  startBreakoutRooms, autoBreakoutRooms, endBreakoutRooms,
} from '../services/api';
import { presenceService, WsMessage } from '../services/presence';
import WhiteboardModal from './WhiteboardModal';
import MeetingChatPanel from './MeetingChatPanel';
import { userMessage } from '../services/errors';
import MeetingNotesPanel from './MeetingNotesPanel';
import './meeting.css';
import { CaptionsOverlay, TranscriptDrawer, useLiveCaptions } from './LiveCaptions';
import { loadMediaPrefs } from '../services/mediaPrefs';
import {
  connectRoomWithRetry, CancelledJoin, ConnectPhase, connectFailureMessage, isFatalJoinError, isFinalDisconnect,
} from '../services/livekitConnect';

// Group video via self-hosted LiveKit — the SFU room every group call (2+
// people) now renders through, replacing the old mesh-WebRTC conference path
// (mesh's O(n^2) cost capped calls at 4; LiveKit doesn't have that ceiling).
// This is the "home" for all in-call tools: gallery grid, mute/camera,
// participants list, adding someone new mid-call, and leaving.
// Breakout rooms / together-mode / recording / captions are explicitly out
// of scope for this round.

interface Tile {
  identity: string;
  displayName: string;
  isLocal: boolean;
  isSpeaking: boolean;
  micOn: boolean;
  camOn: boolean;
  isScreenShare?: boolean;
}

const SCREEN_SHARE_SUFFIX = '::screen';

interface FloatingReaction {
  id: number;
  emoji: string;
  from: string;
}

const REACTION_EMOJIS = ['👍', '❤️', '😂', '👏', '🎉', '😮'];

export default function GalleryView({
  token,
  conferenceId,
  onClose,
  initialMicOn = true,
  // Fails safe: a caller that forgets to pass this should not silently turn
  // an audio call into a video one for everyone in the room.
  initialCamOn = false,
  displayName,
  myUsername,
  masterToken,
  onMasterTokenSaved,
  minimized = false,
  onMinimize,
  onMaximize,
  title,
  isAdHocCall = false,
}: {
  token: string;
  conferenceId: number;
  onClose: () => void;
  initialMicOn?: boolean;
  initialCamOn?: boolean;
  displayName?: string;
  myUsername: string;
  masterToken: string | null;
  onMasterTokenSaved: (t: string) => void;
  minimized?: boolean;
  onMinimize?: () => void;
  onMaximize?: () => void;
  /** Header label, e.g. "Group voice call · Ops". Defaults to "Group Video". */
  title?: string;
  /** A 1:1 call that picked up a third participant, not a Meeting someone
   * explicitly started. Same room/transport (tiles, screen share, mic/cam) —
   * just without meeting-only chrome (breakout rooms, waiting room/admit)
   * that makes an ordinary call feel like it turned into a different app. */
  isAdHocCall?: boolean;
}) {
  const roomRef = useRef<Room | null>(null);
  const [tiles, setTiles] = useState<Record<string, Tile>>({});
  const [error, setError] = useState<string | null>(null);
  const [connecting, setConnecting] = useState(true);
  // Where the join is: which attempt, and whether we're between tries.
  const [joinPhase, setJoinPhase] = useState<ConnectPhase | null>(null);
  // Bumped to tear the room down and join again (after a drop, or Try again).
  const [rejoinKey, setRejoinKey] = useState(0);
  // Media dropped mid-call and LiveKit is putting it back.
  const [reconnecting, setReconnecting] = useState(false);
  // Set when the last failure can still be fixed by trying again.
  const [retryable, setRetryable] = useState(false);
  const [sessionKind, setSessionKind] = useState<string | null>(isAdHocCall ? 'call' : null);
  const [sessionCallType, setSessionCallType] = useState<'voice' | 'video' | null>(null);
  // Meeting chrome (waiting room, breakouts, chat, whiteboard, recording)
  // only after the server says this room is a meeting. A call that forgot to
  // pass isAdHocCall still corrects itself when the LiveKit token comes back.
  const adHoc = sessionKind != null && sessionKind !== 'meeting';
  const showMeetingChrome = sessionKind === 'meeting';
  const serverMediaApplied = useRef(false);
  const [micOn, setMicOn] = useState(initialMicOn);
  const [camOn, setCamOn] = useState(initialCamOn);
  // Mirrors of the two above for the room-(re)connect effect below, which
  // intentionally doesn't depend on micOn/camOn (it would reconnect on every
  // mute toggle otherwise) but still needs their current value — not the
  // original initialMicOn/initialCamOn props — every time it reconnects,
  // including a breakout-room hop. Using the stale initial props there was
  // silently re-enabling the mic/camera on every breakout start/end.
  const micOnRef = useRef(initialMicOn);
  const camOnRef = useRef(initialCamOn);
  const cameraChangeInProgress = useRef(false);
  useEffect(() => { micOnRef.current = micOn; }, [micOn]);
  useEffect(() => { camOnRef.current = camOn; }, [camOn]);
  const [screenSharing, setScreenSharing] = useState(false);
  const [showReactionPicker, setShowReactionPicker] = useState(false);
  const [floatingReactions, setFloatingReactions] = useState<FloatingReaction[]>([]);
  // Remote control (in-meeting "request access to control someone's PC"):
  // controllingUsername = I've been approved to control that person's screen.
  // controlledByUsername = I approved that person to control MY screen —
  // real input injection only happens on the other machine, gated there by
  // its own control_session_active Rust state (see inject_remote_input).
  const [controllingUsername, setControllingUsername] = useState<string | null>(null);
  const [controlledByUsername, setControlledByUsername] = useState<string | null>(null);
  const [pendingControlRequestFrom, setPendingControlRequestFrom] = useState<string | null>(null);
  const [controlRequestBusy, setControlRequestBusy] = useState(false);
  const [controlError, setControlError] = useState<string | null>(null);
  const [showControlPanel, setShowControlPanel] = useState(false);
  const videoRefs = useRef<Record<string, HTMLVideoElement | null>>({});
  // Whichever happens first — the track publishing, or the tile's <video>
  // element mounting — completes the attach. Without this, a track that
  // publishes before its tile has rendered (common for the LOCAL camera,
  // which publishes right after the tile is added to state) never gets
  // attached: remote participants still see it fine via their own
  // TrackSubscribed, but the local preview stays blank.
  const trackRefs = useRef<Record<string, Track>>({});

  const [showParticipants, setShowParticipants] = useState(false);
  const [showWhiteboard, setShowWhiteboard] = useState(false);
  // Who's presenting the whiteboard to the room — null means nobody. Sharing
  // it announces + auto-opens it for everyone, and stopping auto-closes it
  // for everyone, matching screen share's semantics rather than a plain
  // "each person opens it themselves" toggle.
  const [whiteboardOwner, setWhiteboardOwner] = useState<string | null>(null);
  const [showChat, setShowChat] = useState(false);
  const [allUsers, setAllUsers] = useState<Contact[]>([]);
  const [addSearch, setAddSearch] = useState('');
  const [inviting, setInviting] = useState<string | null>(null);
  const [addError, setAddError] = useState<string | null>(null);

  const [waiting, setWaiting] = useState<WaitingParticipant[]>([]);
  const [admitting, setAdmitting] = useState<number | null>(null);
  // Identity of a tile the viewer has pinned to the main view; null = automatic.
  const [pinnedIdentity, setPinnedIdentity] = useState<string | null>(null);

  const [isHost, setIsHost] = useState(false);
  // Org-granted "call_control" moderators can mute others even when not host.
  const [hasCallControlPriv, setHasCallControlPriv] = useState(false);
  const canModerate = isHost || hasCallControlPriv;
  // Toast shown when a host/moderator mutes this client remotely.
  const [forceMutedNote, setForceMutedNote] = useState<string | null>(null);
  const [recording, setRecording] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [notesRecordingId, setNotesRecordingId] = useState<number | null>(null);
  const [notesOpen, setNotesOpen] = useState(false);
  const [recordingBusy, setRecordingBusy] = useState(false);
  const [recordingError, setRecordingError] = useState<string | null>(null);

  // Breakout rooms — a breakout room is just another LiveKit room (its own
  // conference_id), so "being in one" is just connecting activeConferenceId
  // instead of the parent conferenceId prop. Orchestration calls always
  // target the parent (conferenceId), never wherever the host currently is.
  const [activeConferenceId, setActiveConferenceId] = useState(conferenceId);
  // Live transcript follows the room you're actually in (breakout rooms are
  // their own conferences).
  const captions = useLiveCaptions(token, activeConferenceId, showMeetingChrome && !connecting);
  const [showCaptions, setShowCaptions] = useState(true);
  const [showTranscript, setShowTranscript] = useState(false);
  const [inBreakoutName, setInBreakoutName] = useState<string | null>(null);
  const [breakoutActive, setBreakoutActive] = useState(false);
  const [showBreakoutPanel, setShowBreakoutPanel] = useState(false);
  const [breakoutBusy, setBreakoutBusy] = useState(false);
  const [breakoutError, setBreakoutError] = useState<string | null>(null);
  const [breakoutNumRooms, setBreakoutNumRooms] = useState(2);
  const [breakoutManualGroups, setBreakoutManualGroups] = useState<{ name: string; usernames: string[] }[]>([]);

  useEffect(() => {
    let cancelled = false;
    // Direct UDP fails on plenty of real-world networks (restrictive NATs,
    // some corporate/mobile networks) — the same TURN relay the 1:1 mesh
    // calls already use lets LiveKit fall back to it instead of just hanging.
    let room: Room;

    function upsertTile(p: Participant, isLocal: boolean) {
      setTiles(prev => ({
        ...prev,
        [p.identity]: {
          identity: p.identity, displayName: p.name || p.identity, isLocal,
          isSpeaking: prev[p.identity]?.isSpeaking ?? false,
          micOn: p.isMicrophoneEnabled,
          camOn: p.isCameraEnabled,
        },
      }));
    }

    function removeTile(identity: string) {
      setTiles(prev => {
        const next = { ...prev };
        delete next[identity];
        return next;
      });
    }

    // Screen share gets its own tile (participant::screen) rather than
    // replacing the camera tile — a person's camera and their screen are
    // both worth seeing at once, matching Meet/Teams.
    function upsertScreenTile(identity: string, displayName: string, isLocal: boolean) {
      const key = identity + SCREEN_SHARE_SUFFIX;
      setTiles(prev => ({
        ...prev,
        [key]: {
          identity: key, displayName: `${displayName}'s screen`, isLocal,
          isSpeaking: false, micOn: false, camOn: true, isScreenShare: true,
        },
      }));
    }

    function removeScreenTile(identity: string) {
      removeTile(identity + SCREEN_SHARE_SUFFIX);
      delete trackRefs.current[identity + SCREEN_SHARE_SUFFIX];
    }

    function setTrackState(participant: Participant, pub: TrackPublication, enabled: boolean) {
      setTiles(prev => {
        const t = prev[participant.identity];
        if (!t) return prev;
        if (pub.kind === Track.Kind.Audio) return { ...prev, [participant.identity]: { ...t, micOn: enabled } };
        if (pub.kind === Track.Kind.Video && pub.source === Track.Source.Camera) {
          return { ...prev, [participant.identity]: { ...t, camOn: enabled } };
        }
        return prev;
      });
    }

    setTiles({}); // stale tiles from a previous room (if switching in/out of a breakout) must not linger
    setConnecting(true);
    setError(null);
    setRetryable(false);
    setJoinPhase(null);
    let joined = false;

    (async () => {
      try {
        // Devices picked in the setup room. Passed as preferences, so an
        // unplugged one falls back to the system default instead of failing.
        const prefs = loadMediaPrefs();
        room = new Room({
          adaptiveStream: true,
          dynacast: true,
          ...(prefs.videoInput ? { videoCaptureDefaults: { deviceId: prefs.videoInput } } : {}),
          ...(prefs.audioInput ? { audioCaptureDefaults: { deviceId: prefs.audioInput } } : {}),
          ...(prefs.audioOutput ? { audioOutput: { deviceId: prefs.audioOutput } } : {}),
        });
        roomRef.current = room;

        room
          .on(RoomEvent.ParticipantConnected, (p: RemoteParticipant) => upsertTile(p, false))
          .on(RoomEvent.ParticipantDisconnected, (p: RemoteParticipant) => {
            removeTile(p.identity);
            removeScreenTile(p.identity);
          })
          .on(RoomEvent.ActiveSpeakersChanged, speakers => {
            const speaking = new Set(speakers.map(s => s.identity));
            setTiles(prev => {
              const next = { ...prev };
              for (const id of Object.keys(next)) next[id] = { ...next[id], isSpeaking: speaking.has(id) };
              return next;
            });
          })
          .on(RoomEvent.TrackSubscribed, (track, _pub, participant) => {
            if (track.kind === Track.Kind.Video) {
              if (track.source === Track.Source.ScreenShare) {
                const key = participant.identity + SCREEN_SHARE_SUFFIX;
                trackRefs.current[key] = track;
                upsertScreenTile(participant.identity, participant.name || participant.identity, false);
                const el = videoRefs.current[key];
                if (el) track.attach(el);
                return;
              }
              const previous = trackRefs.current[participant.identity];
              if (previous && previous !== track) previous.detach();
              trackRefs.current[participant.identity] = track;
              const el = videoRefs.current[participant.identity];
              if (el) track.attach(el);
            } else if (track.kind === Track.Kind.Audio) {
              track.attach();
            }
          })
          .on(RoomEvent.TrackUnsubscribed, (track, _pub, participant) => {
            if (track.kind === Track.Kind.Video && track.source === Track.Source.ScreenShare) {
              removeScreenTile(participant.identity);
            } else if (track.kind === Track.Kind.Video && track.source === Track.Source.Camera) {
              track.detach();
              if (trackRefs.current[participant.identity] === track) delete trackRefs.current[participant.identity];
              setTiles(prev => {
                const tile = prev[participant.identity];
                return tile ? { ...prev, [participant.identity]: { ...tile, camOn: false } } : prev;
              });
            }
          })
          // Someone who joined muted or with the camera off publishes a brand
          // new track when they switch it on; that isn't a TrackUnmuted, so
          // re-read their mic/camera state on every publish change.
          .on(RoomEvent.TrackPublished, (_pub, participant) => upsertTile(participant, false))
          .on(RoomEvent.TrackUnpublished, (_pub, participant) => upsertTile(participant, false))
          .on(RoomEvent.TrackSubscribed, (_track, _pub, participant) => upsertTile(participant, false))
          .on(RoomEvent.TrackMuted, (pub, participant) => setTrackState(participant, pub, false))
          .on(RoomEvent.TrackUnmuted, (pub, participant) => setTrackState(participant, pub, true))
          .on(RoomEvent.LocalTrackPublished, pub => {
            if (pub.kind === Track.Kind.Video && pub.track) {
              if (pub.source === Track.Source.ScreenShare) {
                const key = room.localParticipant.identity + SCREEN_SHARE_SUFFIX;
                trackRefs.current[key] = pub.track;
                upsertScreenTile(room.localParticipant.identity, myUsername, true);
                const el = videoRefs.current[key];
                if (el) pub.track.attach(el);
                return;
              }
              trackRefs.current[room.localParticipant.identity] = pub.track;
              const el = videoRefs.current[room.localParticipant.identity];
              if (el) pub.track.attach(el);
            }
            setTrackState(room.localParticipant, pub, true);
          })
          .on(RoomEvent.LocalTrackUnpublished, pub => {
            if (pub.kind === Track.Kind.Video && pub.source === Track.Source.ScreenShare) {
              removeScreenTile(room.localParticipant.identity);
              setScreenSharing(false);
            } else if (pub.kind === Track.Kind.Video && pub.source === Track.Source.Camera) {
              const key = room.localParticipant.identity;
              const track = trackRefs.current[key];
              track?.detach();
              delete trackRefs.current[key];
              setTiles(prev => {
                const tile = prev[key];
                return tile ? { ...prev, [key]: { ...tile, camOn: false } } : prev;
              });
            }
          })
          // LiveKit is repairing the media path itself (ICE restart). Say so
          // instead of freezing silently.
          .on(RoomEvent.Reconnecting, () => { if (!cancelled) setReconnecting(true); })
          .on(RoomEvent.SignalReconnecting, () => { if (!cancelled) setReconnecting(true); })
          .on(RoomEvent.Reconnected, () => { if (!cancelled) setReconnecting(false); })
          // LiveKit gave up repairing it. A network drop is not a hangup: join
          // again in the background with a fresh token and the next ICE route.
          .on(RoomEvent.Disconnected, (reason?: DisconnectReason) => {
            // Before the join finished, a drop is the retry ladder's business.
            if (cancelled || !joined || isFinalDisconnect(reason)) return;
            console.warn('[gallery] room dropped, rejoining', reason);
            setReconnecting(true);
            setRejoinKey(k => k + 1);
          })
          .on(RoomEvent.DataReceived, (payload, participant) => {
            try {
              const msg = JSON.parse(new TextDecoder().decode(payload));
              if (msg?.type === 'reaction' && typeof msg.emoji === 'string') {
                const from = participant?.name || participant?.identity || 'Someone';
                const id = Date.now() + Math.random();
                setFloatingReactions(prev => [...prev, { id, emoji: msg.emoji, from }]);
                setTimeout(() => setFloatingReactions(prev => prev.filter(r => r.id !== id)), 2500);
              } else if (msg?.type === 'remote_control_input' && msg.event) {
                // Authority for whether this actually does anything lives in
                // Rust (control_session_active) — no need to gate on React
                // state here, and doing so would race a stale closure anyway.
                invoke('inject_remote_input', { event: msg.event }).catch(() => {});
              }
            } catch {}
          });

        if (cancelled) return;
        await connectRoomWithRetry({
          room,
          token,
          conferenceId: activeConferenceId,
          displayName,
          isCancelled: () => cancelled,
          onPhase: phase => { if (!cancelled) setJoinPhase(phase); },
          onCreds: creds => {
            if (cancelled) return;
            const kind = creds.kind ?? (isAdHocCall ? 'call' : 'meeting');
            setSessionKind(kind);
            if (kind !== 'meeting') {
              setIsHost(!!creds.is_host);
              if (!serverMediaApplied.current && (creds.call_type === 'voice' || creds.call_type === 'video')) {
                serverMediaApplied.current = true;
                setSessionCallType(creds.call_type);
                const cam = creds.call_type === 'video';
                camOnRef.current = cam;
                setCamOn(cam);
              }
            }
          },
        });
        if (cancelled) { room.disconnect(); return; }
        joined = true;
        upsertTile(room.localParticipant, true);
        for (const p of room.remoteParticipants.values()) upsertTile(p, false);
        // Show the room as soon as media is up; a slow camera must not hold
        // the whole join on "Connecting…".
        setConnecting(false);
        setReconnecting(false);
        setJoinPhase(null);
        await room.localParticipant.setMicrophoneEnabled(micOnRef.current).catch(e => console.warn('[gallery] mic', e));
        await room.localParticipant.setCameraEnabled(camOnRef.current).catch(e => {
          console.warn('[gallery] camera', e);
          camOnRef.current = false;
          if (!cancelled) setCamOn(false);
        });
      } catch (err: any) {
        if (cancelled || err instanceof CancelledJoin) return;
        console.error('[gallery] join failed', err);
        setError(connectFailureMessage(err));
        setRetryable(!isFatalJoinError(err));
        setConnecting(false);
        setReconnecting(false);
        setJoinPhase(null);
      }
    })();

    return () => {
      cancelled = true;
      room?.disconnect();
      roomRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token, activeConferenceId, rejoinKey]);

  // A join that failed for network reasons keeps trying in the background,
  // and at once when the computer comes back online.
  useEffect(() => {
    if (!error || !retryable) return;
    const retry = () => setRejoinKey(k => k + 1);
    const t = window.setTimeout(retry, 8000);
    window.addEventListener('online', retry);
    return () => { window.clearTimeout(t); window.removeEventListener('online', retry); };
  }, [error, retryable]);

  // Host-only in practice — the backend 403s admit/deny for non-hosts, so this
  // just silently finds nothing to show for a guest. Refreshes on load and on
  // every "someone wants to join" WS push instead of polling.
  useEffect(() => {
    // Host detection for a meeting still comes from the waiting-room endpoint
    // (200 means we are the host). A call skips it: the LiveKit token already
    // said whether we started the call, and the waiting list is meeting-only.
    if (showMeetingChrome) {
      getWaitingRoom(token, conferenceId).then(list => { setWaiting(list); setIsHost(true); }).catch(() => {});
    } else if (adHoc) {
      setWaiting([]);
    }
    getMyOrgPrivileges(token).then(privs => setHasCallControlPriv(privs.includes('call_control'))).catch(() => {});
    const onMsg = (msg: WsMessage) => {
      if (msg.type === 'conference_join_request') {
        if (!showMeetingChrome) return;
        const data = msg.data || {};
        if (data.conference_id !== conferenceId) return;
        setWaiting(prev => (prev.some(w => w.user_id === data.user_id) ? prev : [...prev, { user_id: data.user_id, username: data.username }]));
      } else if (msg.type === 'conference_participant_left') {
        const data = msg.data || {};
        if (data.conference_id !== conferenceId && data.conference_id !== activeConferenceId) return;
        const who = data.username as string | undefined;
        if (!who) return;
        setTiles(prev => {
          const next = { ...prev };
          delete next[who];
          delete next[who + SCREEN_SHARE_SUFFIX];
          return next;
        });
      } else if (msg.type === 'conference_force_mute') {
        const data = msg.data || {};
        if (data.conference_id !== conferenceId && data.conference_id !== activeConferenceId) return;
        const room = roomRef.current;
        if (data.muted) {
          room?.localParticipant.setMicrophoneEnabled(false).catch(() => {});
          setMicOn(false);
          setForceMutedNote(`You were muted by ${data.by || 'the host'}`);
          setTimeout(() => setForceMutedNote(null), 4000);
        } else {
          room?.localParticipant.setMicrophoneEnabled(true).catch(() => {});
          setMicOn(true);
          setForceMutedNote(`${data.by || 'The host'} unmuted you`);
          setTimeout(() => setForceMutedNote(null), 4000);
        }
      } else if (msg.type === 'conference_recording_started' || msg.type === 'meeting_transcription') {
        if (msg.data?.conference_id === conferenceId) {
          setRecording(true);
          setTranscribing(true);
        }
      } else if (msg.type === 'conference_recording_stopped') {
        if (msg.data?.conference_id === conferenceId) setRecording(false);
      } else if (msg.type === 'whiteboard_opened') {
        const data = msg.data || {};
        if (data.conference_id !== conferenceId) return;
        setWhiteboardOwner(data.from);
        setShowWhiteboard(true);
      } else if (msg.type === 'whiteboard_closed') {
        const data = msg.data || {};
        if (data.conference_id !== conferenceId) return;
        setWhiteboardOwner(null);
        setShowWhiteboard(false);
      } else if (msg.type === 'breakout_assigned') {
        const data = msg.data || {};
        if (data.parent_conference_id !== conferenceId) return;
        setInBreakoutName(data.name || 'Breakout room');
        setActiveConferenceId(data.breakout_conference_id);
      } else if (msg.type === 'breakout_ended') {
        const data = msg.data || {};
        if (data.parent_conference_id !== conferenceId) return;
        setInBreakoutName(null);
        setBreakoutActive(false);
        setActiveConferenceId(conferenceId);
      } else if (msg.type === 'remote_control_requested') {
        const data = msg.data || {};
        if (data.conference_id !== conferenceId) return;
        setPendingControlRequestFrom(data.requester_username);
      } else if (msg.type === 'remote_control_response') {
        const data = msg.data || {};
        if (data.conference_id !== conferenceId) return;
        setControlRequestBusy(false);
        if (data.approved) {
          setControllingUsername(data.target_username);
        } else {
          setControlError(`${data.target_username} declined control`);
        }
      } else if (msg.type === 'remote_control_rustdesk_session') {
        // Controller side: the target brokered a full RustDesk session. Launch
        // RustDesk against their ID and show the one-time password to enter.
        const data = msg.data || {};
        if (data.conference_id !== conferenceId) return;
        invoke('rustdesk_connect', { id: data.rustdesk_id, otp: data.otp }).catch(() => {});
        setControlError(`RustDesk opening for ${data.target_username}. One-time password: ${data.otp}`);
      } else if (msg.type === 'remote_control_ended') {
        const data = msg.data || {};
        if (data.conference_id !== conferenceId) return;
        setControllingUsername(null);
        setControlledByUsername(null);
        invoke('set_control_session_active', { active: false }).catch(() => {});
      }
    };
    presenceService.addListener(onMsg);
    return () => presenceService.removeListener(onMsg);
  }, [token, conferenceId, showMeetingChrome, adHoc]);

  async function toggleRecording() {
    setRecordingBusy(true);
    setRecordingError(null);
    try {
      if (recording) {
        await stopConferenceRecording(token, conferenceId);
        setRecording(false);
      } else {
        const started = await startConferenceRecording(token, conferenceId);
        setNotesRecordingId(started.recording_id);
        setRecording(true);
        setTranscribing(true);
      }
    } catch (err: any) {
      setRecordingError(userMessage(err, "Couldn't start recording. Please try again."));
    }
    setRecordingBusy(false);
  }

  async function handleStartAutoBreakout() {
    setBreakoutBusy(true);
    setBreakoutError(null);
    try {
      await autoBreakoutRooms(token, conferenceId, breakoutNumRooms);
      setBreakoutActive(true);
      setShowBreakoutPanel(false);
    } catch (err: any) {
      setBreakoutError(userMessage(err, "Couldn't start breakout rooms. Please try again."));
    } finally {
      setBreakoutBusy(false);
    }
  }

  async function handleStartManualBreakout() {
    const groups = breakoutManualGroups.filter(g => g.usernames.length > 0);
    if (groups.length === 0) return;
    setBreakoutBusy(true);
    setBreakoutError(null);
    try {
      await startBreakoutRooms(token, conferenceId, groups);
      setBreakoutActive(true);
      setShowBreakoutPanel(false);
    } catch (err: any) {
      setBreakoutError(userMessage(err, "Couldn't start breakout rooms. Please try again."));
    } finally {
      setBreakoutBusy(false);
    }
  }

  async function handleEndBreakout() {
    setBreakoutBusy(true);
    setBreakoutError(null);
    try {
      await endBreakoutRooms(token, conferenceId);
      setBreakoutActive(false);
      setInBreakoutName(null);
      setActiveConferenceId(conferenceId);
    } catch (err: any) {
      setBreakoutError(userMessage(err, "Couldn't end breakout rooms. Please try again."));
    } finally {
      setBreakoutBusy(false);
    }
  }

  function toggleManualAssignment(groupIndex: number, username: string) {
    setBreakoutManualGroups(prev => prev.map((g, i) => {
      if (i !== groupIndex) return { ...g, usernames: g.usernames.filter(u => u !== username) };
      const has = g.usernames.includes(username);
      return { ...g, usernames: has ? g.usernames.filter(u => u !== username) : [...g.usernames, username] };
    }));
  }

  async function admitGuest(userId: number) {
    setAdmitting(userId);
    try {
      await admitFromWaitingRoom(token, conferenceId, userId);
      setWaiting(prev => prev.filter(w => w.user_id !== userId));
    } catch {}
    setAdmitting(null);
  }

  async function denyGuest(userId: number) {
    setAdmitting(userId);
    try {
      await denyFromWaitingRoom(token, conferenceId, userId);
      setWaiting(prev => prev.filter(w => w.user_id !== userId));
    } catch {}
    setAdmitting(null);
  }

  async function toggleMic() {
    const room = roomRef.current;
    if (!room) return;
    const next = !micOn;
    await room.localParticipant.setMicrophoneEnabled(next);
    setMicOn(next);
  }

  async function toggleCam() {
    const room = roomRef.current;
    if (!room || cameraChangeInProgress.current) return;
    cameraChangeInProgress.current = true;
    const next = !camOn;
    try {
      await room.localParticipant.setCameraEnabled(next);
    } catch (error) {
      console.warn('[meeting] camera change failed', error);
    } finally {
      setCamOn(room.localParticipant.isCameraEnabled);
      cameraChangeInProgress.current = false;
    }
  }

  // Host / org call moderator: mute or unmute another participant's mic. The
  // participant's LiveKit identity IS their username, which the backend needs.
  async function moderateParticipantMic(identity: string, muted: boolean) {
    const username = identity.replace(SCREEN_SHARE_SUFFIX, '');
    try {
      await muteConferenceParticipant(token, activeConferenceId, username, muted);
    } catch (e) {
      console.warn('[meeting] mute participant failed', e);
    }
  }

  async function toggleScreenShare() {
    const room = roomRef.current;
    if (!room) return;
    const next = !screenSharing;
    try {
      await room.localParticipant.setScreenShareEnabled(next);
      setScreenSharing(next);
    } catch {
      // user cancelled the OS share picker — leave state as-is
    }
  }

  function toggleWhiteboard() {
    if (showWhiteboard) {
      // Only the presenter stopping actually ends it for the room — a viewer
      // closing their own window just leaves the view, same as no longer
      // looking at someone else's shared screen.
      if (whiteboardOwner === myUsername) {
        sendWhiteboardClose(token, conferenceId);
        setWhiteboardOwner(null);
      }
      setShowWhiteboard(false);
    } else if (!whiteboardOwner) {
      sendWhiteboardOpen(token, conferenceId);
      setWhiteboardOwner(myUsername);
      setShowWhiteboard(true);
    } else {
      // Someone else is already sharing — just view it.
      setShowWhiteboard(true);
    }
  }

  function sendReaction(emoji: string) {
    const room = roomRef.current;
    if (!room) return;
    setShowReactionPicker(false);
    const id = Date.now() + Math.random();
    setFloatingReactions(prev => [...prev, { id, emoji, from: 'You' }]);
    setTimeout(() => setFloatingReactions(prev => prev.filter(r => r.id !== id)), 2500);
    const payload = new TextEncoder().encode(JSON.stringify({ type: 'reaction', emoji }));
    room.localParticipant.publishData(payload, { reliable: false });
  }

  // ── Remote control actions ─────────────────────────────────────────────────

  async function requestControl(targetUsername: string) {
    setControlError(null);
    setControlRequestBusy(true);
    try {
      await requestRemoteControl(token, conferenceId, targetUsername);
    } catch (err: any) {
      setControlRequestBusy(false);
      setControlError(userMessage(err, "Couldn't request control. Please try again."));
    }
  }

  async function approveControlRequest() {
    if (!pendingControlRequestFrom) return;
    const requester = pendingControlRequestFrom;
    setPendingControlRequestFrom(null);
    setControlledByUsername(requester);
    // Keep the enigo path armed as a fallback.
    await invoke('set_control_session_active', { active: true }).catch(() => {});
    await respondRemoteControl(token, conferenceId, requester, true);
    // Prefer a full RustDesk session when RustDesk is available on this machine:
    // mint a one-time password + ID and broker them to the requester. If
    // RustDesk isn't installed this throws and we silently stay on the enigo path.
    try {
      const session = await invoke<{ id: string; otp: string }>('rustdesk_prepare');
      if (session?.id && session?.otp) {
        await relayRustdeskSession(token, conferenceId, requester, session.id, session.otp);
      }
    } catch {
      // No RustDesk — enigo fallback already active.
    }
  }

  function declineControlRequest() {
    if (!pendingControlRequestFrom) return;
    const requester = pendingControlRequestFrom;
    setPendingControlRequestFrom(null);
    respondRemoteControl(token, conferenceId, requester, false);
  }

  async function stopControlling() {
    if (!controllingUsername) return;
    const target = controllingUsername;
    setControllingUsername(null);
    await endRemoteControl(token, conferenceId, target);
  }

  async function revokeControl() {
    if (!controlledByUsername) return;
    const controller = controlledByUsername;
    setControlledByUsername(null);
    await invoke('set_control_session_active', { active: false }).catch(() => {});
    // Invalidate the one-time RustDesk password so the session can't be reused.
    await invoke('rustdesk_reset_password').catch(() => {});
    await endRemoteControl(token, conferenceId, controller);
  }

  /** Publishes one input event to whoever I'm currently controlling — ignored
   * by every other participant's DataReceived handler (they check msg.type
   * but Rust-side inject_remote_input still gates on their own approval). */
  function publishControlEvent(event: Record<string, unknown>) {
    const room = roomRef.current;
    if (!room || !controllingUsername) return;
    const payload = new TextEncoder().encode(JSON.stringify({ type: 'remote_control_input', event }));
    room.localParticipant.publishData(payload, { reliable: true });
  }

  function leave() {
    const ids = Array.from(new Set([activeConferenceId, conferenceId].filter(Boolean)));
    roomRef.current?.disconnect();
    roomRef.current = null;
    ids.forEach(id => conferenceLeave(token, id).catch(() => {}));
    onClose();
  }

  async function openParticipants() {
    setShowParticipants(true);
    setAddError(null);
    if (allUsers.length === 0) {
      try { setAllUsers(await getUsers(token)); } catch {}
    }
  }

  async function invite(username: string) {
    setInviting(username);
    setAddError(null);
    try {
      await apiConferenceInvite(token, conferenceId, username);
    } catch (err: any) {
      setAddError(userMessage(err, `Couldn't invite ${username}. Please try again.`));
    } finally {
      setInviting(null);
    }
  }

  const tileList = Object.values(tiles);
  const inCallNames = new Set(tileList.map(t => t.identity));
  const invitable = allUsers.filter(
    u => !inCallNames.has(u.username) && u.username.toLowerCase().includes(addSearch.toLowerCase()),
  );

  // Minimized: floating mini-pill bottom-right, same pattern as 1:1 CallModal
  // — the LiveKit room stays connected in the background (this is the same
  // component instance, its connect effect never re-runs), just nothing here
  // renders the video tiles while collapsed.
  if (minimized) {
    return (
      <div style={miniPillStyle}>
        <div style={miniAvatarStyle}>{tileList.length}</div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ color: '#f1f5f9', fontWeight: 700, fontSize: '0.85rem', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {connecting ? 'Connecting…' : (adHoc ? 'In call' : 'In meeting')}
          </div>
          <div style={{ color: '#22c55e', fontSize: '0.72rem', marginTop: 2 }}>
            {tileList.length} participant{tileList.length !== 1 ? 's' : ''}
          </div>
        </div>
        <button onClick={onMaximize} style={miniBtnStyle} title="Expand">
          <svg viewBox="0 0 24 24" width={16} height={16} fill="none" stroke="#fff" strokeWidth={2} strokeLinecap="round"><path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7"/></svg>
        </button>
        <button onClick={leave} style={{ ...miniBtnStyle, background: '#ef4444' }} title={adHoc ? 'Leave call' : 'Leave meeting'}>
          <svg viewBox="0 0 24 24" width={16} height={16} fill="none" stroke="#fff" strokeWidth={2} strokeLinecap="round"><path d="M10.68 13.31a16 16 0 0 0 3.41 2.6l1.27-1.27a2 2 0 0 1 2.11-.45c.907.339 1.85.573 2.81.7A2 2 0 0 1 22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07"/><line x1="2" y1="2" x2="22" y2="22" stroke="#fff" strokeWidth="2"/></svg>
        </button>
      </div>
    );
  }

  return (
    <div data-watch-block className="gallery-call" style={{
      position: 'fixed', inset: 0, zIndex: 900,
      background: '#0b0b10',
      display: 'flex', flexDirection: 'column',
    }}>
      {notesOpen && notesRecordingId != null && (
        <MeetingNotesPanel token={token} recordingId={notesRecordingId} onClose={() => setNotesOpen(false)} />
      )}
      <div className="gallery-toolbar" style={{
        display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 16,
        padding: '14px 20px', flexShrink: 0,
      }}>
        <div className="mtg-title">
          <span className="mtg-title-name">
            {inBreakoutName
              ? inBreakoutName
              : adHoc
                ? `${(sessionCallType ?? (initialCamOn ? 'video' : 'voice')) === 'voice' ? 'Voice call' : 'Video call'}`
                : (title || 'Meeting')}
          </span>
          <span className="mtg-meta">
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <span className="mtg-live-dot" />
              {tileList.length} {tileList.length === 1 ? 'person' : 'people'}
            </span>
            {inBreakoutName && <span className="mtg-chip room">Breakout room</span>}
            {recording && (
              <span className="mtg-chip rec"><i />{transcribing ? 'Recording · transcribing' : 'Recording'}</span>
            )}
            {notesRecordingId != null && (
              <button className="mtg-chip" onClick={() => setNotesOpen(true)}>Notes</button>
            )}
            {showMeetingChrome && (captions.state.enabled || captions.segments.length > 0) && (
              <button className="mtg-chip" onClick={() => setShowTranscript(true)}>
                {captions.state.enabled ? (captions.state.status === 'starting' ? 'Transcript starting…' : 'Live transcript') : 'Transcript'}
              </button>
            )}
          </span>
        </div>
        <div className="mtg-iconbar">
          {showMeetingChrome && isHost && (
            <button
              className={`mtg-icon-btn${recording ? ' on' : ''}`}
              onClick={toggleRecording}
              disabled={recordingBusy}
              title={recording ? 'Stop recording' : 'Start recording'}
            ><RecordIcon active={recording} /></button>
          )}
          {showMeetingChrome && isHost && (
            <button
              className={`mtg-icon-btn${breakoutActive ? ' on' : ''}`}
              onClick={() => {
                if (breakoutActive) { handleEndBreakout(); return; }
                setBreakoutManualGroups(tileList.filter(t => !t.isScreenShare).length >= 2 ? [{ name: 'Room 1', usernames: [] }, { name: 'Room 2', usernames: [] }] : []);
                setBreakoutError(null);
                setShowBreakoutPanel(true);
              }}
              disabled={breakoutBusy}
              title={breakoutActive ? 'End breakout rooms' : 'Breakout rooms'}
            ><BreakoutIcon /></button>
          )}
          <button className={`mtg-icon-btn${showParticipants ? ' on' : ''}`} onClick={openParticipants} title="Participants">
            <PeopleIcon />
            {showMeetingChrome && waiting.length > 0 && <span className="mtg-badge">{waiting.length}</span>}
          </button>
          {showMeetingChrome && (
            <button className={`mtg-icon-btn${showChat ? ' on' : ''}`} onClick={() => setShowChat(true)} title="Chat"><ChatIcon /></button>
          )}
          {showMeetingChrome && (
            <button
              className={`mtg-icon-btn${captions.state.enabled && showCaptions ? ' on' : ''}`}
              onClick={() => {
                if (captions.state.enabled) setShowCaptions(v => !v);
                else setShowTranscript(true);
              }}
              title={captions.state.enabled ? (showCaptions ? 'Hide captions' : 'Show captions') : 'Live transcript'}
            ><CaptionsIcon /></button>
          )}
          {showMeetingChrome && (
            <button
              className={`mtg-icon-btn${whiteboardOwner ? ' on' : ''}`}
              onClick={toggleWhiteboard}
              title={
                whiteboardOwner === myUsername ? 'Stop sharing whiteboard'
                : whiteboardOwner ? `${whiteboardOwner} is sharing the whiteboard`
                : 'Share whiteboard'
              }
            ><WhiteboardIcon /></button>
          )}
          <button
            className={`mtg-icon-btn${(controllingUsername || controlledByUsername || showControlPanel) ? ' on' : ''}`}
            onClick={() => setShowControlPanel(v => !v)}
            title="Remote control"
          ><RemoteControlIcon /></button>
          <span className="mtg-iconbar-sep" />
          {onMinimize && (
            <button className="mtg-icon-btn" onClick={onMinimize} title="Minimize"><MinimizeIcon /></button>
          )}
          <button className="mtg-icon-btn" onClick={leave} title="Close"><CloseIcon /></button>
        </div>
      </div>

      {/* Persistent banner while someone else controls THIS machine — never
          silent, always one click away from revoking. */}
      {controlledByUsername && (
        <div style={{
          background: '#7c2d12', color: '#fff', padding: '8px 16px', fontSize: '0.8rem',
          display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12,
        }}>
          <span><strong>{controlledByUsername}</strong> is controlling your screen right now.</span>
          <button
            onClick={revokeControl}
            style={{ background: '#fff', color: '#7c2d12', border: 'none', borderRadius: 6, padding: '4px 12px', fontSize: '0.75rem', fontWeight: 700, cursor: 'pointer' }}
          >Revoke</button>
        </div>
      )}
      {controllingUsername && (
        <div style={{
          background: '#1e3a8a', color: '#fff', padding: '8px 16px', fontSize: '0.8rem',
          display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12,
        }}>
          <span>You are controlling <strong>{controllingUsername}</strong>'s screen.</span>
          <button
            onClick={stopControlling}
            style={{ background: '#fff', color: '#1e3a8a', border: 'none', borderRadius: 6, padding: '4px 12px', fontSize: '0.75rem', fontWeight: 700, cursor: 'pointer' }}
          >Stop</button>
        </div>
      )}

      {/* Incoming request — interrupts regardless of what else is open */}
      {pendingControlRequestFrom && (
        <div style={{ position: 'fixed', inset: 0, zIndex: 3000, background: 'rgba(0,0,0,0.6)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <div style={{ background: '#171212', border: '1px solid rgba(255,255,255,0.14)', borderRadius: 14, padding: 22, width: 320, textAlign: 'center' }}>
            <div style={{ color: '#fff', fontSize: '0.95rem', fontWeight: 700, marginBottom: 6 }}>Control request</div>
            <div style={{ color: '#9ca3af', fontSize: '0.82rem', marginBottom: 18 }}>
              <strong style={{ color: '#fff' }}>{pendingControlRequestFrom}</strong> wants to control your screen. They'll be able to move your mouse and type until you revoke it.
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <button
                onClick={declineControlRequest}
                style={{ flex: 1, background: 'transparent', border: '1px solid #374151', borderRadius: 8, color: '#fff', padding: '9px 0', fontSize: '0.82rem', cursor: 'pointer' }}
              >Decline</button>
              <button
                onClick={approveControlRequest}
                style={{ flex: 1, background: '#ef4444', border: 'none', borderRadius: 8, color: '#fff', padding: '9px 0', fontSize: '0.82rem', fontWeight: 700, cursor: 'pointer' }}
              >Approve</button>
            </div>
          </div>
        </div>
      )}

      {/* Request-control panel — pick who to request control from */}
      {showControlPanel && (
        <div style={{ position: 'absolute', top: 64, right: 20, zIndex: 2500, width: 260, background: '#171212', border: '1px solid rgba(255,255,255,0.14)', borderRadius: 12, padding: 12, boxShadow: '0 12px 32px rgba(0,0,0,0.5)' }}>
          <div style={{ color: '#fff', fontSize: '0.82rem', fontWeight: 700, marginBottom: 8 }}>Remote control</div>
          {controlError && <div style={{ color: '#fca5a5', fontSize: '0.72rem', marginBottom: 8 }}>{controlError}</div>}
          {controllingUsername ? (
            <div style={{ color: '#9ca3af', fontSize: '0.78rem' }}>
              Controlling <strong style={{ color: '#fff' }}>{controllingUsername}</strong>.
              <button onClick={stopControlling} style={{ display: 'block', marginTop: 8, width: '100%', background: '#374151', border: 'none', borderRadius: 8, color: '#fff', padding: '7px 0', fontSize: '0.78rem', cursor: 'pointer' }}>Stop</button>
            </div>
          ) : tileList.filter(t => !t.isLocal).length === 0 ? (
            <div style={{ color: '#6b7280', fontSize: '0.78rem' }}>No one else in this meeting yet.</div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {tileList.filter(t => !t.isLocal).map(t => (
                <div key={t.identity} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                  <span style={{ color: '#fff', fontSize: '0.78rem' }}>{t.displayName}</span>
                  <button
                    onClick={() => requestControl(t.identity)}
                    disabled={controlRequestBusy}
                    style={{ background: 'rgba(255,255,255,0.1)', border: 'none', borderRadius: 6, color: '#fff', padding: '4px 10px', fontSize: '0.72rem', cursor: controlRequestBusy ? 'wait' : 'pointer' }}
                  >Request</button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {connecting && <JoinLoader phase={joinPhase} rejoining={reconnecting} />}
      {error && (
        <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 14, padding: 20, textAlign: 'center' }}>
          <div style={{ color: '#fca5a5', fontSize: '0.92rem', maxWidth: 420, lineHeight: 1.5 }}>{error}</div>
          {retryable && (
            <button
              onClick={() => setRejoinKey(k => k + 1)}
              style={{ background: '#fff', color: '#111', border: 'none', borderRadius: 999, padding: '9px 22px', fontSize: '0.85rem', fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit' }}
            >Try again</button>
          )}
        </div>
      )}
      {reconnecting && !connecting && !error && (
        <div className="meeting-reconnect-banner" role="status">
          <span className="meeting-spinner meeting-spinner-sm" /> Reconnecting…
        </div>
      )}

      {!connecting && !error && (() => {
        // Solo: one big centered card. Two people: an even split — a giant
        // card plus one tiny thumbnail reads as broken with exactly one other
        // participant. 3+: a thumbnail strip down the left, the active
        // speaker (or first remote participant) large on the right —
        // Meet/Teams' adaptive layout, not a uniform grid.
        if (tileList.length <= 1) {
          return tileList[0] ? (
            <div style={{ flex: 1, padding: '4px 20px 8px', minHeight: 0 }}>
              <TileCard
                tile={tileList[0]} videoRefs={videoRefs} trackRefs={trackRefs} fill
                capturingControl={tileList[0].identity === controllingUsername}
                onCapturedInput={publishControlEvent}
              />
            </div>
          ) : null;
        }

        if (tileList.length === 2) {
          return (
            <div className="gallery-two-up" style={{ flex: 1, display: 'flex', gap: 12, padding: '4px 20px 8px', minHeight: 0 }}>
              {tileList.map(tile => (
                <div key={tile.identity} style={{ flex: 1, minWidth: 0 }}>
                  <TileCard
                    tile={tile} videoRefs={videoRefs} trackRefs={trackRefs} fill
                    capturingControl={tile.identity === controllingUsername}
                    onCapturedInput={publishControlEvent}
                  />
                </div>
              ))}
            </div>
          );
        }

        // A manually pinned tile wins the big slot above everything else. Then
        // whoever I'm actively controlling (precise mouse mapping needs a large
        // surface), then screen share, active speaker, any remote, finally self.
        const pinnedTile = pinnedIdentity ? tileList.find(t => t.identity === pinnedIdentity) : undefined;
        const mainTile =
          pinnedTile ??
          tileList.find(t => t.identity === controllingUsername) ??
          tileList.find(t => t.isScreenShare) ??
          tileList.find(t => t.isSpeaking && !t.isLocal) ??
          tileList.find(t => !t.isLocal) ??
          tileList[0];
        const sideTiles = tileList.filter(t => t.identity !== mainTile?.identity);

        return (
          <div className="gallery-stage" style={{ flex: 1, display: 'flex', gap: 12, padding: '4px 20px 8px', overflow: 'hidden' }}>
            {sideTiles.length > 0 && (
              <div className="gallery-strip" style={{
                width: 180, flexShrink: 0, display: 'flex', flexDirection: 'column',
                gap: 10, overflowY: 'auto',
              }}>
                {sideTiles.map(tile => (
                  <div
                    key={tile.identity}
                    onClick={() => setPinnedIdentity(tile.identity)}
                    title={`Pin ${tile.displayName || tile.identity} to the main view`}
                    style={{ position: 'relative', cursor: 'pointer', flexShrink: 0 }}
                  >
                    <TileCard tile={tile} videoRefs={videoRefs} trackRefs={trackRefs} compact />
                    <span style={pinHintStyle}><PinIcon /></span>
                  </div>
                ))}
              </div>
            )}
            {mainTile && (
              <div style={{ flex: 1, minWidth: 0, position: 'relative' }}>
                <TileCard
                  tile={mainTile} videoRefs={videoRefs} trackRefs={trackRefs} fill
                  capturingControl={mainTile.identity === controllingUsername}
                  onCapturedInput={publishControlEvent}
                />
                {pinnedTile && mainTile.identity === pinnedIdentity && (
                  <button
                    onClick={() => setPinnedIdentity(null)}
                    title="Unpin — go back to automatic view"
                    style={unpinBtnStyle}
                  >
                    <PinIcon /> Pinned · Unpin
                  </button>
                )}
              </div>
            )}
          </div>
        );
      })()}

      {recordingError && (
        <div style={{ position: 'fixed', top: 70, left: '50%', transform: 'translateX(-50%)', zIndex: 970, background: '#2a1414', border: '1px solid rgba(239,68,68,0.4)', borderRadius: 8, padding: '8px 14px', color: '#fca5a5', fontSize: '0.78rem', display: 'flex', alignItems: 'center', gap: 10 }}>
          {recordingError}
          <button onClick={() => setRecordingError(null)} style={{ background: 'transparent', border: 'none', color: '#fca5a5', cursor: 'pointer', display: 'flex' }}><SharedCloseIcon size={14} color="#fca5a5" /></button>
        </div>
      )}

      {/* Remote mute/unmute notice from a host or org call moderator */}
      {forceMutedNote && (
        <div style={{
          position: 'fixed', top: 18, left: '50%', transform: 'translateX(-50%)', zIndex: 970,
          background: '#171212', color: '#fff', border: '1px solid rgba(255,255,255,0.14)',
          borderRadius: 10, padding: '9px 16px', fontSize: '0.85rem',
          boxShadow: '0 8px 24px rgba(0,0,0,0.45)',
        }}>{forceMutedNote}</div>
      )}

      {/* Floating reactions — rise and fade, purely decorative, no persistence */}
      <div style={{ position: 'fixed', right: 24, bottom: 100, zIndex: 960, display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 4, pointerEvents: 'none' }}>
        {floatingReactions.map(r => (
          <div key={r.id} className="reaction-float" style={{ fontSize: '1.6rem', display: 'flex', alignItems: 'center', gap: 6 }}>
            <span>{r.emoji}</span>
            <span style={{ fontSize: '0.65rem', color: 'rgba(255,255,255,0.6)' }}>{r.from}</span>
          </div>
        ))}
      </div>

      {showMeetingChrome && !connecting && !error && captions.state.enabled && showCaptions && (
        <CaptionsOverlay segments={captions.segments} starting={captions.state.status === 'starting'} />
      )}

      {showMeetingChrome && showTranscript && (
        <TranscriptDrawer
          segments={captions.segments}
          state={captions.state}
          busy={captions.busy}
          error={captions.error}
          available={captions.available}
          onStart={(language) => { setShowCaptions(true); captions.start(language); }}
          onStop={captions.stop}
          languages={captions.languages}
          onLanguage={captions.setLanguage}
          onClose={() => setShowTranscript(false)}
        />
      )}

      {!connecting && !error && (
        <div className="gallery-controls" style={{ position: 'relative', display: 'flex', justifyContent: 'center', padding: '10px 16px 22px' }}>
          <div className="mtg-dock" style={{ position: 'relative' }}>
            {showReactionPicker && (
              <div className="mtg-reactions">
                {REACTION_EMOJIS.map(e => (
                  <button key={e} onClick={() => sendReaction(e)}>{e}</button>
                ))}
              </div>
            )}
            <button className={`mtg-ctrl${micOn ? '' : ' off'}`} onClick={toggleMic} title={micOn ? 'Mute' : 'Unmute'}>{micOn ? <MicIcon /> : <MicOffIcon />}</button>
            <button className={`mtg-ctrl${camOn ? '' : ' off'}`} onClick={toggleCam} title={camOn ? 'Stop video' : 'Start video'}>{camOn ? <VideoIcon /> : <VideoOffIcon />}</button>
            <button className={`mtg-ctrl${screenSharing ? ' active' : ''}`} onClick={toggleScreenShare} title={screenSharing ? 'Stop sharing' : 'Share screen'}><ScreenShareIcon /></button>
            <button className={`mtg-ctrl${showReactionPicker ? ' active' : ''}`} onClick={() => setShowReactionPicker(v => !v)} title="React"><ReactionIcon /></button>
            <button className="mtg-ctrl" onClick={openParticipants} title="Add people"><PersonAddIcon /></button>
            <span className="mtg-dock-sep" />
            <button className="mtg-leave" onClick={leave} title="Leave"><HangupIcon /><span>Leave</span></button>
          </div>
        </div>
      )}

      {showMeetingChrome && showBreakoutPanel && (() => {
        const people = tileList.filter(t => !t.isScreenShare);
        const assignable = tileList.filter(t => !t.isLocal && !t.isScreenShare);
        const maxRooms = Math.max(2, people.length);
        const assigned = new Set(breakoutManualGroups.flatMap(g => g.usernames));
        const unassigned = assignable.filter(t => !assigned.has(t.identity)).length;
        return (
        <div
          className="mtg-backdrop"
          style={{ zIndex: 970 }}
          onClick={e => { if (e.target === e.currentTarget) setShowBreakoutPanel(false); }}
        >
          <div className="mtg-sheet mtg-modal">
            <div className="mtg-sheet-head">
              <div className="mtg-sheet-icon"><BreakoutIcon /></div>
              <div>
                <div className="mtg-sheet-title">Breakout rooms</div>
                <div className="mtg-sheet-sub">Split {people.length} {people.length === 1 ? 'person' : 'people'} into smaller groups. You can bring everyone back any time.</div>
              </div>
              <button className="mtg-x" onClick={() => setShowBreakoutPanel(false)} title="Close"><SharedCloseIcon size={15} color="#fff" /></button>
            </div>

            <div className="mtg-sheet-body">
              <div className="mtg-section-label">Quick start</div>
              <div className="mtg-card mtg-row" style={{ flexWrap: 'wrap' }}>
                <div style={{ flex: 1, minWidth: 180 }}>
                  <div style={{ fontWeight: 700, fontSize: '0.88rem' }}>Shuffle everyone</div>
                  <div className="mtg-sheet-sub">We split people evenly at random.</div>
                </div>
                <div className="mtg-stepper">
                  <button onClick={() => setBreakoutNumRooms(n => Math.max(2, n - 1))} title="Fewer rooms">−</button>
                  <span>{breakoutNumRooms}</span>
                  <button onClick={() => setBreakoutNumRooms(n => Math.min(maxRooms, n + 1))} title="More rooms">+</button>
                </div>
                <button className="mtg-btn primary" onClick={handleStartAutoBreakout} disabled={breakoutBusy}>
                  Open {breakoutNumRooms} rooms
                </button>
              </div>

              <div className="mtg-row" style={{ justifyContent: 'space-between' }}>
                <div className="mtg-section-label">Or choose who goes where</div>
                {assignable.length > 0 && (
                  <span className="mtg-sheet-sub" style={{ marginTop: 0 }}>{unassigned === 0 ? 'Everyone has a room' : `${unassigned} not assigned`}</span>
                )}
              </div>
              {assignable.length === 0 && (
                <div className="mtg-card mtg-sheet-sub" style={{ marginTop: 0, textAlign: 'center' }}>Rooms need at least one other person in the meeting.</div>
              )}
              {breakoutManualGroups.map((g, gi) => (
                <div key={gi} className="mtg-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  <div className="mtg-row">
                    <input
                      className="mtg-input bare"
                      value={g.name}
                      onChange={e => setBreakoutManualGroups(prev => prev.map((x, i) => i === gi ? { ...x, name: e.target.value } : x))}
                      aria-label="Room name"
                    />
                    <span className="mtg-person-tag" style={{ flexShrink: 0 }}>{g.usernames.length} {g.usernames.length === 1 ? 'person' : 'people'}</span>
                    {breakoutManualGroups.length > 1 && (
                      <button
                        className="mtg-x"
                        style={{ marginLeft: 0, width: 28, height: 28 }}
                        title="Remove room"
                        onClick={() => setBreakoutManualGroups(prev => prev.filter((_, i) => i !== gi))}
                      ><SharedCloseIcon size={12} color="#fff" /></button>
                    )}
                  </div>
                  <div className="mtg-pills">
                    {assignable.map(t => {
                      const checked = g.usernames.includes(t.identity);
                      return (
                        <button key={t.identity} className={`mtg-pill${checked ? ' on' : ''}`} onClick={() => toggleManualAssignment(gi, t.identity)}>
                          <span className="mtg-mini-av">{(t.displayName || t.identity).slice(0, 1).toUpperCase()}</span>
                          {t.displayName}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
              <button
                className="mtg-btn ghost"
                onClick={() => setBreakoutManualGroups(prev => [...prev, { name: `Room ${prev.length + 1}`, usernames: [] }])}
              >+ Add a room</button>
              {breakoutError && <span className="mtg-error">{breakoutError}</span>}
            </div>

            <div className="mtg-sheet-foot">
              <button className="mtg-btn" onClick={() => setShowBreakoutPanel(false)}>Cancel</button>
              <button
                className="mtg-btn primary"
                style={{ marginLeft: 'auto' }}
                onClick={handleStartManualBreakout}
                disabled={breakoutBusy || breakoutManualGroups.length === 0}
              >Open these rooms</button>
            </div>
          </div>
        </div>
        );
      })()}

      {showMeetingChrome && showWhiteboard && (
        <WhiteboardModal
          token={token}
          target={{ conferenceId }}
          sharedByLabel={whiteboardOwner === myUsername ? 'You are sharing' : whiteboardOwner ? `${whiteboardOwner} is sharing` : undefined}
          onClose={toggleWhiteboard}
        />
      )}

      {showMeetingChrome && showChat && (
        <MeetingChatPanel
          token={token}
          conferenceId={conferenceId}
          myUsername={myUsername}
          participantUsernames={tileList.filter(t => !t.isLocal).map(t => t.identity)}
          masterToken={masterToken}
          onMasterTokenSaved={onMasterTokenSaved}
          onClose={() => setShowChat(false)}
        />
      )}

      {showParticipants && (
        <div
          className="mtg-backdrop side"
          onClick={e => { if (e.target === e.currentTarget) setShowParticipants(false); }}
        >
          <div className="mtg-sheet mtg-drawer">
            <div className="mtg-sheet-head">
              <div>
                <div className="mtg-sheet-title">People</div>
                <div className="mtg-sheet-sub">{tileList.filter(t => !t.isScreenShare).length} in this {adHoc ? 'call' : 'meeting'}</div>
              </div>
              <button className="mtg-x" onClick={() => setShowParticipants(false)} title="Close"><SharedCloseIcon size={15} color="#fff" /></button>
            </div>
            {showMeetingChrome && waiting.length > 0 && (
              <div style={{ padding: '12px 14px', borderBottom: '1px solid var(--mtg-line)' }}>
                <div className="mtg-section-label" style={{ color: '#ff9b91', padding: '0 6px 6px' }}>Waiting to join · {waiting.length}</div>
                {waiting.map(w => (
                  <div key={w.user_id} className="mtg-person">
                    <span className="mtg-mini-av">{w.username.slice(0, 1).toUpperCase()}</span>
                    <span className="mtg-person-name">{w.username}</span>
                    <button className="mtg-btn small" onClick={() => denyGuest(w.user_id)} disabled={admitting === w.user_id}>Deny</button>
                    <button className="mtg-btn small primary" onClick={() => admitGuest(w.user_id)} disabled={admitting === w.user_id}>Admit</button>
                  </div>
                ))}
              </div>
            )}
            <div style={{ padding: '12px 14px', maxHeight: '40%', overflowY: 'auto', borderBottom: '1px solid var(--mtg-line)' }}>
              <div className="mtg-section-label" style={{ padding: '0 6px 6px' }}>In the {adHoc ? 'call' : 'meeting'}</div>
              {tileList.filter(t => !t.isScreenShare).map(t => (
                <div key={t.identity} className="mtg-person">
                  <span className="mtg-mini-av">{(t.displayName || t.identity).slice(0, 1).toUpperCase()}</span>
                  <span className="mtg-person-name">
                    {t.displayName}{t.isLocal && <span className="mtg-person-tag"> (You)</span>}
                  </span>
                  {t.isSpeaking && <span className="mtg-live-dot" title="Speaking" />}
                  {!t.micOn && <span className="mtg-person-tag">Muted</span>}
                  {canModerate && !t.isLocal && (
                    <button
                      className={`mtg-btn small${t.micOn ? ' danger' : ''}`}
                      onClick={() => moderateParticipantMic(t.identity, t.micOn)}
                      title={t.micOn ? `Mute ${t.displayName}` : `Ask ${t.displayName} to unmute`}
                    >{t.micOn ? 'Mute' : 'Ask to unmute'}</button>
                  )}
                </div>
              ))}
            </div>
            <div style={{ padding: '14px 20px 8px', flexShrink: 0 }}>
              <div className="mtg-section-label" style={{ marginBottom: 8 }}>Add people</div>
              <input
                autoFocus
                className="mtg-input"
                value={addSearch}
                onChange={e => setAddSearch(e.target.value)}
                placeholder="Search by name"
              />
            </div>
            {addError && <div className="mtg-error" style={{ padding: '0 20px 8px' }}>{addError}</div>}
            <div style={{ flex: 1, overflowY: 'auto', padding: '0 14px 14px' }}>
              {invitable.map(u => (
                <button
                  key={u.username}
                  className="mtg-invite-row"
                  onClick={() => invite(u.username)}
                  disabled={inviting === u.username}
                >
                  <span className="mtg-mini-av" style={{ width: 30, height: 30, fontSize: '0.74rem' }}>{u.username.slice(0, 1).toUpperCase()}</span>
                  <span className="mtg-person-name">{u.username}</span>
                  <span className="mtg-invite-cta">{inviting === u.username ? 'Inviting…' : 'Invite'}</span>
                </button>
              ))}
              {addSearch && invitable.length === 0 && (
                <div className="mtg-sheet-sub" style={{ padding: 10 }}>No one matches “{addSearch}”</div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// The "Connecting…" screen. Says what's happening when the first route
// doesn't work, so a slow join reads as progress, not a hang.
function JoinLoader({ phase, rejoining }: { phase: ConnectPhase | null; rejoining: boolean }) {
  const attempt = phase?.attempt ?? 1;
  const title = rejoining ? 'Reconnecting…' : 'Connecting…';
  const detail =
    !phase || attempt <= 1 ? (rejoining ? 'Your connection dropped. Getting you back in.' : 'Setting up audio and video')
      : phase.state === 'waiting' ? 'Trying another route…'
      : `Trying another route (${attempt} of ${phase.maxAttempts})`;
  return (
    <div className="meeting-join-loader" role="status" aria-live="polite">
      <span className="meeting-spinner" />
      <div style={{ fontSize: '0.98rem', fontWeight: 700, color: '#fff' }}>{title}</div>
      <div style={{ fontSize: '0.8rem', color: 'rgba(255,255,255,0.6)' }}>{detail}</div>
    </div>
  );
}

function TileCard({
  tile,
  videoRefs,
  trackRefs,
  compact,
  fill,
  capturingControl,
  onCapturedInput,
}: {
  tile: Tile;
  videoRefs: React.MutableRefObject<Record<string, HTMLVideoElement | null>>;
  trackRefs: React.MutableRefObject<Record<string, Track>>;
  compact?: boolean;
  fill?: boolean;
  /** True while I've been approved to control this exact tile's owner. */
  capturingControl?: boolean;
  onCapturedInput?: (event: Record<string, unknown>) => void;
}) {
  const lastMoveSentRef = useRef(0);
  return (
    <div
      className={`mtg-tile${compact ? ' compact' : ''}${capturingControl ? ' controlling' : tile.isSpeaking ? ' speaking' : ''}`}
      style={fill ? { height: '100%' } : { aspectRatio: '16/9', flexShrink: 0 }}
    >
      <video
        ref={el => {
          videoRefs.current[tile.identity] = el;
          if (el) {
            const track = trackRefs.current[tile.identity];
            if (track) track.attach(el);
          }
        }}
        autoPlay
        playsInline
        muted={tile.isLocal}
        style={{ width: '100%', height: '100%', objectFit: tile.isScreenShare ? 'contain' : 'cover', display: tile.camOn ? 'block' : 'none' }}
      />
      {capturingControl && onCapturedInput && (
        // Transparent, focusable capture surface — every pointer/key event
        // over this tile becomes one normalized remote-control event. Mapping
        // assumes the video fills this box without letterboxing; for a
        // screen-share (objectFit: contain) a wide-aspect target can leave
        // small unmapped margins — a known, documented limitation, not a bug.
        <div
          tabIndex={0}
          onPointerDown={e => {
            e.currentTarget.focus();
            const rect = e.currentTarget.getBoundingClientRect();
            const x = (e.clientX - rect.left) / rect.width;
            const y = (e.clientY - rect.top) / rect.height;
            onCapturedInput({ kind: 'move', x, y });
            onCapturedInput({ kind: 'click', button: e.button === 2 ? 'right' : e.button === 1 ? 'middle' : 'left', down: true });
          }}
          onPointerUp={e => {
            onCapturedInput({ kind: 'click', button: e.button === 2 ? 'right' : e.button === 1 ? 'middle' : 'left', down: false });
          }}
          onPointerMove={e => {
            const now = performance.now();
            if (now - lastMoveSentRef.current < 33) return; // ~30fps cap
            lastMoveSentRef.current = now;
            const rect = e.currentTarget.getBoundingClientRect();
            const x = (e.clientX - rect.left) / rect.width;
            const y = (e.clientY - rect.top) / rect.height;
            onCapturedInput({ kind: 'move', x, y });
          }}
          onWheel={e => {
            e.preventDefault();
            onCapturedInput({ kind: 'scroll', dx: e.deltaX, dy: e.deltaY });
          }}
          onKeyDown={e => {
            e.preventDefault();
            onCapturedInput({ kind: 'key', key: e.key, down: true });
          }}
          onKeyUp={e => {
            e.preventDefault();
            onCapturedInput({ kind: 'key', key: e.key, down: false });
          }}
          onContextMenu={e => e.preventDefault()}
          style={{ position: 'absolute', inset: 0, cursor: 'crosshair', outline: 'none' }}
        />
      )}
      {!tile.camOn && (
        <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <div className="mtg-avatar" style={{
            width: compact ? 34 : 88, height: compact ? 34 : 88,
            fontSize: compact ? '0.78rem' : '1.9rem',
          }}>
            {tile.displayName.slice(0, 1).toUpperCase()}
          </div>
        </div>
      )}
      {!tile.micOn && !tile.isScreenShare && (
        <div className="mtg-mic-off" style={{ width: compact ? 18 : 26, height: compact ? 18 : 26 }}>
          <svg width={compact ? 9 : 12} height={compact ? 9 : 12} viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2.2" strokeLinecap="round">
            <path d="M1 1l22 22M9 9v3a3 3 0 0 0 5.12 2.12M15 9.34V5a3 3 0 0 0-5.94-.6" />
            <path d="M17 16.95A7 7 0 0 1 5 12v-2M12 19v3" />
          </svg>
        </div>
      )}
      {!compact && (
        <div className="mtg-name">
          {tile.displayName}{tile.isLocal ? ' (You)' : ''}
        </div>
      )}
    </div>
  );
}

const miniPillStyle: React.CSSProperties = {
  position: 'fixed', bottom: 24, right: 24, zIndex: 2000,
  display: 'flex', alignItems: 'center', gap: 10,
  background: 'rgba(24,18,18,0.94)', border: '1px solid rgba(255,255,255,0.14)', borderRadius: 40,
  padding: '10px 14px', boxShadow: '0 8px 32px rgba(0,0,0,0.7)',
  minWidth: 220, maxWidth: 320, cursor: 'default',
};
const miniAvatarStyle: React.CSSProperties = {
  width: 36, height: 36, borderRadius: '50%', background: 'var(--accent, #c0392b)', color: '#fff',
  display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 800, fontSize: '0.8rem', flexShrink: 0,
};
const miniBtnStyle: React.CSSProperties = {
  width: 30, height: 30, borderRadius: '50%', background: 'rgba(255,255,255,0.12)', border: 'none', cursor: 'pointer',
  display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0,
};

function MicIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="9" y="2" width="6" height="12" rx="3" /><path d="M5 10a7 7 0 0 0 14 0" /><path d="M12 19v3" />
    </svg>
  );
}
function MicOffIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2" strokeLinecap="round">
      <path d="M1 1l22 22M9 9v3a3 3 0 0 0 5.12 2.12M15 9.34V5a3 3 0 0 0-5.94-.6" />
      <path d="M17 16.95A7 7 0 0 1 5 12v-2M12 19v3" />
    </svg>
  );
}
function VideoIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M23 7l-7 5 7 5V7z" /><rect x="1" y="5" width="15" height="14" rx="2" />
    </svg>
  );
}
function VideoOffIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M16 16v1a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h2m5.66 0H14a2 2 0 0 1 2 2v3.34l1 1L23 7v10" />
      <line x1="1" y1="1" x2="23" y2="23" />
    </svg>
  );
}
function ScreenShareIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="2" y="3" width="20" height="14" rx="2" /><path d="M8 21h8M12 17v4" /><path d="M12 7v6M9 10l3-3 3 3" />
    </svg>
  );
}
function ReactionIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="10" /><path d="M8 14s1.5 2 4 2 4-2 4-2" /><line x1="9" y1="9" x2="9.01" y2="9" /><line x1="15" y1="9" x2="15.01" y2="9" />
    </svg>
  );
}
function PersonAddIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M16 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" /><circle cx="8.5" cy="7" r="4" />
      <line x1="20" y1="8" x2="20" y2="14" /><line x1="17" y1="11" x2="23" y2="11" />
    </svg>
  );
}
function HangupIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M10.68 13.31a16 16 0 0 0 3.41 2.6l1.27-1.27a2 2 0 0 1 2.11-.45c.869.31 1.76.53 2.67.65A2 2 0 0 1 22 17.72V21a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 3h3.28a2 2 0 0 1 2 1.72c.12.91.34 1.8.65 2.67a2 2 0 0 1-.45 2.11z" transform="rotate(135 12 12)" />
    </svg>
  );
}
function PeopleIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" />
      <path d="M23 21v-2a4 4 0 0 0-3-3.87" /><path d="M16 3.13a4 4 0 0 1 0 7.75" />
    </svg>
  );
}
function CloseIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
    </svg>
  );
}
function MinimizeIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M8 3v3a2 2 0 0 1-2 2H3M21 8h-3a2 2 0 0 1-2-2V3M3 16h3a2 2 0 0 1 2 2v3M16 21v-3a2 2 0 0 1 2-2h3"/>
    </svg>
  );
}
function WhiteboardIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z" />
    </svg>
  );
}
function BreakoutIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="2" y="3" width="9" height="7" rx="1.5" /><rect x="13" y="3" width="9" height="7" rx="1.5" />
      <rect x="2" y="14" width="9" height="7" rx="1.5" /><rect x="13" y="14" width="9" height="7" rx="1.5" />
    </svg>
  );
}
function RecordIcon({ active }: { active: boolean }) {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none">
      <circle cx="12" cy="12" r="9" stroke="#fff" strokeWidth="2" />
      <circle cx="12" cy="12" r="5" fill={active ? '#ef4444' : 'none'} stroke={active ? '#ef4444' : '#fff'} strokeWidth="2" />
    </svg>
  );
}
function ChatIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
    </svg>
  );
}
function RemoteControlIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="2" y="4" width="20" height="14" rx="2" />
      <path d="M8 21h8M12 18v3" />
      <path d="M9 10l2 2-2 2M14 14h1" />
    </svg>
  );
}

function PinIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 17v5" />
      <path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z" />
    </svg>
  );
}

const pinHintStyle: React.CSSProperties = {
  position: 'absolute', top: 6, left: 6, width: 22, height: 22, borderRadius: 7,
  background: 'rgba(10,8,8,0.6)', color: '#fff', display: 'flex', alignItems: 'center',
  justifyContent: 'center', opacity: 0.85, pointerEvents: 'none',
};

const unpinBtnStyle: React.CSSProperties = {
  position: 'absolute', top: 10, left: 10, zIndex: 5, display: 'flex', alignItems: 'center',
  gap: 6, padding: '6px 12px', borderRadius: 999, border: '1px solid rgba(255,255,255,0.18)',
  background: 'rgba(10,8,8,0.62)', color: '#fff', fontSize: '0.72rem', fontWeight: 700, cursor: 'pointer',
};

function CaptionsIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect x="2" y="5" width="20" height="14" rx="3" />
      <path d="M10 10.5a2 2 0 1 0 0 3M17 10.5a2 2 0 1 0 0 3" />
    </svg>
  );
}
