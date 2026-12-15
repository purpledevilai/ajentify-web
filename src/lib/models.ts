import type { ApiLLMModel } from "@/types/api";

/**
 * The models a selector should offer: every model the provider still runs,
 * plus `currentModelId` even when it has been decommissioned (so an agent that
 * is still on a shut-down model shows what it has, and can be moved off it).
 */
export function selectableModels<M extends Pick<ApiLLMModel, "model" | "is_decommissioned">>(
  models: readonly M[],
  currentModelId?: string | null
): M[] {
  return models.filter((m) => !m.is_decommissioned || m.model === currentModelId);
}
