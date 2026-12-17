import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, fireEvent, within } from "@testing-library/react";
import type { ApiAgent, ApiTool } from "@/types/api";

// --- next/navigation -------------------------------------------------------
const router = { push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() };
vi.mock("next/navigation", () => ({
  useRouter: () => router,
}));

// --- Aj page hooks: not under test here -------------------------------------
vi.mock("@ajentify/chat", () => ({
  useGetPageData: () => {},
  useDoPageAction: () => {},
}));

const toastSuccess = vi.fn();
const toastError = vi.fn();
vi.mock("sonner", () => ({
  toast: {
    success: (...a: unknown[]) => toastSuccess(...a),
    error: (...a: unknown[]) => toastError(...a),
  },
}));

// --- API (the real stores sit on top of this) --------------------------------
const listTools = vi.fn();
const deleteTool = vi.fn();
const listAgents = vi.fn();
const listPds = vi.fn();
vi.mock("@/lib/api/tools", () => ({
  toolsApi: {
    list: (...a: unknown[]) => listTools(...a),
    delete: (...a: unknown[]) => deleteTool(...a),
  },
}));
vi.mock("@/lib/api/agents", () => ({
  agentsApi: { list: (...a: unknown[]) => listAgents(...a) },
}));
vi.mock("@/lib/api/parameter-definitions", () => ({
  pdApi: { list: (...a: unknown[]) => listPds(...a) },
}));
vi.mock("@/lib/api/stages", () => ({
  stagesApi: { list: async () => ({ stages: [] }) },
}));
vi.mock("@/lib/api/models", () => ({
  modelsApi: { list: async () => ({ models: [] }) },
}));

import ToolsPage from "../page";
import { useToolsStore } from "@/lib/stores/tools-store";
import { useAgentsStore } from "@/lib/stores/agents-store";
import { useAgentBuilderStore } from "@/lib/stores/agent-builder-store";
import { usePdStore } from "@/lib/stores/parameter-definitions-store";
import { useStagesStore } from "@/lib/stores/stages-store";
import { useModelsStore } from "@/lib/stores/models-store";
import { useOrgStore } from "@/lib/stores/org-store";

function tool(tool_id: string, name: string): ApiTool {
  return {
    tool_id,
    org_id: "o1",
    name,
    description: "",
    pass_context: false,
    is_async: false,
    is_client_side_tool: false,
    created_at: 1_700_000_000,
    updated_at: 1_700_000_000,
  };
}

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

const WEATHER = tool("t_weather", "get_weather");
const ORDERS = tool("t_orders", "lookup_order");
const UNUSED = tool("t_unused", "unused_tool");

const SUPPORT = agent("a_support", "Support bot", { tools: ["t_weather", "t_orders"] });
const SALES = agent("a_sales", "Sales bot", { tools: [], initialize_tool_id: "t_weather" });
const OTHER = agent("a_other", "Other bot", { tools: ["t_else"] });

function detachedFrom(...agents: ApiAgent[]) {
  return {
    success: true,
    detached_agents: agents.map((a) => ({ agent_id: a.agent_id, agent_name: a.agent_name })),
  };
}

function rowOf(text: string): HTMLElement {
  const row = screen.getByText(text).closest("tr");
  if (!row) throw new Error(`no table row containing ${text}`);
  return row;
}

async function renderPage() {
  render(<ToolsPage />);
  await waitFor(() => expect(useToolsStore.getState().loaded).toBe(true));
  await screen.findByText("get_weather");
}

/** Bulk-selects the named tools and opens the Delete confirmation. */
async function openDeleteDialog(...toolNames: string[]) {
  fireEvent.click(screen.getByRole("button", { name: "Bulk select" }));
  for (const name of toolNames) {
    fireEvent.click(within(rowOf(name)).getByRole("checkbox", { name: "Select row" }));
  }
  fireEvent.click(screen.getByRole("button", { name: "Actions" }));
  fireEvent.click(await screen.findByRole("menuitem", { name: "Delete" }));
  return screen.findByRole("dialog");
}

beforeEach(() => {
  for (const m of [router.push, toastSuccess, toastError, listTools, deleteTool, listAgents, listPds]) {
    m.mockReset();
  }
  for (const store of [useToolsStore, useAgentsStore, usePdStore, useStagesStore, useModelsStore]) {
    store.getState().reset();
  }
  useAgentBuilderStore.getState().reset();
  useOrgStore.setState({ activeOrgId: "o1" });
  listTools.mockResolvedValue({ tools: [WEATHER, ORDERS, UNUSED] });
  listAgents.mockResolvedValue({ agents: [SUPPORT, SALES, OTHER] });
  listPds.mockResolvedValue({ parameter_definitions: [] });
});

describe("/app/tools page — loading", () => {
  const CITY_PD = {
    pd_id: "pd_weather",
    org_id: "o1",
    schema: {
      type: "object",
      properties: { city: { type: "string" } },
      required: ["city"],
    },
    created_at: 1,
    updated_at: 1,
  };

  it("asks for every list it reads: tools, parameter definitions, stages and agents", async () => {
    await renderPage();
    expect(listTools).toHaveBeenCalledTimes(1);
    expect(listPds).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(useStagesStore.getState().loaded).toBe(true));
    await waitFor(() => expect(useAgentsStore.getState().loaded).toBe(true));
  });

  it("keeps the table's skeleton until the parameter definitions are in, then shows full signatures", async () => {
    listTools.mockResolvedValue({ tools: [{ ...WEATHER, pd_id: "pd_weather" }] });
    let answerPds!: (v: unknown) => void;
    listPds.mockReturnValue(new Promise((resolve) => (answerPds = resolve)));

    render(<ToolsPage />);
    // The tools are in memory, their signatures are not: no half-drawn row.
    await waitFor(() => expect(useToolsStore.getState().loaded).toBe(true));
    expect(usePdStore.getState().loaded).toBe(false);
    expect(screen.queryByText("get_weather")).not.toBeInTheDocument();
    expect(screen.queryByText("No tools yet")).not.toBeInTheDocument();

    answerPds({ parameter_definitions: [CITY_PD] });
    expect(await screen.findByText("get_weather")).toBeInTheDocument();
    expect(rowOf("get_weather")).toHaveTextContent("get_weather(city)");
  });

  it("shows the rows and the error when the parameter definitions cannot load", async () => {
    listPds.mockRejectedValue(new Error("API error 500"));

    render(<ToolsPage />);

    expect(await screen.findByText("API error 500")).toBeInTheDocument();
    expect(await screen.findByText("get_weather")).toBeInTheDocument();
  });
});

describe("/app/tools page — deleting a tool", () => {
  it("names the agents that use the tool, then reports how many it was removed from", async () => {
    await renderPage();
    await waitFor(() => expect(useAgentsStore.getState().loaded).toBe(true));

    const dialog = await openDeleteDialog("get_weather");
    expect(within(dialog).getByText("Delete this tool?")).toBeInTheDocument();
    // In `tools` for one agent, the initialize tool of the other.
    expect(dialog).toHaveTextContent(
      "get_weather() will be permanently removed. It will be removed from 2 agents: Support bot, Sales bot. This cannot be undone."
    );
    expect(deleteTool).not.toHaveBeenCalled();

    let finishDelete!: (v: unknown) => void;
    deleteTool.mockReturnValue(
      new Promise((resolve) => {
        finishDelete = resolve;
      })
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(deleteTool).toHaveBeenCalledWith("t_weather"));
    finishDelete(detachedFrom(SUPPORT, SALES));

    await waitFor(() =>
      expect(toastSuccess).toHaveBeenCalledWith('Deleted "get_weather" · removed from 2 agents')
    );
    expect(toastError).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(screen.queryByText("get_weather")).not.toBeInTheDocument();
    expect(screen.getByText("lookup_order")).toBeInTheDocument();

    // The cached agents no longer carry the deleted id.
    const cached = useAgentsStore.getState().data;
    expect(cached.find((a) => a.agent_id === "a_support")?.tools).toEqual(["t_orders"]);
    expect(cached.find((a) => a.agent_id === "a_sales")?.initialize_tool_id).toBeNull();
    expect(cached.find((a) => a.agent_id === "a_other")).toBe(OTHER);
  });

  it("says when no agents use the tool and leaves the count out of the toast", async () => {
    await renderPage();
    await waitFor(() => expect(useAgentsStore.getState().loaded).toBe(true));

    const dialog = await openDeleteDialog("unused_tool");
    expect(dialog).toHaveTextContent(
      "unused_tool() will be permanently removed. No agents use it. This cannot be undone."
    );

    deleteTool.mockResolvedValue({ success: true, detached_agents: [] });
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));

    await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith('Deleted "unused_tool"'));
  });

  it("stays neutral when the agents list could not be loaded", async () => {
    listAgents.mockRejectedValue(new Error("boom"));
    await renderPage();
    await waitFor(() => expect(useAgentsStore.getState().error).toBe("boom"));

    const dialog = await openDeleteDialog("get_weather");
    expect(dialog).toHaveTextContent(
      "get_weather() will be permanently removed. It will be removed from any agents that use it. This cannot be undone."
    );
    expect(dialog).not.toHaveTextContent("No agents use it");
  });

  it("bulk delete: lists the agents once and counts each detached agent once", async () => {
    await renderPage();
    await waitFor(() => expect(useAgentsStore.getState().loaded).toBe(true));

    const dialog = await openDeleteDialog("get_weather", "lookup_order");
    expect(within(dialog).getByText("Delete 2 tools?")).toBeInTheDocument();
    expect(dialog).toHaveTextContent(
      "These 2 tools will be permanently removed. They will be removed from 2 agents: Support bot, Sales bot. This cannot be undone."
    );

    deleteTool.mockImplementation(async (tool_id: string) =>
      tool_id === "t_weather" ? detachedFrom(SUPPORT, SALES) : detachedFrom(SUPPORT)
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));

    await waitFor(() =>
      expect(toastSuccess).toHaveBeenCalledWith("Deleted 2 tools · removed from 2 agents")
    );
    expect(deleteTool).toHaveBeenCalledTimes(2);
    expect(useToolsStore.getState().data.map((t) => t.tool_id)).toEqual(["t_unused"]);
    expect(
      useAgentsStore.getState().data.find((a) => a.agent_id === "a_support")?.tools
    ).toEqual([]);
  });

  it("bulk delete: a partial failure still says how many agents lost the deleted tool", async () => {
    await renderPage();
    await waitFor(() => expect(useAgentsStore.getState().loaded).toBe(true));

    const dialog = await openDeleteDialog("get_weather", "lookup_order");
    deleteTool.mockImplementation(async (tool_id: string) => {
      if (tool_id === "t_orders") throw new Error("nope");
      return detachedFrom(SUPPORT, SALES);
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));

    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith(
        "Deleted 1 of 2 tools · 1 failed · removed from 2 agents"
      )
    );
    expect(toastSuccess).not.toHaveBeenCalled();
    expect(useToolsStore.getState().data.map((t) => t.tool_id).sort()).toEqual([
      "t_orders",
      "t_unused",
    ]);
  });

  it("the dialog keeps naming the agents while the delete is in flight", async () => {
    await renderPage();
    await waitFor(() => expect(useAgentsStore.getState().loaded).toBe(true));
    const dialog = await openDeleteDialog("get_weather", "lookup_order");

    // The first delete lands (its row and agent references go) before the second.
    let finishSecond!: (v: unknown) => void;
    deleteTool.mockImplementation((tool_id: string) =>
      tool_id === "t_weather"
        ? Promise.resolve(detachedFrom(SUPPORT, SALES))
        : new Promise((resolve) => {
            finishSecond = resolve;
          })
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    await waitFor(() =>
      expect(useToolsStore.getState().data.map((t) => t.tool_id)).not.toContain("t_weather")
    );

    expect(within(dialog).getByText("Delete 2 tools?")).toBeInTheDocument();
    expect(dialog).toHaveTextContent(
      "They will be removed from 2 agents: Support bot, Sales bot."
    );

    finishSecond(detachedFrom(SUPPORT));
    await waitFor(() => expect(toastSuccess).toHaveBeenCalled());
  });
});
