import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ApiAgent, ApiDefaultTool } from "@/types/api";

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
vi.mock("@/components/blocks/agent-schedules-section", () => ({
  AgentSchedulesSection: () => null,
}));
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
const listDefaultTools = vi.fn();
vi.mock("@/lib/api/tools", () => ({
  toolsApi: {
    list: async () => ({ tools: [] }),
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

import { EDITS_SCHEMA } from "@ajentify/chat";
import AgentBuilderPage from "../page";
import { useAgentBuilderStore } from "@/lib/stores/agent-builder-store";
import { useAgentsStore } from "@/lib/stores/agents-store";
import { useDefaultToolsStore } from "@/lib/stores/default-tools-store";
import { useOrgStore } from "@/lib/stores/org-store";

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
  listDefaultTools.mockReset();
  useAgentsStore.getState().reset();
  useDefaultToolsStore.getState().reset();
  useAgentBuilderStore.getState().reset();
  useOrgStore.setState({ activeOrgId: "o1" });
  listAgents.mockResolvedValue({ agents: [SUPPORT] });
  listDefaultTools.mockResolvedValue({ tools: [] });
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

    // Aj is told the same thing through get_page_data.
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

describe("/app/agents/[id] — Aj's edit_prompt page action", () => {
  it("tells Aj the edits shape through get_page_data", async () => {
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
