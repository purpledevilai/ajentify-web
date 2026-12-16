import { describe, it, expect } from "vitest";
import {
  isVoiceModel,
  messagingModelOptions,
  modelKind,
  resolveAgentModels,
  selectableModels,
  voiceModelOptions,
} from "@/lib/models";

const models = [
  { model: "live-a" },
  { model: "dead", is_decommissioned: true },
  { model: "live-b", is_decommissioned: false },
];

describe("selectableModels", () => {
  it("leaves out decommissioned models", () => {
    expect(selectableModels(models).map((m) => m.model)).toEqual(["live-a", "live-b"]);
    expect(selectableModels(models, null).map((m) => m.model)).toEqual(["live-a", "live-b"]);
    expect(selectableModels(models, "live-a").map((m) => m.model)).toEqual(["live-a", "live-b"]);
  });

  it("keeps a decommissioned model when it is the current value, in its place", () => {
    expect(selectableModels(models, "dead").map((m) => m.model)).toEqual(["live-a", "dead", "live-b"]);
  });

  it("does not change the list it was given", () => {
    const before = [...models];
    selectableModels(models, "dead");
    expect(models).toEqual(before);
  });
});

// --- Two models per agent --------------------------------------------------------

describe("isVoiceModel / modelKind", () => {
  it("reads a voice model off the row's is_realtime", () => {
    expect(isVoiceModel({ is_realtime: true })).toBe(true);
    expect(isVoiceModel({ is_realtime: false })).toBe(false);
    expect(isVoiceModel({})).toBe(false);
    expect(isVoiceModel(undefined)).toBe(false);
    expect(isVoiceModel(null)).toBe(false);
  });

  it("names the kind the way Aj is shown it", () => {
    expect(modelKind({ is_realtime: true })).toBe("voice");
    expect(modelKind({})).toBe("messaging");
  });
});

const ROWS = [
  { model: "gpt-5" },
  { model: "gpt-realtime-2.1", is_realtime: true },
  { model: "old-text", is_decommissioned: true },
  { model: "claude", is_realtime: false },
  { model: "old-voice", is_realtime: true, is_decommissioned: true },
  { model: "gpt-realtime-mini", is_realtime: true },
];

describe("messagingModelOptions", () => {
  it("offers the rows that are not voice models, in the list's order", () => {
    expect(messagingModelOptions(ROWS).map((m) => m.model)).toEqual(["gpt-5", "claude"]);
    expect(messagingModelOptions(ROWS, null).map((m) => m.model)).toEqual(["gpt-5", "claude"]);
  });

  it("keeps a decommissioned messaging model only as the current value", () => {
    expect(messagingModelOptions(ROWS, "old-text").map((m) => m.model)).toEqual([
      "gpt-5",
      "old-text",
      "claude",
    ]);
    expect(messagingModelOptions(ROWS, "gpt-5").map((m) => m.model)).toEqual(["gpt-5", "claude"]);
  });

  it("never offers a voice model, not even as the current value", () => {
    expect(messagingModelOptions(ROWS, "gpt-realtime-2.1").map((m) => m.model)).toEqual([
      "gpt-5",
      "claude",
    ]);
    expect(messagingModelOptions(ROWS, "old-voice").map((m) => m.model)).toEqual(["gpt-5", "claude"]);
  });
});

describe("voiceModelOptions", () => {
  it("offers the voice rows, in the list's order", () => {
    expect(voiceModelOptions(ROWS).map((m) => m.model)).toEqual([
      "gpt-realtime-2.1",
      "gpt-realtime-mini",
    ]);
  });

  it("keeps a decommissioned voice model only as the current value", () => {
    expect(voiceModelOptions(ROWS, "old-voice").map((m) => m.model)).toEqual([
      "gpt-realtime-2.1",
      "old-voice",
      "gpt-realtime-mini",
    ]);
  });

  it("never offers a messaging model, not even as the current value", () => {
    expect(voiceModelOptions(ROWS, "gpt-5").map((m) => m.model)).toEqual([
      "gpt-realtime-2.1",
      "gpt-realtime-mini",
    ]);
    expect(voiceModelOptions(ROWS, "old-text").map((m) => m.model)).toEqual([
      "gpt-realtime-2.1",
      "gpt-realtime-mini",
    ]);
  });
});

describe("resolveAgentModels", () => {
  const DEFAULTS = { model_id: "gpt-4.1", voice_model_id: "gpt-realtime-2.1" };

  it("reads an agent with both models as it is", () => {
    expect(
      resolveAgentModels({ model_id: "gpt-5", voice_model_id: "gpt-realtime-mini" }, ROWS, DEFAULTS),
    ).toEqual({
      messagingModelId: "gpt-5",
      effectiveMessagingModelId: "gpt-5",
      voiceModelId: "gpt-realtime-mini",
      effectiveVoiceModelId: "gpt-realtime-mini",
      isLegacy: false,
      modelIdIsVoiceRow: false,
    });
  });

  it("falls back to the platform default voice model when the agent names none", () => {
    for (const voice_model_id of [undefined, null, ""]) {
      expect(resolveAgentModels({ model_id: "gpt-5", voice_model_id }, ROWS, DEFAULTS)).toEqual({
        messagingModelId: "gpt-5",
        effectiveMessagingModelId: "gpt-5",
        voiceModelId: null,
        effectiveVoiceModelId: "gpt-realtime-2.1",
        isLegacy: false,
        modelIdIsVoiceRow: false,
      });
    }
  });

  it("falls back to the platform default text model when the agent names none", () => {
    for (const model_id of [undefined, null, ""]) {
      expect(resolveAgentModels({ model_id }, ROWS, DEFAULTS)).toEqual({
        messagingModelId: null,
        effectiveMessagingModelId: "gpt-4.1",
        voiceModelId: null,
        effectiveVoiceModelId: "gpt-realtime-2.1",
        isLegacy: false,
        modelIdIsVoiceRow: false,
      });
    }
  });

  it("reads a legacy agent: the voice row in model_id is its voice model, messaging is the default", () => {
    expect(resolveAgentModels({ model_id: "gpt-realtime-mini" }, ROWS, DEFAULTS)).toEqual({
      messagingModelId: null,
      effectiveMessagingModelId: "gpt-4.1",
      voiceModelId: null,
      effectiveVoiceModelId: "gpt-realtime-mini",
      isLegacy: true,
      modelIdIsVoiceRow: true,
    });
    // A decommissioned voice row is still a voice row.
    expect(resolveAgentModels({ model_id: "old-voice", voice_model_id: null }, ROWS, DEFAULTS)).toMatchObject({
      messagingModelId: null,
      effectiveVoiceModelId: "old-voice",
      isLegacy: true,
    });
  });

  it("puts voice_model_id before a voice row in model_id, and says the row is still there", () => {
    expect(
      resolveAgentModels(
        { model_id: "gpt-realtime-mini", voice_model_id: "gpt-realtime-2.1" },
        ROWS,
        DEFAULTS,
      ),
    ).toEqual({
      messagingModelId: null,
      effectiveMessagingModelId: "gpt-4.1",
      voiceModelId: "gpt-realtime-2.1",
      effectiveVoiceModelId: "gpt-realtime-2.1",
      isLegacy: false,
      modelIdIsVoiceRow: true,
    });
  });

  it("works without defaults (an API that does not send them yet): no name where the agent has none", () => {
    for (const defaults of [undefined, null, {}]) {
      expect(resolveAgentModels({ model_id: "gpt-5" }, ROWS, defaults)).toEqual({
        messagingModelId: "gpt-5",
        effectiveMessagingModelId: "gpt-5",
        voiceModelId: null,
        effectiveVoiceModelId: null,
        isLegacy: false,
        modelIdIsVoiceRow: false,
      });
      expect(resolveAgentModels({ model_id: "gpt-realtime-mini" }, ROWS, defaults)).toEqual({
        messagingModelId: null,
        effectiveMessagingModelId: null,
        voiceModelId: null,
        effectiveVoiceModelId: "gpt-realtime-mini",
        isLegacy: true,
        modelIdIsVoiceRow: true,
      });
    }
  });

  it("takes model_id as the messaging model while the models list is empty or does not have the row", () => {
    expect(resolveAgentModels({ model_id: "gpt-realtime-mini" }, [], DEFAULTS)).toMatchObject({
      messagingModelId: "gpt-realtime-mini",
      isLegacy: false,
      modelIdIsVoiceRow: false,
    });
    expect(resolveAgentModels({ model_id: "made-up" }, ROWS, DEFAULTS)).toMatchObject({
      messagingModelId: "made-up",
      effectiveVoiceModelId: "gpt-realtime-2.1",
      isLegacy: false,
    });
  });

  it("reads no agent as all defaults", () => {
    expect(resolveAgentModels(null, ROWS, DEFAULTS)).toEqual({
      messagingModelId: null,
      effectiveMessagingModelId: "gpt-4.1",
      voiceModelId: null,
      effectiveVoiceModelId: "gpt-realtime-2.1",
      isLegacy: false,
      modelIdIsVoiceRow: false,
    });
    expect(resolveAgentModels(undefined, [], null).effectiveVoiceModelId).toBeNull();
  });
});
