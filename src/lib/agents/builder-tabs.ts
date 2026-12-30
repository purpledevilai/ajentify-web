/**
 * The agent builder shows one section at a time, as tabs. This is the list
 * of them, in the order they are shown, and the `?tab=` search parameter
 * that keeps the open one across a reload and a trip to another page and back.
 */
export const AGENT_BUILDER_TABS = [
  { id: "models", label: "Models" },
  { id: "prompt", label: "Prompt" },
  { id: "tools", label: "Tools" },
  { id: "filesystems", label: "Filesystems" },
  { id: "schedules", label: "Schedules" },
  { id: "phone-numbers", label: "Phone numbers" },
  { id: "mcp", label: "MCP" },
  { id: "settings", label: "Settings" },
] as const;

export type AgentBuilderTabId = (typeof AGENT_BUILDER_TABS)[number]["id"];

export const AGENT_BUILDER_TAB_IDS = AGENT_BUILDER_TABS.map((t) => t.id) as [
  AgentBuilderTabId,
  ...AgentBuilderTabId[],
];

export const DEFAULT_AGENT_BUILDER_TAB: AgentBuilderTabId = AGENT_BUILDER_TABS[0].id;

export const AGENT_BUILDER_TAB_PARAM = "tab";

export function isAgentBuilderTabId(value: unknown): value is AgentBuilderTabId {
  return (
    typeof value === "string" &&
    (AGENT_BUILDER_TAB_IDS as readonly string[]).includes(value)
  );
}

/** The tab a URL's search string names, or the first tab when it names none. */
export function agentBuilderTabFromSearch(search: string): AgentBuilderTabId {
  const value = new URLSearchParams(search).get(AGENT_BUILDER_TAB_PARAM);
  return isAgentBuilderTabId(value) ? value : DEFAULT_AGENT_BUILDER_TAB;
}

/**
 * `search` with the tab written into it and every other parameter kept. The
 * first tab is the URL without the parameter. Returns "" or a string that
 * starts with "?".
 */
export function searchWithAgentBuilderTab(
  search: string,
  tab: AgentBuilderTabId,
): string {
  const params = new URLSearchParams(search);
  if (tab === DEFAULT_AGENT_BUILDER_TAB) params.delete(AGENT_BUILDER_TAB_PARAM);
  else params.set(AGENT_BUILDER_TAB_PARAM, tab);
  const next = params.toString();
  return next ? `?${next}` : "";
}
