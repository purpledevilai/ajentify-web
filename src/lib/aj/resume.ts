/**
 * Keeps the user's conversation with Aj across a trip to a provider's sign-in
 * (Google, Microsoft, an MCP server's authorization page). The browser leaves
 * the dashboard for it and comes back with a full page load, which starts the
 * chat from nothing: the panel closed, a new conversation.
 *
 * The code that sends the browser away calls `rememberAjConversation()` first.
 * When the dashboard loads again, the Aj shell calls `takeAjResume()` and puts
 * the panel and the conversation back as they were.
 *
 * What is remembered lives in `sessionStorage`, so it belongs to the tab that
 * left and is gone when that tab closes. It is the conversation's id and
 * whether the panel was open; the messages are loaded again from the API.
 */

export const AJ_RESUME_STORAGE_KEY = "ajentify.aj.resume";

/**
 * How long a remembered conversation waits for the browser to come back. A
 * sign-in with a second factor can take minutes; a tab that returns to the
 * dashboard after longer than this starts as any other page load does.
 */
export const AJ_RESUME_MAX_AGE_MS = 30 * 60_000;

/** Where Aj was when the browser left. */
export interface AjResume {
  /** The conversation that was up; null when none had been started. */
  contextId: string | null;
  /** Whether the Aj panel was open. */
  open: boolean;
}

interface StoredAjResume extends AjResume {
  /** The signed-in user who left. Another user returning in the tab gets nothing. */
  userId: string | null;
  /** When the browser left, in ms since the epoch. */
  at: number;
}

/** Reads the chat's state now. Set by the Aj shell, which owns that state. */
type AjResumeSource = () => (AjResume & { userId: string | null }) | null;

let source: AjResumeSource | null = null;

function storage(): Storage | null {
  if (typeof window === "undefined") return null;
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

/**
 * Called by the Aj shell while it is mounted. Returns the function that
 * withdraws the source again.
 */
export function setAjResumeSource(next: AjResumeSource): () => void {
  source = next;
  return () => {
    if (source === next) source = null;
  };
}

/**
 * Call right before the browser is sent to a provider. Records the
 * conversation that is up and whether the panel is open. Does nothing when
 * Aj is not on the page or there is nothing to put back (panel closed, no
 * conversation), and never throws: leaving for the provider must not depend
 * on it.
 */
export function rememberAjConversation(): void {
  try {
    const s = storage();
    if (!s) return;
    const now = source?.() ?? null;
    if (!now || (!now.contextId && !now.open)) {
      s.removeItem(AJ_RESUME_STORAGE_KEY);
      return;
    }
    const stored: StoredAjResume = {
      contextId: now.contextId,
      open: now.open,
      userId: now.userId,
      at: Date.now(),
    };
    s.setItem(AJ_RESUME_STORAGE_KEY, JSON.stringify(stored));
  } catch {
    // Storage that is full or switched off: the conversation is not kept.
  }
}

/** Drops what was remembered, e.g. when the browser came back without a page load. */
export function forgetAjConversation(): void {
  try {
    storage()?.removeItem(AJ_RESUME_STORAGE_KEY);
  } catch {
    // Nothing to drop.
  }
}

/**
 * What to put back after a page load, cleared in the same step so it is used
 * once. null when nothing was remembered, when it is older than
 * `AJ_RESUME_MAX_AGE_MS`, or when it was another user's.
 */
export function takeAjResume(userId: string | null | undefined): AjResume | null {
  let raw: string | null;
  try {
    const s = storage();
    if (!s) return null;
    raw = s.getItem(AJ_RESUME_STORAGE_KEY);
    if (raw === null) return null;
    s.removeItem(AJ_RESUME_STORAGE_KEY);
  } catch {
    return null;
  }

  let stored: Partial<StoredAjResume> | null;
  try {
    stored = JSON.parse(raw) as Partial<StoredAjResume> | null;
  } catch {
    return null;
  }
  if (!stored || typeof stored !== "object") return null;

  const age = Date.now() - (typeof stored.at === "number" ? stored.at : 0);
  if (age < 0 || age > AJ_RESUME_MAX_AGE_MS) return null;
  if (!userId || stored.userId !== userId) return null;

  const contextId =
    typeof stored.contextId === "string" && stored.contextId ? stored.contextId : null;
  const open = stored.open === true;
  if (!contextId && !open) return null;
  return { contextId, open };
}
