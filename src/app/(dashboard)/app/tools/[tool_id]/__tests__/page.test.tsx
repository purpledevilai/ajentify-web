import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, fireEvent, within } from "@testing-library/react";
import type { ApiAgent, ApiTool } from "@/types/api";

// --- next/navigation -------------------------------------------------------
const router = { push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() };
vi.mock("next/navigation", () => ({
  useRouter: () => router,
  useParams: () => ({ tool_id: "t_weather" }),
}));

// --- Aj page hooks: hand the test what the page registers --------------------
type PageData = { data: Record<string, unknown>; actions: Record<string, unknown> };
type ActionHandler = (key: string, args: Record<string, unknown>) => Promise<unknown>;
const page: { getData: (() => PageData) | null; doAction: ActionHandler | null } = {
  getData: null,
  doAction: null,
};
vi.mock("@ajentify/chat", () => ({
  useGetPageData: (getter: () => PageData) => {
    page.getData = getter;
  },
  useDoPageAction: (handler: ActionHandler) => {
    page.doAction = handler;
  },
}));

const toastSuccess = vi.fn();
const toastError = vi.fn();
vi.mock("sonner", () => ({
  toast: {
    success: (...a: unknown[]) => toastSuccess(...a),
    error: (...a: unknown[]) => toastError(...a),
  },
}));

// CodeMirror is heavy and irrelevant to the delete flow.
vi.mock("@/components/primitives/code-editor", () => ({
  CodeEditor: () => null,
}));

// --- API (the real stores sit on top of this) --------------------------------
const listTools = vi.fn();
const deleteTool = vi.fn();
const updateTool = vi.fn();
const listAgents = vi.fn();
vi.mock("@/lib/api/tools", () => ({
  toolsApi: {
    list: (...a: unknown[]) => listTools(...a),
    delete: (...a: unknown[]) => deleteTool(...a),
    update: (...a: unknown[]) => updateTool(...a),
  },
}));
vi.mock("@/lib/api/agents", () => ({
  agentsApi: { list: (...a: unknown[]) => listAgents(...a) },
}));
vi.mock("@/lib/api/parameter-definitions", () => ({
  pdApi: { list: async () => ({ parameter_definitions: [] }) },
}));
vi.mock("@/lib/api/models", () => ({
  modelsApi: { list: async () => ({ models: [] }) },
}));

import ToolBuilderPage from "../page";
import { useToolsStore } from "@/lib/stores/tools-store";
import { useToolBuilderStore } from "@/lib/stores/tool-builder-store";
import { useAgentsStore } from "@/lib/stores/agents-store";
import { useAgentBuilderStore } from "@/lib/stores/agent-builder-store";
import { usePdStore } from "@/lib/stores/parameter-definitions-store";
import { useModelsStore } from "@/lib/stores/models-store";
import { useOrgStore } from "@/lib/stores/org-store";

const WEATHER: ApiTool = {
  tool_id: "t_weather",
  org_id: "o1",
  name: "get_weather",
  description: "Looks up the weather",
  code: "def get_weather():\n    return 1\n",
  pass_context: false,
  is_async: false,
  is_client_side_tool: false,
  created_at: 1_700_000_000,
  updated_at: 1_700_000_000,
};

function agent(agent_id: string, agent_name: string, over: Partial<ApiAgent> = {}): ApiAgent {
  return {
    agent_id,
    agent_name,
    agent_description: "",
    prompt: "",
    org_id: "o1",
    is_public: false,
    tools: [],
    mcp_connections: [],
    initialize_tool_id: null,
    created_at: 1,
    updated_at: 1,
    ...over,
  };
}

const SUPPORT = agent("a_support", "Support bot", { tools: ["t_weather"] });
const SALES = agent("a_sales", "Sales bot", { initialize_tool_id: "t_weather" });
const OTHER = agent("a_other", "Other bot", { tools: ["t_else"] });

async function renderPage() {
  render(<ToolBuilderPage />);
  await screen.findByRole("textbox", { name: "Tool name" });
}

async function openDeleteDialog() {
  fireEvent.click(screen.getByRole("button", { name: "Delete" }));
  return screen.findByRole("dialog");
}

beforeEach(() => {
  page.getData = null;
  page.doAction = null;
  for (const m of [router.replace, toastSuccess, toastError, listTools, deleteTool, updateTool, listAgents]) {
    m.mockReset();
  }
  for (const store of [useToolsStore, useAgentsStore, usePdStore, useModelsStore]) {
    store.getState().reset();
  }
  useToolBuilderStore.getState().reset();
  useAgentBuilderStore.getState().reset();
  useOrgStore.setState({ activeOrgId: "o1" });
  listTools.mockResolvedValue({ tools: [WEATHER] });
  listAgents.mockResolvedValue({ agents: [SUPPORT, SALES, OTHER] });
});

describe("/app/tools/[id] — deleting the tool", () => {
  it("names the agents that use it, toasts the count and goes back to the list", async () => {
    await renderPage();
    await waitFor(() => expect(useAgentsStore.getState().loaded).toBe(true));

    const dialog = await openDeleteDialog();
    expect(within(dialog).getByText("Delete this tool?")).toBeInTheDocument();
    expect(dialog).toHaveTextContent(
      "This will permanently remove this tool. It will be removed from 2 agents: Support bot, Sales bot. This cannot be undone."
    );

    deleteTool.mockResolvedValue({
      success: true,
      detached_agents: [
        { agent_id: "a_support", agent_name: "Support bot" },
        { agent_id: "a_sales", agent_name: "Sales bot" },
      ],
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));

    await waitFor(() =>
      expect(toastSuccess).toHaveBeenCalledWith('Deleted "get_weather" · removed from 2 agents')
    );
    expect(deleteTool).toHaveBeenCalledWith("t_weather");
    expect(router.replace).toHaveBeenCalledWith("/app/tools");
    const cached = useAgentsStore.getState().data;
    expect(cached.find((a) => a.agent_id === "a_support")?.tools).toEqual([]);
    expect(cached.find((a) => a.agent_id === "a_sales")?.initialize_tool_id).toBeNull();
    // Still on screen until the navigation lands: the sentence must not flip
    // to "No agents use it." now that the cached agents have been patched.
    expect(dialog).toHaveTextContent("It will be removed from 2 agents: Support bot, Sales bot.");
  });

  it("toasts the saved name, not an unsaved rename", async () => {
    listAgents.mockResolvedValue({ agents: [OTHER] });
    await renderPage();
    await waitFor(() => expect(useAgentsStore.getState().loaded).toBe(true));
    fireEvent.change(screen.getByRole("textbox", { name: "Tool name" }), {
      target: { value: "renamed_but_not_saved" },
    });

    const dialog = await openDeleteDialog();
    expect(dialog).toHaveTextContent(
      "This will permanently remove this tool. No agents use it. This cannot be undone."
    );
    deleteTool.mockResolvedValue({ success: true, detached_agents: [] });
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));

    await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith('Deleted "get_weather"'));
  });

  it("stays neutral when the agents list could not be loaded", async () => {
    listAgents.mockRejectedValue(new Error("boom"));
    await renderPage();
    await waitFor(() => expect(useAgentsStore.getState().error).toBe("boom"));

    const dialog = await openDeleteDialog();
    expect(dialog).toHaveTextContent(
      "This will permanently remove this tool. It will be removed from any agents that use it. This cannot be undone."
    );
  });
});

describe("/app/tools/[id] — Aj's save page action", () => {
  it("saves the draft when Aj edits and saves in one turn", async () => {
    updateTool.mockImplementation(async (_id: string, patch: Partial<ApiTool>) => ({
      ...WEATHER,
      ...patch,
    }));
    await renderPage();

    const handler = page.doAction!;
    await handler("set_description", { value: "Current weather for a city" });
    const result = await handler("save", {});

    expect(result).toEqual({ ok: true, saved: true });
    expect(updateTool).toHaveBeenCalledWith("t_weather", {
      description: "Current weather for a city",
    });
    expect(useToolBuilderStore.getState().isDirty()).toBe(false);
    expect(toastSuccess).toHaveBeenCalledWith("Tool saved");
  });

  it("does nothing when there is nothing to save", async () => {
    await renderPage();

    expect(await page.doAction!("save", {})).toMatchObject({ ok: true, saved: false });
    expect(updateTool).not.toHaveBeenCalled();
  });

  it("reports a failed save and keeps the draft", async () => {
    updateTool.mockRejectedValue(new Error("boom"));
    await renderPage();

    await page.doAction!("set_description", { value: "Changed" });
    const result = await page.doAction!("save", {});

    expect(result).toMatchObject({ ok: false });
    expect((result as { error: string }).error).toBeTruthy();
    expect(useToolBuilderStore.getState().isDirty()).toBe(true);
  });

  it("offers save but not delete", async () => {
    await renderPage();

    const { actions } = page.getData!();
    expect(actions.save).toBeDefined();
    expect(actions).not.toHaveProperty("delete");
  });
});
