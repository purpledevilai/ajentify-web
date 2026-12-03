/**
 * Which agents point at a custom tool or an MCP connection, and what an agent
 * looks like once that pointer is gone. Pure functions: the stores and the
 * delete dialogs share them so "who uses this" and "what gets removed" can
 * never disagree.
 *
 * The shapes are structural on purpose — the agent builder's form carries the
 * same three fields as an `ApiAgent` and is patched with the same functions.
 */

export interface ToolRefs {
  tools?: string[];
  initialize_tool_id?: string | null;
}

export interface McpConnectionRefs {
  mcp_connections?: string[];
}

/** True when the tool is attached to the agent or is its initialize tool. */
export function agentUsesTool(agent: ToolRefs, toolId: string): boolean {
  return (
    (agent.tools ?? []).includes(toolId) || agent.initialize_tool_id === toolId
  );
}

export function agentUsesMcpConnection(
  agent: McpConnectionRefs,
  mcpConnectionId: string
): boolean {
  return (agent.mcp_connections ?? []).includes(mcpConnectionId);
}

export function agentsUsingTool<T extends ToolRefs>(
  agents: T[],
  toolId: string
): T[] {
  return agents.filter((a) => agentUsesTool(a, toolId));
}

export function agentsUsingMcpConnection<T extends McpConnectionRefs>(
  agents: T[],
  mcpConnectionId: string
): T[] {
  return agents.filter((a) => agentUsesMcpConnection(a, mcpConnectionId));
}

/**
 * The agent without the tool: every occurrence dropped from `tools`, and
 * `initialize_tool_id` cleared when it was that tool. Returns the same object
 * when the agent did not use the tool.
 */
export function withoutTool<T extends ToolRefs>(agent: T, toolId: string): T {
  if (!agentUsesTool(agent, toolId)) return agent;
  return {
    ...agent,
    ...(agent.tools && { tools: agent.tools.filter((id) => id !== toolId) }),
    ...(agent.initialize_tool_id === toolId && { initialize_tool_id: null }),
  };
}

/**
 * The agent without the MCP connection (every occurrence dropped). Returns
 * the same object when the agent did not use the connection.
 */
export function withoutMcpConnection<T extends McpConnectionRefs>(
  agent: T,
  mcpConnectionId: string
): T {
  if (!agentUsesMcpConnection(agent, mcpConnectionId)) return agent;
  return {
    ...agent,
    mcp_connections: (agent.mcp_connections ?? []).filter(
      (id) => id !== mcpConnectionId
    ),
  };
}

/**
 * Integrations are not attached to agents: an agent uses one because its id is
 * written in the prompt and passed to the integration tools. "Mentions" is
 * therefore the only link there is.
 */
export interface PromptRef {
  prompt?: string | null;
}

export function agentMentionsIntegration(
  agent: PromptRef,
  integrationId: string
): boolean {
  return !!integrationId && (agent.prompt ?? "").includes(integrationId);
}

export function agentsMentioningIntegration<T extends PromptRef>(
  agents: T[],
  integrationId: string
): T[] {
  return agents.filter((a) => agentMentionsIntegration(a, integrationId));
}
