"use client";

import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  Blocks,
  CircleCheck,
  MoreHorizontal,
  Plus,
  RefreshCw,
  Trash2,
  TriangleAlert,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { z } from "zod";
import { useDoPageAction, useGetPageData } from "@ajentify/chat";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/primitives/button";
import { PageHeader } from "@/components/blocks/page-header";
import { EmptyState } from "@/components/blocks/empty-state";
import { ConfirmDialog } from "@/components/blocks/confirm-dialog";
import { CopyButton } from "@/components/blocks/copy-button";
import {
  ConnectIntegrationDialog,
  type ConnectIntegrationDialogState,
  type ConnectIntegrationInitialValues,
} from "@/components/blocks/connect-integration-dialog";
import { IntegrationLogo } from "@/components/blocks/integration-logo";
import { DataTable, type ColumnDef } from "@/components/blocks/data-table";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useOrgStore } from "@/lib/stores/org-store";
import { useAgentsStore } from "@/lib/stores/agents-store";
import { integrationDeleteSentence } from "@/lib/agents/detach-copy";
import {
  useIntegrationsStore,
  useIntegrationTypesStore,
  integrationsActions,
} from "@/lib/stores/integrations-store";
import {
  ACCESS_LABELS,
  integrationTypeLabel,
  orderedAccess,
  providerLabel,
  toIntegrationSummary,
} from "@/lib/integrations/display";
import { ajIntents, useAjIntentsStore } from "@/lib/aj/intents";
import { accessPhrase, resolveConnectIntegration } from "@/lib/aj/integration-tools";
import { apiFailure, fail, stringArg, waitingForUser } from "@/lib/aj/tool-result";
import { formatDateTime, formatRelativeTime } from "@/lib/utils/date";
import { getErrorMessage } from "@/lib/api/errors";
import type { ApiIntegration, ApiIntegrationType } from "@/types/api";

/**
 * The connect dialog as Aj sees it in the page state: what is filled in and
 * what it is waiting for.
 */
function describeConnectDialog(
  state: ConnectIntegrationDialogState,
  types: ApiIntegrationType[],
  typesLoaded: boolean
) {
  const type = types.find((t) => t.type === state.type);
  const provider = type ? providerLabel(type.provider) : "the provider";
  let waiting_for: string;
  if (state.submitting) {
    waiting_for = `the browser to reach ${provider}, where the user approves the access`;
  } else if (!typesLoaded) {
    waiting_for = "the list of products to load in the dialog";
  } else if (!type) {
    waiting_for =
      "the user to pick a product in the dialog, then click Continue and approve the access at the provider";
  } else if (state.access.length === 0) {
    waiting_for = "the user to tick Read or Write in the dialog";
  } else {
    waiting_for = `the user to click "Continue to ${provider}" and approve the access at ${provider}`;
  }
  return {
    kind: "connect_integration",
    type: state.type,
    label: type?.label ?? null,
    provider: type?.provider ?? null,
    access: state.access,
    waiting_for,
  };
}

function Integrations() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const orgId = useOrgStore((s) => s.activeOrgId);
  const data = useIntegrationsStore((s) => s.data);
  const loaded = useIntegrationsStore((s) => s.loaded);
  const loading = useIntegrationsStore((s) => s.loading);
  const error = useIntegrationsStore((s) => s.error);
  const ensureLoaded = useIntegrationsStore((s) => s.ensureLoaded);
  const types = useIntegrationTypesStore((s) => s.data);
  const typesLoaded = useIntegrationTypesStore((s) => s.loaded);
  const ensureTypesLoaded = useIntegrationTypesStore((s) => s.ensureLoaded);
  // Only read for the delete dialog: which agents' prompts mention the id.
  const agents = useAgentsStore((s) => s.data);
  const agentsLoaded = useAgentsStore((s) => s.loaded);
  const ensureAgents = useAgentsStore((s) => s.ensureLoaded);

  const [connectOpen, setConnectOpen] = useState(false);
  const [reconnectTarget, setReconnectTarget] = useState<ApiIntegration | null>(null);
  // What the connect dialog starts with when Aj opens it; null for a person's click.
  const [connectInitial, setConnectInitial] = useState<ConnectIntegrationInitialValues | null>(
    null
  );
  // Bumped on every open so the form starts again, also when it is already open.
  const [connectRequest, setConnectRequest] = useState(0);
  // What the open connect dialog holds now, reported by its form.
  const [connectState, setConnectState] = useState<ConnectIntegrationDialogState | null>(null);
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<{
    columnId: string;
    direction: "asc" | "desc";
  } | null>({ columnId: "created_at", direction: "desc" });
  const [pendingDelete, setPendingDelete] = useState<ApiIntegration | null>(null);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    // A failed load is kept in the store's `error`, shown below the header.
    if (orgId) ensureLoaded().catch(() => undefined);
  }, [orgId, ensureLoaded]);

  useEffect(() => {
    // Without it the delete dialog stays neutral about which agents are affected.
    if (orgId) ensureAgents().catch(() => undefined);
  }, [orgId, ensureAgents]);

  useEffect(() => {
    // Labels fall back to the type key until this lands; the dialog shows
    // the failure itself if it never does.
    ensureTypesLoaded().catch(() => undefined);
  }, [ensureTypesLoaded]);

  const labelOf = useCallback(
    (i: ApiIntegration) => integrationTypeLabel(i.type, types),
    [types]
  );
  // Only types the API offers can be (re)connected. Until the list has
  // loaded, leave the action available and let the dialog decide.
  const canReconnect = useCallback(
    (i: ApiIntegration) => !typesLoaded || types.some((t) => t.type === i.type),
    [types, typesLoaded]
  );

  const openConnect = useCallback((initial: ConnectIntegrationInitialValues | null = null) => {
    setReconnectTarget(null);
    setConnectInitial(initial);
    setConnectState(null);
    setConnectRequest((n) => n + 1);
    setConnectOpen(true);
  }, []);

  const openReconnect = useCallback((i: ApiIntegration) => {
    setReconnectTarget(i);
    setConnectInitial(null);
    setConnectState(null);
    setConnectRequest((n) => n + 1);
    setConnectOpen(true);
  }, []);

  const onConnectOpenChange = useCallback((next: boolean) => {
    setConnectOpen(next);
    if (!next) setConnectState(null);
  }, []);

  // Aj's `connect_integration` tool leaves the product and access it checked
  // and comes here. Taken on arrival, and when one is left while the page is
  // already open; taking it clears it, so a later visit opens nothing.
  useEffect(() => {
    const takeIntent = () => {
      const intent = ajIntents.takeConnectIntegration();
      if (!intent) return;
      // One dialog at a time: an unanswered delete confirmation is cancelled.
      setPendingDelete(null);
      openConnect({ type: intent.type, access: intent.access });
    };
    takeIntent();
    return useAjIntentsStore.subscribe(takeIntent);
  }, [openConnect]);

  const onDeleteConfirmed = useCallback(async () => {
    if (!pendingDelete) return;
    setDeleting(true);
    try {
      await integrationsActions.delete(pendingDelete.integration_id);
      toast.success(`Deleted ${nameOf(pendingDelete, labelOf(pendingDelete))}`);
      setPendingDelete(null);
    } catch (err) {
      toast.error(getErrorMessage(err, "Failed to delete integration"));
    } finally {
      setDeleting(false);
    }
  }, [pendingDelete, labelOf]);

  // The callback page lands here with ?connected=<integration_id>.
  const connectedId = searchParams.get("connected");
  const justConnected = connectedId
    ? data.find((i) => i.integration_id === connectedId)
    : undefined;

  // --- Aj page hooks --------------------------------------------------------
  const SetSearchArgs = useMemo(() => z.object({ query: z.string() }), []);
  const DeleteArgs = useMemo(() => z.object({ integration_id: z.string() }), []);

  // The dialog Aj (or the user) has open, so Aj can see what it caused. The
  // delete confirmation sits on top of anything else.
  const openDialog = useMemo(() => {
    if (pendingDelete) {
      return {
        kind: "delete_integration",
        integration_id: pendingDelete.integration_id,
        label: labelOf(pendingDelete),
        account: pendingDelete.account,
        waiting_for: deleting
          ? "the integration to be deleted (the user confirmed)"
          : 'the user to click "Delete" to confirm, or "Cancel" to keep the integration',
      };
    }
    if (!connectOpen) return null;
    if (reconnectTarget) {
      const provider = providerLabel(reconnectTarget.provider);
      return {
        kind: "reconnect_integration",
        integration_id: reconnectTarget.integration_id,
        type: reconnectTarget.type,
        label: labelOf(reconnectTarget),
        account: reconnectTarget.account,
        access: connectState?.access ?? orderedAccess(reconnectTarget.access),
        waiting_for: connectState?.submitting
          ? `the browser to reach ${provider}, where the user signs in again`
          : `the user to click "Continue to ${provider}" and sign in with the same account`,
      };
    }
    return describeConnectDialog(
      connectState ?? {
        type: connectInitial?.type ?? null,
        access: connectInitial?.access ?? [],
        submitting: false,
      },
      types,
      typesLoaded
    );
  }, [
    pendingDelete,
    deleting,
    connectOpen,
    reconnectTarget,
    connectState,
    connectInitial,
    labelOf,
    types,
    typesLoaded,
  ]);

  useGetPageData(
    () => ({
      data: {
        page: "integrations",
        integration_count: data.length,
        search: query,
        integrations: data.slice(0, 50).map((i) => ({
          ...toIntegrationSummary(i),
          label: labelOf(i),
        })),
        // The values `open_connect_dialog` and `connect_integration` accept.
        connectable_types: types.map((t) => ({
          type: t.type,
          label: t.label,
          provider: t.provider,
          access_options: orderedAccess(t.access_options),
        })),
        // Set when the browser has just come back from the provider.
        just_connected_integration_id: justConnected?.integration_id ?? null,
        open_dialog: openDialog,
        note:
          "An integration connects one Google or Microsoft account for one product (Gmail, Google Calendar, Sheets, Docs, Drive, Outlook). Agents reference it by integration_id in their prompt, and its access (read / write) limits what the product's tools can do. To connect one, call the organization-wide tool connect_integration from any page, or open_connect_dialog here, with the product and access you already know: the dialog opens with them filled in. Clicking Continue and approving at Google or Microsoft is the user's step; the browser leaves the dashboard for it and returns to this page, where just_connected_integration_id names the new integration. To restore an integration whose status is needs_reauth, connect its type again and have the user sign in with the same account. delete_integration opens a confirmation that only the user can click. While a dialog is open, open_dialog says which one, what is filled in and what it is waiting for; otherwise it is null.",
      },
      actions: {
        set_search: {
          description: "Filter the visible integrations by a search query.",
          argsSchema: z.toJSONSchema(SetSearchArgs),
        },
        open_connect_dialog: {
          description:
            "Open the 'Connect an integration' dialog with the product selected and the access ticked. Connects nothing by itself: the user clicks Continue in the dialog and approves at Google or Microsoft, and the browser leaves the dashboard for that. Pass `type` whenever you know the product; with no arguments the dialog opens empty and the user has to pick everything. Returns what the dialog is waiting for, or an error listing the valid values.",
          argsSchema: {
            type: "object",
            properties: {
              type: {
                type: ["string", "null"],
                description:
                  "The product to select: a `type` from connectable_types in the page state, e.g. gmail.",
              },
              access: {
                type: ["array", "null"],
                items: { type: "string", enum: ["read", "write"] },
                description:
                  "The access to tick: read, write or both, limited to the product's access_options. Null ticks everything the product offers.",
              },
            },
            additionalProperties: false,
          },
        },
        delete_integration: {
          description:
            "Ask the user to confirm deleting an integration. Opens the confirmation dialog; nothing is deleted until the user confirms.",
          argsSchema: z.toJSONSchema(DeleteArgs),
        },
      },
    }),
    [data, query, labelOf, types, justConnected, openDialog, SetSearchArgs, DeleteArgs]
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
            "the connect dialog is already sending the browser to the provider; wait for the user to come back to this page.",
            "busy"
          );
        }
        // A named product is checked against the API's list, which may still be loading.
        let known = types;
        if (stringArg(args?.type) && !typesLoaded) {
          try {
            known = await ensureTypesLoaded();
          } catch (err) {
            return apiFailure(err, "could not load the products that can be connected");
          }
        }
        const choice = resolveConnectIntegration(known, args, {
          caller: "open_connect_dialog",
          typeRequired: false,
        });
        if (!choice.ok) return choice;
        if (!deleting) setPendingDelete(null);
        openConnect({ type: choice.type?.type ?? null, access: choice.access });
        const dialog = describeConnectDialog(
          { type: choice.type?.type ?? null, access: choice.access ?? [], submitting: false },
          known,
          true
        );
        if (!choice.type) {
          return waitingForUser(
            'The "Connect an integration" dialog is open with no product selected. The user picks a product and the access, clicks Continue and approves at the provider.',
            "The browser leaves the dashboard for the provider and returns to this page; just_connected_integration_id in the page state then names the new integration.",
            { open_dialog: dialog }
          );
        }
        const provider = providerLabel(choice.type.provider);
        return waitingForUser(
          `The "Connect an integration" dialog is open with ${choice.type.label} selected and ${accessPhrase(choice.access ?? [])} access ticked. The user clicks "Continue to ${provider}" and approves the access at ${provider}. Nothing is connected until they do.`,
          `The browser leaves the dashboard for ${provider} and returns to this page; just_connected_integration_id in the page state then names the new integration.`,
          { open_dialog: dialog }
        );
      }
      if (key === "delete_integration") {
        const parsed = DeleteArgs.parse(args);
        const target = data.find((i) => i.integration_id === parsed.integration_id);
        if (!target) {
          return { ok: false, error: `no integration with id ${parsed.integration_id}` };
        }
        if (connectOpen) {
          if (connectState?.submitting) {
            return fail(
              "the connect dialog is sending the browser to the provider; wait for the user to come back to this page.",
              "busy"
            );
          }
          // One dialog at a time.
          onConnectOpenChange(false);
        }
        setPendingDelete(target);
        return { ok: true, awaiting_user_confirmation: true };
      }
      return { ok: false, error: `unknown action: ${key}` };
    },
    [
      data,
      types,
      typesLoaded,
      ensureTypesLoaded,
      connectOpen,
      connectState,
      deleting,
      openConnect,
      onConnectOpenChange,
      SetSearchArgs,
      DeleteArgs,
    ]
  );

  const columns = useMemo<ColumnDef<ApiIntegration>[]>(
    () => [
      {
        id: "product",
        header: "Integration",
        sortable: true,
        minWidth: "300px",
        sortValue: (i) => labelOf(i).toLowerCase(),
        searchValue: (i) => `${labelOf(i)} ${i.type} ${i.integration_id}`,
        cell: (i) => (
          <div className="flex min-w-0 items-start gap-3">
            <IntegrationLogo type={i.type} className="mt-0.5" />
            <div className="min-w-0 flex-1">
              <div className="text-foreground text-sm font-medium break-words">
                {labelOf(i)}
              </div>
              <div className="text-muted-foreground mt-0.5 flex items-center gap-1 font-mono text-xs">
                <span className="truncate" title={i.integration_id}>
                  {i.integration_id}
                </span>
                <CopyButton value={i.integration_id} label="Copy integration id" />
              </div>
            </div>
          </div>
        ),
      },
      {
        id: "account",
        header: "Account",
        sortable: true,
        minWidth: "200px",
        sortValue: (i) => i.account?.toLowerCase() ?? null,
        searchValue: (i) => i.account ?? "",
        cell: (i) =>
          i.account ? (
            <span className="text-sm break-all">{i.account}</span>
          ) : (
            <span className="text-muted-foreground">—</span>
          ),
      },
      {
        id: "access",
        header: "Access",
        width: "140px",
        cell: (i) => {
          const access = orderedAccess(i.access);
          return access.length > 0 ? (
            <div className="flex flex-wrap gap-1">
              {access.map((a) => (
                <Badge key={a} variant={a === "write" ? "outline" : "secondary"}>
                  {ACCESS_LABELS[a]}
                </Badge>
              ))}
            </div>
          ) : (
            <span className="text-muted-foreground">—</span>
          );
        },
      },
      {
        id: "status",
        header: "Status",
        sortable: true,
        width: "170px",
        sortValue: (i) => i.status,
        cell: (i) =>
          i.status === "needs_reauth" ? (
            <div className="flex flex-col items-start gap-1">
              <Badge
                variant="destructive"
                className="gap-1"
                title="The provider stopped accepting this connection. Reconnect it to get agents working again."
              >
                <TriangleAlert className="size-3" />
                Needs reconnect
              </Badge>
              {canReconnect(i) && (
                <button
                  type="button"
                  onClick={() => openReconnect(i)}
                  className="text-foreground focus-visible:ring-ring rounded-sm text-xs underline underline-offset-2 focus-visible:ring-2 focus-visible:outline-none"
                >
                  Reconnect
                </button>
              )}
            </div>
          ) : (
            <Badge variant="secondary">Active</Badge>
          ),
      },
      {
        id: "created_at",
        header: "Connected",
        sortable: true,
        width: "140px",
        sortValue: (i) => i.created_at,
        cell: (i) => (
          <span
            className="text-muted-foreground tabular-nums"
            title={formatDateTime(i.created_at)}
          >
            {formatRelativeTime(i.created_at)}
          </span>
        ),
      },
      {
        id: "actions",
        header: "",
        width: "56px",
        align: "right",
        cell: (i) => (
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-8"
                  aria-label={`Actions for ${nameOf(i, labelOf(i))}`}
                />
              }
            >
              <MoreHorizontal className="size-4" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-40">
              {canReconnect(i) && (
                <DropdownMenuItem onClick={() => openReconnect(i)}>
                  <RefreshCw className="size-4" />
                  Reconnect
                </DropdownMenuItem>
              )}
              <DropdownMenuItem
                variant="destructive"
                onClick={() => setPendingDelete(i)}
              >
                <Trash2 className="size-4" />
                Delete
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        ),
      },
    ],
    [labelOf, canReconnect, openReconnect]
  );

  const connectButton = (
    <Button variant="gradient" onClick={() => openConnect()}>
      <Plus className="size-4" />
      Connect integration
    </Button>
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Integrations"
        subtitle="Google and Microsoft accounts your agents can work in, each with the access you choose."
        actions={connectButton}
      />
      {error && <p className="text-destructive text-sm">{error}</p>}

      {justConnected && (
        <div
          role="status"
          className="border-border bg-card flex items-start gap-3 rounded-xl border p-4 shadow-sm"
        >
          <CircleCheck className="text-primary mt-0.5 size-5 shrink-0" aria-hidden="true" />
          <div className="min-w-0 flex-1 space-y-1">
            <p className="text-sm font-medium">
              {nameOf(justConnected, labelOf(justConnected))} is connected
            </p>
            <p className="text-muted-foreground text-sm">
              Put its integration id in an agent&apos;s prompt so the agent knows
              which account to use.
            </p>
            <div className="text-muted-foreground flex items-center gap-1 font-mono text-xs">
              <span className="truncate">{justConnected.integration_id}</span>
              <CopyButton
                value={justConnected.integration_id}
                label="Copy new integration id"
              />
            </div>
          </div>
          <Button
            variant="ghost"
            size="icon"
            className="size-8"
            aria-label="Dismiss"
            onClick={() => router.replace("/app/integrations")}
          >
            <X className="size-4" />
          </Button>
        </div>
      )}

      <DataTable<ApiIntegration>
        data={data}
        columns={columns}
        getRowKey={(i) => i.integration_id}
        loading={loading}
        loaded={loaded}
        defaultSort={{ columnId: "created_at", direction: "desc" }}
        searchPlaceholder="Search integrations…"
        query={query}
        onQueryChange={setQuery}
        sort={sort}
        onSortChange={setSort}
        resourceLabel={{ singular: "integration", plural: "integrations" }}
        emptyState={
          <EmptyState
            icon={Blocks}
            title="No integrations yet"
            description="An integration connects a Google or Microsoft account — Gmail, Calendar, Sheets, Docs, Drive or Outlook — so your agents can work in it. Connect an account, choose read or write access, then put the integration id in an agent's prompt."
            action={connectButton}
          />
        }
      />

      <ConnectIntegrationDialog
        open={connectOpen}
        onOpenChange={onConnectOpenChange}
        reconnect={reconnectTarget}
        initialValues={connectInitial}
        formKey={connectRequest}
        onStateChange={setConnectState}
      />

      <ConfirmDialog
        open={!!pendingDelete}
        onOpenChange={(o) => {
          if (!o) setPendingDelete(null);
        }}
        title="Delete this integration?"
        description={
          pendingDelete ? (
            <>
              <span className="text-foreground font-medium">
                {nameOf(pendingDelete, labelOf(pendingDelete))}
              </span>{" "}
              (<code className="font-mono text-xs">{pendingDelete.integration_id}</code>)
              will be removed.{" "}
              {integrationDeleteSentence({
                integrationId: pendingDelete.integration_id,
                agents: agentsLoaded ? agents : null,
              })}{" "}
              This only removes it from Ajentify — to
              withdraw the access itself, remove Ajentify in your{" "}
              {pendingDelete.provider ? `${providerLabel(pendingDelete.provider)} ` : ""}
              account&apos;s settings.
            </>
          ) : undefined
        }
        confirmLabel="Delete"
        loadingLabel="Deleting"
        loading={deleting}
        onConfirm={onDeleteConfirmed}
      />
    </div>
  );
}

/** "Gmail · jane@example.com", or just the product when the account is unknown. */
function nameOf(i: ApiIntegration, label: string): string {
  return i.account ? `${label} · ${i.account}` : label;
}

export default function IntegrationsPage() {
  return (
    // useSearchParams needs a Suspense boundary to prerender.
    <Suspense fallback={null}>
      <Integrations />
    </Suspense>
  );
}
