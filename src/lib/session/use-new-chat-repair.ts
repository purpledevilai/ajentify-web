"use client";

import { useEffect } from "react";
import { useChat, useContextHistory } from "@ajentify/chat";

/**
 * Workaround for `@ajentify/chat` 0.11.0 under React StrictMode, which
 * `next dev` turns on. Remove it once the SDK no longer needs it.
 *
 * StrictMode unmounts and remounts every effect once, right after the first
 * mount. The SDK's provider disconnects the chat when it unmounts, so where a
 * provider mounts together with a new chat (the agent test dialog, the chat
 * page on `/app/chat`) that new chat is left with the status `disconnected`.
 * Sending the first message still works from there, which is why nobody
 * noticed; but the SDK only lets a voice call start on a new chat whose
 * status is `draft`, so the call button stays disabled and `autoStartCall`
 * never fires. Production builds do not run effects twice and never get here.
 *
 * A new chat that has been disconnected has nothing in it: start it again.
 * Call from a component inside the `AjentifyProvider`.
 */
export function useNewChatRepair(): void {
  const { isDraft, status } = useChat();
  const { clearCurrent, createNew } = useContextHistory();
  useEffect(() => {
    if (!isDraft || status !== "disconnected") return;
    clearCurrent();
    void createNew().catch(() => {});
  }, [isDraft, status, clearCurrent, createNew]);
}
