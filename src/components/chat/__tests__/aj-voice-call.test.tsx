import { StrictMode, useEffect } from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useAjentifyStores, type AjentifyProxyRequest, type AjentifyStores } from "@ajentify/chat";

// Voice calls in the Aj panel. The whole shell is mounted, as the dashboard
// layout mounts it, with the real chat SDK: the provider, the keeper and the
// floating panel with the SDK's own message bar. Only the network and the
// browser's audio are replaced (`@/test-utils/voice-call-browser`), so no
// sound is made: what is checked is that the call button is there, where a
// call connects to, and that every way the panel goes away ends the call.

const proxy = vi.fn<(request: AjentifyProxyRequest) => Promise<unknown>>();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));
vi.mock("@/lib/api/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api/client")>();
  return {
    ...actual,
    api: {
      ...actual.api,
      post: (path: string, body: unknown) => {
        if (path !== "/ajentify-proxy") throw new Error(`unexpected POST ${path}`);
        return proxy(body as AjentifyProxyRequest);
      },
    },
  };
});

import { AJ_VOICE_ENABLED, AjChatPanel, AjChatProvider } from "../aj-chat-shell";
import { useAuthStore } from "@/lib/stores/auth-store";
import { installVoiceCallBrowser, type VoiceCallBrowser } from "@/test-utils/voice-call-browser";
import type { ApiUser } from "@/types/api";

const USER: ApiUser = {
  id: "u1",
  email: "kai@example.com",
  first_name: "Kai",
  last_name: "Example",
  organizations: [{ id: "o1", name: "Org" }],
};

let stores: AjentifyStores;
let browser: VoiceCallBrowser;

/** Hands the test the provider's stores, as a page inside the dashboard would reach them. */
function Probe() {
  const provided = useAjentifyStores();
  useEffect(() => {
    stores = provided;
  }, [provided]);
  return null;
}

function Dashboard({ page = "agents" }: { page?: string }) {
  return (
    <AjChatProvider>
      <Probe />
      <AjChatPanel>
        <main>{page} page</main>
      </AjChatPanel>
    </AjChatProvider>
  );
}

const requestsOf = (type: AjentifyProxyRequest["type"]) =>
  proxy.mock.calls.map(([r]) => r).filter((r) => r.type === type);

/** Open the panel and start a call with the SDK's own call button. */
async function openPanelAndCall() {
  act(() => stores.panel.getState().setOpen(true));
  const callButton = await screen.findByRole("button", { name: "Start voice call" });
  await waitFor(() => expect(callButton).toBeEnabled());
  fireEvent.click(callButton);
  await waitFor(() => expect(stores.voiceCall.getState().status).toBe("active"));
}

/** `matchMedia` for a phone-sized window: the panel is the SDK's sheet there. */
function stubSmallScreen() {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: query.includes("max-width"),
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
}

beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
  browser = installVoiceCallBrowser();
  useAuthStore.setState({ user: USER, accessToken: "t", bootstrapped: true });
  proxy.mockReset();
  proxy.mockImplementation(async (request) => {
    if (request.type === "create_context") {
      return { context_id: "ctx_call", agent_id: "aj", client_id: "client_1", messages: [] };
    }
    if (request.type === "get_context") {
      return {
        context_id: request.contextId,
        agent_id: "aj",
        client_id: "client_1",
        messages: [
          { sender: "human", message: "What does this page do?" },
          { sender: "ai", message: "It lists your agents." },
        ],
      };
    }
    if (request.type === "generate_access_token") return { token: "ws-token" };
    if (request.type === "get_context_history") return { contexts: [] };
    throw new Error(`unexpected proxy request ${request.type}`);
  });
});
afterEach(() => {
  cleanup();
  browser.uninstall();
  useAuthStore.setState({ user: null, accessToken: null });
});

describe("Aj panel: voice calls", () => {
  it("turns voice on in the provider from the one constant", () => {
    expect(AJ_VOICE_ENABLED).toBe(true);
    render(<Dashboard />);
    expect(stores.voiceCall.getState().enabled).toBe(AJ_VOICE_ENABLED);
  });

  it("has the call button in the message bar and starts a call on Aj's conversation", async () => {
    render(<Dashboard />);
    await openPanelAndCall();

    // A new chat becomes a conversation without a message being sent.
    expect(requestsOf("create_context")).toHaveLength(1);
    expect(requestsOf("generate_access_token")).toHaveLength(1);
    expect(stores.currentContext.getState().contextId).toBe("ctx_call");
    expect(stores.currentContext.getState().status).toBe("in_call");

    // The voice socket: the SDK's default host (no NEXT_PUBLIC_TOKEN_STREAMING_URL
    // here, as in production), on the realtime path.
    expect(browser.voiceSockets().map((s) => s.url)).toEqual([
      "wss://connect.ajentify.com/ws-realtime",
    ]);
    const connect = browser.voiceSockets()[0].sent.find(
      (f) => f.method === "connect_to_realtime_context"
    );
    expect(connect?.params).toMatchObject({ context_id: "ctx_call", access_token: "ws-token" });
    expect(browser.callIsLive()).toBe(true);

    // The SDK's in-call controls are in the panel.
    expect(screen.getByText("On call")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Mute microphone" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "End voice call" })).toBeEnabled();
  });

  it("ends the call when the panel is closed", async () => {
    render(<Dashboard />);
    await openPanelAndCall();

    act(() => stores.panel.getState().setOpen(false));

    await waitFor(() => expect(browser.callIsLive()).toBe(false));
    expect(browser.voiceSockets()[0].closed).toBe(true);
    expect(browser.microphones.every((m) => m.stopped)).toBe(true);
    expect(browser.peerConnections().every((pc) => pc.closed)).toBe(true);
    // Back to text on the same conversation, reloaded from the server.
    await waitFor(() => expect(stores.voiceCall.getState().status).toBe("idle"));
    expect(stores.currentContext.getState().contextId).toBe("ctx_call");
    expect(stores.currentContext.getState().status).toBe("connected");
    expect(requestsOf("get_context")).toHaveLength(1);
    expect(screen.queryByRole("button", { name: "End voice call" })).not.toBeInTheDocument();
  });

  it("ends the call when the panel is closed with its own close button", async () => {
    render(<Dashboard />);
    await openPanelAndCall();

    fireEvent.click(screen.getByRole("button", { name: /close/i }));

    await waitFor(() => expect(browser.callIsLive()).toBe(false));
    await waitFor(() => expect(stores.voiceCall.getState().status).toBe("idle"));
  });

  it("keeps the call, with its controls, while the user moves between dashboard pages", async () => {
    const page = render(<Dashboard page="agents" />);
    await openPanelAndCall();

    // The layout keeps the provider and the panel; only the page changes.
    page.rerender(<Dashboard page="billing" />);
    expect(screen.getByText("billing page")).toBeInTheDocument();

    expect(stores.voiceCall.getState().status).toBe("active");
    expect(browser.callIsLive()).toBe(true);
    expect(screen.getByRole("button", { name: "End voice call" })).toBeEnabled();
  });

  it("ends the call when the dashboard goes away (sign-out, a page outside it)", async () => {
    const page = render(<Dashboard />);
    await openPanelAndCall();

    page.unmount();

    await waitFor(() => expect(browser.callIsLive()).toBe(false));
    expect(stores.voiceCall.getState().status).toBe("idle");
    expect(browser.microphones.every((m) => m.stopped)).toBe(true);
  });

  it("ends the call when the small-screen sheet is closed", async () => {
    stubSmallScreen();
    render(<Dashboard />);
    await openPanelAndCall();
    // The sheet, not the floating card.
    expect(document.querySelector(".aj-panel-chat")).toBeNull();

    act(() => stores.panel.getState().setOpen(false));

    await waitFor(() => expect(browser.callIsLive()).toBe(false));
    await waitFor(() => expect(stores.voiceCall.getState().status).toBe("idle"));
  });

  it("hangs up with the panel's own button and stays in the panel in text", async () => {
    render(<Dashboard />);
    await openPanelAndCall();

    fireEvent.click(screen.getByRole("button", { name: "End voice call" }));

    await waitFor(() => expect(stores.voiceCall.getState().status).toBe("idle"));
    expect(browser.callIsLive()).toBe(false);
    // The conversation as the server has it, and the call button again.
    expect(await screen.findByText("It lists your agents.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Start voice call" })).toBeInTheDocument();
  });

  it("works the same under React StrictMode (next dev): a call starts, and closing the panel ends it", async () => {
    render(
      <StrictMode>
        <Dashboard />
      </StrictMode>
    );
    await openPanelAndCall();
    expect(browser.voiceSockets()).toHaveLength(1);
    expect(browser.callIsLive()).toBe(true);

    act(() => stores.panel.getState().setOpen(false));

    await waitFor(() => expect(browser.callIsLive()).toBe(false));
    await waitFor(() => expect(stores.voiceCall.getState().status).toBe("idle"));
  });
});
