"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useParams, useRouter } from "next/navigation";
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
import { BuilderSection } from "@/components/blocks/builder-section";
import { BuilderPageHeader } from "@/components/blocks/builder-page-header";
import { ConfirmDialog } from "@/components/blocks/confirm-dialog";
import { AddToolDialog } from "@/components/blocks/add-tool-dialog";
import { AgentFilesystemsSection } from "@/components/blocks/agent-filesystems-section";
import { AgentSchedulesSection } from "@/components/blocks/agent-schedules-section";
import { AgentPhoneNumberSection } from "@/components/blocks/agent-phone-number-section";
import {
  StartSessionDialog,
  type StartSessionConfig,
} from "@/components/blocks/start-session-dialog";
import { AgentChatSessionDialog } from "@/components/blocks/agent-chat-session-dialog";
import { AgentVoiceSessionDialog } from "@/components/blocks/agent-voice-session-dialog";
import { useAgentBuilderStore } from "@/lib/stores/agent-builder-store";
import { useAgentsStore, agentsActions } from "@/lib/stores/agents-store";
import { useToolsStore } from "@/lib/stores/tools-store";
import { useDefaultToolsStore } from "@/lib/stores/default-tools-store";
import { useMcpConnectionsStore } from "@/lib/stores/mcp-connections-store";
import { useFilesystemsStore } from "@/lib/stores/filesystems-store";
import {
  attachFilesystemToPrompt,
  detachFilesystemFromPrompt,
  referencedFilesystemIds,
} from "@/lib/filesystems/snippet";
import { filesystemToolIds, unionToolIds } from "@/lib/filesystems/tools";
import { useModelsStore } from "@/lib/stores/models-store";
import { selectableModels } from "@/lib/models";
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
import { getErrorCode, getErrorMessage } from "@/lib/api/errors";
import {
  getParamNamesFromSchema,
  getToolParamNames,
  type ToolParamName,
} from "@/lib/utils/tool-signature";
import { cn } from "@/lib/utils";
import { RealtimeVoiceSelector } from "@/components/blocks/realtime-voice-selector";
import type { ApiSchedule, UpdateScheduleParams } from "@/types/api";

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

function invalidScheduleArgs(error: z.ZodError): ScheduleActionFailure {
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
  const modelsLoaded = useModelsStore((s) => s.loaded);
  const ensureModels = useModelsStore((s) => s.ensureLoaded);
  const mcpConnections = useMcpConnectionsStore((s) => s.data);
  const ensureMcpConnections = useMcpConnectionsStore((s) => s.ensureLoaded);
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

  useEffect(() => {
    // Warm dependent stores. The builder needs agents (for lookup), tools +
    // default tools (to render the attached-tool list with signatures),
    // parameter definitions (custom-tool params), and models (model picker).
    ensureAgents();
    ensureTools();
    ensureDefaultTools();
    ensurePds();
    ensureModels();
    ensureMcpConnections();
  }, [
    ensureAgents,
    ensureTools,
    ensureDefaultTools,
    ensurePds,
    ensureModels,
    ensureMcpConnections,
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
  // actions that take effect at once (they are not part of the draft).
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

  useGetPageData(
    () => ({
      data: {
        page: "agent_detail",
        agent_id,
        not_found: notFound,
        loading: hydrating || !form,
        is_dirty: form ? isDirty() : false,
        draft: form,
        attached_tools: form?.tools.map((id) => {
          const t = toolsById.get(id);
          return t
            ? { tool_id: id, name: t.name, source: t.source, description: t.description }
            : { tool_id: id, name: null, source: "unknown" };
        }),
        // Decommissioned models are left out: the API refuses to select them.
        available_models: selectableModels(models).map((m) => ({
          model: m.model,
          model_provider: m.model_provider,
        })),
        // No list of the tools that could be attached: see `checkToolIds`.
        attached_filesystems: attachedFilesystemIds,
        available_filesystems: filesystems.map((f) => ({
          filesystem_id: f.filesystem_id,
          name: f.name,
          description: f.description,
        })),
        // Timers that run this agent. Not part of the draft.
        schedules: schedulesSlice.data.map(scheduleForAj),
        schedules_loading:
          !notFound && !schedulesSlice.loaded && !schedulesSlice.error,
        schedules_error: schedulesSlice.loaded ? null : schedulesSlice.error,
        default_schedule_timezone: browserTimezone(),
        note:
          "The set_* actions, edit_prompt, the tool actions and the filesystem actions only change the draft (is_dirty turns true); call save to store it. Deleting the agent is a user action. Use edit_prompt for partial changes to the system prompt. Use add_tool / remove_tool to attach or detach tools by tool_id, or set_tools to replace the full list. `attached_tools` is the tools on this draft, with their descriptions; the tools that could be attached are not listed on this page. Find a tool_id to attach with list_default_tools (built-in tools, by category) or list_tools (the organization's custom tools); an id that is in neither is rejected. attach_filesystem / detach_filesystem bind a filesystem memory (prompt snippet + Filesystem tools). Schedules (`schedules`) run this agent on a timer and are separate from the draft: create_schedule and update_schedule take effect immediately, need no save and do not change is_dirty; delete_schedule only opens a confirmation dialog for the user. A scheduled run uses the saved agent, so call save for draft changes it should include. In `schedules`, `description` is a plain-language reading of `schedule_expression` and `last_run_at` is Unix seconds. While `schedules_loading` is true the list is not complete yet; `schedules_error` is set when it failed to load.",
      },
      actions: {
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
            "Set the LLM model the agent uses. Use list_models to see allowed values.",
          argsSchema: z.toJSONSchema(z.object({ value: z.string() })),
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
    [agent_id, notFound, hydrating, form, toolsById, models, isDirty, PromptArgNamesArgs, ToolIdsArgs, SingleToolIdArgs, FilesystemIdArgs, attachedFilesystemIds, filesystems, schedulesSlice],
  );

  useDoPageAction(
    async (key, args) => {
      if (!form) {
        return { ok: false, error: "agent draft not yet hydrated" };
      }
      switch (key) {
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
        case "set_model_id":
          setField("model_id", String((args as { value: unknown }).value ?? ""));
          return { ok: true };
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
          const refused = await checkToolIds(parsed.tool_ids, form.tools);
          if (refused) return refused;
          setField("tools", parsed.tool_ids);
          return { ok: true };
        }
        case "add_tool": {
          const parsed = SingleToolIdArgs.parse(args);
          const refused = await checkToolIds([parsed.tool_id], form.tools);
          if (refused) return refused;
          if (!form.tools.includes(parsed.tool_id)) {
            setField("tools", [...form.tools, parsed.tool_id]);
          }
          return { ok: true };
        }
        case "remove_tool": {
          const parsed = SingleToolIdArgs.parse(args);
          setField(
            "tools",
            form.tools.filter((id) => id !== parsed.tool_id),
          );
          return { ok: true };
        }
        case "attach_filesystem": {
          const parsed = FilesystemIdArgs.parse(args);
          const fs = filesystems.find(
            (f) => f.filesystem_id === parsed.filesystem_id,
          );
          if (!fs) return { ok: false, error: "unknown filesystem_id" };
          setField("prompt", attachFilesystemToPrompt(form.prompt, fs));
          setField(
            "tools",
            unionToolIds(form.tools, filesystemToolIds(defaultTools)),
          );
          return { ok: true };
        }
        case "detach_filesystem": {
          const parsed = FilesystemIdArgs.parse(args);
          setField(
            "prompt",
            detachFilesystemFromPrompt(form.prompt, parsed.filesystem_id),
          );
          return { ok: true };
        }
        case "save": {
          // Read the live store: `save` often follows a set_* call in the
          // same turn, before this handler is re-registered.
          const store = useAgentBuilderStore.getState();
          if (!store.isDirty()) {
            return { ok: true, saved: false, note: "There were no unsaved changes." };
          }
          const savedFields = Object.keys(store.changedFields());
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
          if (!parsed.success) return invalidScheduleArgs(parsed.error);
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
          if (!parsed.success) return invalidScheduleArgs(parsed.error);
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
          if (!parsed.success) return invalidScheduleArgs(parsed.error);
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
    [agent_id, form, setField, PromptArgNamesArgs, ToolIdsArgs, SingleToolIdArgs, FilesystemIdArgs, filesystems, defaultTools],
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
  const sessionModel = models.find((m) => m.model === form.model_id);
  const isRealtime = !!sessionModel?.is_realtime;

  async function onDelete() {
    setDeleting(true);
    try {
      await agentsActions.delete(agent_id);
      router.replace("/app/agents");
    } catch {
      setDeleting(false);
    }
  }

  // The schedule Aj asked to delete, read live so the dialog closes by itself
  // if it is deleted some other way while the question is open.
  const scheduleToDelete = scheduleDeleteRequestId
    ? (schedulesSlice.data.find(
        (s) => s.schedule_id === scheduleDeleteRequestId,
      ) ?? null)
    : null;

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
          <span
            title={
              dirty
                ? "Save changes to start a session"
                : !form.model_id
                  ? "Select a model to start a session"
                  : undefined
            }
          >
            <Button
              variant="outline"
              size="sm"
              className="sm:h-9 sm:px-4"
              disabled={dirty || !form.model_id}
              onClick={() => setConfigOpen(true)}
            >
              {isRealtime ? (
                <Mic className="size-4" />
              ) : (
                <MessageSquare className="size-4" />
              )}
              {isRealtime ? "Voice call" : "Chat"}
            </Button>
          </span>
        }
      />
      {saveError && <p className="text-destructive text-sm">{saveError}</p>}

      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pl-10 -mt-2">
        <div className="text-muted-foreground flex min-w-0 items-center gap-1 text-xs">
          <span className="uppercase tracking-wide">Agent ID</span>
          <span
            className="text-foreground/80 max-w-full truncate font-mono"
            title={agent_id}
          >
            {agent_id}
          </span>
          <CopyButton value={agent_id} label="Copy agent ID" />
        </div>
      </div>

      <BuilderSection title="Model" description="LLM that powers this agent.">
        <Select
          value={form.model_id}
          onValueChange={(v) =>
            setField("model_id", typeof v === "string" ? v : null)
          }
        >
          <SelectTrigger className="w-full">
            <SelectValue placeholder="Select a model" />
          </SelectTrigger>
          <SelectContent>
            {selectableModels(models, form.model_id).map((m) => (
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
        {models.find((m) => m.model === form.model_id)?.is_decommissioned && (
          <div
            role="alert"
            className="border-destructive/40 bg-destructive/10 flex items-start gap-2 rounded-md border p-3"
          >
            <Info className="text-destructive mt-0.5 size-4 shrink-0" />
            <p className="text-sm">
              {form.model_id} has been shut down by its provider. Conversations
              with this agent fail until you choose another model.
            </p>
          </div>
        )}
        {(() => {
          const selectedModel = models.find((m) => m.model === form.model_id);
          if (!selectedModel?.is_realtime) return null;
          return (
            <>
              <div className="flex items-start gap-2 rounded-md border border-blue-200 bg-blue-50 p-3 dark:border-blue-900 dark:bg-blue-950/40">
                <Info className="text-blue-600 dark:text-blue-400 mt-0.5 size-4 shrink-0" />
                <p className="text-sm text-blue-800 dark:text-blue-200">
                  This is a realtime model. It&apos;s only available through voice
                  conversations and uses OpenAI&apos;s Realtime API for low-latency
                  speech-to-speech interaction.
                </p>
              </div>
              <div className="space-y-2">
                <Label>Realtime Voice</Label>
                <p className="text-muted-foreground text-xs">
                  Choose the voice your agent will use. Click to select and hear a preview.
                </p>
                <RealtimeVoiceSelector
                  value={form.realtime_voice}
                  onChange={(v) => setField("realtime_voice", v)}
                />
              </div>
            </>
          );
        })()}
      </BuilderSection>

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

      <AddToolDialog
        open={addToolOpen}
        onOpenChange={setAddToolOpen}
        attachedIds={form.tools}
        onChangeAttached={(ids) => setField("tools", ids)}
      />

      <AgentFilesystemsSection
        prompt={form.prompt}
        tools={form.tools}
        onChange={(next) => {
          // Two setField calls: each reads the latest form, so both land.
          if (next.prompt !== form.prompt) setField("prompt", next.prompt);
          if (next.tools !== form.tools) setField("tools", next.tools);
        }}
      />

      <AgentSchedulesSection
        agentId={agent_id}
        promptArgNames={form.prompt_arg_names}
        usesPromptArgs={form.uses_prompt_args}
      />

      <AgentPhoneNumberSection
        agentId={agent_id}
        // Unknown until the models list is in; then "is the picked model realtime".
        realtime={modelsLoaded ? isRealtime : null}
      />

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
        isRealtime={isRealtime}
        usesPromptArgs={form.uses_prompt_args}
        promptArgNames={form.prompt_arg_names}
        onStart={(config) => {
          setSessionConfig(config);
          setConfigOpen(false);
          setSessionOpen(true);
        }}
      />

      {sessionOpen &&
        sessionConfig &&
        (isRealtime ? (
          <AgentVoiceSessionDialog
            open={sessionOpen}
            onOpenChange={setSessionOpen}
            agentId={agent_id}
            agentName={form.agent_name}
            promptArgs={sessionConfig.promptArgs}
            userDefined={sessionConfig.userDefined}
          />
        ) : (
          <AgentChatSessionDialog
            open={sessionOpen}
            onOpenChange={setSessionOpen}
            agentId={agent_id}
            agentName={form.agent_name}
            agentSpeaksFirst={form.agent_speaks_first}
            promptArgs={sessionConfig.promptArgs}
            userDefined={sessionConfig.userDefined}
          />
        ))}
    </div>
  );
}
