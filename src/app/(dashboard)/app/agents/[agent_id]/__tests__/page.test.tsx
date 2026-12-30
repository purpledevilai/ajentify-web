import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type {
  ApiAgent,
  ApiDefaultTool,
  ApiFilesystem,
  ApiIntegration,
  ApiIntegrationType,
  ApiLLMModel,
  ApiMcpConnection,
  ApiPhoneNumber,
  ApiSchedule,
  ApiTool,
} from "@/types/api";

// --- next/navigation -------------------------------------------------------
const router = { push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() };
vi.mock("next/navigation", () => ({
  useRouter: () => router,
  useParams: () => ({ agent_id: "a_support" }),
  useSearchParams: () => new URLSearchParams(window.location.search),
}));

// --- Aj page hooks ----------------------------------------------------------
// Only the two hooks are replaced (they need an AjentifyProvider); they hand
// the test what the page registers. `applyEdits`, `EDITS_SCHEMA` and
// `TextEditError` are the real exports of the installed @ajentify/chat.
type PageData = {
  data: Record<string, unknown>;
  actions: Record<string, { description: string; argsSchema?: Record<string, unknown> }>;
};
type ActionHandler = (key: string, args: Record<string, unknown>) => Promise<unknown>;
const page: { getData: (() => PageData) | null; doAction: ActionHandler | null } = {
  getData: null,
  doAction: null,
};
vi.mock("@ajentify/chat", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@ajentify/chat")>();
  return {
    ...actual,
    useGetPageData: (getter: () => PageData) => {
      page.getData = getter;
    },
    useDoPageAction: (handler: ActionHandler) => {
      page.doAction = handler;
    },
  };
});

// Sections with their own data loading; none of them is under test here.
vi.mock("@/components/blocks/agent-filesystems-section", () => ({
  AgentFilesystemsSection: () => null,
}));
// The Schedules section is null too, except in the one test that switches the
// real one on to check that it and the page share a single list request.
const schedulesSection = vi.hoisted(() => ({ real: false }));
vi.mock("@/components/blocks/agent-schedules-section", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/components/blocks/agent-schedules-section")>();
  return {
    AgentSchedulesSection: (props: import("@/components/blocks/agent-schedules-section").AgentSchedulesSectionProps) =>
      schedulesSection.real ? <actual.AgentSchedulesSection {...props} /> : null,
  };
});
// jsdom has no matchMedia; the real section's schedule dialog uses it for layout.
vi.mock("@/lib/hooks/use-media-query", () => ({ useIsMobile: () => false }));
vi.mock("@/components/blocks/agent-phone-number-section", () => ({
  AgentPhoneNumberSection: () => null,
}));
vi.mock("@/components/blocks/add-tool-dialog", () => ({ AddToolDialog: () => null }));
// The session dialogs are stand-ins that show what they were opened with:
// which kind the start dialog was asked for, and how the one test dialog (a
// chat that can take a voice call) was opened after it: in text, or in a call.
vi.mock("@/components/blocks/start-session-dialog", () => ({
  StartSessionDialog: (props: {
    open: boolean;
    kind: string;
    onStart: (config: { promptArgs: Record<string, string>; userDefined: Record<string, unknown> }) => void;
  }) =>
    props.open ? (
      <div data-testid="start-session-dialog" data-kind={props.kind}>
        <button type="button" onClick={() => props.onStart({ promptArgs: {}, userDefined: {} })}>
          Start session
        </button>
      </div>
    ) : null,
}));
vi.mock("@/components/blocks/agent-chat-session-dialog", () => ({
  AgentChatSessionDialog: (props: {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    agentId: string;
    agentSpeaksFirst: boolean;
    promptArgs: Record<string, string>;
    userDefined: Record<string, unknown>;
    startInCall?: boolean;
  }) =>
    props.open ? (
      <div
        data-testid="chat-session-dialog"
        data-agent-id={props.agentId}
        data-start-in-call={String(props.startInCall ?? false)}
        data-agent-speaks-first={String(props.agentSpeaksFirst)}
        data-session={JSON.stringify({ promptArgs: props.promptArgs, userDefined: props.userDefined })}
      >
        <button type="button" onClick={() => props.onOpenChange(false)}>
          Close session
        </button>
      </div>
    ) : null,
}));
// Only the picker is replaced (by a stand-in that shows its value):
// `REALTIME_VOICES`, the list it offers and `set_realtime_voice` accepts, is
// the real one.
vi.mock("@/components/blocks/realtime-voice-selector", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/components/blocks/realtime-voice-selector")>();
  return {
    ...actual,
    RealtimeVoiceSelector: (props: { value: string | null; onChange: (v: string | null) => void }) => (
      <button
        type="button"
        data-testid="voice-picker"
        data-value={props.value ?? ""}
        onClick={() => props.onChange("marin")}
      >
        Pick Marin
      </button>
    ),
  };
});

// --- API (the real stores sit on top of this) --------------------------------
const listAgents = vi.fn();
const updateAgent = vi.fn();
vi.mock("@/lib/api/agents", () => ({
  agentsApi: {
    list: (...a: unknown[]) => listAgents(...a),
    update: (...a: unknown[]) => updateAgent(...a),
  },
}));
const listTools = vi.fn();
const listDefaultTools = vi.fn();
vi.mock("@/lib/api/tools", () => ({
  toolsApi: {
    list: (...a: unknown[]) => listTools(...a),
    listDefault: (...a: unknown[]) => listDefaultTools(...a),
  },
}));
vi.mock("@/lib/api/parameter-definitions", () => ({
  pdApi: { list: async () => ({ parameter_definitions: [] }) },
}));
const listModels = vi.fn();
vi.mock("@/lib/api/models", () => ({
  modelsApi: { list: (...a: unknown[]) => listModels(...a) },
}));
const listMcpConnections = vi.fn();
vi.mock("@/lib/api/mcp-connections", () => ({
  mcpConnectionsApi: { list: (...a: unknown[]) => listMcpConnections(...a) },
}));
const listIntegrations = vi.fn();
const listIntegrationTypes = vi.fn();
vi.mock("@/lib/api/integrations", () => ({
  integrationsApi: {
    list: (...a: unknown[]) => listIntegrations(...a),
    listTypes: (...a: unknown[]) => listIntegrationTypes(...a),
  },
}));
const listPhoneNumbers = vi.fn();
const updatePhoneNumber = vi.fn();
vi.mock("@/lib/api/phone-numbers", () => ({
  phoneNumbersApi: {
    listByOrg: (...a: unknown[]) => listPhoneNumbers(...a),
    update: (...a: unknown[]) => updatePhoneNumber(...a),
  },
}));
vi.mock("@/lib/api/filesystems", () => ({
  filesystemsApi: { list: async () => ({ filesystems: [] }) },
}));
// The real schedules store and its actions sit on this.
const listSchedules = vi.fn();
const createSchedule = vi.fn();
const updateSchedule = vi.fn();
const deleteSchedule = vi.fn();
vi.mock("@/lib/api/schedules", () => ({
  schedulesApi: {
    list: (...a: unknown[]) => listSchedules(...a),
    create: (...a: unknown[]) => createSchedule(...a),
    update: (...a: unknown[]) => updateSchedule(...a),
    delete: (...a: unknown[]) => deleteSchedule(...a),
  },
}));

import { EDITS_SCHEMA } from "@ajentify/chat";
import AgentBuilderPage from "../page";
import { useAgentBuilderStore } from "@/lib/stores/agent-builder-store";
import { useAgentsStore } from "@/lib/stores/agents-store";
import { useDefaultToolsStore } from "@/lib/stores/default-tools-store";
import { useFilesystemsStore } from "@/lib/stores/filesystems-store";
import {
  useIntegrationsStore,
  useIntegrationTypesStore,
} from "@/lib/stores/integrations-store";
import { useMcpConnectionsStore } from "@/lib/stores/mcp-connections-store";
import { useModelDefaultsStore, useModelsStore } from "@/lib/stores/models-store";
import { useOrgStore } from "@/lib/stores/org-store";
import { phoneNumbersActions, usePhoneNumbersStore } from "@/lib/stores/phone-numbers-store";
import { useSchedulesStore } from "@/lib/stores/schedules-store";
import { useToolsStore } from "@/lib/stores/tools-store";
import { REALTIME_VOICES } from "@/components/blocks/realtime-voice-selector";
import { buildIntegrationSnippet } from "@/lib/integrations/snippet";

const PROMPT = [
  "You are a support bot for Acme.",
  "",
  "Tone: formal. Never use emoji.",
  "",
  "If you do not know, say so.",
].join("\n");

const SUPPORT: ApiAgent = {
  agent_id: "a_support",
  agent_name: "Support bot",
  agent_description: "",
  prompt: PROMPT,
  org_id: "o1",
  is_public: false,
  tools: [],
  mcp_connections: [],
  initialize_tool_id: null,
  created_at: 1,
  updated_at: 1,
};

const draftPrompt = () => useAgentBuilderStore.getState().form?.prompt;
/** Values of every textarea on screen; the System prompt is one of them. */
const textareaValues = () =>
  [...document.querySelectorAll("textarea")].map((el) => el.value);

async function renderPage() {
  render(<AgentBuilderPage />);
  await screen.findByRole("textbox", { name: "Agent name" });
}

/** Opens a section as a person does, by its tab. The name is the start of
 *  the tab's label: a tab that holds a list shows its count after it. */
function openTab(label: string) {
  fireEvent.click(screen.getByRole("tab", { name: new RegExp(`^${label}`) }));
}

/** Calls the handler the page has registered right now, as Aj's
 *  `do_page_action(action_key, arguments)` would. */
function doPageAction(key: string, args: Record<string, unknown>) {
  if (!page.doAction) throw new Error("page registered no action handler");
  return page.doAction(key, args);
}

beforeEach(() => {
  // jsdom has no ResizeObserver; the prompt's collapse toggle observes one.
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  page.getData = null;
  page.doAction = null;
  // The open tab is kept in `?tab=`; start every test on the first one.
  window.history.replaceState(null, "", "/app/agents/a_support");
  listAgents.mockReset();
  updateAgent.mockReset();
  listTools.mockReset();
  listDefaultTools.mockReset();
  listSchedules.mockReset();
  createSchedule.mockReset();
  updateSchedule.mockReset();
  deleteSchedule.mockReset();
  listModels.mockReset();
  listMcpConnections.mockReset();
  listIntegrations.mockReset();
  listIntegrationTypes.mockReset();
  listPhoneNumbers.mockReset();
  updatePhoneNumber.mockReset();
  schedulesSection.real = false;
  useAgentsStore.getState().reset();
  useToolsStore.getState().reset();
  useDefaultToolsStore.getState().reset();
  useAgentBuilderStore.getState().reset();
  useSchedulesStore.getState().reset();
  useModelsStore.getState().reset();
  useModelDefaultsStore.setState({ defaults: null });
  useMcpConnectionsStore.getState().reset();
  useIntegrationsStore.getState().reset();
  useIntegrationTypesStore.getState().reset();
  usePhoneNumbersStore.getState().reset();
  useFilesystemsStore.getState().reset();
  useOrgStore.setState({ activeOrgId: "o1" });
  listAgents.mockResolvedValue({ agents: [SUPPORT] });
  listTools.mockResolvedValue({ tools: [] });
  listDefaultTools.mockResolvedValue({ tools: [] });
  listSchedules.mockResolvedValue({ schedules: [] });
  listModels.mockResolvedValue({ models: [] });
  listMcpConnections.mockResolvedValue({ mcp_connections: [] });
  listIntegrations.mockResolvedValue({ integrations: [] });
  listIntegrationTypes.mockResolvedValue({ types: [] });
  listPhoneNumbers.mockResolvedValue({ phone_numbers: [] });
});

describe("/app/agents/[id] — an attached tool id the dashboard cannot resolve", () => {
  const builtIn = (tool_id: string, category: string): ApiDefaultTool => ({
    tool_id,
    name: tool_id,
    description: `Does ${tool_id}.`,
    parameters: { type: "object", properties: {} },
    category,
  });
  // An agent saved while the Events and Memory built-in tools still existed.
  const WITH_REMOVED_TOOLS: ApiAgent = {
    ...SUPPORT,
    tools: ["get_time", "pass_event", "open_memory_window"],
  };
  const draftTools = () => useAgentBuilderStore.getState().form?.tools;

  it("opens the agent and shows the id as an unknown placeholder", async () => {
    listAgents.mockResolvedValue({ agents: [WITH_REMOVED_TOOLS] });
    listDefaultTools.mockResolvedValue({ tools: [builtIn("get_time", "Utility")] });

    await renderPage();

    expect(await screen.findByText("get_time")).toBeInTheDocument();
    expect(screen.getByText("unknown (pass_eve…)")).toBeInTheDocument();
    expect(screen.getByText("unknown (open_mem…)")).toBeInTheDocument();
    expect(screen.getAllByText("Built-in")).toHaveLength(1);

    // Nothing is dropped behind the user's back.
    expect(draftTools()).toEqual(["get_time", "pass_event", "open_memory_window"]);
    expect(useAgentBuilderStore.getState().isDirty()).toBe(false);

    // Aj is told the same thing through get_page_state.
    expect(page.getData!().data.attached_tools).toEqual([
      { tool_id: "get_time", name: "get_time", source: "default", description: "Does get_time." },
      { tool_id: "pass_event", name: null, source: "unknown" },
      { tool_id: "open_memory_window", name: null, source: "unknown" },
    ]);
  });

  it("lets the user detach the unknown tool", async () => {
    listAgents.mockResolvedValue({ agents: [WITH_REMOVED_TOOLS] });
    listDefaultTools.mockResolvedValue({ tools: [builtIn("get_time", "Utility")] });
    await renderPage();
    await screen.findByText("unknown (pass_eve…)");
    openTab("Tools");

    // One "Remove tool" button per attached tool, in the order of the list.
    fireEvent.click(screen.getAllByRole("button", { name: "Remove tool" })[1]);

    expect(draftTools()).toEqual(["get_time", "open_memory_window"]);
    await waitFor(() => expect(screen.queryByText("unknown (pass_eve…)")).not.toBeInTheDocument());
    expect(screen.getByText("unknown (open_mem…)")).toBeInTheDocument();

    expect(await doPageAction("remove_tool", { tool_id: "open_memory_window" })).toEqual({ ok: true });
    expect(draftTools()).toEqual(["get_time"]);
  });

  it("shows the tool as a normal built-in for as long as the API still returns it", async () => {
    listAgents.mockResolvedValue({ agents: [WITH_REMOVED_TOOLS] });
    listDefaultTools.mockResolvedValue({
      tools: [
        builtIn("get_time", "Utility"),
        builtIn("pass_event", "Events"),
        builtIn("open_memory_window", "Memory"),
      ],
    });

    await renderPage();

    expect(await screen.findByText("pass_event")).toBeInTheDocument();
    expect(screen.getByText("open_memory_window")).toBeInTheDocument();
    expect(screen.getAllByText("Built-in")).toHaveLength(3);
    expect(screen.queryByText(/^unknown \(/)).not.toBeInTheDocument();
  });
});

describe("/app/agents/[id] — the tools Aj can attach", () => {
  // A catalogue the size of production's when Aj ran out of context on this
  // page: about 120 attachable tools with descriptions of some 500 characters,
  // which made about 72 KB of every read while they were in the page data.
  const CATEGORIES = ["Gmail", "Outlook", "Google Calendar", "Google Sheets", "Filesystem", "Agents"];
  const longDescription = (tool_id: string) =>
    `CATALOGUE:${tool_id}. ` +
    "Sends, reads or changes one record in the connected account. Requires the integration_id of the account in the agent's prompt, and the access chosen when the account was connected limits what it may do. ".repeat(
      2,
    ) +
    "Returns the record as JSON, or an error that says what was wrong with the request.";
  const BUILT_IN: ApiDefaultTool[] = Array.from({ length: 110 }, (_, i) => {
    const tool_id = `built_in_tool_${i}`;
    return {
      tool_id,
      name: tool_id,
      description: longDescription(tool_id),
      parameters: {
        type: "object",
        properties: { integration_id: { type: "string" }, query: { type: "string" } },
      },
      category: CATEGORIES[i % CATEGORIES.length],
    };
  });
  const CUSTOM: ApiTool[] = Array.from({ length: 10 }, (_, i) => ({
    tool_id: `c0ffee00-0000-4000-8000-00000000000${i}`,
    org_id: "o1",
    name: `custom_tool_${i}`,
    description: longDescription(`custom_tool_${i}`),
    pd_id: null,
    code: "def run():\n    return {}\n",
    pass_context: false,
    is_async: false,
    is_client_side_tool: false,
    created_at: 1,
    updated_at: 1,
  }));
  const ATTACHED = [
    "built_in_tool_0",
    "built_in_tool_1",
    "built_in_tool_2",
    "built_in_tool_3",
    CUSTOM[0].tool_id,
  ];
  const WITH_TOOLS: ApiAgent = { ...SUPPORT, tools: ATTACHED };
  const draftTools = () => useAgentBuilderStore.getState().form?.tools;

  async function renderWithCatalogue(agent: ApiAgent = WITH_TOOLS) {
    listAgents.mockResolvedValue({ agents: [agent] });
    listTools.mockResolvedValue({ tools: CUSTOM });
    listDefaultTools.mockResolvedValue({ tools: BUILT_IN });
    await renderPage();
    await waitFor(() => {
      expect(useToolsStore.getState().loaded).toBe(true);
      expect(useDefaultToolsStore.getState().loaded).toBe(true);
    });
  }

  it("keeps the catalogue of attachable tools out of the page data, whatever its size", async () => {
    await renderWithCatalogue();
    // What the page has loaded would add this much to the page data.
    const catalogue = [...BUILT_IN, ...CUSTOM].map((t) => ({
      tool_id: t.tool_id,
      name: t.name,
      source: "default",
      description: t.description,
    }));
    expect(catalogue).toHaveLength(120);
    expect(JSON.stringify(catalogue).length).toBeGreaterThan(70_000);

    const result = page.getData!();
    expect(result.data).not.toHaveProperty("available_tools");
    expect((result.data.attached_tools as Array<{ tool_id: string }>).map((t) => t.tool_id)).toEqual(
      ATTACHED,
    );

    // What Aj receives is this as JSON. Under any field name, a tool that is
    // not attached must not be in it: its description appears nowhere.
    const sent = JSON.stringify(result);
    const described = [...sent.matchAll(/CATALOGUE:([a-z0-9_]+)\./g)].map((m) => m[1]);
    expect(described).toEqual([
      "built_in_tool_0",
      "built_in_tool_1",
      "built_in_tool_2",
      "built_in_tool_3",
      "custom_tool_0",
    ]);
    expect(sent).not.toContain("built_in_tool_4");
    expect(sent).not.toContain(CUSTOM[1].tool_id);

    // An agent with a short prompt and five tools: about 6,800 characters of
    // data and 21,600 with the actions. With `available_tools` it was 89,900.
    // (5,200 and 16,600 before the MCP connection, realtime voice and
    // integration actions: they are 3,400 of the difference, the realtime
    // voices and the longer note most of the rest.) With two models per
    // agent (set_voice_model_id, `default_models`, the note): 7,068 and 22,795.
    // With the sections as tabs (`visible_tab`, show_tab, the note), measured
    // 2026-12-30: 7,284 and 23,728.
    expect(JSON.stringify(result.data).length).toBeLessThan(8_000);
    expect(sent.length).toBeLessThan(24_000);
  });

  it("tells Aj where tool ids come from instead", async () => {
    await renderWithCatalogue();

    const { data, actions } = page.getData!();
    for (const text of [actions.set_tools.description, actions.add_tool.description, String(data.note)]) {
      expect(text).toContain("list_default_tools");
      expect(text).toContain("list_tools");
      expect(text).toContain("attached_tools");
      expect(text).not.toContain("available_tools");
    }
    expect(JSON.stringify(page.getData!())).not.toContain("available_tools");
  });

  it("attaches a built-in tool and a custom tool by id, as before", async () => {
    await renderWithCatalogue();

    expect(await doPageAction("add_tool", { tool_id: "built_in_tool_57" })).toEqual({ ok: true });
    await waitFor(() => expect(draftTools()).toEqual([...ATTACHED, "built_in_tool_57"]));
    expect(await doPageAction("add_tool", { tool_id: CUSTOM[7].tool_id })).toEqual({ ok: true });
    await waitFor(() =>
      expect(draftTools()).toEqual([...ATTACHED, "built_in_tool_57", CUSTOM[7].tool_id]),
    );
    // Attaching what is attached already is still a no-op.
    expect(await doPageAction("add_tool", { tool_id: "built_in_tool_57" })).toEqual({ ok: true });
    expect(draftTools()).toEqual([...ATTACHED, "built_in_tool_57", CUSTOM[7].tool_id]);

    expect(
      await doPageAction("set_tools", { tool_ids: ["built_in_tool_9", CUSTOM[2].tool_id] }),
    ).toEqual({ ok: true });
    expect(draftTools()).toEqual(["built_in_tool_9", CUSTOM[2].tool_id]);
    expect(await doPageAction("set_tools", { tool_ids: [] })).toEqual({ ok: true });
    expect(draftTools()).toEqual([]);
  });

  it("builds on the previous tool or filesystem action when several arrive before a re-render", async () => {
    const FS_ID = "4a926872-2bef-426e-b2f7-721610a761df";
    useFilesystemsStore.setState({
      data: [
        {
          filesystem_id: FS_ID,
          org_id: "o1",
          name: "Company brain",
          description: "Policies and FAQs",
          created_at: 1,
          updated_at: 1,
        },
      ],
      loaded: true,
    });
    await renderWithCatalogue();

    // Same handler for every call, as when Aj makes them in one turn: none
    // may start from the draft an earlier one was rendered with.
    const handler = page.doAction!;
    await handler("add_tool", { tool_id: "built_in_tool_57" });
    await handler("add_tool", { tool_id: "built_in_tool_58" });
    await handler("remove_tool", { tool_id: "built_in_tool_0" });
    const kept = [...ATTACHED.slice(1), "built_in_tool_57", "built_in_tool_58"];
    expect(draftTools()).toEqual(kept);

    await handler("edit_prompt", {
      edits: [{ operation: "replace", target: "Tone: formal.", content: "Tone: friendly." }],
    });
    await handler("attach_filesystem", { filesystem_id: FS_ID });
    expect(draftPrompt()).toContain("Tone: friendly.");
    expect(draftPrompt()).toContain(`/${FS_ID}`);
    // The Filesystem tools (every sixth of the catalogue) join what was there.
    expect(draftTools()!.slice(0, kept.length)).toEqual(kept);
    expect(draftTools()).toContain("built_in_tool_10");

    await handler("edit_prompt", {
      edits: [{ operation: "replace", target: "Tone: friendly.", content: "Tone: playful." }],
    });
    await handler("detach_filesystem", { filesystem_id: FS_ID });
    expect(draftPrompt()).toBe(PROMPT.replace("Tone: formal.", "Tone: playful."));

    // set_tools checks new ids against what is attached now, not at render.
    await handler("set_tools", { tool_ids: [] });
    expect(await handler("set_tools", { tool_ids: ["pass_event"] })).toMatchObject({ ok: false });
    expect(draftTools()).toEqual([]);
  });

  it("refuses add_tool with an id that is not a tool, and says where ids come from", async () => {
    await renderWithCatalogue();

    const result = (await doPageAction("add_tool", { tool_id: "send_gmail_message" })) as {
      ok: boolean;
      error: string;
    };

    expect(result).toEqual({
      ok: false,
      error:
        'No tool has the tool_id "send_gmail_message". Nothing was changed. Valid tool ids come from list_default_tools (built-in tools, by category) and list_tools (the organization\'s custom tools); `attached_tools` on this page shows what is attached now.',
    });
    expect(draftTools()).toEqual(ATTACHED);
    expect(useAgentBuilderStore.getState().isDirty()).toBe(false);
  });

  it("says which id to use when given a custom tool's name", async () => {
    await renderWithCatalogue();

    const result = (await doPageAction("add_tool", { tool_id: "custom_tool_3" })) as {
      ok: boolean;
      error: string;
    };

    expect(result.ok).toBe(false);
    expect(result.error).toContain('No tool has the tool_id "custom_tool_3"');
    expect(result.error).toContain(
      `"custom_tool_3" is the name of a custom tool; its tool_id is "${CUSTOM[3].tool_id}".`,
    );
    expect(draftTools()).toEqual(ATTACHED);
  });

  it("refuses set_tools as a whole when one id is not a tool", async () => {
    await renderWithCatalogue();

    const result = (await doPageAction("set_tools", {
      tool_ids: ["built_in_tool_0", "web_serach", "built_in_tool_9", "get_weather"],
    })) as { ok: boolean; error: string };

    expect(result.ok).toBe(false);
    expect(result.error).toContain('No tool has these tool_ids: "web_serach", "get_weather".');
    expect(result.error).toContain("Nothing was changed.");
    expect(result.error).toContain("list_default_tools");
    expect(result.error).toContain("list_tools");
    expect(result.error).not.toContain("built_in_tool_9");
    expect(draftTools()).toEqual(ATTACHED);
    expect(useAgentBuilderStore.getState().isDirty()).toBe(false);
  });

  it("lets an id that is attached already stay, even one the dashboard cannot resolve", async () => {
    // `pass_event` was a built-in tool once; the agent still carries the id.
    await renderWithCatalogue({ ...SUPPORT, tools: ["built_in_tool_0", "pass_event"] });

    expect(
      await doPageAction("set_tools", { tool_ids: ["pass_event", "built_in_tool_0", "built_in_tool_5"] }),
    ).toEqual({ ok: true });
    await waitFor(() => expect(draftTools()).toEqual(["pass_event", "built_in_tool_0", "built_in_tool_5"]));
    expect(await doPageAction("add_tool", { tool_id: "pass_event" })).toEqual({ ok: true });
    expect(draftTools()).toEqual(["pass_event", "built_in_tool_0", "built_in_tool_5"]);

    // Once detached it is an unknown id like any other.
    expect(await doPageAction("remove_tool", { tool_id: "pass_event" })).toEqual({ ok: true });
    await waitFor(() => expect(draftTools()).toEqual(["built_in_tool_0", "built_in_tool_5"]));
    expect(await doPageAction("add_tool", { tool_id: "pass_event" })).toMatchObject({ ok: false });
    expect(draftTools()).toEqual(["built_in_tool_0", "built_in_tool_5"]);
  });

  it("does not call an id unknown when the list it would be in failed to load", async () => {
    await renderWithCatalogue();
    // The custom tools are gone from the dashboard's cache and cannot be
    // fetched again (the agent builder itself does not open without them).
    act(() => useToolsStore.getState().reset());
    listTools.mockRejectedValue(new Error("Network down"));

    // An id found in the list that did load is attached as usual.
    expect(await doPageAction("add_tool", { tool_id: "built_in_tool_57" })).toEqual({ ok: true });
    await waitFor(() => expect(draftTools()).toEqual([...ATTACHED, "built_in_tool_57"]));

    const result = (await doPageAction("add_tool", { tool_id: CUSTOM[7].tool_id })) as {
      ok: boolean;
      error: string;
    };
    expect(result.ok).toBe(false);
    expect(result.error).toBe(
      `The list of the organization's custom tools could not be loaded (Network down), so "${CUSTOM[7].tool_id}" cannot be checked. Nothing was changed; try again.`,
    );
    expect(result.error).not.toContain("No tool has");
    expect(draftTools()).toEqual([...ATTACHED, "built_in_tool_57"]);

    // The check loads the list again, so the retry works once the API does.
    listTools.mockResolvedValue({ tools: CUSTOM });
    expect(await doPageAction("add_tool", { tool_id: CUSTOM[7].tool_id })).toEqual({ ok: true });
  });
});

describe("/app/agents/[id] — Aj's edit_prompt page action", () => {
  it("tells Aj the edits shape through get_page_actions", async () => {
    await renderPage();

    const { actions } = page.getData!();
    expect(actions.edit_prompt.argsSchema).toEqual({
      type: "object",
      additionalProperties: false,
      required: ["edits"],
      properties: { edits: EDITS_SCHEMA },
    });
    // What Aj actually receives is this object as JSON.
    const sent = JSON.parse(JSON.stringify(actions.edit_prompt.argsSchema));
    expect(sent.properties.edits.items.properties.operation.enum).toEqual([
      "replace",
      "insert_before",
      "insert_after",
      "delete",
    ]);
    expect(Object.keys(sent.properties.edits.items.properties)).toEqual([
      "operation",
      "target",
      "anchor",
      "content",
    ]);
  });

  it("applies the edits to the draft prompt and leaves saving to the user", async () => {
    await renderPage();

    const result = await doPageAction("edit_prompt", {
      edits: [
        { operation: "replace", target: "Tone: formal.", content: "Tone: friendly." },
        { operation: "delete", target: " Never use emoji." },
        {
          operation: "insert_after",
          anchor: "If you do not know, say so.",
          content: "\nOffer to open a ticket.",
        },
      ],
    });

    expect(result).toEqual({
      ok: true,
      summary: { replaced: 1, inserted_before: 0, inserted_after: 1, deleted: 1 },
    });
    const expected = [
      "You are a support bot for Acme.",
      "",
      "Tone: friendly.",
      "",
      "If you do not know, say so.",
      "Offer to open a ticket.",
    ].join("\n");
    expect(draftPrompt()).toBe(expected);
    await waitFor(() => expect(textareaValues()).toContain(expected));
    expect(useAgentBuilderStore.getState().isDirty()).toBe(true);
    expect(page.getData!().data.is_dirty).toBe(true);
  });

  it("changes nothing when one edit fails, and says which one", async () => {
    await renderPage();

    const result = await doPageAction("edit_prompt", {
      edits: [
        { operation: "replace", target: "Tone: formal.", content: "Tone: friendly." },
        { operation: "delete", target: "this text is not in the prompt" },
      ],
    });

    expect(result).toMatchObject({
      ok: false,
      code: "target_not_found",
      details: { edit_index: 1, match_count: 0 },
    });
    expect((result as { error: string }).error).toContain("edit 1");
    expect(draftPrompt()).toBe(PROMPT);
    expect(useAgentBuilderStore.getState().isDirty()).toBe(false);
  });

  it("reports an ambiguous target with the surrounding text of each match", async () => {
    await renderPage();

    // The prompt has exactly two blank lines.
    const ambiguous = (await doPageAction("edit_prompt", {
      edits: [{ operation: "delete", target: "\n\n" }],
    })) as { ok: boolean; code: string; details: { match_count: number; contexts: string[] } };
    expect(ambiguous.ok).toBe(false);
    expect(ambiguous.code).toBe("ambiguous_target");
    expect(ambiguous.details.match_count).toBe(2);
    expect(ambiguous.details.contexts).toHaveLength(2);
    expect(draftPrompt()).toBe(PROMPT);
  });

  it("rejects a call with no edits", async () => {
    await renderPage();

    expect(await doPageAction("edit_prompt", {})).toMatchObject({
      ok: false,
      code: "empty_edits",
    });
    expect(await doPageAction("edit_prompt", { edits: [] })).toMatchObject({
      ok: false,
      code: "empty_edits",
    });
    expect(draftPrompt()).toBe(PROMPT);
  });

  it("builds on the previous edit when two arrive before a re-render", async () => {
    await renderPage();

    // Same handler for both calls: the second must not start from the
    // prompt the first one was rendered with.
    const handler = page.doAction!;
    await handler("edit_prompt", {
      edits: [{ operation: "replace", target: "Tone: formal.", content: "Tone: friendly." }],
    });
    const second = await handler("edit_prompt", {
      edits: [{ operation: "replace", target: "Tone: friendly.", content: "Tone: playful." }],
    });

    expect(second).toMatchObject({ ok: true });
    expect(draftPrompt()).toBe(PROMPT.replace("Tone: formal.", "Tone: playful."));
  });

  it("still replaces the whole prompt with set_prompt", async () => {
    await renderPage();

    expect(await doPageAction("set_prompt", { value: "Brand new prompt." })).toEqual({ ok: true });
    expect(draftPrompt()).toBe("Brand new prompt.");
  });
});

describe("/app/agents/[id] — Aj's save page action", () => {
  it("saves the draft and reports which fields were saved", async () => {
    updateAgent.mockImplementation(async (_id: string, patch: Partial<ApiAgent>) => ({
      ...SUPPORT,
      ...patch,
    }));
    await renderPage();

    // Same handler for both calls, as when Aj edits and saves in one turn.
    const handler = page.doAction!;
    await handler("set_name", { value: "Helpdesk bot" });
    await handler("edit_prompt", {
      edits: [{ operation: "replace", target: "Tone: formal.", content: "Tone: friendly." }],
    });
    const result = await handler("save", {});

    expect(result).toEqual({
      ok: true,
      saved: true,
      saved_fields: ["agent_name", "prompt"],
    });
    expect(updateAgent).toHaveBeenCalledTimes(1);
    expect(updateAgent).toHaveBeenCalledWith("a_support", {
      agent_name: "Helpdesk bot",
      prompt: PROMPT.replace("Tone: formal.", "Tone: friendly."),
    });
    expect(useAgentBuilderStore.getState().isDirty()).toBe(false);
    await waitFor(() => expect(page.getData!().data.is_dirty).toBe(false));
  });

  it("does nothing when there is nothing to save", async () => {
    await renderPage();

    expect(await doPageAction("save", {})).toMatchObject({ ok: true, saved: false });
    expect(updateAgent).not.toHaveBeenCalled();
  });

  it("reports a failed save and keeps the draft", async () => {
    updateAgent.mockRejectedValue(new Error("boom"));
    await renderPage();

    await doPageAction("set_name", { value: "Helpdesk bot" });
    const result = await doPageAction("save", {});

    expect(result).toMatchObject({ ok: false });
    expect((result as { error: string }).error).toBeTruthy();
    expect(useAgentBuilderStore.getState().form?.agent_name).toBe("Helpdesk bot");
    expect(useAgentBuilderStore.getState().isDirty()).toBe(true);
  });

  it("offers save and tells Aj the edits are a draft until then", async () => {
    await renderPage();

    const { data, actions } = page.getData!();
    expect(actions.save).toBeDefined();
    expect(actions).not.toHaveProperty("delete");
    expect(String(data.note)).toContain("call save to store it");
  });
});

describe("/app/agents/[id] — Aj's schedule page actions", () => {
  function schedule(over: Partial<ApiSchedule> = {}): ApiSchedule {
    return {
      schedule_id: "s_digest",
      org_id: "o1",
      agent_id: "a_support",
      name: null,
      schedule_expression: "cron(0 9 * * ? *)",
      timezone: "Australia/Melbourne",
      enabled: true,
      prompt_args: null,
      message: "Prepare today's digest.",
      created_by: "u_keanu",
      client_id: "c_digest",
      created_at: 1,
      updated_at: 1,
      run_count: 0,
      last_run_at: null,
      last_context_id: null,
      last_status: null,
      last_error: null,
      ...over,
    };
  }
  /** `schedule()` as the page shows it to Aj. */
  const DIGEST_FOR_AJ = {
    schedule_id: "s_digest",
    name: null,
    schedule_expression: "cron(0 9 * * ? *)",
    description: "Daily at 09:00 (Australia/Melbourne)",
    timezone: "Australia/Melbourne",
    enabled: true,
    message: "Prepare today's digest.",
    prompt_args: null,
    run_count: 0,
    last_run_at: null,
    last_status: null,
    last_error: null,
    last_context_id: null,
  };
  /** The browser timezone these tests run in: never UTC (the API's own
   *  default), so a body that carries it can only have got it from the page. */
  const BROWSER_TZ = "Pacific/Auckland";

  type ForAj = typeof DIGEST_FOR_AJ;
  const schedulesForAj = () => page.getData!().data.schedules as ForAj[];
  const storedSchedules = () => useSchedulesStore.getState().byAgent.a_support?.data ?? [];
  /** The server's answer to a create: the body it was sent, as a new row. */
  const serverCreates = (schedule_id: string) =>
    createSchedule.mockImplementation(async (body: Partial<ApiSchedule>) =>
      schedule({ message: null, ...body, schedule_id }),
    );
  /** The server's answer to an update: the stored row with the patch applied. */
  const serverUpdates = () =>
    updateSchedule.mockImplementation(async (id: string, patch: Partial<ApiSchedule>) => ({
      ...storedSchedules().find((s) => s.schedule_id === id)!,
      ...patch,
    }));
  async function renderWithSchedules(rows: ApiSchedule[]) {
    listSchedules.mockResolvedValue({ schedules: rows });
    await renderPage();
    await waitFor(() => expect(page.getData!().data.schedules_loading).toBe(false));
  }

  beforeEach(() => {
    const real = Intl.DateTimeFormat.prototype.resolvedOptions;
    vi.spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions").mockImplementation(function (
      this: Intl.DateTimeFormat,
    ) {
      return { ...real.call(this), timeZone: BROWSER_TZ };
    });
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("shows Aj this agent's schedules, without the ids it has no use for", async () => {
    await renderWithSchedules([
      schedule(),
      schedule({
        schedule_id: "s_hourly",
        name: "Hourly check",
        schedule_expression: "rate(1 hour)",
        timezone: "UTC",
        enabled: false,
        message: null,
        prompt_args: { ARG_TOPIC: "AI news" },
        run_count: 7,
        last_run_at: 1765000000,
        last_context_id: "ctx_9",
        last_status: "error",
        last_error: "Organization is out of balance",
      }),
    ]);

    const { data } = page.getData!();
    expect(data.schedules).toEqual([
      DIGEST_FOR_AJ,
      {
        schedule_id: "s_hourly",
        name: "Hourly check",
        schedule_expression: "rate(1 hour)",
        description: "Every hour",
        timezone: "UTC",
        enabled: false,
        message: null,
        prompt_args: { ARG_TOPIC: "AI news" },
        run_count: 7,
        last_run_at: 1765000000,
        last_status: "error",
        last_error: "Organization is out of balance",
        last_context_id: "ctx_9",
      },
    ]);
    expect(data.schedules_error).toBeNull();
    expect(data.default_schedule_timezone).toBe(BROWSER_TZ);
    // What Aj receives is this as JSON: nothing of the creator, client or org.
    const sent = JSON.stringify(data.schedules);
    expect(sent).not.toMatch(/created_by|client_id|org_id|u_keanu|c_digest/);
    // The page asked for this agent's schedules itself, once.
    expect(listSchedules).toHaveBeenCalledTimes(1);
    expect(listSchedules).toHaveBeenCalledWith("a_support");
  });

  it("tells Aj while the list is loading, and when it failed to load", async () => {
    let fail!: (e: Error) => void;
    listSchedules.mockReturnValue(
      new Promise((_resolve, reject) => {
        fail = reject;
      }),
    );
    await renderPage();

    await waitFor(() => expect(listSchedules).toHaveBeenCalledTimes(1));
    expect(page.getData!().data).toMatchObject({
      schedules: [],
      schedules_loading: true,
      schedules_error: null,
    });

    fail(new Error("Network down"));
    await waitFor(() => expect(page.getData!().data.schedules_error).toBe("Network down"));
    expect(page.getData!().data).toMatchObject({ schedules: [], schedules_loading: false });

    // An id cannot be checked against a list that never arrived.
    listSchedules.mockRejectedValue(new Error("Network down"));
    const result = (await doPageAction("update_schedule", {
      schedule_id: "s_digest",
      enabled: false,
    })) as { ok: boolean; error: string };
    expect(result.ok).toBe(false);
    expect(result.error).toContain("could not be loaded");
    expect(updateSchedule).not.toHaveBeenCalled();
  });

  it("shares one list request with the Schedules section, which shows what Aj creates", async () => {
    schedulesSection.real = true;
    serverCreates("s_new");
    await renderWithSchedules([schedule()]);

    expect(await screen.findByTestId("schedule-row-s_digest")).toBeInTheDocument();
    expect(listSchedules).toHaveBeenCalledTimes(1);

    await doPageAction("create_schedule", { schedule_expression: "rate(2 hours)" });

    const row = await screen.findByTestId("schedule-row-s_new");
    expect(within(row).getByText("Every 2 hours")).toBeInTheDocument();
    expect(listSchedules).toHaveBeenCalledTimes(1);
  });

  it("teaches Aj the expression syntax and that schedules are not part of the draft", async () => {
    await renderPage();

    const { data, actions } = page.getData!();
    const create = JSON.parse(JSON.stringify(actions.create_schedule.argsSchema));
    expect(create.required).toEqual(["schedule_expression"]);
    expect(create.additionalProperties).toBe(false);
    expect(Object.keys(create.properties)).toEqual([
      "schedule_expression",
      "timezone",
      "message",
      "prompt_args",
      "enabled",
    ]);
    const syntax: string = create.properties.schedule_expression.description;
    for (const taught of [
      "rate(2 hours)",
      "cron(0 9 ? * MON-FRI *)",
      "at(2026-11-05T09:00:00)",
      "six-field EventBridge",
      "in the schedule's `timezone`",
    ]) {
      expect(syntax).toContain(taught);
    }
    expect(create.properties.timezone.description).toContain("default_schedule_timezone");
    expect(create.properties.message.description).toContain("system prompt alone");
    expect(actions.create_schedule.description).toContain("literal text");

    const update = JSON.parse(JSON.stringify(actions.update_schedule.argsSchema));
    expect(update.required).toEqual(["schedule_id"]);
    expect(Object.keys(update.properties)).toEqual([
      "schedule_id",
      "schedule_expression",
      "timezone",
      "message",
      "prompt_args",
      "enabled",
    ]);
    expect(update.properties.schedule_expression.description).toContain("cron(0 9 ? * MON-FRI *)");

    const del = JSON.parse(JSON.stringify(actions.delete_schedule.argsSchema));
    expect(del.required).toEqual(["schedule_id"]);
    expect(actions.delete_schedule.description).toContain("confirmation dialog");
    expect(actions).not.toHaveProperty("run_schedule");

    const note = String(data.note);
    expect(note).toContain("create_schedule and update_schedule take effect immediately");
    expect(note).toContain("need no save");
    expect(note).toContain("call save to store it");
  });

  it("creates a schedule at once, in the browser's timezone when none is given", async () => {
    serverCreates("s_new");
    await renderWithSchedules([schedule()]);

    const result = await doPageAction("create_schedule", {
      schedule_expression: " cron(0 9 ? * MON-FRI *) ",
      message: "Check the support inbox.",
    });

    expect(createSchedule).toHaveBeenCalledTimes(1);
    expect(createSchedule).toHaveBeenCalledWith({
      agent_id: "a_support",
      schedule_expression: "cron(0 9 ? * MON-FRI *)",
      timezone: BROWSER_TZ,
      enabled: true,
      prompt_args: null,
      message: "Check the support inbox.",
    });
    const created = {
      ...DIGEST_FOR_AJ,
      schedule_id: "s_new",
      schedule_expression: "cron(0 9 ? * MON-FRI *)",
      description: "cron(0 9 ? * MON-FRI *)",
      timezone: BROWSER_TZ,
      message: "Check the support inbox.",
    };
    expect(result).toEqual({ ok: true, schedule: created });
    await waitFor(() => expect(schedulesForAj()).toEqual([DIGEST_FOR_AJ, created]));

    // Not a draft change, and nothing for `save` to do.
    expect(page.getData!().data.is_dirty).toBe(false);
    expect(updateAgent).not.toHaveBeenCalled();
  });

  it("passes every argument through, and warns about a prompt argument left without a value", async () => {
    listAgents.mockResolvedValue({
      agents: [{ ...SUPPORT, uses_prompt_args: true, prompt_arg_names: ["ARG_TOPIC", "ARG_TONE"] }],
    });
    serverCreates("s_new");
    await renderWithSchedules([]);

    const result = (await doPageAction("create_schedule", {
      schedule_expression: "at(2026-11-05T09:00:00)",
      timezone: "Europe/Paris",
      prompt_args: { ARG_TOPIC: "AI news" },
      enabled: false,
    })) as { ok: boolean; schedule: ForAj; warning?: string };

    expect(createSchedule).toHaveBeenCalledWith({
      agent_id: "a_support",
      schedule_expression: "at(2026-11-05T09:00:00)",
      timezone: "Europe/Paris",
      enabled: false,
      prompt_args: { ARG_TOPIC: "AI news" },
      message: null,
    });
    expect(result.ok).toBe(true);
    expect(result.schedule).toMatchObject({
      schedule_id: "s_new",
      description: "At 2026-11-05 09:00 (Europe/Paris)",
      enabled: false,
      prompt_args: { ARG_TOPIC: "AI news" },
    });
    expect(result.warning).toContain("ARG_TONE");
    expect(result.warning).not.toContain("ARG_TOPIC");

    // Giving every name a value leaves nothing to warn about.
    serverUpdates();
    const fixed = (await doPageAction("update_schedule", {
      schedule_id: "s_new",
      prompt_args: { ARG_TOPIC: "AI news", ARG_TONE: "dry" },
    })) as { ok: boolean; warning?: string };
    expect(fixed.ok).toBe(true);
    expect(fixed).not.toHaveProperty("warning");
  });

  it("hands a server rejection back to Aj and adds nothing", async () => {
    createSchedule.mockRejectedValue({
      status: 400,
      body: {
        error: "Invalid schedule expression: cron needs 6 fields (minutes hours day-of-month month day-of-week year), got 5",
        code: "invalid_schedule_expression",
      },
    });
    await renderWithSchedules([schedule()]);

    const result = (await doPageAction("create_schedule", {
      schedule_expression: "cron(0 9 * * MON-FRI)",
    })) as { ok: boolean; error: string; code?: string };

    expect(createSchedule).toHaveBeenCalledTimes(1);
    expect(result.ok).toBe(false);
    expect(result.code).toBe("invalid_schedule_expression");
    expect(result.error).toContain("That schedule expression isn't valid.");
    expect(result.error).toContain("cron needs 6 fields");
    expect(result).not.toHaveProperty("schedule");
    expect(schedulesForAj()).toEqual([DIGEST_FOR_AJ]);
    expect(storedSchedules()).toHaveLength(1);

    // The other codes the schedule dialog knows, and an error with no code.
    createSchedule.mockRejectedValue({
      status: 400,
      body: { error: "Unknown timezone Mars/Olympus", code: "invalid_timezone" },
    });
    expect(
      await doPageAction("create_schedule", { schedule_expression: "rate(2 hours)", timezone: "Mars/Olympus" }),
    ).toEqual({
      ok: false,
      code: "invalid_timezone",
      error:
        "That timezone isn't recognised. Use an IANA name such as Australia/Melbourne. Server message: Unknown timezone Mars/Olympus",
    });
    createSchedule.mockRejectedValue({
      status: 400,
      body: {
        error: "Unknown prompt_args for this agent: ARG_X (expected: none)",
        code: "invalid_prompt_args",
      },
    });
    const badArgs = (await doPageAction("create_schedule", {
      schedule_expression: "rate(2 hours)",
      prompt_args: { ARG_X: "1" },
    })) as { ok: boolean; error: string; code?: string };
    expect(badArgs).toMatchObject({ ok: false, code: "invalid_prompt_args" });
    expect(badArgs.error).toContain("The prompt arguments don't match what this agent expects.");
    expect(badArgs.error).toContain("Unknown prompt_args for this agent: ARG_X");
    createSchedule.mockRejectedValue({ status: 403, body: { error: "Agent does not belong to user's orgs" } });
    expect(await doPageAction("create_schedule", { schedule_expression: "rate(2 hours)" })).toEqual({
      ok: false,
      error: "Agent does not belong to user's orgs",
    });
    expect(schedulesForAj()).toEqual([DIGEST_FOR_AJ]);
  });

  it("refuses arguments it cannot use without calling the API", async () => {
    await renderWithSchedules([schedule()]);

    const notAnExpression = (await doPageAction("create_schedule", {
      schedule_expression: "every weekday at 9am",
    })) as { ok: boolean; error: string };
    expect(notAnExpression.ok).toBe(false);
    expect(notAnExpression.error).toContain("rate(2 hours)");

    expect(await doPageAction("create_schedule", {})).toMatchObject({ ok: false });
    const unknownKey = (await doPageAction("create_schedule", {
      schedule_expression: "rate(2 hours)",
      run_now: true,
    })) as { ok: boolean; error: string };
    expect(unknownKey.ok).toBe(false);
    expect(unknownKey.error).toContain("run_now");

    expect(
      await doPageAction("update_schedule", { schedule_id: "s_digest", schedule_expression: "daily" }),
    ).toMatchObject({ ok: false });
    const nothing = (await doPageAction("update_schedule", { schedule_id: "s_digest" })) as {
      ok: boolean;
      error: string;
    };
    expect(nothing.ok).toBe(false);
    expect(nothing.error).toContain("Nothing to change");

    expect(createSchedule).not.toHaveBeenCalled();
    expect(updateSchedule).not.toHaveBeenCalled();
    expect(schedulesForAj()).toEqual([DIGEST_FOR_AJ]);
  });

  it("pauses a schedule with update_schedule, changing only what was passed", async () => {
    serverUpdates();
    await renderWithSchedules([schedule()]);

    const result = await doPageAction("update_schedule", { schedule_id: "s_digest", enabled: false });

    expect(updateSchedule).toHaveBeenCalledTimes(1);
    expect(updateSchedule).toHaveBeenCalledWith("s_digest", { enabled: false });
    expect(result).toEqual({ ok: true, schedule: { ...DIGEST_FOR_AJ, enabled: false } });
    await waitFor(() => expect(schedulesForAj()).toEqual([{ ...DIGEST_FOR_AJ, enabled: false }]));

    // Other fields: a new time, and null to drop the kick-off message.
    const retimed = await doPageAction("update_schedule", {
      schedule_id: "s_digest",
      schedule_expression: "rate(1 day)",
      timezone: "UTC",
      message: null,
      prompt_args: {},
    });
    expect(updateSchedule).toHaveBeenLastCalledWith("s_digest", {
      schedule_expression: "rate(1 day)",
      timezone: "UTC",
      message: null,
      prompt_args: null,
    });
    expect(retimed).toEqual({
      ok: true,
      schedule: {
        ...DIGEST_FOR_AJ,
        enabled: false,
        schedule_expression: "rate(1 day)",
        description: "Every day",
        timezone: "UTC",
        message: null,
      },
    });
    expect(page.getData!().data.is_dirty).toBe(false);
  });

  it("reports a rejected update and leaves the schedule as it was", async () => {
    updateSchedule.mockRejectedValue({
      status: 400,
      body: { error: "Invalid schedule expression: hours: 25 is outside 0-23", code: "invalid_schedule_expression" },
    });
    await renderWithSchedules([schedule()]);

    const result = (await doPageAction("update_schedule", {
      schedule_id: "s_digest",
      schedule_expression: "cron(0 25 * * ? *)",
    })) as { ok: boolean; error: string; code?: string };

    expect(result).toMatchObject({ ok: false, code: "invalid_schedule_expression" });
    expect(result.error).toContain("hours: 25 is outside 0-23");
    expect(schedulesForAj()).toEqual([DIGEST_FOR_AJ]);
  });

  it("refuses to update or delete a schedule that is not this agent's", async () => {
    await renderWithSchedules([schedule()]);
    // Another agent's schedule that the dashboard happens to have loaded.
    useSchedulesStore.getState().upsert(schedule({ schedule_id: "s_other", agent_id: "a_other" }));

    for (const schedule_id of ["s_other", "s_does_not_exist"]) {
      const updated = (await doPageAction("update_schedule", { schedule_id, enabled: false })) as {
        ok: boolean;
        error: string;
      };
      expect(updated.ok).toBe(false);
      expect(updated.error).toContain(schedule_id);
      expect(updated.error).toContain("on this agent");

      const deleted = (await doPageAction("delete_schedule", { schedule_id })) as {
        ok: boolean;
        error: string;
      };
      expect(deleted.ok).toBe(false);
      expect(deleted.error).toContain("on this agent");
      expect(deleted).not.toHaveProperty("status");
    }

    expect(updateSchedule).not.toHaveBeenCalled();
    expect(deleteSchedule).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(useSchedulesStore.getState().byAgent.a_other.data).toHaveLength(1);
    expect(schedulesForAj()).toEqual([DIGEST_FOR_AJ]);
  });

  it("delete_schedule asks the user, and deletes only when they confirm", async () => {
    deleteSchedule.mockResolvedValue({ success: true });
    await renderWithSchedules([schedule(), schedule({ schedule_id: "s_keep", schedule_expression: "rate(2 hours)" })]);

    const result = await doPageAction("delete_schedule", { schedule_id: "s_digest" });

    expect(result).toEqual({
      ok: true,
      status: "awaiting_user_confirmation",
      note: "A confirmation dialog is open. The schedule has not been deleted; the user must confirm.",
    });
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Delete Daily at 09:00 (Australia/Melbourne)?")).toBeInTheDocument();
    expect(within(dialog).getByText(/Aj asked to delete this schedule/)).toBeInTheDocument();
    // Still there: Aj's call deleted nothing.
    expect(deleteSchedule).not.toHaveBeenCalled();
    expect(schedulesForAj().map((s) => s.schedule_id)).toEqual(["s_digest", "s_keep"]);
    // Aj can see the dialog it opened, and what it is waiting for.
    expect(page.getData!().data.open_dialog).toEqual({
      kind: "delete_schedule",
      schedule_id: "s_digest",
      schedule: "Daily at 09:00 (Australia/Melbourne)",
      waiting_for: "The user confirms or cancels in the dialog. Nothing is deleted until they confirm.",
    });

    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));

    await waitFor(() => expect(deleteSchedule).toHaveBeenCalledTimes(1));
    expect(deleteSchedule).toHaveBeenCalledWith("s_digest");
    await waitFor(() => expect(schedulesForAj().map((s) => s.schedule_id)).toEqual(["s_keep"]));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(page.getData!().data.open_dialog).toBeNull();
  });

  it("delete_schedule deletes nothing when the user cancels", async () => {
    await renderWithSchedules([schedule()]);
    expect(page.getData!().data.open_dialog).toBeNull();

    await doPageAction("delete_schedule", { schedule_id: "s_digest" });
    const dialog = await screen.findByRole("dialog");
    expect(page.getData!().data.open_dialog).toMatchObject({ kind: "delete_schedule" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(page.getData!().data.open_dialog).toBeNull();
    expect(deleteSchedule).not.toHaveBeenCalled();
    expect(schedulesForAj()).toEqual([DIGEST_FOR_AJ]);
    expect(storedSchedules()).toHaveLength(1);
  });

  it("keeps the schedule and the question open when the delete fails", async () => {
    deleteSchedule.mockRejectedValue({ status: 500, body: { error: "boom" } });
    await renderWithSchedules([schedule()]);

    await doPageAction("delete_schedule", { schedule_id: "s_digest" });
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));

    await waitFor(() => expect(deleteSchedule).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(within(screen.getByRole("dialog")).getByRole("button", { name: "Delete" })).toBeEnabled(),
    );
    expect(schedulesForAj()).toEqual([DIGEST_FOR_AJ]);
  });

  it("creates and then updates through the same handler, before a re-render", async () => {
    serverCreates("s_new");
    serverUpdates();
    await renderWithSchedules([]);

    // Same handler reference for both calls, as when Aj does both in one
    // turn: the second must find the schedule the first one just created.
    const handler = page.doAction!;
    const created = (await handler("create_schedule", {
      schedule_expression: "rate(2 hours)",
    })) as { ok: boolean; schedule: ForAj };
    const paused = await handler("update_schedule", {
      schedule_id: created.schedule.schedule_id,
      enabled: false,
    });
    const asked = await handler("delete_schedule", { schedule_id: "s_new" });

    expect(created.ok).toBe(true);
    expect(updateSchedule).toHaveBeenCalledWith("s_new", { enabled: false });
    expect(paused).toMatchObject({
      ok: true,
      schedule: { schedule_id: "s_new", description: "Every 2 hours", enabled: false },
    });
    expect(asked).toMatchObject({ ok: true, status: "awaiting_user_confirmation" });
    await waitFor(() =>
      expect(schedulesForAj()).toEqual([
        {
          ...DIGEST_FOR_AJ,
          schedule_id: "s_new",
          schedule_expression: "rate(2 hours)",
          description: "Every 2 hours",
          timezone: BROWSER_TZ,
          enabled: false,
          message: null,
        },
      ]),
    );
  });
});

// --- MCP connections, the realtime voice, integrations and phone numbers ------

/** A connection as the API returns it: OAuth material, a key in the URL, and
 *  the full definition of every selected tool. */
function mcpConnection(over: Partial<ApiMcpConnection> = {}): ApiMcpConnection {
  return {
    mcp_connection_id: "mcp_linear",
    org_id: "o1",
    name: "Linear",
    mcp_url: "https://mcp.linear.app/sse?key=SECRET-IN-URL",
    requires_auth: true,
    access_token: "ACCESS-TOKEN",
    refresh_token: "REFRESH-TOKEN",
    token_endpoint: "https://mcp.linear.app/oauth/token",
    client_id: "CLIENT-ID",
    issuer: "https://mcp.linear.app",
    selected_tools: [
      {
        name: "search_issues",
        description: "MCPDESC: Search the workspace's issues by text.",
        input_schema: { type: "object", properties: { query: { type: "string" } } },
      },
      {
        name: "create_issue",
        description: "MCPDESC: Create an issue in a team.",
        input_schema: { type: "object", properties: { title: { type: "string" } } },
      },
    ],
    created_at: 1,
    updated_at: 1,
    ...over,
  };
}

const llm = (model: string, over: Partial<ApiLLMModel> = {}): ApiLLMModel => ({
  model,
  model_provider: "openai",
  input_token_cost: 1,
  output_token_cost: 2,
  context_window_size: 128_000,
  ...over,
});

const INTEGRATION_TYPES: ApiIntegrationType[] = [
  { type: "gmail", provider: "google", label: "Gmail", resource: "gmail", access_options: ["read", "write"] },
  { type: "google_calendar", provider: "google", label: "Google Calendar", resource: "calendar", access_options: ["read", "write"] },
  { type: "google_sheets", provider: "google", label: "Google Sheets", resource: "sheets", access_options: ["read", "write"] },
  { type: "google_docs", provider: "google", label: "Google Docs", resource: "docs", access_options: ["read", "write"] },
  { type: "google_drive", provider: "google", label: "Google Drive", resource: "drive", access_options: ["read", "write"] },
  { type: "outlook", provider: "microsoft", label: "Outlook", resource: "outlook", access_options: ["read", "write"] },
];

function integration(over: Partial<ApiIntegration> = {}): ApiIntegration {
  return {
    integration_id: "4a926872-2bef-426e-b2f7-721610a761df",
    org_id: "o1",
    type: "gmail",
    provider: "google",
    account: "jane@example.com",
    granted_scopes: [
      "https://www.googleapis.com/auth/gmail.readonly",
      "https://www.googleapis.com/auth/gmail.modify",
    ],
    access: ["read", "write"],
    status: "active",
    created_at: 1_700_000_000,
    updated_at: 1_700_000_000,
    ...over,
  };
}

function phoneNumber(over: Partial<ApiPhoneNumber> = {}): ApiPhoneNumber {
  return {
    phone_number_id: "pn_support",
    org_id: "o1",
    phone_number: "+61400000001",
    provider: "twilio",
    ownership: "byo",
    agent_id: "a_support",
    friendly_name: "Support line",
    twilio_account_sid: "AC-ACCOUNT-SID",
    twilio_phone_number_sid: "PN-NUMBER-SID",
    has_twilio_auth_token: true,
    created_by: "u_keanu",
    created_at: 1,
    updated_at: 1,
    ...over,
  };
}

const builtInTool = (tool_id: string, category: string): ApiDefaultTool => ({
  tool_id,
  name: tool_id,
  description: `Does ${tool_id}.`,
  parameters: { type: "object", properties: { integration_id: { type: "string" } } },
  category,
});

/** The server's answer to an agent update: the agent with the patch applied. */
const serverSavesAgent = (agent: ApiAgent = SUPPORT) =>
  updateAgent.mockImplementation(async (_id: string, patch: Partial<ApiAgent>) => ({
    ...agent,
    ...patch,
  }));

type ActionResult = { ok: boolean; error: string; note?: string } & Record<string, unknown>;
const callAction = async (key: string, args: Record<string, unknown>) =>
  (await doPageAction(key, args)) as ActionResult;

describe("/app/agents/[id] — Aj attaches MCP connections", () => {
  const LINEAR = mcpConnection();
  const NOTION = mcpConnection({
    mcp_connection_id: "mcp_notion",
    name: "Notion",
    mcp_url: "https://mcp.notion.com/mcp",
    requires_auth: false,
    access_token: null,
    refresh_token: null,
    token_endpoint: null,
    client_id: null,
    issuer: null,
    selected_tools: [],
  });
  const LINEAR_FOR_AJ = {
    mcp_connection_id: "mcp_linear",
    name: "Linear",
    mcp_host: "mcp.linear.app",
    selected_tool_count: 2,
    selected_tool_names: "search_issues, create_issue",
  };
  const NOTION_FOR_AJ = {
    mcp_connection_id: "mcp_notion",
    name: "Notion",
    mcp_host: "mcp.notion.com",
    selected_tool_count: 0,
    selected_tool_names: "",
  };
  const draftConnections = () => useAgentBuilderStore.getState().form?.mcp_connections;

  async function renderWithConnections(
    rows: ApiMcpConnection[] = [LINEAR, NOTION],
    agent: ApiAgent = SUPPORT,
  ) {
    listAgents.mockResolvedValue({ agents: [agent] });
    listMcpConnections.mockResolvedValue({ mcp_connections: rows });
    await renderPage();
    await waitFor(() =>
      expect(page.getData!().data.available_mcp_connections).toHaveLength(Math.min(rows.length, 50)),
    );
  }

  it("shows Aj the organization's connections and which are on the draft, without credentials", async () => {
    await renderWithConnections([LINEAR, NOTION], { ...SUPPORT, mcp_connections: ["mcp_notion"] });

    const { data } = page.getData!();
    expect(data.attached_mcp_connections).toEqual(["mcp_notion"]);
    expect(data.available_mcp_connections).toEqual([LINEAR_FOR_AJ, NOTION_FOR_AJ]);
    expect(data).not.toHaveProperty("available_mcp_connections_total");
    // What Aj receives is this as JSON: the host of the URL only, the names of
    // the tools only, and nothing of the OAuth grant.
    const sent = JSON.stringify(page.getData!());
    expect(sent).not.toMatch(
      /ACCESS-TOKEN|REFRESH-TOKEN|CLIENT-ID|SECRET-IN-URL|oauth\/token|MCPDESC|input_schema|access_token/,
    );
  });

  it("attaches a connection to the draft, as the switch does, and save stores it", async () => {
    serverSavesAgent();
    await renderWithConnections();

    expect(await doPageAction("attach_mcp_connection", { mcp_connection_id: "mcp_linear" })).toEqual({
      ok: true,
      changed: true,
      mcp_connection: LINEAR_FOR_AJ,
    });

    expect(draftConnections()).toEqual(["mcp_linear"]);
    await waitFor(() => expect(page.getData!().data.is_dirty).toBe(true));
    expect(page.getData!().data.attached_mcp_connections).toEqual(["mcp_linear"]);
    // The switch a person uses shows what Aj did. Aj needed no tab opened
    // for it; the person opens the tab to look.
    expect(page.getData!().data.visible_tab).toBe("models");
    openTab("MCP");
    expect(screen.getByRole("switch", { name: "Attach Linear" })).toHaveAttribute("aria-checked", "true");
    expect(screen.getByRole("switch", { name: "Attach Notion" })).toHaveAttribute("aria-checked", "false");
    expect(updateAgent).not.toHaveBeenCalled();

    expect(await doPageAction("save", {})).toEqual({
      ok: true,
      saved: true,
      saved_fields: ["mcp_connections"],
    });
    expect(updateAgent).toHaveBeenCalledWith("a_support", { mcp_connections: ["mcp_linear"] });
  });

  it("shows Aj a connection the user attached with the switch", async () => {
    await renderWithConnections();
    openTab("MCP");

    fireEvent.click(screen.getByRole("switch", { name: "Attach Notion" }));

    await waitFor(() =>
      expect(page.getData!().data.attached_mcp_connections).toEqual(["mcp_notion"]),
    );
    expect(await doPageAction("detach_mcp_connection", { mcp_connection_id: "mcp_notion" })).toEqual({
      ok: true,
      changed: true,
      mcp_connection_id: "mcp_notion",
    });
    await waitFor(() =>
      expect(screen.getByRole("switch", { name: "Attach Notion" })).toHaveAttribute("aria-checked", "false"),
    );
    expect(useAgentBuilderStore.getState().isDirty()).toBe(false);
  });

  it("says so when the connection is attached already or has no tools selected", async () => {
    await renderWithConnections([LINEAR, NOTION], { ...SUPPORT, mcp_connections: ["mcp_linear"] });

    expect(await doPageAction("attach_mcp_connection", { mcp_connection_id: " mcp_linear " })).toEqual({
      ok: true,
      changed: false,
      mcp_connection: LINEAR_FOR_AJ,
      note: "It was attached to the draft already.",
    });
    expect(draftConnections()).toEqual(["mcp_linear"]);
    expect(useAgentBuilderStore.getState().isDirty()).toBe(false);

    const empty = await callAction("attach_mcp_connection", { mcp_connection_id: "mcp_notion" });
    expect(empty).toMatchObject({ ok: true, changed: true, mcp_connection: NOTION_FOR_AJ });
    expect(empty.note).toContain("no tools selected");
    expect(empty.note).toContain("set_mcp_connection_tools");
    expect(draftConnections()).toEqual(["mcp_linear", "mcp_notion"]);
  });

  it("rejects an id that is not one of the organization's connections", async () => {
    await renderWithConnections();

    expect(await doPageAction("attach_mcp_connection", { mcp_connection_id: "mcp_github" })).toEqual({
      ok: false,
      error:
        'No MCP connection of this organization has the mcp_connection_id "mcp_github". Nothing was changed. Use an id from `available_mcp_connections` in the page state or from list_mcp_connections.',
    });
    // A connection's name is the likeliest wrong value.
    const byName = await callAction("attach_mcp_connection", { mcp_connection_id: "Linear" });
    expect(byName.ok).toBe(false);
    expect(byName.error).toContain(
      '"Linear" is the name of a connection; its mcp_connection_id is "mcp_linear".',
    );
    // Detaching an id that is neither attached nor a connection is the same mistake.
    const detached = await callAction("detach_mcp_connection", { mcp_connection_id: "mcp_github" });
    expect(detached.ok).toBe(false);
    expect(detached.error).toContain('No MCP connection of this organization has the mcp_connection_id "mcp_github"');

    expect(draftConnections()).toEqual([]);
    expect(useAgentBuilderStore.getState().isDirty()).toBe(false);
  });

  it("does not call an id unknown when the connections failed to load", async () => {
    await renderWithConnections();
    act(() => useMcpConnectionsStore.getState().reset());
    listMcpConnections.mockRejectedValue(new Error("Network down"));

    expect(await doPageAction("attach_mcp_connection", { mcp_connection_id: "mcp_linear" })).toEqual({
      ok: false,
      error:
        "The organization's MCP connections could not be loaded (Network down), so the mcp_connection_id cannot be checked. Nothing was changed; try again.",
    });
    expect(draftConnections()).toEqual([]);

    // The check loads the list again, so the retry works once the API does.
    listMcpConnections.mockResolvedValue({ mcp_connections: [LINEAR, NOTION] });
    expect(await doPageAction("attach_mcp_connection", { mcp_connection_id: "mcp_linear" })).toMatchObject({
      ok: true,
      changed: true,
    });
  });

  it("detaches a connection, including one the organization no longer has", async () => {
    await renderWithConnections([LINEAR, NOTION], {
      ...SUPPORT,
      mcp_connections: ["mcp_linear", "mcp_deleted"],
    });

    expect(await doPageAction("detach_mcp_connection", { mcp_connection_id: "mcp_deleted" })).toEqual({
      ok: true,
      changed: true,
      mcp_connection_id: "mcp_deleted",
    });
    await waitFor(() => expect(draftConnections()).toEqual(["mcp_linear"]));
    expect(await doPageAction("detach_mcp_connection", { mcp_connection_id: "mcp_linear" })).toEqual({
      ok: true,
      changed: true,
      mcp_connection_id: "mcp_linear",
    });
    await waitFor(() => expect(draftConnections()).toEqual([]));
    await waitFor(() => expect(page.getData!().data.is_dirty).toBe(true));
    // The connection itself is untouched.
    expect(useMcpConnectionsStore.getState().data).toHaveLength(2);

    // Not attached: nothing to do, and it says so.
    expect(await doPageAction("detach_mcp_connection", { mcp_connection_id: "mcp_notion" })).toEqual({
      ok: true,
      changed: false,
      mcp_connection_id: "mcp_notion",
      note: "It was not attached to the draft.",
    });
  });

  it("attaches two connections through the same handler, before a re-render", async () => {
    await renderWithConnections();

    // Same handler for every call, as when Aj makes them in one turn: the
    // second must not start from the draft the first one was rendered with.
    const handler = page.doAction!;
    await handler("attach_mcp_connection", { mcp_connection_id: "mcp_linear" });
    await handler("attach_mcp_connection", { mcp_connection_id: "mcp_notion" });
    expect(draftConnections()).toEqual(["mcp_linear", "mcp_notion"]);
    await handler("detach_mcp_connection", { mcp_connection_id: "mcp_linear" });
    expect(draftConnections()).toEqual(["mcp_notion"]);
  });

  it("refuses arguments it cannot use", async () => {
    await renderWithConnections();

    for (const action of ["attach_mcp_connection", "detach_mcp_connection"]) {
      const missing = await callAction(action, {});
      expect(missing.ok).toBe(false);
      expect(missing.error).toContain("Invalid arguments");
      const extra = await callAction(action, { mcp_connection_id: "mcp_linear", name: "Linear" });
      expect(extra.ok).toBe(false);
      expect(extra.error).toContain("name");
    }
    expect(draftConnections()).toEqual([]);
  });

  it("tells Aj these are draft changes, with a schema for the id", async () => {
    await renderWithConnections();

    const { data, actions } = page.getData!();
    for (const action of [actions.attach_mcp_connection, actions.detach_mcp_connection]) {
      expect(action.description).toContain("Only changes the draft; call save.");
      const schema = JSON.parse(JSON.stringify(action.argsSchema));
      expect(schema.required).toEqual(["mcp_connection_id"]);
      expect(schema.additionalProperties).toBe(false);
      expect(schema.properties.mcp_connection_id.description).toContain("available_mcp_connections");
    }
    expect(String(data.note)).toContain("the MCP connection actions and the integration actions only change the draft");
    expect(String(data.note)).toContain("attach_mcp_connection / detach_mcp_connection");
  });

  it("cuts a long list at 50 rows, keeping the attached connections in it", async () => {
    const many = Array.from({ length: 80 }, (_, i) =>
      mcpConnection({ mcp_connection_id: `mcp_${i}`, name: `Server ${i}` }),
    );
    await renderWithConnections(many, { ...SUPPORT, mcp_connections: ["mcp_79", "mcp_3"] });

    const { data } = page.getData!();
    const shown = (data.available_mcp_connections as Array<{ mcp_connection_id: string }>).map(
      (c) => c.mcp_connection_id,
    );
    expect(shown).toHaveLength(50);
    expect(shown.slice(0, 3)).toEqual(["mcp_3", "mcp_79", "mcp_0"]);
    expect(data.available_mcp_connections_total).toBe(80);
    expect(String(data.note)).toContain("shows its first 50 rows only");
    // A connection that is not shown can still be attached by its id.
    expect(shown).not.toContain("mcp_70");
    expect(await doPageAction("attach_mcp_connection", { mcp_connection_id: "mcp_70" })).toMatchObject({
      ok: true,
      changed: true,
    });
  });
});

describe("/app/agents/[id] — Aj's set_realtime_voice page action", () => {
  const MODELS = [
    llm("gpt-5"),
    llm("gpt-realtime", { is_realtime: true }),
    llm("gpt-3.5-turbo", { is_decommissioned: true }),
  ];
  // Saved before `voice_model_id` existed: the voice row is in `model_id`.
  const VOICE_AGENT: ApiAgent = { ...SUPPORT, model_id: "gpt-realtime" };
  const draftVoice = () => useAgentBuilderStore.getState().form?.realtime_voice;

  async function renderWithModels(agent: ApiAgent = VOICE_AGENT) {
    listAgents.mockResolvedValue({ agents: [agent] });
    listModels.mockResolvedValue({ models: MODELS });
    await renderPage();
    await waitFor(() => expect(page.getData!().data.available_models).toHaveLength(2));
  }

  it("shows Aj which models are voice models and the voices the picker offers", async () => {
    await renderWithModels();

    const { data, actions } = page.getData!();
    // The decommissioned model is left out, as before.
    expect(data.available_models).toEqual([
      { model: "gpt-5", model_provider: "openai", kind: "messaging" },
      { model: "gpt-realtime", model_provider: "openai", kind: "voice" },
    ]);
    expect(data.available_realtime_voices).toEqual(
      REALTIME_VOICES.map((v) => ({ value: v.id, description: v.description })),
    );
    expect(data.available_realtime_voices).toHaveLength(10);

    const schema = JSON.parse(JSON.stringify(actions.set_realtime_voice.argsSchema));
    expect(schema.required).toEqual(["value"]);
    expect(schema.additionalProperties).toBe(false);
    expect(JSON.stringify(schema.properties.value)).toContain('"alloy"');
    for (const voice of REALTIME_VOICES) {
      expect(JSON.stringify(schema.properties.value)).toContain(`"${voice.id}"`);
    }
    expect(actions.set_realtime_voice.description).toContain("Only changes the draft; call save.");
    // The voice no longer depends on the agent's model.
    expect(actions.set_realtime_voice.description).toContain("whichever voice model the agent uses");
    expect(actions.set_realtime_voice.description).not.toMatch(/realtime model|Rejected/);
  });

  it("sets the draft's realtime voice, and save stores it", async () => {
    serverSavesAgent(VOICE_AGENT);
    await renderWithModels();

    expect(await doPageAction("set_realtime_voice", { value: "sage" })).toEqual({
      ok: true,
      changed: true,
      realtime_voice: "sage",
    });
    expect(draftVoice()).toBe("sage");
    await waitFor(() => expect(page.getData!().data.is_dirty).toBe(true));
    expect((page.getData!().data.draft as { realtime_voice: string }).realtime_voice).toBe("sage");

    expect(await doPageAction("save", {})).toEqual({
      ok: true,
      saved: true,
      saved_fields: ["realtime_voice"],
    });
    // The models did not change, so neither is sent, also for this older agent.
    expect(updateAgent).toHaveBeenCalledWith("a_support", { realtime_voice: "sage" });
  });

  it("takes a voice however it is capitalised, and null to clear the choice", async () => {
    await renderWithModels({ ...VOICE_AGENT, realtime_voice: "coral" });

    expect(await doPageAction("set_realtime_voice", { value: " Cedar " })).toEqual({
      ok: true,
      changed: true,
      realtime_voice: "cedar",
    });
    await waitFor(() => expect(draftVoice()).toBe("cedar"));
    expect(await doPageAction("set_realtime_voice", { value: "cedar" })).toEqual({
      ok: true,
      changed: false,
      realtime_voice: "cedar",
    });
    // The picker clears the choice when the selected voice is clicked again.
    expect(await doPageAction("set_realtime_voice", { value: null })).toEqual({
      ok: true,
      changed: true,
      realtime_voice: null,
    });
    expect(draftVoice()).toBeNull();
  });

  it("rejects a voice the picker does not offer, and names the ones it does", async () => {
    await renderWithModels();

    expect(await doPageAction("set_realtime_voice", { value: "nova" })).toEqual({
      ok: false,
      error:
        '"nova" is not a realtime voice. Nothing was changed. `value` must be one of alloy, ash, ballad, coral, echo, sage, shimmer, verse, marin, cedar (`available_realtime_voices` describes them), or null to clear the choice.',
    });
    // An ElevenLabs voice id belongs to set_voice_id, not here.
    expect(await doPageAction("set_realtime_voice", { value: "21m00Tcm4TlvDq8ikWAM" })).toMatchObject({
      ok: false,
    });
    for (const args of [{}, { value: "" }, { value: 3 }, { value: "sage", preview: true }]) {
      expect(await doPageAction("set_realtime_voice", args)).toMatchObject({ ok: false });
    }
    expect(draftVoice()).toBeNull();
    expect(useAgentBuilderStore.getState().isDirty()).toBe(false);
  });

  it("sets the voice of an agent on a text model too: every agent has a voice model", async () => {
    serverSavesAgent({ ...SUPPORT, model_id: "gpt-5" });
    await renderWithModels({ ...SUPPORT, model_id: "gpt-5" });

    expect(await doPageAction("set_realtime_voice", { value: "sage" })).toEqual({
      ok: true,
      changed: true,
      realtime_voice: "sage",
    });
    expect(draftVoice()).toBe("sage");
    expect(await doPageAction("save", {})).toMatchObject({ ok: true, saved_fields: ["realtime_voice"] });
    expect(updateAgent).toHaveBeenCalledWith("a_support", { realtime_voice: "sage" });
  });

  it("sets it when the draft has no model, or a messaging model the dashboard does not list", async () => {
    await renderWithModels(SUPPORT);

    expect(await doPageAction("set_realtime_voice", { value: "sage" })).toMatchObject({
      ok: true,
      changed: true,
    });

    await doPageAction("set_model_id", { value: "gpt-made-up" });
    expect(await doPageAction("set_realtime_voice", { value: "ash" })).toMatchObject({
      ok: true,
      changed: true,
    });
    expect(draftVoice()).toBe("ash");
  });

  it("does not depend on the models list, which may have failed to load", async () => {
    await renderWithModels();
    act(() => useModelsStore.getState().reset());
    listModels.mockRejectedValue(new Error("Network down"));

    expect(await doPageAction("set_realtime_voice", { value: "sage" })).toEqual({
      ok: true,
      changed: true,
      realtime_voice: "sage",
    });
    expect(draftVoice()).toBe("sage");
  });
});

describe("/app/agents/[id] — Aj wires in integrations", () => {
  const GMAIL = integration();
  const CALENDAR = integration({
    integration_id: "11111111-2222-3333-4444-555555555555",
    type: "google_calendar",
    granted_scopes: ["https://www.googleapis.com/auth/calendar.readonly"],
    access: ["read"],
  });
  const OUTLOOK = integration({
    integration_id: "99999999-8888-7777-6666-555555555555",
    type: "outlook",
    provider: "microsoft",
    account: "sam@contoso.com",
    granted_scopes: ["https://graph.microsoft.com/Mail.ReadWrite"],
    status: "needs_reauth",
  });
  const GMAIL_FOR_AJ = {
    integration_id: GMAIL.integration_id,
    type: "gmail",
    product: "Gmail",
    account: "jane@example.com",
    access: ["read", "write"],
    status: "active",
  };
  const GMAIL_TOOLS = ["list_emails", "get_email", "send_email", "trash_email"];
  const CALENDAR_TOOLS = ["list_calendar_events", "create_calendar_event"];
  const OUTLOOK_TOOLS = ["list_outlook_messages", "send_outlook_message"];
  const DEFAULT_TOOLS = [
    builtInTool("get_time", "Utility"),
    ...GMAIL_TOOLS.map((id) => builtInTool(id, "Gmail")),
    ...CALENDAR_TOOLS.map((id) => builtInTool(id, "Google Calendar")),
    ...OUTLOOK_TOOLS.map((id) => builtInTool(id, "Outlook")),
  ];
  const GMAIL_PARAGRAPH = buildIntegrationSnippet(GMAIL, "Gmail");
  const CALENDAR_PARAGRAPH = buildIntegrationSnippet(CALENDAR, "Google Calendar");
  const draftTools = () => useAgentBuilderStore.getState().form?.tools;

  async function renderWithIntegrations(
    agent: ApiAgent = SUPPORT,
    rows: ApiIntegration[] = [GMAIL, CALENDAR, OUTLOOK],
  ) {
    listAgents.mockResolvedValue({ agents: [agent] });
    listIntegrations.mockResolvedValue({ integrations: rows });
    listIntegrationTypes.mockResolvedValue({ types: INTEGRATION_TYPES });
    listDefaultTools.mockResolvedValue({ tools: DEFAULT_TOOLS });
    await renderPage();
    await waitFor(() =>
      expect(page.getData!().data.available_integrations).toHaveLength(Math.min(rows.length, 50)),
    );
    await waitFor(() => expect(useDefaultToolsStore.getState().loaded).toBe(true));
  }

  it("shows Aj the organization's integrations and the ones the draft prompt mentions", async () => {
    await renderWithIntegrations({
      ...SUPPORT,
      prompt: `${PROMPT}\n\nBook meetings with integration ${CALENDAR.integration_id}.`,
    });

    const { data } = page.getData!();
    expect(data.available_integrations).toEqual([
      GMAIL_FOR_AJ,
      {
        integration_id: CALENDAR.integration_id,
        type: "google_calendar",
        product: "Google Calendar",
        account: "jane@example.com",
        access: ["read"],
        status: "active",
      },
      {
        integration_id: OUTLOOK.integration_id,
        type: "outlook",
        product: "Outlook",
        account: "sam@contoso.com",
        access: ["read", "write"],
        status: "needs_reauth",
      },
    ]);
    expect(data.attached_integrations).toEqual([CALENDAR.integration_id]);
    expect(data).not.toHaveProperty("available_integrations_total");
    // The scopes and the organization id stay out: they are most of a row.
    const sent = JSON.stringify(data.available_integrations);
    expect(sent).not.toMatch(/googleapis|graph\.microsoft|granted_scopes|org_id|created_at/);
  });

  it("writes the integration into the draft prompt and attaches the product's tools", async () => {
    serverSavesAgent();
    await renderWithIntegrations({ ...SUPPORT, tools: ["get_time", "get_email"] });

    expect(await doPageAction("attach_integration", { integration_id: GMAIL.integration_id })).toEqual({
      ok: true,
      changed: true,
      integration: GMAIL_FOR_AJ,
      prompt_changed: true,
      tools_added: ["list_emails", "send_email", "trash_email"],
    });

    const prompt = `${PROMPT}\n\n${GMAIL_PARAGRAPH}`;
    expect(draftPrompt()).toBe(prompt);
    expect(GMAIL_PARAGRAPH).toBe(
      "You have a connected Gmail account, jane@example.com (integration_id `4a926872-2bef-426e-b2f7-721610a761df`) with read and write access. Pass this integration_id to every Gmail tool you call.",
    );
    // Only Gmail's tools, after the ones that were there.
    expect(draftTools()).toEqual(["get_time", "get_email", "list_emails", "send_email", "trash_email"]);
    await waitFor(() => expect(textareaValues()).toContain(prompt));
    await waitFor(() =>
      expect(page.getData!().data.attached_integrations).toEqual([GMAIL.integration_id]),
    );
    expect(page.getData!().data.is_dirty).toBe(true);
    expect(updateAgent).not.toHaveBeenCalled();

    expect(await doPageAction("save", {})).toEqual({
      ok: true,
      saved: true,
      saved_fields: ["prompt", "tools"],
    });
    expect(updateAgent).toHaveBeenCalledWith("a_support", {
      prompt,
      tools: ["get_time", "get_email", "list_emails", "send_email", "trash_email"],
    });
  });

  it("attaches the whole category for a read-only integration, and says that it did", async () => {
    await renderWithIntegrations();

    const result = await callAction("attach_integration", { integration_id: CALENDAR.integration_id });

    expect(result).toMatchObject({
      ok: true,
      changed: true,
      prompt_changed: true,
      // The tool that writes is attached too: nothing the dashboard is sent
      // tells it apart from the one that reads.
      tools_added: ["list_calendar_events", "create_calendar_event"],
    });
    expect(result.note).toBe(
      'This integration has read access only. The dashboard has no data that tells the Google Calendar tools that read from those that write, so all 2 are on the draft, and the ones that create, change, send or delete will fail with this account. list_default_tools with category "Google Calendar" describes each; take the ones the agent should not have off with remove_tool.',
    );
    expect(draftPrompt()).toBe(`${PROMPT}\n\n${CALENDAR_PARAGRAPH}`);
    expect(CALENDAR_PARAGRAPH).toContain("with read access only.");
    expect(CALENDAR_PARAGRAPH).toContain("Do not call Google Calendar tools that create, change, send or delete");
  });

  it("warns when the account needs to be reconnected", async () => {
    await renderWithIntegrations();

    const result = await callAction("attach_integration", { integration_id: OUTLOOK.integration_id });

    expect(result).toMatchObject({ ok: true, changed: true, tools_added: OUTLOOK_TOOLS });
    expect(result.note).toBe(
      "This integration needs to be reconnected (status needs_reauth): its tools fail until the user reconnects the account on /app/integrations.",
    );
  });

  it("adds no second paragraph to a prompt that already gives the id, and still attaches the tools", async () => {
    const byHand = `${PROMPT}\n\nRead the support inbox with integration ${GMAIL.integration_id}.`;
    await renderWithIntegrations({ ...SUPPORT, prompt: byHand });

    const first = await callAction("attach_integration", { integration_id: GMAIL.integration_id });
    expect(first).toMatchObject({
      ok: true,
      changed: true,
      prompt_changed: false,
      tools_added: GMAIL_TOOLS,
    });
    expect(first.note).toBe(
      "The draft prompt already mentions this integration_id, so no paragraph was added.",
    );
    expect(draftPrompt()).toBe(byHand);
    await waitFor(() => expect(draftTools()).toEqual(GMAIL_TOOLS));

    // Again: nothing left to do.
    expect(await doPageAction("attach_integration", { integration_id: GMAIL.integration_id })).toMatchObject({
      ok: true,
      changed: false,
      prompt_changed: false,
      tools_added: [],
    });
    expect(draftTools()).toEqual(GMAIL_TOOLS);
  });

  it("rejects an id that is not one of the organization's integrations", async () => {
    await renderWithIntegrations();

    expect(await doPageAction("attach_integration", { integration_id: "int_nope" })).toEqual({
      ok: false,
      error:
        'No integration of this organization has the integration_id "int_nope". Nothing was changed. Use an id from `available_integrations` in the page state or from list_integrations.',
    });
    for (const args of [{}, { integration_id: GMAIL.integration_id, access: ["read"] }]) {
      const bad = await callAction("attach_integration", args);
      expect(bad.ok).toBe(false);
      expect(bad.error).toContain("Invalid arguments");
    }
    expect(draftPrompt()).toBe(PROMPT);
    expect(draftTools()).toEqual([]);
    expect(useAgentBuilderStore.getState().isDirty()).toBe(false);
  });

  it("changes nothing when the integrations or the built-in tools failed to load", async () => {
    await renderWithIntegrations();
    act(() => useIntegrationsStore.getState().reset());
    listIntegrations.mockRejectedValue(new Error("Network down"));

    expect(await doPageAction("attach_integration", { integration_id: GMAIL.integration_id })).toEqual({
      ok: false,
      error:
        "The organization's integrations could not be loaded (Network down), so the integration_id cannot be checked. Nothing was changed; try again.",
    });

    listIntegrations.mockResolvedValue({ integrations: [GMAIL] });
    act(() => useDefaultToolsStore.getState().reset());
    listDefaultTools.mockRejectedValue(new Error("Network down"));

    // Without the list there are no tools to attach, so the prompt is left alone too.
    expect(await doPageAction("attach_integration", { integration_id: GMAIL.integration_id })).toEqual({
      ok: false,
      error:
        "The list of built-in tools could not be loaded (Network down), so the Gmail tools cannot be attached. Nothing was changed; try again.",
    });
    expect(draftPrompt()).toBe(PROMPT);
    expect(draftTools()).toEqual([]);
    expect(useAgentBuilderStore.getState().isDirty()).toBe(false);

    listDefaultTools.mockResolvedValue({ tools: DEFAULT_TOOLS });
    expect(await doPageAction("attach_integration", { integration_id: GMAIL.integration_id })).toMatchObject({
      ok: true,
      tools_added: GMAIL_TOOLS,
    });
  });

  it("writes the paragraph for a product that has no built-in tools, and says none were attached", async () => {
    const JIRA = integration({
      integration_id: "int_jira_1",
      type: "jira",
      provider: "atlassian",
      account: null,
      granted_scopes: [],
      access: [],
    });
    await renderWithIntegrations(SUPPORT, [JIRA]);

    const result = await callAction("attach_integration", { integration_id: "int_jira_1" });

    expect(result).toMatchObject({
      ok: true,
      changed: true,
      integration: { integration_id: "int_jira_1", type: "jira", product: "Jira", account: null },
      prompt_changed: true,
      tools_added: [],
    });
    expect(result.note).toBe("The built-in tools have none for Jira, so no tools were attached.");
    expect(draftPrompt()).toBe(
      `${PROMPT}\n\nYou have a connected Jira account (integration_id \`int_jira_1\`). Pass this integration_id to every Jira tool you call.`,
    );
    expect(draftTools()).toEqual([]);
  });

  it("wires in two integrations and a tool through the same handler, before a re-render", async () => {
    await renderWithIntegrations();

    // Same handler for every call, as when Aj builds an agent in one turn:
    // no call may start from the draft an earlier one was rendered with.
    const handler = page.doAction!;
    await handler("attach_integration", { integration_id: GMAIL.integration_id });
    await handler("attach_integration", { integration_id: CALENDAR.integration_id });
    await handler("add_tool", { tool_id: "get_time" });

    expect(draftPrompt()).toBe(`${PROMPT}\n\n${GMAIL_PARAGRAPH}\n\n${CALENDAR_PARAGRAPH}`);
    expect(draftTools()).toEqual([...GMAIL_TOOLS, ...CALENDAR_TOOLS, "get_time"]);

    await handler("detach_integration", { integration_id: GMAIL.integration_id });
    await handler("remove_tool", { tool_id: "send_email" });
    expect(draftPrompt()).toBe(`${PROMPT}\n\n${CALENDAR_PARAGRAPH}`);
    expect(draftTools()).toEqual([
      "list_emails",
      "get_email",
      "trash_email",
      ...CALENDAR_TOOLS,
      "get_time",
    ]);
  });

  it("detaches by removing its paragraph, and leaves the tools attached", async () => {
    await renderWithIntegrations({
      ...SUPPORT,
      prompt: `${PROMPT}\n\n${GMAIL_PARAGRAPH}\n\n${CALENDAR_PARAGRAPH}`,
      tools: ["get_time", ...GMAIL_TOOLS, ...CALENDAR_TOOLS],
    });
    expect(page.getData!().data.attached_integrations).toEqual([
      GMAIL.integration_id,
      CALENDAR.integration_id,
    ]);

    expect(await doPageAction("detach_integration", { integration_id: GMAIL.integration_id })).toEqual({
      ok: true,
      changed: true,
      integration_id: GMAIL.integration_id,
      still_mentioned: false,
      tools_left_attached: GMAIL_TOOLS,
      note: "The Gmail tools are still attached (`tools_left_attached`); take them off with remove_tool or set_tools if the agent no longer needs them.",
    });

    expect(draftPrompt()).toBe(`${PROMPT}\n\n${CALENDAR_PARAGRAPH}`);
    expect(draftTools()).toEqual(["get_time", ...GMAIL_TOOLS, ...CALENDAR_TOOLS]);
    await waitFor(() =>
      expect(page.getData!().data.attached_integrations).toEqual([CALENDAR.integration_id]),
    );
    expect(page.getData!().data.is_dirty).toBe(true);
  });

  it("leaves a mention the user wrote alone, and tells Aj to use edit_prompt", async () => {
    const byHand = `${PROMPT}\n\nRead the support inbox with integration ${GMAIL.integration_id}. Never reply to invoices.`;
    await renderWithIntegrations({ ...SUPPORT, prompt: byHand });

    expect(await doPageAction("detach_integration", { integration_id: GMAIL.integration_id })).toEqual({
      ok: false,
      error: `The draft prompt mentions the integration_id "${GMAIL.integration_id}" only in text that attach_integration did not write, and this action leaves such text alone. Nothing was changed. If the agent should stop using the account, remove the mention with edit_prompt.`,
    });
    expect(draftPrompt()).toBe(byHand);
    expect(useAgentBuilderStore.getState().isDirty()).toBe(false);

    // With both, its own paragraph goes and the result says the id is still there.
    await doPageAction("set_prompt", { value: `${byHand}\n\n${GMAIL_PARAGRAPH}` });
    const result = await callAction("detach_integration", { integration_id: GMAIL.integration_id });
    expect(result).toMatchObject({ ok: true, changed: true, still_mentioned: true, tools_left_attached: [] });
    expect(result.note).toContain("still written elsewhere in the draft prompt");
    expect(result.note).toContain("edit_prompt");
    expect(draftPrompt()).toBe(byHand);
  });

  it("does nothing for an integration the draft prompt does not mention", async () => {
    await renderWithIntegrations();

    expect(await doPageAction("detach_integration", { integration_id: GMAIL.integration_id })).toEqual({
      ok: true,
      changed: false,
      integration_id: GMAIL.integration_id,
      note: "The draft prompt does not mention this integration_id, so there was nothing to detach.",
    });
    const unknown = await callAction("detach_integration", { integration_id: "int_nope" });
    expect(unknown.ok).toBe(false);
    expect(unknown.error).toContain('No integration of this organization has the integration_id "int_nope"');
    expect(await doPageAction("detach_integration", {})).toMatchObject({ ok: false });
    expect(draftPrompt()).toBe(PROMPT);
    expect(useAgentBuilderStore.getState().isDirty()).toBe(false);
  });

  it("loads the integration types only when an integration is attached", async () => {
    await renderWithIntegrations();
    // Opening the builder costs a person not using Aj no extra request.
    expect(listIntegrationTypes).not.toHaveBeenCalled();
    expect(listIntegrations).toHaveBeenCalledTimes(1);

    await doPageAction("attach_integration", { integration_id: GMAIL.integration_id });

    expect(listIntegrationTypes).toHaveBeenCalledTimes(1);
  });

  it("tells Aj what the two actions do to the draft", async () => {
    await renderWithIntegrations();

    const { data, actions } = page.getData!();
    for (const action of [actions.attach_integration, actions.detach_integration]) {
      expect(action.description).toContain("Only changes the draft; call save.");
      const schema = JSON.parse(JSON.stringify(action.argsSchema));
      expect(schema.required).toEqual(["integration_id"]);
      expect(schema.additionalProperties).toBe(false);
      expect(schema.properties.integration_id.description).toContain("available_integrations");
    }
    expect(actions.attach_integration.description).toContain("read access only");
    expect(actions.detach_integration.description).toContain("tools stay attached");
    expect(actions.detach_integration.description).toContain("edit_prompt");
    const note = String(data.note);
    expect(note).toContain("attach_integration wires in one of `available_integrations`");
    expect(note).toContain("`attached_integrations` are the ids the draft prompt mentions");
  });
});

describe("/app/agents/[id] — the phone numbers Aj sees", () => {
  const SUPPORT_LINE = phoneNumber();
  const SALES_LINE = phoneNumber({
    phone_number_id: "pn_sales",
    phone_number: "+61400000002",
    agent_id: "a_sales",
    friendly_name: "Sales line",
  });
  const SPARE = phoneNumber({
    phone_number_id: "pn_spare",
    phone_number: "+61400000003",
    agent_id: null,
    friendly_name: null,
  });
  const SUPPORT_LINE_FOR_AJ = {
    phone_number_id: "pn_support",
    phone_number: "+61400000001",
    friendly_name: "Support line",
    provider: "twilio",
    ownership: "byo",
    agent_id: "a_support",
    agent_name: "Support bot",
    created_at: 1,
    updated_at: 1,
  };

  async function renderWithNumbers(rows: ApiPhoneNumber[]) {
    listPhoneNumbers.mockResolvedValue({ phone_numbers: rows });
    await renderPage();
    await waitFor(() => expect(page.getData!().data.phone_numbers_loading).toBe(false));
  }

  it("shows the numbers that answer for this agent, with nothing of the Twilio account", async () => {
    await renderWithNumbers([SUPPORT_LINE, SALES_LINE, SPARE]);

    const { data } = page.getData!();
    expect(data.phone_numbers).toEqual([SUPPORT_LINE_FOR_AJ]);
    expect(data.phone_numbers_error).toBeNull();
    // The page asked for the organization's numbers itself, once.
    expect(listPhoneNumbers).toHaveBeenCalledTimes(1);
    expect(listPhoneNumbers).toHaveBeenCalledWith("o1");
    const sent = JSON.stringify(page.getData!());
    expect(sent).not.toMatch(/AC-ACCOUNT-SID|PN-NUMBER-SID|twilio_account_sid|has_twilio_auth_token|u_keanu/);
    expect(sent).not.toContain("+61400000002");
    expect(sent).not.toContain("+61400000003");
  });

  it("tells Aj while the numbers are loading, and when they failed to load", async () => {
    let fail!: (e: Error) => void;
    listPhoneNumbers.mockReturnValue(
      new Promise((_resolve, reject) => {
        fail = reject;
      }),
    );
    await renderPage();

    await waitFor(() => expect(listPhoneNumbers).toHaveBeenCalledTimes(1));
    expect(page.getData!().data).toMatchObject({
      phone_numbers: [],
      phone_numbers_loading: true,
      phone_numbers_error: null,
    });

    fail(new Error("Network down"));
    await waitFor(() => expect(page.getData!().data.phone_numbers_error).toBe("Network down"));
    expect(page.getData!().data).toMatchObject({ phone_numbers: [], phone_numbers_loading: false });
  });

  it("offers no phone number action, and points Aj at the organization-wide tool", async () => {
    await renderWithNumbers([SUPPORT_LINE]);

    const { data, actions } = page.getData!();
    expect(Object.keys(actions).filter((key) => key.includes("phone"))).toEqual([]);
    const note = String(data.note);
    expect(note).toContain("`phone_numbers` are the numbers that answer calls for this agent");
    expect(note).toContain("not part of the draft");
    expect(note).toContain(
      "set_phone_number_agent, which takes effect at once; any agent can answer calls.",
    );
    expect(note).not.toMatch(/realtime model/);
  });

  it("shows a number attached or detached elsewhere at once, without touching the draft", async () => {
    updatePhoneNumber.mockImplementation(
      async (phone_number_id: string, body: { agent_id: string | null }) => ({
        ...[SUPPORT_LINE, SPARE].find((n) => n.phone_number_id === phone_number_id)!,
        ...body,
      }),
    );
    await renderWithNumbers([SUPPORT_LINE, SPARE]);

    // What `set_phone_number_agent` does: a write on the number, through the store.
    await act(async () => {
      await phoneNumbersActions.attach("pn_spare", "a_support");
    });
    await waitFor(() =>
      expect(
        (page.getData!().data.phone_numbers as Array<{ phone_number_id: string }>).map(
          (n) => n.phone_number_id,
        ),
      ).toEqual(["pn_support", "pn_spare"]),
    );
    await act(async () => {
      await phoneNumbersActions.detach("pn_support");
    });
    await waitFor(() =>
      expect(
        (page.getData!().data.phone_numbers as Array<{ phone_number_id: string }>).map(
          (n) => n.phone_number_id,
        ),
      ).toEqual(["pn_spare"]),
    );
    expect(page.getData!().data.is_dirty).toBe(false);
    expect(updateAgent).not.toHaveBeenCalled();
  });
});

describe("/app/agents/[id] — the size of the page state", () => {
  // On 2026-12-14 this page's state was 78 to 85 KB per read and overflowed
  // Aj's context. These tests hold what the lists added since then cost.
  const uuid = (n: number) => `${String(n).padStart(8, "0")}-0000-4000-8000-000000000000`;
  const sentence = (chars: number) =>
    "Looks up, creates or changes one record in the connected system and returns it as JSON. "
      .repeat(Math.ceil(chars / 88))
      .slice(0, chars);

  /** An MCP server as they come: a dozen or more tools, each with a
   *  description of a few hundred characters and an input schema. */
  const server = (i: number, toolCount: number): ApiMcpConnection =>
    mcpConnection({
      mcp_connection_id: uuid(1000 + i),
      name: `MCP server ${i}`,
      mcp_url: `https://mcp-${i}.example.com/mcp`,
      selected_tools: Array.from({ length: toolCount }, (_, t) => ({
        name: `server_${i}_do_thing_${t}`,
        description: `MCPDESC: ${sentence(400)}`,
        input_schema: {
          type: "object",
          properties: {
            query: { type: "string", description: sentence(120) },
            limit: { type: "integer", description: sentence(80) },
          },
          required: ["query"],
        },
      })),
    });
  const PRODUCTS = INTEGRATION_TYPES.map((t) => t.type);
  const account = (i: number): ApiIntegration =>
    integration({
      integration_id: uuid(2000 + i),
      type: PRODUCTS[i % PRODUCTS.length],
      provider: PRODUCTS[i % PRODUCTS.length] === "outlook" ? "microsoft" : "google",
      account: `person.${i}@example-company.com`,
      granted_scopes: [
        "https://www.googleapis.com/auth/gmail.readonly",
        "https://www.googleapis.com/auth/gmail.modify",
        "https://www.googleapis.com/auth/userinfo.email",
        "openid",
      ],
      access: i % 3 === 0 ? ["read"] : ["read", "write"],
    });
  const fileSystem = (i: number): ApiFilesystem => ({
    filesystem_id: uuid(3000 + i),
    org_id: "o1",
    name: `Memory ${i}`,
    description: sentence(140),
    created_at: 1,
    updated_at: 1,
  });
  const MODELS = [
    ...Array.from({ length: 12 }, (_, i) => llm(`chat-model-${i}`, { model_provider: "anthropic" })),
    llm("gpt-realtime", { is_realtime: true }),
    llm("gpt-realtime-mini", { is_realtime: true }),
  ];
  const ATTACHED_TOOLS = Array.from({ length: 5 }, (_, i) => ({
    ...builtInTool(`attached_tool_${i}`, "Gmail"),
    description: sentence(500),
  }));
  const LONG_PROMPT = `${sentence(1500)}\n\nUse integration ${uuid(2001)} for mail.`;

  const sizeOf = (value: unknown) => JSON.stringify(value).length;
  /** The fields this page gained for MCP connections, integrations, voices and numbers. */
  const ADDED_KEYS = [
    "available_realtime_voices",
    "attached_mcp_connections",
    "available_mcp_connections",
    "available_mcp_connections_total",
    "attached_integrations",
    "available_integrations",
    "available_integrations_total",
    "phone_numbers",
    "phone_numbers_loading",
    "phone_numbers_error",
  ];
  const addedSize = (data: Record<string, unknown>) =>
    sizeOf(Object.fromEntries(ADDED_KEYS.filter((k) => k in data).map((k) => [k, data[k]])));

  async function renderOrganization(o: {
    servers: ApiMcpConnection[];
    accounts: ApiIntegration[];
    numbers: ApiPhoneNumber[];
    attachedServers: string[];
  }) {
    listAgents.mockResolvedValue({
      agents: [
        {
          ...SUPPORT,
          prompt: LONG_PROMPT,
          model_id: "gpt-realtime",
          realtime_voice: "sage",
          tools: ATTACHED_TOOLS.map((t) => t.tool_id),
          mcp_connections: o.attachedServers,
        },
      ],
    });
    listDefaultTools.mockResolvedValue({ tools: ATTACHED_TOOLS });
    listModels.mockResolvedValue({ models: MODELS });
    listMcpConnections.mockResolvedValue({ mcp_connections: o.servers });
    listIntegrations.mockResolvedValue({ integrations: o.accounts });
    listPhoneNumbers.mockResolvedValue({ phone_numbers: o.numbers });
    useFilesystemsStore.setState({
      data: Array.from({ length: 5 }, (_, i) => fileSystem(i)),
      loaded: true,
    });
    await renderPage();
    await waitFor(() => {
      const { data } = page.getData!();
      expect(data.available_models).toHaveLength(MODELS.length);
      expect(data.available_mcp_connections).toHaveLength(Math.min(o.servers.length, 50));
      expect(data.available_integrations).toHaveLength(Math.min(o.accounts.length, 50));
      expect(data.phone_numbers_loading).toBe(false);
      expect(data.attached_tools).toHaveLength(5);
      expect((data.attached_tools as Array<{ name: string | null }>)[0].name).not.toBeNull();
    });
    return page.getData!();
  }

  it("stays small for an organization with realistic lists", async () => {
    const servers = Array.from({ length: 6 }, (_, i) => server(i, 14));
    const accounts = Array.from({ length: 8 }, (_, i) => account(i));
    const numbers = [
      phoneNumber({ phone_number_id: uuid(4000), phone_number: "+61400000001" }),
      phoneNumber({ phone_number_id: uuid(4001), phone_number: "+61400000002", friendly_name: "After hours" }),
      ...Array.from({ length: 5 }, (_, i) =>
        phoneNumber({ phone_number_id: uuid(4100 + i), phone_number: `+6140000010${i}`, agent_id: null }),
      ),
    ];
    // What the API rows behind those lists weigh: this is what must not be passed on.
    expect(sizeOf(servers)).toBeGreaterThan(60_000);

    const result = await renderOrganization({
      servers,
      accounts,
      numbers,
      attachedServers: [servers[0].mcp_connection_id, servers[3].mcp_connection_id],
    });
    const { data } = result;

    expect(data.attached_integrations).toEqual([uuid(2001)]);
    expect(data.phone_numbers).toHaveLength(2);
    // Measured 2026-12-16, in characters of JSON. The whole state: 14,144.
    // The fields added for MCP connections, integrations, voices and phone
    // numbers are 4,467 of it: 6 connections 1,669, 8 integrations 1,471,
    // the 10 voices 520, 2 phone numbers 476, and the ids and flags. The
    // other 9,677 are a 1,500-character prompt, five attached tools with
    // their descriptions, 14 models, five filesystems and the note. With
    // the actions (get_page_data) it is 29,009. With two models per agent
    // (set_voice_model_id, `default_models`, the note): 14,413 and 30,140.
    // With the sections as tabs (2026-12-30): 14,629 and 31,073.
    expect(sizeOf(data.available_mcp_connections)).toBeLessThan(2_000);
    expect(sizeOf(data.available_integrations)).toBeLessThan(1_800);
    expect(sizeOf(data.phone_numbers)).toBeLessThan(600);
    expect(sizeOf(data.available_realtime_voices)).toBeLessThan(600);
    expect(addedSize(data)).toBeLessThan(5_000);
    expect(sizeOf(data)).toBeLessThan(16_000);
    expect(sizeOf(result)).toBeLessThan(32_000);
    // No tool description or schema of an MCP server, no scope, no credential.
    const sent = JSON.stringify(result);
    expect(sent).not.toMatch(/MCPDESC|input_schema|googleapis|ACCESS-TOKEN|AC-ACCOUNT-SID/);
  });

  it("stays bounded for an organization with far more of everything than the lists show", async () => {
    const servers = Array.from({ length: 120 }, (_, i) => server(i, 40));
    const accounts = Array.from({ length: 120 }, (_, i) => account(i));
    const numbers = Array.from({ length: 60 }, (_, i) =>
      phoneNumber({
        phone_number_id: uuid(4000 + i),
        phone_number: `+614000${String(i).padStart(5, "0")}`,
        friendly_name: `Line ${i}`,
        // Three answer for this agent; the rest belong to others or to nobody.
        agent_id: i < 3 ? "a_support" : i % 2 ? "a_other" : null,
      }),
    );
    expect(sizeOf(servers)).toBeGreaterThan(3_000_000);

    const result = await renderOrganization({
      servers,
      accounts,
      numbers,
      // The last two rows of the API's list: still shown, at the front.
      attachedServers: [servers[119].mcp_connection_id, servers[118].mcp_connection_id],
    });
    const { data } = result;

    // Measured 2026-12-16: the added fields are 25,119 characters at their
    // largest (50 MCP connections 14,245, 50 integrations 9,253) and the
    // whole state 34,954 (35,223 with two models per agent, 35,439 with the
    // sections as tabs), where the API
    // rows behind them are over 3 MB.
    expect(sizeOf(data.available_mcp_connections)).toBeLessThan(16_000);
    expect(sizeOf(data.available_integrations)).toBeLessThan(10_500);
    expect(addedSize(data)).toBeLessThan(28_000);
    expect(sizeOf(data)).toBeLessThan(38_000);
    expect(data.available_mcp_connections).toHaveLength(50);
    expect(data.available_mcp_connections_total).toBe(120);
    expect(data.available_integrations).toHaveLength(50);
    expect(data.available_integrations_total).toBe(120);
    expect(data.phone_numbers).toHaveLength(3);
    const shown = (data.available_mcp_connections as Array<{ mcp_connection_id: string }>).map(
      (c) => c.mcp_connection_id,
    );
    expect(shown.slice(0, 2)).toEqual([servers[118].mcp_connection_id, servers[119].mcp_connection_id]);
    // The integration the prompt mentions is among the 50 too.
    expect(
      (data.available_integrations as Array<{ integration_id: string }>)[0].integration_id,
    ).toBe(uuid(2001));
    // A server's 40 tools are one line, however many there are.
    for (const row of data.available_mcp_connections as Array<{ selected_tool_names: string }>) {
      expect(row.selected_tool_names.length).toBeLessThanOrEqual(135);
      expect(row.selected_tool_names).toMatch(/ and \d+ more$/);
    }
  });
});

// --- Two models per agent --------------------------------------------------------

describe("/app/agents/[id] — the Messaging model and Voice model selectors", () => {
  const MODELS = [
    llm("gpt-4.1"),
    llm("gpt-5"),
    llm("claude-sonnet", { model_provider: "anthropic" }),
    llm("gpt-realtime-2.1", { is_realtime: true }),
    llm("gpt-realtime-mini", { is_realtime: true }),
    llm("gpt-3.5-turbo", { is_decommissioned: true }),
    llm("gpt-realtime-old", { is_realtime: true, is_decommissioned: true }),
  ];
  const DEFAULTS = { model_id: "gpt-4.1", voice_model_id: "gpt-realtime-2.1" };
  const TEXT_AGENT: ApiAgent = { ...SUPPORT, model_id: "gpt-5" };
  const draft = () => useAgentBuilderStore.getState().form!;

  async function renderBuilder(
    agent: ApiAgent = TEXT_AGENT,
    // null: an API that does not send `defaults` yet.
    defaults: typeof DEFAULTS | null = DEFAULTS,
  ) {
    listAgents.mockResolvedValue({ agents: [agent] });
    listModels.mockResolvedValue(defaults ? { models: MODELS, defaults } : { models: MODELS });
    serverSavesAgent(agent);
    await renderPage();
    await waitFor(() => expect(useModelsStore.getState().loaded).toBe(true));
  }

  const messagingSelect = () => screen.getByRole("combobox", { name: "Messaging model" });
  const voiceSelect = () => screen.getByRole("combobox", { name: "Voice model" });

  /** Opens a selector and returns the text of its options, in order. */
  async function optionsOf(trigger: HTMLElement) {
    fireEvent.click(trigger);
    await screen.findAllByRole("option");
    return screen.getAllByRole("option").map((o) => o.textContent);
  }

  /** Picks the option whose text starts with `label` in the selector that is open. */
  async function pick(label: string) {
    const option = screen
      .getAllByRole("option")
      .find((o) => (o.textContent ?? "").startsWith(label));
    if (!option) throw new Error(`no option starting with "${label}"`);
    // base-ui only commits a click on the highlighted option; hover first.
    fireEvent.mouseMove(option);
    fireEvent.click(option);
    await waitFor(() => expect(screen.queryAllByRole("option")).toHaveLength(0));
  }

  it("lists the models that are not voice models under Messaging model", async () => {
    await renderBuilder();

    expect(messagingSelect()).toHaveTextContent("gpt-5");
    expect(await optionsOf(messagingSelect())).toEqual([
      "gpt-4.1 (openai)",
      "gpt-5 (openai)",
      "claude-sonnet (anthropic)",
    ]);
  });

  it("lists the platform default first and then the voice models under Voice model", async () => {
    await renderBuilder();

    // No voice model of its own: the platform default, named.
    expect(voiceSelect()).toHaveTextContent("Default (gpt-realtime-2.1)");
    expect(await optionsOf(voiceSelect())).toEqual([
      "Default (gpt-realtime-2.1)",
      "gpt-realtime-2.1 (openai)",
      "gpt-realtime-mini (openai)",
    ]);
  });

  it("says just 'Default' while the API does not name its defaults", async () => {
    await renderBuilder({ ...SUPPORT, model_id: null }, null);

    expect(useModelDefaultsStore.getState().defaults).toBeNull();
    // "Default" with no model in brackets (the trigger also holds its arrow).
    expect(messagingSelect()).toHaveTextContent(/^Default(?! \()/);
    expect(voiceSelect()).toHaveTextContent(/^Default(?! \()/);
    expect(await optionsOf(voiceSelect())).toEqual([
      "Default",
      "gpt-realtime-2.1 (openai)",
      "gpt-realtime-mini (openai)",
    ]);
    // Both sessions can still be started.
    expect(screen.getByRole("button", { name: "Chat" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Voice call" })).toBeEnabled();
  });

  it("names the default messaging model for an agent that has none", async () => {
    await renderBuilder({ ...SUPPORT, model_id: null });
    expect(messagingSelect()).toHaveTextContent("Default (gpt-4.1)");
  });

  it("saves a picked voice model as voice_model_id, and the default as null", async () => {
    await renderBuilder();

    await optionsOf(voiceSelect());
    await pick("gpt-realtime-mini");
    expect(draft().voice_model_id).toBe("gpt-realtime-mini");
    expect(draft().model_id).toBe("gpt-5");
    expect(voiceSelect()).toHaveTextContent("gpt-realtime-mini");

    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(updateAgent).toHaveBeenCalledTimes(1));
    expect(updateAgent).toHaveBeenLastCalledWith("a_support", { voice_model_id: "gpt-realtime-mini" });
    await waitFor(() => expect(useAgentBuilderStore.getState().isDirty()).toBe(false));

    // Back to the platform default.
    await optionsOf(voiceSelect());
    await pick("Default");
    expect(draft().voice_model_id).toBeNull();
    expect(voiceSelect()).toHaveTextContent("Default (gpt-realtime-2.1)");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(updateAgent).toHaveBeenCalledTimes(2));
    expect(updateAgent).toHaveBeenLastCalledWith("a_support", { voice_model_id: null });
  });

  it("saves a picked messaging model as model_id, leaving the voice model alone", async () => {
    await renderBuilder({ ...TEXT_AGENT, voice_model_id: "gpt-realtime-mini" });

    await optionsOf(messagingSelect());
    await pick("claude-sonnet");
    expect(draft().model_id).toBe("claude-sonnet");
    expect(draft().voice_model_id).toBe("gpt-realtime-mini");

    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(updateAgent).toHaveBeenCalledTimes(1));
    expect(updateAgent).toHaveBeenCalledWith("a_support", { model_id: "claude-sonnet" });
  });

  it("hides decommissioned models in both selectors, and shows no warning", async () => {
    await renderBuilder({ ...TEXT_AGENT, voice_model_id: "gpt-realtime-mini" });

    expect((await optionsOf(messagingSelect())).join("|")).not.toMatch(/gpt-3\.5-turbo|decommissioned/);
    await pick("gpt-5");
    expect((await optionsOf(voiceSelect())).join("|")).not.toMatch(/gpt-realtime-old|decommissioned/);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("keeps a decommissioned messaging model as the current value, labelled, with the warning", async () => {
    await renderBuilder({ ...SUPPORT, model_id: "gpt-3.5-turbo" });

    expect(messagingSelect()).toHaveTextContent("gpt-3.5-turbo");
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("gpt-3.5-turbo has been shut down by its provider.");
    expect(alert).toHaveTextContent("choose another messaging model");
    expect(await optionsOf(messagingSelect())).toEqual([
      "gpt-4.1 (openai)",
      "gpt-5 (openai)",
      "claude-sonnet (anthropic)",
      "gpt-3.5-turbo (openai, decommissioned)",
    ]);
    // Moving off it removes the warning, and the dead model from the list.
    await pick("gpt-5");
    await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument());
    expect((await optionsOf(messagingSelect())).join("|")).not.toContain("gpt-3.5-turbo");
  });

  it("keeps a decommissioned voice model as the current value, labelled, with the warning", async () => {
    await renderBuilder({ ...TEXT_AGENT, voice_model_id: "gpt-realtime-old" });

    expect(voiceSelect()).toHaveTextContent("gpt-realtime-old");
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("gpt-realtime-old has been shut down by its provider.");
    expect(alert).toHaveTextContent("Voice calls with this agent fail until you choose another voice model.");
    expect(await optionsOf(voiceSelect())).toEqual([
      "Default (gpt-realtime-2.1)",
      "gpt-realtime-2.1 (openai)",
      "gpt-realtime-mini (openai)",
      "gpt-realtime-old (openai, decommissioned)",
    ]);
    await pick("Default");
    await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument());
    expect((await optionsOf(voiceSelect())).join("|")).not.toContain("gpt-realtime-old");
  });

  it("shows the voice picker under the voice model for an agent on a text model, and no realtime banner", async () => {
    await renderBuilder({ ...TEXT_AGENT, realtime_voice: "sage" });

    const picker = screen.getByTestId("voice-picker");
    expect(picker).toHaveAttribute("data-value", "sage");
    // Under the Voice model selector, in the same section.
    expect(
      voiceSelect().compareDocumentPosition(picker) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    fireEvent.click(picker);
    expect(draft().realtime_voice).toBe("marin");

    expect(screen.queryByText(/This is a realtime model/)).not.toBeInTheDocument();
    expect(screen.queryByText(/only available through voice/)).not.toBeInTheDocument();
    expect(screen.queryByText("LLM that powers this agent.")).not.toBeInTheDocument();
    expect(
      screen.getByText(
        "The model that answers in text and the model that runs voice calls. Every agent can do both.",
      ),
    ).toBeInTheDocument();
  });

  describe("an agent saved before it had a voice model (voice row in model_id)", () => {
    const LEGACY: ApiAgent = { ...SUPPORT, model_id: "gpt-realtime-mini" };

    it("shows its voice row under Voice model and the default under Messaging model, without unsaved changes", async () => {
      await renderBuilder(LEGACY);

      expect(voiceSelect()).toHaveTextContent("gpt-realtime-mini");
      expect(messagingSelect()).toHaveTextContent("Default (gpt-4.1)");
      // The voice row is not offered as a messaging model.
      expect((await optionsOf(messagingSelect())).join("|")).not.toContain("realtime");
      fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });

      expect(useAgentBuilderStore.getState().isDirty()).toBe(false);
      expect(screen.queryByText("Unsaved changes")).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
      expect(updateAgent).not.toHaveBeenCalled();
      // Aj sees the same two models.
      expect(page.getData!().data).toMatchObject({
        is_dirty: false,
        draft: { model_id: null, voice_model_id: "gpt-realtime-mini" },
      });
    });

    it("sends both models when the messaging model is changed, so the voice model is kept", async () => {
      await renderBuilder(LEGACY);

      await optionsOf(messagingSelect());
      await pick("gpt-5");
      expect(voiceSelect()).toHaveTextContent("gpt-realtime-mini");

      fireEvent.click(screen.getByRole("button", { name: "Save" }));
      await waitFor(() => expect(updateAgent).toHaveBeenCalledTimes(1));
      expect(updateAgent).toHaveBeenCalledWith("a_support", {
        model_id: "gpt-5",
        voice_model_id: "gpt-realtime-mini",
      });
      await waitFor(() => expect(useAgentBuilderStore.getState().isDirty()).toBe(false));
      expect(messagingSelect()).toHaveTextContent("gpt-5");
      expect(voiceSelect()).toHaveTextContent("gpt-realtime-mini");
    });

    it("sends both models when the voice model is changed, so the old row leaves model_id", async () => {
      await renderBuilder(LEGACY);

      await optionsOf(voiceSelect());
      await pick("Default");

      fireEvent.click(screen.getByRole("button", { name: "Save" }));
      await waitFor(() => expect(updateAgent).toHaveBeenCalledTimes(1));
      expect(updateAgent).toHaveBeenCalledWith("a_support", {
        model_id: "gpt-4.1",
        voice_model_id: null,
      });
    });

    it("tells Aj both fields were saved", async () => {
      await renderBuilder(LEGACY);

      expect(await doPageAction("set_model_id", { value: "gpt-5" })).toEqual({ ok: true });
      expect(await doPageAction("save", {})).toEqual({
        ok: true,
        saved: true,
        saved_fields: ["model_id", "voice_model_id"],
      });
      expect(updateAgent).toHaveBeenCalledWith("a_support", {
        model_id: "gpt-5",
        voice_model_id: "gpt-realtime-mini",
      });
    });
  });
});

describe("/app/agents/[id] — Chat and Voice call are both offered", () => {
  const MODELS = [llm("gpt-5"), llm("gpt-realtime", { is_realtime: true })];

  async function renderBuilder(agent: ApiAgent) {
    listAgents.mockResolvedValue({ agents: [agent] });
    listModels.mockResolvedValue({ models: MODELS });
    await renderPage();
    await waitFor(() => expect(useModelsStore.getState().loaded).toBe(true));
  }

  it.each([
    ["on a text model", { ...SUPPORT, model_id: "gpt-5" }],
    ["with a voice row in model_id", { ...SUPPORT, model_id: "gpt-realtime" }],
    ["with both models", { ...SUPPORT, model_id: "gpt-5", voice_model_id: "gpt-realtime" }],
    ["with no model at all", { ...SUPPORT, model_id: null }],
  ] as Array<[string, ApiAgent]>)("shows both buttons for an agent %s", async (_label, agent) => {
    await renderBuilder(agent);

    expect(screen.getByRole("button", { name: "Chat" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Voice call" })).toBeEnabled();
    expect(screen.queryByTestId("start-session-dialog")).not.toBeInTheDocument();
  });

  it("starts a chat from the Chat button: the kind is what was clicked, not the model", async () => {
    // An agent whose model_id is a voice row used to get "Voice call" only.
    await renderBuilder({ ...SUPPORT, model_id: "gpt-realtime" });

    fireEvent.click(screen.getByRole("button", { name: "Chat" }));
    expect(screen.getByTestId("start-session-dialog")).toHaveAttribute("data-kind", "chat");

    fireEvent.click(screen.getByRole("button", { name: "Start session" }));
    const dialog = await screen.findByTestId("chat-session-dialog");
    expect(dialog).toHaveAttribute("data-agent-id", "a_support");
    // A text chat: no call until the user asks for one in the chat.
    expect(dialog).toHaveAttribute("data-start-in-call", "false");
    expect(screen.queryByTestId("start-session-dialog")).not.toBeInTheDocument();
  });

  it("Voice call opens the same chat dialog straight into a call, also for an agent on a text model", async () => {
    await renderBuilder({ ...SUPPORT, model_id: "gpt-5", agent_speaks_first: true });

    fireEvent.click(screen.getByRole("button", { name: "Voice call" }));
    expect(screen.getByTestId("start-session-dialog")).toHaveAttribute("data-kind", "voice");

    fireEvent.click(screen.getByRole("button", { name: "Start session" }));
    // The chat dialog, told to start a call; there is no separate voice dialog.
    const dialog = await screen.findByTestId("chat-session-dialog");
    expect(screen.getAllByTestId("chat-session-dialog")).toHaveLength(1);
    expect(dialog).toHaveAttribute("data-agent-id", "a_support");
    expect(dialog).toHaveAttribute("data-start-in-call", "true");
    // It gets the session's arguments and the agent's settings like a chat does.
    expect(dialog).toHaveAttribute("data-agent-speaks-first", "true");
    expect(dialog).toHaveAttribute(
      "data-session",
      JSON.stringify({ promptArgs: {}, userDefined: {} }),
    );
    expect(screen.queryByTestId("start-session-dialog")).not.toBeInTheDocument();
  });

  it("opens in text again when Chat is clicked after a voice call was closed", async () => {
    await renderBuilder({ ...SUPPORT, model_id: "gpt-5" });

    fireEvent.click(screen.getByRole("button", { name: "Voice call" }));
    fireEvent.click(screen.getByRole("button", { name: "Start session" }));
    expect(await screen.findByTestId("chat-session-dialog")).toHaveAttribute(
      "data-start-in-call",
      "true",
    );
    // Closing unmounts the dialog (and with it the call: see the dialog's own tests).
    fireEvent.click(screen.getByRole("button", { name: "Close session" }));
    await waitFor(() =>
      expect(screen.queryByTestId("chat-session-dialog")).not.toBeInTheDocument(),
    );

    fireEvent.click(screen.getByRole("button", { name: "Chat" }));
    fireEvent.click(screen.getByRole("button", { name: "Start session" }));
    expect(await screen.findByTestId("chat-session-dialog")).toHaveAttribute(
      "data-start-in-call",
      "false",
    );
  });

  it("disables both while there are unsaved changes", async () => {
    await renderBuilder({ ...SUPPORT, model_id: "gpt-5" });

    act(() => useAgentBuilderStore.getState().setField("prompt", "Changed."));

    await waitFor(() => expect(screen.getByRole("button", { name: "Chat" })).toBeDisabled());
    expect(screen.getByRole("button", { name: "Voice call" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Chat" }).parentElement).toHaveAttribute(
      "title",
      "Save changes to start a session",
    );
  });
});

describe("/app/agents/[id] — Aj's two models: set_model_id and set_voice_model_id", () => {
  const MODELS = [
    llm("gpt-5"),
    llm("claude-sonnet", { model_provider: "anthropic" }),
    llm("gpt-realtime-2.1", { is_realtime: true }),
    llm("gpt-realtime-mini", { is_realtime: true }),
    llm("gpt-realtime-old", { is_realtime: true, is_decommissioned: true }),
  ];
  const DEFAULTS = { model_id: "gpt-5", voice_model_id: "gpt-realtime-2.1" };
  const AGENT: ApiAgent = { ...SUPPORT, model_id: "gpt-5" };
  const draft = () => useAgentBuilderStore.getState().form!;

  async function renderBuilder(
    agent: ApiAgent = AGENT,
    // null: an API that does not send `defaults` yet.
    defaults: typeof DEFAULTS | null = DEFAULTS,
  ) {
    listAgents.mockResolvedValue({ agents: [agent] });
    listModels.mockResolvedValue(defaults ? { models: MODELS, defaults } : { models: MODELS });
    serverSavesAgent(agent);
    await renderPage();
    await waitFor(() => expect(page.getData!().data.available_models).toHaveLength(4));
  }

  it("shows Aj both models of the draft, the platform defaults and which model is which", async () => {
    await renderBuilder({ ...AGENT, voice_model_id: "gpt-realtime-mini" });

    const { data, actions } = page.getData!();
    expect(data.draft).toMatchObject({ model_id: "gpt-5", voice_model_id: "gpt-realtime-mini" });
    expect(data.default_models).toEqual(DEFAULTS);
    expect(data.available_models).toEqual([
      { model: "gpt-5", model_provider: "openai", kind: "messaging" },
      { model: "claude-sonnet", model_provider: "anthropic", kind: "messaging" },
      { model: "gpt-realtime-2.1", model_provider: "openai", kind: "voice" },
      { model: "gpt-realtime-mini", model_provider: "openai", kind: "voice" },
    ]);
    const note = String(data.note);
    expect(note).toContain("`draft.model_id` is the messaging model");
    expect(note).toContain("`draft.voice_model_id` the voice model");
    expect(note).toContain("null in either means the platform default");

    // The two actions sit side by side and say which model each one is.
    const keys = Object.keys(actions);
    expect(keys.indexOf("set_voice_model_id")).toBe(keys.indexOf("set_model_id") + 1);
    expect(actions.set_model_id.description).toContain("messaging model (`draft.model_id`)");
    expect(actions.set_model_id.description).toContain("set_voice_model_id");
    expect(actions.set_voice_model_id.description).toContain("voice model (`draft.voice_model_id`)");
    expect(actions.set_voice_model_id.description).toContain("Only changes the draft; call save.");
    const schema = JSON.parse(JSON.stringify(actions.set_voice_model_id.argsSchema));
    expect(schema.required).toEqual(["value"]);
    expect(schema.additionalProperties).toBe(false);
    expect(JSON.stringify(schema.properties.value)).toContain("null");
    expect(JSON.stringify(page.getData!())).not.toMatch(/is_realtime|realtime model/);
  });

  it("has no defaults to show on an API that does not send them", async () => {
    await renderBuilder(AGENT, null);
    expect(page.getData!().data.default_models).toBeNull();
    expect(page.getData!().data.draft).toMatchObject({ model_id: "gpt-5", voice_model_id: null });
  });

  it("sets the draft's voice model, and save stores it", async () => {
    await renderBuilder();

    expect(await doPageAction("set_voice_model_id", { value: "gpt-realtime-mini" })).toEqual({
      ok: true,
      changed: true,
      voice_model_id: "gpt-realtime-mini",
    });
    expect(draft().voice_model_id).toBe("gpt-realtime-mini");
    expect(draft().model_id).toBe("gpt-5");
    await waitFor(() => expect(page.getData!().data.is_dirty).toBe(true));
    // The selector a person uses shows what Aj did.
    expect(screen.getByRole("combobox", { name: "Voice model" })).toHaveTextContent(
      "gpt-realtime-mini",
    );

    expect(await doPageAction("save", {})).toEqual({
      ok: true,
      saved: true,
      saved_fields: ["voice_model_id"],
    });
    expect(updateAgent).toHaveBeenCalledWith("a_support", { voice_model_id: "gpt-realtime-mini" });
  });

  it("takes null for the platform default, and saves it as null", async () => {
    await renderBuilder({ ...AGENT, voice_model_id: "gpt-realtime-mini" });

    expect(await doPageAction("set_voice_model_id", { value: null })).toEqual({
      ok: true,
      changed: true,
      voice_model_id: null,
    });
    expect(await doPageAction("set_voice_model_id", { value: null })).toEqual({
      ok: true,
      changed: false,
      voice_model_id: null,
    });
    expect(draft().voice_model_id).toBeNull();

    expect(await doPageAction("save", {})).toMatchObject({ ok: true, saved_fields: ["voice_model_id"] });
    expect(updateAgent).toHaveBeenCalledWith("a_support", { voice_model_id: null });
  });

  it("rejects a messaging model, a model that does not exist and a call without a value", async () => {
    await renderBuilder();

    expect(await doPageAction("set_voice_model_id", { value: "claude-sonnet" })).toEqual({
      ok: false,
      error:
        '"claude-sonnet" is a messaging model, not a voice model. Nothing was changed. `value` must be a model with kind "voice" in `available_models`, or null for the platform default. A messaging model is set with set_model_id.',
    });
    expect(await doPageAction("set_voice_model_id", { value: "gpt-made-up" })).toEqual({
      ok: false,
      error:
        '"gpt-made-up" is not a model the platform has. Nothing was changed. `value` must be a model with kind "voice" in `available_models`, or null for the platform default.',
    });
    for (const args of [{}, { value: "" }, { value: 3 }, { value: "gpt-realtime-mini", extra: true }]) {
      expect(await doPageAction("set_voice_model_id", args)).toMatchObject({ ok: false });
    }
    expect(draft().voice_model_id).toBeNull();
    expect(useAgentBuilderStore.getState().isDirty()).toBe(false);
  });

  it("rejects a voice model that has been shut down, unless it is the saved one", async () => {
    await renderBuilder();
    const refused = await callAction("set_voice_model_id", { value: "gpt-realtime-old" });
    expect(refused.ok).toBe(false);
    expect(refused.error).toContain('"gpt-realtime-old" has been shut down by its provider');
    expect(draft().voice_model_id).toBeNull();
  });

  it("lets a shut-down voice model that is the saved one be put back", async () => {
    await renderBuilder({ ...AGENT, voice_model_id: "gpt-realtime-old" });
    await doPageAction("set_voice_model_id", { value: null });
    expect(await doPageAction("set_voice_model_id", { value: "gpt-realtime-old" })).toEqual({
      ok: true,
      changed: true,
      voice_model_id: "gpt-realtime-old",
    });
    expect(useAgentBuilderStore.getState().isDirty()).toBe(false);
  });

  it("does not call a model 'not a voice model' when the models failed to load", async () => {
    await renderBuilder();
    act(() => useModelsStore.getState().reset());
    listModels.mockRejectedValue(new Error("Network down"));

    expect(await doPageAction("set_voice_model_id", { value: "gpt-realtime-mini" })).toEqual({
      ok: false,
      error:
        'The list of models could not be loaded (Network down), so it cannot be checked that "gpt-realtime-mini" is a voice model. Nothing was changed; try again.',
    });
    // The default needs no list.
    expect(await doPageAction("set_voice_model_id", { value: null })).toMatchObject({ ok: true });
  });

  it("refuses a voice model as the messaging model, and says which action takes it", async () => {
    await renderBuilder();

    expect(await doPageAction("set_model_id", { value: "gpt-realtime-mini" })).toEqual({
      ok: false,
      error:
        '"gpt-realtime-mini" is a voice model, so it cannot be the messaging model. Nothing was changed. Set it as the voice model with set_voice_model_id; set_model_id takes a model with kind "messaging" in `available_models`.',
    });
    expect(draft().model_id).toBe("gpt-5");
    expect(useAgentBuilderStore.getState().isDirty()).toBe(false);

    // A messaging model is set as before.
    expect(await doPageAction("set_model_id", { value: "claude-sonnet" })).toEqual({ ok: true });
    expect(draft().model_id).toBe("claude-sonnet");
  });

  it("sets both models through the same handler, before a re-render", async () => {
    await renderBuilder();

    const handler = page.doAction!;
    await handler("set_model_id", { value: "claude-sonnet" });
    await handler("set_voice_model_id", { value: "gpt-realtime-mini" });
    await handler("set_realtime_voice", { value: "echo" });
    expect(await handler("save", {})).toEqual({
      ok: true,
      saved: true,
      saved_fields: ["realtime_voice", "model_id", "voice_model_id"],
    });
    expect(updateAgent).toHaveBeenCalledWith("a_support", {
      model_id: "claude-sonnet",
      voice_model_id: "gpt-realtime-mini",
      realtime_voice: "echo",
    });
  });
});

// --- One section at a time ---------------------------------------------------------

describe("/app/agents/[id] — the sections are tabs", () => {
  const TAB_LABELS = [
    "Models",
    "Prompt",
    "Tools",
    "Filesystems",
    "Schedules",
    "Phone numbers",
    "MCP",
    "Settings",
  ];
  const tabNames = () => screen.getAllByRole("tab").map((t) => t.textContent);
  const selectedTab = () =>
    screen.getAllByRole("tab").find((t) => t.getAttribute("aria-selected") === "true")?.textContent;
  /** The headings a person can see: those of the one open panel. */
  const visibleHeadings = () => screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent);
  const draft = () => useAgentBuilderStore.getState().form!;

  it("shows one section at a time and opens on Models", async () => {
    await renderPage();

    expect(tabNames()).toEqual(TAB_LABELS);
    expect(selectedTab()).toBe("Models");
    expect(visibleHeadings()).toEqual(["Models"]);
    expect(screen.getAllByRole("tabpanel")).toHaveLength(1);
    expect(window.location.search).toBe("");
  });

  it("moves to the section of the tab a person clicks, and keeps it in the URL", async () => {
    await renderPage();

    openTab("Prompt");
    expect(selectedTab()).toBe("Prompt");
    expect(visibleHeadings()).toEqual(["System prompt"]);
    expect(window.location.search).toBe("?tab=prompt");

    // Settings holds the two sections that have no list of their own.
    openTab("Settings");
    expect(visibleHeadings()).toEqual(["Configuration", "Danger zone"]);
    expect(window.location.search).toBe("?tab=settings");

    // The first tab is the plain URL.
    openTab("Models");
    expect(visibleHeadings()).toEqual(["Models"]);
    expect(window.location.search).toBe("");
  });

  it("opens on the tab the URL names", async () => {
    window.history.replaceState(null, "", "/app/agents/a_support?tab=mcp");
    await renderPage();
    expect(selectedTab()).toBe("MCP");
    expect(visibleHeadings()).toEqual(["MCP connections"]);
    expect(page.getData!().data.visible_tab).toBe("mcp");
  });

  it("opens on Models for a tab name it does not know", async () => {
    window.history.replaceState(null, "", "/app/agents/a_support?tab=nonsense");
    await renderPage();
    expect(selectedTab()).toBe("Models");
    expect(page.getData!().data.visible_tab).toBe("models");
  });

  it("keeps the other parameters of the URL when the tab changes", async () => {
    window.history.replaceState(null, "", "/app/agents/a_support?from=stage#top");
    await renderPage();

    openTab("Tools");
    expect(`${window.location.search}${window.location.hash}`).toBe("?from=stage&tab=tools#top");
    openTab("Models");
    expect(`${window.location.search}${window.location.hash}`).toBe("?from=stage#top");
  });

  it("counts what a tab holds beside its label, and shows no zero", async () => {
    listAgents.mockResolvedValue({
      agents: [{ ...SUPPORT, tools: ["get_time", "think"], mcp_connections: ["mcp_linear", "mcp_gone"] }],
    });
    // Only one of the two attached connection ids still exists.
    listMcpConnections.mockResolvedValue({ mcp_connections: [mcpConnection()] });
    listSchedules.mockResolvedValue({
      schedules: [
        {
          schedule_id: "s_1",
          org_id: "o1",
          agent_id: "a_support",
          name: null,
          schedule_expression: "rate(1 hour)",
          timezone: "Australia/Melbourne",
          enabled: true,
          prompt_args: null,
          message: null,
          created_by: "u1",
          client_id: "c1",
          created_at: 1,
          updated_at: 1,
          run_count: 0,
          last_run_at: null,
          last_status: null,
          last_error: null,
          last_context_id: null,
        } as ApiSchedule,
      ],
    });
    listPhoneNumbers.mockResolvedValue({
      phone_numbers: [
        phoneNumber({ phone_number_id: "pn_1", agent_id: "a_support" }),
        phoneNumber({ phone_number_id: "pn_2", phone_number: "+61400000002", agent_id: "a_other" }),
      ],
    });
    await renderPage();

    await waitFor(() =>
      expect(tabNames()).toEqual([
        "Models",
        "Prompt",
        "Tools2",
        "Filesystems",
        "Schedules1",
        "Phone numbers1",
        "MCP1",
        "Settings",
      ]),
    );

    // The count follows the draft, whoever changes it.
    await doPageAction("remove_tool", { tool_id: "think" });
    await waitFor(() => expect(screen.getByRole("tab", { name: /^Tools/ })).toHaveTextContent("Tools1"));
  });

  it("tells Aj which tab the user sees and that its actions reach every section", async () => {
    await renderPage();
    const { data, actions } = page.getData!();

    expect(data.visible_tab).toBe("models");
    expect(String(data.note)).toContain("`visible_tab` is the one the user sees");
    expect(String(data.note)).toContain("cover all of them whichever tab is open");

    const schema = JSON.parse(JSON.stringify(actions.show_tab.argsSchema));
    expect(schema.required).toEqual(["tab"]);
    expect(schema.additionalProperties).toBe(false);
    expect(schema.properties.tab.enum).toEqual([
      "models",
      "prompt",
      "tools",
      "filesystems",
      "schedules",
      "phone-numbers",
      "mcp",
      "settings",
    ]);
    expect(actions.show_tab.description).toContain("no other action needs it first");
  });

  it("lets Aj show the user another tab, which changes nothing on the agent", async () => {
    await renderPage();

    expect(await doPageAction("show_tab", { tab: "schedules" })).toEqual({
      ok: true,
      visible_tab: "schedules",
    });

    await waitFor(() => expect(selectedTab()).toBe("Schedules"));
    expect(page.getData!().data.visible_tab).toBe("schedules");
    expect(window.location.search).toBe("?tab=schedules");
    expect(useAgentBuilderStore.getState().isDirty()).toBe(false);
    expect(updateAgent).not.toHaveBeenCalled();
  });

  it("refuses a tab that does not exist and stays where it is", async () => {
    await renderPage();

    const result = (await doPageAction("show_tab", { tab: "billing" })) as { ok: boolean; error: string };

    expect(result.ok).toBe(false);
    expect(result.error).toContain("Invalid arguments");
    expect(selectedTab()).toBe("Models");
    expect(window.location.search).toBe("");
  });

  it("lets Aj change every section from the Models tab, and keeps what it changed when the tab opens", async () => {
    listDefaultTools.mockResolvedValue({ tools: [builtInTool("get_time", "Utility")] });
    listMcpConnections.mockResolvedValue({ mcp_connections: [mcpConnection()] });
    await renderPage();
    await waitFor(() => expect(useDefaultToolsStore.getState().loaded).toBe(true));

    // One call per section that is behind a closed tab.
    expect(await doPageAction("set_prompt", { value: "Be brief." })).toEqual({ ok: true });
    expect(await doPageAction("add_tool", { tool_id: "get_time" })).toEqual({ ok: true });
    expect(
      await doPageAction("attach_mcp_connection", { mcp_connection_id: "mcp_linear" }),
    ).toMatchObject({ ok: true, changed: true });
    expect(await doPageAction("set_is_public", { value: true })).toEqual({ ok: true });
    expect(await doPageAction("set_voice_id", { value: "voice_123" })).toEqual({ ok: true });

    expect(selectedTab()).toBe("Models");
    expect(draft()).toMatchObject({
      prompt: "Be brief.",
      tools: ["get_time"],
      mcp_connections: ["mcp_linear"],
      is_public: true,
      voice_id: "voice_123",
    });

    // Each section shows it once its tab is opened.
    openTab("Prompt");
    expect(textareaValues()).toContain("Be brief.");
    openTab("Tools");
    expect(screen.getAllByRole("button", { name: "Remove tool" })).toHaveLength(1);
    openTab("MCP");
    expect(screen.getByRole("switch", { name: "Attach Linear" })).toHaveAttribute("aria-checked", "true");
    openTab("Settings");
    expect(screen.getByRole("textbox", { name: "Voice ID" })).toHaveValue("voice_123");

    // And one save stores all of it.
    updateAgent.mockImplementation(async (_id: string, body: Partial<ApiAgent>) => ({ ...SUPPORT, ...body }));
    expect(await doPageAction("save", {})).toMatchObject({ ok: true, saved: true });
    expect(updateAgent).toHaveBeenCalledWith(
      "a_support",
      expect.objectContaining({
        prompt: "Be brief.",
        tools: ["get_time"],
        mcp_connections: ["mcp_linear"],
        is_public: true,
        voice_id: "voice_123",
      }),
    );
  });

  it("keeps what a person typed in a section while another tab is open", async () => {
    await renderPage();

    openTab("Prompt");
    const prompt = [...document.querySelectorAll("textarea")].find((el) => el.value === PROMPT)!;
    fireEvent.change(prompt, { target: { value: "Typed by hand." } });
    openTab("Settings");
    expect(screen.getByText("Unsaved changes")).toBeInTheDocument();
    openTab("Prompt");

    expect(textareaValues()).toContain("Typed by hand.");
    expect(draft().prompt).toBe("Typed by hand.");
  });
});

describe("/app/agents/[id] — the header", () => {
  it("has one name field and one description field, with the agent id under them", async () => {
    listAgents.mockResolvedValue({
      agents: [{ ...SUPPORT, agent_description: "Answers support questions." }],
    });
    await renderPage();

    // One of each, at every width: the layout moves them, it does not repeat them.
    expect(screen.getAllByRole("textbox", { name: "Agent name" })).toHaveLength(1);
    const description = screen.getAllByRole("textbox", { name: "Agent description" });
    expect(description).toHaveLength(1);
    expect(description[0]).toHaveValue("Answers support questions.");
    expect(screen.getByText("a_support")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Copy agent ID" })).toBeInTheDocument();

    fireEvent.change(description[0], { target: { value: "Answers billing questions." } });
    expect(useAgentBuilderStore.getState().form?.agent_description).toBe("Answers billing questions.");
  });
});
