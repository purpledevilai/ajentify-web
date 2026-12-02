import { describe, it, expect, vi, beforeEach } from "vitest";
import type { ApiAgent, ApiMcpConnection, ApiTool } from "@/types/api";

// --- API (the real stores sit on top of this) --------------------------------
const deleteTool = vi.fn();
const deleteMcpConnection = vi.fn();
const listAgents = vi.fn();
const updateAgent = vi.fn();
vi.mock("@/lib/api/tools", () => ({
  toolsApi: { list: vi.fn(), delete: (...a: unknown[]) => deleteTool(...a) },
}));
vi.mock("@/lib/api/mcp-connections", () => ({
  mcpConnectionsApi: {
    list: vi.fn(),
    delete: (...a: unknown[]) => deleteMcpConnection(...a),
  },
}));
vi.mock("@/lib/api/agents", () => ({
  agentsApi: {
    list: (...a: unknown[]) => listAgents(...a),
    update: (...a: unknown[]) => updateAgent(...a),
  },
}));
vi.mock("@/lib/api/models", () => ({ modelsApi: { list: vi.fn() } }));
vi.mock("@/lib/api/parameter-definitions", () => ({ pdApi: { list: vi.fn() } }));

import { toolsActions, useToolsStore } from "../tools-store";
import {
  mcpConnectionsActions,
  useMcpConnectionsStore,
} from "../mcp-connections-store";
import { useAgentsStore } from "../agents-store";
import { useAgentBuilderStore } from "../agent-builder-store";
import { useModelsStore } from "../models-store";
import { useOrgStore } from "../org-store";

function tool(tool_id: string): ApiTool {
  return {
    tool_id,
    org_id: "o1",
    name: `tool_${tool_id}`,
    pass_context: false,
    is_async: false,
    is_client_side_tool: false,
    created_at: 1,
    updated_at: 1,
  };
}

function connection(mcp_connection_id: string): ApiMcpConnection {
  return {
    mcp_connection_id,
    org_id: "o1",
    name: `conn ${mcp_connection_id}`,
    mcp_url: "https://mcp.example.com",
    requires_auth: false,
    selected_tools: [],
    created_at: 1,
    updated_at: 1,
  };
}

function agent(agent_id: string, over: Partial<ApiAgent> = {}): ApiAgent {
  return {
    agent_id,
    agent_name: `Agent ${agent_id}`,
    agent_description: "",
    prompt: "",
    org_id: "o1",
    is_public: false,
    is_default_agent: false,
    tools: [],
    mcp_connections: [],
    initialize_tool_id: null,
    created_at: 1,
    updated_at: 1,
    ...over,
  };
}

/** Seeds the agents store as if its list had been fetched. */
function cacheAgents(agents: ApiAgent[]) {
  useAgentsStore.setState({ data: agents, loaded: true });
}

function cachedAgent(agent_id: string): ApiAgent {
  const found = useAgentsStore.getState().data.find((a) => a.agent_id === agent_id);
  if (!found) throw new Error(`agent ${agent_id} is not cached`);
  return found;
}

function detachedFrom(...agents: ApiAgent[]) {
  return {
    success: true,
    detached_agents: agents.map((a) => ({
      agent_id: a.agent_id,
      agent_name: a.agent_name,
    })),
  };
}

beforeEach(() => {
  for (const m of [deleteTool, deleteMcpConnection, listAgents, updateAgent]) {
    m.mockReset();
  }
  useToolsStore.getState().reset();
  useMcpConnectionsStore.getState().reset();
  useAgentsStore.getState().reset();
  useModelsStore.getState().reset();
  useAgentBuilderStore.getState().reset();
  useOrgStore.setState({ activeOrgId: "o1" });
  useToolsStore.setState({ data: [tool("t1"), tool("t2")], loaded: true });
  useMcpConnectionsStore.setState({
    data: [connection("m1"), connection("m2")],
    loaded: true,
  });
});

describe("toolsActions.delete", () => {
  it("drops the tool's row and returns the agents the API detached it from", async () => {
    const a1 = agent("a1", { tools: ["t1"] });
    cacheAgents([a1]);
    deleteTool.mockResolvedValue(detachedFrom(a1));

    const detached = await toolsActions.delete("t1");

    expect(deleteTool).toHaveBeenCalledWith("t1");
    expect(detached).toEqual([{ agent_id: "a1", agent_name: "Agent a1" }]);
    expect(useToolsStore.getState().data.map((t) => t.tool_id)).toEqual(["t2"]);
  });

  it("removes the tool from cached agents, including as their initialize tool", async () => {
    const listsIt = agent("a1", { tools: ["t1", "t2"], mcp_connections: ["m1"] });
    const startsWithIt = agent("a2", { tools: ["t2"], initialize_tool_id: "t1" });
    const both = agent("a3", { tools: ["t1"], initialize_tool_id: "t1" });
    const untouched = agent("a4", { tools: ["t2"], initialize_tool_id: "t2" });
    cacheAgents([listsIt, startsWithIt, both, untouched]);
    deleteTool.mockResolvedValue(detachedFrom(listsIt, startsWithIt, both));

    await toolsActions.delete("t1");

    expect(cachedAgent("a1")).toEqual({ ...listsIt, tools: ["t2"] });
    expect(cachedAgent("a2")).toEqual({ ...startsWithIt, initialize_tool_id: null });
    expect(cachedAgent("a3")).toEqual({ ...both, tools: [], initialize_tool_id: null });
    // An agent that did not use the tool is the very same object as before.
    expect(cachedAgent("a4")).toBe(untouched);
    expect(useAgentsStore.getState().data.map((a) => a.agent_id)).toEqual([
      "a1",
      "a2",
      "a3",
      "a4",
    ]);
    expect(listAgents).not.toHaveBeenCalled();
  });

  it("leaves the cached list alone when no cached agent used the tool", async () => {
    const agents = [agent("a1", { tools: ["t2"] })];
    cacheAgents(agents);
    deleteTool.mockResolvedValue({ success: true, detached_agents: [] });

    expect(await toolsActions.delete("t1")).toEqual([]);

    expect(useAgentsStore.getState().data).toBe(agents);
  });

  it("removes it from a cached agent even when the API's list does not name that agent", async () => {
    // The cache can be older than the server: the id is dead either way.
    cacheAgents([agent("a1", { tools: ["t1"] })]);
    deleteTool.mockResolvedValue({ success: true, detached_agents: [] });

    await toolsActions.delete("t1");

    expect(cachedAgent("a1").tools).toEqual([]);
  });

  it("an API without detached_agents: returns an empty list and keeps the caches as the server has them", async () => {
    const a1 = agent("a1", { tools: ["t1"], initialize_tool_id: "t1" });
    cacheAgents([a1]);
    await useAgentBuilderStore.getState().init("a1");

    deleteTool.mockResolvedValueOnce({ success: true });
    expect(await toolsActions.delete("t1")).toEqual([]);
    // A 204 comes back from the client as undefined.
    deleteTool.mockResolvedValueOnce(undefined);
    expect(await toolsActions.delete("t2")).toEqual([]);

    expect(useToolsStore.getState().data).toEqual([]);
    // That API did not detach anything, so the agents still carry the id.
    expect(cachedAgent("a1")).toBe(a1);
    expect(useAgentBuilderStore.getState().form?.tools).toEqual(["t1"]);
    expect(useAgentBuilderStore.getState().form?.initialize_tool_id).toBe("t1");
  });

  it("a failed delete changes nothing", async () => {
    const a1 = agent("a1", { tools: ["t1"] });
    cacheAgents([a1]);
    deleteTool.mockRejectedValue(new Error("nope"));

    await expect(toolsActions.delete("t1")).rejects.toThrow("nope");

    expect(useToolsStore.getState().data.map((t) => t.tool_id)).toEqual(["t1", "t2"]);
    expect(cachedAgent("a1")).toBe(a1);
  });

  it("does not load the agents store when it has not been loaded", async () => {
    deleteTool.mockResolvedValue({ success: true, detached_agents: [] });

    await toolsActions.delete("t1");

    expect(listAgents).not.toHaveBeenCalled();
    expect(useAgentsStore.getState().loaded).toBe(false);
    expect(useAgentsStore.getState().data).toEqual([]);
  });

  it("patches an agents list that was fetched before the delete but lands after it", async () => {
    useModelsStore.setState({ loaded: true });
    let resolveList!: (v: { agents: ApiAgent[] }) => void;
    listAgents.mockReturnValue(
      new Promise((resolve) => {
        resolveList = resolve;
      })
    );
    const loading = useAgentsStore.getState().ensureLoaded();
    await vi.waitFor(() => expect(listAgents).toHaveBeenCalled());
    const stale = agent("a1", { tools: ["t1", "t2"], initialize_tool_id: "t1" });
    deleteTool.mockResolvedValue(detachedFrom(stale));

    await toolsActions.delete("t1");
    resolveList({ agents: [stale, agent("a2", { tools: ["t2"] })] });
    await loading;

    expect(cachedAgent("a1").tools).toEqual(["t2"]);
    expect(cachedAgent("a1").initialize_tool_id).toBeNull();
    expect(cachedAgent("a2").tools).toEqual(["t2"]);
  });
});

describe("toolsActions.delete with an agent open in the builder", () => {
  it("removes the tool from the draft and its baseline, so the builder is not dirty", async () => {
    const a1 = agent("a1", { tools: ["t1", "t2"], initialize_tool_id: "t1" });
    cacheAgents([a1]);
    await useAgentBuilderStore.getState().init("a1");
    deleteTool.mockResolvedValue(detachedFrom(a1));

    await toolsActions.delete("t1");

    const builder = useAgentBuilderStore.getState();
    expect(builder.form?.tools).toEqual(["t2"]);
    expect(builder.form?.initialize_tool_id).toBeNull();
    expect(builder.original?.tools).toEqual(["t2"]);
    expect(builder.original?.initialize_tool_id).toBeNull();
    expect(builder.isDirty()).toBe(false);
    expect(builder.changedFields()).toEqual({});
  });

  it("keeps the user's unsaved edits and never sends the deleted id on save", async () => {
    const a1 = agent("a1", { tools: ["t1"], initialize_tool_id: "t1" });
    cacheAgents([a1]);
    const builder = useAgentBuilderStore.getState();
    await builder.init("a1");
    builder.setField("prompt", "be brief");
    builder.setField("tools", ["t1", "t2"]);
    deleteTool.mockResolvedValue(detachedFrom(a1));

    await toolsActions.delete("t1");

    expect(useAgentBuilderStore.getState().isDirty()).toBe(true);
    expect(useAgentBuilderStore.getState().changedFields()).toEqual({
      prompt: "be brief",
      tools: ["t2"],
    });

    updateAgent.mockResolvedValue({ ...a1, prompt: "be brief", tools: ["t2"], initialize_tool_id: null });
    await useAgentBuilderStore.getState().save();
    expect(updateAgent).toHaveBeenCalledWith("a1", { prompt: "be brief", tools: ["t2"] });

    // Discarding goes back to the agent as the server now has it.
    useAgentBuilderStore.getState().setField("prompt", "something else");
    useAgentBuilderStore.getState().discard();
    expect(useAgentBuilderStore.getState().form?.tools).toEqual(["t2"]);
  });

  it("an unsaved removal of that tool is no longer a pending change", async () => {
    const a1 = agent("a1", { tools: ["t1", "t2"] });
    cacheAgents([a1]);
    const builder = useAgentBuilderStore.getState();
    await builder.init("a1");
    builder.setField("tools", ["t2"]);
    expect(useAgentBuilderStore.getState().isDirty()).toBe(true);
    deleteTool.mockResolvedValue(detachedFrom(a1));

    await toolsActions.delete("t1");

    expect(useAgentBuilderStore.getState().isDirty()).toBe(false);
  });

  it("leaves a builder that is open on an agent without the tool untouched", async () => {
    cacheAgents([agent("a1", { tools: ["t2"] })]);
    await useAgentBuilderStore.getState().init("a1");
    const before = useAgentBuilderStore.getState();
    deleteTool.mockResolvedValue({ success: true, detached_agents: [] });

    await toolsActions.delete("t1");

    expect(useAgentBuilderStore.getState().form).toBe(before.form);
    expect(useAgentBuilderStore.getState().original).toBe(before.original);
  });

  it("does nothing to a builder that has no agent loaded", async () => {
    deleteTool.mockResolvedValue({ success: true, detached_agents: [] });

    await toolsActions.delete("t1");

    expect(useAgentBuilderStore.getState().form).toBeNull();
    expect(useAgentBuilderStore.getState().original).toBeNull();
  });
});

describe("mcpConnectionsActions.delete", () => {
  it("drops the connection's row, patches cached agents and returns the detached agents", async () => {
    const uses = agent("a1", { mcp_connections: ["m1", "m2"], tools: ["t1"] });
    const untouched = agent("a2", { mcp_connections: ["m2"] });
    cacheAgents([uses, untouched]);
    deleteMcpConnection.mockResolvedValue(detachedFrom(uses));

    const detached = await mcpConnectionsActions.delete("m1");

    expect(deleteMcpConnection).toHaveBeenCalledWith("m1");
    expect(detached).toEqual([{ agent_id: "a1", agent_name: "Agent a1" }]);
    expect(
      useMcpConnectionsStore.getState().data.map((c) => c.mcp_connection_id)
    ).toEqual(["m2"]);
    expect(cachedAgent("a1")).toEqual({ ...uses, mcp_connections: ["m2"] });
    expect(cachedAgent("a2")).toBe(untouched);
    expect(listAgents).not.toHaveBeenCalled();
  });

  it("does not touch a tool that happens to share the id", async () => {
    const a1 = agent("a1", { tools: ["x"], initialize_tool_id: "x", mcp_connections: ["x"] });
    cacheAgents([a1]);
    deleteMcpConnection.mockResolvedValue(detachedFrom(a1));

    await mcpConnectionsActions.delete("x");

    expect(cachedAgent("a1")).toEqual({ ...a1, mcp_connections: [] });
  });

  it("an API without detached_agents: returns an empty list and keeps the caches as the server has them", async () => {
    const a1 = agent("a1", { mcp_connections: ["m1"] });
    cacheAgents([a1]);

    deleteMcpConnection.mockResolvedValueOnce({ success: true });
    expect(await mcpConnectionsActions.delete("m1")).toEqual([]);
    deleteMcpConnection.mockResolvedValueOnce(undefined);
    expect(await mcpConnectionsActions.delete("m2")).toEqual([]);

    expect(useMcpConnectionsStore.getState().data).toEqual([]);
    expect(cachedAgent("a1")).toBe(a1);
  });

  it("a failed delete changes nothing", async () => {
    const a1 = agent("a1", { mcp_connections: ["m1"] });
    cacheAgents([a1]);
    deleteMcpConnection.mockRejectedValue(new Error("nope"));

    await expect(mcpConnectionsActions.delete("m1")).rejects.toThrow("nope");

    expect(useMcpConnectionsStore.getState().data).toHaveLength(2);
    expect(cachedAgent("a1")).toBe(a1);
  });

  it("removes the connection from an open builder's draft and baseline", async () => {
    const a1 = agent("a1", { mcp_connections: ["m1", "m2"] });
    cacheAgents([a1]);
    const builder = useAgentBuilderStore.getState();
    await builder.init("a1");
    builder.setField("agent_name", "Renamed");
    deleteMcpConnection.mockResolvedValue(detachedFrom(a1));

    await mcpConnectionsActions.delete("m1");

    const after = useAgentBuilderStore.getState();
    expect(after.form?.mcp_connections).toEqual(["m2"]);
    expect(after.original?.mcp_connections).toEqual(["m2"]);
    // Only the user's own edit is pending; the dead id will not be re-sent.
    expect(after.changedFields()).toEqual({ agent_name: "Renamed" });
  });
});
