import { create } from "zustand";
import type {
  ApiAgent,
  ApiLLMModel,
  ApiModelDefaults,
  UpdateAgentParams,
} from "@/types/api";
import { useAgentsStore, agentsActions } from "./agents-store";
import { useModelDefaultsStore, useModelsStore } from "./models-store";
import { registerStore } from "./registry";
import { getErrorMessage } from "@/lib/api/errors";
import { resolveAgentModels } from "@/lib/models";

export type AgentFormState = {
  agent_name: string;
  agent_description: string;
  prompt: string;
  is_public: boolean;
  agent_speaks_first: boolean;
  tools: string[];
  mcp_connections: string[];
  uses_prompt_args: boolean;
  prompt_arg_names: string[];
  voice_id: string | null;
  realtime_voice: string | null;
  initialize_tool_id: string | null;
  /** The messaging model. null: the agent names none and the platform default answers. */
  model_id: string | null;
  /** The voice model. null: the platform default voice model. */
  voice_model_id: string | null;
};
type FormState = AgentFormState;

interface BuilderState {
  agentId: string | null;
  original: FormState | null;
  form: FormState | null;
  hydrating: boolean;
  saving: boolean;
  saveError: string | null;
  notFound: boolean;
  /**
   * The saved agent still has a voice row in `model_id` (see `agentToForm`).
   * `savePatch` then sends both models when either one changes.
   */
  savedModelIdIsVoiceRow: boolean;
  init: (agent_id: string) => Promise<void>;
  setField: <K extends keyof FormState>(key: K, value: FormState[K]) => void;
  isDirty: () => boolean;
  changedFields: () => Partial<FormState>;
  /** What `save` sends: the changed fields, completed by `agentSavePatch`. */
  savePatch: () => UpdateAgentParams;
  save: () => Promise<void>;
  discard: () => void;
  /**
   * Applies a removal that already happened on the server (a tool or MCP
   * connection the agent used was deleted) to the draft and to its saved
   * baseline. Patching both keeps the builder from showing "unsaved changes"
   * for it and from sending the dead id on the next save; the user's own
   * unsaved edits stay as they are. `patch` must return its argument
   * unchanged when there is nothing to remove.
   */
  applyDetach: (patch: (f: FormState) => FormState) => void;
  reset: () => void;
}

/**
 * The builder's form for a saved agent.
 *
 * The form always holds the messaging model in `model_id` and the voice model
 * in `voice_model_id`. An agent saved before `voice_model_id` existed has its
 * voice row in `model_id`: here that row moves to `voice_model_id` and
 * `model_id` becomes null (the platform default), which is how the API reads
 * such an agent. The saved baseline is this same form, so opening the agent
 * does not make it dirty. `modelIdIsVoiceRow` remembers that the stored
 * `model_id` is a voice row, for `agentSavePatch`.
 *
 * `models` is the `GET /models` list; without it no voice row is recognised
 * and the fields are copied as they are.
 */
export function agentToForm(
  a: ApiAgent,
  models: readonly Pick<ApiLLMModel, "model" | "is_realtime">[]
): { form: FormState; modelIdIsVoiceRow: boolean } {
  const resolved = resolveAgentModels(a, models);
  const form: FormState = {
    agent_name: a.agent_name,
    agent_description: a.agent_description,
    prompt: a.prompt,
    is_public: a.is_public,
    agent_speaks_first: a.agent_speaks_first ?? false,
    tools: a.tools ?? [],
    mcp_connections: a.mcp_connections ?? [],
    uses_prompt_args: a.uses_prompt_args ?? false,
    prompt_arg_names: a.prompt_arg_names ?? [],
    voice_id: a.voice_id ?? null,
    realtime_voice: a.realtime_voice ?? null,
    initialize_tool_id: a.initialize_tool_id ?? null,
    model_id: resolved.messagingModelId,
    // Without defaults the effective voice model is the agent's own, or the
    // voice row in its `model_id`, or null.
    voice_model_id: resolved.effectiveVoiceModelId,
  };
  return { form, modelIdIsVoiceRow: resolved.modelIdIsVoiceRow };
}

function changedFieldsOf(form: FormState, original: FormState): Partial<FormState> {
  const out: Partial<FormState> = {};
  (Object.keys(form) as (keyof FormState)[]).forEach((k) => {
    if (JSON.stringify(form[k]) !== JSON.stringify(original[k])) {
      (out as Record<string, unknown>)[k] = form[k];
    }
  });
  return out;
}

/**
 * The body of the update that saves `form` over `original`: the fields that
 * changed.
 *
 * One addition, for an agent whose stored `model_id` is a voice row
 * (`modelIdIsVoiceRow`): when either model changed, both are sent. The API
 * reads such an agent's voice model out of `model_id`, so a new messaging
 * model alone would drop the voice model, and a new voice model (or "default")
 * alone would leave the old row in `model_id`. `voice_model_id` goes as the
 * form has it, null included. `model_id` goes as the form has it too; when the
 * form has none (shown as "Default") the platform default text model is named
 * if it is known, and otherwise null is sent, which clears the voice row and
 * leaves the choice to the platform.
 */
export function agentSavePatch(input: {
  form: FormState;
  original: FormState;
  modelIdIsVoiceRow: boolean;
  defaults?: Partial<ApiModelDefaults> | null;
}): UpdateAgentParams {
  const { form, original, modelIdIsVoiceRow, defaults } = input;
  const patch = changedFieldsOf(form, original) as UpdateAgentParams;
  if (modelIdIsVoiceRow && ("model_id" in patch || "voice_model_id" in patch)) {
    patch.model_id = form.model_id ?? (defaults?.model_id || null);
    patch.voice_model_id = form.voice_model_id;
  }
  return patch;
}

/** Reads the models list as it is now: voice rows are recognised from it. */
function fromAgent(a: ApiAgent) {
  return agentToForm(a, useModelsStore.getState().data);
}

export const useAgentBuilderStore = create<BuilderState>((set, get) => ({
  agentId: null,
  original: null,
  form: null,
  hydrating: false,
  saving: false,
  saveError: null,
  notFound: false,
  savedModelIdIsVoiceRow: false,

  async init(agent_id) {
    if (get().agentId === agent_id && get().form) return;
    set({
      agentId: agent_id,
      hydrating: true,
      form: null,
      original: null,
      saveError: null,
      notFound: false,
      savedModelIdIsVoiceRow: false,
    });
    const agent = await useAgentsStore.getState().getById(agent_id);
    if (!agent) {
      set({ hydrating: false, notFound: true });
      return;
    }
    // The agents list loads the models first, so this normally returns at
    // once. A failure leaves the list empty and the model fields as stored.
    await useModelsStore
      .getState()
      .ensureLoaded()
      .catch(() => {});
    // Another agent was opened while this one was loading.
    if (get().agentId !== agent_id) return;
    const base = fromAgent(agent);
    set({
      form: base.form,
      original: base.form,
      savedModelIdIsVoiceRow: base.modelIdIsVoiceRow,
      hydrating: false,
    });
  },

  setField(key, value) {
    const f = get().form;
    if (!f) return;
    set({ form: { ...f, [key]: value } });
  },

  isDirty() {
    const { form, original } = get();
    return !!form && !!original && JSON.stringify(form) !== JSON.stringify(original);
  },

  changedFields() {
    const { form, original } = get();
    if (!form || !original) return {};
    return changedFieldsOf(form, original);
  },

  savePatch() {
    const { form, original, savedModelIdIsVoiceRow } = get();
    if (!form || !original) return {};
    return agentSavePatch({
      form,
      original,
      modelIdIsVoiceRow: savedModelIdIsVoiceRow,
      defaults: useModelDefaultsStore.getState().defaults,
    });
  },

  async save() {
    const { agentId, form } = get();
    if (!agentId || !form) return;
    if (!get().isDirty()) return;
    set({ saving: true, saveError: null });
    try {
      const updated = await agentsActions.update(agentId, get().savePatch());
      const base = fromAgent(updated);
      set({
        form: base.form,
        original: base.form,
        savedModelIdIsVoiceRow: base.modelIdIsVoiceRow,
        saving: false,
      });
    } catch (e) {
      const fallback = e instanceof Error ? e.message : "Save failed";
      set({ saving: false, saveError: getErrorMessage(e, fallback) });
    }
  },

  discard() {
    const { original } = get();
    if (original) set({ form: { ...original }, saveError: null });
  },

  applyDetach(patch) {
    const { form, original } = get();
    if (!form || !original) return;
    const nextForm = patch(form);
    const nextOriginal = patch(original);
    if (nextForm === form && nextOriginal === original) return;
    set({ form: nextForm, original: nextOriginal });
  },

  reset() {
    set({
      agentId: null,
      original: null,
      form: null,
      hydrating: false,
      saving: false,
      saveError: null,
      notFound: false,
      savedModelIdIsVoiceRow: false,
    });
  },
}));

registerStore({ reset: () => useAgentBuilderStore.getState().reset() });
