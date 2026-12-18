"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  BookOpen,
  KeyRound,
  MoreHorizontal,
  Pencil,
  Phone,
  PhoneOff,
  Plus,
  ShoppingCart,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import { z } from "zod";
import { useDoPageAction, useGetPageData } from "@ajentify/chat";
import { Button } from "@/components/primitives/button";
import { Badge } from "@/components/ui/badge";
import { PageHeader } from "@/components/blocks/page-header";
import { EmptyState } from "@/components/blocks/empty-state";
import { ConfirmDialog } from "@/components/blocks/confirm-dialog";
import { CopyButton } from "@/components/blocks/copy-button";
import {
  PhoneNumberDialog,
  type PhoneNumberDialogState,
  type PhoneNumberInitialValues,
} from "@/components/blocks/phone-number-dialog";
import { TwilioSetupInstructionsDialog } from "@/components/blocks/twilio-setup-instructions";
import { DataTable, type ColumnDef } from "@/components/blocks/data-table";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useOrgStore } from "@/lib/stores/org-store";
import { useAgentsStore } from "@/lib/stores/agents-store";
import {
  phoneNumbersActions,
  usePhoneNumbersStore,
} from "@/lib/stores/phone-numbers-store";
import { ajIntents, useAjIntentsStore } from "@/lib/aj/intents";
import { resolveRegisterPhoneNumber } from "@/lib/aj/phone-tools";
import { toPhoneNumberSummary } from "@/lib/aj/summaries";
import { fail, stringArg, waitingForUser } from "@/lib/aj/tool-result";
import { isE164, normalizePhoneInput } from "@/lib/telephony/e164";
import { twilioVoiceWebhookUrl } from "@/lib/telephony/instructions";
import { formatDateTime, formatRelativeTime } from "@/lib/utils/date";
import { getErrorMessage } from "@/lib/api/errors";
import type { ApiPhoneNumber } from "@/types/api";

/** The connect form before it has reported: what it was opened with, and no token. */
function connectStateFromInitial(initial: PhoneNumberInitialValues | null): PhoneNumberDialogState {
  const phoneNumber = normalizePhoneInput(initial?.phone_number ?? "");
  return {
    phone_number: phoneNumber,
    phone_number_valid: isE164(phoneNumber),
    friendly_name: initial?.friendly_name ?? null,
    agent_id: initial?.agent_id ?? null,
    has_twilio_account_sid: !!initial?.twilio_account_sid,
    twilio_account_sid_valid: true,
    auth_token_entered: false,
    submitting: false,
    error: null,
  };
}

/**
 * The connect dialog as Aj sees it in the page state: what is filled in and
 * what it is waiting for. Says whether the auth token has been typed, and
 * never holds the token or the Account SID.
 */
function describeConnectDialog(state: PhoneNumberDialogState, agentNames: Map<string, string>) {
  let waiting_for: string;
  if (state.submitting) {
    waiting_for = "the number to be registered (the user clicked Connect)";
  } else {
    const steps: string[] = [];
    if (!state.phone_number_valid) {
      steps.push(
        state.phone_number
          ? "correct the phone number to E.164 format"
          : "enter the phone number in E.164 format"
      );
    }
    if (!state.twilio_account_sid_valid) steps.push("correct or clear the Twilio Account SID");
    if (!state.auth_token_entered) steps.push("type the Twilio Auth Token into the dialog");
    steps.push('click "Connect"');
    waiting_for = `the user to ${steps.join(", then ")}`;
  }
  return {
    kind: "connect_phone_number",
    phone_number: state.phone_number || null,
    friendly_name: state.friendly_name,
    agent_id: state.agent_id,
    agent_name: state.agent_id ? (agentNames.get(state.agent_id) ?? null) : null,
    has_twilio_account_sid: state.has_twilio_account_sid,
    auth_token_entered: state.auth_token_entered,
    error: state.error,
    waiting_for,
  };
}

export default function PhoneNumbersPage() {
  const orgId = useOrgStore((s) => s.activeOrgId);
  const data = usePhoneNumbersStore((s) => s.data);
  const loaded = usePhoneNumbersStore((s) => s.loaded);
  const loading = usePhoneNumbersStore((s) => s.loading);
  const error = usePhoneNumbersStore((s) => s.error);
  const ensureLoaded = usePhoneNumbersStore((s) => s.ensureLoaded);
  const agents = useAgentsStore((s) => s.data);
  const ensureAgents = useAgentsStore((s) => s.ensureLoaded);

  const [connectOpen, setConnectOpen] = useState(false);
  // What the connect dialog starts with when Aj opens it; null for a person's click.
  const [connectInitial, setConnectInitial] = useState<PhoneNumberInitialValues | null>(null);
  // Bumped on every open so the form starts again, also when it is already open.
  const [connectRequest, setConnectRequest] = useState(0);
  // What the open connect dialog holds now, reported by its form. Never the token.
  const [connectState, setConnectState] = useState<PhoneNumberDialogState | null>(null);
  const [editing, setEditing] = useState<ApiPhoneNumber | null>(null);
  const [instructionsFor, setInstructionsFor] = useState<ApiPhoneNumber | null>(null);
  const [instructionsOpen, setInstructionsOpen] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<ApiPhoneNumber | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<{ columnId: string; direction: "asc" | "desc" } | null>({
    columnId: "created_at",
    direction: "desc",
  });

  useEffect(() => {
    if (!orgId) return;
    ensureLoaded().catch(() => {});
    ensureAgents().catch(() => {});
  }, [orgId, ensureLoaded, ensureAgents]);

  const agentNameById = useMemo(() => {
    const m = new Map<string, string>();
    for (const a of agents) m.set(a.agent_id, a.agent_name);
    return m;
  }, [agents]);

  const openInstructions = useCallback((n: ApiPhoneNumber | null) => {
    setInstructionsFor(n);
    setInstructionsOpen(true);
  }, []);

  const openConnect = useCallback((initial: PhoneNumberInitialValues | null = null) => {
    setConnectInitial(initial);
    setConnectState(null);
    setConnectRequest((n) => n + 1);
    setConnectOpen(true);
  }, []);

  const onConnectOpenChange = useCallback((next: boolean) => {
    setConnectOpen(next);
    if (!next) {
      setConnectState(null);
      setConnectInitial(null);
    }
  }, []);

  // Aj's `register_phone_number` tool leaves the values it checked and comes
  // here. Taken on arrival, and when one is left while the page is already
  // open; taking it clears it, so a later visit opens nothing.
  useEffect(() => {
    const takeIntent = () => {
      const intent = ajIntents.takeRegisterPhoneNumber();
      if (!intent) return;
      // One dialog at a time: whatever else is open gives way.
      setEditing(null);
      setInstructionsOpen(false);
      setPendingDelete(null);
      openConnect(intent);
    };
    takeIntent();
    return useAjIntentsStore.subscribe(takeIntent);
  }, [openConnect]);

  const detach = useCallback(async (n: ApiPhoneNumber) => {
    try {
      await phoneNumbersActions.detach(n.phone_number_id);
      toast.success(`Detached ${n.phone_number}`);
    } catch (err) {
      toast.error(getErrorMessage(err, "Failed to detach number"));
    }
  }, []);

  const onDeleteConfirmed = useCallback(async () => {
    if (!pendingDelete) return;
    setDeleting(true);
    try {
      await phoneNumbersActions.remove(pendingDelete.phone_number_id);
      toast.success(`Removed ${pendingDelete.phone_number}`);
      setPendingDelete(null);
    } catch (err) {
      toast.error(getErrorMessage(err, "Failed to remove number"));
    } finally {
      setDeleting(false);
    }
  }, [pendingDelete]);

  // --- Aj page hooks --------------------------------------------------------
  const SetSearchArgs = useMemo(() => z.object({ query: z.string() }), []);
  const DeleteArgs = useMemo(() => z.object({ phone_number_id: z.string() }), []);

  // The dialog Aj (or the user) has open, so Aj can see what it caused. The
  // remove confirmation sits on top of anything else.
  const openDialog = useMemo(() => {
    if (pendingDelete) {
      return {
        kind: "delete_phone_number",
        phone_number_id: pendingDelete.phone_number_id,
        phone_number: pendingDelete.phone_number,
        waiting_for: deleting
          ? "the number to be removed (the user confirmed)"
          : 'the user to click "Remove" to confirm, or "Cancel" to keep the number',
      };
    }
    if (connectOpen) {
      return describeConnectDialog(
        connectState ?? connectStateFromInitial(connectInitial),
        agentNameById
      );
    }
    if (editing) {
      return {
        kind: "edit_phone_number",
        phone_number_id: editing.phone_number_id,
        phone_number: editing.phone_number,
        waiting_for:
          'the user to change the friendly name, replace the auth token or set the Account SID and click "Save", or "Cancel"',
      };
    }
    if (instructionsOpen) {
      return {
        kind: "twilio_setup_instructions",
        phone_number_id: instructionsFor?.phone_number_id ?? null,
        phone_number: instructionsFor?.phone_number ?? null,
        voice_webhook: { url: twilioVoiceWebhookUrl(), method: "POST" },
        waiting_for:
          `the user to set the number's voice webhook ("A call comes in") in the Twilio Console to voice_webhook.url with method POST, then click "Done"`,
      };
    }
    return null;
  }, [
    pendingDelete,
    deleting,
    connectOpen,
    connectState,
    connectInitial,
    editing,
    instructionsOpen,
    instructionsFor,
    agentNameById,
  ]);

  useGetPageData(
    () => ({
      data: {
        page: "phone_numbers",
        phone_number_count: data.length,
        search: query,
        phone_numbers: data.slice(0, 50).map((n) => ({
          ...toPhoneNumberSummary(n, agentNameById),
          has_twilio_auth_token: n.has_twilio_auth_token,
        })),
        open_dialog: openDialog,
        note:
          "Phone numbers route inbound Twilio calls to agents. Any agent can answer a number: the call runs on the agent's voice model, or on the platform's default voice model when it names none. To register a number, call the organization-wide tool register_phone_number from any page, or open_connect_dialog here, with what you already know (the number, a friendly name, the agent, the Account SID): the dialog opens with those filled in. The Twilio Auth Token is typed by the user into the dialog: never ask for it in the chat and never pass it to a tool or an action. After Connect the page shows the setup instructions for the voice webhook in the Twilio Console. To change which agent answers a number, or to detach it, call the organization-wide tool set_phone_number_agent, which takes effect at once. delete_phone_number opens a confirmation that only the user can click. Changing a number's friendly name, auth token or Account SID is done by the user from the row's menu. While a dialog is open, open_dialog says which one, what is filled in and what it is waiting for; otherwise it is null.",
      },
      actions: {
        set_search: {
          description: "Filter the visible numbers by a search query.",
          argsSchema: z.toJSONSchema(SetSearchArgs),
        },
        open_connect_dialog: {
          description:
            "Open the 'Connect your own Twilio number' dialog with the number, friendly name, answering agent and Account SID filled in. Registers nothing by itself: the user types the Twilio Auth Token into the dialog and clicks Connect. There is no argument for the auth token and you must never ask for it in the chat. Pass `phone_number` whenever you know it; with no arguments the dialog opens empty and the user has to fill in everything. Returns what the dialog is waiting for, or an error saying which value is not valid.",
          argsSchema: {
            type: "object",
            properties: {
              phone_number: {
                type: ["string", "null"],
                description:
                  "The Twilio number in E.164 format: a + followed by the country code and number, e.g. +61400000000.",
              },
              friendly_name: {
                type: ["string", "null"],
                description: "A label for the number shown in the dashboard, e.g. Front desk.",
              },
              agent_id: {
                type: ["string", "null"],
                description:
                  "The agent that should answer calls to the number. Any agent can. Null leaves the number unattached.",
              },
              twilio_account_sid: {
                type: ["string", "null"],
                description:
                  "The Twilio Account SID (AC followed by 32 hexadecimal characters), to accept calls from that account only. This is not the auth token.",
              },
            },
            additionalProperties: false,
          },
        },
        open_setup_instructions: {
          description: "Show the Twilio Console setup instructions (voice webhook URL and method).",
          argsSchema: { type: "object", properties: {}, additionalProperties: false },
        },
        delete_phone_number: {
          description:
            "Ask the user to confirm removing a phone number. Opens the confirmation dialog; nothing is removed until the user confirms.",
          argsSchema: z.toJSONSchema(DeleteArgs),
        },
      },
    }),
    [data, query, agentNameById, openDialog, SetSearchArgs, DeleteArgs]
  );

  useDoPageAction(
    async (key, args) => {
      if (key === "set_search") {
        const parsed = SetSearchArgs.parse(args);
        setQuery(parsed.query);
        return { ok: true, query: parsed.query };
      }
      if (key === "open_connect_dialog") {
        if (connectOpen && connectState?.submitting) {
          return fail(
            "the connect dialog is registering a number right now; read the page state again when it has finished.",
            "busy"
          );
        }
        if (editing) {
          return fail(
            `the "Edit number" dialog is open for ${editing.phone_number}; the user saves or cancels it first.`,
            "busy"
          );
        }
        const choice = await resolveRegisterPhoneNumber(args, {
          caller: "open_connect_dialog",
          numberRequired: false,
        });
        if (!choice.ok) return choice;
        // One dialog at a time: an unanswered remove confirmation is cancelled.
        if (!deleting) setPendingDelete(null);
        setInstructionsOpen(false);
        const initial: PhoneNumberInitialValues = {
          phone_number: choice.phone_number,
          friendly_name: choice.friendly_name,
          agent_id: choice.agent?.agent_id ?? null,
          twilio_account_sid: choice.twilio_account_sid,
        };
        openConnect(initial);
        const dialog = describeConnectDialog(connectStateFromInitial(initial), agentNameById);
        return waitingForUser(
          choice.phone_number
            ? `The "Connect your own Twilio number" dialog is open with ${choice.phone_number} filled in. The user types their Twilio Auth Token into the dialog (Twilio Console → Account → API keys & tokens) and clicks Connect. Nothing is registered until they do. Never ask for the token in the chat.`
            : 'The "Connect your own Twilio number" dialog is open with no number filled in. The user enters the number, types their Twilio Auth Token into the dialog and clicks Connect. Never ask for the token in the chat.',
          "After Connect the number is in phone_numbers in the page state and the page shows the Twilio setup instructions (open_dialog then has the voice webhook URL the user sets in the Twilio Console).",
          { open_dialog: dialog }
        );
      }
      if (key === "open_setup_instructions") {
        openInstructions(null);
        return { ok: true };
      }
      if (key === "delete_phone_number") {
        const phoneNumberId = stringArg(args?.phone_number_id);
        const target = data.find((n) => n.phone_number_id === phoneNumberId);
        if (!target) {
          return fail(
            phoneNumberId
              ? `no phone number with id '${phoneNumberId}' on this page; phone_numbers in the page state has the ids.`
              : "delete_phone_number is missing a `phone_number_id` argument; phone_numbers in the page state has the ids.",
            phoneNumberId ? "not_found" : "invalid_arguments"
          );
        }
        // A dialog the user may be typing in is not closed under them.
        if (connectOpen || editing) {
          return fail(
            `the "${connectOpen ? "Connect your own Twilio number" : "Edit number"}" dialog is open; the user finishes or closes it first.`,
            "busy"
          );
        }
        setInstructionsOpen(false);
        setPendingDelete(target);
        return waitingForUser(
          `The "Remove this number?" confirmation is open for ${target.phone_number}. The user clicks "Remove" to confirm. Nothing is removed until they do.`,
          "When the user has confirmed, the number is gone from phone_numbers in the page state and open_dialog is null. If they cancel, the number stays.",
          { awaiting_user_confirmation: true }
        );
      }
      return { ok: false, error: `unknown action: ${key}` };
    },
    [
      data,
      agentNameById,
      connectOpen,
      connectState,
      editing,
      deleting,
      openConnect,
      openInstructions,
      SetSearchArgs,
    ]
  );

  const columns = useMemo<ColumnDef<ApiPhoneNumber>[]>(
    () => [
      {
        id: "number",
        header: "Number",
        sortable: true,
        minWidth: "240px",
        sortValue: (n) => n.phone_number,
        searchValue: (n) => `${n.phone_number} ${n.friendly_name ?? ""}`,
        cell: (n) => (
          <div className="flex min-w-0 items-start gap-3">
            <div className="bg-muted text-primary mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-md">
              <Phone className="size-4" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-foreground flex items-center gap-1 font-mono text-sm font-medium">
                <span className="truncate">{n.phone_number}</span>
                <CopyButton value={n.phone_number} label="Copy number" />
              </div>
              <div className="text-muted-foreground truncate text-xs">
                {n.friendly_name || <span className="italic">No friendly name</span>}
              </div>
            </div>
          </div>
        ),
      },
      {
        id: "ownership",
        header: "Ownership",
        sortable: true,
        width: "130px",
        sortValue: (n) => n.ownership,
        cell: (n) =>
          n.ownership === "byo" ? (
            <Badge variant="outline">Your Twilio</Badge>
          ) : (
            <Badge variant="secondary">Ajentify</Badge>
          ),
      },
      {
        id: "agent",
        header: "Agent",
        sortable: true,
        minWidth: "180px",
        sortValue: (n) => (n.agent_id ? (agentNameById.get(n.agent_id) ?? n.agent_id) : ""),
        searchValue: (n) => (n.agent_id ? (agentNameById.get(n.agent_id) ?? n.agent_id) : ""),
        cell: (n) =>
          n.agent_id ? (
            <Link
              href={`/app/agents/${n.agent_id}`}
              onClick={(e) => e.stopPropagation()}
              className="text-foreground hover:text-primary text-sm underline-offset-2 transition-colors hover:underline"
            >
              {agentNameById.get(n.agent_id) ?? (
                <span className="font-mono text-xs">{n.agent_id.slice(0, 8)}…</span>
              )}
            </Link>
          ) : (
            <span className="text-muted-foreground text-sm italic">Unattached</span>
          ),
      },
      {
        id: "auth_token",
        header: "Auth token",
        sortable: true,
        width: "120px",
        sortValue: (n) => (n.has_twilio_auth_token ? 1 : 0),
        cell: (n) =>
          n.has_twilio_auth_token ? (
            <Badge variant="outline" className="gap-1">
              <KeyRound className="size-3" />
              Stored
            </Badge>
          ) : (
            <span className="text-muted-foreground text-xs">—</span>
          ),
      },
      {
        id: "created_at",
        header: "Created",
        sortable: true,
        width: "150px",
        sortValue: (n) => n.created_at,
        cell: (n) => (
          <span className="text-muted-foreground tabular-nums" title={formatDateTime(n.created_at)}>
            {formatRelativeTime(n.created_at)}
          </span>
        ),
      },
      {
        id: "actions",
        header: "",
        width: "56px",
        align: "right",
        cell: (n) => (
          <div onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-8"
                    aria-label={`Actions for ${n.phone_number}`}
                  />
                }
              >
                <MoreHorizontal className="size-4" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-48">
                <DropdownMenuItem onClick={() => setEditing(n)}>
                  <Pencil className="size-4" />
                  Edit
                </DropdownMenuItem>
                {n.ownership === "byo" && (
                  <DropdownMenuItem onClick={() => openInstructions(n)}>
                    <BookOpen className="size-4" />
                    Setup instructions
                  </DropdownMenuItem>
                )}
                {n.agent_id && (
                  <DropdownMenuItem onClick={() => void detach(n)}>
                    <PhoneOff className="size-4" />
                    Detach agent
                  </DropdownMenuItem>
                )}
                <DropdownMenuSeparator />
                <DropdownMenuItem variant="destructive" onClick={() => setPendingDelete(n)}>
                  <Trash2 className="size-4" />
                  Remove
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        ),
      },
    ],
    [agentNameById, detach, openInstructions]
  );

  const connectButton = (
    <Button variant="gradient" onClick={() => openConnect()}>
      <Plus className="size-4" />
      Connect your own Twilio number
    </Button>
  );
  const buyButton = (
    <span title="Buying numbers from Ajentify is coming soon">
      <Button variant="outline" disabled>
        <ShoppingCart className="size-4" />
        Buy a number from Ajentify (coming soon)
      </Button>
    </span>
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Phone numbers"
        subtitle="Twilio numbers that route inbound calls to your agents."
        actions={
          <>
            <Button variant="outline" onClick={() => openInstructions(null)}>
              <BookOpen className="size-4" />
              Setup instructions
            </Button>
            {buyButton}
            {connectButton}
          </>
        }
      />
      {error && <p className="text-destructive text-sm">{error}</p>}

      <DataTable<ApiPhoneNumber>
        data={data}
        columns={columns}
        getRowKey={(n) => n.phone_number_id}
        loading={loading}
        loaded={loaded}
        defaultSort={{ columnId: "created_at", direction: "desc" }}
        searchPlaceholder="Search numbers…"
        query={query}
        onQueryChange={setQuery}
        sort={sort}
        onSortChange={setSort}
        resourceLabel={{ singular: "number", plural: "numbers" }}
        emptyState={
          <EmptyState
            icon={Phone}
            title="No phone numbers yet"
            description="Connect a number you already own in Twilio and point it at an agent. Ajentify answers the call with the agent's voice."
            action={
              <div className="flex flex-wrap items-center justify-center gap-2">
                {buyButton}
                {connectButton}
              </div>
            }
          />
        }
      />

      <PhoneNumberDialog
        open={connectOpen}
        onOpenChange={onConnectOpenChange}
        initialValues={connectInitial}
        formKey={connectRequest}
        // Only while open: the form starts again as the dialog closes.
        onStateChange={connectOpen ? setConnectState : undefined}
        onSaved={(n, mode) => {
          if (mode === "created" && n.ownership === "byo") openInstructions(n);
        }}
      />

      <PhoneNumberDialog
        open={!!editing}
        onOpenChange={(next) => {
          if (!next) setEditing(null);
        }}
        phoneNumber={editing}
      />

      <TwilioSetupInstructionsDialog
        open={instructionsOpen}
        onOpenChange={setInstructionsOpen}
        phoneNumber={instructionsFor}
        onReplaceToken={(n) => {
          setInstructionsOpen(false);
          setEditing(n);
        }}
      />

      <ConfirmDialog
        open={!!pendingDelete}
        onOpenChange={(o) => {
          if (!o) setPendingDelete(null);
        }}
        title="Remove this number?"
        description={
          pendingDelete ? (
            <>
              <span className="text-foreground font-mono font-medium">
                {pendingDelete.phone_number}
              </span>{" "}
              is removed from Ajentify and calls to it will no longer be answered.
              {pendingDelete.ownership === "byo"
                ? " The number stays in your Twilio account — remember to clear its voice webhook there."
                : ""}
            </>
          ) : undefined
        }
        confirmLabel="Remove"
        loadingLabel="Removing"
        loading={deleting}
        onConfirm={onDeleteConfirmed}
      />
    </div>
  );
}
