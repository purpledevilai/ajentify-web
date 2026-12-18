import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it, expect, vi, beforeEach } from "vitest";
import type { ApiAgent, ApiLLMModel, ApiPhoneNumber } from "@/types/api";

const listPhoneNumbers = vi.fn();
const createPhoneNumber = vi.fn();
const updatePhoneNumber = vi.fn();
vi.mock("@/lib/api/phone-numbers", () => ({
  phoneNumbersApi: {
    listByOrg: (...a: unknown[]) => listPhoneNumbers(...a),
    create: (...a: unknown[]) => createPhoneNumber(...a),
    update: (...a: unknown[]) => updatePhoneNumber(...a),
  },
}));

const listAgents = vi.fn();
vi.mock("@/lib/api/agents", () => ({
  agentsApi: { list: (...a: unknown[]) => listAgents(...a) },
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

import { ajIntents, useAjIntentsStore } from "../intents";
import {
  createPhoneToolHandlers,
  resolveRegisterPhoneNumber,
  type RegisterPhoneNumberArgs,
  type SetPhoneNumberAgentArgs,
} from "../phone-tools";
import { ApiError } from "@/lib/api/errors";
import { useAgentsStore } from "@/lib/stores/agents-store";
import { useModelsStore } from "@/lib/stores/models-store";
import { useOrgStore } from "@/lib/stores/org-store";
import { usePdStore } from "@/lib/stores/parameter-definitions-store";
import { usePhoneNumbersStore } from "@/lib/stores/phone-numbers-store";
import { useToolsStore } from "@/lib/stores/tools-store";

const SID = "AC" + "0123456789abcdef".repeat(2);
/** The shape of a Twilio auth token: 32 hex characters. */
const AUTH_TOKEN = "9f8e7d6c5b4a39281706f5e4d3c2b1a0";

function agent(over: Partial<ApiAgent> = {}): ApiAgent {
  return {
    agent_id: "agent_rt",
    agent_name: "Reception",
    agent_description: "",
    prompt: "",
    org_id: "o1",
    is_public: false,
    model_id: "gpt-realtime",
    created_at: 1,
    updated_at: 1,
    ...over,
  };
}

const AGENTS = [
  agent(),
  agent({ agent_id: "agent_text", agent_name: "Texty", model_id: "gpt-4o" }),
  agent({ agent_id: "agent_default", agent_name: "Default", model_id: undefined }),
];

const MODELS: ApiLLMModel[] = [
  { model: "gpt-realtime", model_provider: "openai", input_token_cost: 0, output_token_cost: 0, context_window_size: 1, is_realtime: true },
  { model: "gpt-4o", model_provider: "openai", input_token_cost: 0, output_token_cost: 0, context_window_size: 1 },
];

function phoneNumber(over: Partial<ApiPhoneNumber> = {}): ApiPhoneNumber {
  return {
    phone_number_id: "pn_1",
    org_id: "o1",
    phone_number: "+61400000000",
    provider: "twilio",
    ownership: "byo",
    agent_id: null,
    friendly_name: "Front desk",
    twilio_account_sid: "AC-ACCOUNT-SID",
    twilio_phone_number_sid: "PN-NUMBER-SID",
    has_twilio_auth_token: true,
    created_by: "user_1",
    created_at: 1,
    updated_at: 2,
    ...over,
  };
}

const navigateTo = vi.fn();
const handlers = createPhoneToolHandlers({ navigateTo });

/** Handlers ignore the SDK's call metadata; this keeps the calls short. */
const register = (args: unknown) =>
  handlers.register_phone_number(args as RegisterPhoneNumberArgs, {
    toolCallId: "call_1",
    toolName: "register_phone_number",
  });
const setAgent = (args: unknown) =>
  handlers.set_phone_number_agent(args as SetPhoneNumberAgentArgs, {
    toolCallId: "call_1",
    toolName: "set_phone_number_agent",
  });

const pendingIntent = () => useAjIntentsStore.getState().registerPhoneNumber;

/** Every key of a result, at any depth. */
function keysOf(value: unknown, into: string[] = []): string[] {
  if (Array.isArray(value)) {
    for (const item of value) keysOf(item, into);
  } else if (value && typeof value === "object") {
    for (const [key, child] of Object.entries(value)) {
      into.push(key);
      keysOf(child, into);
    }
  }
  return into;
}

beforeEach(() => {
  for (const mock of [
    listPhoneNumbers,
    createPhoneNumber,
    updatePhoneNumber,
    listAgents,
    listModels,
    navigateTo,
  ]) {
    mock.mockReset();
  }
  listPhoneNumbers.mockResolvedValue({ phone_numbers: [phoneNumber()] });
  listAgents.mockResolvedValue({ agents: AGENTS });
  listModels.mockResolvedValue({ models: MODELS });
  for (const store of [usePhoneNumbersStore, useAgentsStore, useModelsStore, useToolsStore, usePdStore]) {
    store.getState().reset();
  }
  ajIntents.reset();
  useOrgStore.setState({ activeOrgId: "o1" });
});

describe("register_phone_number", () => {
  it("hands what it knows to the Phone numbers page, goes there and waits for the user", async () => {
    const result = await register({
      phone_number: "+61481613228",
      friendly_name: "  Sales line ",
      agent_id: "agent_rt",
      twilio_account_sid: SID,
    });

    expect(pendingIntent()).toEqual({
      phone_number: "+61481613228",
      friendly_name: "Sales line",
      agent_id: "agent_rt",
      twilio_account_sid: SID,
    });
    expect(navigateTo).toHaveBeenCalledTimes(1);
    expect(navigateTo).toHaveBeenCalledWith("/app/phone-numbers");
    expect(result).toEqual({
      ok: true,
      status: "waiting_for_user",
      user_action: expect.stringContaining("The user types their Twilio Auth Token into the dialog"),
      then: expect.stringContaining("list_phone_numbers"),
      phone_number: "+61481613228",
      friendly_name: "Sales line",
      agent_id: "agent_rt",
      agent_name: "Reception",
      has_twilio_account_sid: true,
      voice_webhook: { url: "https://api.test.invalid/telephony/twilio/voice", method: "POST" },
      page: "/app/phone-numbers",
    });
    if (!result.ok || !("status" in result)) throw new Error("expected a waiting result");
    expect(result.user_action).toContain(
      "with +61481613228, the friendly name 'Sales line', the answering agent 'Reception', the Twilio Account SID filled in"
    );
    expect(result.user_action).toContain("Nothing is registered until they do");
    expect(result.user_action).toContain("Never ask for the token in the chat");
    // It registers nothing itself.
    expect(createPhoneNumber).not.toHaveBeenCalled();
    expect(updatePhoneNumber).not.toHaveBeenCalled();
  });

  it("records the intent before it navigates, so the page finds it on arrival", async () => {
    let intentAtNavigation: unknown = "not called";
    navigateTo.mockImplementation(() => {
      intentAtNavigation = pendingIntent();
    });
    await register({ phone_number: "+61481613228" });
    expect(intentAtNavigation).toMatchObject({ phone_number: "+61481613228" });
  });

  it.each([
    ["absent", {}],
    ["null", { friendly_name: null, agent_id: null, twilio_account_sid: null }],
    ['""', { friendly_name: "", agent_id: "", twilio_account_sid: "  " }],
  ])("treats optional arguments that are %s as left out", async (_label, extra) => {
    const result = await register({ phone_number: "+61481613228", ...extra });

    expect(result).toMatchObject({
      ok: true,
      status: "waiting_for_user",
      phone_number: "+61481613228",
      friendly_name: null,
      agent_id: null,
      agent_name: null,
      has_twilio_account_sid: false,
    });
    expect(pendingIntent()).toEqual({
      phone_number: "+61481613228",
      friendly_name: null,
      agent_id: null,
      twilio_account_sid: null,
    });
    // Nothing about agents is needed, so they are not loaded.
    expect(listAgents).not.toHaveBeenCalled();
    if (!result.ok || !("status" in result)) throw new Error("expected a waiting result");
    // With no agent, says how one is attached afterwards.
    expect(result.then).toContain("set_phone_number_agent");
  });

  it("cleans up a number written with spaces, dashes or a 00 prefix", async () => {
    expect(await register({ phone_number: "+61 481 613-228" })).toMatchObject({
      ok: true,
      phone_number: "+61481613228",
    });
    expect(pendingIntent()?.phone_number).toBe("+61481613228");
    expect(await register({ phone_number: "0061 (481) 613.228" })).toMatchObject({
      ok: true,
      phone_number: "+61481613228",
    });
  });

  it.each([
    ["absent", {}],
    ["null", { phone_number: null }],
    ['""', { phone_number: " " }],
    ["no arguments at all", undefined],
  ])("refuses a call whose phone_number is %s", async (_label, args) => {
    const result = await register(args);
    expect(result).toMatchObject({ ok: false, code: "invalid_arguments" });
    if (result.ok) throw new Error("expected a failure");
    expect(result.error).toContain("missing a `phone_number` argument");
    expect(pendingIntent()).toBeNull();
    expect(navigateTo).not.toHaveBeenCalled();
  });

  it.each(["0481613228", "481613228", "+0481613228", "+61", "call me", "+61 481 613 228 ext 4"])(
    "refuses %s, which is not E.164, and says what the format is",
    async (value) => {
      const result = await register({ phone_number: value });
      expect(result).toMatchObject({ ok: false, code: "invalid_arguments" });
      if (result.ok) throw new Error("expected a failure");
      expect(result.error).toContain("is not an E.164 phone number");
      expect(result.error).toContain("+61400000000");
      expect(pendingIntent()).toBeNull();
      expect(navigateTo).not.toHaveBeenCalled();
    }
  );

  it("refuses a number that is already registered and names it", async () => {
    const result = await register({ phone_number: "+61 400 000 000" });
    expect(result).toEqual({
      ok: false,
      code: "conflict",
      error:
        "+61400000000 is already registered in this organization (phone_number_id pn_1). To change which agent answers it, call set_phone_number_agent.",
    });
    expect(listPhoneNumbers).toHaveBeenCalledWith("o1");
    expect(pendingIntent()).toBeNull();
    expect(navigateTo).not.toHaveBeenCalled();
  });

  it("refuses an agent that is not in the organization", async () => {
    const result = await register({ phone_number: "+61481613228", agent_id: "agent_gone" });
    expect(result).toEqual({
      ok: false,
      code: "not_found",
      error:
        "no agent with id 'agent_gone' is in the active organization; list_agents returns the agent ids.",
    });
    expect(pendingIntent()).toBeNull();
    expect(navigateTo).not.toHaveBeenCalled();
  });

  it.each([
    ["on a text model, with no voice model of its own", "agent_text", "Texty"],
    ["with no model at all", "agent_default", "Default"],
    ["with a voice row in model_id (saved before voice_model_id existed)", "agent_rt", "Reception"],
  ])("takes an agent %s: any agent can answer calls", async (_label, agent_id, agent_name) => {
    const result = await register({ phone_number: "+61481613228", agent_id });

    expect(result).toMatchObject({ ok: true, status: "waiting_for_user", agent_id, agent_name });
    expect(JSON.stringify(result)).not.toMatch(/realtime/i);
    expect(pendingIntent()).toMatchObject({ phone_number: "+61481613228", agent_id });
    expect(navigateTo).toHaveBeenCalledWith("/app/phone-numbers");
  });

  it("does not load the models list to check the agent", async () => {
    // The agents are in the store already; the models are not.
    useAgentsStore.setState({ data: AGENTS, loaded: true });
    expect(useModelsStore.getState().loaded).toBe(false);

    const result = await register({ phone_number: "+61481613228", agent_id: "agent_text" });

    expect(result).toMatchObject({ ok: true, agent_id: "agent_text" });
    expect(listModels).not.toHaveBeenCalled();
  });

  it("refuses an Account SID of the wrong shape without repeating it", async () => {
    const result = await register({ phone_number: "+61481613228", twilio_account_sid: "SK-not-a-sid-123" });
    expect(result).toMatchObject({ ok: false, code: "invalid_arguments" });
    if (result.ok) throw new Error("expected a failure");
    expect(result.error).toContain("'AC' followed by 32 hexadecimal characters");
    expect(result.error).not.toContain("SK-not-a-sid-123");
    expect(pendingIntent()).toBeNull();
    expect(navigateTo).not.toHaveBeenCalled();
  });

  describe("the Twilio auth token", () => {
    it.each(["twilio_auth_token", "auth_token", "token", "twilioAuthToken", "secret", "password"])(
      "refuses a call that carries one as `%s`, opens nothing and does not repeat it",
      async (name) => {
        const result = await register({ phone_number: "+61481613228", [name]: "tok-typed-in-chat" });

        expect(result).toMatchObject({ ok: false, code: "secret_in_arguments" });
        if (result.ok) throw new Error("expected a failure");
        expect(result.error).toContain("The user types the auth token into the dialog themselves");
        expect(JSON.stringify(result)).not.toContain("tok-typed-in-chat");
        expect(pendingIntent()).toBeNull();
        expect(navigateTo).not.toHaveBeenCalled();
        expect(listPhoneNumbers).not.toHaveBeenCalled();
      }
    );

    it.each(["friendly_name", "twilio_account_sid", "agent_id", "phone_number", "note"])(
      "refuses a value shaped like one in `%s`",
      async (name) => {
        const result = await register({ phone_number: "+61481613228", [name]: AUTH_TOKEN });

        expect(result).toMatchObject({ ok: false, code: "secret_in_arguments" });
        expect(JSON.stringify(result)).not.toContain(AUTH_TOKEN);
        expect(pendingIntent()).toBeNull();
        expect(JSON.stringify(useAjIntentsStore.getState())).not.toContain(AUTH_TOKEN);
        expect(navigateTo).not.toHaveBeenCalled();
      }
    );

    it("is in no result and no intent of a successful call", async () => {
      const result = await register({
        phone_number: "+61481613228",
        friendly_name: "Sales line",
        agent_id: "agent_rt",
        twilio_account_sid: SID,
      });
      expect(result).toMatchObject({ ok: true });
      // The words "Twilio Auth Token" are in the instructions; no field carries one.
      expect(keysOf(result).filter((key) => /token|secret|password/i.test(key))).toEqual([]);
      expect(keysOf(pendingIntent()).filter((key) => /token|secret|password/i.test(key))).toEqual([]);
      // The Account SID is in the intent for the dialog, and not repeated to the model.
      expect(JSON.stringify(result)).not.toContain(SID);
    });

    it("has no argument for it in the tool's type or schema", () => {
      const fragment = JSON.parse(
        readFileSync(path.join(process.cwd(), "src/lib/aj/manifest/phone-numbers.json"), "utf8")
      ) as { tools: Record<string, { description: string; input_schema: { properties: object } }> };
      for (const tool of Object.values(fragment.tools)) {
        expect(Object.keys(tool.input_schema.properties).filter((key) => /token|secret|password/i.test(key))).toEqual([]);
      }
      expect(fragment.tools.register_phone_number.description).toContain(
        "you must never ask the user for it in the chat"
      );
    });
  });

  it("returns an API failure loading the numbers as { ok: false } and does not throw", async () => {
    listPhoneNumbers.mockRejectedValue(new ApiError(500, { error: "numbers are down" }));
    const result = await register({ phone_number: "+61481613228" });
    expect(result).toEqual({
      ok: false,
      code: "request_failed",
      error: "could not load the organization's phone numbers: numbers are down",
    });
    expect(pendingIntent()).toBeNull();
    expect(navigateTo).not.toHaveBeenCalled();
  });

  it("returns an API failure loading the agents as { ok: false } and does not throw", async () => {
    listAgents.mockRejectedValue(new ApiError(403, { error: "not a member" }));
    const result = await register({ phone_number: "+61481613228", agent_id: "agent_rt" });
    expect(result).toEqual({
      ok: false,
      code: "no_access",
      error: "could not load the organization's agents: not a member",
    });
    expect(pendingIntent()).toBeNull();
    expect(navigateTo).not.toHaveBeenCalled();
  });

  it("fails without an active organization", async () => {
    useOrgStore.setState({ activeOrgId: null });
    const result = await register({ phone_number: "+61481613228" });
    expect(result).toMatchObject({
      ok: false,
      error: "no organization is active in the dashboard; the user opens one on /app.",
    });
    expect(listPhoneNumbers).not.toHaveBeenCalled();
    expect(navigateTo).not.toHaveBeenCalled();
  });

  it("does not throw, and leaves no intent behind, when navigation itself fails", async () => {
    navigateTo.mockImplementation(() => {
      throw new Error("router is gone");
    });
    const result = await register({ phone_number: "+61481613228" });
    expect(result).toMatchObject({ ok: false });
    expect(pendingIntent()).toBeNull();
  });
});

describe("resolveRegisterPhoneNumber without a required number (the page's own action)", () => {
  const opts = { caller: "open_connect_dialog", numberRequired: false };

  it("allows no values at all", async () => {
    const empty = { ok: true, phone_number: null, friendly_name: null, agent: null, twilio_account_sid: null };
    expect(await resolveRegisterPhoneNumber({}, opts)).toEqual(empty);
    expect(await resolveRegisterPhoneNumber(undefined, opts)).toEqual(empty);
    expect(await resolveRegisterPhoneNumber({ phone_number: null, agent_id: null }, opts)).toEqual(empty);
    // Nothing to check a number against, so nothing is loaded.
    expect(listPhoneNumbers).not.toHaveBeenCalled();
  });

  it("still checks whatever is given", async () => {
    expect(await resolveRegisterPhoneNumber({ phone_number: "12345" }, opts)).toMatchObject({
      ok: false,
      code: "invalid_arguments",
    });
    expect(await resolveRegisterPhoneNumber({ agent_id: "agent_gone" }, opts)).toMatchObject({
      ok: false,
      code: "not_found",
    });
    // An agent on a text model is as good as any other.
    expect(await resolveRegisterPhoneNumber({ agent_id: "agent_text" }, opts)).toMatchObject({
      ok: true,
      phone_number: null,
      agent: { agent_id: "agent_text" },
    });
    expect(await resolveRegisterPhoneNumber({ twilio_auth_token: "tok" }, opts)).toMatchObject({
      ok: false,
      code: "secret_in_arguments",
    });
    expect(await resolveRegisterPhoneNumber({ agent_id: "agent_rt" }, opts)).toMatchObject({
      ok: true,
      phone_number: null,
      agent: { agent_id: "agent_rt" },
    });
  });
});

describe("set_phone_number_agent", () => {
  it("routes the number to the agent at once and returns the number as it is now", async () => {
    updatePhoneNumber.mockResolvedValue(phoneNumber({ agent_id: "agent_rt", updated_at: 9 }));

    const result = await setAgent({ phone_number_id: "pn_1", agent_id: "agent_rt" });

    expect(updatePhoneNumber).toHaveBeenCalledTimes(1);
    expect(updatePhoneNumber).toHaveBeenCalledWith("pn_1", { agent_id: "agent_rt" });
    expect(result).toEqual({
      ok: true,
      phone_number: {
        phone_number_id: "pn_1",
        phone_number: "+61400000000",
        friendly_name: "Front desk",
        provider: "twilio",
        ownership: "byo",
        agent_id: "agent_rt",
        agent_name: "Reception",
        created_at: 1,
        updated_at: 9,
      },
    });
    // The store the pages render from has the change.
    expect(usePhoneNumbersStore.getState().data[0].agent_id).toBe("agent_rt");
    // No dialog, no navigation: it is done.
    expect(navigateTo).not.toHaveBeenCalled();
    expect(useAjIntentsStore.getState().registerPhoneNumber).toBeNull();
  });

  it("detaches the number when agent_id is null", async () => {
    listPhoneNumbers.mockResolvedValue({ phone_numbers: [phoneNumber({ agent_id: "agent_rt" })] });
    updatePhoneNumber.mockResolvedValue(phoneNumber({ agent_id: null }));

    const result = await setAgent({ phone_number_id: "pn_1", agent_id: null });

    expect(updatePhoneNumber).toHaveBeenCalledWith("pn_1", { agent_id: null });
    expect(result).toMatchObject({ ok: true, phone_number: { agent_id: null, agent_name: null } });
    expect(usePhoneNumbersStore.getState().data[0].agent_id).toBeNull();
  });

  it.each([
    ["absent", {}],
    ['""', { agent_id: "" }],
    ["blank", { agent_id: "   " }],
    ["not a string", { agent_id: 12 }],
  ])("refuses an agent_id that is %s rather than detaching the number", async (_label, extra) => {
    const result = await setAgent({ phone_number_id: "pn_1", ...extra });
    expect(result).toMatchObject({ ok: false, code: "invalid_arguments" });
    if (result.ok) throw new Error("expected a failure");
    expect(result.error).toContain("or null to detach the number");
    expect(updatePhoneNumber).not.toHaveBeenCalled();
  });

  it.each([
    ["absent", { agent_id: "agent_rt" }],
    ["null", { phone_number_id: null, agent_id: "agent_rt" }],
    ['""', { phone_number_id: "", agent_id: null }],
    ["no arguments at all", undefined],
  ])("refuses a call whose phone_number_id is %s", async (_label, args) => {
    const result = await setAgent(args);
    expect(result).toMatchObject({ ok: false, code: "invalid_arguments" });
    if (result.ok) throw new Error("expected a failure");
    expect(result.error).toContain("missing a `phone_number_id` argument");
    expect(updatePhoneNumber).not.toHaveBeenCalled();
  });

  it("refuses a number that is not registered in the organization", async () => {
    const result = await setAgent({ phone_number_id: "pn_other", agent_id: "agent_rt" });
    expect(result).toEqual({
      ok: false,
      code: "not_found",
      error:
        "no phone number with id 'pn_other' is registered in the active organization; list_phone_numbers returns the ids.",
    });
    expect(updatePhoneNumber).not.toHaveBeenCalled();
  });

  it("routes a number to an agent on a text model, with no check of its models", async () => {
    updatePhoneNumber.mockResolvedValue(phoneNumber({ agent_id: "agent_text", updated_at: 9 }));

    const result = await setAgent({ phone_number_id: "pn_1", agent_id: "agent_text" });

    expect(updatePhoneNumber).toHaveBeenCalledWith("pn_1", { agent_id: "agent_text" });
    expect(result).toMatchObject({
      ok: true,
      phone_number: { phone_number_id: "pn_1", agent_id: "agent_text", agent_name: "Texty" },
    });
    expect(usePhoneNumbersStore.getState().data[0].agent_id).toBe("agent_text");
  });

  it("has no advice of its own for agent_not_realtime, a code the API no longer sends", async () => {
    // From an API that predates voice_model_id the refusal still arrives; it
    // is passed on like any other, without telling Aj to change the model.
    updatePhoneNumber.mockRejectedValue(
      new ApiError(400, {
        error:
          "Agent agent_text is not on a realtime model; phone numbers can only be connected to realtime agents",
        code: "agent_not_realtime",
      })
    );

    const result = await setAgent({ phone_number_id: "pn_1", agent_id: "agent_text" });

    expect(result).toEqual({
      ok: false,
      code: "rejected",
      error:
        "could not route +61400000000 to agent 'agent_text'; the number is unchanged: Agent agent_text is not on a realtime model; phone numbers can only be connected to realtime agents",
    });
    expect(usePhoneNumbersStore.getState().data[0].agent_id).toBeNull();
  });

  it("returns any other API failure as { ok: false } with a code from its status", async () => {
    updatePhoneNumber.mockRejectedValue(new ApiError(400, { error: "Agent a9 does not belong to organization o1" }));
    expect(await setAgent({ phone_number_id: "pn_1", agent_id: "a9" })).toEqual({
      ok: false,
      code: "rejected",
      error:
        "could not route +61400000000 to agent 'a9'; the number is unchanged: Agent a9 does not belong to organization o1",
    });

    updatePhoneNumber.mockRejectedValue(new ApiError(404, { error: "Agent a9 not found" }));
    expect(await setAgent({ phone_number_id: "pn_1", agent_id: "a9" })).toMatchObject({
      ok: false,
      code: "not_found",
    });

    updatePhoneNumber.mockRejectedValue(new Error("network down"));
    expect(await setAgent({ phone_number_id: "pn_1", agent_id: null })).toEqual({
      ok: false,
      code: "request_failed",
      error: "could not detach +61400000000 from its agent: network down",
    });
  });

  it("returns a failure to load the numbers as { ok: false }", async () => {
    listPhoneNumbers.mockRejectedValue(new ApiError(500, { error: "numbers are down" }));
    expect(await setAgent({ phone_number_id: "pn_1", agent_id: "agent_rt" })).toEqual({
      ok: false,
      code: "request_failed",
      error: "could not load the organization's phone numbers: numbers are down",
    });
    expect(updatePhoneNumber).not.toHaveBeenCalled();
  });

  it("still succeeds when the agents cannot be loaded to name the agent", async () => {
    listAgents.mockRejectedValue(new Error("agents down"));
    updatePhoneNumber.mockResolvedValue(phoneNumber({ agent_id: "agent_rt" }));
    expect(await setAgent({ phone_number_id: "pn_1", agent_id: "agent_rt" })).toMatchObject({
      ok: true,
      phone_number: { agent_id: "agent_rt", agent_name: null },
    });
  });

  it("fails without an active organization", async () => {
    useOrgStore.setState({ activeOrgId: null });
    expect(await setAgent({ phone_number_id: "pn_1", agent_id: "agent_rt" })).toMatchObject({
      ok: false,
      error: "no organization is active in the dashboard; the user opens one on /app.",
    });
    expect(listPhoneNumbers).not.toHaveBeenCalled();
    expect(updatePhoneNumber).not.toHaveBeenCalled();
  });

  it("never returns Twilio credentials or account identifiers", async () => {
    // A token is never sent by today's API; the summary must not pass one
    // through if a row ever carries it.
    updatePhoneNumber.mockResolvedValue({
      ...phoneNumber({ agent_id: "agent_rt" }),
      twilio_auth_token: "TWILIO-AUTH-TOKEN",
    });

    const text = JSON.stringify(await setAgent({ phone_number_id: "pn_1", agent_id: "agent_rt" }));

    expect(text).not.toContain("TWILIO-AUTH-TOKEN");
    expect(text).not.toContain("AC-ACCOUNT-SID");
    expect(text).not.toContain("PN-NUMBER-SID");
    expect(text).not.toContain("twilio_");
  });
});

describe("the phone numbers manifest fragment", () => {
  interface FragmentTool {
    name: string;
    description: string;
    input_schema: {
      type: string;
      properties: Record<string, { type: string | string[]; description: string }>;
      required: string[];
      additionalProperties: boolean;
    };
    is_client_side_tool: boolean;
  }
  // vitest runs from the repo root.
  const fragment = JSON.parse(
    readFileSync(path.join(process.cwd(), "src/lib/aj/manifest/phone-numbers.json"), "utf8")
  ) as { tools: Record<string, FragmentTool>; prompt_reference: string[] };

  /**
   * Arguments that record which of them a handler reads. `ownKeys` is empty so
   * that a handler which lists its arguments does not count as reading them.
   */
  function recording(values: Record<string, unknown>) {
    const read = new Set<string>();
    const args = new Proxy(
      {},
      {
        get: (_target, key) => {
          if (typeof key !== "string") return undefined;
          read.add(key);
          return values[key];
        },
        ownKeys: () => [],
      }
    );
    return { args, read };
  }

  it("declares exactly the tools that have a handler", () => {
    expect(Object.keys(fragment.tools).sort()).toEqual(Object.keys(handlers).sort());
  });

  it("follows the manifest's schema rules", () => {
    for (const [id, tool] of Object.entries(fragment.tools)) {
      expect(tool.name, id).toBe(id);
      expect(tool.is_client_side_tool, id).toBe(true);
      expect(tool.description.length, id).toBeGreaterThan(40);
      expect(tool.input_schema.type, id).toBe("object");
      expect(tool.input_schema.additionalProperties, id).toBe(false);
      for (const required of tool.input_schema.required) {
        expect(Object.keys(tool.input_schema.properties), id).toContain(required);
      }
      for (const [name, property] of Object.entries(tool.input_schema.properties)) {
        expect(property.description.length, `${id}.${name}`).toBeGreaterThan(20);
        if (tool.input_schema.required.includes(name)) continue;
        // A model that fills in every argument sends null for the ones it omits.
        expect(property.type, `${id}.${name}`).toContain("null");
      }
    }
  });

  it("says whether each tool takes effect at once or waits for the user", () => {
    expect(fragment.tools.register_phone_number.description).toContain("waits for the user");
    expect(fragment.tools.register_phone_number.description).toContain("waiting_for_user");
    expect(fragment.tools.set_phone_number_agent.description).toContain("Takes effect immediately");
  });

  it("declares the arguments register_phone_number reads, and no others", async () => {
    const { args, read } = recording({
      phone_number: "+61481613228",
      friendly_name: "Sales line",
      agent_id: "agent_rt",
      twilio_account_sid: SID,
    });
    expect(await register(args)).toMatchObject({ ok: true, agent_id: "agent_rt" });
    const schema = fragment.tools.register_phone_number.input_schema;
    expect([...read].sort()).toEqual(Object.keys(schema.properties).sort());
    expect(schema.required).toEqual(["phone_number"]);
  });

  it("declares the arguments set_phone_number_agent reads, and no others", async () => {
    updatePhoneNumber.mockResolvedValue(phoneNumber({ agent_id: "agent_rt" }));
    const { args, read } = recording({ phone_number_id: "pn_1", agent_id: "agent_rt" });
    expect(await setAgent(args)).toMatchObject({ ok: true });
    const schema = fragment.tools.set_phone_number_agent.input_schema;
    expect([...read].sort()).toEqual(Object.keys(schema.properties).sort());
    // null is a value of agent_id (detach), so it is required and nullable.
    expect(schema.required).toEqual(["phone_number_id", "agent_id"]);
    expect(schema.properties.agent_id.type).toEqual(["string", "null"]);
  });

  it("has one prompt reference line per tool", () => {
    expect(fragment.prompt_reference).toHaveLength(Object.keys(fragment.tools).length);
    for (const id of Object.keys(fragment.tools)) {
      expect(fragment.prompt_reference.filter((line) => line.startsWith(`- \`${id}(`))).toHaveLength(1);
    }
  });
});
