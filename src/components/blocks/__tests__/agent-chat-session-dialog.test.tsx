import { StrictMode } from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

// The agent test dialog, with the real chat SDK inside it (provider, stores,
// `ChatView`). It replaces the old voice dialog: "Voice call" in the builder
// opens this same dialog straight into a call. Only the API, the network and
// the browser's audio are stand-ins, so no sound is made.

const create = vi.fn();
const getContext = vi.fn();
const generate = vi.fn();
vi.mock("@/lib/api/contexts", () => ({
  contextsApi: {
    create: (...a: unknown[]) => create(...a),
    get: (...a: unknown[]) => getContext(...a),
  },
}));
vi.mock("@/lib/api/api-keys", () => ({
  apiKeysApi: { generate: (...a: unknown[]) => generate(...a) },
}));
// CodeMirror needs layout jsdom does not have; the popup's read-only JSON is not under test.
vi.mock("@/components/primitives/code-editor", () => ({ CodeEditor: () => null }));

import { AgentChatSessionDialog } from "../agent-chat-session-dialog";
import { useOrgStore } from "@/lib/stores/org-store";
import { installVoiceCallBrowser, type VoiceCallBrowser } from "@/test-utils/voice-call-browser";

let browser: VoiceCallBrowser;

const onOpenChange = vi.fn();

function Dialog(props: Partial<React.ComponentProps<typeof AgentChatSessionDialog>>) {
  return (
    <AgentChatSessionDialog
      open
      onOpenChange={onOpenChange}
      agentId="a_support"
      agentName="Support"
      agentSpeaksFirst={false}
      promptArgs={{ customer: "Ada" }}
      userDefined={{ plan: "pro" }}
      {...props}
    />
  );
}

const onCall = () => screen.findByText("On call");
const voiceSocket = () => browser.voiceSockets()[0];

beforeEach(() => {
  browser = installVoiceCallBrowser();
  useOrgStore.setState({ activeOrgId: "o1" });
  onOpenChange.mockReset();
  create.mockReset();
  create.mockResolvedValue({
    context_id: "ctx_test",
    agent_id: "a_support",
    client_id: "client_9",
    messages: [],
  });
  getContext.mockReset();
  getContext.mockImplementation(async (id: string) => ({
    context_id: id,
    agent_id: "a_support",
    client_id: "client_9",
    messages: [{ sender: "ai", message: "Hello, this is Support." }],
  }));
  generate.mockReset();
  generate.mockResolvedValue({ token: "client-token" });
});
afterEach(() => {
  cleanup();
  browser.uninstall();
});

describe("AgentChatSessionDialog — a text chat that can take a call", () => {
  it("opened from Chat: has the call button, starts no call and creates nothing", async () => {
    render(<Dialog />);

    const call = await screen.findByRole("button", { name: "Start voice call" });
    await waitFor(() => expect(call).toBeEnabled());
    expect(screen.queryByText("On call")).not.toBeInTheDocument();
    expect(browser.voiceSockets()).toHaveLength(0);
    // A new chat is only created by the first message (or the first call).
    expect(create).not.toHaveBeenCalled();
  });

  it("opened from Chat: the call button starts a call on this agent, with the session's arguments", async () => {
    render(<Dialog />);
    const call = await screen.findByRole("button", { name: "Start voice call" });
    await waitFor(() => expect(call).toBeEnabled());

    fireEvent.click(call);

    await onCall();
    expect(create).toHaveBeenCalledTimes(1);
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        agent_id: "a_support",
        prompt_args: { customer: "Ada" },
        user_defined: { plan: "pro" },
      })
    );
    // The token is minted for the client the context was created for.
    expect(generate).toHaveBeenCalledWith({ org_id: "o1", type: "client", client_id: "client_9" });
    expect(voiceSocket().sent.find((f) => f.method === "connect_to_realtime_context")?.params)
      .toMatchObject({ context_id: "ctx_test", access_token: "client-token" });
  });
});

describe("AgentChatSessionDialog — startInCall (the builder's Voice call)", () => {
  it("opens straight into exactly one call", async () => {
    render(<Dialog startInCall />);

    await onCall();
    expect(create).toHaveBeenCalledTimes(1);
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        agent_id: "a_support",
        prompt_args: { customer: "Ada" },
        user_defined: { plan: "pro" },
      })
    );
    expect(browser.voiceSockets().map((s) => s.url)).toEqual([
      "wss://connect.ajentify.com/ws-realtime",
    ]);
    expect(browser.callIsLive()).toBe(true);
    expect(screen.getByRole("button", { name: "Mute microphone" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "End voice call" })).toBeEnabled();
    // The text box is there during the call.
    expect(screen.getByRole("textbox")).toBeInTheDocument();
  });

  it("does not open the text chat first for an agent that speaks first", async () => {
    render(<Dialog startInCall agentSpeaksFirst />);

    await onCall();
    // No `/ws` connection (where the agent would have written its greeting)
    // came before the call: one context, one voice socket, nothing else.
    expect(browser.chatSockets()).toHaveLength(0);
    expect(create).toHaveBeenCalledTimes(1);
    expect(browser.voiceSockets()).toHaveLength(1);
  });

  it("still connects the text chat at once for an agent that speaks first when opened from Chat", async () => {
    render(<Dialog agentSpeaksFirst />);

    await waitFor(() => expect(browser.chatSockets()).toHaveLength(1));
    expect(create).toHaveBeenCalledTimes(1);
    expect(browser.voiceSockets()).toHaveLength(0);
  });

  it("sends what is typed during the call to the agent on the call", async () => {
    render(<Dialog startInCall />);
    await onCall();

    fireEvent.change(screen.getByRole("textbox"), { target: { value: "My order number is 42" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));

    await waitFor(() =>
      expect(voiceSocket().sent).toContainEqual(
        expect.objectContaining({
          method: "add_message",
          params: { message: "My order number is 42" },
        })
      )
    );
    expect(await screen.findByText("My order number is 42")).toBeInTheDocument();
    // Still on the call; nothing went over a text socket.
    expect(browser.chatSockets()).toHaveLength(0);
    expect(screen.getByText("On call")).toBeInTheDocument();
  });

  it("shows the call's transcripts in the chat's message list", async () => {
    render(<Dialog startInCall />);
    await onCall();

    act(() => {
      voiceSocket().push({ method: "on_user_transcript", params: { transcript: "Where is my parcel?" } });
      voiceSocket().push({ method: "on_agent_transcript", params: { transcript: "It arrives on Friday." } });
    });

    expect(await screen.findByText("Where is my parcel?")).toBeInTheDocument();
    expect(await screen.findByText("It arrives on Friday.")).toBeInTheDocument();
  });

  it("answers a client-side tool call during the call through the manual popup", async () => {
    render(<Dialog startInCall />);
    await onCall();

    act(() => {
      voiceSocket().push({
        method: "on_client_side_tool_calls",
        params: {
          tool_calls: [{ tool_call_id: "tc_1", tool_name: "lookup_order", tool_input: { id: 42 } }],
        },
      });
    });

    expect(await screen.findByText("lookup_order", { selector: "span.font-mono" })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Response"), { target: { value: "shipped" } });
    fireEvent.click(screen.getByRole("button", { name: "Send response" }));

    await waitFor(() =>
      expect(voiceSocket().sent).toContainEqual(
        expect.objectContaining({
          method: "client_side_tool_responses",
          params: { tool_responses: [{ tool_call_id: "tc_1", response: "shipped" }] },
        })
      )
    );
  });

  it("hanging up returns to text on the same conversation and starts no second call", async () => {
    render(<Dialog startInCall />);
    await onCall();

    fireEvent.click(screen.getByRole("button", { name: "End voice call" }));

    // Reloaded from the server, reconnected for text.
    expect(await screen.findByText("Hello, this is Support.")).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Start voice call" })).toBeEnabled()
    );
    expect(browser.callIsLive()).toBe(false);
    expect(getContext).toHaveBeenCalledWith("ctx_test", true);
    expect(browser.chatSockets()).toHaveLength(1);
    expect(browser.chatSockets()[0].sent[0]).toMatchObject({
      method: "connect_to_context",
      params: expect.objectContaining({ context_id: "ctx_test" }),
    });
    // `autoStartCall` is once per time the dialog is opened.
    await act(async () => {
      await new Promise((r) => setTimeout(r, 150));
    });
    expect(browser.voiceSockets()).toHaveLength(1);
    expect(create).toHaveBeenCalledTimes(1);
  });

  it("ends the call when the dialog is closed (the builder unmounts it)", async () => {
    const dialog = render(<Dialog startInCall />);
    await onCall();

    dialog.unmount();

    await waitFor(() => expect(browser.callIsLive()).toBe(false));
    expect(voiceSocket().closed).toBe(true);
    expect(browser.microphones.every((m) => m.stopped)).toBe(true);
    expect(browser.peerConnections().every((pc) => pc.closed)).toBe(true);
  });

  it("ends the call when the dialog is closed while it stays mounted (open=false)", async () => {
    const dialog = render(<Dialog startInCall />);
    await onCall();

    dialog.rerender(<Dialog startInCall open={false} />);

    await waitFor(() => expect(browser.callIsLive()).toBe(false));
    expect(browser.microphones.every((m) => m.stopped)).toBe(true);
  });

  it("the chat's own close button asks the builder to close the dialog", async () => {
    render(<Dialog startInCall />);
    await onCall();

    fireEvent.click(screen.getByRole("button", { name: /close/i }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});

// `next dev` runs React StrictMode, which unmounts and remounts every effect
// once after the first mount. The SDK's provider disconnects on that, so the
// new chat has the status `disconnected` there; the SDK starts a call on it
// all the same. Nothing in the dialog is there for this.
describe("AgentChatSessionDialog — under React StrictMode (next dev)", () => {
  it("opened from Chat: the call button works", async () => {
    render(
      <StrictMode>
        <Dialog />
      </StrictMode>
    );
    const call = await screen.findByRole("button", { name: "Start voice call" });
    await waitFor(() => expect(call).toBeEnabled());
    expect(create).not.toHaveBeenCalled();

    fireEvent.click(call);
    await onCall();
    expect(browser.voiceSockets()).toHaveLength(1);
  });

  it("startInCall: opens straight into exactly one call", async () => {
    render(
      <StrictMode>
        <Dialog startInCall />
      </StrictMode>
    );

    await onCall();
    await act(async () => {
      await new Promise((r) => setTimeout(r, 150));
    });
    expect(create).toHaveBeenCalledTimes(1);
    expect(browser.voiceSockets()).toHaveLength(1);
    expect(browser.chatSockets()).toHaveLength(0);
    expect(browser.callIsLive()).toBe(true);
  });

  it("startInCall for an agent that speaks first: one call, and no text chat before it", async () => {
    render(
      <StrictMode>
        <Dialog startInCall agentSpeaksFirst />
      </StrictMode>
    );

    await onCall();
    await act(async () => {
      await new Promise((r) => setTimeout(r, 150));
    });
    expect(browser.chatSockets()).toHaveLength(0);
    expect(create).toHaveBeenCalledTimes(1);
    expect(browser.voiceSockets()).toHaveLength(1);
  });

  it("startInCall: closing the dialog still ends the call", async () => {
    const dialog = render(
      <StrictMode>
        <Dialog startInCall />
      </StrictMode>
    );
    await onCall();

    dialog.unmount();

    await waitFor(() => expect(browser.callIsLive()).toBe(false));
    expect(browser.microphones.every((m) => m.stopped)).toBe(true);
  });
});
