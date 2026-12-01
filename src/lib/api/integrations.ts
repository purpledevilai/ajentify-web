import { api } from "./client";
import type {
  ApiIntegration,
  GetIntegrationTypesResponse,
  GetIntegrationsResponse,
  IntegrationAuthCodeParams,
  IntegrationAuthUrlParams,
  IntegrationAuthUrlResponse,
} from "@/types/api";

export const integrationsApi = {
  /** The products that can be connected, with the access each one offers. */
  listTypes: () => api.get<GetIntegrationTypesResponse>("/integration-types"),
  /** Provider consent URL for connecting `type` with the chosen access. */
  authUrl: (body: IntegrationAuthUrlParams) =>
    api.post<IntegrationAuthUrlResponse>("/integration/auth-url", body),
  /** Finishes the provider redirect; `state` is opaque and verified by the API. */
  authCode: (body: IntegrationAuthCodeParams) =>
    api.post<ApiIntegration>("/integration/auth-code", body),
  list: (org_id?: string, type?: string) =>
    api.get<GetIntegrationsResponse>("/integrations", {
      query: { org_id, type },
    }),
  get: (integration_id: string) =>
    api.get<ApiIntegration>(`/integration/${integration_id}`),
  /** Removes the integration from Ajentify only; nothing is revoked at the provider. */
  delete: (integration_id: string) =>
    api.delete<void>(`/integration/${integration_id}`),
};
