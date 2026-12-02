import { describe, it, expect } from "vitest";
import {
  deletedMessage,
  detachConfirmSentence,
  integrationDeleteSentence,
  removedFromAgentsSuffix,
} from "../detach-copy";

type A = {
  agent_name: string;
  tools?: string[];
  mcp_connections?: string[];
  initialize_tool_id?: string | null;
};

function usingTool(name: string, toolId = "t1"): A {
  return { agent_name: name, tools: [toolId] };
}
function usingMcp(name: string, id = "m1"): A {
  return { agent_name: name, mcp_connections: [id] };
}

describe("detachConfirmSentence — tools", () => {
  it("names the one agent that uses it", () => {
    expect(
      detachConfirmSentence({
        kind: "tool",
        ids: ["t1"],
        agents: [usingTool("Alpha"), usingTool("Other", "t2")],
      })
    ).toBe("It will be removed from 1 agent: Alpha.");
  });

  it("counts an agent that only uses it as its initialize tool", () => {
    expect(
      detachConfirmSentence({
        kind: "tool",
        ids: ["t1"],
        agents: [usingTool("Alpha"), { agent_name: "Beta", tools: [], initialize_tool_id: "t1" }],
      })
    ).toBe("It will be removed from 2 agents: Alpha, Beta.");
  });

  it("lists exactly five names without a remainder", () => {
    const agents = ["A", "B", "C", "D", "E"].map((n) => usingTool(n));
    expect(detachConfirmSentence({ kind: "tool", ids: ["t1"], agents })).toBe(
      "It will be removed from 5 agents: A, B, C, D, E."
    );
  });

  it("shows five names and then how many more", () => {
    const agents = ["A", "B", "C", "D", "E", "F", "G"].map((n) => usingTool(n));
    expect(detachConfirmSentence({ kind: "tool", ids: ["t1"], agents })).toBe(
      "It will be removed from 7 agents: A, B, C, D, E and 2 more."
    );
  });

  it("says so when no agents use it", () => {
    expect(
      detachConfirmSentence({ kind: "tool", ids: ["t1"], agents: [usingTool("Other", "t2")] })
    ).toBe("No agents use it.");
    expect(detachConfirmSentence({ kind: "tool", ids: ["t1"], agents: [] })).toBe(
      "No agents use it."
    );
  });

  it("stays neutral while the agents list has not loaded", () => {
    expect(detachConfirmSentence({ kind: "tool", ids: ["t1"], agents: null })).toBe(
      "It will be removed from any agents that use it."
    );
  });

  it("does not match an MCP connection with the same id", () => {
    expect(
      detachConfirmSentence({ kind: "tool", ids: ["x"], agents: [usingMcp("Alpha", "x")] })
    ).toBe("No agents use it.");
  });

  it("falls back to a placeholder for an agent without a name", () => {
    expect(
      detachConfirmSentence({ kind: "tool", ids: ["t1"], agents: [usingTool("  ")] })
    ).toBe("It will be removed from 1 agent: Untitled agent.");
  });
});

describe("detachConfirmSentence — MCP connections", () => {
  it("adds that its tools go away for that agent", () => {
    expect(
      detachConfirmSentence({ kind: "mcp_connection", ids: ["m1"], agents: [usingMcp("Alpha")] })
    ).toBe(
      "It will be removed from 1 agent: Alpha. Its tools will no longer be available to that agent."
    );
  });

  it("adds that its tools go away for those agents", () => {
    const agents = ["A", "B", "C", "D", "E", "F"].map((n) => usingMcp(n));
    expect(detachConfirmSentence({ kind: "mcp_connection", ids: ["m1"], agents })).toBe(
      "It will be removed from 6 agents: A, B, C, D, E and 1 more. Its tools will no longer be available to those agents."
    );
  });

  it("says so when no agents use it", () => {
    expect(
      detachConfirmSentence({
        kind: "mcp_connection",
        ids: ["m1"],
        // A tool with the same id is not a use of the connection.
        agents: [usingMcp("Other", "m2"), usingTool("Alpha", "m1")],
      })
    ).toBe("No agents use it.");
  });

  it("stays neutral while the agents list has not loaded", () => {
    expect(detachConfirmSentence({ kind: "mcp_connection", ids: ["m1"], agents: null })).toBe(
      "It will be removed from any agents that use it, and its tools will no longer be available to those agents."
    );
  });
});

describe("detachConfirmSentence — several resources (bulk delete)", () => {
  it("counts an agent once even when it uses more than one of them", () => {
    const agents: A[] = [
      { agent_name: "Alpha", tools: ["t1", "t2"] },
      { agent_name: "Beta", tools: ["t2"] },
      { agent_name: "Gamma", tools: ["t9"] },
    ];
    expect(detachConfirmSentence({ kind: "tool", ids: ["t1", "t2"], agents })).toBe(
      "They will be removed from 2 agents: Alpha, Beta."
    );
  });

  it("uses plural wording for the unused and not-loaded cases", () => {
    expect(detachConfirmSentence({ kind: "tool", ids: ["t1", "t2"], agents: [] })).toBe(
      "No agents use them."
    );
    expect(detachConfirmSentence({ kind: "tool", ids: ["t1", "t2"], agents: null })).toBe(
      "They will be removed from any agents that use them."
    );
    expect(
      detachConfirmSentence({ kind: "mcp_connection", ids: ["m1", "m2"], agents: null })
    ).toBe(
      "They will be removed from any agents that use them, and their tools will no longer be available to those agents."
    );
  });

  it("uses plural wording for MCP connections in use", () => {
    expect(
      detachConfirmSentence({
        kind: "mcp_connection",
        ids: ["m1", "m2"],
        agents: [usingMcp("Alpha", "m2")],
      })
    ).toBe(
      "They will be removed from 1 agent: Alpha. Their tools will no longer be available to that agent."
    );
  });
});

describe("deletedMessage", () => {
  const a = { agent_id: "a1", agent_name: "Alpha" };
  const b = { agent_id: "a2", agent_name: "Beta" };

  it("is just the subject when nothing was detached", () => {
    expect(deletedMessage('"get_weather"', [])).toBe('Deleted "get_weather"');
    expect(removedFromAgentsSuffix([])).toBe("");
  });

  it("adds the count with the right plural", () => {
    expect(deletedMessage('"get_weather"', [a])).toBe(
      'Deleted "get_weather" · removed from 1 agent'
    );
    expect(deletedMessage('"get_weather"', [a, b])).toBe(
      'Deleted "get_weather" · removed from 2 agents'
    );
  });

  it("counts an agent once across several deleted resources", () => {
    expect(deletedMessage("3 tools", [a, b, a])).toBe("Deleted 3 tools · removed from 2 agents");
  });
});

describe("integrationDeleteSentence", () => {
  const agents = [
    { agent_name: "Inbox helper", prompt: "Use integration int_1 for mail." },
    { agent_name: "Scheduler", prompt: "calendar: int_2" },
    { agent_name: "", prompt: "int_1 again" },
    { agent_name: "No prompt", prompt: null },
  ];

  it("names the agents whose prompt mentions the id and says prompts are untouched", () => {
    expect(integrationDeleteSentence({ integrationId: "int_1", agents })).toBe(
      "2 agents' prompts mention it and will no longer be able to use it: Inbox helper, Untitled agent. Their prompts are not changed."
    );
    expect(integrationDeleteSentence({ integrationId: "int_2", agents })).toBe(
      "1 agent's prompt mentions it and will no longer be able to use it: Scheduler. Its prompt is not changed."
    );
  });

  it("says so when no prompt mentions it", () => {
    expect(integrationDeleteSentence({ integrationId: "int_9", agents })).toBe(
      "No agent's prompt mentions it."
    );
  });

  it("stays neutral while the agents list is unknown", () => {
    expect(integrationDeleteSentence({ integrationId: "int_1", agents: null })).toBe(
      "Agents whose prompt uses this integration will no longer be able to use it."
    );
  });

  it("collapses a long list after five names", () => {
    const many = Array.from({ length: 7 }, (_, i) => ({ agent_name: `A${i + 1}`, prompt: "int_1" }));
    expect(integrationDeleteSentence({ integrationId: "int_1", agents: many })).toContain(
      ": A1, A2, A3, A4, A5 and 2 more."
    );
  });
});
