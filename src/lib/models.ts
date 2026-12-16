import type { ApiAgent, ApiLLMModel, ApiModelDefaults } from "@/types/api";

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

/**
 * Whether a models row is a voice model: one an agent names as its
 * `voice_model_id`, and never as its messaging `model_id`. The dashboard's
 * copy of the API's `is_voice_model` (`Services/AgentModels.py`), and the one
 * place here that reads `is_realtime` for that purpose.
 */
export function isVoiceModel(
  row: Pick<ApiLLMModel, "is_realtime"> | null | undefined
): boolean {
  return !!row?.is_realtime;
}

export type ModelKind = "messaging" | "voice";

export function modelKind(row: Pick<ApiLLMModel, "is_realtime">): ModelKind {
  return isVoiceModel(row) ? "voice" : "messaging";
}

type SelectorRow = Pick<ApiLLMModel, "model" | "is_decommissioned" | "is_realtime">;

/** What the "Messaging model" selector offers: the rows that are not voice models. */
export function messagingModelOptions<M extends SelectorRow>(
  models: readonly M[],
  currentModelId?: string | null
): M[] {
  return selectableModels(
    models.filter((m) => !isVoiceModel(m)),
    currentModelId
  );
}

/** What the "Voice model" selector offers below its "Default" option: the voice rows. */
export function voiceModelOptions<M extends SelectorRow>(
  models: readonly M[],
  currentModelId?: string | null
): M[] {
  return selectableModels(
    models.filter((m) => isVoiceModel(m)),
    currentModelId
  );
}

/** The two models of one agent, as the dashboard shows and saves them. */
export interface AgentModels {
  /**
   * The messaging (text) model the agent names. null when it names none, or
   * when its `model_id` is a voice row: the platform default answers then.
   */
  messagingModelId: string | null;
  /** `messagingModelId`, or the platform default; null when that is not known. */
  effectiveMessagingModelId: string | null;
  /** The agent's own `voice_model_id`; null when it has none. */
  voiceModelId: string | null;
  /**
   * The model a voice call runs on: `voice_model_id`, else a voice row still
   * in `model_id`, else the platform default (null when that is not known).
   */
  effectiveVoiceModelId: string | null;
  /**
   * An agent saved before `voice_model_id` existed: its `model_id` is a voice
   * row and it has no `voice_model_id`. That row is its voice model.
   */
  isLegacy: boolean;
  /**
   * `model_id` holds a voice row, with or without a `voice_model_id` beside
   * it. A save that changes either model has to send both, or the API keeps
   * reading the voice model out of `model_id`.
   */
  modelIdIsVoiceRow: boolean;
}

/**
 * Reads an agent's messaging and voice model the way the API resolves them
 * (`Services/AgentModels.py`: `text_model_id_for`, `voice_model_for`).
 *
 * `models` is the list from `GET /models`; with an empty list (not loaded
 * yet) no row can be recognised as a voice row, so `model_id` is taken as the
 * messaging model. `defaults` may be missing on an API that predates the
 * field: the effective ids are then null where the agent names no model.
 */
export function resolveAgentModels(
  agent: Pick<ApiAgent, "model_id" | "voice_model_id"> | null | undefined,
  models: readonly Pick<ApiLLMModel, "model" | "is_realtime">[],
  defaults?: Partial<ApiModelDefaults> | null
): AgentModels {
  const modelId = agent?.model_id || null;
  const voiceModelId = agent?.voice_model_id || null;
  const modelIdIsVoiceRow =
    modelId !== null && isVoiceModel(models.find((m) => m.model === modelId));
  const messagingModelId = modelIdIsVoiceRow ? null : modelId;
  return {
    messagingModelId,
    effectiveMessagingModelId: messagingModelId ?? (defaults?.model_id || null),
    voiceModelId,
    effectiveVoiceModelId:
      voiceModelId ?? (modelIdIsVoiceRow ? modelId : null) ?? (defaults?.voice_model_id || null),
    isLegacy: modelIdIsVoiceRow && voiceModelId === null,
    modelIdIsVoiceRow,
  };
}
