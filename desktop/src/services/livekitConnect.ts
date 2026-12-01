import { DisconnectReason, Room, type RoomConnectOptions } from 'livekit-client';
import { getIceServers, getLiveKitToken, type LiveKitTokenResponse } from './api';

// One place that knows how to get into a LiveKit room and stay there.
//
// Why this exists: a join is two different connections. The signalling
// WebSocket comes up first, and at that moment everyone else already sees you
// in the room. The media path (ICE) comes up after. When ICE fails, the other
// side shows a tile that never gets video, and this side used to show "Can't
// reach the server" and give up after one try.
//
// The ladder below changes HOW media is routed on each attempt, so a network
// that blocks one path still gets in through another:
//   1. our ICE list (STUN + our TURN), direct UDP/TCP to the SFU allowed
//   2. LiveKit's own ICE list (its built-in TURN, when the server enables it)
//   3. our TURN only (relay)  — gets through firewalls that block UDP
//   4. LiveKit's TURN only (relay)
// then round again, with a fresh token each time.

export type ConnectPhase =
  | { state: 'connecting'; attempt: number; maxAttempts: number; route: string }
  | { state: 'waiting'; attempt: number; maxAttempts: number; retryInMs: number; lastError: string };

/** Errors that will not get better by trying again. */
export function isFatalJoinError(err: unknown): boolean {
  const status = (err as { status?: number })?.status;
  return status === 403 || status === 404 || status === 503;
}

interface Route {
  label: string;
  useOurIce: boolean;
  relayOnly: boolean;
}

const ROUTES: Route[] = [
  { label: 'direct', useOurIce: true, relayOnly: false },
  { label: 'server relay', useOurIce: false, relayOnly: false },
  { label: 'relay', useOurIce: true, relayOnly: true },
  { label: 'server relay only', useOurIce: false, relayOnly: true },
];

const BACKOFF_MS = [0, 400, 900, 1500, 2500, 4000, 5000];

let iceCache: { at: number; servers: RTCIceServer[] | null } | null = null;
const ICE_CACHE_MS = 10 * 60 * 1000;

async function cachedIceServers(token: string): Promise<RTCIceServer[] | null> {
  if (iceCache && Date.now() - iceCache.at < ICE_CACHE_MS) return iceCache.servers;
  const servers = await getIceServers(token);
  // Don't cache a miss; the next attempt asks again.
  if (servers) iceCache = { at: Date.now(), servers };
  return servers;
}

/** Fetch ICE servers ahead of time so the join doesn't wait on them. */
export function prefetchIceServers(token: string): void {
  cachedIceServers(token).catch(() => {});
}

export interface ConnectResult {
  creds: LiveKitTokenResponse;
  attempts: number;
  route: string;
}

/**
 * Join `room`, retrying across ICE routes until it works, `isCancelled()`
 * turns true, or `maxAttempts` run out. A 403/404/503 stops at once.
 * `onCreds` runs as soon as the first token arrives (before media is up), so
 * the caller can read kind/call_type without waiting on ICE.
 */
export async function connectRoomWithRetry(opts: {
  room: Room;
  token: string;
  conferenceId: number;
  displayName?: string;
  maxAttempts?: number;
  isCancelled: () => boolean;
  onPhase?: (phase: ConnectPhase) => void;
  onCreds?: (creds: LiveKitTokenResponse) => void;
}): Promise<ConnectResult> {
  const { room, token, conferenceId, displayName, isCancelled, onPhase, onCreds } = opts;
  const maxAttempts = opts.maxAttempts ?? 8;
  let lastErr: unknown = null;
  let credsSeen = false;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    if (isCancelled()) throw new CancelledJoin();
    const route = ROUTES[(attempt - 1) % ROUTES.length];
    onPhase?.({ state: 'connecting', attempt, maxAttempts, route: route.label });

    try {
      // Token and ICE in parallel: each is one round trip to the API.
      const [creds, ours] = await Promise.all([
        getLiveKitToken(token, conferenceId, displayName),
        route.useOurIce ? cachedIceServers(token).catch(() => null) : Promise.resolve(null),
      ]);
      if (isCancelled()) throw new CancelledJoin();
      if (!credsSeen) { credsSeen = true; onCreds?.(creds); }

      const rtcConfig: RTCConfiguration = {};
      if (route.useOurIce && ours && ours.length > 0) rtcConfig.iceServers = ours;
      if (route.relayOnly) rtcConfig.iceTransportPolicy = 'relay';

      const connectOpts: RoomConnectOptions = {
        autoSubscribe: true,
        // LiveKit's own internal retries are on top of ours; keep them short
        // so a dead route fails fast and the next one gets its turn.
        maxRetries: 1,
        peerConnectionTimeout: 12_000,
        websocketTimeout: 10_000,
        ...(Object.keys(rtcConfig).length > 0 ? { rtcConfig } : {}),
      };

      await room.connect(creds.url, creds.token, connectOpts);
      if (isCancelled()) { await room.disconnect(); throw new CancelledJoin(); }
      if (attempt > 1) console.info(`[livekit] connected on attempt ${attempt} via ${route.label}`);
      return { creds, attempts: attempt, route: route.label };
    } catch (err) {
      if (err instanceof CancelledJoin) throw err;
      lastErr = err;
      console.warn(`[livekit] attempt ${attempt} (${route.label}) failed`, err);
      // A half-open room (signal up, ICE down) shows a ghost tile to everyone
      // else. Leave cleanly before the next try.
      try { await room.disconnect(); } catch { /* not connected */ }
      if (isFatalJoinError(err)) throw err;
      if (attempt < maxAttempts) {
        const wait = BACKOFF_MS[Math.min(attempt, BACKOFF_MS.length - 1)];
        onPhase?.({
          state: 'waiting', attempt, maxAttempts, retryInMs: wait,
          lastError: String((err as Error)?.message ?? err),
        });
        await sleepUnlessOnline(wait, isCancelled);
      }
    }
  }
  throw lastErr ?? new Error('Could not connect to the call');
}

export class CancelledJoin extends Error {
  constructor() { super('join cancelled'); this.name = 'CancelledJoin'; }
}

/** Sleep, but wake early when the network comes back. */
function sleepUnlessOnline(ms: number, isCancelled: () => boolean): Promise<void> {
  return new Promise(resolve => {
    if (ms <= 0) { resolve(); return; }
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      window.clearTimeout(t);
      window.clearInterval(poll);
      window.removeEventListener('online', finish);
      resolve();
    };
    const t = window.setTimeout(finish, ms);
    const poll = window.setInterval(() => { if (isCancelled()) finish(); }, 250);
    window.addEventListener('online', finish);
  });
}

/**
 * Disconnects that mean "you're done here" — don't rejoin after these.
 * Anything else (signal drop, ICE death, server restart) is a network problem
 * and the caller should quietly rejoin.
 */
export function isFinalDisconnect(reason: DisconnectReason | undefined): boolean {
  return (
    reason === DisconnectReason.CLIENT_INITIATED ||
    reason === DisconnectReason.DUPLICATE_IDENTITY ||
    reason === DisconnectReason.PARTICIPANT_REMOVED ||
    reason === DisconnectReason.ROOM_DELETED ||
    reason === DisconnectReason.ROOM_CLOSED
  );
}

/** Words for the error once every attempt failed. */
export function connectFailureMessage(err: unknown): string {
  const status = (err as { status?: number })?.status;
  if (status === 404) return 'This call has already ended.';
  if (status === 403) return "You're not part of this call.";
  if (status === 503) return "Video calls aren't set up on this server yet.";
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return "You're offline. We'll join as soon as your connection is back.";
  }
  return "We couldn't set up the call's audio and video from this network. We're still trying — or press Try again.";
}
