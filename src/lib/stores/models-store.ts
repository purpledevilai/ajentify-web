import { create } from "zustand";
import { createListStore } from "./store-factory";
import { registerStore } from "./registry";
import { modelsApi } from "@/lib/api/models";
import type { ApiLLMModel, ApiModelDefaults } from "@/types/api";

interface ModelDefaultsState {
  /**
   * The platform's default messaging and voice model, from the same
   * `GET /models` response as the list. null until that has loaded, and on an
   * API that does not send `defaults` yet.
   */
  defaults: ApiModelDefaults | null;
}

/**
 * Kept beside the list (which is a plain list store) and written by its
 * fetcher, so the two always come from one response.
 */
export const useModelDefaultsStore = create<ModelDefaultsState>(() => ({
  defaults: null,
}));
registerStore({ reset: () => useModelDefaultsStore.setState({ defaults: null }) });

export const useModelsStore = createListStore<ApiLLMModel, "model">({
  name: "models",
  idKey: "model",
  fetcher: async () => {
    const res = await modelsApi.list();
    useModelDefaultsStore.setState({ defaults: res.defaults ?? null });
    return res.models;
  },
});
