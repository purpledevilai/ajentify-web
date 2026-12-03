import { createListStore } from "./store-factory";
import { mcpConnectionsApi } from "@/lib/api/mcp-connections";
import { useOrgStore } from "./org-store";
import { forgetDeletedMcpConnection } from "./detached-references";
import type {
  ApiMcpConnection,
  CreateMcpConnectionParams,
  DetachedAgent,
  UpdateMcpConnectionParams,
} from "@/types/api";

export const useMcpConnectionsStore = createListStore<
  ApiMcpConnection,
  "mcp_connection_id"
>({
  name: "mcp-connections",
  idKey: "mcp_connection_id",
  fetcher: async () => {
    const orgId = useOrgStore.getState().activeOrgId ?? undefined;
    return (await mcpConnectionsApi.list(orgId)).mcp_connections;
  },
});

export const mcpConnectionsActions = {
  async create(body: CreateMcpConnectionParams) {
    const params: CreateMcpConnectionParams = {
      ...body,
      org_id: body.org_id ?? useOrgStore.getState().activeOrgId ?? undefined,
    };
    const c = await mcpConnectionsApi.create(params);
    useMcpConnectionsStore.getState().upsert(c);
    return c;
  },
  async update(mcp_connection_id: string, body: UpdateMcpConnectionParams) {
    const c = await mcpConnectionsApi.update(mcp_connection_id, body);
    useMcpConnectionsStore.getState().upsert(c);
    return c;
  },
  /**
   * Deletes the connection. The API also removes it from every agent that
   * used it; the cached agents and an open agent builder are patched to
   * match, and the agents it was removed from are returned (empty when there
   * were none).
   */
  async delete(mcp_connection_id: string): Promise<DetachedAgent[]> {
    const res = await mcpConnectionsApi.delete(mcp_connection_id);
    useMcpConnectionsStore.getState().removeById(mcp_connection_id);
    // An API that predates detach-on-delete does not send the list and has
    // left the id on its agents; the caches keep mirroring the server then.
    const detached = res?.detached_agents;
    if (!detached) return [];
    forgetDeletedMcpConnection(mcp_connection_id);
    return detached;
  },
};
