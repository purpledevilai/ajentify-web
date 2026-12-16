"use client";

import { useEffect } from "react";
import { useAjentifyStores, useChatPanel, useContextHistory } from "@ajentify/chat";

import { forgetAjConversation, setAjResumeSource, takeAjResume } from "@/lib/aj/resume";
import { useAuthStore } from "@/lib/stores/auth-store";

/**
 * Puts Aj back as it was after the browser returns from a provider's sign-in
 * (`@/lib/aj/resume`): the panel open again, on the conversation that was up.
 * Renders nothing. Must be a descendant of the `AjentifyProvider`.
 *
 * It also tells `rememberAjConversation()` what the chat's state is, since
 * the code that sends the browser away is outside React.
 */
export function AjConversationKeeper() {
  const stores = useAjentifyStores();
  const { setOpen } = useChatPanel();
  const { switchTo, clearCurrent } = useContextHistory();

  useEffect(
    () =>
      setAjResumeSource(() => ({
        // The conversation on screen. Null for a new chat nothing was sent in.
        contextId: stores.currentContext.getState().contextId,
        open: stores.panel.getState().open,
        userId: useAuthStore.getState().user?.id ?? null,
      })),
    [stores]
  );

  // Once per page load. Taking clears what was remembered, so the second run
  // of this effect in development finds nothing.
  useEffect(() => {
    const resume = takeAjResume(useAuthStore.getState().user?.id);
    if (!resume) return;
    const { contextId } = resume;
    // `switchTo` sets the conversation at once and loads its messages after,
    // so the panel opened below renders with it. A panel that renders
    // without a conversation starts a new one.
    if (contextId) {
      switchTo(contextId).catch(() => {
        // Deleted or expired meanwhile, or the API could not be reached.
        // Leave the chat on a new conversation instead of a loading one,
        // unless the user has moved on to another conversation already.
        if (stores.currentContext.getState().contextId === contextId) clearCurrent();
      });
    }
    if (resume.open) setOpen(true);
  }, [stores, switchTo, clearCurrent, setOpen]);

  // The Back button at the provider can bring this page back as it was left,
  // conversation included, without a page load. Nothing to put back then.
  useEffect(() => {
    const onPageShow = (e: PageTransitionEvent) => {
      if (e.persisted) forgetAjConversation();
    };
    window.addEventListener("pageshow", onPageShow);
    return () => window.removeEventListener("pageshow", onPageShow);
  }, []);

  return null;
}
