import type { DetachedAgent } from "@/types/api";
import {
  agentMentionsIntegration,
  agentUsesMcpConnection,
  agentUsesTool,
  type McpConnectionRefs,
  type PromptRef,
  type ToolRefs,
} from "./references";

/**
 * Copy for deleting a resource that agents can be attached to: the sentence
 * in the confirm dialog that says which agents will lose it, and the toast
 * that says how many did. Shared by the tools and MCP connections pages.
 */

export type DetachableKind = "tool" | "mcp_connection";

type NamedAgent = { agent_name: string } & ToolRefs & McpConnectionRefs;

/** Agent names listed in the dialog before the rest collapse to "and K more". */
const MAX_NAMES = 5;

function agentWord(n: number): string {
  return n === 1 ? "agent" : "agents";
}

/**
 * The "which agents use this" sentence of a delete confirmation.
 *
 * `ids` are the resources about to be deleted (several for a bulk delete — an
 * agent using more than one of them is counted once). `agents` is the cached
 * agents list, or `null` while it has not loaded, which yields a neutral
 * sentence instead of a wrong "No agents use it."
 */
export function detachConfirmSentence({
  kind,
  ids,
  agents,
}: {
  kind: DetachableKind;
  ids: string[];
  agents: NamedAgent[] | null;
}): string {
  const many = ids.length > 1;
  const subject = many ? "They" : "It";
  const object = many ? "them" : "it";
  const possessive = many ? "Their" : "Its";

  if (agents === null) {
    return kind === "mcp_connection"
      ? `${subject} will be removed from any agents that use ${object}, and ${possessive.toLowerCase()} tools will no longer be available to those agents.`
      : `${subject} will be removed from any agents that use ${object}.`;
  }

  const uses = kind === "tool" ? agentUsesTool : agentUsesMcpConnection;
  const users = agents.filter((a) => ids.some((id) => uses(a, id)));
  if (users.length === 0) return `No agents use ${object}.`;

  const names = users
    .slice(0, MAX_NAMES)
    .map((a) => a.agent_name.trim() || "Untitled agent")
    .join(", ");
  const rest = users.length - MAX_NAMES;
  const list = rest > 0 ? `${names} and ${rest} more` : names;
  const removed = `${subject} will be removed from ${users.length} ${agentWord(users.length)}: ${list}.`;
  if (kind !== "mcp_connection") return removed;
  return `${removed} ${possessive} tools will no longer be available to ${
    users.length === 1 ? "that agent" : "those agents"
  }.`;
}

/**
 * The "which agents rely on this" sentence of the integration delete
 * confirmation. Nothing is detached for an integration — the id lives in the
 * agents' prompts, which are the user's text — so this only names the agents
 * whose prompt mentions it. `agents` is `null` while the list has not loaded.
 */
export function integrationDeleteSentence({
  integrationId,
  agents,
}: {
  integrationId: string;
  agents: ({ agent_name: string } & PromptRef)[] | null;
}): string {
  if (agents === null) {
    return "Agents whose prompt uses this integration will no longer be able to use it.";
  }
  const users = agents.filter((a) => agentMentionsIntegration(a, integrationId));
  if (users.length === 0) return "No agent's prompt mentions it.";

  const names = users
    .slice(0, MAX_NAMES)
    .map((a) => a.agent_name.trim() || "Untitled agent")
    .join(", ");
  const rest = users.length - MAX_NAMES;
  const list = rest > 0 ? `${names} and ${rest} more` : names;
  return users.length === 1
    ? `1 agent's prompt mentions it and will no longer be able to use it: ${list}. Its prompt is not changed.`
    : `${users.length} agents' prompts mention it and will no longer be able to use it: ${list}. Their prompts are not changed.`;
}

/**
 * ` · removed from 2 agents` for the agents the API reports it detached the
 * resource from, or an empty string when there were none. Agents are counted
 * once even when several deleted resources were removed from them.
 */
export function removedFromAgentsSuffix(detached: DetachedAgent[]): string {
  const n = new Set(detached.map((a) => a.agent_id)).size;
  return n > 0 ? ` · removed from ${n} ${agentWord(n)}` : "";
}

/** Success toast for a delete, e.g. `Deleted "get_weather" · removed from 2 agents`. */
export function deletedMessage(
  subject: string,
  detached: DetachedAgent[]
): string {
  return `Deleted ${subject}${removedFromAgentsSuffix(detached)}`;
}
