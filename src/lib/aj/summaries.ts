import type { ApiFilesystem, ApiMcpConnection, ApiPhoneNumber } from "@/types/api";

// --- What Aj's tools hand to the model -----------------------------------------
// Aj's conversation is stored and sent to a model provider, so each summary
// picks its fields explicitly: a credential the API adds to a row later can
// never ride along. Shared by the `list_*` tools and the tools that write.

/**
 * An MCP connection without its OAuth material (`access_token`,
 * `refresh_token`, `token_endpoint`, `client_id`, `issuer`). Only the server's
 * host is given: MCP URLs can carry a key in their path or query.
 */
export function toMcpConnectionSummary(c: ApiMcpConnection) {
  return {
    mcp_connection_id: c.mcp_connection_id,
    name: c.name,
    mcp_host: hostOf(c.mcp_url),
    requires_auth: c.requires_auth,
    selected_tools: (c.selected_tools ?? []).map((t) => ({
      name: t.name,
      description: shortDescription(t.description),
    })),
    stage_id: c.stage_id ?? null,
    logical_name: c.logical_name ?? null,
    created_at: c.created_at,
    updated_at: c.updated_at,
  };
}
export type McpConnectionSummary = ReturnType<typeof toMcpConnectionSummary>;

/**
 * A server's tool descriptions are its own text and can run to pages, and a
 * connection is listed with every tool it has selected.
 */
export const MCP_SUMMARY_TOOL_DESCRIPTION_MAX_CHARS = 300;

/** A description on one line, cut at `max` characters; null when there is none. */
export function shortDescription(
  description: string | null | undefined,
  max: number = MCP_SUMMARY_TOOL_DESCRIPTION_MAX_CHARS
): string | null {
  const flat = (description ?? "").replace(/\s+/g, " ").trim();
  if (!flat) return null;
  return flat.length <= max ? flat : `${flat.slice(0, Math.max(0, max - 1)).trimEnd()}…`;
}

/** The host of a URL, or null when it does not parse. */
export function hostOf(url: string): string | null {
  try {
    return new URL(url).host || null;
  } catch {
    return null;
  }
}

/** `root_path` is the path agents use: the filesystem id is the root segment. */
export function toFilesystemSummary(f: ApiFilesystem) {
  return {
    filesystem_id: f.filesystem_id,
    name: f.name,
    description: f.description,
    root_path: `/${f.filesystem_id}`,
    created_at: f.created_at,
    updated_at: f.updated_at,
  };
}
export type FilesystemSummary = ReturnType<typeof toFilesystemSummary>;

/** A phone number without anything from the Twilio account behind it. */
export function toPhoneNumberSummary(n: ApiPhoneNumber, agentNames: Map<string, string>) {
  return {
    phone_number_id: n.phone_number_id,
    phone_number: n.phone_number,
    friendly_name: n.friendly_name,
    provider: n.provider,
    ownership: n.ownership,
    agent_id: n.agent_id,
    agent_name: n.agent_id ? (agentNames.get(n.agent_id) ?? null) : null,
    created_at: n.created_at,
    updated_at: n.updated_at,
  };
}
export type PhoneNumberSummary = ReturnType<typeof toPhoneNumberSummary>;
