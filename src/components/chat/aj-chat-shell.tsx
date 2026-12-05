"use client";

import { useMemo } from "react";
import { useRouter } from "next/navigation";
import {
  AjentifyProvider,
  defineClientSideTools,
  type AjentifyProxyRequest,
  type ToolHandlers,
} from "@ajentify/chat";
import { ChatPanel } from "@ajentify/chat/ui";

import { api } from "@/lib/api/client";
import { fetchAjentifyDocs } from "@/lib/ajentify-docs";
import { chatWebsocketUrl } from "@/lib/session/start-agent-session";
import { toIntegrationSummary } from "@/lib/integrations/display";
import {
  DEFAULT_TOOL_CATEGORY_ORDER,
  TOOL_CATEGORY_COPY,
} from "@/lib/constants/default-tool-categories";

import { useAgentsStore } from "@/lib/stores/agents-store";
import { useToolsStore } from "@/lib/stores/tools-store";
import { useDefaultToolsStore } from "@/lib/stores/default-tools-store";
import { useApiKeysStore } from "@/lib/stores/api-keys-store";
import { useSresStore } from "@/lib/stores/sres-store";
import { useIntegrationsStore } from "@/lib/stores/integrations-store";
import { usePdStore } from "@/lib/stores/parameter-definitions-store";
import { useDataWindowsStore } from "@/lib/stores/data-windows-store";
import { useJsonDocumentsStore } from "@/lib/stores/json-documents-store";
import { useStagesStore } from "@/lib/stores/stages-store";
import { useModelsStore } from "@/lib/stores/models-store";
import { useMcpConnectionsStore } from "@/lib/stores/mcp-connections-store";
import { useFilesystemsStore } from "@/lib/stores/filesystems-store";
import { usePhoneNumbersStore } from "@/lib/stores/phone-numbers-store";
import { useSchedulesStore } from "@/lib/stores/schedules-store";
import type {
  ApiAgent,
  ApiDefaultTool,
  ApiFilesystem,
  ApiMcpConnection,
  ApiPhoneNumber,
  ApiSchedule,
} from "@/types/api";

export interface ListDefaultToolsArgs {
  /** Return this category only, with full descriptions and parameter schemas. */
  category?: string;
  /** Return this tool only, with its full description and parameter schema. */
  tool_id?: string;
}

export interface ListSchedulesArgs {
  /** Limit the list to one agent. Omit to scan every agent of the organization. */
  agent_id?: string;
}

type NoArgs = Record<string, never>;

type AjTools = {
  navigate: { args: { path?: string; url?: string; route?: string }; result: { ok: boolean; path?: string; error?: string } };
  view_docs: { args: { path?: string }; result: Awaited<ReturnType<typeof fetchAjentifyDocs>> };
  list_agents: { args: NoArgs; result: unknown };
  list_tools: { args: NoArgs; result: unknown };
  list_default_tools: { args: ListDefaultToolsArgs; result: ReturnType<typeof buildDefaultToolsResult> };
  list_api_keys: { args: NoArgs; result: unknown };
  list_sres: { args: NoArgs; result: unknown };
  list_integrations: { args: NoArgs; result: unknown };
  list_mcp_connections: { args: NoArgs; result: { count: number; mcp_connections: McpConnectionSummary[] } };
  list_filesystems: { args: NoArgs; result: { count: number; filesystems: FilesystemSummary[] } };
  list_phone_numbers: { args: NoArgs; result: { count: number; phone_numbers: PhoneNumberSummary[] } };
  list_schedules: { args: ListSchedulesArgs; result: ListSchedulesResult };
  list_parameter_definitions: { args: NoArgs; result: unknown };
  list_data_windows: { args: NoArgs; result: unknown };
  list_json_documents: { args: NoArgs; result: unknown };
  list_stages: { args: NoArgs; result: unknown };
  list_models: { args: NoArgs; result: unknown };
};

async function onAjentifyProxyRequest(request: AjentifyProxyRequest): Promise<unknown> {
  return api.post<unknown>("/ajentify-proxy", request);
}

// --- What the list tools hand to Aj ------------------------------------------
// Aj's conversation is stored and sent to a model provider, so each summary
// picks its fields explicitly: a credential the API adds to a row later can
// never ride along.

/**
 * An MCP connection without its OAuth material (`access_token`,
 * `refresh_token`, `token_endpoint`, `client_id`, `issuer`). Only the server's
 * host is given: MCP URLs can carry a key in their path or query.
 */
export function toMcpConnectionSummary(c: ApiMcpConnection) {
  return {
    mcp_connection_id: c.mcp_connection_id,
    name: c.name,
    mcp_host: hostOf(c.mcp_url),
    requires_auth: c.requires_auth,
    selected_tools: (c.selected_tools ?? []).map((t) => ({
      name: t.name,
      description: t.description ?? null,
    })),
    stage_id: c.stage_id ?? null,
    logical_name: c.logical_name ?? null,
    created_at: c.created_at,
    updated_at: c.updated_at,
  };
}
export type McpConnectionSummary = ReturnType<typeof toMcpConnectionSummary>;

function hostOf(url: string): string | null {
  try {
    return new URL(url).host || null;
  } catch {
    return null;
  }
}

/** `root_path` is the path agents use: the filesystem id is the root segment. */
export function toFilesystemSummary(f: ApiFilesystem) {
  return {
    filesystem_id: f.filesystem_id,
    name: f.name,
    description: f.description,
    root_path: `/${f.filesystem_id}`,
    created_at: f.created_at,
    updated_at: f.updated_at,
  };
}
export type FilesystemSummary = ReturnType<typeof toFilesystemSummary>;

/** A phone number without anything from the Twilio account behind it. */
export function toPhoneNumberSummary(n: ApiPhoneNumber, agentNames: Map<string, string>) {
  return {
    phone_number_id: n.phone_number_id,
    phone_number: n.phone_number,
    friendly_name: n.friendly_name,
    provider: n.provider,
    ownership: n.ownership,
    agent_id: n.agent_id,
    agent_name: n.agent_id ? (agentNames.get(n.agent_id) ?? null) : null,
    created_at: n.created_at,
    updated_at: n.updated_at,
  };
}
export type PhoneNumberSummary = ReturnType<typeof toPhoneNumberSummary>;

export function toScheduleSummary(s: ApiSchedule, agentNames: Map<string, string>) {
  return {
    schedule_id: s.schedule_id,
    agent_id: s.agent_id,
    agent_name: agentNames.get(s.agent_id) ?? null,
    name: s.name,
    schedule_expression: s.schedule_expression,
    timezone: s.timezone,
    enabled: s.enabled,
    message: s.message,
    prompt_args: s.prompt_args,
    run_count: s.run_count,
    last_run_at: s.last_run_at,
    last_status: s.last_status,
    last_error: s.last_error,
    last_context_id: s.last_context_id,
    created_at: s.created_at,
    updated_at: s.updated_at,
  };
}
export type ScheduleSummary = ReturnType<typeof toScheduleSummary>;

export interface ListSchedulesResult {
  count: number;
  /** "agent" when `agent_id` was given, otherwise "organization". */
  scope: "agent" | "organization";
  schedules: ScheduleSummary[];
  /** Agents whose schedules could not be loaded; the list is incomplete for them. */
  failed_agent_ids?: string[];
  error?: string;
}

/** Agent names by id, for labelling rows. Best effort: an empty map on failure. */
async function loadAgentNames(): Promise<Map<string, string>> {
  try {
    const agents = await useAgentsStore.getState().ensureLoaded();
    return new Map(agents.map((a) => [a.agent_id, a.agent_name]));
  } catch {
    return new Map();
  }
}

/** Schedules load per agent, so an organization-wide list is one request per agent. */
const SCHEDULE_FETCH_CONCURRENCY = 5;

export async function listSchedules(args: ListSchedulesArgs | undefined): Promise<ListSchedulesResult> {
  const agentId = typeof args?.agent_id === "string" ? args.agent_id.trim() : "";
  const store = useSchedulesStore.getState();

  if (agentId) {
    let rows: ApiSchedule[];
    try {
      rows = await store.ensureLoaded(agentId);
    } catch (err) {
      // Most often an agent id that is not in the active organization.
      return {
        count: 0,
        scope: "agent",
        schedules: [],
        error: `could not load schedules for agent ${agentId}: ${(err as Error).message}`,
      };
    }
    const names = await loadAgentNames();
    const schedules = rows.map((s) => toScheduleSummary(s, names));
    return { count: schedules.length, scope: "agent", schedules };
  }

  let agents: ApiAgent[];
  try {
    agents = await useAgentsStore.getState().ensureLoaded();
  } catch (err) {
    return {
      count: 0,
      scope: "organization",
      schedules: [],
      error: `could not load the organization's agents: ${(err as Error).message}`,
    };
  }
  const names = new Map(agents.map((a) => [a.agent_id, a.agent_name]));
  const schedules: ScheduleSummary[] = [];
  const failed: string[] = [];
  for (let i = 0; i < agents.length; i += SCHEDULE_FETCH_CONCURRENCY) {
    const batch = agents.slice(i, i + SCHEDULE_FETCH_CONCURRENCY);
    const settled = await Promise.allSettled(batch.map((a) => store.ensureLoaded(a.agent_id)));
    settled.forEach((r, j) => {
      if (r.status === "fulfilled") {
        for (const s of r.value) schedules.push(toScheduleSummary(s, names));
      } else {
        failed.push(batch[j].agent_id);
      }
    });
  }
  return {
    count: schedules.length,
    scope: "organization",
    schedules,
    ...(failed.length > 0 ? { failed_agent_ids: failed } : {}),
  };
}

// --- list_default_tools --------------------------------------------------------

/**
 * Categories the platform is retiring. Aj is told so in place of the picker's
 * "attach this when…" copy, which would read as a recommendation. Harmless
 * once the API stops returning them: categories come from the data.
 */
const RETIRING_CATEGORY_NOTES: Record<string, string> = {
  Events: "Being removed from the platform. Do not recommend it or attach it to agents.",
  Memory:
    "Being removed from the platform. Do not recommend it or attach it to agents. When an agent needs memory, use a filesystem (the Filesystem category).",
};

const TOOL_SUMMARY_MAX_CHARS = 200;

/** The leading whole sentences of a description that fit in `max` characters. */
export function summarizeToolDescription(
  description: string | null | undefined,
  max: number = TOOL_SUMMARY_MAX_CHARS
): string {
  const flat = (description ?? "").replace(/\s+/g, " ").trim();
  if (flat.length <= max) return flat;
  const sentences = flat.match(/.+?[.!?](?=\s|$)/g) ?? [];
  let out = "";
  for (const sentence of sentences) {
    if ((out + sentence).length > max) break;
    out += sentence;
  }
  out = out.trim();
  return out || `${flat.slice(0, max - 1).trimEnd()}…`;
}

function categoryRank(category: string): number {
  const i = (DEFAULT_TOOL_CATEGORY_ORDER as readonly string[]).indexOf(category);
  return i === -1 ? DEFAULT_TOOL_CATEGORY_ORDER.length : i;
}

function categoryCopy(category: string): { title?: string; description: string } | undefined {
  return (TOOL_CATEGORY_COPY as Record<string, { title?: string; description: string }>)[category];
}

const SUMMARY_NOTE =
  "Tool descriptions here are shortened. Call list_default_tools again with `category` or `tool_id` for full descriptions and parameter schemas. `tool_id` is what goes in an agent's tool list.";

/**
 * The built-in tools grouped by category, each category with the add-tool
 * picker's "what this is for" copy. Without arguments every tool is a short
 * summary; `category` or `tool_id` narrows the result and adds the full
 * description and parameter schema.
 */
export function buildDefaultToolsResult(tools: ApiDefaultTool[], args: ListDefaultToolsArgs = {}) {
  const wantedToolId = typeof args.tool_id === "string" ? args.tool_id.trim() : "";
  const wantedCategory = typeof args.category === "string" ? args.category.trim() : "";

  const categories = [...new Set(tools.map((t) => t.category))].sort(
    (a, b) => categoryRank(a) - categoryRank(b)
  );

  let selected = tools;
  if (wantedToolId) {
    selected = tools.filter((t) => t.tool_id === wantedToolId || t.name === wantedToolId);
    if (selected.length === 0) {
      return {
        error: `no built-in tool with id '${wantedToolId}'. Call list_default_tools without arguments to see every tool id.`,
        available_categories: categories,
      };
    }
  } else if (wantedCategory) {
    selected = tools.filter((t) => t.category.toLowerCase() === wantedCategory.toLowerCase());
    if (selected.length === 0) {
      return {
        error: `no built-in tool category named '${wantedCategory}'.`,
        available_categories: categories,
      };
    }
  }
  const full = Boolean(wantedToolId || wantedCategory);

  return {
    detail: full ? ("full" as const) : ("summary" as const),
    categories: categories
      .filter((category) => selected.some((t) => t.category === category))
      .map((category) => {
        const copy = categoryCopy(category);
        const retiring = RETIRING_CATEGORY_NOTES[category];
        return {
          category,
          ...(copy?.title ? { title: copy.title } : {}),
          description: retiring ?? copy?.description ?? null,
          ...(retiring ? { retiring: true } : {}),
          tool_count: tools.filter((t) => t.category === category).length,
          tools: selected
            .filter((t) => t.category === category)
            .map((t) => ({
              tool_id: t.tool_id,
              name: t.name,
              description: full ? (t.description ?? "") : summarizeToolDescription(t.description),
              ...(t.is_client_side_tool ? { is_client_side_tool: true } : {}),
              ...(full ? { parameters: t.parameters } : {}),
            })),
        };
      }),
    ...(full ? {} : { note: SUMMARY_NOTE }),
  };
}

/**
 * Aj's client-side tools, keyed by the tool names in `ajentify.json`. Every
 * tool attached to agent `aj` except `get_page_data` / `do_page_action` (which
 * the SDK routes to the page hooks) needs a handler here; a test holds the
 * two files together.
 */
export function createAjToolHandlers(deps: {
  /** Client-side route change (the dashboard's `router.push`). */
  navigateTo: (path: string) => void;
}): ToolHandlers<AjTools> {
  return {
    navigate: ({ path, url, route }) => {
      const target = path ?? url ?? route;
      if (!target) {
        return { ok: false, error: "navigate is missing a `path` argument" };
      }
      deps.navigateTo(target);
      return { ok: true, path: target };
    },
    view_docs: ({ path }) => fetchAjentifyDocs(path),
    list_agents: async () => {
      await useAgentsStore.getState().ensureLoaded();
      return useAgentsStore.getState().data;
    },
    list_tools: async () => {
      await useToolsStore.getState().ensureLoaded();
      return useToolsStore.getState().data;
    },
    list_default_tools: async (args) => {
      await useDefaultToolsStore.getState().ensureLoaded();
      return buildDefaultToolsResult(useDefaultToolsStore.getState().data, args ?? {});
    },
    list_api_keys: async () => {
      await useApiKeysStore.getState().ensureLoaded();
      return useApiKeysStore.getState().data;
    },
    list_sres: async () => {
      await useSresStore.getState().ensureLoaded();
      return useSresStore.getState().data;
    },
    list_integrations: async () => {
      await useIntegrationsStore.getState().ensureLoaded();
      return useIntegrationsStore.getState().data.map(toIntegrationSummary);
    },
    list_mcp_connections: async () => {
      await useMcpConnectionsStore.getState().ensureLoaded();
      const mcp_connections = useMcpConnectionsStore.getState().data.map(toMcpConnectionSummary);
      return { count: mcp_connections.length, mcp_connections };
    },
    list_filesystems: async () => {
      await useFilesystemsStore.getState().ensureLoaded();
      const filesystems = useFilesystemsStore.getState().data.map(toFilesystemSummary);
      return { count: filesystems.length, filesystems };
    },
    list_phone_numbers: async () => {
      const [, names] = await Promise.all([
        usePhoneNumbersStore.getState().ensureLoaded(),
        loadAgentNames(),
      ]);
      const phone_numbers = usePhoneNumbersStore
        .getState()
        .data.map((n) => toPhoneNumberSummary(n, names));
      return { count: phone_numbers.length, phone_numbers };
    },
    list_schedules: (args) => listSchedules(args),
    list_parameter_definitions: async () => {
      await usePdStore.getState().ensureLoaded();
      return usePdStore.getState().data;
    },
    list_data_windows: async () => {
      await useDataWindowsStore.getState().ensureLoaded();
      return useDataWindowsStore.getState().data;
    },
    list_json_documents: async () => {
      await useJsonDocumentsStore.getState().ensureLoaded();
      return useJsonDocumentsStore.getState().data;
    },
    list_stages: async () => {
      await useStagesStore.getState().ensureLoaded();
      return useStagesStore.getState().data;
    },
    list_models: async () => {
      await useModelsStore.getState().ensureLoaded();
      return useModelsStore.getState().data;
    },
  };
}

/**
 * Two pieces of chat plumbing for the dashboard. Split because the
 * `AjentifyProvider` has to sit *above* both the TopBar (which renders
 * `<AjChatToggle />` driven by `useChatPanel()`) AND the panel itself —
 * any component reading the chat's panel state has to be inside the same
 * provider that owns it.
 *
 * Layout looks like:
 *
 * ```tsx
 * <AjChatProvider>
 *   <TopBar />        // contains <AjChatToggle />
 *   <AjChatPanel>     // docked ChatPanel
 *     <main>{children}</main>
 *   </AjChatPanel>
 * </AjChatProvider>
 * ```
 *
 * `onAjentifyProxyRequest` goes through the dashboard's own authenticated
 * `api.post` so we inherit the bearer-token refresh wiring. The proxy
 * returns Ajentify API responses unchanged — the SDK handles unwrapping.
 */
export function AjChatProvider({ children }: { children: React.ReactNode }) {
  const router = useRouter();

  const clientSideTools = useMemo(
    () =>
      defineClientSideTools<AjTools>(
        createAjToolHandlers({ navigateTo: (path) => router.push(path) })
      ),
    [router],
  );

  return (
    <AjentifyProvider
      config={{
        onAjentifyProxyRequest,
        websocketUrl: chatWebsocketUrl(),
        clientSideTools,
        themeBridge: "shadcn",
        onError: (err) => console.error("[ajentify]", err),
      }}
    >
      {children}
    </AjentifyProvider>
  );
}

/**
 * Inline docked ChatPanel. Must be a descendant of `<AjChatProvider />`.
 * The `flex-1 min-h-0` keeps the panel filling the dashboard column
 * between the TopBar and the bottom of the viewport.
 */
export function AjChatPanel({ children }: { children: React.ReactNode }) {
  return (
    <ChatPanel
      desktopVariant="inline"
      title="Aj"
      classNames={{ root: "flex-1 min-h-0" }}
    >
      {children}
    </ChatPanel>
  );
}
