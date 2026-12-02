import {
  withoutMcpConnection,
  withoutTool,
  type McpConnectionRefs,
  type ToolRefs,
} from "@/lib/agents/references";
import { useAgentsStore } from "./agents-store";
import { useAgentBuilderStore } from "./agent-builder-store";

/**
 * Deleting a tool or an MCP connection makes the API remove it from every
 * agent that used it. These mirror that removal in what the browser already
 * holds — the cached agents list and an open agent builder — so neither keeps
 * showing, or re-sending, an id that no longer exists. No refetch.
 *
 * Note for imports: `agents-store` imports `tools-store`, which imports this
 * module. The cycle is safe because every cross-store access here and there
 * happens inside a function, never while a module is being evaluated.
 */

/** Returns its argument unchanged when there is nothing to remove. */
type RefsPatch = <T extends ToolRefs & McpConnectionRefs>(refs: T) => T;

function patchCachedAgents(patch: RefsPatch) {
  const { loaded, data } = useAgentsStore.getState();
  if (!loaded) return;
  let changed = false;
  const next = data.map((agent) => {
    const patched = patch(agent);
    if (patched !== agent) changed = true;
    return patched;
  });
  // Untouched agents keep their identity; an untouched list keeps its own.
  if (changed) useAgentsStore.setState({ data: next });
}

function forget(patch: RefsPatch) {
  patchCachedAgents(patch);
  useAgentBuilderStore.getState().applyDetach(patch);

  // A list fetch that started before the delete can still land carrying the
  // old ids. Patch what it brings as soon as it settles.
  const { loading, refreshing } = useAgentsStore.getState();
  if (loading || refreshing) {
    const unsubscribe = useAgentsStore.subscribe((s) => {
      if (s.loading || s.refreshing) return;
      unsubscribe();
      patchCachedAgents(patch);
    });
  }
}

export function forgetDeletedTool(toolId: string) {
  forget((refs) => withoutTool(refs, toolId));
}

export function forgetDeletedMcpConnection(mcpConnectionId: string) {
  forget((refs) => withoutMcpConnection(refs, mcpConnectionId));
}
