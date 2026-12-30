"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import {
  ArrowLeft,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Info,
  MessageSquare,
  Mic,
  Plug,
  Plus,
  Trash2,
  Wrench,
  X,
} from "lucide-react";
import Link from "next/link";
import { toast } from "sonner";
import { z } from "zod";
import {
  EDITS_SCHEMA,
  TextEditError,
  applyEdits,
  useDoPageAction,
  useGetPageData,
  type EditOperation,
} from "@ajentify/chat";
import { Button } from "@/components/primitives/button";
import { CopyButton } from "@/components/blocks/copy-button";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectTrigger,
  SelectContent,
  SelectItem,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { BuilderSection } from "@/components/blocks/builder-section";
import { BuilderPageHeader } from "@/components/blocks/builder-page-header";
import { ConfirmDialog } from "@/components/blocks/confirm-dialog";
import { AddToolDialog } from "@/components/blocks/add-tool-dialog";
import { AgentFilesystemsSection } from "@/components/blocks/agent-filesystems-section";
import { AgentSchedulesSection } from "@/components/blocks/agent-schedules-section";
import { AgentPhoneNumberSection } from "@/components/blocks/agent-phone-number-section";
import {
  StartSessionDialog,
  type SessionKind,
  type StartSessionConfig,
} from "@/components/blocks/start-session-dialog";
import { AgentChatSessionDialog } from "@/components/blocks/agent-chat-session-dialog";
import { useAgentBuilderStore } from "@/lib/stores/agent-builder-store";
import { useAgentsStore, agentsActions } from "@/lib/stores/agents-store";
import { useToolsStore } from "@/lib/stores/tools-store";
import { useDefaultToolsStore } from "@/lib/stores/default-tools-store";
import { useMcpConnectionsStore } from "@/lib/stores/mcp-connections-store";
import {
  useIntegrationsStore,
  useIntegrationTypesStore,
} from "@/lib/stores/integrations-store";
import {
  selectAgentPhoneNumbers,
  usePhoneNumbersStore,
} from "@/lib/stores/phone-numbers-store";
import { useFilesystemsStore } from "@/lib/stores/filesystems-store";
import {
  attachFilesystemToPrompt,
  detachFilesystemFromPrompt,
  referencedFilesystemIds,
} from "@/lib/filesystems/snippet";
import { filesystemToolIds, unionToolIds } from "@/lib/filesystems/tools";
import { integrationTypeLabel, toIntegrationSummary } from "@/lib/integrations/display";
import {
  attachIntegrationToPrompt,
  detachIntegrationFromPrompt,
  integrationToolCategory,
  integrationToolIds,
  isReadOnlyAccess,
  promptMentionsIntegration,
  referencedIntegrationIds,
} from "@/lib/integrations/snippet";
import { toMcpConnectionSummary, toPhoneNumberSummary } from "@/lib/aj/summaries";
import { useModelDefaultsStore, useModelsStore } from "@/lib/stores/models-store";
import {
  isVoiceModel,
  messagingModelOptions,
  modelKind,
  resolveAgentModels,
  selectableModels,
  voiceModelOptions,
} from "@/lib/models";
import { usePdStore } from "@/lib/stores/parameter-definitions-store";
import {
  schedulesActions,
  selectAgentSchedules,
  useSchedulesStore,
} from "@/lib/stores/schedules-store";
import {
  browserTimezone,
  describeExpression,
  isPlausibleExpression,
} from "@/lib/schedules/expression";
import {
  AGENT_BUILDER_TABS,
  AGENT_BUILDER_TAB_IDS,
  agentBuilderTabFromSearch,
  isAgentBuilderTabId,
  searchWithAgentBuilderTab,
  type AgentBuilderTabId,
} from "@/lib/agents/builder-tabs";
import { getErrorCode, getErrorMessage } from "@/lib/api/errors";
import {
  getParamNamesFromSchema,
  getToolParamNames,
  type ToolParamName,
} from "@/lib/utils/tool-signature";
import { cn } from "@/lib/utils";
import {
  REALTIME_VOICES,
  RealtimeVoiceSelector,
} from "@/components/blocks/realtime-voice-selector";
import type {
  ApiIntegration,
  ApiIntegrationType,
  ApiMcpConnection,
  ApiSchedule,
  UpdateScheduleParams,
} from "@/types/api";

/**
 * Name assigned by the agents list page when a brand-new agent is created.
 * Used to detect "first edit" so we can auto-focus the title input.
 */
const DEFAULT_NEW_AGENT_NAME = "Untitled agent";

/** Number of attached tools to show before the list collapses behind a
 *  "Show N more" toggle. Mirrors the prompt's collapse pattern. */
const TOOLS_COLLAPSED_LIMIT = 5;

/** Args of the `edit_prompt` page action. Aj only learns the `edits` shape
 *  from this schema (it arrives in the get_page_actions result), so it carries
 *  the package's canonical one unchanged. */
const EDIT_PROMPT_ARGS_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["edits"],
  properties: { edits: EDITS_SCHEMA },
};

// --- Tool ids, as Aj attaches them ------------------------------------------
// The page data carries the tools on this draft (`attached_tools`) and not the
// tools that could be attached: with their descriptions those were about 70 KB
// on every read. Aj looks ids up with its `list_default_tools` and `list_tools`
// tools, which read the same two stores as the check below.

const TOOL_ID_SOURCES =
  "Valid tool ids come from list_default_tools (built-in tools, by category) and list_tools (the organization's custom tools)";

type ToolActionFailure = { ok: false; error: string };

/**
 * Refuses tool ids that are neither a built-in tool nor one of the
 * organization's custom tools, so a mistyped or invented id is not attached
 * silently. Returns null when every id may be attached. Ids in `attached`
 * always pass: an agent can carry an id the dashboard no longer resolves (a
 * built-in tool that was removed), and keeping it attaches nothing new.
 */
async function checkToolIds(
  ids: string[],
  attached: string[],
): Promise<ToolActionFailure | null> {
  const added = ids.filter((id) => !attached.includes(id));
  if (added.length === 0) return null;
  // Wait for a list that is still loading (single-flight in the stores).
  await Promise.allSettled([
    useToolsStore.getState().ensureLoaded(),
    useDefaultToolsStore.getState().ensureLoaded(),
  ]);
  const custom = useToolsStore.getState();
  const builtIn = useDefaultToolsStore.getState();
  const known = new Set([
    ...custom.data.map((t) => t.tool_id),
    ...builtIn.data.map((t) => t.tool_id),
  ]);
  const unknown = [...new Set(added.filter((id) => !known.has(id)))];
  if (unknown.length === 0) return null;
  const quoted = unknown.map((id) => `"${id}"`).join(", ");
  if (!custom.loaded || !builtIn.loaded) {
    const which = !builtIn.loaded ? "the built-in tools" : "the organization's custom tools";
    const reason = (!builtIn.loaded ? builtIn.error : custom.error) ?? null;
    return {
      ok: false,
      error: `The list of ${which} could not be loaded${reason ? ` (${reason})` : ""}, so ${quoted} cannot be checked. Nothing was changed; try again.`,
    };
  }
  // A custom tool's id is not its name; say so when that is the mistake.
  const hints = unknown.flatMap((id) => {
    const named = custom.data.filter((t) => t.name === id);
    return named.length === 1
      ? [` "${id}" is the name of a custom tool; its tool_id is "${named[0].tool_id}".`]
      : [];
  });
  return {
    ok: false,
    error: `${unknown.length === 1 ? `No tool has the tool_id ${quoted}` : `No tool has these tool_ids: ${quoted}`}. Nothing was changed.${hints.join("")} ${TOOL_ID_SOURCES}; \`attached_tools\` on this page shows what is attached now.`,
  };
}

// --- MCP connections, integrations, the voice model and the voice, as Aj sees them ---
// The page data lists what the organization has, so Aj can attach by id
// without leaving the page. This page's state once overflowed Aj's context
// (the tool list above), so a row here is an id, a name and one line, picked
// from the shared summaries (which carry no credential), and a list stops at
// AJ_LIST_CAP rows with the attached ones first. Aj's `list_*` tools have the
// rest and the detail.

const AJ_LIST_CAP = 50;
const AJ_NAME_MAX_CHARS = 80;
const AJ_TOOL_NAMES_MAX_CHARS = 120;

function clip(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`;
}

/** "search_issues, create_issue and 9 more": the names that fit on one line. */
function toolNamesLine(names: string[]): string {
  const shown: string[] = [];
  let length = 0;
  for (const name of names) {
    if (length + name.length + 2 > AJ_TOOL_NAMES_MAX_CHARS) break;
    shown.push(name);
    length += name.length + 2;
  }
  const rest = names.length - shown.length;
  if (rest === 0) return shown.join(", ");
  return shown.length === 0
    ? `${names.length} tools`
    : `${shown.join(", ")} and ${rest} more`;
}

/** One MCP connection in the page data and in action results: the tools the
 *  agent would get are named, not described. */
function mcpConnectionForAj(c: ApiMcpConnection) {
  const s = toMcpConnectionSummary(c);
  return {
    mcp_connection_id: s.mcp_connection_id,
    name: clip(s.name, AJ_NAME_MAX_CHARS),
    mcp_host: s.mcp_host,
    selected_tool_count: s.selected_tools.length,
    selected_tool_names: toolNamesLine(s.selected_tools.map((t) => t.name)),
  };
}

/** One integration in the page data and in action results. `product` is the
 *  type's display name; the granted scopes and dates are left out. */
function integrationForAj(i: ApiIntegration, types: ApiIntegrationType[]) {
  const s = toIntegrationSummary(i);
  return {
    integration_id: s.integration_id,
    type: s.type,
    product: integrationTypeLabel(s.type, types),
    account: s.account,
    access: s.access,
    status: s.status,
  };
}

/** At most AJ_LIST_CAP rows. A longer list is reordered so that what this
 *  agent has attached is never the part that is cut. */
function capForAj<T>(rows: T[], isAttached: (row: T) => boolean): T[] {
  if (rows.length <= AJ_LIST_CAP) return rows;
  return [
    ...rows.filter(isAttached),
    ...rows.filter((r) => !isAttached(r)),
  ].slice(0, AJ_LIST_CAP);
}

/** The voices the Voice picker offers, as `set_realtime_voice` takes them. */
const REALTIME_VOICE_IDS = REALTIME_VOICES.map((v) => v.id);
const AVAILABLE_REALTIME_VOICES = REALTIME_VOICES.map((v) => ({
  value: v.id,
  description: v.description,
}));

const McpConnectionIdArgs = z.strictObject({
  mcp_connection_id: z
    .string()
    .describe(
      "A `mcp_connection_id` from `available_mcp_connections` in the page state, or from list_mcp_connections.",
    ),
});

const IntegrationIdArgs = z.strictObject({
  integration_id: z
    .string()
    .describe(
      "An `integration_id` from `available_integrations` in the page state, or from list_integrations.",
    ),
});

const RealtimeVoiceArgs = z.strictObject({
  value: z
    .enum(REALTIME_VOICE_IDS as [string, ...string[]])
    .nullable()
    .describe(
      "A `value` from `available_realtime_voices` in the page state. null clears the choice.",
    ),
});

const VoiceModelIdArgs = z.strictObject({
  value: z
    .string()
    .trim()
    .min(1)
    .nullable()
    .describe(
      'A `model` with kind "voice" from `available_models` in the page state. null uses the platform default voice model.',
    ),
});

// The page shows one section at a time. Aj reads and changes all of them
// whichever is showing; this only moves the user's view.
const ShowTabArgs = z.strictObject({
  tab: z
    .enum(AGENT_BUILDER_TAB_IDS)
    .describe(
      "models: both models and the voice. prompt: the system prompt. settings: public, speaks first, prompt arguments, the ElevenLabs voice ID and deleting the agent. The others are what they are named.",
    ),
});

const DRAFT_ARGS_SCHEMAS = {
  showTab: z.toJSONSchema(ShowTabArgs),
  mcpConnectionId: z.toJSONSchema(McpConnectionIdArgs),
  integrationId: z.toJSONSchema(IntegrationIdArgs),
  realtimeVoice: z.toJSONSchema(RealtimeVoiceArgs),
  voiceModelId: z.toJSONSchema(VoiceModelIdArgs),
};

/** The Voice model selector's first option: no model of the agent's own. */
const DEFAULT_VOICE_MODEL_OPTION = "__platform_default__";

/** "Default (gpt-realtime-2.1)", or "Default" while the platform's default is not known. */
function defaultModelLabel(modelId: string | null | undefined): string {
  return modelId ? `Default (${modelId})` : "Default";
}

/**
 * The organization's MCP connection with this id, or a refusal. Reads the
 * store at call time, after waiting for a list that is still loading, so an
 * id is never called unknown because the list had not arrived.
 */
async function findMcpConnection(
  id: string,
): Promise<ApiMcpConnection | ToolActionFailure> {
  await useMcpConnectionsStore
    .getState()
    .ensureLoaded()
    .catch(() => {});
  const store = useMcpConnectionsStore.getState();
  const found = store.data.find((c) => c.mcp_connection_id === id);
  if (found) return found;
  if (!store.loaded) {
    return {
      ok: false,
      error: `The organization's MCP connections could not be loaded${store.error ? ` (${store.error})` : ""}, so the mcp_connection_id cannot be checked. Nothing was changed; try again.`,
    };
  }
  // A connection's id is not its name; say so when that is the mistake.
  const named = store.data.filter((c) => c.name === id);
  const hint =
    named.length === 1
      ? ` "${id}" is the name of a connection; its mcp_connection_id is "${named[0].mcp_connection_id}".`
      : "";
  return {
    ok: false,
    error: `No MCP connection of this organization has the mcp_connection_id "${id}". Nothing was changed.${hint} Use an id from \`available_mcp_connections\` in the page state or from list_mcp_connections.`,
  };
}

/** The organization's integration with this id, or a refusal; as `findMcpConnection`. */
async function findIntegration(
  id: string,
): Promise<ApiIntegration | ToolActionFailure> {
  await useIntegrationsStore
    .getState()
    .ensureLoaded()
    .catch(() => {});
  const store = useIntegrationsStore.getState();
  const found = store.data.find((i) => i.integration_id === id);
  if (found) return found;
  if (!store.loaded) {
    return {
      ok: false,
      error: `The organization's integrations could not be loaded${store.error ? ` (${store.error})` : ""}, so the integration_id cannot be checked. Nothing was changed; try again.`,
    };
  }
  return {
    ok: false,
    error: `No integration of this organization has the integration_id "${id}". Nothing was changed. Use an id from \`available_integrations\` in the page state or from list_integrations.`,
  };
}

// --- Schedules, as Aj sees and changes them --------------------------------
// Schedules are their own resource (see AgentSchedulesSection): the actions
// below call the API at once and never touch the agent draft. Aj learns the
// expression syntax only from these descriptions, so they spell out what the
// API accepts (ajentify-api `Models/Schedule.assert_valid_expression`).

const SCHEDULE_EXPRESSION_FORMS =
  "Three forms, in EventBridge Scheduler syntax. " +
  "(1) Fixed interval: `rate(2 hours)`. The unit is minute(s), hour(s) or day(s), singular for 1 (`rate(1 day)`) and plural otherwise. " +
  "(2) Cron: `cron(0 9 ? * MON-FRI *)` is 09:00 on weekdays. This is the six-field EventBridge form, `cron(minutes hours day-of-month month day-of-week year)`, not five-field Unix cron. Hour and minute are in the schedule's `timezone`. Exactly one of day-of-month and day-of-week must be `?`; write days of the week as names (SUN to SAT). More examples: `cron(0 9 * * ? *)` is 09:00 every day, `cron(30 17 ? * MON,WED,FRI *)` is 17:30 on those days, `cron(0 8 1 * ? *)` is 08:00 on the 1st of each month. " +
  "(3) One-off: `at(2026-11-05T09:00:00)` runs once at that local date and time in `timezone` (seconds are required; no offset and no Z). The schedule stays listed afterwards.";

const SCHEDULE_TIMEZONE_HELP =
  "IANA timezone the expression is read in, for example `Australia/Melbourne`.";

const ScheduleExpressionArg = z.string();
const SchedulePromptArgsArg = z.record(z.string(), z.string());

const CreateScheduleArgs = z.strictObject({
  schedule_expression: ScheduleExpressionArg.describe(
    `When the agent runs. ${SCHEDULE_EXPRESSION_FORMS}`,
  ),
  timezone: z
    .string()
    .optional()
    .describe(
      `${SCHEDULE_TIMEZONE_HELP} Default: the browser's timezone, shown as \`default_schedule_timezone\` in the page state.`,
    ),
  message: z
    .string()
    .optional()
    .describe(
      "Kick-off message sent to the agent as the user's first message of every run: what it should do. Without one the agent runs on its system prompt alone.",
    ),
  prompt_args: SchedulePromptArgsArg.optional().describe(
    'Values for the agent\'s prompt arguments on every run, as a map of argument name to text, for example {"ARG_TOPIC": "AI news"}. Keys must be among the saved agent\'s prompt argument names (`draft.prompt_arg_names` once saved). Stored as given: a name you leave out is not filled in.',
  ),
  enabled: z
    .boolean()
    .optional()
    .describe("false creates the schedule paused. Default true."),
});

const UpdateScheduleArgs = z.strictObject({
  schedule_id: z
    .string()
    .describe("The schedule to change: a `schedule_id` from `schedules` in the page state."),
  schedule_expression: ScheduleExpressionArg.optional().describe(
    `New timing. ${SCHEDULE_EXPRESSION_FORMS}`,
  ),
  timezone: z.string().optional().describe(SCHEDULE_TIMEZONE_HELP),
  message: z
    .string()
    .nullable()
    .optional()
    .describe(
      "New kick-off message. null or an empty string removes it; the agent then runs on its system prompt alone.",
    ),
  prompt_args: SchedulePromptArgsArg.nullable()
    .optional()
    .describe(
      "New prompt argument values. Replaces the whole stored map, so include every name that should keep a value. null or {} removes them all.",
    ),
  enabled: z
    .boolean()
    .optional()
    .describe("false pauses the schedule and keeps its settings; true resumes it."),
});

const ScheduleIdArgs = z.strictObject({
  schedule_id: z
    .string()
    .describe("A `schedule_id` from `schedules` in the page state."),
});

const SCHEDULE_ARGS_SCHEMAS = {
  create: z.toJSONSchema(CreateScheduleArgs),
  update: z.toJSONSchema(UpdateScheduleArgs),
  id: z.toJSONSchema(ScheduleIdArgs),
};

/** Row title, as the Schedules section shows it: the legacy `name` when one
 *  was stored, else the human summary of the expression. */
function scheduleTitle(s: ApiSchedule): string {
  return s.name?.trim() || describeExpression(s.schedule_expression, s.timezone);
}

/** One schedule as Aj sees it, in the page data and in action results.
 *  `created_by`, `client_id` and `org_id` are left out. */
function scheduleForAj(s: ApiSchedule) {
  return {
    schedule_id: s.schedule_id,
    name: s.name ?? null,
    schedule_expression: s.schedule_expression,
    description: describeExpression(s.schedule_expression, s.timezone),
    timezone: s.timezone,
    enabled: s.enabled,
    message: s.message ?? null,
    prompt_args: s.prompt_args ?? null,
    run_count: s.run_count,
    last_run_at: s.last_run_at ?? null,
    last_status: s.last_status ?? null,
    last_error: s.last_error ?? null,
    last_context_id: s.last_context_id ?? null,
  };
}

type ScheduleActionFailure = { ok: false; error: string; code?: string };

const SCHEDULE_EXPRESSION_ERROR =
  "schedule_expression must be rate(...), cron(...) or at(...), for example rate(2 hours), cron(0 9 ? * MON-FRI *) or at(2026-11-05T09:00:00).";

/** What Aj can do about each server error code, on top of the server's own
 *  message. The first three are the codes the schedule dialog also maps. */
const SCHEDULE_ERROR_HINTS: Record<string, string> = {
  invalid_schedule_expression: `That schedule expression isn't valid. ${SCHEDULE_EXPRESSION_ERROR}`,
  invalid_timezone:
    "That timezone isn't recognised. Use an IANA name such as Australia/Melbourne.",
  invalid_prompt_args:
    "The prompt arguments don't match what this agent expects. Keys must be among the saved agent's prompt argument names; if you changed the names in the draft, call save first.",
  schedule_not_found:
    "That schedule no longer exists on the server; it may have been deleted elsewhere.",
};

function scheduleFailure(err: unknown, fallback: string): ScheduleActionFailure {
  const code = getErrorCode(err);
  const serverMsg = getErrorMessage(err, "");
  const hint = code ? SCHEDULE_ERROR_HINTS[code] : undefined;
  const error = hint
    ? serverMsg
      ? `${hint} Server message: ${serverMsg}`
      : hint
    : serverMsg || (err instanceof Error && err.message) || fallback;
  return code ? { ok: false, error, code } : { ok: false, error };
}

function invalidArgs(error: z.ZodError): { ok: false; error: string } {
  return { ok: false, error: `Invalid arguments. ${z.prettifyError(error)}` };
}

/** An empty map means "no prompt arguments", which the API stores as null. */
function promptArgsOrNull(
  args: Record<string, string> | null | undefined,
): Record<string, string> | null {
  return args && Object.keys(args).length > 0 ? args : null;
}

/**
 * The live schedule `scheduleId` of this agent, or a refusal. Reads the store
 * at call time (Aj may have created it earlier in the same turn) and never
 * calls the schedule's own API route for an id this agent does not have.
 */
async function findAgentSchedule(
  agentId: string,
  scheduleId: string,
): Promise<ApiSchedule | ScheduleActionFailure> {
  // Wait for the list when it is still loading (single-flight in the store).
  await useSchedulesStore
    .getState()
    .ensureLoaded(agentId)
    .catch(() => {});
  const slice = selectAgentSchedules(agentId)(useSchedulesStore.getState());
  const found = slice.data.find(
    (s) => s.schedule_id === scheduleId && s.agent_id === agentId,
  );
  if (found) return found;
  if (!slice.loaded) {
    return {
      ok: false,
      error: `This agent's schedules could not be loaded${slice.error ? ` (${slice.error})` : ""}, so the schedule_id cannot be checked. Nothing was changed; try again.`,
    };
  }
  return {
    ok: false,
    error: `No schedule with schedule_id "${scheduleId}" on this agent. Nothing was changed. Use a schedule_id from \`schedules\` in the page state.`,
  };
}

/**
 * Result of a successful create/update: the saved schedule in the page-data
 * shape. The API does not require a value for every prompt argument, and a
 * run leaves a placeholder that has none as literal text in the system
 * prompt, so say which ones are missing (`checkPromptArgs`).
 */
function scheduleSaved(saved: ApiSchedule, checkPromptArgs: boolean) {
  const result: { ok: true; schedule: ReturnType<typeof scheduleForAj>; warning?: string } = {
    ok: true,
    schedule: scheduleForAj(saved),
  };
  if (!checkPromptArgs) return result;
  // Runs use the saved agent, so compare with the saved baseline, not the draft.
  const agent = useAgentBuilderStore.getState().original;
  if (!agent?.uses_prompt_args) return result;
  const given = saved.prompt_args ?? {};
  const missing = agent.prompt_arg_names.filter((n) => given[n] === undefined);
  if (missing.length > 0) {
    result.warning = `This agent's prompt uses the argument${missing.length === 1 ? "" : "s"} ${missing.join(", ")}, which this schedule gives no value for. On each run ${missing.length === 1 ? "that name stays" : "those names stay"} in the system prompt as literal text. Call update_schedule with prompt_args holding every name to fix it.`;
  }
  return result;
}

export default function AgentBuilderPage() {
  const router = useRouter();
  const params = useParams<{ agent_id: string }>();
  const agent_id = params.agent_id;

  const form = useAgentBuilderStore((s) => s.form);
  const hydrating = useAgentBuilderStore((s) => s.hydrating);
  const saving = useAgentBuilderStore((s) => s.saving);
  const saveError = useAgentBuilderStore((s) => s.saveError);
  const notFound = useAgentBuilderStore((s) => s.notFound);
  const init = useAgentBuilderStore((s) => s.init);
  const setField = useAgentBuilderStore((s) => s.setField);
  const save = useAgentBuilderStore((s) => s.save);
  const discard = useAgentBuilderStore((s) => s.discard);
  const isDirty = useAgentBuilderStore((s) => s.isDirty);

  const tools = useToolsStore((s) => s.data);
  const ensureTools = useToolsStore((s) => s.ensureLoaded);
  const defaultTools = useDefaultToolsStore((s) => s.data);
  const ensureDefaultTools = useDefaultToolsStore((s) => s.ensureLoaded);
  const paramDefs = usePdStore((s) => s.data);
  const ensurePds = usePdStore((s) => s.ensureLoaded);
  const models = useModelsStore((s) => s.data);
  const modelDefaults = useModelDefaultsStore((s) => s.defaults);
  const ensureModels = useModelsStore((s) => s.ensureLoaded);
  const mcpConnections = useMcpConnectionsStore((s) => s.data);
  const ensureMcpConnections = useMcpConnectionsStore((s) => s.ensureLoaded);
  // Read for Aj's page data only; no section of the page shows integrations.
  const integrations = useIntegrationsStore((s) => s.data);
  const ensureIntegrations = useIntegrationsStore((s) => s.ensureLoaded);
  const integrationTypes = useIntegrationTypesStore((s) => s.data);
  const phoneNumbers = usePhoneNumbersStore((s) => s.data);
  const phoneNumbersLoaded = usePhoneNumbersStore((s) => s.loaded);
  const phoneNumbersError = usePhoneNumbersStore((s) => s.error);
  const ensurePhoneNumbers = usePhoneNumbersStore((s) => s.ensureLoaded);
  const savedAgentName = useAgentBuilderStore((s) => s.original?.agent_name);
  const filesystems = useFilesystemsStore((s) => s.data);
  const ensureAgents = useAgentsStore((s) => s.ensureLoaded);
  const schedulesSlice = useSchedulesStore(selectAgentSchedules(agent_id));
  const ensureSchedules = useSchedulesStore((s) => s.ensureLoaded);
  const [deleting, setDeleting] = useState(false);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  // Aj asks, the user decides: `delete_schedule` only records which schedule
  // to ask about. The confirmation below does the deleting.
  const [scheduleDeleteRequestId, setScheduleDeleteRequestId] = useState<
    string | null
  >(null);
  const [deletingSchedule, setDeletingSchedule] = useState(false);
  const [configOpen, setConfigOpen] = useState(false);
  // Which of the two header buttons was clicked: every agent can chat and call.
  // Both open the same test dialog; "voice" opens it straight into a call.
  const [sessionKind, setSessionKind] = useState<SessionKind>("chat");
  const [sessionOpen, setSessionOpen] = useState(false);
  const [sessionConfig, setSessionConfig] = useState<StartSessionConfig | null>(
    null
  );

  const titleRef = useRef<HTMLInputElement>(null);
  const didAutoFocus = useRef(false);

  // Snapshotted at mount: lets the back button pop history when the user
  // navigated in (e.g. from a chat surface or stage page) and fall back
  // to the agents index when this page was loaded directly. Snapshot once
  // so intra-page route changes don't flip the flag mid-session.
  const canGoBack = useRef(false);
  useEffect(() => {
    canGoBack.current =
      typeof window !== "undefined" && window.history.length > 1;
  }, []);

  function handleBack() {
    if (canGoBack.current) router.back();
    else router.push("/app/agents");
  }

  const promptRef = useRef<HTMLTextAreaElement>(null);
  const [promptExpanded, setPromptExpanded] = useState(false);
  const [promptFocused, setPromptFocused] = useState(false);
  const [promptOverflows, setPromptOverflows] = useState(false);
  // The textarea is only "capped" when the user has neither expanded it via
  // the toggle nor focused it for editing. Focus temporarily lifts the cap so
  // editing a long prompt feels natural.
  const promptCollapsed = !promptExpanded && !promptFocused;

  const [toolsExpanded, setToolsExpanded] = useState(false);
  const [addToolOpen, setAddToolOpen] = useState(false);

  // One section shows at a time. The open tab is kept in `?tab=` so that a
  // reload, or a trip to a tool's page and back, returns to it. Read once,
  // when the page opens: after that the state leads and the URL follows.
  const searchParams = useSearchParams();
  const [activeTab, setActiveTab] = useState<AgentBuilderTabId>(() =>
    agentBuilderTabFromSearch(searchParams.toString()),
  );
  const showTab = useCallback((tab: AgentBuilderTabId) => {
    setActiveTab(tab);
    const { pathname, search, hash } = window.location;
    const next = searchWithAgentBuilderTab(search, tab);
    if (next !== search) {
      window.history.replaceState(null, "", `${pathname}${next}${hash}`);
    }
  }, []);

  useEffect(() => {
    // Warm dependent stores. The builder needs agents (for lookup), tools +
    // default tools (to render the attached-tool list with signatures),
    // parameter definitions (custom-tool params), and models (model pickers).
    ensureAgents();
    ensureTools();
    ensureDefaultTools();
    ensurePds();
    ensureModels();
    ensureMcpConnections();
    // For Aj's `available_integrations`; a failure is reported by the
    // integration actions when they check an id.
    ensureIntegrations().catch(() => {});
  }, [
    ensureAgents,
    ensureTools,
    ensureDefaultTools,
    ensurePds,
    ensureModels,
    ensureMcpConnections,
    ensureIntegrations,
  ]);

  useEffect(() => {
    if (agent_id) init(agent_id);
    // Allow auto-focus to happen for the next agent loaded.
    didAutoFocus.current = false;
  }, [agent_id, init]);

  // Aj reads this agent's schedules from the page data below, so the page
  // loads them itself rather than relying on the Schedules section being
  // mounted. Both make the same call; the store's single-flight
  // `ensureLoaded` turns them into one request.
  const hydrated = !!form;
  useEffect(() => {
    if (!agent_id || !hydrated) return;
    ensureSchedules(agent_id).catch(() => {
      // Recorded on the slice; reported to Aj as `schedules_error`.
    });
  }, [agent_id, hydrated, ensureSchedules]);

  // The same for the numbers that answer for this agent: the Phone number
  // section's own call joins this one.
  useEffect(() => {
    if (!hydrated) return;
    ensurePhoneNumbers().catch(() => {
      // Recorded on the store; reported to Aj as `phone_numbers_error`.
    });
  }, [hydrated, ensurePhoneNumbers]);

  // Auto-focus + select the title when the form first hydrates with the
  // default name, so a newly-created agent lands ready to be renamed.
  useEffect(() => {
    if (!form || didAutoFocus.current) return;
    didAutoFocus.current = true;
    if (form.agent_name === DEFAULT_NEW_AGENT_NAME) {
      // Defer a tick so the input is mounted and focusable.
      requestAnimationFrame(() => {
        titleRef.current?.focus();
        titleRef.current?.select();
      });
    }
  }, [form]);

  // Warn on unload if there are unsaved changes.
  useEffect(() => {
    function handler(e: BeforeUnloadEvent) {
      if (useAgentBuilderStore.getState().isDirty()) {
        e.preventDefault();
        e.returnValue = "";
      }
    }
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, []);

  // Decide whether the System prompt needs the toggle by comparing the
  // textarea's natural content height to its capped client height. Only
  // meaningful while the cap is in effect; when focused/expanded we keep the
  // last known value so the toggle stays visible.
  useEffect(() => {
    if (!promptCollapsed) return;
    const el = promptRef.current;
    if (!el) return;
    const check = () =>
      setPromptOverflows(el.scrollHeight > el.clientHeight + 1);
    check();
    const ro = new ResizeObserver(check);
    ro.observe(el);
    return () => ro.disconnect();
  }, [form?.prompt, promptCollapsed]);

  // Unified lookup for any tool_id the agent might reference, regardless of
  // whether it comes from the org's custom tools or the platform's built-in
  // default tools. Returns `undefined` for IDs that resolve to neither
  // (e.g. a tool deleted after being attached) so the UI can render a
  // graceful "unknown" placeholder.
  const toolsById = useMemo(() => {
    const m = new Map<
      string,
      {
        name: string;
        description?: string | null;
        params: ToolParamName[];
        source: "custom" | "default";
        isClientSide: boolean;
      }
    >();
    for (const t of tools) {
      const pd = t.pd_id
        ? paramDefs.find((p) => p.pd_id === t.pd_id)
        : undefined;
      m.set(t.tool_id, {
        name: t.name,
        description: t.description,
        params: getToolParamNames(pd),
        source: "custom",
        isClientSide: t.is_client_side_tool,
      });
    }
    for (const t of defaultTools) {
      m.set(t.tool_id, {
        name: t.name,
        description: t.description,
        params: getParamNamesFromSchema(t.parameters),
        source: "default",
        isClientSide: !!t.is_client_side_tool,
      });
    }
    return m;
  }, [tools, defaultTools, paramDefs]);

  // --- Aj page hooks ------------------------------------------------------
  // Expose the current draft, a per-field set_* action for each editable
  // field on this page, and `save`. Delete is deliberately NOT exposed: it
  // remains a user action. The agent's schedules are exposed too, with
  // actions that take effect at once (they are not part of the draft). So
  // are the organization's MCP connections and integrations, which Aj
  // attaches to the draft, and the phone numbers that answer for this agent,
  // which it changes with an organization-wide tool, not from here.
  // Hooks must run unconditionally before any early returns.
  const PromptArgNamesArgs = useMemo(
    () => z.object({ names: z.array(z.string()) }),
    [],
  );
  const ToolIdsArgs = useMemo(
    () => z.object({ tool_ids: z.array(z.string()) }),
    [],
  );
  const SingleToolIdArgs = useMemo(
    () => z.object({ tool_id: z.string() }),
    [],
  );
  const FilesystemIdArgs = useMemo(
    () => z.object({ filesystem_id: z.string() }),
    [],
  );
  const attachedFilesystemIds = useMemo(
    () =>
      form
        ? referencedFilesystemIds(
            form.prompt,
            filesystems.map((f) => f.filesystem_id),
          )
        : [],
    [form, filesystems],
  );
  // An integration is on the draft when the draft prompt gives its id: there
  // is no list of them on the agent.
  const attachedIntegrationIds = useMemo(
    () =>
      form
        ? referencedIntegrationIds(
            form.prompt,
            integrations.map((i) => i.integration_id),
          )
        : [],
    [form, integrations],
  );
  const attachedMcpConnectionIds = useMemo(
    () => form?.mcp_connections ?? [],
    [form],
  );
  const agentPhoneNumbers = useMemo(
    () => selectAgentPhoneNumbers(agent_id)({ data: phoneNumbers }),
    [phoneNumbers, agent_id],
  );
  // The schedule Aj asked to delete, read live so the dialog closes by itself
  // if it is deleted some other way while the question is open.
  const scheduleToDelete = scheduleDeleteRequestId
    ? (schedulesSlice.data.find(
        (s) => s.schedule_id === scheduleDeleteRequestId,
      ) ?? null)
    : null;

  useGetPageData(
    () => ({
      data: {
        page: "agent_detail",
        agent_id,
        not_found: notFound,
        loading: hydrating || !form,
        is_dirty: form ? isDirty() : false,
        // The one section the user sees; the others are behind their tabs.
        visible_tab: activeTab,
        draft: form,
        attached_tools: form?.tools.map((id) => {
          const t = toolsById.get(id);
          return t
            ? { tool_id: id, name: t.name, source: t.source, description: t.description }
            : { tool_id: id, name: null, source: "unknown" };
        }),
        // Decommissioned models are left out: the API refuses to select them.
        // `kind` says which draft field a model goes in: "messaging" for
        // `model_id`, "voice" for `voice_model_id`.
        available_models: selectableModels(models).map((m) => ({
          model: m.model,
          model_provider: m.model_provider,
          kind: modelKind(m),
        })),
        // What a null `draft.model_id` / `draft.voice_model_id` runs on. null
        // while the models have not loaded, or on an API that does not say.
        default_models: modelDefaults
          ? {
              model_id: modelDefaults.model_id ?? null,
              voice_model_id: modelDefaults.voice_model_id ?? null,
            }
          : null,
        // What `set_realtime_voice` accepts: the picker's voices.
        available_realtime_voices: AVAILABLE_REALTIME_VOICES,
        // No list of the tools that could be attached: see `checkToolIds`.
        attached_filesystems: attachedFilesystemIds,
        available_filesystems: filesystems.map((f) => ({
          filesystem_id: f.filesystem_id,
          name: f.name,
          description: f.description,
        })),
        // `draft.mcp_connections`, beside the connections it can be made of.
        attached_mcp_connections: attachedMcpConnectionIds,
        available_mcp_connections: capForAj(mcpConnections, (c) =>
          attachedMcpConnectionIds.includes(c.mcp_connection_id),
        ).map(mcpConnectionForAj),
        ...(mcpConnections.length > AJ_LIST_CAP
          ? { available_mcp_connections_total: mcpConnections.length }
          : {}),
        attached_integrations: attachedIntegrationIds,
        available_integrations: capForAj(integrations, (i) =>
          attachedIntegrationIds.includes(i.integration_id),
        ).map((i) => integrationForAj(i, integrationTypes)),
        ...(integrations.length > AJ_LIST_CAP
          ? { available_integrations_total: integrations.length }
          : {}),
        // The numbers that answer calls for this agent. Not part of the
        // draft, and changed with an organization-wide tool, not from here.
        phone_numbers: agentPhoneNumbers
          .slice(0, AJ_LIST_CAP)
          .map((n) =>
            toPhoneNumberSummary(
              n,
              new Map(savedAgentName ? [[agent_id, savedAgentName]] : []),
            ),
          ),
        phone_numbers_loading:
          !notFound && !phoneNumbersLoaded && !phoneNumbersError,
        phone_numbers_error: phoneNumbersLoaded ? null : phoneNumbersError,
        // Timers that run this agent. Not part of the draft.
        schedules: schedulesSlice.data.map(scheduleForAj),
        schedules_loading:
          !notFound && !schedulesSlice.loaded && !schedulesSlice.error,
        schedules_error: schedulesSlice.loaded ? null : schedulesSlice.error,
        default_schedule_timezone: browserTimezone(),
        // The one dialog Aj can open on this page: the confirmation that
        // `delete_schedule` asks the user for.
        open_dialog: scheduleToDelete
          ? {
              kind: "delete_schedule",
              schedule_id: scheduleToDelete.schedule_id,
              schedule: scheduleTitle(scheduleToDelete),
              waiting_for:
                "The user confirms or cancels in the dialog. Nothing is deleted until they confirm.",
            }
          : null,
        note:
          "The page shows one section at a time, as tabs: `visible_tab` is the one the user sees. This state and every action cover all of them whichever tab is open; show_tab only moves the user's view. " +
          "The set_* actions, edit_prompt, the tool actions, the filesystem actions, the MCP connection actions and the integration actions only change the draft (is_dirty turns true); call save to store it. Deleting the agent is a user action. Every agent has two models and can both chat and take voice calls: `draft.model_id` is the messaging model (text conversations) and `draft.voice_model_id` the voice model (voice calls, phone numbers included). null in either means the platform default, which `default_models` names when it is known. Use edit_prompt for partial changes to the system prompt. Use add_tool / remove_tool to attach or detach tools by tool_id, or set_tools to replace the full list. `attached_tools` is the tools on this draft, with their descriptions; the tools that could be attached are not listed on this page. Find a tool_id to attach with list_default_tools (built-in tools, by category) or list_tools (the organization's custom tools); an id that is in neither is rejected. attach_filesystem / detach_filesystem bind a filesystem memory (prompt snippet + Filesystem tools). attach_mcp_connection / detach_mcp_connection give the draft the tools selected on one of `available_mcp_connections` (named in `selected_tool_names`). attach_integration wires in one of `available_integrations` (a connected Google or Microsoft account): the integration_id goes into the draft prompt and the product's built-in tools onto the draft. `attached_integrations` are the ids the draft prompt mentions. `phone_numbers` are the numbers that answer calls for this agent. They are not part of the draft: attach or detach one with the organization-wide tool set_phone_number_agent, which takes effect at once; any agent can answer calls. While `phone_numbers_loading` is true that list is not complete yet. Schedules (`schedules`) run this agent on a timer and are separate from the draft: create_schedule and update_schedule take effect immediately, need no save and do not change is_dirty; delete_schedule only opens a confirmation dialog for the user, which `open_dialog` describes while it is open. A scheduled run uses the saved agent, so call save for draft changes it should include. In `schedules`, `description` is a plain-language reading of `schedule_expression` and `last_run_at` is Unix seconds. While `schedules_loading` is true the list is not complete yet; `schedules_error` is set when it failed to load." +
          (mcpConnections.length > AJ_LIST_CAP || integrations.length > AJ_LIST_CAP
            ? ` A list with a \`<list>_total\` beside it shows its first ${AJ_LIST_CAP} rows only, the attached ones among them; list_mcp_connections and list_integrations have every row.`
            : ""),
      },
      actions: {
        show_tab: {
          description:
            "Show the user another tab of this page (`visible_tab`). Changes nothing on the agent, and no other action needs it first. Use it when the user should look at a section, for example the one you just changed.",
          argsSchema: DRAFT_ARGS_SCHEMAS.showTab,
        },
        set_name: {
          description: "Set the agent's display name.",
          argsSchema: z.toJSONSchema(z.object({ value: z.string() })),
        },
        set_description: {
          description: "Set the agent's description.",
          argsSchema: z.toJSONSchema(z.object({ value: z.string() })),
        },
        set_prompt: {
          description:
            "Replace the agent's whole system prompt with `value`. To change part of it, use edit_prompt.",
          argsSchema: z.toJSONSchema(z.object({ value: z.string() })),
        },
        edit_prompt: {
          description:
            "Change part of the system prompt (`draft.prompt`) with anchored edits. All-or-nothing: on failure nothing changes and the error says which edit failed.",
          argsSchema: EDIT_PROMPT_ARGS_SCHEMA,
        },
        set_model_id: {
          description:
            'Set the messaging model (`draft.model_id`): the LLM that answers text conversations. `value` is a `model` with kind "messaging" in `available_models`; list_models has prices. A voice model is rejected here: that is set_voice_model_id.',
          argsSchema: z.toJSONSchema(z.object({ value: z.string() })),
        },
        set_voice_model_id: {
          description:
            'Set the voice model (`draft.voice_model_id`): the model that runs voice calls, in the browser and on a phone number. `value` is a `model` with kind "voice" in `available_models`, or null for the platform default (`default_models.voice_model_id`). Only changes the draft; call save. A messaging model is rejected here: that is set_model_id.',
          argsSchema: DRAFT_ARGS_SCHEMAS.voiceModelId,
        },
        set_is_public: {
          description: "Toggle whether the agent is publicly addressable.",
          argsSchema: z.toJSONSchema(z.object({ value: z.boolean() })),
        },
        set_agent_speaks_first: {
          description:
            "Toggle whether the agent sends an initial message on context create.",
          argsSchema: z.toJSONSchema(z.object({ value: z.boolean() })),
        },
        set_uses_prompt_args: {
          description: "Toggle whether the prompt expects template arguments.",
          argsSchema: z.toJSONSchema(z.object({ value: z.boolean() })),
        },
        set_prompt_arg_names: {
          description: "Replace the list of prompt argument names.",
          argsSchema: z.toJSONSchema(PromptArgNamesArgs),
        },
        set_voice_id: {
          description:
            "Set the ElevenLabs voice ID for text-to-speech. Pass null to clear.",
          argsSchema: z.toJSONSchema(
            z.object({ value: z.string().nullable() }),
          ),
        },
        set_tools: {
          description:
            `Replace the entire list of attached tool IDs. ${TOOL_ID_SOURCES}; \`attached_tools\` shows what is attached now. If any new id is not a known tool, the call is rejected and nothing changes. Ids that are already attached can always be kept.`,
          argsSchema: z.toJSONSchema(ToolIdsArgs),
        },
        add_tool: {
          description:
            `Attach a single tool by tool_id. No-op if already attached. ${TOOL_ID_SOURCES}; \`attached_tools\` shows what is attached now. An id that is not a known tool is rejected.`,
          argsSchema: z.toJSONSchema(SingleToolIdArgs),
        },
        remove_tool: {
          description:
            "Detach a single tool by tool_id. No-op if not currently attached.",
          argsSchema: z.toJSONSchema(SingleToolIdArgs),
        },
        attach_filesystem: {
          description:
            "Attach a filesystem memory: inserts the standard prompt snippet and adds the Filesystem tools. Use available_filesystems for ids.",
          argsSchema: z.toJSONSchema(FilesystemIdArgs),
        },
        detach_filesystem: {
          description:
            "Detach a filesystem memory by removing its prompt snippet (tools are left attached).",
          argsSchema: z.toJSONSchema(FilesystemIdArgs),
        },
        attach_mcp_connection: {
          description:
            "Attach one of the organization's MCP connections to the draft, as its switch in the MCP connections section does: the agent gets the tools selected on that connection. Only changes the draft; call save. An id that is not one of the organization's connections is rejected. Returns the connection as `mcp_connection`.",
          argsSchema: DRAFT_ARGS_SCHEMAS.mcpConnectionId,
        },
        detach_mcp_connection: {
          description:
            "Detach an MCP connection from the draft. Only changes the draft; call save. The connection itself is kept.",
          argsSchema: DRAFT_ARGS_SCHEMAS.mcpConnectionId,
        },
        set_realtime_voice: {
          description:
            "Set the voice the agent speaks with on voice calls (`draft.realtime_voice`), as the Voice picker under the Voice model selector does. It applies whichever voice model the agent uses. Only changes the draft; call save. Not the same as set_voice_id, which is the ElevenLabs voice.",
          argsSchema: DRAFT_ARGS_SCHEMAS.realtimeVoice,
        },
        attach_integration: {
          description:
            "Wire a connected Google or Microsoft account into the draft: adds a paragraph to the draft prompt that gives the agent the integration_id, the product, the account and its access, and attaches that product's built-in tools. Only changes the draft; call save. Every tool of the product is attached, also for an integration with read access only (the result says so). A prompt that already mentions the id gets no second paragraph. Returns the ids in `tools_added`.",
          argsSchema: DRAFT_ARGS_SCHEMAS.integrationId,
        },
        detach_integration: {
          description:
            "Remove the paragraph that attach_integration wrote for this integration from the draft prompt. Only changes the draft; call save. The product's tools stay attached (the result lists them). A mention of the id written elsewhere in the prompt is left alone and the result says so: remove that with edit_prompt.",
          argsSchema: DRAFT_ARGS_SCHEMAS.integrationId,
        },
        create_schedule: {
          description:
            "Create a schedule that runs this agent on a timer; each run starts a new conversation with the saved agent. Takes effect immediately: it is not part of the draft and needs no save. Without `message` the agent runs on its system prompt alone. If the agent uses prompt arguments (`draft.uses_prompt_args`, names in `draft.prompt_arg_names`), give each one a value in `prompt_args`: a name you leave out is not rejected, but its placeholder then stays in the system prompt as literal text on every run, and the result carries a `warning` naming it. For such an agent a key that is not one of its saved argument names is rejected. Returns the saved schedule as `schedule`.",
          argsSchema: SCHEDULE_ARGS_SCHEMAS.create,
        },
        update_schedule: {
          description:
            "Change one of this agent's schedules. Only the fields you pass change. Takes effect immediately, with no save. Pass `enabled: false` to pause it or `enabled: true` to resume it. A rejected expression or timezone changes nothing. Returns the saved schedule as `schedule`.",
          argsSchema: SCHEDULE_ARGS_SCHEMAS.update,
        },
        delete_schedule: {
          description:
            "Ask the user to delete one of this agent's schedules: opens a confirmation dialog on the page naming it. Nothing is deleted until the user confirms there, and you cannot confirm for them; read the page state again to see whether it is gone. To stop a schedule without deleting it, use update_schedule with `enabled: false`.",
          argsSchema: SCHEDULE_ARGS_SCHEMAS.id,
        },
        save: {
          description:
            "Save the draft to the agent, as the Save button does. The saved prompt and tools apply from the agent's next turn. Returns the fields that were saved; does nothing when there are no unsaved changes.",
          argsSchema: { type: "object", properties: {}, additionalProperties: false },
        },
      },
    }),
    [agent_id, notFound, hydrating, form, activeTab, toolsById, models, modelDefaults, isDirty, PromptArgNamesArgs, ToolIdsArgs, SingleToolIdArgs, FilesystemIdArgs, attachedFilesystemIds, filesystems, schedulesSlice, attachedMcpConnectionIds, mcpConnections, attachedIntegrationIds, integrations, integrationTypes, agentPhoneNumbers, savedAgentName, phoneNumbersLoaded, phoneNumbersError, scheduleToDelete],
  );

  useDoPageAction(
    async (key, args) => {
      if (!form) {
        return { ok: false, error: "agent draft not yet hydrated" };
      }
      // The draft as it is now. It is ahead of `form` when an earlier call in
      // the same turn changed it, so every action that builds on the draft's
      // tools, prompt or connections reads it here: built on `form`, a tool
      // added after attach_integration would drop the tools that one attached.
      const liveDraft = () => useAgentBuilderStore.getState().form ?? form;
      switch (key) {
        case "show_tab": {
          const parsed = ShowTabArgs.safeParse(args);
          if (!parsed.success) return invalidArgs(parsed.error);
          showTab(parsed.data.tab);
          return { ok: true, visible_tab: parsed.data.tab };
        }
        case "set_name":
          setField("agent_name", String((args as { value: unknown }).value ?? ""));
          return { ok: true };
        case "set_description":
          setField(
            "agent_description",
            String((args as { value: unknown }).value ?? ""),
          );
          return { ok: true };
        case "set_prompt":
          setField("prompt", String((args as { value: unknown }).value ?? ""));
          return { ok: true };
        case "edit_prompt": {
          // Read the live draft: a second edit_prompt in the same turn can
          // run before this handler is re-registered with the new `form`.
          const current =
            useAgentBuilderStore.getState().form?.prompt ?? form.prompt;
          try {
            const { text, summary } = applyEdits(
              current,
              (args as { edits: EditOperation[] }).edits,
            );
            setField("prompt", text);
            return { ok: true, summary };
          } catch (err) {
            if (!(err instanceof TextEditError)) throw err;
            return {
              ok: false,
              error: err.message,
              code: err.code,
              details: err.details,
            };
          }
        }
        case "set_model_id": {
          const value = String((args as { value: unknown }).value ?? "");
          // The API refuses a voice model as the messaging model. A model the
          // list does not have is left for the API to judge, as before.
          const row = useModelsStore
            .getState()
            .data.find((m) => m.model === value);
          if (isVoiceModel(row)) {
            return {
              ok: false,
              error: `"${value}" is a voice model, so it cannot be the messaging model. Nothing was changed. Set it as the voice model with set_voice_model_id; set_model_id takes a model with kind "messaging" in \`available_models\`.`,
            };
          }
          setField("model_id", value);
          return { ok: true };
        }
        case "set_voice_model_id": {
          const parsed = VoiceModelIdArgs.safeParse(args);
          if (!parsed.success) return invalidArgs(parsed.error);
          const value = parsed.data.value;
          if (value !== null) {
            await useModelsStore
              .getState()
              .ensureLoaded()
              .catch(() => {});
            const modelList = useModelsStore.getState();
            const row = modelList.data.find((m) => m.model === value);
            if (!row && !modelList.loaded) {
              return {
                ok: false,
                error: `The list of models could not be loaded${modelList.error ? ` (${modelList.error})` : ""}, so it cannot be checked that "${value}" is a voice model. Nothing was changed; try again.`,
              };
            }
            if (!isVoiceModel(row)) {
              return {
                ok: false,
                error: row
                  ? `"${value}" is a messaging model, not a voice model. Nothing was changed. \`value\` must be a model with kind "voice" in \`available_models\`, or null for the platform default. A messaging model is set with set_model_id.`
                  : `"${value}" is not a model the platform has. Nothing was changed. \`value\` must be a model with kind "voice" in \`available_models\`, or null for the platform default.`,
              };
            }
            // A shut-down model can stay where it is saved, not be picked anew.
            const saved = useAgentBuilderStore.getState().original?.voice_model_id;
            if (row?.is_decommissioned && value !== saved) {
              return {
                ok: false,
                error: `"${value}" has been shut down by its provider and can no longer be selected. Nothing was changed. \`value\` must be a model with kind "voice" in \`available_models\`, or null for the platform default.`,
              };
            }
          }
          const changed = liveDraft().voice_model_id !== value;
          if (changed) setField("voice_model_id", value);
          return { ok: true, changed, voice_model_id: value };
        }
        case "set_is_public":
          setField("is_public", Boolean((args as { value: unknown }).value));
          return { ok: true };
        case "set_agent_speaks_first":
          setField(
            "agent_speaks_first",
            Boolean((args as { value: unknown }).value),
          );
          return { ok: true };
        case "set_uses_prompt_args":
          setField(
            "uses_prompt_args",
            Boolean((args as { value: unknown }).value),
          );
          return { ok: true };
        case "set_prompt_arg_names": {
          const parsed = PromptArgNamesArgs.parse(args);
          setField("prompt_arg_names", parsed.names);
          return { ok: true };
        }
        case "set_voice_id": {
          const val = (args as { value: unknown }).value;
          setField("voice_id", val ? String(val) : null);
          return { ok: true };
        }
        case "set_tools": {
          const parsed = ToolIdsArgs.parse(args);
          const refused = await checkToolIds(parsed.tool_ids, liveDraft().tools);
          if (refused) return refused;
          setField("tools", parsed.tool_ids);
          return { ok: true };
        }
        case "add_tool": {
          const parsed = SingleToolIdArgs.parse(args);
          const refused = await checkToolIds([parsed.tool_id], liveDraft().tools);
          if (refused) return refused;
          const attached = liveDraft().tools;
          if (!attached.includes(parsed.tool_id)) {
            setField("tools", [...attached, parsed.tool_id]);
          }
          return { ok: true };
        }
        case "remove_tool": {
          const parsed = SingleToolIdArgs.parse(args);
          setField(
            "tools",
            liveDraft().tools.filter((id) => id !== parsed.tool_id),
          );
          return { ok: true };
        }
        case "attach_filesystem": {
          const parsed = FilesystemIdArgs.parse(args);
          const fs = filesystems.find(
            (f) => f.filesystem_id === parsed.filesystem_id,
          );
          if (!fs) return { ok: false, error: "unknown filesystem_id" };
          const draft = liveDraft();
          setField("prompt", attachFilesystemToPrompt(draft.prompt, fs));
          setField(
            "tools",
            unionToolIds(draft.tools, filesystemToolIds(defaultTools)),
          );
          return { ok: true };
        }
        case "detach_filesystem": {
          const parsed = FilesystemIdArgs.parse(args);
          setField(
            "prompt",
            detachFilesystemFromPrompt(
              liveDraft().prompt,
              parsed.filesystem_id,
            ),
          );
          return { ok: true };
        }
        // The MCP connection, voice and integration actions read the
        // live stores as well as the live draft: Aj often makes several of
        // these calls in one turn, before this handler is re-registered.
        case "attach_mcp_connection": {
          const parsed = McpConnectionIdArgs.safeParse(args);
          if (!parsed.success) return invalidArgs(parsed.error);
          const found = await findMcpConnection(
            parsed.data.mcp_connection_id.trim(),
          );
          if ("ok" in found) return found;
          const attached = liveDraft().mcp_connections;
          const already = attached.includes(found.mcp_connection_id);
          if (!already) {
            setField("mcp_connections", [...attached, found.mcp_connection_id]);
          }
          const connection = mcpConnectionForAj(found);
          const notes = [
            ...(already ? ["It was attached to the draft already."] : []),
            ...(connection.selected_tool_count === 0
              ? [
                  "This connection has no tools selected, so it gives the agent nothing yet: select its tools with set_mcp_connection_tools.",
                ]
              : []),
          ];
          return {
            ok: true,
            changed: !already,
            mcp_connection: connection,
            ...(notes.length > 0 ? { note: notes.join(" ") } : {}),
          };
        }
        case "detach_mcp_connection": {
          const parsed = McpConnectionIdArgs.safeParse(args);
          if (!parsed.success) return invalidArgs(parsed.error);
          const id = parsed.data.mcp_connection_id.trim();
          const attached = liveDraft().mcp_connections;
          if (attached.includes(id)) {
            // An id on the draft can always be taken off, even one the
            // dashboard no longer resolves.
            setField(
              "mcp_connections",
              attached.filter((other) => other !== id),
            );
            return { ok: true, changed: true, mcp_connection_id: id };
          }
          const found = await findMcpConnection(id);
          if ("ok" in found) return found;
          return {
            ok: true,
            changed: false,
            mcp_connection_id: id,
            note: "It was not attached to the draft.",
          };
        }
        case "set_realtime_voice": {
          const raw = (args as { value?: unknown } | null | undefined)?.value;
          const value = typeof raw === "string" ? raw.trim().toLowerCase() : raw;
          if (typeof value === "string" && !REALTIME_VOICE_IDS.includes(value)) {
            return {
              ok: false,
              error: `"${String(raw)}" is not a realtime voice. Nothing was changed. \`value\` must be one of ${REALTIME_VOICE_IDS.join(", ")} (\`available_realtime_voices\` describes them), or null to clear the choice.`,
            };
          }
          const parsed = RealtimeVoiceArgs.safeParse({ ...args, value });
          if (!parsed.success) return invalidArgs(parsed.error);
          // Every agent has a voice model, so the picker is always there and
          // the voice is never refused for the agent's models.
          const draft = liveDraft();
          const changed = draft.realtime_voice !== parsed.data.value;
          if (changed) setField("realtime_voice", parsed.data.value);
          return { ok: true, changed, realtime_voice: parsed.data.value };
        }
        case "attach_integration": {
          const parsed = IntegrationIdArgs.safeParse(args);
          if (!parsed.success) return invalidArgs(parsed.error);
          const found = await findIntegration(parsed.data.integration_id.trim());
          if ("ok" in found) return found;
          // The product's tools come from the API's list; the type's display
          // name does too, with a readable form of the key as the fallback.
          await Promise.allSettled([
            useDefaultToolsStore.getState().ensureLoaded(),
            useIntegrationTypesStore.getState().ensureLoaded(),
          ]);
          const builtIn = useDefaultToolsStore.getState();
          const types = useIntegrationTypesStore.getState().data;
          const integration = integrationForAj(found, types);
          const { product } = integration;
          if (!builtIn.loaded) {
            return {
              ok: false,
              error: `The list of built-in tools could not be loaded${builtIn.error ? ` (${builtIn.error})` : ""}, so the ${product} tools cannot be attached. Nothing was changed; try again.`,
            };
          }
          const productToolIds = integrationToolIds(found.type, builtIn.data, types);
          const draft = liveDraft();
          const prompt = attachIntegrationToPrompt(draft.prompt, found, product);
          const promptChanged = prompt !== draft.prompt;
          const toolsAdded = productToolIds.filter(
            (id) => !draft.tools.includes(id),
          );
          if (promptChanged) setField("prompt", prompt);
          if (toolsAdded.length > 0) {
            setField("tools", unionToolIds(draft.tools, productToolIds));
          }
          const notes = [
            ...(promptChanged
              ? []
              : [
                  "The draft prompt already mentions this integration_id, so no paragraph was added.",
                ]),
            ...(productToolIds.length === 0
              ? [
                  `The built-in tools have none for ${product}, so no tools were attached.`,
                ]
              : isReadOnlyAccess(found.access)
                ? [
                    // `/default-tools` does not say which tools only read.
                    `This integration has read access only. The dashboard has no data that tells the ${product} tools that read from those that write, so all ${productToolIds.length} are on the draft, and the ones that create, change, send or delete will fail with this account. list_default_tools with category "${integrationToolCategory(found.type, types)}" describes each; take the ones the agent should not have off with remove_tool.`,
                  ]
                : []),
            ...(found.status === "needs_reauth"
              ? [
                  "This integration needs to be reconnected (status needs_reauth): its tools fail until the user reconnects the account on /app/integrations.",
                ]
              : []),
          ];
          return {
            ok: true,
            changed: promptChanged || toolsAdded.length > 0,
            integration,
            prompt_changed: promptChanged,
            tools_added: toolsAdded,
            ...(notes.length > 0 ? { note: notes.join(" ") } : {}),
          };
        }
        case "detach_integration": {
          const parsed = IntegrationIdArgs.safeParse(args);
          if (!parsed.success) return invalidArgs(parsed.error);
          const id = parsed.data.integration_id.trim();
          if (!promptMentionsIntegration(liveDraft().prompt, id)) {
            // Nothing to detach. Say so, unless the id is no integration at all.
            const found = await findIntegration(id);
            if ("ok" in found) return found;
            return {
              ok: true,
              changed: false,
              integration_id: id,
              note: "The draft prompt does not mention this integration_id, so there was nothing to detach.",
            };
          }
          const draft = liveDraft();
          const detached = detachIntegrationFromPrompt(draft.prompt, id);
          if (detached.removed === 0) {
            return {
              ok: false,
              error: `The draft prompt mentions the integration_id "${id}" only in text that attach_integration did not write, and this action leaves such text alone. Nothing was changed. If the agent should stop using the account, remove the mention with edit_prompt.`,
            };
          }
          setField("prompt", detached.prompt);
          // The tools stay, as with detach_filesystem. Name them when the
          // integration is still known, so Aj can take them off if it should.
          const known = useIntegrationsStore
            .getState()
            .data.find((i) => i.integration_id === id);
          const types = useIntegrationTypesStore.getState().data;
          const productToolIds = known
            ? integrationToolIds(
                known.type,
                useDefaultToolsStore.getState().data,
                types,
              )
            : [];
          const toolsLeft = draft.tools.filter((t) => productToolIds.includes(t));
          const notes = [
            ...(detached.stillMentioned
              ? [
                  "The id is still written elsewhere in the draft prompt, in text that attach_integration did not write; remove it with edit_prompt if the agent should stop using the account.",
                ]
              : []),
            ...(known && toolsLeft.length > 0
              ? [
                  `The ${integrationTypeLabel(known.type, types)} tools are still attached (\`tools_left_attached\`); take them off with remove_tool or set_tools if the agent no longer needs them.`,
                ]
              : []),
          ];
          return {
            ok: true,
            changed: true,
            integration_id: id,
            still_mentioned: detached.stillMentioned,
            tools_left_attached: toolsLeft,
            ...(notes.length > 0 ? { note: notes.join(" ") } : {}),
          };
        }
        case "save": {
          // Read the live store: `save` often follows a set_* call in the
          // same turn, before this handler is re-registered.
          const store = useAgentBuilderStore.getState();
          if (!store.isDirty()) {
            return { ok: true, saved: false, note: "There were no unsaved changes." };
          }
          // What is sent, which for an agent saved before it had a voice
          // model of its own is both models when either changed.
          const savedFields = Object.keys(store.savePatch());
          await store.save();
          const { saveError: failed } = useAgentBuilderStore.getState();
          if (failed) return { ok: false, error: failed };
          return { ok: true, saved: true, saved_fields: savedFields };
        }
        // Schedule actions go to the API at once (no draft, no save) and read
        // the live schedules store: Aj often creates a schedule and changes
        // it in the same turn, before this handler is re-registered.
        case "create_schedule": {
          const parsed = CreateScheduleArgs.safeParse(args);
          if (!parsed.success) return invalidArgs(parsed.error);
          const expression = parsed.data.schedule_expression.trim();
          if (!isPlausibleExpression(expression)) {
            return { ok: false, error: SCHEDULE_EXPRESSION_ERROR };
          }
          // Let a list load that is still in flight land first, so its
          // result cannot overwrite the row this create adds.
          await useSchedulesStore
            .getState()
            .ensureLoaded(agent_id)
            .catch(() => {});
          try {
            // Same body as the schedule dialog sends.
            const saved = await schedulesActions.create({
              agent_id,
              schedule_expression: expression,
              timezone: parsed.data.timezone?.trim() || browserTimezone(),
              enabled: parsed.data.enabled ?? true,
              prompt_args: promptArgsOrNull(parsed.data.prompt_args),
              message: parsed.data.message?.trim() || null,
            });
            return scheduleSaved(saved, true);
          } catch (err) {
            return scheduleFailure(err, "Failed to create schedule");
          }
        }
        case "update_schedule": {
          const parsed = UpdateScheduleArgs.safeParse(args);
          if (!parsed.success) return invalidArgs(parsed.error);
          const { schedule_id, ...fields } = parsed.data;
          const found = await findAgentSchedule(agent_id, schedule_id);
          if ("ok" in found) return found;
          const body: UpdateScheduleParams = {};
          if (fields.schedule_expression !== undefined) {
            const expression = fields.schedule_expression.trim();
            if (!isPlausibleExpression(expression)) {
              return { ok: false, error: SCHEDULE_EXPRESSION_ERROR };
            }
            body.schedule_expression = expression;
          }
          if (fields.timezone !== undefined) {
            const timezone = fields.timezone.trim();
            if (!timezone) {
              return {
                ok: false,
                error: "timezone cannot be empty. Leave it out to keep the current one.",
              };
            }
            body.timezone = timezone;
          }
          if (fields.enabled !== undefined) body.enabled = fields.enabled;
          if (fields.message !== undefined) {
            body.message = fields.message?.trim() || null;
          }
          if (fields.prompt_args !== undefined) {
            body.prompt_args = promptArgsOrNull(fields.prompt_args);
          }
          if (Object.keys(body).length === 0) {
            return {
              ok: false,
              error: "Nothing to change: pass at least one field besides schedule_id.",
            };
          }
          try {
            const saved = await schedulesActions.update(schedule_id, body);
            return scheduleSaved(saved, "prompt_args" in body);
          } catch (err) {
            return scheduleFailure(err, "Failed to update schedule");
          }
        }
        case "delete_schedule": {
          const parsed = ScheduleIdArgs.safeParse(args);
          if (!parsed.success) return invalidArgs(parsed.error);
          const found = await findAgentSchedule(agent_id, parsed.data.schedule_id);
          if ("ok" in found) return found;
          // Deleting is the user's decision: only open the confirmation.
          setScheduleDeleteRequestId(found.schedule_id);
          return {
            ok: true,
            status: "awaiting_user_confirmation",
            note: "A confirmation dialog is open. The schedule has not been deleted; the user must confirm.",
          };
        }
        default:
          return { ok: false, error: `unknown action: ${key}` };
      }
    },
    [agent_id, form, setField, showTab, PromptArgNamesArgs, ToolIdsArgs, SingleToolIdArgs, FilesystemIdArgs, filesystems, defaultTools],
  );

  if (notFound) {
    return (
      <div className="space-y-4">
        <h1 className="font-display text-2xl font-semibold tracking-tight">
          Agent not found
        </h1>
        <p className="text-muted-foreground text-sm">
          This agent doesn&apos;t exist or you don&apos;t have access to it.
        </p>
        <Button asChild variant="outline">
          <Link href="/app/agents">
            <ArrowLeft className="size-4" />
            Back to agents
          </Link>
        </Button>
      </div>
    );
  }

  if (hydrating || !form) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-40 w-full" />
        <Skeleton className="h-60 w-full" />
      </div>
    );
  }

  const dirty = isDirty();
  // The form holds the messaging model in `model_id` and the voice model in
  // `voice_model_id` (the store moves a voice row out of `model_id` when it
  // opens an agent saved before it had both). Read through the same helper
  // as everywhere else, which also covers a form opened before the models
  // list was in.
  const agentModels = resolveAgentModels(form, models, modelDefaults);
  const voiceModelSelection =
    agentModels.voiceModelId ??
    (agentModels.isLegacy ? agentModels.effectiveVoiceModelId : null);
  const defaultVoiceModelLabel = defaultModelLabel(modelDefaults?.voice_model_id);
  const modelById = (id: string | null) =>
    id ? models.find((m) => m.model === id) : undefined;

  // What each tab holds, shown beside its label so the page still reads at a
  // glance with the sections folded away. Zero and the tabs without a list
  // show no number.
  const tabCounts: Partial<Record<AgentBuilderTabId, number>> = {
    tools: form.tools.length,
    filesystems: attachedFilesystemIds.length,
    schedules: schedulesSlice.data.length,
    "phone-numbers": agentPhoneNumbers.length,
    mcp: mcpConnections.filter((c) =>
      form.mcp_connections.includes(c.mcp_connection_id),
    ).length,
  };

  function openSessionConfig(kind: SessionKind) {
    setSessionKind(kind);
    setConfigOpen(true);
  }

  async function onDelete() {
    setDeleting(true);
    try {
      await agentsActions.delete(agent_id);
      router.replace("/app/agents");
    } catch {
      setDeleting(false);
    }
  }

  async function onConfirmScheduleDelete() {
    if (!scheduleToDelete) return;
    setDeletingSchedule(true);
    try {
      await schedulesActions.remove(scheduleToDelete.schedule_id);
      toast.success(`Deleted ${scheduleTitle(scheduleToDelete)}`);
      setScheduleDeleteRequestId(null);
    } catch (err) {
      toast.error(getErrorMessage(err, "Failed to delete schedule"));
    } finally {
      setDeletingSchedule(false);
    }
  }

  return (
    <div className="space-y-6 pb-24">
      <BuilderPageHeader
        onBack={handleBack}
        name={form.agent_name}
        onNameChange={(v) => setField("agent_name", v)}
        namePlaceholder={DEFAULT_NEW_AGENT_NAME}
        nameAriaLabel="Agent name"
        nameInputRef={titleRef}
        nameClassName="font-display"
        description={form.agent_description}
        onDescriptionChange={(v) => setField("agent_description", v)}
        descriptionPlaceholder="Add a description…"
        descriptionAriaLabel="Agent description"
        dirty={dirty}
        saving={saving}
        onDiscard={discard}
        onSave={save}
        extraActions={
          // Both are always offered: the messaging model answers a chat and
          // the voice model a call, and each has a platform default.
          <span
            className="flex items-center gap-1.5 @md/builder-header:gap-2"
            title={dirty ? "Save changes to start a session" : undefined}
          >
            <Button
              variant="outline"
              size="sm"
              className="@md/builder-header:h-9 @md/builder-header:px-4"
              disabled={dirty}
              aria-label="Chat"
              onClick={() => openSessionConfig("chat")}
            >
              <MessageSquare className="size-4" />
              <span className="hidden @md/builder-header:inline">Chat</span>
            </Button>
            <Button
              variant="outline"
              size="sm"
              className="@md/builder-header:h-9 @md/builder-header:px-4"
              disabled={dirty}
              aria-label="Voice call"
              onClick={() => openSessionConfig("voice")}
            >
              <Mic className="size-4" />
              <span className="hidden @md/builder-header:inline">Voice call</span>
            </Button>
          </span>
        }
        meta={
          <div className="text-muted-foreground flex min-w-0 items-center gap-1 text-xs">
            <span className="shrink-0 uppercase tracking-wide">Agent ID</span>
            <span
              className="text-foreground/80 min-w-0 truncate font-mono"
              title={agent_id}
            >
              {agent_id}
            </span>
            <CopyButton value={agent_id} label="Copy agent ID" />
          </div>
        }
      />
      {saveError && <p className="text-destructive text-sm">{saveError}</p>}

      {/* One section at a time. Every panel stays mounted (hidden when it is
          not the open tab), so a section keeps its state and its data while
          the user, or Aj, works in another. */}
      <Tabs
        value={activeTab}
        onValueChange={(v) => {
          if (isAgentBuilderTabId(v)) showTab(v);
        }}
        className="gap-4"
      >
        <TabsList
          variant="line"
          aria-label="Agent sections"
          className="w-full flex-wrap justify-start gap-x-1 gap-y-2 group-data-horizontal/tabs:h-auto"
        >
          {AGENT_BUILDER_TABS.map((t) => {
            const count = tabCounts[t.id];
            return (
              <TabsTrigger key={t.id} value={t.id} className="h-7 flex-none px-2">
                {t.label}
                {count ? (
                  <span className="text-muted-foreground text-xs tabular-nums">
                    {count}
                  </span>
                ) : null}
              </TabsTrigger>
            );
          })}
        </TabsList>

        <TabsContent value="models" keepMounted className="text-base">
          <BuilderSection
            title="Models"
            description="The model that answers in text and the model that runs voice calls. Every agent can do both."
          >
            <div className="space-y-2">
              <Label htmlFor="messaging-model">Messaging model</Label>
              <p className="text-muted-foreground text-xs">
                Answers chats, scheduled runs and messages from other agents.
              </p>
              <Select
                value={agentModels.messagingModelId}
                onValueChange={(v) =>
                  setField("model_id", typeof v === "string" ? v : null)
                }
              >
                <SelectTrigger
                  id="messaging-model"
                  className="w-full"
                  aria-label="Messaging model"
                >
                  {/* An agent that names no messaging model runs on the platform's. */}
                  <SelectValue placeholder={defaultModelLabel(modelDefaults?.model_id)} />
                </SelectTrigger>
                <SelectContent>
                  {messagingModelOptions(models, agentModels.messagingModelId).map((m) => (
                    <SelectItem key={m.model} value={m.model}>
                      {m.model}{" "}
                      <span className="text-muted-foreground text-xs">
                        ({m.model_provider}
                        {m.is_decommissioned ? ", decommissioned" : ""})
                      </span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {modelById(agentModels.messagingModelId)?.is_decommissioned && (
                <div
                  role="alert"
                  className="border-destructive/40 bg-destructive/10 flex items-start gap-2 rounded-md border p-3"
                >
                  <Info className="text-destructive mt-0.5 size-4 shrink-0" />
                  <p className="text-sm">
                    {agentModels.messagingModelId} has been shut down by its provider.
                    Text conversations with this agent fail until you choose another
                    messaging model.
                  </p>
                </div>
              )}
            </div>

            <div className="space-y-2">
              <Label htmlFor="voice-model">Voice model</Label>
              <p className="text-muted-foreground text-xs">
                Runs voice calls, in the browser and on a phone number. During a
                call it answers by itself: the messaging model is not used.
              </p>
              <Select
                value={voiceModelSelection ?? DEFAULT_VOICE_MODEL_OPTION}
                onValueChange={(v) =>
                  setField(
                    "voice_model_id",
                    typeof v === "string" && v !== DEFAULT_VOICE_MODEL_OPTION ? v : null
                  )
                }
              >
                <SelectTrigger id="voice-model" className="w-full" aria-label="Voice model">
                  <SelectValue>
                    {(value) =>
                      typeof value !== "string" || value === DEFAULT_VOICE_MODEL_OPTION
                        ? defaultVoiceModelLabel
                        : value
                    }
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={DEFAULT_VOICE_MODEL_OPTION}>
                    {defaultVoiceModelLabel}
                  </SelectItem>
                  {voiceModelOptions(models, voiceModelSelection).map((m) => (
                    <SelectItem key={m.model} value={m.model}>
                      {m.model}{" "}
                      <span className="text-muted-foreground text-xs">
                        ({m.model_provider}
                        {m.is_decommissioned ? ", decommissioned" : ""})
                      </span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {modelById(voiceModelSelection)?.is_decommissioned && (
                <div
                  role="alert"
                  className="border-destructive/40 bg-destructive/10 flex items-start gap-2 rounded-md border p-3"
                >
                  <Info className="text-destructive mt-0.5 size-4 shrink-0" />
                  <p className="text-sm">
                    {voiceModelSelection} has been shut down by its provider. Voice
                    calls with this agent fail until you choose another voice model.
                  </p>
                </div>
              )}
            </div>

            <div className="space-y-2">
              <Label>Voice</Label>
              <p className="text-muted-foreground text-xs">
                The voice your agent speaks with on calls. Click to select and hear a preview.
              </p>
              <RealtimeVoiceSelector
                value={form.realtime_voice}
                onChange={(v) => setField("realtime_voice", v)}
              />
            </div>
          </BuilderSection>
        </TabsContent>

        <TabsContent value="prompt" keepMounted className="text-base">
          <BuilderSection
            title="System prompt"
            description="Defines how the agent behaves."
          >
            <div className="relative">
              <Textarea
                ref={promptRef}
                rows={10}
                value={form.prompt}
                onFocus={() => setPromptFocused(true)}
                onBlur={() => setPromptFocused(false)}
                onChange={(e) => setField("prompt", e.target.value)}
                className={cn(
                  "min-h-64 font-mono text-sm",
                  promptCollapsed && "max-h-[28rem] overflow-hidden"
                )}
              />
              {promptExpanded && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setPromptExpanded(false)}
                  className="text-muted-foreground hover:text-foreground bg-card/80 absolute top-2 right-2 h-7 backdrop-blur-sm"
                >
                  <ChevronUp className="size-4" />
                  Show less
                </Button>
              )}
            </div>
            {(promptOverflows || promptExpanded) && (
              <div className="flex justify-center">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setPromptExpanded((v) => !v)}
                  className="text-muted-foreground hover:text-foreground"
                >
                  {promptExpanded ? (
                    <>
                      <ChevronUp className="size-4" />
                      Show less
                    </>
                  ) : (
                    <>
                      <ChevronDown className="size-4" />
                      Show more
                    </>
                  )}
                </Button>
              </div>
            )}
          </BuilderSection>
        </TabsContent>

        <TabsContent value="tools" keepMounted className="text-base">
          <BuilderSection
            title="Tools"
            description="Tools the agent can call."
            actions={
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setAddToolOpen(true)}
              >
                <Plus className="size-4" />
                Add tool
              </Button>
            }
          >
            {form.tools.length === 0 ? (
              <p className="text-muted-foreground text-sm">
                No tools attached yet.
              </p>
            ) : (
              (() => {
                const canCollapse = form.tools.length > TOOLS_COLLAPSED_LIMIT;
                const visibleTools = toolsExpanded
                  ? form.tools
                  : form.tools.slice(0, TOOLS_COLLAPSED_LIMIT);
                const hiddenCount = form.tools.length - visibleTools.length;
                return (
                  <>
                    {canCollapse && toolsExpanded && (
                      <div className="flex justify-end">
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => setToolsExpanded(false)}
                          className="text-muted-foreground hover:text-foreground"
                        >
                          <ChevronUp className="size-4" />
                          Show less
                        </Button>
                      </div>
                    )}
                    <div className="min-w-0 space-y-2">
                      {visibleTools.map((id) => {
                        const t = toolsById.get(id);
                        const linkable = t?.source === "custom";
                        const cardClass = cn(
                          "group border-border flex w-full min-w-0 items-start gap-3 rounded-md border p-3 transition-colors",
                          linkable
                            ? "hover:border-foreground/30 hover:bg-muted/30"
                            : "hover:border-foreground/20"
                        );
                        const inner = (
                          <>
                            <div className="bg-muted text-primary mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-md">
                              <Wrench className="size-4" />
                            </div>
                            <div className="min-w-0 flex-1 overflow-hidden">
                              {t ? (
                                <>
                                  <div className="font-mono text-sm wrap-break-word break-all">
                                    <span className="text-foreground font-medium">
                                      {t.name}
                                    </span>
                                    <span className="text-muted-foreground">(</span>
                                    {t.params.length > 0 && (
                                      <span className="text-muted-foreground">
                                        {t.params.map((p, i) => (
                                          <span key={p.name}>
                                            {i > 0 && ", "}
                                            <span className="text-foreground/80">
                                              {p.name}
                                            </span>
                                            {p.optional && "?"}
                                          </span>
                                        ))}
                                      </span>
                                    )}
                                    <span className="text-muted-foreground">)</span>
                                  </div>
                                  <div className="mt-1.5 flex flex-wrap items-center gap-1">
                                    {t.source === "default" && (
                                      <Badge
                                        variant="outline"
                                        className="text-muted-foreground"
                                      >
                                        Built-in
                                      </Badge>
                                    )}
                                    <Badge
                                      variant="secondary"
                                      className="text-muted-foreground"
                                    >
                                      {t.isClientSide ? "Client-side" : "Server-side"}
                                    </Badge>
                                  </div>
                                </>
                              ) : (
                                <div className="text-muted-foreground font-mono text-sm break-all italic">
                                  unknown ({id.slice(0, 8)}…)
                                </div>
                              )}
                            </div>
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              aria-label="Remove tool"
                              onClick={(e) => {
                                // Stop the wrapping Link (for custom tools) from
                                // navigating when the user is trying to detach
                                // the tool from this agent.
                                e.preventDefault();
                                e.stopPropagation();
                                setField(
                                  "tools",
                                  form.tools.filter((other) => other !== id)
                                );
                              }}
                              className="text-muted-foreground hover:text-destructive size-7 shrink-0 opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100"
                            >
                              <X className="size-4" />
                            </Button>
                          </>
                        );
                        return linkable ? (
                          <Link
                            key={id}
                            href={`/app/tools/${id}`}
                            className={cardClass}
                          >
                            {inner}
                          </Link>
                        ) : (
                          <div key={id} className={cardClass}>
                            {inner}
                          </div>
                        );
                      })}
                    </div>
                    {canCollapse && (
                      <div className="flex justify-center">
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => setToolsExpanded((v) => !v)}
                          className="text-muted-foreground hover:text-foreground"
                        >
                          {toolsExpanded ? (
                            <>
                              <ChevronUp className="size-4" />
                              Show less
                            </>
                          ) : (
                            <>
                              <ChevronDown className="size-4" />
                              Show {hiddenCount} more
                            </>
                          )}
                        </Button>
                      </div>
                    )}
                  </>
                );
              })()
            )}
          </BuilderSection>
        </TabsContent>

        <TabsContent value="filesystems" keepMounted className="text-base">
          <AgentFilesystemsSection
            prompt={form.prompt}
            tools={form.tools}
            onChange={(next) => {
              // Two setField calls: each reads the latest form, so both land.
              if (next.prompt !== form.prompt) setField("prompt", next.prompt);
              if (next.tools !== form.tools) setField("tools", next.tools);
            }}
          />
        </TabsContent>

        <TabsContent value="schedules" keepMounted className="text-base">
          <AgentSchedulesSection
            agentId={agent_id}
            promptArgNames={form.prompt_arg_names}
            usesPromptArgs={form.uses_prompt_args}
          />
        </TabsContent>

        <TabsContent value="phone-numbers" keepMounted className="text-base">
          <AgentPhoneNumberSection agentId={agent_id} />
        </TabsContent>

        <TabsContent value="mcp" keepMounted className="text-base">
          <BuilderSection
            title="MCP connections"
            description="Expose the selected tools from connected MCP servers to this agent."
            actions={
              <Button asChild type="button" variant="outline" size="sm">
                <Link href="/app/mcp-connections">
                  <Plug className="size-4" />
                  Manage
                </Link>
              </Button>
            }
          >
            {mcpConnections.length === 0 ? (
              <p className="text-muted-foreground text-sm">
                No MCP connections yet.{" "}
                <Link
                  href="/app/mcp-connections/new"
                  className="text-foreground underline underline-offset-2 hover:text-foreground/80"
                >
                  Connect an MCP server
                </Link>{" "}
                to make its tools available.
              </p>
            ) : (
              <div className="min-w-0 space-y-2">
                {mcpConnections.map((c) => {
                  const attached = form.mcp_connections.includes(c.mcp_connection_id);
                  return (
                    <div
                      key={c.mcp_connection_id}
                      className="border-border flex w-full min-w-0 items-start gap-3 rounded-md border p-3"
                    >
                      <div className="bg-muted text-primary mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-md">
                        <Plug className="size-4" />
                      </div>
                      <div className="min-w-0 flex-1 overflow-hidden">
                        <div className="text-foreground text-sm font-medium break-words">
                          {c.name}
                        </div>
                        <div
                          className="text-muted-foreground truncate text-xs"
                          title={c.mcp_url}
                        >
                          {c.mcp_url}
                        </div>
                        <div className="mt-1.5">
                          <Badge variant="secondary" className="text-muted-foreground">
                            {c.selected_tools.length}{" "}
                            {c.selected_tools.length === 1 ? "tool" : "tools"}
                          </Badge>
                        </div>
                      </div>
                      <Switch
                        checked={attached}
                        aria-label={`Attach ${c.name}`}
                        className="mt-0.5 shrink-0"
                        onCheckedChange={(v) =>
                          setField(
                            "mcp_connections",
                            v
                              ? [...form.mcp_connections, c.mcp_connection_id]
                              : form.mcp_connections.filter(
                                  (id) => id !== c.mcp_connection_id
                                )
                          )
                        }
                      />
                    </div>
                  );
                })}
              </div>
            )}
          </BuilderSection>
        </TabsContent>

        <TabsContent value="settings" keepMounted className="space-y-6 text-base">
          <BuilderSection title="Configuration">
            <div className="flex items-center justify-between gap-4">
              <div>
                <Label>Public</Label>
                <p className="text-muted-foreground text-xs">
                  Allow access without authentication.
                </p>
              </div>
              <Switch
                checked={form.is_public}
                onCheckedChange={(v) => setField("is_public", v)}
              />
            </div>
            <div className="flex items-center justify-between gap-4">
              <div>
                <Label>Agent speaks first</Label>
                <p className="text-muted-foreground text-xs">
                  Send an initial message when context is created.
                </p>
              </div>
              <Switch
                checked={form.agent_speaks_first}
                onCheckedChange={(v) => setField("agent_speaks_first", v)}
              />
            </div>
            <div className="flex items-center justify-between gap-4">
              <div>
                <Label>Uses prompt arguments</Label>
                <p className="text-muted-foreground text-xs">
                  Template variables passed in at context creation.
                </p>
              </div>
              <Switch
                checked={form.uses_prompt_args}
                onCheckedChange={(v) => setField("uses_prompt_args", v)}
              />
            </div>
            {form.uses_prompt_args && (
              <div className="space-y-1.5">
                <Label htmlFor="args">Argument names (comma-separated)</Label>
                <Input
                  id="args"
                  value={form.prompt_arg_names.join(", ")}
                  onChange={(e) =>
                    setField(
                      "prompt_arg_names",
                      e.target.value
                        .split(",")
                        .map((s) => s.trim())
                        .filter(Boolean)
                    )
                  }
                />
              </div>
            )}
            <div className="space-y-1.5">
              <Label htmlFor="voice-id">Voice ID</Label>
              <Input
                id="voice-id"
                value={form.voice_id ?? ""}
                onChange={(e) =>
                  setField("voice_id", e.target.value || null)
                }
                placeholder="e.g. 21m00Tcm4TlvDq8ikWAM"
              />
              <p className="text-muted-foreground text-xs">
                Browse the{" "}
                <a
                  href="https://elevenlabs.io/app/voice-library"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-foreground underline underline-offset-2 hover:text-foreground/80 inline-flex items-center gap-0.5"
                >
                  ElevenLabs Voice Library
                  <ExternalLink className="inline size-3" />
                </a>{" "}
                to find a voice, then copy its ID and paste it here.
              </p>
            </div>
          </BuilderSection>

          <BuilderSection title="Danger zone" className="border-destructive/40">
            <div className="flex items-center justify-between gap-4">
              <div>
                <Label>Delete agent</Label>
                <p className="text-muted-foreground text-xs">Irreversible.</p>
              </div>
              <Button
                variant="destructive"
                onClick={() => setDeleteConfirmOpen(true)}
                disabled={deleting}
              >
                <Trash2 className="size-4" />
                Delete
              </Button>
            </div>
          </BuilderSection>
        </TabsContent>
      </Tabs>

      <AddToolDialog
        open={addToolOpen}
        onOpenChange={setAddToolOpen}
        attachedIds={form.tools}
        onChangeAttached={(ids) => setField("tools", ids)}
      />

      <ConfirmDialog
        open={deleteConfirmOpen}
        onOpenChange={setDeleteConfirmOpen}
        title="Delete this agent?"
        description="This will permanently remove this agent. This cannot be undone."
        confirmLabel="Delete"
        loadingLabel="Deleting"
        loading={deleting}
        onConfirm={onDelete}
      />

      <ConfirmDialog
        open={!!scheduleToDelete}
        onOpenChange={(next) => {
          if (!next) setScheduleDeleteRequestId(null);
        }}
        title={`Delete ${scheduleToDelete ? scheduleTitle(scheduleToDelete) : "schedule"}?`}
        description="Aj asked to delete this schedule. It stops firing immediately. Contexts it already created are kept."
        confirmLabel="Delete"
        loadingLabel="Deleting"
        loading={deletingSchedule}
        onConfirm={onConfirmScheduleDelete}
      />

      <StartSessionDialog
        open={configOpen}
        onOpenChange={setConfigOpen}
        kind={sessionKind}
        usesPromptArgs={form.uses_prompt_args}
        promptArgNames={form.prompt_arg_names}
        onStart={(config) => {
          setSessionConfig(config);
          setConfigOpen(false);
          setSessionOpen(true);
        }}
      />

      {/* One dialog for both: a chat that can take a call, opened in a call
          when "Voice call" was clicked. */}
      {sessionOpen && sessionConfig && (
        <AgentChatSessionDialog
          open={sessionOpen}
          onOpenChange={setSessionOpen}
          agentId={agent_id}
          agentName={form.agent_name}
          agentSpeaksFirst={form.agent_speaks_first}
          promptArgs={sessionConfig.promptArgs}
          userDefined={sessionConfig.userDefined}
          startInCall={sessionKind === "voice"}
        />
      )}
    </div>
  );
}
