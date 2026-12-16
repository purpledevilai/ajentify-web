import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, render, screen, waitFor, fireEvent, within } from "@testing-library/react";
import type { ApiAgent, ApiLLMModel, ApiPhoneNumber } from "@/types/api";

// --- next/navigation (the data table reads the router) ----------------------
const router = { replace: vi.fn(), push: vi.fn(), prefetch: vi.fn() };
vi.mock("next/navigation", () => ({
  useRouter: () => router,
}));

// --- Aj page hooks: keep the latest registration so tests can drive it ------
type PageData = { data: Record<string, unknown>; actions: Record<string, unknown> };
let getPageData: (() => PageData) | null = null;
let doPageAction: ((key: string, args: Record<string, unknown>) => Promise<unknown>) | null = null;
vi.mock("@ajentify/chat", () => ({
  useGetPageData: (fn: () => PageData) => {
    getPageData = fn;
  },
  useDoPageAction: (fn: (key: string, args: Record<string, unknown>) => Promise<unknown>) => {
    doPageAction = fn;
  },
}));

const toastSuccess = vi.fn();
const toastError = vi.fn();
vi.mock("sonner", () => ({
  toast: {
    success: (...a: unknown[]) => toastSuccess(...a),
    error: (...a: unknown[]) => toastError(...a),
  },
}));
vi.mock("@/lib/hooks/use-media-query", () => ({ useIsMobile: () => false }));

// --- API (the real stores sit on top of this) --------------------------------
const listByOrg = vi.fn();
const create = vi.fn();
const update = vi.fn();
const remove = vi.fn();
vi.mock("@/lib/api/phone-numbers", () => ({
  phoneNumbersApi: {
    listByOrg: (...a: unknown[]) => listByOrg(...a),
    create: (...a: unknown[]) => create(...a),
    update: (...a: unknown[]) => update(...a),
    delete: (...a: unknown[]) => remove(...a),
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

import PhoneNumbersPage from "../page";
import { ajIntents, useAjIntentsStore } from "@/lib/aj/intents";
import { useAgentsStore } from "@/lib/stores/agents-store";
import { useModelsStore } from "@/lib/stores/models-store";
import { useOrgStore } from "@/lib/stores/org-store";
import { usePdStore } from "@/lib/stores/parameter-definitions-store";
import { usePhoneNumbersStore } from "@/lib/stores/phone-numbers-store";
import { useToolsStore } from "@/lib/stores/tools-store";

const SID = "AC" + "0123456789abcdef".repeat(2);
/** What the user types into the dialog. It must never reach Aj. */
const TOKEN = "9f8e7d6c5b4a39281706f5e4d3c2b1a0";

function agent(over: Partial<ApiAgent> = {}): ApiAgent {
  return {
    agent_id: "ag_rt",
    agent_name: "Ariel",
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
const AGENTS = [agent(), agent({ agent_id: "ag_text", agent_name: "Texty", model_id: "gpt-4o" })];

const MODELS: ApiLLMModel[] = [
  { model: "gpt-realtime", model_provider: "openai", input_token_cost: 0, output_token_cost: 0, context_window_size: 1, is_realtime: true },
  { model: "gpt-4o", model_provider: "openai", input_token_cost: 0, output_token_cost: 0, context_window_size: 1 },
];

function number(over: Partial<ApiPhoneNumber> = {}): ApiPhoneNumber {
  return {
    phone_number_id: "pn_front",
    org_id: "o1",
    phone_number: "+61400000000",
    provider: "twilio",
    ownership: "byo",
    agent_id: "ag_rt",
    friendly_name: "Front desk",
    twilio_account_sid: "AC-ACCOUNT-SID",
    twilio_phone_number_sid: "PN-NUMBER-SID",
    has_twilio_auth_token: true,
    created_by: "u1",
    created_at: 1_700_000_000,
    updated_at: 1_700_000_100,
    ...over,
  };
}
const FRONT = number();
const SPARE = number({
  phone_number_id: "pn_spare",
  phone_number: "+61400000001",
  friendly_name: null,
  agent_id: null,
  twilio_account_sid: null,
});

async function renderPage(rows: ApiPhoneNumber[] = [FRONT, SPARE]) {
  listByOrg.mockResolvedValue({ phone_numbers: rows });
  const view = render(<PhoneNumbersPage />);
  await waitFor(() => expect(usePhoneNumbersStore.getState().loaded).toBe(true));
  await waitFor(() => expect(useAgentsStore.getState().loaded).toBe(true));
  return view;
}

const state = () => getPageData!().data;
/** `open_dialog` of the page state. */
const openDialog = () => state().open_dialog as Record<string, unknown> | null;
/** Everything Aj can read from the page: state and action descriptions. */
const everythingAjSees = () => JSON.stringify(getPageData!());

const field = (label: string) => screen.getByLabelText(label) as HTMLInputElement;

beforeEach(() => {
  for (const m of [toastSuccess, toastError, listByOrg, create, update, remove, listAgents, listModels]) {
    m.mockReset();
  }
  listAgents.mockResolvedValue({ agents: AGENTS });
  listModels.mockResolvedValue({ models: MODELS });
  create.mockImplementation(async (body: Partial<ApiPhoneNumber>) =>
    number({
      phone_number_id: "pn_new",
      phone_number: body.phone_number,
      friendly_name: body.friendly_name ?? null,
      agent_id: body.agent_id ?? null,
      twilio_account_sid: body.twilio_account_sid ?? null,
    })
  );
  for (const store of [usePhoneNumbersStore, useAgentsStore, useModelsStore, useToolsStore, usePdStore]) {
    store.getState().reset();
  }
  ajIntents.reset();
  getPageData = null;
  doPageAction = null;
  useOrgStore.setState({ activeOrgId: "o1" });
});

describe("/app/phone-numbers page", () => {
  it("lists the active org's numbers with the agent that answers", async () => {
    await renderPage();
    expect(listByOrg).toHaveBeenCalledWith("o1");

    const front = screen.getByText("+61400000000").closest("tr")!;
    expect(within(front).getByText("Front desk")).toBeInTheDocument();
    expect(within(front).getByRole("link", { name: "Ariel" })).toHaveAttribute("href", "/app/agents/ag_rt");
    const spare = screen.getByText("+61400000001").closest("tr")!;
    expect(within(spare).getByText("Unattached")).toBeInTheDocument();
  });

  it("a person's Connect button opens the empty dialog, as before", async () => {
    await renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Connect your own Twilio number" }));

    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Connect your own Twilio number")).toBeInTheDocument();
    expect(field("Phone number").value).toBe("");
    expect(field("Twilio Auth Token").value).toBe("");
    expect(field("Twilio Account SID").value).toBe("");
    expect(field("Friendly name").value).toBe("");
    expect(screen.getByRole("combobox", { name: "Answering agent" })).toHaveTextContent("No agent yet");
    expect(screen.getByRole("button", { name: "Connect" })).toBeDisabled();
  });

  it("exposes the numbers to Aj without Twilio identifiers, and the actions it can run", async () => {
    await renderPage();
    const snapshot = getPageData!();
    const rows = snapshot.data.phone_numbers as Record<string, unknown>[];

    expect(snapshot.data.phone_number_count).toBe(2);
    expect(rows[0]).toEqual({
      phone_number_id: "pn_front",
      phone_number: "+61400000000",
      friendly_name: "Front desk",
      provider: "twilio",
      ownership: "byo",
      agent_id: "ag_rt",
      agent_name: "Ariel",
      has_twilio_auth_token: true,
      created_at: 1_700_000_000,
      updated_at: 1_700_000_100,
    });
    expect(rows[1]).toMatchObject({ phone_number_id: "pn_spare", agent_id: null, agent_name: null });
    expect(snapshot.data.open_dialog).toBeNull();
    expect(Object.keys(snapshot.actions).sort()).toEqual([
      "delete_phone_number",
      "open_connect_dialog",
      "open_setup_instructions",
      "set_search",
    ]);

    const text = JSON.stringify(snapshot);
    expect(text).not.toContain("AC-ACCOUNT-SID");
    expect(text).not.toContain("PN-NUMBER-SID");
  });

  it("tells Aj how numbers are registered and routed, and that the token is the user's", async () => {
    await renderPage();
    const note = state().note as string;
    expect(note).toContain("register_phone_number");
    expect(note).toContain("open_connect_dialog");
    expect(note).toContain("set_phone_number_agent");
    expect(note).toContain("delete_phone_number");
    expect(note).toContain("never ask for it in the chat");
    expect(note).toContain("open_dialog");
    // The old note sent Aj away: everything was "a user action".
    expect(note).not.toContain("are user actions");
  });

  // --- Aj opens the connect dialog filled in -----------------------------------

  describe("an intent left by Aj's register_phone_number tool", () => {
    const INTENT = {
      phone_number: "+61481613228",
      friendly_name: "Sales line",
      agent_id: "ag_rt",
      twilio_account_sid: SID,
    };

    it("is taken on arrival: the dialog opens with everything but the auth token filled in", async () => {
      ajIntents.requestRegisterPhoneNumber(INTENT);
      await renderPage();

      const dialog = await screen.findByRole("dialog");
      expect(within(dialog).getByText("Connect your own Twilio number")).toBeInTheDocument();
      expect(field("Phone number").value).toBe("+61481613228");
      expect(field("Friendly name").value).toBe("Sales line");
      expect(field("Twilio Account SID").value).toBe(SID);
      await waitFor(() =>
        expect(screen.getByRole("combobox", { name: "Answering agent" })).toHaveTextContent("Ariel")
      );
      // The one thing left for the user.
      expect(field("Twilio Auth Token").value).toBe("");
      expect(screen.getByRole("button", { name: "Connect" })).toBeDisabled();
      // Taken, so it is gone; and nothing was registered on the user's behalf.
      expect(useAjIntentsStore.getState().registerPhoneNumber).toBeNull();
      expect(create).not.toHaveBeenCalled();

      await waitFor(() =>
        expect(openDialog()).toEqual({
          kind: "connect_phone_number",
          phone_number: "+61481613228",
          friendly_name: "Sales line",
          agent_id: "ag_rt",
          agent_name: "Ariel",
          has_twilio_account_sid: true,
          auth_token_entered: false,
          error: null,
          waiting_for: 'the user to type the Twilio Auth Token into the dialog, then click "Connect"',
        })
      );
    });

    it("the user types the token and connects; Aj sees that it was typed and never the token", async () => {
      ajIntents.requestRegisterPhoneNumber(INTENT);
      await renderPage();
      await screen.findByRole("dialog");

      fireEvent.change(field("Twilio Auth Token"), { target: { value: TOKEN } });
      await waitFor(() =>
        expect(openDialog()).toMatchObject({
          kind: "connect_phone_number",
          auth_token_entered: true,
          waiting_for: 'the user to click "Connect"',
        })
      );
      expect(everythingAjSees()).not.toContain(TOKEN);
      expect(everythingAjSees()).not.toContain(SID);
      expect(JSON.stringify(useAjIntentsStore.getState())).not.toContain(TOKEN);

      fireEvent.click(screen.getByRole("button", { name: "Connect" }));
      await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
      // The token goes to the API from the field, and nowhere else.
      expect(create).toHaveBeenCalledWith({
        phone_number: "+61481613228",
        twilio_auth_token: TOKEN,
        friendly_name: "Sales line",
        twilio_account_sid: SID,
        agent_id: "ag_rt",
        org_id: "o1",
      });

      // Then the setup instructions, which Aj can see too.
      expect(await screen.findByText("Twilio setup instructions")).toBeInTheDocument();
      await waitFor(() =>
        expect(openDialog()).toEqual({
          kind: "twilio_setup_instructions",
          phone_number_id: "pn_new",
          phone_number: "+61481613228",
          voice_webhook: { url: "https://api.test.invalid/telephony/twilio/voice", method: "POST" },
          waiting_for: expect.stringContaining("voice webhook"),
        })
      );
      expect((state().phone_numbers as { phone_number_id: string }[]).map((n) => n.phone_number_id)).toContain(
        "pn_new"
      );
      expect(everythingAjSees()).not.toContain(TOKEN);
      expect(everythingAjSees()).not.toContain(SID);
    });

    it("shows Aj the error of a Connect that failed", async () => {
      ajIntents.requestRegisterPhoneNumber({ ...INTENT, agent_id: null, twilio_account_sid: null });
      await renderPage();
      await screen.findByRole("dialog");
      create.mockRejectedValue({ status: 409, body: { code: "phone_number_taken" } });

      fireEvent.change(field("Twilio Auth Token"), { target: { value: TOKEN } });
      fireEvent.click(screen.getByRole("button", { name: "Connect" }));

      await waitFor(() =>
        expect(openDialog()).toMatchObject({
          kind: "connect_phone_number",
          error: "That number is already registered.",
        })
      );
      expect(everythingAjSees()).not.toContain(TOKEN);
    });

    it("is taken when it arrives while the page is already open", async () => {
      await renderPage();
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

      act(() =>
        ajIntents.requestRegisterPhoneNumber({
          phone_number: "+14155550100",
          friendly_name: null,
          agent_id: null,
          twilio_account_sid: null,
        })
      );

      await screen.findByRole("dialog");
      expect(field("Phone number").value).toBe("+14155550100");
      expect(field("Friendly name").value).toBe("");
      expect(field("Twilio Account SID").value).toBe("");
      expect(screen.getByRole("combobox", { name: "Answering agent" })).toHaveTextContent("No agent yet");
      expect(useAjIntentsStore.getState().registerPhoneNumber).toBeNull();
    });

    it("replaces what an open dialog held, and never carries a typed token over", async () => {
      await renderPage();
      fireEvent.click(screen.getByRole("button", { name: "Connect your own Twilio number" }));
      await screen.findByRole("dialog");
      fireEvent.change(field("Phone number"), { target: { value: "+61499999999" } });
      fireEvent.change(field("Twilio Auth Token"), { target: { value: TOKEN } });

      act(() => ajIntents.requestRegisterPhoneNumber(INTENT));

      await waitFor(() => expect(field("Phone number").value).toBe("+61481613228"));
      expect(field("Friendly name").value).toBe("Sales line");
      expect(field("Twilio Auth Token").value).toBe("");
      expect(screen.getAllByRole("dialog")).toHaveLength(1);
    });

    it("opens the dialog once: a later visit, or a person's click, starts empty", async () => {
      ajIntents.requestRegisterPhoneNumber(INTENT);
      const first = await renderPage();
      const dialog = await screen.findByRole("dialog");
      fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
      await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
      expect(openDialog()).toBeNull();

      // The same page, a person's click.
      fireEvent.click(screen.getByRole("button", { name: "Connect your own Twilio number" }));
      await screen.findByRole("dialog");
      expect(field("Phone number").value).toBe("");
      expect(field("Friendly name").value).toBe("");
      expect(field("Twilio Account SID").value).toBe("");
      first.unmount();

      // A later visit.
      await renderPage();
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
  });

  describe("open_connect_dialog", () => {
    it("declares the four values as optional arguments, and none for the auth token", async () => {
      await renderPage();
      const action = getPageData!().actions.open_connect_dialog as {
        description: string;
        argsSchema: {
          properties: Record<string, { type: string[]; description: string }>;
          required?: string[];
          additionalProperties: boolean;
        };
      };
      expect(Object.keys(action.argsSchema.properties)).toEqual([
        "phone_number",
        "friendly_name",
        "agent_id",
        "twilio_account_sid",
      ]);
      expect(action.argsSchema.required ?? []).toEqual([]);
      expect(action.argsSchema.additionalProperties).toBe(false);
      for (const property of Object.values(action.argsSchema.properties)) {
        expect(property.type).toContain("null");
        expect(property.description.length).toBeGreaterThan(20);
      }
      expect(action.description).toContain("There is no argument for the auth token");
      expect(action.description).toContain("never ask for it in the chat");
    });

    it("opens the dialog with the values filled in and says what it waits for", async () => {
      await renderPage();

      const result = await act(() =>
        doPageAction!("open_connect_dialog", {
          phone_number: "+61 481 613 228",
          friendly_name: "Sales line",
          agent_id: "ag_rt",
          twilio_account_sid: SID,
        })
      );

      expect(result).toEqual({
        ok: true,
        status: "waiting_for_user",
        user_action: expect.stringContaining("with +61481613228 filled in. The user types their Twilio Auth Token"),
        then: expect.stringContaining("Twilio setup instructions"),
        open_dialog: {
          kind: "connect_phone_number",
          phone_number: "+61481613228",
          friendly_name: "Sales line",
          agent_id: "ag_rt",
          agent_name: "Ariel",
          has_twilio_account_sid: true,
          auth_token_entered: false,
          error: null,
          waiting_for: 'the user to type the Twilio Auth Token into the dialog, then click "Connect"',
        },
      });
      expect(JSON.stringify(result)).not.toContain(SID);

      await screen.findByRole("dialog");
      expect(field("Phone number").value).toBe("+61481613228");
      expect(field("Friendly name").value).toBe("Sales line");
      expect(field("Twilio Account SID").value).toBe(SID);
      expect(field("Twilio Auth Token").value).toBe("");
      await waitFor(() =>
        expect(screen.getByRole("combobox", { name: "Answering agent" })).toHaveTextContent("Ariel")
      );
      expect(create).not.toHaveBeenCalled();
    });

    it("with no arguments, or nulls, still opens the dialog, empty", async () => {
      await renderPage();

      const result = await act(() =>
        doPageAction!("open_connect_dialog", {
          phone_number: null,
          friendly_name: "",
          agent_id: null,
          twilio_account_sid: null,
        })
      );

      expect(result).toMatchObject({
        ok: true,
        status: "waiting_for_user",
        open_dialog: {
          kind: "connect_phone_number",
          phone_number: null,
          agent_id: null,
          waiting_for:
            'the user to enter the phone number in E.164 format, then type the Twilio Auth Token into the dialog, then click "Connect"',
        },
      });
      await screen.findByRole("dialog");
      expect(field("Phone number").value).toBe("");

      expect(await act(() => doPageAction!("open_connect_dialog", {}))).toMatchObject({ ok: true });
    });

    it.each([
      ["a number that is not E.164", { phone_number: "0481 613 228" }, "invalid_arguments", "is not an E.164 phone number"],
      ["a number that is already registered", { phone_number: "+61400000000" }, "conflict", "already registered in this organization (phone_number_id pn_front)"],
      ["an agent that does not exist", { phone_number: "+61481613228", agent_id: "ag_gone" }, "not_found", "no agent with id 'ag_gone'"],
      ["an Account SID of the wrong shape", { phone_number: "+61481613228", twilio_account_sid: "AC123" }, "invalid_arguments", "is not a Twilio Account SID"],
    ])("refuses %s and opens nothing", async (_label, args, code, message) => {
      await renderPage();
      const result = (await act(() => doPageAction!("open_connect_dialog", args))) as {
        ok: boolean;
        code: string;
        error: string;
      };
      expect(result.ok).toBe(false);
      expect(result.code).toBe(code);
      expect(result.error).toContain(message);
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      expect(openDialog()).toBeNull();
    });

    it("opens the dialog for an agent on a text model: any agent can answer calls", async () => {
      await renderPage();

      const result = await act(() =>
        doPageAction!("open_connect_dialog", { phone_number: "+61481613228", agent_id: "ag_text" })
      );

      expect(result).toMatchObject({
        ok: true,
        status: "waiting_for_user",
        open_dialog: { kind: "connect_phone_number", agent_id: "ag_text" },
      });
      await screen.findByRole("dialog");
      expect(screen.getByRole("combobox", { name: "Answering agent" })).toHaveTextContent("Texty");
      expect(JSON.stringify(result)).not.toMatch(/realtime/i);
    });

    it("tells Aj and the user that any agent can answer, with no mention of realtime", async () => {
      await renderPage();
      const { data, actions } = getPageData!();
      const agentArgument = (
        actions.open_connect_dialog as {
          argsSchema: { properties: Record<string, { description: string }> };
        }
      ).argsSchema.properties.agent_id.description;
      expect(String(data.note)).toContain("Any agent can answer a number");
      expect(agentArgument).toContain("Any agent can.");
      expect(`${String(data.note)} ${agentArgument}`).not.toMatch(/realtime/i);
      expect(
        screen.getByText("Twilio numbers that route inbound calls to your agents.")
      ).toBeInTheDocument();
      expect(screen.queryByText(/realtime/i)).not.toBeInTheDocument();
    });

    it("refuses the auth token as an argument, opens nothing and does not repeat it", async () => {
      await renderPage();
      for (const args of [
        { phone_number: "+61481613228", twilio_auth_token: TOKEN },
        { phone_number: "+61481613228", friendly_name: TOKEN },
      ]) {
        const result = await act(() => doPageAction!("open_connect_dialog", args));
        expect(result).toMatchObject({ ok: false, code: "secret_in_arguments" });
        expect(JSON.stringify(result)).not.toContain(TOKEN);
      }
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      expect(everythingAjSees()).not.toContain(TOKEN);
    });

    it("does not replace an Edit dialog the user has open", async () => {
      await renderPage();
      fireEvent.click(screen.getByRole("button", { name: "Actions for +61400000000" }));
      fireEvent.click(await screen.findByRole("menuitem", { name: "Edit" }));
      expect(await screen.findByText("Edit number")).toBeInTheDocument();
      expect(openDialog()).toMatchObject({
        kind: "edit_phone_number",
        phone_number_id: "pn_front",
        phone_number: "+61400000000",
      });

      expect(
        await act(() => doPageAction!("open_connect_dialog", { phone_number: "+61481613228" }))
      ).toMatchObject({ ok: false, code: "busy" });
      expect(screen.getAllByRole("dialog")).toHaveLength(1);
      expect(screen.getByText("Edit number")).toBeInTheDocument();
    });
  });

  describe("delete_phone_number", () => {
    it("opens the page's confirmation and waits: nothing is removed until the user confirms", async () => {
      await renderPage();

      const result = await act(() => doPageAction!("delete_phone_number", { phone_number_id: "pn_spare" }));

      expect(result).toEqual({
        ok: true,
        status: "waiting_for_user",
        user_action: expect.stringContaining('The user clicks "Remove" to confirm'),
        then: expect.stringContaining("gone from phone_numbers"),
        awaiting_user_confirmation: true,
      });
      const dialog = await screen.findByRole("dialog");
      expect(within(dialog).getByText("Remove this number?")).toBeInTheDocument();
      expect(dialog).toHaveTextContent("+61400000001");
      expect(remove).not.toHaveBeenCalled();
      expect(openDialog()).toEqual({
        kind: "delete_phone_number",
        phone_number_id: "pn_spare",
        phone_number: "+61400000001",
        waiting_for: 'the user to click "Remove" to confirm, or "Cancel" to keep the number',
      });

      // The user's click does it.
      remove.mockResolvedValue({ success: true });
      fireEvent.click(within(dialog).getByRole("button", { name: "Remove" }));
      await waitFor(() => expect(remove).toHaveBeenCalledWith("pn_spare"));
      await waitFor(() => expect(openDialog()).toBeNull());
      expect((state().phone_numbers as { phone_number_id: string }[]).map((n) => n.phone_number_id)).toEqual([
        "pn_front",
      ]);
    });

    it("leaves the number alone when the user cancels", async () => {
      await renderPage();
      await act(() => doPageAction!("delete_phone_number", { phone_number_id: "pn_front" }));
      const dialog = await screen.findByRole("dialog");
      fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));

      await waitFor(() => expect(openDialog()).toBeNull());
      expect(remove).not.toHaveBeenCalled();
      expect(state().phone_number_count).toBe(2);
    });

    it("refuses an id that is not on the page, or no id", async () => {
      await renderPage();
      expect(await doPageAction!("delete_phone_number", { phone_number_id: "pn_nope" })).toMatchObject({
        ok: false,
        code: "not_found",
      });
      expect(await doPageAction!("delete_phone_number", {})).toMatchObject({
        ok: false,
        code: "invalid_arguments",
      });
      expect(await doPageAction!("delete_phone_number", { phone_number_id: null })).toMatchObject({
        ok: false,
        code: "invalid_arguments",
      });
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      expect(remove).not.toHaveBeenCalled();
    });

    it("does not close a connect dialog the user may be typing the token into", async () => {
      await renderPage();
      await act(() => doPageAction!("open_connect_dialog", { phone_number: "+61481613228" }));
      await screen.findByRole("dialog");
      fireEvent.change(field("Twilio Auth Token"), { target: { value: TOKEN } });

      expect(
        await act(() => doPageAction!("delete_phone_number", { phone_number_id: "pn_spare" }))
      ).toMatchObject({ ok: false, code: "busy" });
      expect(field("Twilio Auth Token").value).toBe(TOKEN);
      expect(screen.queryByText("Remove this number?")).not.toBeInTheDocument();
    });
  });

  it("open_setup_instructions shows the webhook to set, in the dialog and in open_dialog", async () => {
    await renderPage();
    expect(await act(() => doPageAction!("open_setup_instructions", {}))).toEqual({ ok: true });

    expect(await screen.findByText("Twilio setup instructions")).toBeInTheDocument();
    expect(openDialog()).toMatchObject({
      kind: "twilio_setup_instructions",
      phone_number_id: null,
      phone_number: null,
      voice_webhook: { url: "https://api.test.invalid/telephony/twilio/voice", method: "POST" },
    });

    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    await waitFor(() => expect(openDialog()).toBeNull());
  });
});
