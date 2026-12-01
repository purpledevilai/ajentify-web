import { createListStore } from "./store-factory";
import { integrationsApi } from "@/lib/api/integrations";
import { useOrgStore } from "./org-store";
import type {
  ApiIntegration,
  ApiIntegrationType,
  IntegrationAuthCodeParams,
} from "@/types/api";

export const useIntegrationsStore = createListStore<
  ApiIntegration,
  "integration_id"
>({
  name: "integrations",
  idKey: "integration_id",
  fetcher: async () => {
    const orgId = useOrgStore.getState().activeOrgId ?? undefined;
    return (await integrationsApi.list(orgId)).integrations;
  },
});

/** The connectable products. Loaded on demand by the Integrations page. */
export const useIntegrationTypesStore = createListStore<
  ApiIntegrationType,
  "type"
>({
  name: "integration-types",
  idKey: "type",
  fetcher: async () => (await integrationsApi.listTypes()).types,
});

export const integrationsActions = {
  /**
   * Finishes a provider redirect: exchanges the code and puts the resulting
   * integration in the store. Reconnecting the same account returns the
   * existing integration, so this is an upsert.
   */
  async completeAuth(body: IntegrationAuthCodeParams) {
    const integration = await integrationsApi.authCode(body);
    const activeOrgId = useOrgStore.getState().activeOrgId;
    // The org comes from the signed state, which may not be the org this tab
    // is showing; only the active org's list lives in the store.
    if (!activeOrgId || integration.org_id === activeOrgId) {
      const store = useIntegrationsStore.getState();
      if (store.loading) {
        // The dashboard's first list fetch may have been read before the
        // exchange finished. Let it land first so it can't overwrite the row.
        await store.ensureLoaded().catch(() => undefined);
      }
      useIntegrationsStore.getState().upsert(integration);
    }
    return integration;
  },
  async delete(integration_id: string) {
    await integrationsApi.delete(integration_id);
    useIntegrationsStore.getState().removeById(integration_id);
  },
};
