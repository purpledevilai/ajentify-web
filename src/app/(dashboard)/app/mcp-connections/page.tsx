"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { CheckSquare, Plug, Plus, Trash2, Lock, LockOpen } from "lucide-react";
import { toast } from "sonner";
import { z } from "zod";
import { useDoPageAction, useGetPageData } from "@ajentify/chat";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/primitives/button";
import { PageHeader } from "@/components/blocks/page-header";
import { EmptyState } from "@/components/blocks/empty-state";
import { ConfirmDialog } from "@/components/blocks/confirm-dialog";
import {
  DataTable,
  type BulkAction,
  type ColumnDef,
} from "@/components/blocks/data-table";
import { useOrgStore } from "@/lib/stores/org-store";
import {
  useMcpConnectionsStore,
  mcpConnectionsActions,
} from "@/lib/stores/mcp-connections-store";
import { useAgentsStore } from "@/lib/stores/agents-store";
import {
  deletedMessage,
  detachConfirmSentence,
  removedFromAgentsSuffix,
} from "@/lib/agents/detach-copy";
import { toMcpConnectionPageSummary } from "@/lib/aj/mcp-tools";
import { fail, waitingForUser } from "@/lib/aj/tool-result";
import { formatDateTime, formatRelativeTime } from "@/lib/utils/date";
import { getErrorMessage } from "@/lib/api/errors";
import type { ApiMcpConnection } from "@/types/api";

export default function McpConnectionsPage() {
  const router = useRouter();
  const orgId = useOrgStore((s) => s.activeOrgId);
  const data = useMcpConnectionsStore((s) => s.data);
  const loaded = useMcpConnectionsStore((s) => s.loaded);
  const loading = useMcpConnectionsStore((s) => s.loading);
  const error = useMcpConnectionsStore((s) => s.error);
  const ensureLoaded = useMcpConnectionsStore((s) => s.ensureLoaded);
  // The delete confirmation names the agents a connection will be removed from.
  const agents = useAgentsStore((s) => s.data);
  const agentsLoaded = useAgentsStore((s) => s.loaded);
  const ensureAgents = useAgentsStore((s) => s.ensureLoaded);

  const [bulkMode, setBulkMode] = useState(false);
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<{ columnId: string; direction: "asc" | "desc" } | null>({
    columnId: "updated_at",
    direction: "desc",
  });
  // A single delete Aj asked for. People delete through bulk select, whose
  // confirmation lives in the table.
  const [pendingDelete, setPendingDelete] = useState<ApiMcpConnection | null>(null);
  const [deleting, setDeleting] = useState(false);
  // The dialog's "which agents" sentence as it read when Delete was pressed:
  // the delete takes the connection off the cached agents, which would
  // otherwise rewrite the still-open dialog to "No agents use it."
  const [usedByAtDelete, setUsedByAtDelete] = useState<string | null>(null);

  useEffect(() => {
    if (orgId) {
      ensureLoaded();
      // Best effort: the dialog has neutral copy for when this has not landed.
      ensureAgents().catch(() => undefined);
    }
  }, [orgId, ensureLoaded, ensureAgents]);

  const pendingUsedBy = pendingDelete
    ? (usedByAtDelete ??
      detachConfirmSentence({
        kind: "mcp_connection",
        ids: [pendingDelete.mcp_connection_id],
        agents: agentsLoaded ? agents : null,
      }))
    : null;

  const onDeleteConfirmed = useCallback(async () => {
    if (!pendingDelete) return;
    setDeleting(true);
    setUsedByAtDelete(pendingUsedBy);
    try {
      const detached = await mcpConnectionsActions.delete(pendingDelete.mcp_connection_id);
      toast.success(deletedMessage(`"${pendingDelete.name}"`, detached));
    } catch (err) {
      toast.error(getErrorMessage(err, "Could not delete the connection"));
    } finally {
      setDeleting(false);
      setPendingDelete(null);
      setUsedByAtDelete(null);
    }
  }, [pendingDelete, pendingUsedBy]);

  // --- Aj page hooks --------------------------------------------------------
  const SetSearchArgs = useMemo(() => z.object({ query: z.string() }), []);
  const DeleteArgs = useMemo(() => z.object({ mcp_connection_id: z.string() }), []);

  useGetPageData(
    () => ({
      data: {
        page: "mcp_connections",
        loaded,
        load_error: error,
        mcp_connection_count: data.length,
        search: query,
        mcp_connections: data.slice(0, 50).map(toMcpConnectionPageSummary),
        open_dialog: pendingDelete
          ? {
              kind: "confirm_delete_mcp_connection",
              mcp_connection_id: pendingDelete.mcp_connection_id,
              name: pendingDelete.name,
              consequence: `${pendingUsedBy} This cannot be undone.`,
              deleting,
              waiting_for: "the user to click Delete or Cancel in the dialog",
            }
          : null,
        note:
          "An MCP connection links an external MCP server by URL. The tools selected on it become available to the agents it is attached to; it is attached to an agent in the agent builder. Each row gives the server's host and how many tools are selected; list_mcp_connections gives the selected tools by name. Create a connection with the organization-wide tool create_mcp_connection, not by opening the New connection page, and choose its tools with list_mcp_server_tools and set_mcp_connection_tools: those take effect immediately. Deleting is the user's decision: delete_mcp_connection opens the confirmation dialog and nothing is deleted until the user clicks Delete. Bulk select is the user's own way to delete several at once; its confirmation dialog does not show in open_dialog.",
      },
      actions: {
        set_search: {
          description: "Filter the visible MCP connections by a search query (name or URL).",
          argsSchema: z.toJSONSchema(SetSearchArgs),
        },
        delete_mcp_connection: {
          description:
            "Ask the user to confirm deleting an MCP connection. Opens the confirmation dialog, which names the agents it will be removed from; nothing is deleted until the user clicks Delete.",
          argsSchema: z.toJSONSchema(DeleteArgs),
        },
      },
    }),
    [data, loaded, error, query, pendingDelete, pendingUsedBy, deleting, SetSearchArgs, DeleteArgs]
  );

  useDoPageAction(
    async (key, args) => {
      if (key === "set_search") {
        const parsed = SetSearchArgs.safeParse(args);
        if (!parsed.success) {
          return fail(
            "set_search needs `query`: the text to filter by (an empty string clears it).",
            "invalid_arguments"
          );
        }
        setQuery(parsed.data.query);
        return { ok: true, query: parsed.data.query };
      }
      if (key === "delete_mcp_connection") {
        const parsed = DeleteArgs.safeParse(args);
        if (!parsed.success) {
          return fail(
            "delete_mcp_connection needs `mcp_connection_id`; the page state lists the ids.",
            "invalid_arguments"
          );
        }
        const target = data.find((c) => c.mcp_connection_id === parsed.data.mcp_connection_id);
        if (!target) {
          return fail(
            `no MCP connection with id '${parsed.data.mcp_connection_id}' is in the active organization; the page state lists the ids.`,
            "not_found"
          );
        }
        if (deleting) {
          return fail(
            "a delete the user confirmed is still running; read the page state again when it is done.",
            "busy"
          );
        }
        setPendingDelete(target);
        return waitingForUser(
          `The confirmation dialog for "${target.name}" is open. The user clicks Delete to delete the connection, or Cancel to keep it.`,
          "Read the page state: open_dialog is null once the user has answered, and the connection is gone from mcp_connections if they deleted it.",
          { mcp_connection_id: target.mcp_connection_id }
        );
      }
      return fail(`unknown action: ${key}`, "unknown_action");
    },
    [data, deleting, SetSearchArgs, DeleteArgs]
  );

  const columns = useMemo<ColumnDef<ApiMcpConnection>[]>(
    () => [
      {
        id: "name",
        header: "Name",
        sortable: true,
        minWidth: "260px",
        sortValue: (c) => c.name.toLowerCase(),
        searchValue: (c) => `${c.name} ${c.mcp_url}`,
        cell: (c) => (
          <div className="flex min-w-0 items-start gap-3">
            <div className="bg-muted text-primary mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-md">
              <Plug className="size-4" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-foreground text-sm font-medium break-words">
                {c.name}
              </div>
              <div className="text-muted-foreground truncate text-xs" title={c.mcp_url}>
                {c.mcp_url}
              </div>
            </div>
          </div>
        ),
      },
      {
        id: "tools",
        header: "Tools",
        sortable: true,
        width: "100px",
        sortValue: (c) => c.selected_tools.length,
        cell: (c) => (
          <Badge variant="secondary">
            {c.selected_tools.length} selected
          </Badge>
        ),
      },
      {
        id: "auth",
        header: "Auth",
        sortable: true,
        width: "120px",
        sortValue: (c) => (c.requires_auth ? "oauth" : "none"),
        cell: (c) =>
          c.requires_auth ? (
            <Badge variant="outline" className="gap-1">
              <Lock className="size-3" />
              OAuth
            </Badge>
          ) : (
            <Badge variant="secondary" className="gap-1">
              <LockOpen className="size-3" />
              None
            </Badge>
          ),
      },
      {
        id: "updated_at",
        header: "Updated",
        sortable: true,
        width: "160px",
        sortValue: (c) => c.updated_at,
        cell: (c) => (
          <span
            className="text-muted-foreground tabular-nums"
            title={formatDateTime(c.updated_at)}
          >
            {formatRelativeTime(c.updated_at)}
          </span>
        ),
      },
    ],
    []
  );

  const bulkActions = useMemo<BulkAction<ApiMcpConnection>[]>(
    () => [
      {
        id: "delete",
        label: "Delete",
        icon: Trash2,
        variant: "destructive",
        confirm: {
          title: (rows) =>
            rows.length === 1
              ? "Delete this MCP connection?"
              : `Delete ${rows.length} MCP connections?`,
          description: (rows) =>
            `${detachConfirmSentence({
              kind: "mcp_connection",
              ids: rows.map((r) => r.mcp_connection_id),
              agents: agentsLoaded ? agents : null,
            })} This cannot be undone.`,
          confirmLabel: "Delete",
        },
        async run(rows) {
          const results = await Promise.allSettled(
            rows.map((r) => mcpConnectionsActions.delete(r.mcp_connection_id))
          );
          // Agents the API removed the deleted connections from.
          const detached = results.flatMap((r) =>
            r.status === "fulfilled" ? r.value : []
          );
          const failed = results.filter((r) => r.status === "rejected").length;
          if (failed > 0) {
            throw new Error(
              `Deleted ${rows.length - failed} of ${rows.length} connections · ${failed} failed${removedFromAgentsSuffix(detached)}`
            );
          }
          return deletedMessage(
            rows.length === 1
              ? `"${rows[0].name}"`
              : `${rows.length} connections`,
            detached
          );
        },
      },
    ],
    [agents, agentsLoaded]
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="MCP Connections"
        subtitle="Connect to MCP servers and expose a chosen subset of their tools to agents."
        actions={
          <>
            <Button
              variant={bulkMode ? "solid" : "outline"}
              onClick={() => setBulkMode((v) => !v)}
              disabled={data.length === 0}
            >
              <CheckSquare className="size-4" />
              {bulkMode ? "Exit bulk select" : "Bulk select"}
            </Button>
            <Button
              variant="gradient"
              onClick={() => router.push("/app/mcp-connections/new")}
            >
              <Plus className="size-4" />
              New connection
            </Button>
          </>
        }
      />
      {error && <p className="text-destructive text-sm">{error}</p>}

      <DataTable<ApiMcpConnection>
        data={data}
        columns={columns}
        getRowKey={(c) => c.mcp_connection_id}
        rowHref={(c) => `/app/mcp-connections/${c.mcp_connection_id}`}
        loading={loading}
        loaded={loaded}
        defaultSort={{ columnId: "updated_at", direction: "desc" }}
        searchPlaceholder="Search connections…"
        query={query}
        onQueryChange={setQuery}
        sort={sort}
        onSortChange={setSort}
        bulkSelectMode={bulkMode}
        onBulkSelectModeChange={setBulkMode}
        bulkActions={bulkActions}
        resourceLabel={{ singular: "connection", plural: "connections" }}
        emptyState={
          <EmptyState
            icon={Plug}
            title="No MCP connections yet"
            description="Connect an MCP server to make its tools available to your agents."
            action={
              <Button
                variant="gradient"
                onClick={() => router.push("/app/mcp-connections/new")}
              >
                <Plus className="size-4" />
                New connection
              </Button>
            }
          />
        }
      />

      <ConfirmDialog
        open={!!pendingDelete}
        onOpenChange={(o) => {
          if (!o) setPendingDelete(null);
        }}
        title="Delete this MCP connection?"
        description={pendingUsedBy ? `${pendingUsedBy} This cannot be undone.` : undefined}
        confirmLabel="Delete"
        confirmVariant="destructive"
        loading={deleting}
        onConfirm={onDeleteConfirmed}
      />
    </div>
  );
}
