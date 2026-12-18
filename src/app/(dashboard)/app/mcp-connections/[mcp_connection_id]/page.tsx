"use client";

import { Suspense, useEffect, useMemo, useState } from "react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft, KeyRound, Loader2, RefreshCw, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { z } from "zod";
import { useDoPageAction, useGetPageData, type PageData } from "@ajentify/chat";
import { Button } from "@/components/primitives/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { PageHeader } from "@/components/blocks/page-header";
import { BuilderSection } from "@/components/blocks/builder-section";
import { ConfirmDialog } from "@/components/blocks/confirm-dialog";
import { McpToolPicker } from "@/components/blocks/mcp-tool-picker";
import {
  useMcpConnectionsStore,
  mcpConnectionsActions,
} from "@/lib/stores/mcp-connections-store";
import { useAgentsStore } from "@/lib/stores/agents-store";
import {
  deletedMessage,
  detachConfirmSentence,
} from "@/lib/agents/detach-copy";
import { discoverMcp, listMcpTools, startMcpOAuth } from "@/lib/mcp/connect";
import {
  mcpConnectionPath,
  toMcpConnectionPageSummary,
  toMcpPageTools,
  withoutMcpUrl,
} from "@/lib/aj/mcp-tools";
import { hostOf } from "@/lib/aj/summaries";
import { fail, waitingForUser } from "@/lib/aj/tool-result";
import { getErrorMessage } from "@/lib/api/errors";
import type { ApiMcpConnection, McpToolDef } from "@/types/api";

function sameToolNames(a: McpToolDef[], b: McpToolDef[]): boolean {
  const names = (tools: McpToolDef[]) => JSON.stringify(tools.map((t) => t.name).sort());
  return names(a) === names(b);
}

function McpConnectionBuilder() {
  const router = useRouter();
  const params = useParams<{ mcp_connection_id: string }>();
  const searchParams = useSearchParams();
  const justConnected = searchParams.get("connected") === "1";
  const justReconnected = searchParams.get("reconnected") === "1";
  const connectionId = params.mcp_connection_id;

  const getById = useMcpConnectionsStore((s) => s.getById);
  // The cached row: it changes under the open page when Aj's
  // set_mcp_connection_tools saves a new selection.
  const stored = useMcpConnectionsStore((s) =>
    s.data.find((c) => c.mcp_connection_id === connectionId)
  );
  // The delete confirmation names the agents this connection will be removed from.
  const agents = useAgentsStore((s) => s.data);
  const agentsLoaded = useAgentsStore((s) => s.loaded);
  const ensureAgents = useAgentsStore((s) => s.ensureLoaded);

  const [connection, setConnection] = useState<ApiMcpConnection | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [name, setName] = useState("");
  const [mcpUrl, setMcpUrl] = useState("");
  const [selected, setSelected] = useState<string[]>([]);

  // Live tool list fetched from the server (falls back to the saved snapshot).
  const [liveTools, setLiveTools] = useState<McpToolDef[] | null>(null);
  const [fetchingTools, setFetchingTools] = useState(false);
  const [needsReauth, setNeedsReauth] = useState(false);
  const [toolsError, setToolsError] = useState<string | null>(null);

  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  // The dialog's "which agents" sentence as it read when Delete was pressed:
  // the delete takes the connection off the cached agents, which would
  // otherwise rewrite the still-open dialog to "No agents use it."
  const [usedByAtDelete, setUsedByAtDelete] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const c = await getById(connectionId);
      if (cancelled) return;
      if (!c) {
        setNotFound(true);
        return;
      }
      setConnection(c);
      setName(c.name);
      setMcpUrl(c.mcp_url);
      setSelected(c.selected_tools.map((t) => t.name));
    })();
    return () => {
      cancelled = true;
    };
  }, [connectionId, getById]);

  // A change saved elsewhere while the page is open is taken over during
  // render: the tool switches follow a selection that changed, and a name or
  // URL the user is editing is left alone.
  if (connection && stored && stored !== connection) {
    setConnection(stored);
    if (!sameToolNames(stored.selected_tools, connection.selected_tools)) {
      setSelected(stored.selected_tools.map((t) => t.name));
    }
    if (name === connection.name) setName(stored.name);
    if (mcpUrl === connection.mcp_url) setMcpUrl(stored.mcp_url);
  }

  useEffect(() => {
    // Best effort: the dialog has neutral copy for when this has not landed.
    ensureAgents().catch(() => undefined);
  }, [ensureAgents]);

  async function refreshTools(conn: ApiMcpConnection) {
    setToolsError(null);
    setNeedsReauth(false);
    setFetchingTools(true);
    try {
      // The backend refreshes the stored token on a 401; needs_reauth means the
      // refresh token is gone/invalid and the user must re-authorize.
      const resp = await listMcpTools({
        mcp_url: conn.mcp_url,
        mcp_connection_id: conn.mcp_connection_id,
      });
      if (resp.needs_reauth) {
        setNeedsReauth(true);
        setLiveTools(conn.selected_tools);
        return;
      }
      setLiveTools(resp.tools);
    } catch (err: unknown) {
      setToolsError(getErrorMessage(err, "Could not fetch the server's tools"));
      setLiveTools(conn.selected_tools);
    } finally {
      setFetchingTools(false);
    }
  }

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- starting the fetch marks it as running
    if (connection) refreshTools(connection);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connection?.mcp_connection_id]);

  const displayTools: McpToolDef[] = useMemo(() => {
    if (liveTools) return liveTools;
    return connection?.selected_tools ?? [];
  }, [liveTools, connection]);

  const dirty = useMemo(() => {
    if (!connection) return false;
    const savedNames = connection.selected_tools.map((t) => t.name).sort();
    const currentNames = [...selected].sort();
    return (
      name !== connection.name ||
      mcpUrl !== connection.mcp_url ||
      JSON.stringify(savedNames) !== JSON.stringify(currentNames)
    );
  }, [connection, name, mcpUrl, selected]);

  async function onSave() {
    if (!connection) return;
    setSaveError(null);
    setSaving(true);
    try {
      // Persist the fresh tool defs for the chosen names so schemas stay current.
      const source = displayTools.length > 0 ? displayTools : connection.selected_tools;
      const chosen = source.filter((t) => selected.includes(t.name));
      const updated = await mcpConnectionsActions.update(connection.mcp_connection_id, {
        name: name.trim(),
        mcp_url: mcpUrl.trim(),
        selected_tools: chosen,
      });
      setConnection(updated);
    } catch (err: unknown) {
      setSaveError(getErrorMessage(err, "Could not save the connection"));
    } finally {
      setSaving(false);
    }
  }

  const usedBy = detachConfirmSentence({
    kind: "mcp_connection",
    ids: [connectionId],
    agents: agentsLoaded ? agents : null,
  });

  async function onDelete() {
    if (!connection) return;
    setDeleting(true);
    setUsedByAtDelete(usedBy);
    try {
      const detached = await mcpConnectionsActions.delete(
        connection.mcp_connection_id
      );
      toast.success(deletedMessage(`"${connection.name}"`, detached));
      router.push("/app/mcp-connections");
    } catch (err: unknown) {
      setSaveError(getErrorMessage(err, "Could not delete the connection"));
      setDeleting(false);
      setUsedByAtDelete(null);
      setConfirmDelete(false);
    }
  }

  async function onReconnect() {
    if (!connection) return;
    try {
      const discovery = await discoverMcp(connection.mcp_url);
      if (!discovery.requires_auth) {
        refreshTools(connection);
        return;
      }
      // With the id, the sign-in renews this connection instead of saving a
      // second one beside it.
      await startMcpOAuth({
        name: connection.name,
        mcpUrl: connection.mcp_url,
        discovery,
        mcpConnectionId: connection.mcp_connection_id,
      });
    } catch (err: unknown) {
      setToolsError(getErrorMessage(err, "Could not start re-authorization"));
    }
  }

  // --- Aj page hooks --------------------------------------------------------
  const DeleteArgs = useMemo(() => z.object({ mcp_connection_id: z.string() }), []);
  // The server's own list, or only the saved selection when it could not be read.
  const toolsFromServer = !!liveTools && !needsReauth && !toolsError;

  useGetPageData(
    (): PageData => ({
      data: connection
        ? {
            page: "mcp_connection",
            // What is saved. `selected_tool_count` counts the saved selection.
            mcp_connection: toMcpConnectionPageSummary(connection),
            // The name and URL fields as they stand; only the URL's host,
            // because an MCP URL can carry a key.
            form: { name, mcp_host: hostOf(mcpUrl.trim()) },
            ...toMcpPageTools(displayTools, selected),
            tools_from: toolsFromServer ? "server" : "saved_selection",
            selected,
            saved_selected: connection.selected_tools.map((t) => t.name),
            fetching_tools: fetchingTools,
            needs_reauth: needsReauth,
            tools_error: toolsError ? withoutMcpUrl(toolsError, connection.mcp_url) : null,
            has_unsaved_changes: dirty,
            saving,
            // A failed save can quote the URL being saved as well as the saved one.
            save_error: saveError
              ? withoutMcpUrl(withoutMcpUrl(saveError, connection.mcp_url), mcpUrl)
              : null,
            open_dialog: confirmDelete
              ? {
                  kind: "confirm_delete_mcp_connection",
                  mcp_connection_id: connection.mcp_connection_id,
                  name: connection.name,
                  consequence: `${usedByAtDelete ?? usedBy} This cannot be undone.`,
                  deleting,
                  waiting_for: "the user to click Delete or Cancel in the dialog",
                }
              : null,
            note:
              "One MCP connection. mcp_connection is what is saved; tools is what its server offers, each with whether its switch is on (selected), and saved_selected is the saved selection. When tools_from is saved_selection the server's list could not be read and only the saved tools are shown. To change which tools the connection exposes to agents, call the organization-wide tool set_mcp_connection_tools with the complete list of names: it saves immediately and this page shows the result. list_mcp_server_tools returns every tool when the list here is truncated. has_unsaved_changes is true when the user changed the name, the URL or a switch without clicking Save; set_mcp_connection_tools replaces unsaved switches, so tell the user first. Renaming, changing the URL and Save are the user's. When needs_reauth is true the user clicks Reconnect on this page and signs in at the server; the sign-in renews this same connection, with its id, its selected tools and its agents unchanged. Deleting is the user's decision: delete_mcp_connection opens the confirmation dialog and nothing is deleted until the user clicks Delete.",
          }
        : {
            page: "mcp_connection",
            mcp_connection_id: connectionId,
            loading: !notFound,
            not_found: notFound,
            open_dialog: null,
            note: notFound
              ? "No MCP connection with this id is in the active organization; list_mcp_connections returns the ids that exist."
              : "The connection is still loading; read the page state again.",
          },
      actions: connection
        ? {
            delete_mcp_connection: {
              description:
                "Ask the user to confirm deleting this MCP connection. Opens the confirmation dialog, which names the agents it will be removed from; nothing is deleted until the user clicks Delete.",
              argsSchema: z.toJSONSchema(DeleteArgs),
            },
          }
        : {},
    }),
    [
      connection,
      connectionId,
      notFound,
      name,
      mcpUrl,
      displayTools,
      selected,
      toolsFromServer,
      fetchingTools,
      needsReauth,
      toolsError,
      dirty,
      saving,
      saveError,
      confirmDelete,
      usedByAtDelete,
      usedBy,
      deleting,
      DeleteArgs,
    ]
  );

  useDoPageAction(
    async (key, args) => {
      if (key !== "delete_mcp_connection") return fail(`unknown action: ${key}`, "unknown_action");
      if (!connection) {
        return fail("the connection has not loaded; read the page state again.", "not_ready");
      }
      const parsed = DeleteArgs.safeParse(args);
      if (!parsed.success) {
        return fail(
          `delete_mcp_connection needs \`mcp_connection_id\`; this page shows '${connection.mcp_connection_id}'.`,
          "invalid_arguments"
        );
      }
      if (parsed.data.mcp_connection_id !== connection.mcp_connection_id) {
        return fail(
          `this page shows the connection '${connection.mcp_connection_id}' ("${connection.name}"), not '${parsed.data.mcp_connection_id}'. Navigate to ${mcpConnectionPath(parsed.data.mcp_connection_id)} to delete that one.`,
          "invalid_arguments"
        );
      }
      if (deleting) {
        return fail(
          "the user has confirmed and the delete is running; the dashboard goes to /app/mcp-connections when it is done.",
          "busy"
        );
      }
      setConfirmDelete(true);
      return waitingForUser(
        `The confirmation dialog for "${connection.name}" is open. The user clicks Delete to delete the connection, or Cancel to keep it.`,
        "Read the page state: open_dialog is null once the user has answered. After a delete the dashboard is on /app/mcp-connections and the connection is no longer listed.",
        { mcp_connection_id: connection.mcp_connection_id }
      );
    },
    [connection, deleting, DeleteArgs]
  );

  if (notFound) {
    return (
      <div className="space-y-4 py-16 text-center">
        <p className="text-muted-foreground">MCP connection not found.</p>
        <Button variant="outline" onClick={() => router.push("/app/mcp-connections")}>
          Back to MCP connections
        </Button>
      </div>
    );
  }

  if (!connection) {
    return (
      <div className="text-muted-foreground py-16 text-center">Loading…</div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-2">
        <Button
          variant="ghost"
          size="icon"
          onClick={() => router.push("/app/mcp-connections")}
          aria-label="Back"
        >
          <ArrowLeft className="size-4" />
        </Button>
        <PageHeader
          title={connection.name || "MCP connection"}
          subtitle={connection.mcp_url}
          actions={
            <>
              {dirty && (
                <Badge variant="secondary" className="hidden sm:inline-flex">
                  Unsaved changes
                </Badge>
              )}
              <Button
                variant="ghost"
                onClick={() => setConfirmDelete(true)}
                disabled={deleting}
              >
                <Trash2 className="size-4" />
                Delete
              </Button>
              <Button variant="gradient" onClick={onSave} disabled={!dirty || saving}>
                {saving && <Loader2 className="size-4 animate-spin" />}
                {saving ? "Saving…" : "Save"}
              </Button>
            </>
          }
        />
      </div>

      {justConnected && (
        <p className="text-sm text-emerald-600 dark:text-emerald-400">
          Authorized successfully. Choose the tools to expose, then Save.
        </p>
      )}
      {justReconnected && (
        <p className="text-sm text-emerald-600 dark:text-emerald-400">
          Reconnected. The selected tools and the agents using this connection are unchanged.
        </p>
      )}
      {saveError && <p className="text-destructive text-sm">{saveError}</p>}

      <BuilderSection title="Server" description="The MCP server this connection targets.">
        <div className="space-y-2">
          <Label htmlFor="mcp-name">Name</Label>
          <Input id="mcp-name" value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <div className="space-y-2">
          <Label htmlFor="mcp-url">MCP URL</Label>
          <Input id="mcp-url" value={mcpUrl} onChange={(e) => setMcpUrl(e.target.value)} />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant={connection.requires_auth ? "outline" : "secondary"}>
            {connection.requires_auth ? "OAuth" : "No auth"}
          </Badge>
          <span className="text-muted-foreground text-xs">
            {connection.selected_tools.length} tools currently exposed
          </span>
          {connection.requires_auth && (
            <Button
              variant="outline"
              size="sm"
              className="ml-auto"
              onClick={onReconnect}
              disabled={fetchingTools}
            >
              <KeyRound className="size-4" />
              Re-authenticate
            </Button>
          )}
        </div>
      </BuilderSection>

      <BuilderSection
        title="Tools"
        description="Toggle which of the server's tools are exposed to agents."
        actions={
          <Button
            variant="outline"
            size="sm"
            onClick={() => refreshTools(connection)}
            disabled={fetchingTools}
          >
            {fetchingTools ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <RefreshCw className="size-4" />
            )}
            Refresh
          </Button>
        }
      >
        {needsReauth && (
          <div className="border-border bg-muted/40 flex flex-wrap items-center justify-between gap-3 rounded-md border p-3">
            <p className="text-muted-foreground text-sm">
              This connection needs to be re-authorized to fetch its live tool list.
              Showing the saved tools below.
            </p>
            <Button variant="gradient" size="sm" onClick={onReconnect}>
              Reconnect
            </Button>
          </div>
        )}
        {toolsError && <p className="text-destructive text-sm">{toolsError}</p>}
        {fetchingTools && !liveTools ? (
          <div className="text-muted-foreground py-8 text-center text-sm">
            Fetching tools…
          </div>
        ) : (
          <McpToolPicker
            tools={displayTools}
            selectedNames={selected}
            onChange={setSelected}
          />
        )}
      </BuilderSection>

      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title="Delete this MCP connection?"
        description={`${usedByAtDelete ?? usedBy} This cannot be undone.`}
        confirmLabel="Delete"
        confirmVariant="destructive"
        loading={deleting}
        onConfirm={onDelete}
      />
    </div>
  );
}

export default function McpConnectionBuilderPage() {
  return (
    <Suspense fallback={<div className="text-muted-foreground py-16 text-center">Loading…</div>}>
      <McpConnectionBuilder />
    </Suspense>
  );
}
