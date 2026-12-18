import { useEffect } from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { useAjentifyStores, type AjentifyProxyRequest, type AjentifyStores } from "@ajentify/chat";

// The whole shell is mounted, as the dashboard layout mounts it: the provider,
// the keeper inside it and the floating panel. Only the network is replaced:
// the proxy route and the WebSocket.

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

import { AjChatPanel, AjChatProvider } from "../aj-chat-shell";
import { AJ_RESUME_STORAGE_KEY, rememberAjConversation } from "@/lib/aj/resume";
import { useAuthStore } from "@/lib/stores/auth-store";
import type { ApiUser } from "@/types/api";

/** A connect server that accepts every `connect_to_context` and says nothing else. */
class FakeWebSocket {
  static OPEN = 1;
  static instances: FakeWebSocket[] = [];
  readyState = 0;
  onopen: ((e: unknown) => void) | null = null;
  onclose: ((e: unknown) => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  onerror: ((e: unknown) => void) | null = null;
  connectedTo: string | null = null;

  constructor(public url: string) {
    FakeWebSocket.instances.push(this);
    queueMicrotask(() => {
      this.readyState = 1;
      this.onopen?.({});
    });
  }
  send(raw: string) {
    const frame = JSON.parse(raw) as { method: string; id?: string; params: { context_id?: string } };
    if (frame.method !== "connect_to_context" || !frame.id) return;
    this.connectedTo = frame.params.context_id ?? null;
    queueMicrotask(() =>
      this.onmessage?.({
        data: JSON.stringify({ id: frame.id, result: { success: true, agent: { agent_id: "aj", agent_name: "Aj" } } }),
      })
    );
  }
  close() {
    if (this.readyState === 3) return;
    this.readyState = 3;
    queueMicrotask(() => this.onclose?.({ code: 1000, reason: "", wasClean: true }));
  }
}

const USER: ApiUser = {
  id: "u1",
  email: "kai@example.com",
  first_name: "Kai",
  last_name: "Example",
  organizations: [{ id: "o1", name: "Org" }],
};

const CONVERSATION = {
  context_id: "ctx_1",
  agent_id: "aj",
  client_id: "client_1",
  messages: [
    { sender: "human", message: "Connect my Gmail please" },
    { sender: "ai", message: "The connect dialog is open with Gmail selected." },
  ],
};

let stores: AjentifyStores;

/** Hands the test the provider's stores, as a page inside the dashboard would reach them. */
function Probe() {
  const provided = useAjentifyStores();
  useEffect(() => {
    stores = provided;
  }, [provided]);
  return null;
}

/** One page load of the dashboard. */
function loadDashboard() {
  return render(
    <AjChatProvider>
      <Probe />
      <AjChatPanel>
        <main>page</main>
      </AjChatPanel>
    </AjChatProvider>
  );
}

/** The browser leaves for the provider: remembered first, then the page is gone. */
function leaveForProvider(page: ReturnType<typeof render>) {
  rememberAjConversation();
  page.unmount();
}

const requestsOf = (type: AjentifyProxyRequest["type"]) =>
  proxy.mock.calls.map(([r]) => r).filter((r) => r.type === type);

beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
  FakeWebSocket.instances = [];
  vi.stubGlobal("WebSocket", FakeWebSocket);
  useAuthStore.setState({ user: USER, accessToken: "t", bootstrapped: true });
  proxy.mockReset();
  proxy.mockImplementation(async (request) => {
    if (request.type === "get_context") {
      if (request.contextId === CONVERSATION.context_id) return CONVERSATION;
      throw new Error("not found");
    }
    if (request.type === "generate_access_token") return { token: "ws-token" };
    if (request.type === "get_context_history") return { contexts: [] };
    throw new Error(`unexpected proxy request ${request.type}`);
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  useAuthStore.setState({ user: null, accessToken: null });
});

/** Opens the panel on the stored conversation, as picking it from the history does. */
async function openConversation() {
  await act(async () => {
    stores.panel.getState().setOpen(true);
  });
  // The panel opened on a new chat; the user's conversation replaces it.
  await act(async () => {
    stores.currentContext.setState({ contextId: CONVERSATION.context_id, isDraft: false, status: "connected" });
  });
}

describe("Aj across a trip to a provider's sign-in", () => {
  it("comes back open, on the same conversation, with its messages", async () => {
    const before = loadDashboard();
    await openConversation();
    leaveForProvider(before);
    proxy.mockClear();
    FakeWebSocket.instances = [];

    // The provider returns the browser: a new page load, new chat state.
    loadDashboard();

    expect(await screen.findByText("The connect dialog is open with Gmail selected.")).toBeInTheDocument();
    expect(screen.getByText("Connect my Gmail please")).toBeInTheDocument();
    expect(stores.panel.getState().open).toBe(true);
    expect(stores.currentContext.getState().contextId).toBe("ctx_1");
    await waitFor(() => expect(stores.currentContext.getState().status).toBe("connected"));

    // The conversation was loaded and joined again; no new one was started.
    expect(requestsOf("get_context")).toEqual([{ type: "get_context", contextId: "ctx_1" }]);
    expect(requestsOf("create_context")).toEqual([]);
    expect(FakeWebSocket.instances.map((ws) => ws.connectedTo)).toEqual(["ctx_1"]);
    expect(stores.currentContext.getState().isDraft).toBe(false);
  });

  it("is put back once: the page load after that starts as any other", async () => {
    const before = loadDashboard();
    await openConversation();
    leaveForProvider(before);

    const returned = loadDashboard();
    await screen.findByText("The connect dialog is open with Gmail selected.");
    expect(sessionStorage.getItem(AJ_RESUME_STORAGE_KEY)).toBeNull();
    returned.unmount();
    proxy.mockClear();

    // A plain reload, with no trip to a provider before it.
    loadDashboard();
    await act(async () => {});
    expect(stores.panel.getState().open).toBe(false);
    expect(stores.currentContext.getState().contextId).toBeNull();
    expect(requestsOf("get_context")).toEqual([]);
  });

  it("keeps a conversation whose panel was closed: still closed, and still there when Aj is opened", async () => {
    const before = loadDashboard();
    await openConversation();
    await act(async () => {
      stores.panel.getState().setOpen(false);
    });
    leaveForProvider(before);

    loadDashboard();
    await waitFor(() => expect(stores.currentContext.getState().status).toBe("connected"));
    expect(stores.panel.getState().open).toBe(false);
    expect(screen.queryByText("Connect my Gmail please")).not.toBeInTheDocument();

    await act(async () => {
      stores.panel.getState().setOpen(true);
    });
    expect(await screen.findByText("Connect my Gmail please")).toBeInTheDocument();
    expect(stores.currentContext.getState().contextId).toBe("ctx_1");
    expect(requestsOf("create_context")).toEqual([]);
  });

  it("reopens a panel that was open on a new chat, as a new chat", async () => {
    const before = loadDashboard();
    await act(async () => {
      stores.panel.getState().setOpen(true);
    });
    expect(stores.currentContext.getState().isDraft).toBe(true);
    leaveForProvider(before);
    proxy.mockClear();

    loadDashboard();
    await waitFor(() => expect(stores.panel.getState().open).toBe(true));
    await waitFor(() => expect(stores.currentContext.getState().isDraft).toBe(true));
    expect(requestsOf("get_context")).toEqual([]);
  });

  it("stays closed and empty when Aj was not in use before the trip", async () => {
    const before = loadDashboard();
    leaveForProvider(before);
    expect(sessionStorage.getItem(AJ_RESUME_STORAGE_KEY)).toBeNull();

    loadDashboard();
    await act(async () => {});
    expect(stores.panel.getState().open).toBe(false);
    expect(stores.currentContext.getState().contextId).toBeNull();
    expect(proxy).not.toHaveBeenCalled();
  });

  it("opens on a new chat, not a loading one, when the conversation is gone on return", async () => {
    const before = loadDashboard();
    await openConversation();
    leaveForProvider(before);
    proxy.mockImplementation(async (request) => {
      if (request.type === "get_context") throw new Error("not found");
      if (request.type === "generate_access_token") return { token: "ws-token" };
      return { contexts: [] };
    });
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});

    loadDashboard();

    await waitFor(() => expect(stores.currentContext.getState().isDraft).toBe(true));
    expect(stores.panel.getState().open).toBe(true);
    expect(stores.currentContext.getState().contextId).toBeNull();
    expect(stores.currentContext.getState().status).toBe("draft");
    expect(FakeWebSocket.instances).toEqual([]);
    logged.mockRestore();
  });

  it("gives another user who signs in in the same tab a fresh Aj", async () => {
    const before = loadDashboard();
    await openConversation();
    leaveForProvider(before);
    proxy.mockClear();

    useAuthStore.setState({ user: { ...USER, id: "u2", email: "other@example.com" } });
    loadDashboard();
    await act(async () => {});

    expect(stores.panel.getState().open).toBe(false);
    expect(stores.currentContext.getState().contextId).toBeNull();
    expect(requestsOf("get_context")).toEqual([]);
    expect(sessionStorage.getItem(AJ_RESUME_STORAGE_KEY)).toBeNull();
  });

  it("drops what it remembered when the Back button restores the page as it was left", async () => {
    const page = loadDashboard();
    await openConversation();
    rememberAjConversation();
    expect(sessionStorage.getItem(AJ_RESUME_STORAGE_KEY)).not.toBeNull();

    // Restored from the back/forward cache: no page load, the chat is intact.
    const shown = new Event("pageshow") as PageTransitionEvent;
    Object.defineProperty(shown, "persisted", { value: true });
    act(() => {
      window.dispatchEvent(shown);
    });

    expect(sessionStorage.getItem(AJ_RESUME_STORAGE_KEY)).toBeNull();
    expect(stores.currentContext.getState().contextId).toBe("ctx_1");
    page.unmount();
  });
});
