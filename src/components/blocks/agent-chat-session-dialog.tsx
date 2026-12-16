"use client";

import { useCallback, useMemo, useRef } from "react";
import {
  AjentifyProvider,
  type AjentifyProxyRequest,
} from "@ajentify/chat";
import { ChatView } from "@ajentify/chat/ui";

import { Dialog, DialogContent } from "@/components/ui/dialog";
import { contextsApi } from "@/lib/api/contexts";
import { apiKeysApi } from "@/lib/api/api-keys";
import { useOrgStore } from "@/lib/stores/org-store";
import { chatWebsocketUrl } from "@/lib/session/start-agent-session";
import { useNewChatRepair } from "@/lib/session/use-new-chat-repair";
import {
  ClientToolResponseDialog,
  useManualToolResponder,
} from "@/components/blocks/client-tool-response-dialog";

export interface AgentChatSessionDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  agentId: string;
  agentName: string;
  agentSpeaksFirst: boolean;
  promptArgs: Record<string, string>;
  userDefined: Record<string, unknown>;
  /**
   * Open straight into a voice call (the builder's "Voice call" button)
   * instead of a text chat. The dialog is the same either way: the call's
   * transcript is the chat's message list, the user can type during the call,
   * and hanging up leaves a text chat on the same conversation.
   */
  startInCall?: boolean;
}

/** Development only (React StrictMode): keeps the new chat able to take a call. */
function NewChatRepair() {
  useNewChatRepair();
  return null;
}

/**
 * Isolated test session for a specific agent: a text chat that can turn into
 * a voice call and back (the call button in the SDK's message bar). Renders
 * its own `<AjentifyProvider>` (NOT the docked "Aj" provider) whose proxy
 * creates the context for THIS agent via `POST /context` and mints
 * client-scoped tokens via `POST /generate-api-key`. Mounted only while open
 * so its stores can never clobber the dashboard-wide Aj chat; closing it
 * unmounts the SDK's `ChatView` and the provider, either of which ends a call
 * that is still running.
 */
export function AgentChatSessionDialog({
  open,
  onOpenChange,
  agentId,
  agentName,
  agentSpeaksFirst,
  promptArgs,
  userDefined,
  startInCall = false,
}: AgentChatSessionDialogProps) {
  const responder = useManualToolResponder();

  // The context's client_id, stashed on create so generate_access_token can
  // mint a token scoped to the same client (TSS enforces this match). Only
  // read/written inside the proxy callback, never during render.
  const clientIdRef = useRef<string | null>(null);

  const onAjentifyProxyRequest = useCallback(
    async (request: AjentifyProxyRequest): Promise<unknown> => {
      switch (request.type) {
        case "create_context": {
          const ctx = await contextsApi.create({
            ...request.request,
            agent_id: agentId,
            prompt_args: promptArgs,
            user_defined: userDefined,
          });
          clientIdRef.current = ctx.client_id ?? null;
          return ctx;
        }
        case "generate_access_token": {
          const orgId = useOrgStore.getState().activeOrgId;
          if (!orgId) throw new Error("No active organization selected.");
          return apiKeysApi.generate({
            org_id: orgId,
            type: "client",
            client_id: clientIdRef.current ?? undefined,
          });
        }
        case "get_context":
          return contextsApi.get(request.contextId, true);
        case "get_context_history":
          // One-off session — no history browsing.
          return [];
        case "delete_context":
          // No delete endpoint wired; nothing to do.
          return undefined;
        default:
          return undefined;
      }
    },
    [agentId, promptArgs, userDefined]
  );

  const clientSideTools = useCallback(
    (
      toolName: string,
      toolInput: Record<string, unknown>,
      ctx: { toolCallId: string }
    ) =>
      responder.requestResponse({
        toolCallId: ctx.toolCallId,
        toolName,
        toolInput,
      }),
    [responder]
  );

  const config = useMemo(
    () => ({
      onAjentifyProxyRequest,
      websocketUrl: chatWebsocketUrl(),
      // Opening into a call: the chat stays a new chat that nothing was sent
      // in, and the call creates the conversation (as the voice dialog this
      // replaces did). With this flag on, the SDK would first connect the
      // text chat for the agent's written greeting, and the call could only
      // start after it. Whether the agent greets on the call is the voice
      // session's business, from the agent's own setting.
      agentSpeaksFirst: startInCall ? false : agentSpeaksFirst,
      clientSideTools,
      themeBridge: "shadcn" as const,
      // The call button in the message bar; its socket is derived from `websocketUrl`.
      voice: { enabled: true },
      onError: (err: unknown) => console.error("[agent-chat]", err),
    }),
    [onAjentifyProxyRequest, agentSpeaksFirst, startInCall, clientSideTools]
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        showCloseButton={false}
        className="h-[80vh] max-w-3xl overflow-hidden p-0 sm:max-w-3xl"
      >
        <AjentifyProvider config={config}>
          <NewChatRepair />
          <ChatView
            title={agentName}
            onClose={() => onOpenChange(false)}
            classNames={{ root: "h-full" }}
            // The org's own agent: show the context meter and what the test chat cost.
            usage
            // One call per time the dialog is opened; hanging up does not start another.
            autoStartCall={startInCall}
          />
          <ClientToolResponseDialog responder={responder} />
        </AjentifyProvider>
      </DialogContent>
    </Dialog>
  );
}
