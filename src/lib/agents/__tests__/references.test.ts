import { describe, it, expect } from "vitest";
import type { ApiAgent } from "@/types/api";
import {
  agentUsesMcpConnection,
  agentUsesTool,
  agentsUsingMcpConnection,
  agentsUsingTool,
  withoutMcpConnection,
  withoutTool,
} from "../references";

function agent(over: Partial<ApiAgent> = {}): ApiAgent {
  return {
    agent_id: "a1",
    agent_name: "Alpha",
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

describe("agentsUsingTool", () => {
  const inTools = agent({ agent_id: "a1", tools: ["t1", "t2"] });
  const asInit = agent({ agent_id: "a2", tools: ["t2"], initialize_tool_id: "t1" });
  const both = agent({ agent_id: "a3", tools: ["t1"], initialize_tool_id: "t1" });
  const neither = agent({ agent_id: "a4", tools: ["t2"], initialize_tool_id: "t3" });
  const bare = agent({
    agent_id: "a5",
    tools: undefined,
    mcp_connections: undefined,
    initialize_tool_id: undefined,
  });

  it("finds agents that list the tool or use it as their initialize tool", () => {
    expect(agentsUsingTool([inTools, asInit, both, neither, bare], "t1")).toEqual([
      inTools,
      asInit,
      both,
    ]);
  });

  it("keeps the input order and returns nothing for an unused tool", () => {
    expect(agentsUsingTool([both, inTools], "t1")).toEqual([both, inTools]);
    expect(agentsUsingTool([inTools, asInit, bare], "nope")).toEqual([]);
    expect(agentsUsingTool([], "t1")).toEqual([]);
  });

  it("agentUsesTool tolerates agents without the optional fields", () => {
    expect(agentUsesTool(bare, "t1")).toBe(false);
    expect(agentUsesTool({ initialize_tool_id: "t1" }, "t1")).toBe(true);
  });
});

describe("agentsUsingMcpConnection", () => {
  it("finds agents that list the connection", () => {
    const uses = agent({ agent_id: "a1", mcp_connections: ["m1", "m2"] });
    const other = agent({ agent_id: "a2", mcp_connections: ["m2"] });
    const bare = agent({ agent_id: "a3", mcp_connections: undefined });
    expect(agentsUsingMcpConnection([uses, other, bare], "m1")).toEqual([uses]);
    expect(agentsUsingMcpConnection([uses, other, bare], "m2")).toEqual([uses, other]);
    expect(agentsUsingMcpConnection([uses, other, bare], "nope")).toEqual([]);
    expect(agentUsesMcpConnection(bare, "m1")).toBe(false);
  });

  it("does not confuse a tool id with a connection id", () => {
    const a = agent({ tools: ["x"], initialize_tool_id: "x", mcp_connections: [] });
    expect(agentsUsingMcpConnection([a], "x")).toEqual([]);
  });
});

describe("withoutTool", () => {
  it("removes every occurrence from tools and keeps the rest in order", () => {
    const a = agent({ tools: ["t1", "t2", "t1", "t3"] });
    const next = withoutTool(a, "t1");
    expect(next.tools).toEqual(["t2", "t3"]);
    expect(next.initialize_tool_id).toBeNull();
  });

  it("clears initialize_tool_id when it is the tool", () => {
    const a = agent({ tools: ["t2"], initialize_tool_id: "t1" });
    const next = withoutTool(a, "t1");
    expect(next.initialize_tool_id).toBeNull();
    expect(next.tools).toEqual(["t2"]);
  });

  it("keeps a different initialize tool", () => {
    const a = agent({ tools: ["t1", "t2"], initialize_tool_id: "t2" });
    const next = withoutTool(a, "t1");
    expect(next.tools).toEqual(["t2"]);
    expect(next.initialize_tool_id).toBe("t2");
  });

  it("returns a new object and leaves the input untouched", () => {
    const a = agent({ tools: ["t1", "t2"], initialize_tool_id: "t1", mcp_connections: ["m1"] });
    const next = withoutTool(a, "t1");
    expect(next).not.toBe(a);
    expect(a.tools).toEqual(["t1", "t2"]);
    expect(a.initialize_tool_id).toBe("t1");
    // Everything else rides along.
    expect(next).toEqual({ ...a, tools: ["t2"], initialize_tool_id: null });
  });

  it("returns the same object when the agent does not use the tool", () => {
    const a = agent({ tools: ["t2"], initialize_tool_id: "t3" });
    expect(withoutTool(a, "t1")).toBe(a);
    const bare = agent({ tools: undefined, initialize_tool_id: undefined });
    expect(withoutTool(bare, "t1")).toBe(bare);
  });

  it("does not invent a tools list on an agent that only had the initialize tool", () => {
    const a = agent({ tools: undefined, initialize_tool_id: "t1" });
    const next = withoutTool(a, "t1");
    expect(next.initialize_tool_id).toBeNull();
    expect(next.tools).toBeUndefined();
  });

  it("patches the agent builder's form shape too", () => {
    const form = { agent_name: "x", tools: ["t1"], initialize_tool_id: "t1" as string | null };
    expect(withoutTool(form, "t1")).toEqual({
      agent_name: "x",
      tools: [],
      initialize_tool_id: null,
    });
  });
});

describe("withoutMcpConnection", () => {
  it("removes every occurrence and keeps the rest in order", () => {
    const a = agent({ mcp_connections: ["m1", "m2", "m1"], tools: ["t1"] });
    const next = withoutMcpConnection(a, "m1");
    expect(next).not.toBe(a);
    expect(next.mcp_connections).toEqual(["m2"]);
    expect(next.tools).toEqual(["t1"]);
    expect(a.mcp_connections).toEqual(["m1", "m2", "m1"]);
  });

  it("returns the same object when the agent does not use the connection", () => {
    const a = agent({ mcp_connections: ["m2"] });
    expect(withoutMcpConnection(a, "m1")).toBe(a);
    const bare = agent({ mcp_connections: undefined });
    expect(withoutMcpConnection(bare, "m1")).toBe(bare);
  });
});
