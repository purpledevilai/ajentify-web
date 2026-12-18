import { describe, it, expect, vi, beforeEach } from "vitest";
import type { ApiAgent, ApiLLMModel } from "@/types/api";

// --- API (the real stores sit on top of this) --------------------------------
const listAgents = vi.fn();
const updateAgent = vi.fn();
vi.mock("@/lib/api/agents", () => ({
  agentsApi: {
    list: (...a: unknown[]) => listAgents(...a),
    update: (...a: unknown[]) => updateAgent(...a),
  },
}));
const listModels = vi.fn();
vi.mock("@/lib/api/models", () => ({
  modelsApi: { list: (...a: unknown[]) => listModels(...a) },
}));
// The agents store loads the tools store first, which loads the parameter definitions.
vi.mock("@/lib/api/tools", () => ({
  toolsApi: { list: async () => ({ tools: [] }) },
}));
vi.mock("@/lib/api/parameter-definitions", () => ({
  pdApi: { list: async () => ({ parameter_definitions: [] }) },
}));

import {
  agentSavePatch,
  agentToForm,
  useAgentBuilderStore,
  type AgentFormState,
} from "../agent-builder-store";
import { useAgentsStore } from "../agents-store";
import { useModelDefaultsStore, useModelsStore } from "../models-store";
import { useOrgStore } from "../org-store";
import { usePdStore } from "../parameter-definitions-store";
import { resetAllStores } from "../registry";
import { useToolsStore } from "../tools-store";

function llm(model: string, over: Partial<ApiLLMModel> = {}): ApiLLMModel {
  return {
    model,
    model_provider: "openai",
    input_token_cost: 0,
    output_token_cost: 0,
    context_window_size: 1,
    ...over,
  };
}

const MODELS = [
  llm("gpt-4.1"),
  llm("gpt-5"),
  llm("gpt-realtime-2.1", { is_realtime: true }),
  llm("gpt-realtime-mini", { is_realtime: true }),
];
const DEFAULTS = { model_id: "gpt-4.1", voice_model_id: "gpt-realtime-2.1" };

function agent(over: Partial<ApiAgent> = {}): ApiAgent {
  return {
    agent_id: "a1",
    agent_name: "Reception",
    agent_description: "",
    prompt: "Answer the phone.",
    org_id: "o1",
    is_public: false,
    tools: [],
    mcp_connections: [],
    initialize_tool_id: null,
    model_id: "gpt-5",
    created_at: 1,
    updated_at: 1,
    ...over,
  };
}

/** An agent saved before `voice_model_id` existed: its voice row is in `model_id`. */
const LEGACY = agent({ model_id: "gpt-realtime-mini" });

const form = (a: ApiAgent): AgentFormState => agentToForm(a, MODELS).form;
const store = () => useAgentBuilderStore.getState();

/** The API as it answers an update: the stored agent with the body applied. */
function serverSaves(stored: ApiAgent) {
  updateAgent.mockImplementation(async (_id: string, body: Partial<ApiAgent>) => ({
    ...stored,
    ...body,
    updated_at: 2,
  }));
}

beforeEach(() => {
  for (const m of [listAgents, updateAgent, listModels]) m.mockReset();
  for (const s of [useAgentsStore, useModelsStore, useToolsStore, usePdStore, useAgentBuilderStore]) {
    s.getState().reset();
  }
  useModelDefaultsStore.setState({ defaults: null });
  useOrgStore.setState({ activeOrgId: "o1" });
  listModels.mockResolvedValue({ models: MODELS, defaults: DEFAULTS });
});

describe("the models store", () => {
  it("keeps the defaults that come with the list", async () => {
    await useModelsStore.getState().ensureLoaded();
    expect(useModelsStore.getState().data).toEqual(MODELS);
    expect(useModelDefaultsStore.getState().defaults).toEqual(DEFAULTS);
  });

  it("has no defaults on an API that does not send them, and still has the list", async () => {
    listModels.mockResolvedValue({ models: MODELS });
    await useModelsStore.getState().ensureLoaded();
    expect(useModelsStore.getState().data).toEqual(MODELS);
    expect(useModelDefaultsStore.getState().defaults).toBeNull();
  });

  it("follows a refresh, and forgets the defaults when the stores are reset", async () => {
    await useModelsStore.getState().ensureLoaded();
    listModels.mockResolvedValue({
      models: MODELS,
      defaults: { model_id: "gpt-5", voice_model_id: "gpt-realtime-mini" },
    });
    await useModelsStore.getState().refresh();
    expect(useModelDefaultsStore.getState().defaults).toEqual({
      model_id: "gpt-5",
      voice_model_id: "gpt-realtime-mini",
    });

    resetAllStores();
    expect(useModelDefaultsStore.getState().defaults).toBeNull();
    expect(useModelsStore.getState().loaded).toBe(false);
  });
});

describe("agentToForm", () => {
  it("copies both models of an agent that has them", () => {
    const out = agentToForm(agent({ model_id: "gpt-5", voice_model_id: "gpt-realtime-mini" }), MODELS);
    expect(out.form).toMatchObject({ model_id: "gpt-5", voice_model_id: "gpt-realtime-mini" });
    expect(out.modelIdIsVoiceRow).toBe(false);
  });

  it("leaves the voice model null (the platform default) when the agent names none", () => {
    expect(agentToForm(agent(), MODELS)).toMatchObject({
      form: { model_id: "gpt-5", voice_model_id: null },
      modelIdIsVoiceRow: false,
    });
    expect(agentToForm(agent({ model_id: null }), MODELS).form).toMatchObject({
      model_id: null,
      voice_model_id: null,
    });
  });

  it("moves a legacy agent's voice row to voice_model_id and shows messaging as the default", () => {
    expect(agentToForm(LEGACY, MODELS)).toMatchObject({
      form: { model_id: null, voice_model_id: "gpt-realtime-mini" },
      modelIdIsVoiceRow: true,
    });
  });

  it("keeps an explicit voice model over a voice row left in model_id", () => {
    expect(
      agentToForm(agent({ model_id: "gpt-realtime-mini", voice_model_id: "gpt-realtime-2.1" }), MODELS),
    ).toMatchObject({
      form: { model_id: null, voice_model_id: "gpt-realtime-2.1" },
      modelIdIsVoiceRow: true,
    });
  });

  it("copies the fields as stored when the models list is not there to recognise a voice row", () => {
    expect(agentToForm(LEGACY, [])).toMatchObject({
      form: { model_id: "gpt-realtime-mini", voice_model_id: null },
      modelIdIsVoiceRow: false,
    });
  });
});

describe("agentSavePatch", () => {
  it("sends only what changed for an agent with a messaging model in model_id", () => {
    const original = form(agent());
    expect(
      agentSavePatch({ form: { ...original }, original, modelIdIsVoiceRow: false, defaults: DEFAULTS }),
    ).toEqual({});
    expect(
      agentSavePatch({
        form: { ...original, voice_model_id: "gpt-realtime-mini" },
        original,
        modelIdIsVoiceRow: false,
        defaults: DEFAULTS,
      }),
    ).toEqual({ voice_model_id: "gpt-realtime-mini" });
    expect(
      agentSavePatch({
        form: { ...original, model_id: "gpt-4.1", prompt: "New." },
        original,
        modelIdIsVoiceRow: false,
        defaults: DEFAULTS,
      }),
    ).toEqual({ model_id: "gpt-4.1", prompt: "New." });
  });

  it("sends voice_model_id: null when the voice model goes back to the platform default", () => {
    const original = form(agent({ voice_model_id: "gpt-realtime-mini" }));
    expect(
      agentSavePatch({
        form: { ...original, voice_model_id: null },
        original,
        modelIdIsVoiceRow: false,
        defaults: DEFAULTS,
      }),
    ).toEqual({ voice_model_id: null });
  });

  describe("for a legacy agent (voice row in model_id)", () => {
    const original = form(LEGACY);
    const patch = (changed: Partial<AgentFormState>, defaults: typeof DEFAULTS | null = DEFAULTS) =>
      agentSavePatch({
        form: { ...original, ...changed },
        original,
        modelIdIsVoiceRow: true,
        defaults,
      });

    it("sends neither model while neither changed", () => {
      expect(patch({})).toEqual({});
      expect(patch({ prompt: "New prompt." })).toEqual({ prompt: "New prompt." });
    });

    it("sends the voice row as voice_model_id when the messaging model changes, so it is not lost", () => {
      expect(patch({ model_id: "gpt-5" })).toEqual({
        model_id: "gpt-5",
        voice_model_id: "gpt-realtime-mini",
      });
    });

    it("sends a messaging model too when the voice model changes, so the old row leaves model_id", () => {
      expect(patch({ voice_model_id: "gpt-realtime-2.1" })).toEqual({
        model_id: "gpt-4.1",
        voice_model_id: "gpt-realtime-2.1",
      });
    });

    it("sends both when the voice model goes to the platform default", () => {
      expect(patch({ voice_model_id: null })).toEqual({ model_id: "gpt-4.1", voice_model_id: null });
    });

    it("sends both as chosen when both change", () => {
      expect(patch({ model_id: "gpt-5", voice_model_id: null, prompt: "P" })).toEqual({
        model_id: "gpt-5",
        voice_model_id: null,
        prompt: "P",
      });
    });

    it("clears model_id with null when the default text model is not known", () => {
      expect(patch({ voice_model_id: "gpt-realtime-2.1" }, null)).toEqual({
        model_id: null,
        voice_model_id: "gpt-realtime-2.1",
      });
      // A messaging model the user picked needs no default.
      expect(patch({ model_id: "gpt-5" }, null)).toEqual({
        model_id: "gpt-5",
        voice_model_id: "gpt-realtime-mini",
      });
    });
  });
});

describe("the builder store with a legacy agent", () => {
  async function open(stored: ApiAgent) {
    listAgents.mockResolvedValue({ agents: [stored] });
    serverSaves(stored);
    await store().init(stored.agent_id);
  }

  it("opens it with its voice row as the voice model, messaging on the default, and not dirty", async () => {
    await open(LEGACY);

    expect(store().form).toMatchObject({ model_id: null, voice_model_id: "gpt-realtime-mini" });
    expect(store().savedModelIdIsVoiceRow).toBe(true);
    expect(store().isDirty()).toBe(false);
    expect(store().savePatch()).toEqual({});

    // Nothing to save, so nothing is sent.
    await store().save();
    expect(updateAgent).not.toHaveBeenCalled();
  });

  it("saves a new messaging model together with the voice model", async () => {
    await open(LEGACY);

    store().setField("model_id", "gpt-5");
    expect(store().isDirty()).toBe(true);
    await store().save();

    expect(updateAgent).toHaveBeenCalledTimes(1);
    expect(updateAgent).toHaveBeenCalledWith("a1", {
      model_id: "gpt-5",
      voice_model_id: "gpt-realtime-mini",
    });
    // The API's answer has both fields: the agent is a normal one from here on.
    expect(store().saveError).toBeNull();
    expect(store().form).toMatchObject({ model_id: "gpt-5", voice_model_id: "gpt-realtime-mini" });
    expect(store().savedModelIdIsVoiceRow).toBe(false);
    expect(store().isDirty()).toBe(false);

    // The next change of one model sends that model only.
    store().setField("voice_model_id", null);
    await store().save();
    expect(updateAgent).toHaveBeenLastCalledWith("a1", { voice_model_id: null });
  });

  it("saves a new voice model together with the default text model", async () => {
    await open(LEGACY);

    store().setField("voice_model_id", "gpt-realtime-2.1");
    await store().save();

    expect(updateAgent).toHaveBeenCalledWith("a1", {
      model_id: "gpt-4.1",
      voice_model_id: "gpt-realtime-2.1",
    });
    expect(store().form).toMatchObject({ model_id: "gpt-4.1", voice_model_id: "gpt-realtime-2.1" });
    expect(store().savedModelIdIsVoiceRow).toBe(false);
  });

  it("saves 'platform default voice' as voice_model_id: null with a text model in model_id", async () => {
    await open(LEGACY);

    store().setField("voice_model_id", null);
    await store().save();

    expect(updateAgent).toHaveBeenCalledWith("a1", { model_id: "gpt-4.1", voice_model_id: null });
    expect(store().form).toMatchObject({ model_id: "gpt-4.1", voice_model_id: null });
  });

  it("leaves the models alone when another field is saved", async () => {
    await open(LEGACY);

    store().setField("prompt", "Answer the phone politely.");
    await store().save();

    expect(updateAgent).toHaveBeenCalledWith("a1", { prompt: "Answer the phone politely." });
    // Still a legacy agent on the server, still shown the same way.
    expect(store().form).toMatchObject({ model_id: null, voice_model_id: "gpt-realtime-mini" });
    expect(store().savedModelIdIsVoiceRow).toBe(true);
    expect(store().isDirty()).toBe(false);
  });

  it("goes back to the same view on discard", async () => {
    await open(LEGACY);
    store().setField("model_id", "gpt-5");
    store().setField("voice_model_id", null);
    store().discard();
    expect(store().form).toMatchObject({ model_id: null, voice_model_id: "gpt-realtime-mini" });
    expect(store().isDirty()).toBe(false);
  });

  it("clears model_id with null on an API that sends no defaults", async () => {
    listModels.mockResolvedValue({ models: MODELS });
    await open(LEGACY);

    store().setField("voice_model_id", "gpt-realtime-2.1");
    await store().save();

    expect(updateAgent).toHaveBeenCalledWith("a1", {
      model_id: null,
      voice_model_id: "gpt-realtime-2.1",
    });
  });
});

describe("the builder store with an agent that has a messaging model", () => {
  it("opens it clean and sends one model when one changes", async () => {
    const stored = agent({ model_id: "gpt-5", voice_model_id: "gpt-realtime-mini" });
    listAgents.mockResolvedValue({ agents: [stored] });
    serverSaves(stored);
    await store().init("a1");

    expect(store().form).toMatchObject({ model_id: "gpt-5", voice_model_id: "gpt-realtime-mini" });
    expect(store().savedModelIdIsVoiceRow).toBe(false);
    expect(store().isDirty()).toBe(false);

    store().setField("model_id", "gpt-4.1");
    await store().save();
    expect(updateAgent).toHaveBeenCalledWith("a1", { model_id: "gpt-4.1" });
  });
});
