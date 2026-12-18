import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import type { ApiAgent, ApiPhoneNumber } from "@/types/api";

const create = vi.fn();
const update = vi.fn();
vi.mock("@/lib/stores/phone-numbers-store", () => ({
  phoneNumbersActions: {
    create: (...a: unknown[]) => create(...a),
    update: (...a: unknown[]) => update(...a),
  },
}));

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/lib/hooks/use-media-query", () => ({ useIsMobile: () => false }));

// Agents + models come from the real list stores, seeded below.
import { useAgentsStore } from "@/lib/stores/agents-store";
import { useModelsStore } from "@/lib/stores/models-store";
import { PhoneNumberDialog, isTwilioAccountSid } from "../phone-number-dialog";

const SID = "AC" + "0123456789abcdef".repeat(2);

function agent(over: Partial<ApiAgent> = {}): ApiAgent {
  return {
    agent_id: "ag1",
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

function number(over: Partial<ApiPhoneNumber> = {}): ApiPhoneNumber {
  return {
    phone_number_id: "pn1",
    org_id: "o1",
    phone_number: "+61400000000",
    provider: "twilio",
    ownership: "byo",
    agent_id: null,
    friendly_name: "Front desk",
    twilio_account_sid: null,
    twilio_phone_number_sid: null,
    has_twilio_auth_token: true,
    created_by: "u1",
    created_at: 1,
    updated_at: 1,
    ...over,
  };
}

beforeEach(() => {
  create.mockReset();
  update.mockReset();
  create.mockImplementation(async (body: Record<string, unknown>) =>
    number({ ...(body as Partial<ApiPhoneNumber>), phone_number_id: "new" })
  );
  update.mockImplementation(async (id: string, body: Record<string, unknown>) =>
    number({ ...(body as Partial<ApiPhoneNumber>), phone_number_id: id })
  );
  useModelsStore.setState({
    data: [
      { model: "gpt-realtime", model_provider: "openai", input_token_cost: 0, output_token_cost: 0, context_window_size: 1, is_realtime: true },
      { model: "gpt-4o", model_provider: "openai", input_token_cost: 0, output_token_cost: 0, context_window_size: 1 },
    ],
    loaded: true,
  });
  useAgentsStore.setState({
    data: [
      // On a voice row in `model_id`, as agents were before `voice_model_id`.
      agent(),
      // On a text model, with no voice model of its own.
      agent({ agent_id: "ag2", agent_name: "Texty", model_id: "gpt-4o" }),
      // With both models.
      agent({ agent_id: "ag3", agent_name: "Duo", model_id: "gpt-4o", voice_model_id: "gpt-realtime" }),
      // With no model at all: the platform defaults answer.
      agent({ agent_id: "ag4", agent_name: "Bare", model_id: null }),
    ],
    loaded: true,
  });
});

describe("isTwilioAccountSid", () => {
  it("accepts AC + 32 hex and rejects anything else", () => {
    expect(isTwilioAccountSid(SID)).toBe(true);
    expect(isTwilioAccountSid(` ${SID} `)).toBe(true);
    expect(isTwilioAccountSid("AC123")).toBe(false);
    expect(isTwilioAccountSid("SK" + "0".repeat(32))).toBe(false);
  });
});

describe("PhoneNumberDialog", () => {
  it("create: requires an E.164 number and a non-empty auth token, posts both", async () => {
    const onSaved = vi.fn();
    render(<PhoneNumberDialog open onOpenChange={vi.fn()} onSaved={onSaved} />);

    expect(screen.getByText("Connect your own Twilio number")).toBeInTheDocument();
    const submit = screen.getByRole("button", { name: "Connect" });
    expect(submit).toBeDisabled();

    const input = screen.getByLabelText("Phone number");
    fireEvent.change(input, { target: { value: "0400 000 000" } });
    expect(screen.getByText(/Use E\.164 format/)).toBeInTheDocument();
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(submit).toBeDisabled();

    // Valid number but no token → still disabled.
    fireEvent.change(input, { target: { value: "+61 400 000 000" } });
    expect(screen.queryByText(/Use E\.164 format/)).not.toBeInTheDocument();
    expect(submit).toBeDisabled();

    const tokenInput = screen.getByLabelText("Twilio Auth Token");
    expect(tokenInput).toHaveAttribute("type", "password");
    expect(screen.getByText(/never shown again/)).toBeInTheDocument();
    fireEvent.change(tokenInput, { target: { value: "   " } });
    expect(submit).toBeDisabled();
    fireEvent.change(tokenInput, { target: { value: " tok " } });
    expect(submit).toBeEnabled();

    fireEvent.change(screen.getByLabelText("Friendly name"), { target: { value: "  Front desk " } });
    fireEvent.click(submit);

    await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
    expect(create.mock.calls[0][0]).toEqual({
      phone_number: "+61400000000",
      twilio_auth_token: "tok",
      friendly_name: "Front desk",
    });
    expect("twilio_account_sid" in (create.mock.calls[0][0] as object)).toBe(false);
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    expect(onSaved.mock.calls[0][1]).toBe("created");
  });

  it("create: validates the optional Account SID and sends it when set", async () => {
    render(<PhoneNumberDialog open onOpenChange={vi.fn()} />);
    fireEvent.change(screen.getByLabelText("Phone number"), { target: { value: "+61400000000" } });
    fireEvent.change(screen.getByLabelText("Twilio Auth Token"), { target: { value: "tok" } });
    const submit = screen.getByRole("button", { name: "Connect" });
    expect(submit).toBeEnabled();
    expect(screen.getByText(/only calls from this account are accepted/)).toBeInTheDocument();

    const sid = screen.getByLabelText("Twilio Account SID");
    fireEvent.change(sid, { target: { value: "AC123" } });
    expect(screen.getByText(/start with AC and are 34 characters/)).toBeInTheDocument();
    expect(submit).toBeDisabled();

    fireEvent.change(sid, { target: { value: SID } });
    expect(submit).toBeEnabled();
    fireEvent.click(submit);
    await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
    expect(create.mock.calls[0][0]).toMatchObject({ twilio_account_sid: SID });
  });

  it("create: every agent is offered, whatever its models, and the pick is sent as agent_id", async () => {
    render(<PhoneNumberDialog open onOpenChange={vi.fn()} />);
    fireEvent.change(screen.getByLabelText("Phone number"), { target: { value: "+61400000000" } });
    fireEvent.change(screen.getByLabelText("Twilio Auth Token"), { target: { value: "tok" } });

    const trigger = screen.getByRole("combobox", { name: "Answering agent" });
    expect(trigger).toHaveTextContent("No agent yet");
    fireEvent.click(trigger);
    await screen.findByRole("option", { name: "Ariel" });
    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual([
      "No agent yet",
      "Ariel",
      "Texty",
      "Duo",
      "Bare",
    ]);
    expect(screen.queryByText(/realtime/i)).not.toBeInTheDocument();
    // The agent on a text model, which the dialog used to leave out.
    // base-ui only commits a click on the highlighted option; hover first.
    const option = screen.getByRole("option", { name: "Texty" });
    fireEvent.mouseMove(option);
    fireEvent.click(option);
    await waitFor(() => expect(trigger).toHaveTextContent("Texty"));

    fireEvent.click(screen.getByRole("button", { name: "Connect" }));
    await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
    expect(create.mock.calls[0][0]).toMatchObject({
      agent_id: "ag2",
      friendly_name: null,
      twilio_auth_token: "tok",
    });
  });

  it("create: lists the agents without the models list (a direct visit has not loaded it)", async () => {
    useModelsStore.getState().reset();
    render(<PhoneNumberDialog open onOpenChange={vi.fn()} />);
    fireEvent.click(screen.getByRole("combobox", { name: "Answering agent" }));
    expect(await screen.findByRole("option", { name: "Ariel" })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "Texty" })).toBeInTheDocument();
  });

  it("create: shows an agent_not_realtime refusal from an older API with the server's own words", async () => {
    // The code is gone from the current API; the dialog no longer has copy
    // for it and falls back to the message the server sent.
    create.mockRejectedValueOnce({
      status: 400,
      body: { code: "agent_not_realtime", error: "Agent ag2 is not on a realtime model" },
    });
    render(<PhoneNumberDialog open onOpenChange={vi.fn()} />);
    fireEvent.change(screen.getByLabelText("Phone number"), { target: { value: "+61400000000" } });
    fireEvent.change(screen.getByLabelText("Twilio Auth Token"), { target: { value: "tok" } });
    fireEvent.click(screen.getByRole("button", { name: "Connect" }));
    expect(await screen.findByText("Agent ag2 is not on a realtime model")).toBeInTheDocument();
    expect(screen.queryByText(/Only agents on a realtime model/)).not.toBeInTheDocument();
  });

  it("create: surfaces a 409 as 'already registered' and maps phone_number_taken", async () => {
    create.mockRejectedValueOnce({ status: 409, body: { error: "already registered" } });
    render(<PhoneNumberDialog open onOpenChange={vi.fn()} />);
    fireEvent.change(screen.getByLabelText("Phone number"), { target: { value: "+61400000000" } });
    fireEvent.change(screen.getByLabelText("Twilio Auth Token"), { target: { value: "tok" } });
    fireEvent.click(screen.getByRole("button", { name: "Connect" }));
    expect(await screen.findByText("already registered")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Connect" })).toBeEnabled();

    create.mockRejectedValueOnce({ status: 409, body: { code: "phone_number_taken" } });
    fireEvent.click(screen.getByRole("button", { name: "Connect" }));
    expect(await screen.findByText("That number is already registered.")).toBeInTheDocument();
  });

  it("create: starts from initialValues, with the auth token always left for the user", async () => {
    render(
      <PhoneNumberDialog
        open
        onOpenChange={vi.fn()}
        initialValues={{
          phone_number: "+61481613228",
          friendly_name: "Sales line",
          agent_id: "ag1",
          twilio_account_sid: SID,
        }}
      />
    );
    expect((screen.getByLabelText("Phone number") as HTMLInputElement).value).toBe("+61481613228");
    expect((screen.getByLabelText("Friendly name") as HTMLInputElement).value).toBe("Sales line");
    expect((screen.getByLabelText("Twilio Account SID") as HTMLInputElement).value).toBe(SID);
    expect(screen.getByRole("combobox", { name: "Answering agent" })).toHaveTextContent("Ariel");
    expect((screen.getByLabelText("Twilio Auth Token") as HTMLInputElement).value).toBe("");
    const submit = screen.getByRole("button", { name: "Connect" });
    expect(submit).toBeDisabled();

    fireEvent.change(screen.getByLabelText("Twilio Auth Token"), { target: { value: "tok" } });
    fireEvent.click(submit);
    await waitFor(() => expect(create).toHaveBeenCalledTimes(1));
    expect(create.mock.calls[0][0]).toEqual({
      phone_number: "+61481613228",
      twilio_auth_token: "tok",
      friendly_name: "Sales line",
      twilio_account_sid: SID,
      agent_id: "ag1",
    });
  });

  it("create: a form that opens with the number filled in starts the user in the auth token field", async () => {
    render(
      <PhoneNumberDialog
        open
        onOpenChange={vi.fn()}
        initialValues={{ phone_number: "+61481613228", agent_id: "ag1" }}
      />
    );
    // The one field that is theirs to type.
    await waitFor(() => expect(screen.getByLabelText("Twilio Auth Token")).toHaveFocus());
  });

  it("create: an empty form starts in its first field, as before", async () => {
    render(<PhoneNumberDialog open onOpenChange={vi.fn()} />);
    await waitFor(() => expect(screen.getByLabelText("Phone number")).toHaveFocus());
  });

  it("create: initialValues wins over defaultAgentId, and a new formKey starts the form again", () => {
    const { rerender } = render(
      <PhoneNumberDialog
        open
        onOpenChange={vi.fn()}
        defaultAgentId="ag2"
        initialValues={{ phone_number: "+61481613228", agent_id: "ag1" }}
        formKey={1}
      />
    );
    expect(screen.getByRole("combobox", { name: "Answering agent" })).toHaveTextContent("Ariel");
    fireEvent.change(screen.getByLabelText("Twilio Auth Token"), { target: { value: "tok" } });

    rerender(
      <PhoneNumberDialog
        open
        onOpenChange={vi.fn()}
        defaultAgentId="ag2"
        initialValues={{ phone_number: "+14155550100" }}
        formKey={2}
      />
    );
    expect((screen.getByLabelText("Phone number") as HTMLInputElement).value).toBe("+14155550100");
    // A typed token does not survive the restart.
    expect((screen.getByLabelText("Twilio Auth Token") as HTMLInputElement).value).toBe("");
  });

  it("create: reports what the form holds, with whether a token was typed and never the token", () => {
    const onStateChange = vi.fn();
    render(
      <PhoneNumberDialog
        open
        onOpenChange={vi.fn()}
        initialValues={{ phone_number: "+61 481 613 228", twilio_account_sid: SID }}
        onStateChange={onStateChange}
      />
    );
    expect(onStateChange).toHaveBeenLastCalledWith({
      phone_number: "+61481613228",
      phone_number_valid: true,
      friendly_name: null,
      agent_id: null,
      has_twilio_account_sid: true,
      twilio_account_sid_valid: true,
      auth_token_entered: false,
      submitting: false,
      error: null,
    });

    fireEvent.change(screen.getByLabelText("Twilio Auth Token"), { target: { value: "s3cret-tok" } });
    fireEvent.change(screen.getByLabelText("Friendly name"), { target: { value: " Sales " } });
    fireEvent.change(screen.getByLabelText("Phone number"), { target: { value: "0481" } });
    expect(onStateChange).toHaveBeenLastCalledWith(
      expect.objectContaining({
        phone_number: "0481",
        phone_number_valid: false,
        friendly_name: "Sales",
        auth_token_entered: true,
      })
    );
    const reported = JSON.stringify(onStateChange.mock.calls);
    expect(reported).not.toContain("s3cret-tok");
    expect(reported).not.toContain(SID);
  });

  it("edit: ignores initialValues and reports nothing", () => {
    const onStateChange = vi.fn();
    render(
      <PhoneNumberDialog
        open
        onOpenChange={vi.fn()}
        phoneNumber={number()}
        initialValues={{ phone_number: "+61481613228", friendly_name: "Other", twilio_account_sid: SID }}
        onStateChange={onStateChange}
      />
    );
    expect(screen.getByText("+61400000000")).toBeInTheDocument();
    expect((screen.getByLabelText("Friendly name") as HTMLInputElement).value).toBe("Front desk");
    expect((screen.getByLabelText("Twilio Account SID") as HTMLInputElement).value).toBe("");
    expect(onStateChange).not.toHaveBeenCalled();
  });

  it("edit: keeps the token when blank, replaces it when typed, never clears it", async () => {
    const existing = number();
    render(<PhoneNumberDialog open onOpenChange={vi.fn()} phoneNumber={existing} />);
    expect(screen.getByText("Edit number")).toBeInTheDocument();
    expect(screen.getByText("+61400000000")).toBeInTheDocument();
    expect(screen.queryByLabelText("Answering agent")).not.toBeInTheDocument();
    expect(screen.queryByRole("switch")).not.toBeInTheDocument();
    expect((screen.getByLabelText("Friendly name") as HTMLInputElement).value).toBe("Front desk");

    // Blank token → omitted (kept).
    fireEvent.change(screen.getByLabelText("Friendly name"), { target: { value: "Reception" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    expect(update.mock.calls[0]).toEqual(["pn1", { friendly_name: "Reception" }]);

    // Typed token → replaced. (The form remounts after a save, so the
    // friendly name is back to the prop value.)
    const tokenInput = screen.getByLabelText("Replace Twilio Auth Token");
    expect(tokenInput).toHaveAttribute("type", "password");
    fireEvent.change(tokenInput, { target: { value: "new-tok" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(update).toHaveBeenCalledTimes(2));
    expect(update.mock.calls[1][1]).toEqual({ friendly_name: "Front desk", twilio_auth_token: "new-tok" });
    expect(create).not.toHaveBeenCalled();
  });

  it("edit: sets the Account SID, omits it when unchanged, clears it with null when emptied", async () => {
    const { rerender } = render(
      <PhoneNumberDialog open onOpenChange={vi.fn()} phoneNumber={number()} />
    );
    const sid = screen.getByLabelText("Twilio Account SID");
    expect((sid as HTMLInputElement).value).toBe("");

    fireEvent.change(sid, { target: { value: SID } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(update).toHaveBeenCalledTimes(1));
    expect(update.mock.calls[0][1]).toEqual({ friendly_name: "Front desk", twilio_account_sid: SID });

    // Stored sid is prefilled; saving without touching it omits the key.
    rerender(
      <PhoneNumberDialog
        open
        onOpenChange={vi.fn()}
        phoneNumber={number({ phone_number_id: "pn2", twilio_account_sid: SID })}
      />
    );
    expect((screen.getByLabelText("Twilio Account SID") as HTMLInputElement).value).toBe(SID);
    expect(screen.getByText(/Clear the field to accept any account/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(update).toHaveBeenCalledTimes(2));
    expect(update.mock.calls[1]).toEqual(["pn2", { friendly_name: "Front desk" }]);

    // Emptied → null. (Re-query: the form remounts after each save.)
    fireEvent.change(screen.getByLabelText("Twilio Account SID"), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(update).toHaveBeenCalledTimes(3));
    expect(update.mock.calls[2][1]).toEqual({ friendly_name: "Front desk", twilio_account_sid: null });

    // Invalid sid blocks save.
    fireEvent.change(screen.getByLabelText("Twilio Account SID"), { target: { value: "nope" } });
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
  });
});
