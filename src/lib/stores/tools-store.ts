import { createListStore } from "./store-factory";
import { toolsApi } from "@/lib/api/tools";
import { useOrgStore } from "./org-store";
import { usePdStore } from "./parameter-definitions-store";
import { forgetDeletedTool } from "./detached-references";
import type {
  ApiTool,
  CreateToolParams,
  DetachedAgent,
  UpdateToolParams,
} from "@/types/api";

export const useToolsStore = createListStore<ApiTool, "tool_id">({
  name: "tools",
  idKey: "tool_id",
  fetcher: async () => {
    const orgId = useOrgStore.getState().activeOrgId ?? undefined;
    return (await toolsApi.list(orgId)).tools;
  },
  // Requested alongside the tools, not before them (see `dependencies` in
  // store-factory.ts): a tool's signature is read from its parameter definition.
  dependencies: [{ ensureLoaded: () => usePdStore.getState().ensureLoaded() }],
});

/**
 * Mutation helpers — call the API and reflect the result in the store so
 * the tools index updates without a refetch.
 */
export const toolsActions = {
  async create(body: CreateToolParams) {
    const params: CreateToolParams = {
      ...body,
      org_id: body.org_id ?? useOrgStore.getState().activeOrgId ?? undefined,
    };
    const t = await toolsApi.create(params);
    useToolsStore.getState().upsert(t);
    return t;
  },
  async update(tool_id: string, body: UpdateToolParams) {
    const t = await toolsApi.update(tool_id, body);
    useToolsStore.getState().upsert(t);
    return t;
  },
  /**
   * Deletes the tool. The API also removes it from every agent that used it;
   * the cached agents and an open agent builder are patched to match, and the
   * agents it was removed from are returned (empty when there were none).
   */
  async delete(tool_id: string): Promise<DetachedAgent[]> {
    const res = await toolsApi.delete(tool_id);
    useToolsStore.getState().removeById(tool_id);
    // An API that predates detach-on-delete does not send the list and has
    // left the id on its agents; the caches keep mirroring the server then.
    const detached = res?.detached_agents;
    if (!detached) return [];
    forgetDeletedTool(tool_id);
    return detached;
  },
};
