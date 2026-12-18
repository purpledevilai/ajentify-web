import { StrictMode } from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

// Voice calls on `/app/chat`, with the real chat SDK under the page (provider,
// stores, `useChat`, `useVoiceCall`). `chat-page.test.tsx` pins the page's own
// logic against a mocked SDK; this file checks the two together: that a call
// really starts where the page says, and that it is really down again on every
// way out of the conversation. The API, the router, the network and the
// browser's audio are stand-ins, so no sound is made.

const { router, nav, toast, agents, org, auth, contextsGet, contextsCreate, generate, apiGet } =
  vi.hoisted(() => {
    const router = { push: vi.fn(), replace: vi.fn() };
    const nav = { pathname: "/app/chat", search: "" };
    const toast = { error: vi.fn(), success: vi.fn() };
    const agents = [{ agent_id: "ag1", agent_name: "Concierge", model_id: "gpt" }];
    const org = {
      activeOrgId: "org1" as string | null,
      organizations: [{ id: "org1", name: "Org One" }],
      setActiveOrg: vi.fn(),
    };
    const auth = { user: { email: "me@example.com" }, logout: vi.fn() };
    return {
      router,
      nav,
      toast,
      agents,
      org,
      auth,
      contextsGet: vi.fn(),
      contextsCreate: vi.fn(),
      generate: vi.fn(),
      apiGet: vi.fn(),
    };
  });

vi.mock("next/navigation", () => ({
  useRouter: () => router,
  usePathname: () => nav.pathname,
  useSearchParams: () => new URLSearchParams(nav.search),
}));
vi.mock("sonner", () => ({ toast }));
vi.mock("@/lib/stores/agents-store", () => ({
  useAgentsStore: (sel: (s: unknown) => unknown) =>
    sel({ data: agents, loaded: true, loading: false, ensureLoaded: vi.fn() }),
}));
vi.mock("@/lib/stores/org-store", () => ({
  useOrgStore: Object.assign((sel: (s: unknown) => unknown) => sel(org), { getState: () => org }),
}));
vi.mock("@/lib/stores/auth-store", () => ({
  useAuthStore: (sel: (s: unknown) => unknown) => sel(auth),
}));
vi.mock("@/lib/api/client", () => ({ api: { get: (...a: unknown[]) => apiGet(...a) } }));
vi.mock("@/lib/api/contexts", () => ({
  contextsApi: {
    get: (...a: unknown[]) => contextsGet(...a),
    create: (...a: unknown[]) => contextsCreate(...a),
    delete: vi.fn(),
  },
}));
vi.mock("@/lib/api/api-keys", () => ({
  apiKeysApi: { generate: (...a: unknown[]) => generate(...a) },
}));

import { ChatPage } from "../chat-page";
import { ApiError } from "@/lib/api/errors";
import { installVoiceCallBrowser, type VoiceCallBrowser } from "@/test-utils/voice-call-browser";

let browser: VoiceCallBrowser;

/** The conversation `id` as the API returns it: its own client, one exchange. */
const serverContext = (id: string) => ({
  context_id: id,
  org_id: "org1",
  agent_id: "ag1",
  client_id: `client_${id}`,
  messages: [
    { sender: "human", message: `Question in ${id}` },
    { sender: "ai", message: `Answer in ${id}` },
  ],
});

const callButton = () => screen.findByRole("button", { name: "Start voice call" });
const onCall = () =>
  waitFor(() => expect(screen.getByRole("group", { name: "Voice call" })).toHaveTextContent("On call"));
const voiceSocket = (i = 0) => browser.voiceSockets()[i];
/** The context ids the chat's text socket was connected to, in order. */
const textConnections = () =>
  browser
    .chatSockets()
    .flatMap((s) => s.sent.filter((f) => f.method === "connect_to_context"))
    .map((f) => f.params?.context_id);
const voiceConnections = () =>
  browser
    .voiceSockets()
    .flatMap((s) => s.sent.filter((f) => f.method === "connect_to_realtime_context"))
    .map((f) => f.params);

/** `/app/chat`: a new chat, then a call started with the composer's button. */
async function startCallOnNewChat() {
  const page = render(<ChatPage />);
  const call = await callButton();
  await waitFor(() => expect(call).toBeEnabled());
  fireEvent.click(call);
  // The call created the conversation; the page moves the URL to it.
  await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/app/chat/ctx_new"));
  nav.pathname = "/app/chat/ctx_new";
  page.rerender(<ChatPage contextId="ctx_new" />);
  await onCall();
  return page;
}

/** `/app/chat/<id>`: an existing conversation, opened and loaded. */
async function openConversation(id: string, search = "") {
  nav.pathname = `/app/chat/${id}`;
  nav.search = search;
  const page = render(<ChatPage contextId={id} />);
  await screen.findByText(`Answer in ${id}`);
  return page;
}

/** The user moves to another URL of the chat page (rail, Back, a link). */
async function goTo(page: ReturnType<typeof render>, id: string | undefined) {
  nav.pathname = id ? `/app/chat/${id}` : "/app/chat";
  nav.search = "";
  await act(async () => {
    page.rerender(<ChatPage contextId={id} />);
  });
}

// jsdom has no matchMedia (used by `useIsMobile`).
Object.defineProperty(window, "matchMedia", {
  writable: true,
  value: (query: string) => ({
    matches: false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }),
});

beforeEach(() => {
  browser = installVoiceCallBrowser();
  window.localStorage.clear();
  router.push.mockReset();
  router.replace.mockReset();
  toast.error.mockReset();
  nav.pathname = "/app/chat";
  nav.search = "";
  apiGet.mockReset();
  apiGet.mockResolvedValue({ contexts: [] });
  contextsGet.mockReset();
  contextsGet.mockImplementation(async (id: string) => serverContext(id));
  contextsCreate.mockReset();
  contextsCreate.mockResolvedValue({
    context_id: "ctx_new",
    org_id: "org1",
    agent_id: "ag1",
    client_id: "client_ctx_new",
    messages: [],
  });
  generate.mockReset();
  generate.mockImplementation(async (req: { client_id?: string }) => ({
    token: `token-for-${req.client_id}`,
  }));
});
afterEach(() => {
  cleanup();
  browser.uninstall();
});

describe("/app/chat with the real SDK — a call from the composer", () => {
  it("new chat: creates the conversation for the picked agent without a message, and calls on it", async () => {
    await startCallOnNewChat();

    expect(contextsCreate).toHaveBeenCalledTimes(1);
    expect(contextsCreate).toHaveBeenCalledWith(expect.objectContaining({ agent_id: "ag1" }));
    expect(generate).toHaveBeenCalledWith({ org_id: "org1", type: "client", client_id: "client_ctx_new" });
    expect(browser.voiceSockets().map((s) => s.url)).toEqual([
      "wss://connect.ajentify.com/ws-realtime",
    ]);
    expect(voiceConnections()).toEqual([
      expect.objectContaining({ context_id: "ctx_new", access_token: "token-for-client_ctx_new" }),
    ]);
    expect(browser.callIsLive()).toBe(true);
    // No text socket, and no second fetch of a conversation the page already holds.
    expect(browser.chatSockets()).toHaveLength(0);
    expect(contextsGet).not.toHaveBeenCalled();
    // The page's own controls, in the conversation layout.
    expect(screen.queryByText("What can I help with?")).toBeNull();
    expect(screen.getByRole("button", { name: "Mute microphone" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "End voice call" })).toBeEnabled();
    expect(screen.getByText("You are on a call. Speak, or type below.")).toBeInTheDocument();
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("existing conversation: closes the text socket for the call and calls on the same conversation", async () => {
    await openConversation("ctx1");
    expect(textConnections()).toEqual(["ctx1"]);

    fireEvent.click(await callButton());
    await onCall();

    expect(voiceConnections()).toEqual([
      expect.objectContaining({ context_id: "ctx1", access_token: "token-for-client_ctx1" }),
    ]);
    expect(browser.chatSockets()[0].closed).toBe(true);
    // The conversation stays on screen.
    expect(screen.getByText("Answer in ctx1")).toBeInTheDocument();
    expect(contextsCreate).not.toHaveBeenCalled();
  });

  it("shows the call's transcripts in the page's transcript and sends typed text to the call", async () => {
    await openConversation("ctx1");
    fireEvent.click(await callButton());
    await onCall();

    act(() => {
      voiceSocket().push({ method: "on_user_transcript", params: { transcript: "Where is my parcel?" } });
      voiceSocket().push({ method: "on_agent_transcript", params: { transcript: "It arrives on Friday." } });
    });
    expect(await screen.findByText("Where is my parcel?")).toBeInTheDocument();
    expect(await screen.findByText("It arrives on Friday.")).toBeInTheDocument();

    fireEvent.change(screen.getByRole("textbox", { name: "Message" }), {
      target: { value: "My order number is 42" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send message" }));

    await waitFor(() =>
      expect(voiceSocket().sent).toContainEqual(
        expect.objectContaining({ method: "add_message", params: { message: "My order number is 42" } })
      )
    );
    expect(await screen.findByText("My order number is 42")).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "Voice call" })).toHaveTextContent("On call");
  });

  it("mutes and unmutes the microphone", async () => {
    await openConversation("ctx1");
    fireEvent.click(await callButton());
    await onCall();

    fireEvent.click(screen.getByRole("button", { name: "Mute microphone" }));
    expect(await screen.findByRole("button", { name: "Unmute microphone" })).toBeInTheDocument();
    expect(browser.microphones[0].enabled).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: "Unmute microphone" }));
    expect(await screen.findByRole("button", { name: "Mute microphone" })).toBeInTheDocument();
    expect(browser.microphones[0].enabled).toBe(true);
  });

  it("hanging up returns to text on the same conversation, reloaded from the server", async () => {
    await openConversation("ctx1");
    fireEvent.click(await callButton());
    await onCall();
    const historyLoads = apiGet.mock.calls.length;

    fireEvent.click(screen.getByRole("button", { name: "End voice call" }));

    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Start voice call" })).toBeEnabled()
    );
    expect(browser.callIsLive()).toBe(false);
    expect(browser.microphones.every((m) => m.stopped)).toBe(true);
    expect(textConnections()).toEqual(["ctx1", "ctx1"]);
    expect(screen.getByText("Answer in ctx1")).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Connected" })).toBeInTheDocument();
    // The rail is refreshed: the call's turns are in the conversation now.
    await waitFor(() => expect(apiGet.mock.calls.length).toBeGreaterThan(historyLoads));

    // And text chat works again.
    fireEvent.change(screen.getByRole("textbox", { name: "Message" }), { target: { value: "thanks" } });
    fireEvent.click(screen.getByRole("button", { name: "Send message" }));
    await waitFor(() =>
      expect(browser.chatSockets()[1].sent).toContainEqual(
        expect.objectContaining({ method: "add_message", params: { message: "thanks" } })
      )
    );
  });

  it("reports a refused microphone as a toast and stays in text", async () => {
    await openConversation("ctx1");
    (navigator.mediaDevices as { getUserMedia: unknown }).getUserMedia = async () => {
      throw Object.assign(new Error("denied"), { name: "NotAllowedError" });
    };
    // The SDK logs the failure it then reports.
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});

    fireEvent.click(await callButton());

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(expect.stringContaining("Microphone access was denied"))
    );
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Start voice call" })).toBeEnabled()
    );
    expect(screen.queryByRole("group", { name: "Voice call" })).toBeNull();
    expect(screen.getByText("Answer in ctx1")).toBeInTheDocument();
    consoleError.mockRestore();
  });
});

describe("/app/chat with the real SDK — every way out ends the call", () => {
  it("leaving the page (the provider unmounts)", async () => {
    const page = await startCallOnNewChat();

    page.unmount();

    await waitFor(() => expect(browser.callIsLive()).toBe(false));
    expect(voiceSocket().closed).toBe(true);
    expect(browser.microphones.every((m) => m.stopped)).toBe(true);
    expect(browser.peerConnections().every((pc) => pc.closed)).toBe(true);
  });

  it("New chat", async () => {
    const page = await startCallOnNewChat();

    fireEvent.click(screen.getAllByRole("button", { name: /New chat/ })[0]);
    expect(router.push).toHaveBeenCalledWith("/app/chat");
    await goTo(page, undefined);

    await waitFor(() => expect(browser.callIsLive()).toBe(false));
    expect(browser.microphones.every((m) => m.stopped)).toBe(true);
    // A fresh new chat, in text, that can take a call again.
    expect(await screen.findByText("What can I help with?")).toBeInTheDocument();
    expect(screen.queryByRole("group", { name: "Voice call" })).toBeNull();
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Start voice call" })).toBeEnabled()
    );
  });

  it("switching to another conversation: hangs up at once, then opens the other one in text", async () => {
    const page = await openConversation("ctx1");
    fireEvent.click(await callButton());
    await onCall();

    await goTo(page, "ctx2");

    // Down at once, before the other conversation is there.
    expect(browser.microphones.every((m) => m.stopped)).toBe(true);
    expect(voiceSocket().readyState).toBe(3);

    expect(await screen.findByText("Answer in ctx2")).toBeInTheDocument();
    expect(browser.callIsLive()).toBe(false);
    expect(screen.queryByRole("group", { name: "Voice call" })).toBeNull();
    // Text: ctx1 before the call, ctx1 again as the call ended, then ctx2.
    expect(textConnections()).toEqual(["ctx1", "ctx1", "ctx2"]);
    // The token for the new conversation is minted for its own client.
    expect(generate).toHaveBeenLastCalledWith({ org_id: "org1", type: "client", client_id: "client_ctx2" });
    expect(browser.voiceSockets()).toHaveLength(1);
    // A call can start on the new conversation, and goes to it.
    const call = await callButton();
    await waitFor(() => expect(call).toBeEnabled());
    fireEvent.click(call);
    await onCall();
    expect(voiceConnections()[1]).toMatchObject({
      context_id: "ctx2",
      access_token: "token-for-client_ctx2",
    });
  });

  it("a conversation the access gate refuses: the call is down, and the one that was left is back in text", async () => {
    const page = await openConversation("ctx1");
    fireEvent.click(await callButton());
    await onCall();

    contextsGet.mockImplementation(async (id: string) => {
      if (id === "theirs") throw new ApiError(403, { error: "Context does not belong to user" });
      return serverContext(id);
    });
    await goTo(page, "theirs");

    expect(
      await screen.findByText("This conversation isn't available to this account")
    ).toBeInTheDocument();
    await waitFor(() => expect(browser.callIsLive()).toBe(false));
    expect(browser.microphones.every((m) => m.stopped)).toBe(true);
    expect(browser.peerConnections().every((pc) => pc.closed)).toBe(true);

    // Back to the conversation that was left: it works in text.
    await goTo(page, "ctx1");
    expect(await screen.findByText("Answer in ctx1")).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Start voice call" })).toBeEnabled()
    );
    fireEvent.change(screen.getByRole("textbox", { name: "Message" }), { target: { value: "still here" } });
    fireEvent.click(screen.getByRole("button", { name: "Send message" }));
    await waitFor(() =>
      expect(browser.chatSockets().at(-1)!.sent).toContainEqual(
        expect.objectContaining({ method: "add_message", params: { message: "still here" } })
      )
    );
    expect(textConnections()).toEqual(["ctx1", "ctx1"]);
  });
});

describe("/app/chat with the real SDK — ?call=1", () => {
  it("opens the conversation in text first, then starts one call on it and strips the param", async () => {
    await openConversation("ctx1", "call=1");

    await onCall();
    expect(router.replace).toHaveBeenCalledWith("/app/chat/ctx1");
    // The gate's fetch is the only one (handed on to the SDK).
    expect(contextsGet).toHaveBeenCalledTimes(1);
    // Text first (connect, load), then the call on the same conversation.
    expect(textConnections()).toEqual(["ctx1"]);
    expect(voiceConnections()).toEqual([
      expect.objectContaining({ context_id: "ctx1", access_token: "token-for-client_ctx1" }),
    ]);
    expect(screen.getByText("Answer in ctx1")).toBeInTheDocument();

    // Hanging up does not start it again.
    fireEvent.click(screen.getByRole("button", { name: "End voice call" }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Start voice call" })).toBeEnabled()
    );
    await act(async () => {
      await new Promise((r) => setTimeout(r, 150));
    });
    expect(browser.voiceSockets()).toHaveLength(1);
  });

  it("in a browser without WebRTC: opens the conversation in text and says why there is no call", async () => {
    vi.stubGlobal("RTCPeerConnection", undefined);
    await openConversation("ctx1", "call=1");

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        "This browser can't make voice calls. The conversation is open in text."
      )
    );
    expect(toast.error).toHaveBeenCalledTimes(1);
    expect(router.replace).toHaveBeenCalledWith("/app/chat/ctx1");
    expect(browser.voiceSockets()).toHaveLength(0);
    // In text, on the conversation the link named.
    expect(textConnections()).toEqual(["ctx1"]);
    expect(screen.getByRole("img", { name: "Connected" })).toBeInTheDocument();
    const call = screen.getByRole("button", { name: "Start voice call" });
    expect(call).toBeDisabled();
    expect(call).toHaveAttribute("title", "This browser can't make voice calls");
    fireEvent.change(screen.getByRole("textbox", { name: "Message" }), { target: { value: "hello" } });
    fireEvent.click(screen.getByRole("button", { name: "Send message" }));
    await waitFor(() =>
      expect(browser.chatSockets()[0].sent).toContainEqual(
        expect.objectContaining({ method: "add_message", params: { message: "hello" } })
      )
    );
  });

  it("starts nothing on a conversation the access gate refuses", async () => {
    contextsGet.mockImplementation(async () => {
      throw new ApiError(404, { error: "not found" });
    });
    nav.pathname = "/app/chat/missing";
    nav.search = "call=1";
    render(<ChatPage contextId="missing" />);

    expect(await screen.findByText("Conversation not found")).toBeInTheDocument();
    expect(browser.sockets()).toHaveLength(0);
    expect(generate).not.toHaveBeenCalled();
  });
});

// `next dev` runs React StrictMode, which unmounts and remounts every effect
// once after the first mount. The SDK's provider disconnects on that, so a new
// chat started in the same mount has the status `disconnected` there. The SDK
// starts a call on any new chat; the page shows such a chat as a new chat.
describe("/app/chat with the real SDK — under React StrictMode (next dev)", () => {
  it("a new chat is a new chat, and can take a call", async () => {
    render(
      <StrictMode>
        <ChatPage />
      </StrictMode>
    );

    const call = await callButton();
    await waitFor(() => expect(call).toBeEnabled());
    expect(screen.getByRole("img", { name: "New chat" })).toBeInTheDocument();
    expect(screen.getByText("What can I help with?")).toBeInTheDocument();

    fireEvent.click(call);
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/app/chat/ctx_new"));
    await waitFor(() => expect(browser.callIsLive()).toBe(true));
    expect(contextsCreate).toHaveBeenCalledTimes(1);
    expect(browser.voiceSockets()).toHaveLength(1);
  });

  it("?call=1 starts exactly one call", async () => {
    nav.pathname = "/app/chat/ctx1";
    nav.search = "call=1";
    render(
      <StrictMode>
        <ChatPage contextId="ctx1" />
      </StrictMode>
    );

    await onCall();
    await act(async () => {
      await new Promise((r) => setTimeout(r, 150));
    });
    expect(browser.voiceSockets()).toHaveLength(1);
    expect(voiceConnections()).toEqual([expect.objectContaining({ context_id: "ctx1" })]);
    expect(router.replace).toHaveBeenCalledWith("/app/chat/ctx1");
  });
});
