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

// --- API (the real stores sit on top of this) --------------------------------
const listAgents = vi.fn();
const listTools = vi.fn();
const listPds = vi.fn();
const listModels = vi.fn();
const listStages = vi.fn();
vi.mock("@/lib/api/agents", () => ({
  agentsApi: { list: (...a: unknown[]) => listAgents(...a) },
}));
vi.mock("@/lib/api/tools", () => ({
  toolsApi: { list: (...a: unknown[]) => listTools(...a) },
}));
vi.mock("@/lib/api/parameter-definitions", () => ({
  pdApi: { list: (...a: unknown[]) => listPds(...a) },
}));
vi.mock("@/lib/api/models", () => ({
  modelsApi: { list: (...a: unknown[]) => listModels(...a) },
}));
vi.mock("@/lib/api/stages", () => ({
  stagesApi: { list: (...a: unknown[]) => listStages(...a) },
}));

import AgentsPage from "../page";
import { useAgentsStore } from "@/lib/stores/agents-store";
import { useToolsStore } from "@/lib/stores/tools-store";
import { usePdStore } from "@/lib/stores/parameter-definitions-store";
import { useModelsStore } from "@/lib/stores/models-store";
import { useStagesStore } from "@/lib/stores/stages-store";
import { useOrgStore } from "@/lib/stores/org-store";

const WEATHER: ApiTool = {
  tool_id: "t_weather",
  org_id: "o1",
  name: "get_weather",
  description: "",
  pass_context: false,
  is_async: false,
  is_client_side_tool: false,
  created_at: 1,
  updated_at: 1,
};

const CONCIERGE: ApiAgent = {
  agent_id: "a1",
  agent_name: "Concierge",
  agent_description: "",
  prompt: "",
  org_id: "o1",
  is_public: false,
  tools: ["t_weather"],
  mcp_connections: [],
  initialize_tool_id: null,
  created_at: 1,
  updated_at: 1,
};

/** A request the test answers when it chooses to. */
function held<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/** Opens the Tools column's menu of the Concierge row. */
async function openToolsMenu() {
  const row = screen.getByText("Concierge").closest("tr")!;
  fireEvent.click(within(row).getByRole("button", { name: "1 tool" }));
  return screen.findByRole("menu");
}

beforeEach(() => {
  for (const m of [listAgents, listTools, listPds, listModels, listStages]) m.mockReset();
  for (const store of [useAgentsStore, useToolsStore, usePdStore, useModelsStore, useStagesStore]) {
    store.getState().reset();
  }
  useOrgStore.setState({ activeOrgId: "o1" });
  listAgents.mockResolvedValue({ agents: [CONCIERGE] });
  listTools.mockResolvedValue({ tools: [WEATHER] });
  listPds.mockResolvedValue({ parameter_definitions: [] });
  listModels.mockResolvedValue({ models: [] });
  listStages.mockResolvedValue({ stages: [] });
});

describe("/app/agents page — loading", () => {
  it("asks for every list it reads: agents, tools and stages, each once", async () => {
    render(<AgentsPage />);
    await screen.findByText("Concierge");
    await waitFor(() => expect(useToolsStore.getState().loaded).toBe(true));
    await waitFor(() => expect(useStagesStore.getState().loaded).toBe(true));

    expect(listAgents).toHaveBeenCalledTimes(1);
    expect(listAgents).toHaveBeenCalledWith("o1");
    expect(listTools).toHaveBeenCalledTimes(1);
    expect(listStages).toHaveBeenCalledTimes(1);
  });

  it("shows the rows as soon as the agents arrive, without waiting for tools or models", async () => {
    listTools.mockReturnValue(held().promise);
    listModels.mockReturnValue(held().promise);
    listPds.mockReturnValue(held().promise);

    render(<AgentsPage />);

    const row = (await screen.findByText("Concierge")).closest("tr")!;
    // The count comes from the agent itself.
    expect(within(row).getByRole("button", { name: "1 tool" })).toBeInTheDocument();
    expect(useToolsStore.getState().loaded).toBe(false);
    expect(useModelsStore.getState().loaded).toBe(false);
  });

  it("the tools menu says Loading… until the tools are in, never 'unknown', then names them", async () => {
    const tools = held<{ tools: ApiTool[] }>();
    listTools.mockReturnValue(tools.promise);

    render(<AgentsPage />);
    await screen.findByText("Concierge");
    const menu = await openToolsMenu();
    expect(within(menu).getByText("Loading…")).toBeInTheDocument();
    expect(within(menu).queryByText(/unknown/)).not.toBeInTheDocument();

    tools.resolve({ tools: [WEATHER] });
    expect(await within(menu).findByText("get_weather")).toBeInTheDocument();
    expect(within(menu).queryByText("Loading…")).not.toBeInTheDocument();
  });

  it("falls back to the id, as before, for a tool the loaded list does not have", async () => {
    listTools.mockResolvedValue({ tools: [] });

    render(<AgentsPage />);
    await screen.findByText("Concierge");
    await waitFor(() => expect(useToolsStore.getState().loaded).toBe(true));
    const menu = await openToolsMenu();

    expect(within(menu).getByText("unknown (t_weathe…)")).toBeInTheDocument();
  });

  it("still shows the agents when the tools cannot load, with ids in the menu", async () => {
    listTools.mockRejectedValue(new Error("API error 500"));

    render(<AgentsPage />);
    await screen.findByText("Concierge");
    await waitFor(() => expect(useToolsStore.getState().error).toBe("API error 500"));
    const menu = await openToolsMenu();

    expect(within(menu).getByText("unknown (t_weathe…)")).toBeInTheDocument();
  });
});
