"use client";

import { useMemo } from "react";
import { useRouter } from "next/navigation";
import {
  AjentifyProvider,
  defineClientSideTools,
  useChatPanel,
  type AjentifyProxyRequest,
  type HistoryContext,
  type ToolHandlers,
} from "@ajentify/chat";
import { ChatPanel } from "@ajentify/chat/ui";

import { api } from "@/lib/api/client";
import { contextsApi } from "@/lib/api/contexts";
import { ApiError, getErrorMessage } from "@/lib/api/errors";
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
import { modelKind, selectableModels } from "@/lib/models";
import { useMcpConnectionsStore } from "@/lib/stores/mcp-connections-store";
import { useFilesystemsStore } from "@/lib/stores/filesystems-store";
import { usePhoneNumbersStore } from "@/lib/stores/phone-numbers-store";
import { useSchedulesStore } from "@/lib/stores/schedules-store";
import { useOrgStore } from "@/lib/stores/org-store";
import { useAuthStore } from "@/lib/stores/auth-store";
import {
  toFilesystemSummary,
  toMcpConnectionSummary,
  toPhoneNumberSummary,
  type FilesystemSummary,
  type McpConnectionSummary,
  type PhoneNumberSummary,
} from "@/lib/aj/summaries";
import type { AjToolDeps } from "@/lib/aj/tool-result";
import { AJ_FLOAT_CLASS, useAjFloatPresence } from "@/lib/aj/float-presence";
import { AJ_FLOAT_LEAVING_CLASS } from "@/lib/aj/panel-inset";
import { AjConversationKeeper } from "@/components/chat/aj-conversation-keeper";
import { createFilesystemToolHandlers, type FilesystemTools } from "@/lib/aj/filesystem-tools";
import { createMcpToolHandlers, type McpTools } from "@/lib/aj/mcp-tools";
import { createIntegrationToolHandlers, type IntegrationTools } from "@/lib/aj/integration-tools";
import { createPhoneToolHandlers, type PhoneTools } from "@/lib/aj/phone-tools";
import type {
  ApiAgent,
  ApiContext,
  ApiContextMessage,
  ApiDefaultTool,
  ApiOrgContextSummary,
  ApiSchedule,
  ContextOwnerKind,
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

export interface ListContextsArgs {
  /** Only this agent's conversations. Omit for every agent of the organization. */
  agent_id?: string;
  /** Only the conversations of this client id (one end user). */
  client_id?: string;
  /** Conversations per page from the organization's list (default 20, at most 50). */
  limit?: number;
  /** `next_cursor` of the previous page, to continue with older conversations. */
  cursor?: string;
}

export interface ReadContextArgs {
  context_id?: string;
  /** Index of the first message to return (default 0). */
  offset?: number;
  /** How many messages to return at most (default 50, at most 100). */
  limit?: number;
  /** Include what each tool was called with and what it returned (shortened). */
  include_tool_io?: boolean;
  /** Include the system prompt the conversation was created with. */
  include_system_prompt?: boolean;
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
  list_contexts: { args: ListContextsArgs; result: ListContextsResult };
  read_context: { args: ReadContextArgs; result: ReadContextResult };
  list_parameter_definitions: { args: NoArgs; result: unknown };
  list_data_windows: { args: NoArgs; result: unknown };
  list_json_documents: { args: NoArgs; result: unknown };
  list_stages: { args: NoArgs; result: unknown };
  list_models: { args: NoArgs; result: unknown };
} & AjWriteTools;

/**
 * The tools that change the user's organization, or hand the user the one
 * step that is theirs (a provider's consent screen, a secret to type). Each
 * area's handlers, result shapes and manifest entries live in `@/lib/aj`.
 */
type AjWriteTools = FilesystemTools & McpTools & IntegrationTools & PhoneTools;

async function onAjentifyProxyRequest(request: AjentifyProxyRequest): Promise<unknown> {
  return api.post<unknown>("/ajentify-proxy", request);
}

/**
 * Whether Aj takes voice calls: the call button in the panel's message bar
 * (`@ajentify/chat` voice mode). Set to `false` to take it away; nothing else
 * needs to change. Aj's organization pays for the audio of every call.
 *
 * A call lives in the panel: the SDK's `ChatView` hangs up when it unmounts,
 * and `ChatPanel` unmounts it when the panel closes (here after it has
 * floated out, `useAjFloatPresence`) or changes between the floating card and
 * the small-screen sheet. Moving between dashboard pages keeps the panel, and
 * so the call; leaving the dashboard unmounts the provider, which ends it.
 */
export const AJ_VOICE_ENABLED = true;

// --- What the list tools hand to Aj ------------------------------------------
// The summaries of MCP connections, filesystems and phone numbers live in
// `@/lib/aj/summaries`, shared with the tools that write. Re-exported here for
// the callers that already import them from the shell.
export {
  toMcpConnectionSummary,
  toFilesystemSummary,
  toPhoneNumberSummary,
  type McpConnectionSummary,
  type FilesystemSummary,
  type PhoneNumberSummary,
};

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

// --- Conversations: list_contexts and read_context -----------------------------
// A conversation holds the words of the user's customers and tool outputs of up
// to 350 KB each. Both tools pick their fields explicitly (a context's
// `user_defined` store can hold auth tokens), and read_context bounds every
// message and the result as a whole, marking each cut.

function stringArg(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/** An integer argument within [min, max]; `fallback` when it is absent or not a number. */
function intArg(value: unknown, fallback: number, min: number, max: number): number {
  const n =
    typeof value === "number"
      ? value
      : typeof value === "string" && value.trim() !== ""
        ? Number(value)
        : Number.NaN;
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(n)));
}

function boolArg(value: unknown): boolean {
  return value === true || value === "true";
}

/** The API's own message for a failed request, else the error's. */
function apiErrorText(err: unknown): string {
  return getErrorMessage(err, err instanceof Error ? err.message : "unknown error");
}

const CREDENTIAL_KEY = String.raw`[\w.-]*(?:api[_-]?key|token|secret|password|passwd|authorization|credential|private[_-]?key)[\w.-]*`;
/** `"access_token": "…"` and `'password': '…'` (JSON, Python repr), closed or cut off at the end. */
const CREDENTIAL_PAIR = new RegExp(
  String.raw`(["'])(${CREDENTIAL_KEY})\1(\s*:\s*)(["'])(?:\\.|(?!\4)[^\\])*(?:\4|$)`,
  "gi"
);
/** The same pair inside a JSON string, where the quotes are escaped. */
const ESCAPED_CREDENTIAL_PAIR = new RegExp(
  String.raw`\\"(${CREDENTIAL_KEY})\\"(\s*:\s*)\\"(?:(?!\\")[\s\S])*?(?:\\"|$)`,
  "gi"
);
const CREDENTIAL_QUERY_PARAM = new RegExp(String.raw`([?&]${CREDENTIAL_KEY}=)[^&\s"'\\]+`, "gi");
/** `Authorization: Bearer …` / `Authorization: Basic …` written as a header line. */
const AUTH_HEADER_VALUE = /(\bAuthorization\s*:\s*(?:[A-Za-z]+\s+)?)[A-Za-z0-9._~+/=-]{8,}/gi;
/** A bearer token anywhere else. The digit keeps prose ("Bearer authentication") out of it. */
const BEARER_TOKEN = /(\bBearer\s+)(?=[A-Za-z0-9._~+/=-]*\d)[A-Za-z0-9._~+/=-]{16,}/g;
const REDACTED = "[redacted]";

/**
 * Blanks the values that travel under a credential-like name in tool inputs
 * and outputs (`api_key`, `access_token`, `password`, a `Bearer` header…).
 * Best effort: a secret written as plain prose is not recognised.
 */
export function redactCredentials(text: string): string {
  return text
    .replace(CREDENTIAL_PAIR, `$1$2$1$3$4${REDACTED}$4`)
    .replace(ESCAPED_CREDENTIAL_PAIR, `\\"$1\\"$2\\"${REDACTED}\\"`)
    .replace(CREDENTIAL_QUERY_PARAM, `$1${REDACTED}`)
    .replace(AUTH_HEADER_VALUE, `$1${REDACTED}`)
    .replace(BEARER_TOKEN, `$1${REDACTED}`);
}

/**
 * The first `max` characters of `text` followed by a marker saying how much
 * was shown. `total` is the full length when `text` is itself a cut copy.
 */
export function cutText(
  text: string,
  max: number,
  total: number = text.length
): { text: string; truncated: boolean } {
  if (text.length <= max && total <= text.length) return { text, truncated: false };
  let shown = Math.min(text.length, Math.max(0, max));
  // Do not end on half of a surrogate pair.
  const last = shown > 0 ? text.charCodeAt(shown - 1) : 0;
  if (last >= 0xd800 && last <= 0xdbff) shown -= 1;
  return {
    text: `${text.slice(0, shown)}\n…[truncated: first ${shown} of ${total} characters shown]`,
    truncated: true,
  };
}

// --- list_contexts -------------------------------------------------------------

/**
 * Where list_contexts found a conversation: "organization" is the
 * organization's list (`/org-contexts`), "own_history" the signed-in user's own
 * history (`/context-history`).
 */
export type ContextSource = "organization" | "own_history";

export interface ContextListItem {
  context_id: string;
  agent_id: string;
  agent_name: string | null;
  owner_kind: ContextOwnerKind;
  source: ContextSource;
  client_id: string | null;
  last_message_preview: string | null;
  created_at: number;
  updated_at: number;
}

export interface ListContextsResult {
  count: number;
  contexts: ContextListItem[];
  /** Pass back as `cursor` for older conversations; null when there are none. */
  next_cursor: string | null;
  /** Sources that could not be read; the list is incomplete for them. */
  failed_sources?: Array<{ source: ContextSource; error: string }>;
  note?: string;
  error?: string;
}

const CONTEXTS_DEFAULT_LIMIT = 20;
const CONTEXTS_MAX_LIMIT = 50;
const CONTEXT_PREVIEW_MAX_CHARS = 200;

function contextPreview(text: string | null | undefined): string | null {
  const flat = redactCredentials(text ?? "").replace(/\s+/g, " ").trim();
  if (!flat) return null;
  return flat.length <= CONTEXT_PREVIEW_MAX_CHARS
    ? flat
    : `${flat.slice(0, CONTEXT_PREVIEW_MAX_CHARS - 1).trimEnd()}…`;
}

/** A row of the organization's list, without `user_id` (an API key id or a user id), `org_id` and `expires_at`. */
export function toOrgContextItem(
  c: ApiOrgContextSummary,
  agentNames: Map<string, string>
): ContextListItem {
  return {
    context_id: c.context_id,
    agent_id: c.agent_id,
    agent_name: agentNames.get(c.agent_id) ?? null,
    owner_kind: c.owner_kind,
    source: "organization",
    client_id: c.client_id ?? null,
    last_message_preview: contextPreview(c.last_message_preview),
    created_at: c.created_at,
    updated_at: c.updated_at,
  };
}

/** A row of the signed-in user's own history: always theirs, hence "user". */
export function toOwnContextItem(h: HistoryContext): ContextListItem {
  return {
    context_id: h.context_id,
    agent_id: h.agent.agent_id,
    agent_name: h.agent.agent_name ?? null,
    owner_kind: "user",
    source: "own_history",
    client_id: h.client_id ?? null,
    last_message_preview: contextPreview(h.last_message),
    created_at: h.created_at,
    updated_at: h.updated_at,
  };
}

/**
 * Where a page of list_contexts ended. `c` is the organization list's own
 * cursor; `w` the `updated_at` the page reached, below which the user's own
 * history has not been given yet; `x` the own-history rows already given at
 * exactly `w`, which the organization's next page may repeat.
 */
interface ContextsCursor {
  c: string;
  w: number | null;
  x?: string[];
}

function encodeContextsCursor(cursor: ContextsCursor): string {
  const bytes = new TextEncoder().encode(JSON.stringify(cursor));
  return btoa(String.fromCharCode(...bytes));
}

function decodeContextsCursor(raw: string): ContextsCursor | null {
  try {
    const bytes = Uint8Array.from(atob(raw), (ch) => ch.charCodeAt(0));
    const value = JSON.parse(new TextDecoder().decode(bytes)) as Partial<ContextsCursor> | null;
    if (!value || typeof value.c !== "string" || !value.c) return null;
    if (value.w !== null && typeof value.w !== "number") return null;
    const x = Array.isArray(value.x) ? value.x.filter((id) => typeof id === "string") : [];
    return { c: value.c, w: value.w, x };
  } catch {
    return null;
  }
}

/**
 * One newest-first list over the two places conversations are kept: the
 * organization's list (API-key and public-agent conversations, and on current
 * APIs the caller's own) and the signed-in user's own history, which spans
 * every organization they belong to and is narrowed here to the active one's
 * agents. Paging follows the organization list's cursor; each page also takes
 * the own-history rows that fall in the same stretch of time, so the merged
 * order holds across pages, and a row found in both is given once.
 */
export async function listContexts(args: ListContextsArgs | undefined): Promise<ListContextsResult> {
  const agentId = stringArg(args?.agent_id);
  const clientId = stringArg(args?.client_id);
  const limit = intArg(args?.limit, CONTEXTS_DEFAULT_LIMIT, 1, CONTEXTS_MAX_LIMIT);
  const rawCursor = stringArg(args?.cursor);
  const fail = (error: string): ListContextsResult => ({
    count: 0,
    contexts: [],
    next_cursor: null,
    error,
  });

  const orgId = useOrgStore.getState().activeOrgId;
  if (!orgId) {
    return fail("no organization is active in the dashboard; the user opens one on /app.");
  }
  const cursor = rawCursor ? decodeContextsCursor(rawCursor) : null;
  if (rawCursor && !cursor) {
    return fail(
      "`cursor` is not a next_cursor returned by list_contexts. Call it without `cursor` to start from the newest conversation."
    );
  }

  const [orgPage, history, agents] = await Promise.allSettled([
    contextsApi.listOrg({
      org_id: orgId,
      agent_id: agentId || undefined,
      client_id: clientId || undefined,
      limit,
      cursor: cursor?.c,
    }),
    api.get<{ contexts?: HistoryContext[] }>("/context-history"),
    useAgentsStore.getState().ensureLoaded(),
  ]);

  const failed: NonNullable<ListContextsResult["failed_sources"]> = [];
  const agentNames =
    agents.status === "fulfilled"
      ? new Map(agents.value.map((a) => [a.agent_id, a.agent_name]))
      : new Map<string, string>();

  let orgRows: ApiOrgContextSummary[] = [];
  let orgNext: string | null = null;
  if (orgPage.status === "fulfilled") {
    orgRows = orgPage.value?.contexts ?? [];
    orgNext = orgPage.value?.next_cursor ?? null;
  } else if (cursor) {
    return fail(`could not load the next page of conversations: ${apiErrorText(orgPage.reason)}`);
  } else {
    failed.push({ source: "organization", error: apiErrorText(orgPage.reason) });
  }

  let own: HistoryContext[] = [];
  if (history.status === "rejected") {
    failed.push({ source: "own_history", error: apiErrorText(history.reason) });
  } else if (agents.status === "rejected") {
    // The history spans every organization of the user. Without the active
    // organization's agents there is no telling which rows belong here, and
    // another organization's conversations must not be shown.
    failed.push({
      source: "own_history",
      error: `could not load the organization's agents, which say which of the user's own conversations belong to this organization: ${apiErrorText(agents.reason)}`,
    });
  } else {
    own = (history.value?.contexts ?? []).filter(
      (h) =>
        agentNames.has(h.agent?.agent_id) &&
        (!agentId || h.agent.agent_id === agentId) &&
        (!clientId || h.client_id === clientId)
    );
  }
  if (failed.length === 2) {
    return fail(
      `could not load conversations: ${failed.map((f) => `${f.source}: ${f.error}`).join("; ")}`
    );
  }

  // Own-history rows at or above `upper` went out on earlier pages; rows below
  // `lower` wait for the page whose organization rows reach that far back.
  const upper = cursor?.w ?? Number.POSITIVE_INFINITY;
  const lower = !orgNext
    ? Number.NEGATIVE_INFINITY
    : orgRows.length > 0
      ? Math.min(...orgRows.map((c) => c.updated_at))
      : upper;
  const alreadyGiven = new Set(cursor?.x ?? []);
  const inOrgPage = new Set(orgRows.map((c) => c.context_id));
  const ownOnly = own.filter(
    (h) => h.updated_at < upper && h.updated_at >= lower && !inOrgPage.has(h.context_id)
  );

  const contexts = [
    ...orgRows.filter((c) => !alreadyGiven.has(c.context_id)).map((c) => toOrgContextItem(c, agentNames)),
    ...ownOnly.map(toOwnContextItem),
  ].sort((a, b) => b.updated_at - a.updated_at);

  const next_cursor = orgNext
    ? encodeContextsCursor({
        c: orgNext,
        w: Number.isFinite(lower) ? lower : null,
        x: ownOnly.filter((h) => h.updated_at === lower).map((h) => h.context_id),
      })
    : null;

  const unknownAgent =
    agentId && contexts.length === 0 && agents.status === "fulfilled" && !agentNames.has(agentId);

  return {
    count: contexts.length,
    contexts,
    next_cursor,
    ...(failed.length > 0 ? { failed_sources: failed } : {}),
    ...(unknownAgent
      ? {
          note: `no agent with id '${agentId}' is in the active organization; list_agents shows the agent ids.`,
        }
      : {}),
  };
}

// --- read_context --------------------------------------------------------------

/**
 * read_context's bounds, in characters. With the defaults a result stays under
 * about 30 KB: `resultChars` for the messages (as JSON), the system prompt
 * (when asked for) taken out of that, plus the conversation's facts.
 */
export const READ_CONTEXT_LIMITS = {
  defaultMessages: 50,
  maxMessages: 100,
  /** A human, ai or system message. */
  messageChars: 4_000,
  /** One tool input or output, when they are asked for. */
  toolIoChars: 2_000,
  /** The one message of a `limit: 1` read, which is how a cut message is read further. */
  singleMessageChars: 20_000,
  /** The `messages` array as JSON. */
  resultChars: 24_000,
  systemPromptChars: 20_000,
  /** What the messages keep when a long system prompt is included. */
  minMessagesChars: 4_000,
} as const;

export type ContextMessageEntry =
  | {
      index: number;
      role: "human" | "ai" | "system" | "other";
      text: string;
      truncated?: true;
      total_chars?: number;
    }
  | {
      index: number;
      role: "tool_call";
      tool_name: string;
      input?: string;
      truncated?: true;
      total_chars?: number;
    }
  | {
      index: number;
      role: "tool_result";
      tool_name: string | null;
      /** Length of the tool's whole output, shown or not. */
      output_chars: number;
      output?: string;
      truncated?: true;
    };

export type ReadContextErrorCode = "missing_context_id" | "not_found" | "no_access" | "load_failed";

export interface ReadContextError {
  error: string;
  code: ReadContextErrorCode;
  context_id?: string;
}

export interface ReadContextSuccess {
  context_id: string;
  agent_id: string;
  agent_name: string | null;
  model_id: string | null;
  /** null when the signed-in user is not known, so "user" and "api_key" cannot be told apart. */
  owner_kind: ContextOwnerKind | null;
  client_id: string | null;
  created_at: number;
  updated_at: number;
  /** Every entry of the conversation, tool calls and tool results included. */
  total_messages: number;
  message_counts: Record<"human" | "ai" | "system" | "tool_call" | "tool_result", number>;
  offset: number;
  returned: number;
  /** Index to continue from; null when the last message was returned. */
  next_offset: number | null;
  messages: ContextMessageEntry[];
  /** Present only when asked for; null when the conversation has no snapshot. */
  system_prompt?: string | null;
  system_prompt_truncated?: true;
  note?: string;
}

export type ReadContextResult = ReadContextSuccess | ReadContextError;

/** The marker the API puts on a tool output it has already shortened. */
const API_TOOL_OUTPUT_TRIM = /\n\n\[TOOL OUTPUT TRIMMED: showing the first \d+ of (\d+) characters\]$/;

/** A tool output as received, and the length of the whole output the API holds. */
function toolOutputOf(raw: unknown): { text: string; total: number; shortenedByApi: boolean } {
  const text = typeof raw === "string" ? raw : raw == null ? "" : JSON.stringify(raw);
  const trimmed = text.match(API_TOOL_OUTPUT_TRIM);
  if (!trimmed) return { text, total: text.length, shortenedByApi: false };
  return { text: text.slice(0, trimmed.index), total: Number(trimmed[1]), shortenedByApi: true };
}

function toolInputOf(raw: unknown): string {
  try {
    return JSON.stringify(raw ?? {}) ?? "{}";
  } catch {
    return String(raw);
  }
}

function toMessageEntry(
  msg: ApiContextMessage,
  index: number,
  toolNames: Map<string, string>,
  opts: { textChars: number; toolIoChars: number; includeToolIo: boolean }
): ContextMessageEntry {
  if ("type" in msg && msg.type === "tool_call") {
    if (!opts.includeToolIo) return { index, role: "tool_call", tool_name: msg.tool_name };
    const input = redactCredentials(toolInputOf(msg.tool_input));
    const cut = cutText(input, opts.toolIoChars);
    return {
      index,
      role: "tool_call",
      tool_name: msg.tool_name,
      input: cut.text,
      ...(cut.truncated ? { truncated: true as const, total_chars: input.length } : {}),
    };
  }
  if ("type" in msg && msg.type === "tool_response") {
    const { text, total, shortenedByApi } = toolOutputOf(msg.tool_output);
    const base = {
      index,
      role: "tool_result" as const,
      tool_name: toolNames.get(msg.tool_call_id) ?? null,
      output_chars: total,
    };
    if (!opts.includeToolIo) return base;
    // Blanking a credential changes the length, so the full size counts as
    // larger than the text only when the API itself shortened the output.
    const shown = redactCredentials(text);
    const cut = cutText(shown, opts.toolIoChars, shortenedByApi ? total : shown.length);
    return { ...base, output: cut.text, ...(cut.truncated ? { truncated: true as const } : {}) };
  }
  const sender = (msg as { sender?: unknown }).sender;
  const role = sender === "human" || sender === "ai" || sender === "system" ? sender : "other";
  const raw = (msg as { message?: unknown }).message;
  const text = redactCredentials(typeof raw === "string" ? raw : toolInputOf(role === "other" ? msg : raw));
  const cut = cutText(text, opts.textChars);
  return {
    index,
    role,
    text: cut.text,
    ...(cut.truncated ? { truncated: true as const, total_chars: text.length } : {}),
  };
}

/** "public", the signed-in user's own, or else an organization API key's (the API lets a user read no others). */
function ownerKindOf(userId: string | null | undefined): ContextOwnerKind | null {
  if (userId === "public") return "public";
  const me = useAuthStore.getState().user?.id;
  if (!userId || !me) return null;
  return userId === me ? "user" : "api_key";
}

function readContextFailure(contextId: string, err: unknown): ReadContextError {
  const status = err instanceof ApiError ? err.status : null;
  if (status === 404) {
    return {
      error: `no conversation with id '${contextId}' exists; it may have been deleted or have expired. list_contexts returns the ids that can be read.`,
      code: "not_found",
      context_id: contextId,
    };
  }
  if (status === 403) {
    return {
      error: `the signed-in user cannot open conversation '${contextId}'. A conversation another dashboard user started (in the chat page, or through a schedule they created) can be read only by that user.`,
      code: "no_access",
      context_id: contextId,
    };
  }
  return {
    error: `could not load conversation '${contextId}': ${apiErrorText(err)}`,
    code: "load_failed",
    context_id: contextId,
  };
}

/**
 * One conversation's messages in order, in a compact shape, bounded per
 * message and as a whole. Indexes count every entry (tool calls and results
 * included) whether or not tool inputs and outputs are shown, so `offset`
 * means the same in every call.
 */
export async function readContext(args: ReadContextArgs | undefined): Promise<ReadContextResult> {
  const contextId = stringArg(args?.context_id);
  if (!contextId) {
    return {
      error: "read_context is missing a `context_id` argument; list_contexts returns the ids.",
      code: "missing_context_id",
    };
  }
  const limits = READ_CONTEXT_LIMITS;
  const offset = intArg(args?.offset, 0, 0, Number.MAX_SAFE_INTEGER);
  const limit = intArg(args?.limit, limits.defaultMessages, 1, limits.maxMessages);
  const includeToolIo = boolArg(args?.include_tool_io);
  const includeSystemPrompt = boolArg(args?.include_system_prompt);

  let context: ApiContext;
  try {
    context = await contextsApi.get(contextId, true);
  } catch (err) {
    return readContextFailure(contextId, err);
  }
  if (!context || typeof context !== "object") {
    return {
      error: `could not load conversation '${contextId}': the API returned nothing.`,
      code: "load_failed",
      context_id: contextId,
    };
  }

  const all: ApiContextMessage[] = Array.isArray(context.messages) ? context.messages : [];
  const total = all.length;
  const toolNames = new Map<string, string>();
  const counts = { human: 0, ai: 0, system: 0, tool_call: 0, tool_result: 0 };
  for (const m of all) {
    if ("type" in m && m.type === "tool_call") {
      toolNames.set(m.tool_call_id, m.tool_name);
      counts.tool_call += 1;
    } else if ("type" in m && m.type === "tool_response") {
      counts.tool_result += 1;
    } else if ("sender" in m && m.sender in counts) {
      counts[m.sender] += 1;
    }
  }

  const notes: string[] = [];
  let systemPrompt: { text: string | null; truncated: boolean } | null = null;
  if (includeSystemPrompt) {
    if (typeof context.system_prompt === "string" && context.system_prompt) {
      const cut = cutText(redactCredentials(context.system_prompt), limits.systemPromptChars);
      systemPrompt = cut;
    } else {
      systemPrompt = { text: null, truncated: false };
      notes.push("This conversation has no stored system prompt (older conversations do not).");
    }
  }
  const budget = Math.max(
    limits.minMessagesChars,
    limits.resultChars - JSON.stringify(systemPrompt?.text ?? "").length
  );

  // A read of one message is how a cut message is read further.
  const single = limit === 1;
  const caps = {
    textChars: single ? limits.singleMessageChars : limits.messageChars,
    toolIoChars: single ? limits.singleMessageChars : limits.toolIoChars,
    includeToolIo,
  };
  const messages: ContextMessageEntry[] = [];
  const end = Math.min(total, offset + limit);
  let remaining = budget;
  let stoppedForSize = false;
  for (let i = offset; i < end; i++) {
    let entry = toMessageEntry(all[i], i, toolNames, caps);
    let size = JSON.stringify(entry).length + 1;
    if (size > remaining) {
      if (messages.length > 0) {
        stoppedForSize = true;
        break;
      }
      // JSON escaping can double a text's size: cut the first message further
      // rather than return nothing.
      for (let chars = Math.min(caps.textChars, remaining); size > remaining && chars > 200; ) {
        chars = Math.floor(chars * 0.7);
        entry = toMessageEntry(all[i], i, toolNames, { ...caps, textChars: chars, toolIoChars: chars });
        size = JSON.stringify(entry).length + 1;
      }
    }
    messages.push(entry);
    remaining -= size;
  }

  const reached = offset + messages.length;
  const nextOffset = messages.length > 0 && reached < total ? reached : null;
  if (total === 0) {
    notes.push("This conversation has no messages.");
  } else if (offset >= total) {
    notes.push(
      `offset ${offset} is past the end: the conversation has ${total} messages, indexes 0 to ${total - 1}.`
    );
  }
  if (stoppedForSize) {
    notes.push(
      `Stopped before message ${reached} to keep the result small; continue with offset ${reached}.`
    );
  }
  if (messages.some((m) => m.truncated)) {
    notes.push(
      single
        ? "This message is longer than read_context can show; the rest cannot be read here."
        : `Messages marked truncated were cut. To read more of one, call read_context with its index as offset and limit 1, which shows up to ${limits.singleMessageChars} characters.`
    );
  }

  const agentNames = await loadAgentNames();
  return {
    context_id: context.context_id,
    agent_id: context.agent_id,
    agent_name: agentNames.get(context.agent_id) ?? null,
    model_id: context.model_id ?? null,
    owner_kind: ownerKindOf(context.user_id),
    client_id: context.client_id ?? null,
    created_at: context.created_at,
    updated_at: context.updated_at,
    total_messages: total,
    message_counts: counts,
    offset,
    returned: messages.length,
    next_offset: nextOffset,
    messages,
    ...(systemPrompt
      ? {
          system_prompt: systemPrompt.text,
          ...(systemPrompt.truncated ? { system_prompt_truncated: true as const } : {}),
        }
      : {}),
    ...(notes.length > 0 ? { note: notes.join(" ") } : {}),
  };
}

// --- list_default_tools --------------------------------------------------------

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
        return {
          category,
          ...(copy?.title ? { title: copy.title } : {}),
          description: copy?.description ?? null,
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
 * tool attached to agent `aj` except `get_page_state` / `get_page_actions` /
 * `do_page_action` (which the SDK routes to the page hooks) needs a handler
 * here; a test holds the two files together.
 */
export function createAjToolHandlers(deps: AjToolDeps): ToolHandlers<AjTools> {
  return {
    ...createFilesystemToolHandlers(deps),
    ...createMcpToolHandlers(deps),
    ...createIntegrationToolHandlers(deps),
    ...createPhoneToolHandlers(deps),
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
    list_contexts: (args) => listContexts(args),
    read_context: (args) => readContext(args),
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
      // Only models that can still be selected (not shut down by their provider).
      // `kind` says which agent field a model goes in: "messaging" for
      // `model_id`, "voice" for `voice_model_id`.
      return selectableModels(useModelsStore.getState().data).map((m) => ({
        ...m,
        kind: modelKind(m),
      }));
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
 *   <AjChatPanel>     // the floating ChatPanel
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
        voice: { enabled: AJ_VOICE_ENABLED },
        onError: (err) => console.error("[ajentify]", err),
      }}
    >
      <AjConversationKeeper />
      {children}
    </AjentifyProvider>
  );
}

/**
 * The Aj panel. Must be a descendant of `<AjChatProvider />`. On a wide
 * screen it is a floating card at the right edge of the window (`.aj-float`
 * in `globals.css`) that floats in and out; the dashboard makes room for it
 * (`@/lib/aj/panel-inset`). On a small screen it is the SDK's sheet.
 *
 * `ChatPanel` removes its panel the moment it is closed, so it is run
 * controlled here: `useAjFloatPresence` keeps it open while it floats out.
 */
export function AjChatPanel({ children }: { children: React.ReactNode }) {
  const { open, setOpen } = useChatPanel();
  const { present, leaving } = useAjFloatPresence(open);
  return (
    <ChatPanel
      open={present}
      onOpenChange={setOpen}
      desktopVariant="inline"
      title="Aj"
      classNames={{
        root: "flex-1 min-h-0",
        panel: leaving ? `${AJ_FLOAT_CLASS} ${AJ_FLOAT_LEAVING_CLASS}` : AJ_FLOAT_CLASS,
      }}
      // How full Aj's context is. Not the cost: Aj runs on Ajentify's account.
      usage={{ percentage: true }}
    >
      {children}
    </ChatPanel>
  );
}
