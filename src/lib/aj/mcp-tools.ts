import type { ToolHandlers } from "@ajentify/chat";

import { discoverMcp, listMcpTools } from "@/lib/mcp/connect";
import {
  mcpConnectionsActions,
  useMcpConnectionsStore,
} from "@/lib/stores/mcp-connections-store";
import { useOrgStore } from "@/lib/stores/org-store";
import {
  hostOf,
  toMcpConnectionSummary,
  type McpConnectionSummary,
} from "@/lib/aj/summaries";
import {
  apiFailure,
  fail,
  ok,
  stringArg,
  stringListArg,
  waitingForUser,
  type AjToolDeps,
  type AjToolFailure,
  type AjToolOk,
  type AjToolWaiting,
} from "@/lib/aj/tool-result";
import type { ApiMcpConnection, McpToolDef } from "@/types/api";

// --- Aj's tools for MCP connections ------------------------------------------
// An MCP connection links an external MCP server by URL; the tools selected on
// it reach the agents the connection is attached to. Nothing here returns a
// raw connection row (it holds OAuth tokens) or a full MCP URL (it can carry a
// key): results use the summary, which gives the server's host only.

export interface CreateMcpConnectionArgs {
  name?: string | null;
  mcp_url?: string | null;
  /** The tools to select. null or absent selects every tool the server offers. */
  tool_names?: string[] | null;
}

export interface ListMcpServerToolsArgs {
  mcp_connection_id?: string | null;
}

export interface SetMcpConnectionToolsArgs {
  mcp_connection_id?: string | null;
  /** The complete new selection; an empty list deselects every tool. */
  tool_names?: string[] | null;
}

/** One tool of an MCP server as Aj sees it: no schemas, the description shortened. */
export interface McpServerToolSummary {
  name: string;
  description: string | null;
}

export type CreateMcpConnectionResult =
  | AjToolOk<{ mcp_connection: McpConnectionSummary; available_tools: McpServerToolSummary[] }>
  | AjToolWaiting<{ requires_auth: true; name: string; mcp_host: string | null; opened_page: string }>
  | AjToolFailure;

export type ListMcpServerToolsResult =
  | AjToolOk<{
      mcp_connection_id: string;
      selected: string[];
      available_tools: McpServerToolSummary[];
      needs_reauth: boolean;
      note?: string;
    }>
  | AjToolFailure;

export type SetMcpConnectionToolsResult =
  | AjToolOk<{ mcp_connection: McpConnectionSummary; note?: string }>
  | AjToolFailure;

export type McpTools = {
  create_mcp_connection: { args: CreateMcpConnectionArgs; result: CreateMcpConnectionResult };
  list_mcp_server_tools: { args: ListMcpServerToolsArgs; result: ListMcpServerToolsResult };
  set_mcp_connection_tools: { args: SetMcpConnectionToolsArgs; result: SetMcpConnectionToolsResult };
};

/** Where the user creates a connection by hand, and where a sign-in starts. */
export const NEW_MCP_CONNECTION_PATH = "/app/mcp-connections/new";

export function mcpConnectionPath(mcpConnectionId: string): string {
  return `/app/mcp-connections/${mcpConnectionId}`;
}

/** A server's tool descriptions are its own text and can run to pages. */
export const MCP_TOOL_DESCRIPTION_MAX_CHARS = 300;

export function toMcpServerToolSummary(
  tool: McpToolDef,
  maxChars: number = MCP_TOOL_DESCRIPTION_MAX_CHARS
): McpServerToolSummary {
  const flat = (tool.description ?? "").replace(/\s+/g, " ").trim();
  return {
    name: tool.name,
    description: !flat
      ? null
      : flat.length <= maxChars
        ? flat
        : `${flat.slice(0, Math.max(0, maxChars - 1)).trimEnd()}…`,
  };
}

/**
 * `text` with every trace of `mcpUrl` beyond its host taken out. An error
 * from the API can quote the URL it could not reach, and an MCP URL can carry
 * a key in its path or query. Best effort: a key the server echoes in another
 * form is not recognised.
 */
export function withoutMcpUrl(text: string, mcpUrl: string): string {
  const raw = mcpUrl.trim();
  if (!raw || !text) return text;
  const host = hostOf(raw) ?? "[MCP server]";
  const whole = new Set<string>([raw]);
  const pieces = new Set<string>();
  try {
    const url = new URL(raw);
    whole.add(url.href);
    if (url.search) {
      pieces.add(url.pathname + url.search);
      pieces.add(url.search);
    }
    if (url.pathname.length > 1) pieces.add(url.pathname);
    if (url.username) pieces.add(url.password ? `${url.username}:${url.password}` : url.username);
  } catch {
    // Not a URL: only the text as written can be recognised.
  }
  const longestFirst = (a: string, b: string) => b.length - a.length;
  let out = text;
  for (const part of [...whole].sort(longestFirst)) out = out.split(part).join(host);
  for (const part of [...pieces].sort(longestFirst)) out = out.split(part).join("[removed]");
  return out;
}

const NO_ORGANIZATION = "no organization is active in the dashboard; the user opens one on /app.";

function parseHttpUrl(value: string): URL | null {
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:" ? url : null;
  } catch {
    return null;
  }
}

/**
 * A `tool_names` argument: the names without repeats, "absent" for null and
 * "" (what a model sends for an argument it leaves out), "invalid" for
 * anything that is not a list.
 */
function toolNamesArg(value: unknown): string[] | "absent" | "invalid" {
  if (value == null || value === "") return "absent";
  const names = stringListArg(value);
  return names ? [...new Set(names)] : "invalid";
}

function quoted(names: string[]): string {
  return names.map((n) => `'${n}'`).join(", ");
}

function failureWithoutUrl(err: unknown, what: string, mcpUrl: string): AjToolFailure {
  const failure = apiFailure(err, what);
  return { ...failure, error: withoutMcpUrl(failure.error, mcpUrl) };
}

/** The connection with this id in the active organization, or why there is none to give. */
async function findConnection(
  mcpConnectionId: string
): Promise<{ connection: ApiMcpConnection } | { failure: AjToolFailure }> {
  const store = useMcpConnectionsStore.getState();
  const wasLoaded = store.loaded;
  let connection: ApiMcpConnection | undefined;
  try {
    connection = await store.getById(mcpConnectionId);
    if (!connection && wasLoaded) {
      // The cached list can predate a connection made elsewhere (a sign-in in
      // another tab, a stage deploy).
      const fresh = await useMcpConnectionsStore.getState().refresh();
      connection = fresh.find((c) => c.mcp_connection_id === mcpConnectionId);
    }
  } catch (err) {
    return { failure: apiFailure(err, "could not load the organization's MCP connections") };
  }
  if (!connection) {
    return {
      failure: fail(
        `no MCP connection with id '${mcpConnectionId}' is in the active organization; list_mcp_connections returns the ids.`,
        "not_found"
      ),
    };
  }
  return { connection };
}

/**
 * The tools a connection's server offers now. Like the connection's page, it
 * falls back to the saved selection when the live list cannot be read:
 * because the server refused the stored sign-in (`needsReauth`) or because
 * the request failed (`failure`).
 */
async function readServerTools(connection: ApiMcpConnection): Promise<{
  tools: McpToolDef[];
  live: boolean;
  needsReauth: boolean;
  failure?: AjToolFailure;
}> {
  const saved = connection.selected_tools ?? [];
  try {
    // With the connection id the API uses the stored token and refreshes it.
    const response = await listMcpTools({
      mcp_url: connection.mcp_url,
      mcp_connection_id: connection.mcp_connection_id,
    });
    if (response.needs_reauth) return { tools: saved, live: false, needsReauth: true };
    return { tools: response.tools ?? [], live: true, needsReauth: false };
  } catch (err) {
    return {
      tools: saved,
      live: false,
      needsReauth: false,
      failure: failureWithoutUrl(
        err,
        `could not read the tool list of the MCP server at ${hostOf(connection.mcp_url) ?? "this connection's URL"}`,
        connection.mcp_url
      ),
    };
  }
}

function reconnectSentence(connection: ApiMcpConnection): string {
  return `The user reconnects on the connection's page, ${mcpConnectionPath(connection.mcp_connection_id)} (the Reconnect button), which sends them to sign in at the server again. The sign-in renews this same connection: its mcp_connection_id, its selected tools and the agents it is attached to stay as they are. Afterwards call list_mcp_server_tools again to read the server's list.`;
}

/** What a hand-made change to a stage's connection is worth; null when no stage owns it. */
function stageNote(connection: ApiMcpConnection): string | null {
  if (!connection.stage_id) return null;
  const as = connection.logical_name ? ` as '${connection.logical_name}'` : "";
  return `This connection is managed by stage ${connection.stage_id}${as}. The change is in effect now, but the next deploy of that stage sets the selected tools back to what its manifest declares; the manifest has to change for it to last.`;
}

/** A handler that turns an unexpected throw into a failure the model can read. */
function neverThrowing<A, R>(
  toolName: string,
  run: (args: A) => Promise<R>
): (args: A) => Promise<R | AjToolFailure> {
  return async (args) => {
    try {
      return await run(args);
    } catch (err) {
      const message = err instanceof Error ? err.message : "unknown error";
      return fail(
        `${toolName} stopped on an unexpected error: ${message}. Check list_mcp_connections before trying again: it shows whether anything was changed.`,
        "unexpected_error"
      );
    }
  };
}

/**
 * Aj's organization-wide tools for MCP connections, keyed by the tool names in
 * the manifest (`ajentify.json`; `src/lib/aj/manifest/mcp.json` is this area's
 * part of it). They write through the store's actions, so the MCP pages
 * show a change as soon as it is made.
 */
export function createMcpToolHandlers(deps: AjToolDeps): ToolHandlers<McpTools> {
  return {
    create_mcp_connection: neverThrowing("create_mcp_connection", async (args) => {
      const name = stringArg(args?.name);
      const mcpUrl = stringArg(args?.mcp_url);
      const wanted = toolNamesArg(args?.tool_names);

      if (!useOrgStore.getState().activeOrgId) return fail(NO_ORGANIZATION, "no_organization");
      if (!name) {
        return fail(
          "create_mcp_connection is missing `name`: the label the connection gets in the dashboard, e.g. the server's product name.",
          "invalid_arguments"
        );
      }
      if (!mcpUrl) {
        return fail(
          `create_mcp_connection is missing \`mcp_url\`: the http(s) URL of the MCP server's endpoint. If the URL contains a key, do not ask for it in the chat: navigate to ${NEW_MCP_CONNECTION_PATH}?name=<name> and the user types it there.`,
          "invalid_arguments"
        );
      }
      if (!parseHttpUrl(mcpUrl)) {
        return fail(
          "`mcp_url` is not a URL that starts with https:// or http://. Pass the full address of the MCP server's endpoint, e.g. https://mcp.example.com/mcp.",
          "invalid_arguments"
        );
      }
      if (wanted === "invalid") {
        return fail(
          "`tool_names` must be a list of tool names, or null to select every tool the server offers.",
          "invalid_arguments"
        );
      }
      const host = hostOf(mcpUrl);
      const at = host ?? "the given URL";

      let requiresAuth: boolean;
      try {
        requiresAuth = (await discoverMcp(mcpUrl)).requires_auth;
      } catch (err) {
        return failureWithoutUrl(
          err,
          `could not reach the MCP server at ${at} to find out whether it needs a sign-in; nothing was created`,
          mcpUrl
        );
      }

      if (requiresAuth) {
        // Only the user can sign in at the server. The page takes the name and
        // URL from the query once and removes them from the address bar.
        deps.navigateTo(`${NEW_MCP_CONNECTION_PATH}?${new URLSearchParams({ name, mcp_url: mcpUrl })}`);
        return waitingForUser(
          `The MCP server at ${at} requires a sign-in, so nothing is created yet. The New MCP connection page is now open with the name and URL filled in: the user clicks Connect there and signs in at the server. The browser leaves the dashboard for the sign-in and returns when it is done.`,
          `The sign-in saves the connection with no tools selected. Call list_mcp_connections to find it by name, list_mcp_server_tools to see what its server offers, and set_mcp_connection_tools to choose its tools.${
            wanted === "absent" ? "" : " The `tool_names` given here were not applied."
          }`,
          {
            requires_auth: true as const,
            name,
            mcp_host: host,
            opened_page: NEW_MCP_CONNECTION_PATH,
          }
        );
      }

      let offered: McpToolDef[];
      try {
        const response = await listMcpTools({ mcp_url: mcpUrl });
        if (response.needs_reauth) {
          return fail(
            `the MCP server at ${at} offers no OAuth sign-in but refused to list its tools without credentials; nothing was created. Servers like this usually take a key in the URL: the user types that URL on ${NEW_MCP_CONNECTION_PATH} (navigate there with ?name=<name>); do not ask for it in the chat.`,
            "needs_auth"
          );
        }
        offered = response.tools ?? [];
      } catch (err) {
        return failureWithoutUrl(
          err,
          `could not read the tool list of the MCP server at ${at}; nothing was created`,
          mcpUrl
        );
      }

      if (wanted !== "absent") {
        const offeredNames = new Set(offered.map((t) => t.name));
        const unknown = wanted.filter((n) => !offeredNames.has(n));
        if (unknown.length > 0) {
          return fail(
            `the MCP server at ${at} has no tool named ${quoted(unknown)}; nothing was created. ${
              offered.length > 0
                ? `It offers: ${quoted(offered.map((t) => t.name))}.`
                : "It offers no tools."
            }`,
            "invalid_arguments"
          );
        }
      }
      // The full definitions are stored: agents call the tools from this snapshot.
      const selected = wanted === "absent" ? offered : offered.filter((t) => wanted.includes(t.name));

      let created: ApiMcpConnection;
      try {
        created = await mcpConnectionsActions.create({
          name,
          mcp_url: mcpUrl,
          requires_auth: false,
          selected_tools: selected,
        });
      } catch (err) {
        return failureWithoutUrl(err, "could not create the MCP connection", mcpUrl);
      }
      return ok({
        mcp_connection: toMcpConnectionSummary(created),
        available_tools: offered.map((t) => toMcpServerToolSummary(t)),
      });
    }),

    list_mcp_server_tools: neverThrowing("list_mcp_server_tools", async (args) => {
      const mcpConnectionId = stringArg(args?.mcp_connection_id);

      if (!useOrgStore.getState().activeOrgId) return fail(NO_ORGANIZATION, "no_organization");
      if (!mcpConnectionId) {
        return fail(
          "list_mcp_server_tools is missing `mcp_connection_id`; list_mcp_connections returns the ids.",
          "invalid_arguments"
        );
      }
      const found = await findConnection(mcpConnectionId);
      if ("failure" in found) return found.failure;
      const { connection } = found;

      const server = await readServerTools(connection);
      if (server.failure) return server.failure;
      return ok({
        mcp_connection_id: connection.mcp_connection_id,
        selected: (connection.selected_tools ?? []).map((t) => t.name),
        available_tools: server.tools.map((t) => toMcpServerToolSummary(t)),
        needs_reauth: server.needsReauth,
        ...(server.needsReauth
          ? {
              note: `The server refused the stored sign-in, so its tool list could not be read: available_tools is only the saved selection. ${reconnectSentence(connection)}`,
            }
          : {}),
      });
    }),

    set_mcp_connection_tools: neverThrowing("set_mcp_connection_tools", async (args) => {
      const mcpConnectionId = stringArg(args?.mcp_connection_id);
      const wanted = toolNamesArg(args?.tool_names);

      if (!useOrgStore.getState().activeOrgId) return fail(NO_ORGANIZATION, "no_organization");
      if (!mcpConnectionId) {
        return fail(
          "set_mcp_connection_tools is missing `mcp_connection_id`; list_mcp_connections returns the ids.",
          "invalid_arguments"
        );
      }
      if (wanted === "absent" || wanted === "invalid") {
        return fail(
          "set_mcp_connection_tools needs `tool_names`: the complete list of tool names the connection should expose (an empty list deselects every tool). list_mcp_server_tools returns the names the server offers.",
          "invalid_arguments"
        );
      }
      const found = await findConnection(mcpConnectionId);
      if ("failure" in found) return found.failure;
      const { connection } = found;

      const server = await readServerTools(connection);
      const known = new Set(server.tools.map((t) => t.name));
      const unknown = wanted.filter((n) => !known.has(n));
      if (unknown.length > 0) {
        const keepable =
          server.tools.length > 0
            ? `Until its list can be read, only the tools selected now can be kept or deselected: ${quoted(server.tools.map((t) => t.name))}.`
            : "Until its list can be read, no tool can be selected.";
        if (server.needsReauth) {
          return fail(
            `the server refused the stored sign-in, so ${quoted(unknown)} could not be checked against its tool list; nothing was changed. ${keepable} ${reconnectSentence(connection)}`,
            "needs_reauth"
          );
        }
        if (server.failure) {
          return fail(`${server.failure.error}; nothing was changed. ${keepable}`, server.failure.code);
        }
        return fail(
          `the server of this connection has no tool named ${quoted(unknown)}; nothing was changed. ${
            server.tools.length > 0
              ? `It offers: ${quoted(server.tools.map((t) => t.name))}.`
              : "It offers no tools."
          }`,
          "invalid_arguments"
        );
      }

      let updated: ApiMcpConnection;
      try {
        // The full definitions of the chosen tools, so their schemas stay current.
        updated = await mcpConnectionsActions.update(connection.mcp_connection_id, {
          selected_tools: server.tools.filter((t) => wanted.includes(t.name)),
        });
      } catch (err) {
        return failureWithoutUrl(
          err,
          "could not save the connection's tool selection",
          connection.mcp_url
        );
      }
      const notes = [
        stageNote(updated),
        server.live
          ? null
          : "The server's tool list could not be read, so the tools kept are the definitions saved earlier.",
      ].filter((n): n is string => n !== null);
      return ok({
        mcp_connection: toMcpConnectionSummary(updated),
        ...(notes.length > 0 ? { note: notes.join(" ") } : {}),
      });
    }),
  };
}

// --- What the MCP pages show Aj ----------------------------------------------
// Page state is read on most turns, so it stays small: a connection is given
// without its tools' descriptions, and tool lists are capped.

/** A connection as a row of page state: the summary, its tools as a count. */
export function toMcpConnectionPageSummary(connection: ApiMcpConnection) {
  const { selected_tools, ...summary } = toMcpConnectionSummary(connection);
  return { ...summary, selected_tool_count: selected_tools.length };
}

export const MCP_PAGE_TOOL_DESCRIPTION_MAX_CHARS = 160;
export const MCP_PAGE_MAX_TOOLS = 50;

/**
 * A tool list as page state: the first `MCP_PAGE_MAX_TOOLS` tools with short
 * descriptions, and how many there are in all.
 */
export function toMcpPageTools(tools: McpToolDef[], selectedNames: string[]) {
  const selected = new Set(selectedNames);
  return {
    tool_count: tools.length,
    tools: tools.slice(0, MCP_PAGE_MAX_TOOLS).map((t) => ({
      ...toMcpServerToolSummary(t, MCP_PAGE_TOOL_DESCRIPTION_MAX_CHARS),
      selected: selected.has(t.name),
    })),
    ...(tools.length > MCP_PAGE_MAX_TOOLS ? { tools_truncated: true as const } : {}),
  };
}
