import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ApiAgent, ApiDefaultTool, ApiSchedule, ApiTool } from "@/types/api";

// --- next/navigation -------------------------------------------------------
const router = { push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() };
vi.mock("next/navigation", () => ({
  useRouter: () => router,
  useParams: () => ({ agent_id: "a_support" }),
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
vi.mock("@/components/blocks/start-session-dialog", () => ({
  StartSessionDialog: () => null,
}));
vi.mock("@/components/blocks/agent-chat-session-dialog", () => ({
  AgentChatSessionDialog: () => null,
}));
vi.mock("@/components/blocks/agent-voice-session-dialog", () => ({
  AgentVoiceSessionDialog: () => null,
}));
vi.mock("@/components/blocks/realtime-voice-selector", () => ({
  RealtimeVoiceSelector: () => null,
}));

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
vi.mock("@/lib/api/models", () => ({
  modelsApi: { list: async () => ({ models: [] }) },
}));
vi.mock("@/lib/api/mcp-connections", () => ({
  mcpConnectionsApi: { list: async () => ({ mcp_connections: [] }) },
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
import { useOrgStore } from "@/lib/stores/org-store";
import { useSchedulesStore } from "@/lib/stores/schedules-store";
import { useToolsStore } from "@/lib/stores/tools-store";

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
  listAgents.mockReset();
  updateAgent.mockReset();
  listTools.mockReset();
  listDefaultTools.mockReset();
  listSchedules.mockReset();
  createSchedule.mockReset();
  updateSchedule.mockReset();
  deleteSchedule.mockReset();
  schedulesSection.real = false;
  useAgentsStore.getState().reset();
  useToolsStore.getState().reset();
  useDefaultToolsStore.getState().reset();
  useAgentBuilderStore.getState().reset();
  useSchedulesStore.getState().reset();
  useOrgStore.setState({ activeOrgId: "o1" });
  listAgents.mockResolvedValue({ agents: [SUPPORT] });
  listTools.mockResolvedValue({ tools: [] });
  listDefaultTools.mockResolvedValue({ tools: [] });
  listSchedules.mockResolvedValue({ schedules: [] });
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

    // An agent with a short prompt and five tools: about 5,200 characters of
    // data and 16,600 with the actions. With `available_tools` it was 89,900.
    expect(JSON.stringify(result.data).length).toBeLessThan(8_000);
    expect(sent.length).toBeLessThan(20_000);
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

    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));

    await waitFor(() => expect(deleteSchedule).toHaveBeenCalledTimes(1));
    expect(deleteSchedule).toHaveBeenCalledWith("s_digest");
    await waitFor(() => expect(schedulesForAj().map((s) => s.schedule_id)).toEqual(["s_keep"]));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("delete_schedule deletes nothing when the user cancels", async () => {
    await renderWithSchedules([schedule()]);

    await doPageAction("delete_schedule", { schedule_id: "s_digest" });
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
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
