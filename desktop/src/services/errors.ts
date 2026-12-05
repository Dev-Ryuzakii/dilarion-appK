/**
 * Turn an arbitrary thrown value into a clear, friendly, actionable message for
 * the user, while preserving the raw technical detail in the console for
 * debugging. This does NOT change control flow — callers still decide where and
 * when to surface the returned string; it only standardizes the wording so the
 * same failure reads the same way everywhere (and so raw exception text like
 * "Failed to fetch", "Load failed" or a bare HTTP status never reaches a user).
 *
 * Pass a `fallback` that describes the specific thing that failed in friendly,
 * actionable terms (e.g. "Couldn't send your message. Please try again."). It
 * is used whenever the failure isn't a recognized network/auth/size/server case.
 */
export function userMessage(err: unknown, fallback: string): string {
  // Always keep the real detail in the logs — never surfaced to the user.
  console.error('[dilarion]', fallback, err);

  const status: unknown = (err as any)?.status ?? (err as any)?.response?.status;
  const raw = String((err as any)?.message ?? err ?? '');

  // Network / connectivity failures (browser fetch throws TypeError "Failed to
  // fetch"; Tauri's HTTP client throws "error sending request" / timeouts).
  if (
    err instanceof TypeError ||
    /failed to fetch|load failed|networkerror|network error|error sending request|timed? ?out|timeout|connection|econn|refused|unreachable|dns|offline/i.test(raw)
  ) {
    return "Can't reach the server. Check your connection and try again.";
  }

  if (status === 401 || status === 403) {
    // A LiveKit room rejecting its own token, or this call not being in the
    // room yet, is not the chat session dying. Saying so was hanging the
    // call up and sending people to sign in again.
    const name = String((err as { name?: string })?.name ?? '');
    if (
      name === 'ConnectionError' ||
      /video token|not an active participant|waiting for the host|livekit/i.test(raw)
    ) {
      return fallback;
    }
    return 'Your session expired. Please sign in again.';
  }
  if (status === 413) {
    return 'That file is too large to send.';
  }
  if (typeof status === 'number' && status >= 500) {
    return 'Something went wrong on our end. Please try again in a moment.';
  }

  return fallback;
}

/** The raw reason behind an error, short enough to show under a friendly
 * message ("Details: …") so a failure on someone's machine can be reported
 * instead of guessed at. Tauri's HTTP plugin rejects with plain strings, which
 * have no .message, so those are covered too. */
export function errorDetail(err: unknown): string {
  const raw = typeof err === 'string' ? err : (err as any)?.message ?? (() => { try { return JSON.stringify(err); } catch { return String(err); } })();
  return String(raw ?? '').replace(/\s+/g, ' ').trim().slice(0, 200);
}
