import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";

// ---------------------------------------------------------------------------
// Mocks
// ---------------------------------------------------------------------------

type Status =
  | "idle"
  | "draft"
  | "connecting"
  | "connected"
  | "streaming"
  | "awaiting_tool_responses"
  | "in_call"
  | "error"
  | "disconnected";

type CallStatus = "idle" | "connecting" | "active" | "ending";

// `vi.mock` factories are hoisted above imports, so everything they close
// over has to be hoisted too.
const { router, nav, toast, sdk, agents, org, auth, contextsGet } = vi.hoisted(() => {
  const router = { push: vi.fn(), replace: vi.fn() };
  const nav = { pathname: "/app/chat", search: "" };
  const toast = { error: vi.fn(), success: vi.fn() };
  // Controllable SDK state. Tests mutate `sdk` then `rerender()`.
  const sdk = {
    status: "idle" as Status,
    liveContextId: null as string | null,
    messages: [] as unknown[],
    agent: null as { agent_id: string; agent_name: string } | null,
    history: [] as unknown[],
    usage: null as { contextPercentage: number | null; totalCost: number | null; lastInvocationCost: number | null } | null,
    send: vi.fn(async () => {}),
    cancel: vi.fn(async () => ({ success: true, cancelled: true })),
    switchTo: vi.fn(async () => {}),
    createNew: vi.fn(async () => {}),
    clearCurrent: vi.fn(),
    deleteContext: vi.fn(async () => {}),
    load: vi.fn(async () => [] as unknown[]),
    ensureLoaded: vi.fn(async () => [] as unknown[]),
    // `useVoiceCall()`. Tests set `callStatus` / `callAvailable` / `muted`,
    // and `callEnabled` / `callSupported` for a page or browser without calls.
    // A draft whose status is not `draft` (see the StrictMode test).
    isDraft: false,
    callStatus: "idle" as CallStatus,
    callEnabled: true,
    callSupported: true,
    callAvailable: true,
    muted: false,
    startCall: vi.fn(async () => {}),
    endCall: vi.fn(async () => {}),
    toggleMute: vi.fn(),
    // What the page handed to `AjentifyProvider`.
    providerConfig: null as Record<string, unknown> | null,
  };
  const agents = [
    { agent_id: "ag1", agent_name: "Concierge", model_id: "gpt" },
    { agent_id: "ag2", agent_name: "Voice bot", model_id: "rt" },
  ];
  // Org / auth stores + the access-gate fetch (`GET /context/{id}`).
  const org = {
    activeOrgId: "org1" as string | null,
    organizations: [
      { id: "org1", name: "Org One" },
      { id: "org2", name: "Org Two" },
    ],
    setActiveOrg: vi.fn(),
  };
  const auth = { user: { email: "me@example.com" }, logout: vi.fn() };
  const contextsGet = vi.fn(async (id: string) => ({ context_id: id, org_id: "org1" }));
  return { router, nav, toast, sdk, agents, org, auth, contextsGet };
});

vi.mock("next/navigation", () => ({
  useRouter: () => router,
  usePathname: () => nav.pathname,
  useSearchParams: () => new URLSearchParams(nav.search),
}));

vi.mock("sonner", () => ({ toast }));

vi.mock("@ajentify/chat", () => ({
  AjentifyProvider: ({ children, config }: { children: ReactNode; config: Record<string, unknown> }) => {
    sdk.providerConfig = config;
    return children;
  },
  useVoiceCall: () => ({
    enabled: sdk.callEnabled,
    supported: sdk.callSupported,
    available: sdk.callEnabled && sdk.callSupported && sdk.callAvailable,
    status: sdk.callStatus,
    isMuted: sdk.muted,
    error: null,
    start: sdk.startCall,
    end: sdk.endCall,
    toggleMute: sdk.toggleMute,
  }),
  useChat: () => ({
    messages: sdk.messages,
    pendingResponse: null,
    status: sdk.status,
    agent: sdk.agent,
    hasContext: !!sdk.liveContextId || sdk.status === "draft" || sdk.isDraft,
    error: null,
    isDraft: sdk.status === "draft" || sdk.isDraft,
    // Mirrors the real SDK (`creating || isDraft`) — a draft counts as "preparing".
    isPreparingNewChat: sdk.status === "draft" || sdk.isDraft,
    isWaitingForResponse: false,
    subagentRuns: {},
    usage: sdk.usage,
    canCancel: sdk.status === "streaming",
    isCancelling: false,
    send: sdk.send,
    cancel: sdk.cancel,
    clearError: vi.fn(),
    disconnect: vi.fn(),
  }),
  useContextHistory: () => ({
    history: sdk.history,
    loading: false,
    error: null,
    loaded: true,
    currentContextId: sdk.liveContextId,
    load: sdk.load,
    ensureLoaded: sdk.ensureLoaded,
    invalidate: vi.fn(),
    switchTo: sdk.switchTo,
    createNew: sdk.createNew,
    clearCurrent: sdk.clearCurrent,
    deleteContext: sdk.deleteContext,
  }),
  useCurrentContext: (sel: (s: { contextId: string | null }) => unknown) =>
    sel({ contextId: sdk.liveContextId }),
  isSubagentToolCall: () => false,
  deriveSubagentCard: () => null,
  linkedSubagentReplyIds: () => new Set(),
  CANCELLED_TOOL_OUTPUT: "cancelled by user",
}));
vi.mock("@ajentify/chat/ui", () => ({ SubagentCard: () => null }));

vi.mock("@/lib/stores/agents-store", () => ({
  useAgentsStore: (sel: (s: unknown) => unknown) =>
    sel({ data: agents, loaded: true, loading: false, ensureLoaded: vi.fn() }),
}));
vi.mock("@/lib/stores/models-store", () => ({
  useModelsStore: (sel: (s: unknown) => unknown) =>
    sel({ data: [{ model: "gpt" }, { model: "rt", is_realtime: true }] }),
}));
vi.mock("@/lib/stores/org-store", () => ({
  useOrgStore: Object.assign(
    (sel: (s: unknown) => unknown) => sel(org),
    { getState: () => org }
  ),
}));
vi.mock("@/lib/stores/auth-store", () => ({
  useAuthStore: (sel: (s: unknown) => unknown) => sel(auth),
}));
vi.mock("@/lib/api/client", () => ({ api: { get: vi.fn() } }));
vi.mock("@/lib/api/contexts", () => ({
  contextsApi: { get: contextsGet, create: vi.fn(), delete: vi.fn() },
}));
vi.mock("@/lib/api/api-keys", () => ({ apiKeysApi: { generate: vi.fn() } }));

import { ChatPage } from "../chat-page";
import { api } from "@/lib/api/client";
import { ApiError } from "@/lib/api/errors";
import { lastAgentStorageKey } from "@/lib/chat-page/helpers";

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
  router.push.mockReset();
  router.replace.mockReset();
  toast.error.mockReset();
  sdk.status = "idle";
  sdk.liveContextId = null;
  sdk.messages = [];
  sdk.agent = null;
  sdk.history = [];
  sdk.usage = null;
  sdk.isDraft = false;
  sdk.callStatus = "idle";
  sdk.callEnabled = true;
  sdk.callSupported = true;
  sdk.callAvailable = true;
  sdk.muted = false;
  sdk.providerConfig = null;
  for (const k of [
    "send",
    "switchTo",
    "createNew",
    "clearCurrent",
    "load",
    "ensureLoaded",
    "startCall",
    "endCall",
    "toggleMute",
  ] as const) {
    sdk[k].mockClear();
  }
  sdk.switchTo.mockImplementation(async () => {});
  nav.pathname = "/app/chat";
  nav.search = "";
  org.activeOrgId = "org1";
  org.setActiveOrg.mockReset();
  auth.logout.mockReset();
  contextsGet.mockReset();
  contextsGet.mockImplementation(async (id: string) => ({ context_id: id, org_id: "org1" }));
  window.localStorage.clear();
});

/** Render a `/app/chat/<id>` route and let the access gate's GET resolve. */
async function renderExisting(id: string) {
  nav.pathname = `/app/chat/${id}`;
  const utils = render(<ChatPage contextId={id} />);
  await act(async () => {});
  return utils;
}

// ---------------------------------------------------------------------------

describe("ChatPage — new chat (/app/chat)", () => {
  it("starts a draft, shows the hero and lists every agent, whatever its model", async () => {
    render(<ChatPage />);
    expect(sdk.clearCurrent).toHaveBeenCalled();
    expect(sdk.createNew).toHaveBeenCalledTimes(1);
    expect(sdk.ensureLoaded).toHaveBeenCalled();
    expect(screen.getByText("What can I help with?")).toBeInTheDocument();
    // The first agent is preselected.
    const picker = screen.getByRole("combobox", { name: "Agent" });
    expect(picker).toHaveTextContent("Concierge");
    expect(sdk.switchTo).not.toHaveBeenCalled();

    // "Voice bot" still has a voice row in `model_id` (an agent saved before
    // `voice_model_id` existed). It can chat like any other: text runs on the
    // platform's default model.
    fireEvent.click(picker);
    await screen.findByRole("option", { name: "Concierge" });
    expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual([
      "Concierge",
      "Voice bot",
    ]);
  });

  it("starts a chat with an agent whose model_id is a voice row", async () => {
    sdk.status = "draft";
    render(<ChatPage />);
    const picker = screen.getByRole("combobox", { name: "Agent" });
    fireEvent.click(picker);
    // base-ui only commits a click on the highlighted option; hover first.
    const option = await screen.findByRole("option", { name: "Voice bot" });
    fireEvent.mouseMove(option);
    fireEvent.click(option);
    await waitFor(() => expect(picker).toHaveTextContent("Voice bot"));

    const box = screen.getByRole("textbox", { name: "Message" });
    expect(box).not.toBeDisabled();
    expect(box).toHaveAttribute("placeholder", "Message Voice bot…");
    // Remembered for the next visit, like any other pick.
    expect(window.localStorage.getItem(lastAgentStorageKey("org1"))).toBe("ag2");
  });

  it("keeps the history of every agent, the ones on a voice row included", async () => {
    sdk.history = [
      { context_id: "h1", agent: { agent_id: "ag1", agent_name: "Concierge" }, last_message: "Text chat", updated_at: 2 },
      { context_id: "h2", agent: { agent_id: "ag2", agent_name: "Voice bot" }, last_message: "Voice chat", updated_at: 1 },
      // An agent of another organization is still narrowed out.
      { context_id: "h3", agent: { agent_id: "ag_other_org", agent_name: "Elsewhere" }, last_message: "Other org", updated_at: 1 },
    ];
    render(<ChatPage />);
    // The rail is rendered twice (desktop column + mobile drawer); count in the column.
    await waitFor(() => expect(screen.getAllByText("Text chat").length).toBeGreaterThan(0));
    expect(screen.getAllByText("Voice chat").length).toBeGreaterThan(0);
    expect(screen.queryByText("Other org")).not.toBeInTheDocument();
  });

  it("lets the user send the first message while in draft (the send materialises the context)", async () => {
    sdk.status = "draft";
    render(<ChatPage />);
    const box = screen.getByRole("textbox", { name: "Message" });
    expect(box).not.toBeDisabled();
    fireEvent.change(box, { target: { value: "hello" } });
    const sendBtn = screen.getByRole("button", { name: "Send message" });
    expect(sendBtn).not.toBeDisabled();
    fireEvent.click(sendBtn);
    expect(sdk.send).toHaveBeenCalledWith("hello");
  });

  it("moves the URL to /app/chat/<id> once the draft materialises, without remounting", () => {
    sdk.status = "draft";
    const { rerender } = render(<ChatPage />);
    expect(router.replace).not.toHaveBeenCalled();

    // First send → SDK binds the new context id.
    sdk.liveContextId = "new1";
    sdk.status = "streaming";
    rerender(<ChatPage />);
    expect(router.replace).toHaveBeenCalledWith("/app/chat/new1");
    expect(sdk.load).toHaveBeenCalled(); // rail refresh

    // URL catches up — must NOT re-switch to the context we're already on.
    nav.pathname = "/app/chat/new1";
    rerender(<ChatPage contextId="new1" />);
    expect(sdk.switchTo).not.toHaveBeenCalled();
    expect(sdk.createNew).toHaveBeenCalledTimes(1);
  });
});

describe("ChatPage — conversation titles in the rail", () => {
  it("shows a conversation's title in its row, and the last message where there is none", async () => {
    sdk.history = [
      {
        context_id: "h1",
        agent: { agent_id: "ag1", agent_name: "Concierge" },
        title: "Booking a table for six",
        summary: "Asked for Tuesday at 7pm.",
        last_message: "See you on Tuesday.",
        updated_at: 3,
      },
      { context_id: "h2", agent: { agent_id: "ag2", agent_name: "Voice bot" }, title: null, last_message: "Untitled chat", updated_at: 2 },
      { context_id: "h3", agent: { agent_id: "ag1", agent_name: "Concierge" }, last_message: "", updated_at: 1 },
    ];
    render(<ChatPage />);

    // The rail is rendered twice (desktop column + mobile drawer); look in the column.
    await waitFor(() => expect(screen.getAllByText("Booking a table for six").length).toBeGreaterThan(0));
    expect(screen.getAllByText("Booking a table for six")[0]).toHaveAttribute(
      "title",
      "Asked for Tuesday at 7pm."
    );
    expect(screen.queryByText("See you on Tuesday.")).not.toBeInTheDocument();
    expect(screen.getAllByText("Untitled chat")[0]).not.toHaveAttribute("title");
    expect(screen.getAllByText("New conversation").length).toBeGreaterThan(0);

    // A titled row opens its conversation like any other.
    fireEvent.click(screen.getAllByText("Booking a table for six")[0]);
    expect(router.push).toHaveBeenCalledWith("/app/chat/h1");
  });

  it("hands the SDK the rows of GET /context-history as the API sent them, title and summary included", async () => {
    const rows = [
      {
        context_id: "h1",
        agent: { agent_id: "ag1", agent_name: "Concierge" },
        title: "Booking a table for six",
        summary: "Asked for Tuesday at 7pm.",
        last_message: "See you on Tuesday.",
        created_at: 1,
        updated_at: 3,
      },
      // What the API on staging sends today: neither field.
      { context_id: "h2", agent: { agent_id: "ag1", agent_name: "Concierge" }, last_message: "Old chat", created_at: 1, updated_at: 2 },
    ];
    vi.mocked(api.get).mockReset();
    vi.mocked(api.get).mockResolvedValue({ contexts: rows });
    render(<ChatPage />);

    const proxy = sdk.providerConfig!.onAjentifyProxyRequest as (r: { type: string }) => Promise<unknown>;
    await expect(proxy({ type: "get_context_history" })).resolves.toEqual(rows);
    expect(api.get).toHaveBeenCalledWith("/context-history");
  });
});

describe("ChatPage — existing conversation (/app/chat/[id])", () => {
  it("gates on GET /context first, then switches exactly once and shows a skeleton while connecting", async () => {
    nav.pathname = "/app/chat/ctx1";
    type Ctx = { context_id: string; org_id: string };
    let resolveGet!: (v: Ctx) => void;
    contextsGet.mockImplementation(() => new Promise<Ctx>((r) => (resolveGet = r)));
    const { rerender } = render(<ChatPage contextId="ctx1" />);
    // Gate pending: no SDK connect yet, skeleton shown.
    expect(contextsGet).toHaveBeenCalledWith("ctx1", true);
    expect(sdk.switchTo).not.toHaveBeenCalled();
    expect(screen.queryByRole("textbox", { name: "Message" })).toBeNull();

    await act(async () => {
      resolveGet({ context_id: "ctx1", org_id: "org1" });
    });
    expect(sdk.switchTo).toHaveBeenCalledTimes(1);
    expect(sdk.switchTo).toHaveBeenCalledWith("ctx1");
    expect(sdk.createNew).not.toHaveBeenCalled();
    expect(screen.queryByText("What can I help with?")).toBeNull();

    sdk.liveContextId = "ctx1";
    sdk.status = "connecting";
    rerender(<ChatPage contextId="ctx1" />);
    expect(sdk.switchTo).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("textbox", { name: "Message" })).toBeNull();

    sdk.status = "connected";
    sdk.agent = { agent_id: "ag1", agent_name: "Concierge" };
    rerender(<ChatPage contextId="ctx1" />);
    expect(screen.getByRole("textbox", { name: "Message" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Concierge");
  });

  it("shows 'Conversation not found' when the context 404s (never connects)", async () => {
    contextsGet.mockImplementation(async () => {
      throw new ApiError(404, { error: "not found" });
    });
    await renderExisting("missing");
    expect(await screen.findByText("Conversation not found")).toBeInTheDocument();
    expect(sdk.switchTo).not.toHaveBeenCalled();
    // The empty state's own CTA, in addition to the rail's "New chat".
    expect(screen.getAllByRole("button", { name: /New chat/ }).length).toBeGreaterThanOrEqual(2);
    expect(screen.queryByRole("textbox", { name: "Message" })).toBeNull();
  });

  it("403 → names the signed-in account and offers to sign in with another, preserving the deep link", async () => {
    contextsGet.mockImplementation(async () => {
      throw new ApiError(403, { error: "Context does not belong to user" });
    });
    nav.search = "add_message=Mexican";
    await renderExisting("theirs");
    expect(
      await screen.findByText("This conversation isn't available to this account")
    ).toBeInTheDocument();
    expect(screen.getByText(/signed in as me@example\.com/)).toBeInTheDocument();
    expect(sdk.switchTo).not.toHaveBeenCalled();
    expect(sdk.send).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: /Sign in with a different account/ }));
    expect(auth.logout).toHaveBeenCalledTimes(1);
    expect(router.replace).toHaveBeenCalledWith(
      `/login?next=${encodeURIComponent("/app/chat/theirs?add_message=Mexican")}`
    );
  });

  it("switches the active org to the context's org before connecting", async () => {
    contextsGet.mockImplementation(async (id: string) => ({ context_id: id, org_id: "org2" }));
    await renderExisting("other-org");
    expect(org.setActiveOrg).toHaveBeenCalledWith("org2");
    // The page remounts under the new org (keyed in ChatLayout); nothing connects before that.
    expect(sdk.switchTo).not.toHaveBeenCalled();
  });

  it("does not switch org when the user isn't a member of the context's org", async () => {
    contextsGet.mockImplementation(async (id: string) => ({ context_id: id, org_id: "org-foreign" }));
    await renderExisting("public-ctx");
    expect(org.setActiveOrg).not.toHaveBeenCalled();
    expect(sdk.switchTo).toHaveBeenCalledWith("public-ctx");
  });

  it("skips the gate for a context the store already holds (draft just materialised)", async () => {
    sdk.liveContextId = "ctx1";
    sdk.status = "connected";
    await renderExisting("ctx1");
    expect(contextsGet).not.toHaveBeenCalled();
    expect(sdk.switchTo).not.toHaveBeenCalled();
  });

  it("starts a fresh draft when navigating back to /app/chat", () => {
    nav.pathname = "/app/chat/ctx1";
    sdk.liveContextId = "ctx1";
    sdk.status = "connected";
    const { rerender } = render(<ChatPage contextId="ctx1" />);
    expect(sdk.createNew).not.toHaveBeenCalled();

    nav.pathname = "/app/chat";
    rerender(<ChatPage />);
    expect(sdk.clearCurrent).toHaveBeenCalled();
    expect(sdk.createNew).toHaveBeenCalledTimes(1);
    // Must not bounce the user back to the old conversation.
    expect(router.replace).not.toHaveBeenCalled();
  });
});

describe("ChatPage — context usage in the header", () => {
  it("shows nothing until the SDK has usage", async () => {
    sdk.status = "connected";
    sdk.liveContextId = "c1";
    await renderExisting("c1");
    expect(screen.queryByRole("meter")).not.toBeInTheDocument();
  });

  it("shows how full the context is and what the conversation has cost", async () => {
    sdk.status = "connected";
    sdk.liveContextId = "c1";
    sdk.usage = { contextPercentage: 42.4, totalCost: 0.1284, lastInvocationCost: 0.01 };
    const { rerender } = await renderExisting("c1");
    const meter = screen.getByRole("meter", { name: "Context window used" });
    expect(meter).toHaveAttribute("aria-valuetext", "42%");
    expect(screen.getByText("Context 42%")).toBeInTheDocument();
    expect(screen.getByText("$0.13")).toBeInTheDocument();

    // The next turn's on_context_usage frame moves both.
    sdk.usage = { contextPercentage: 96, totalCost: 0.5, lastInvocationCost: 0.37 };
    rerender(<ChatPage contextId="c1" />);
    expect(screen.getByText("Context 96%")).toBeInTheDocument();
    expect(screen.getByText("$0.50")).toBeInTheDocument();
  });

  it("shows the meter alone when no cost has been recorded", async () => {
    sdk.status = "connected";
    sdk.liveContextId = "c1";
    sdk.usage = { contextPercentage: 3, totalCost: null, lastInvocationCost: null };
    await renderExisting("c1");
    expect(screen.getByText("Context 3%")).toBeInTheDocument();
    expect(screen.queryByText(/^\$/)).not.toBeInTheDocument();
  });
});

describe("ChatPage — ?add_message deep link", () => {
  it("sends once after the context is connected, then strips the param", async () => {
    nav.search = "add_message=a%29%20Mexican";
    const { rerender } = await renderExisting("ctx1");
    // Gate passed, still connecting: nothing sent yet.
    expect(sdk.switchTo).toHaveBeenCalledWith("ctx1");
    expect(sdk.send).not.toHaveBeenCalled();

    sdk.liveContextId = "ctx1";
    sdk.status = "connected";
    await act(async () => {
      rerender(<ChatPage contextId="ctx1" />);
    });
    expect(sdk.send).toHaveBeenCalledTimes(1);
    expect(sdk.send).toHaveBeenCalledWith("a) Mexican");
    expect(router.replace).toHaveBeenCalledWith("/app/chat/ctx1");

    // Re-renders (status churn, StrictMode-style) never resend.
    sdk.status = "streaming";
    rerender(<ChatPage contextId="ctx1" />);
    sdk.status = "connected";
    rerender(<ChatPage contextId="ctx1" />);
    expect(sdk.send).toHaveBeenCalledTimes(1);
  });

  it("waits for switchTo to fully resolve (message hydration) before sending — not just status=connected", async () => {
    nav.search = "add_message=Mediterranean";
    let resolveSwitch!: () => void;
    sdk.switchTo.mockImplementation(
      () =>
        new Promise<void>((r) => {
          resolveSwitch = r;
        })
    );
    const { rerender } = await renderExisting("ctx1");
    expect(sdk.switchTo).toHaveBeenCalledWith("ctx1");

    // The SDK reports `connected` before it hydrates the server messages;
    // sending here would get wiped by the hydration.
    sdk.liveContextId = "ctx1";
    sdk.status = "connected";
    await act(async () => {
      rerender(<ChatPage contextId="ctx1" />);
    });
    expect(sdk.send).not.toHaveBeenCalled();

    await act(async () => {
      resolveSwitch();
    });
    expect(sdk.send).toHaveBeenCalledTimes(1);
    expect(sdk.send).toHaveBeenCalledWith("Mediterranean");
    expect(router.replace).toHaveBeenCalledWith("/app/chat/ctx1");
  });

  it("does not send a wrong context's message (URL and live id must match)", async () => {
    nav.search = "add_message=hi";
    sdk.liveContextId = "ctx1"; // stale live context from before navigation
    sdk.status = "connected";
    await renderExisting("ctx2");
    expect(sdk.send).not.toHaveBeenCalled();
    expect(sdk.switchTo).toHaveBeenCalledWith("ctx2");
  });

  it("ignores over-long payloads with a toast and still strips the param", async () => {
    nav.pathname = "/app/chat/ctx1";
    nav.search = `add_message=${"x".repeat(2001)}`;
    sdk.liveContextId = "ctx1";
    sdk.status = "connected";
    render(<ChatPage contextId="ctx1" />);
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(sdk.send).not.toHaveBeenCalled();
    expect(router.replace).toHaveBeenCalledWith("/app/chat/ctx1");
  });
});

// ---------------------------------------------------------------------------
// Voice calls. The SDK is the mock above: these pin what the page does with
// `useVoiceCall()` and the chat status `in_call`. The same flows run against
// the real SDK in `chat-page-voice.test.tsx`.
// ---------------------------------------------------------------------------

/** An existing conversation that is open, loaded and idle. */
async function renderConnected(id: string, search = "") {
  nav.search = search;
  sdk.liveContextId = id;
  sdk.status = "connected";
  sdk.agent = { agent_id: "ag1", agent_name: "Concierge" };
  return renderExisting(id);
}

/** Put the mocked SDK in a call (`connecting` or `active`) on the live conversation. */
function inCall(callStatus: CallStatus = "active") {
  sdk.status = "in_call";
  sdk.callStatus = callStatus;
  sdk.callAvailable = false;
}

describe("ChatPage — voice: provider config", () => {
  it("turns voice on and leaves the voice URL to the SDK (derived from websocketUrl)", () => {
    render(<ChatPage />);
    expect(sdk.providerConfig).toMatchObject({ voice: { enabled: true } });
    expect(sdk.providerConfig!.voice).not.toHaveProperty("url");
  });
});

describe("ChatPage — a new chat whose status says disconnected (React StrictMode)", () => {
  it("still shows as a new chat, and can be typed in and called from", () => {
    // What the SDK reports under `next dev`: a draft, but `disconnected`.
    sdk.status = "disconnected";
    sdk.isDraft = true;
    render(<ChatPage />);

    expect(screen.getByRole("img", { name: "New chat" })).toBeInTheDocument();
    expect(screen.queryByRole("img", { name: "Disconnected" })).toBeNull();
    expect(screen.getByText("What can I help with?")).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Message" })).not.toBeDisabled();
    expect(screen.getByRole("button", { name: "Start voice call" })).toBeEnabled();
  });

  it("a conversation that lost its socket still says Disconnected", async () => {
    const { rerender } = await renderConnected("ctx1");
    sdk.status = "disconnected";
    rerender(<ChatPage contextId="ctx1" />);
    expect(screen.getByRole("img", { name: "Disconnected" })).toBeInTheDocument();
  });
});

describe("ChatPage — voice: the call button", () => {
  it("offers a call on a new chat and starts it from the hero", () => {
    sdk.status = "draft";
    render(<ChatPage />);
    expect(screen.getByText("What can I help with?")).toBeInTheDocument();

    const call = screen.getByRole("button", { name: "Start voice call" });
    expect(call).toBeEnabled();
    fireEvent.click(call);
    expect(sdk.startCall).toHaveBeenCalledTimes(1);
    // Nothing is sent as text.
    expect(sdk.send).not.toHaveBeenCalled();
  });

  it("offers a call on an open conversation", async () => {
    await renderConnected("ctx1");
    const call = screen.getByRole("button", { name: "Start voice call" });
    expect(call).toBeEnabled();
    fireEvent.click(call);
    expect(sdk.startCall).toHaveBeenCalledTimes(1);
  });

  it("disables the call button when the SDK says no call can start (agent answering, no WebRTC)", async () => {
    sdk.callAvailable = false;
    const { rerender } = await renderConnected("ctx1");
    expect(screen.getByRole("button", { name: "Start voice call" })).toBeDisabled();

    // E.g. while the agent is answering a text message.
    sdk.status = "streaming";
    rerender(<ChatPage contextId="ctx1" />);
    expect(screen.getByRole("button", { name: "Start voice call" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Stop generating" })).toBeInTheDocument();
  });

  it("disables the call button while the conversation is still opening", async () => {
    sdk.callAvailable = true;
    sdk.liveContextId = "ctx1";
    sdk.status = "connecting";
    sdk.messages = [{ kind: "text", localId: "m1", sender: "human", content: "hi" }];
    await renderExisting("ctx1");
    expect(screen.getByRole("button", { name: "Start voice call" })).toBeDisabled();
  });
});

describe("ChatPage — voice: the chat status in_call", () => {
  it("on a call: shows the state, mute and hang-up, keeps the text box, and has no stop button", async () => {
    const { rerender } = await renderConnected("ctx1");
    sdk.messages = [
      { kind: "text", localId: "m1", sender: "human", content: "Where is my parcel?" },
      { kind: "text", localId: "m2", sender: "ai", content: "It arrives on Friday." },
    ];
    inCall("active");
    rerender(<ChatPage contextId="ctx1" />);

    // The transcript is the conversation, not a skeleton or the hero.
    expect(screen.getByText("Where is my parcel?")).toBeInTheDocument();
    expect(screen.getByText("It arrives on Friday.")).toBeInTheDocument();
    expect(screen.queryByText("What can I help with?")).toBeNull();

    const callBar = screen.getByRole("group", { name: "Voice call" });
    expect(callBar).toHaveTextContent("On call");
    expect(screen.getByRole("button", { name: "Mute microphone" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "End voice call" })).toBeEnabled();
    expect(screen.queryByRole("button", { name: "Start voice call" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Stop generating" })).toBeNull();
    expect(screen.getByRole("img", { name: "On call" })).toBeInTheDocument();
    // No "thinking" dots: the agent answers aloud.
    expect(screen.queryByLabelText("Thinking")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Mute microphone" }));
    expect(sdk.toggleMute).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "End voice call" }));
    expect(sdk.endCall).toHaveBeenCalledTimes(1);
  });

  it("on a call: what is typed is sent (to the agent on the call)", async () => {
    const { rerender } = await renderConnected("ctx1");
    inCall("active");
    rerender(<ChatPage contextId="ctx1" />);

    const box = screen.getByRole("textbox", { name: "Message" });
    expect(box).not.toBeDisabled();
    fireEvent.change(box, { target: { value: "My order number is 42" } });
    const send = screen.getByRole("button", { name: "Send message" });
    expect(send).toBeEnabled();
    fireEvent.click(send);
    expect(sdk.send).toHaveBeenCalledWith("My order number is 42");
    expect(box).toHaveValue("");
  });

  it("while the call connects: says so, holds the send and keeps what was typed", async () => {
    const { rerender } = await renderConnected("ctx1");
    inCall("connecting");
    rerender(<ChatPage contextId="ctx1" />);

    expect(screen.getByRole("group", { name: "Voice call" })).toHaveTextContent("Connecting…");
    expect(screen.getByRole("img", { name: "Connecting" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Mute microphone" })).toBeDisabled();
    // Hanging up is possible already.
    expect(screen.getByRole("button", { name: "End voice call" })).toBeEnabled();

    const box = screen.getByRole("textbox", { name: "Message" });
    expect(box).not.toBeDisabled();
    fireEvent.change(box, { target: { value: "hello" } });
    expect(screen.getByRole("button", { name: "Send message" })).toBeDisabled();
    fireEvent.keyDown(box, { key: "Enter" });
    expect(sdk.send).not.toHaveBeenCalled();
    expect(box).toHaveValue("hello");

    // The call is up: the same text can go now.
    inCall("active");
    rerender(<ChatPage contextId="ctx1" />);
    fireEvent.click(screen.getByRole("button", { name: "Send message" }));
    expect(sdk.send).toHaveBeenCalledWith("hello");
  });

  it("while the call ends: says so and keeps the composer up while the chat reconnects", async () => {
    const { rerender } = await renderConnected("ctx1");
    // Hanging up: the SDK reconnects the text socket (`connecting`) with the
    // call store still `ending`. A conversation with no messages would show
    // the opening skeleton here without the call check.
    sdk.status = "connecting";
    sdk.callStatus = "ending";
    sdk.callAvailable = false;
    rerender(<ChatPage contextId="ctx1" />);

    expect(screen.getByRole("group", { name: "Voice call" })).toHaveTextContent("Ending call…");
    expect(screen.getByRole("button", { name: "End voice call" })).toBeDisabled();
    expect(screen.getByRole("textbox", { name: "Message" })).toBeInTheDocument();
  });

  it("a call on a conversation with nothing in it yet shows the composer and a hint, not a skeleton", async () => {
    const { rerender } = await renderConnected("ctx1");
    inCall("connecting");
    rerender(<ChatPage contextId="ctx1" />);
    expect(screen.getByText("Starting the call…")).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Message" })).toBeInTheDocument();

    inCall("active");
    rerender(<ChatPage contextId="ctx1" />);
    expect(screen.getByText("You are on a call. Speak, or type below.")).toBeInTheDocument();

    // The first transcript replaces the hint.
    sdk.messages = [{ kind: "text", localId: "m1", sender: "ai", content: "Hello!" }];
    rerender(<ChatPage contextId="ctx1" />);
    expect(screen.queryByText("You are on a call. Speak, or type below.")).toBeNull();
    expect(screen.getByText("Hello!")).toBeInTheDocument();
  });

  it("a call started on a new chat: the hero carries the call, then the URL moves to the conversation without a switch", () => {
    sdk.status = "draft";
    const { rerender } = render(<ChatPage />);

    // start(): the SDK creates the conversation first, without a message.
    sdk.callStatus = "connecting";
    sdk.callAvailable = false;
    rerender(<ChatPage />);
    expect(screen.getByText("What can I help with?")).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "Voice call" })).toHaveTextContent("Connecting…");
    expect(router.replace).not.toHaveBeenCalled();

    sdk.liveContextId = "new1";
    sdk.status = "in_call";
    rerender(<ChatPage />);
    expect(router.replace).toHaveBeenCalledWith("/app/chat/new1");

    // The URL catches up: the conversation layout, the call still on screen.
    nav.pathname = "/app/chat/new1";
    sdk.callStatus = "active";
    rerender(<ChatPage contextId="new1" />);
    expect(screen.queryByText("What can I help with?")).toBeNull();
    expect(screen.getByRole("group", { name: "Voice call" })).toHaveTextContent("On call");
    expect(screen.getByRole("textbox", { name: "Message" })).toBeInTheDocument();
    expect(sdk.switchTo).not.toHaveBeenCalled();
    expect(sdk.endCall).not.toHaveBeenCalled();
    expect(sdk.createNew).toHaveBeenCalledTimes(1);
    // The SDK has no agent details during such a call: the picked agent names it.
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Concierge");
  });

  it("refreshes the history rail when a call ends", async () => {
    const { rerender } = await renderConnected("ctx1");
    inCall("active");
    rerender(<ChatPage contextId="ctx1" />);
    sdk.load.mockClear();

    sdk.status = "connecting";
    sdk.callStatus = "ending";
    rerender(<ChatPage contextId="ctx1" />);
    expect(sdk.load).not.toHaveBeenCalled();

    sdk.status = "connected";
    sdk.callStatus = "idle";
    sdk.callAvailable = true;
    rerender(<ChatPage contextId="ctx1" />);
    expect(sdk.load).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Start voice call" })).toBeEnabled();
  });

  it("keeps the history rail usable during a call", async () => {
    sdk.history = [
      { context_id: "ctx1", agent: { agent_id: "ag1", agent_name: "Concierge" }, last_message: "This one", updated_at: 2 },
      { context_id: "ctx2", agent: { agent_id: "ag1", agent_name: "Concierge" }, last_message: "Another one", updated_at: 1 },
    ];
    const { rerender } = await renderConnected("ctx1");
    inCall("active");
    rerender(<ChatPage contextId="ctx1" />);

    fireEvent.click(screen.getAllByText("Another one")[0]);
    expect(router.push).toHaveBeenCalledWith("/app/chat/ctx2");
  });
});

describe("ChatPage — voice: leaving the conversation ends the call", () => {
  it("switching to another conversation hangs up first, and opens the other one only after", async () => {
    const { rerender } = await renderConnected("ctx1");
    inCall("active");
    rerender(<ChatPage contextId="ctx1" />);
    expect(sdk.endCall).not.toHaveBeenCalled();

    // The rail (or Back, or a link) moves the URL to another conversation.
    nav.pathname = "/app/chat/ctx2";
    await act(async () => {
      rerender(<ChatPage contextId="ctx2" />);
    });
    expect(sdk.endCall).toHaveBeenCalledTimes(1);
    // The access gate has passed, but the call is not down yet: no switch,
    // and no controls of the old call under the new URL.
    expect(contextsGet).toHaveBeenCalledWith("ctx2", true);
    expect(sdk.switchTo).not.toHaveBeenCalled();

    sdk.status = "connecting";
    sdk.callStatus = "ending";
    await act(async () => {
      rerender(<ChatPage contextId="ctx2" />);
    });
    expect(sdk.switchTo).not.toHaveBeenCalled();
    expect(screen.queryByRole("textbox", { name: "Message" })).toBeNull();

    // Hung up, the left conversation is back in text mode: now switch.
    sdk.status = "connected";
    sdk.callStatus = "idle";
    await act(async () => {
      rerender(<ChatPage contextId="ctx2" />);
    });
    expect(sdk.switchTo).toHaveBeenCalledTimes(1);
    expect(sdk.switchTo).toHaveBeenCalledWith("ctx2");
    expect(sdk.endCall).toHaveBeenCalledTimes(1);
  });

  it("hangs up even when the other conversation is refused (the SDK never switches then)", async () => {
    const { rerender } = await renderConnected("ctx1");
    inCall("active");
    rerender(<ChatPage contextId="ctx1" />);

    contextsGet.mockImplementation(async () => {
      throw new ApiError(403, { error: "Context does not belong to user" });
    });
    nav.pathname = "/app/chat/theirs";
    await act(async () => {
      rerender(<ChatPage contextId="theirs" />);
    });

    expect(sdk.endCall).toHaveBeenCalledTimes(1);
    expect(
      await screen.findByText("This conversation isn't available to this account")
    ).toBeInTheDocument();
    expect(sdk.switchTo).not.toHaveBeenCalled();
  });

  it("hangs up a call that is still connecting when the URL moves on", async () => {
    const { rerender } = await renderConnected("ctx1");
    inCall("connecting");
    rerender(<ChatPage contextId="ctx1" />);

    nav.pathname = "/app/chat/ctx2";
    await act(async () => {
      rerender(<ChatPage contextId="ctx2" />);
    });
    expect(sdk.endCall).toHaveBeenCalledTimes(1);
  });

  it("New chat during a call clears the conversation (the SDK ends the call with it)", async () => {
    const { rerender } = await renderConnected("ctx1");
    inCall("active");
    rerender(<ChatPage contextId="ctx1" />);

    fireEvent.click(screen.getAllByRole("button", { name: /New chat/ })[0]);
    expect(router.push).toHaveBeenCalledWith("/app/chat");

    nav.pathname = "/app/chat";
    rerender(<ChatPage />);
    expect(sdk.clearCurrent).toHaveBeenCalledTimes(1);
    expect(sdk.createNew).toHaveBeenCalledTimes(1);
  });

  it("does not hang up when a new chat's call gets its URL (a draft that materialised)", () => {
    sdk.status = "draft";
    const { rerender } = render(<ChatPage />);
    sdk.liveContextId = "new1";
    inCall("connecting");
    rerender(<ChatPage />);
    nav.pathname = "/app/chat/new1";
    rerender(<ChatPage contextId="new1" />);
    expect(sdk.endCall).not.toHaveBeenCalled();
  });
});

describe("ChatPage — ?call=1 deep link", () => {
  it("starts exactly one call once the conversation has loaded, then strips the param", async () => {
    nav.search = "call=1";
    sdk.callAvailable = false; // nothing is open yet
    const { rerender } = await renderExisting("ctx1");
    // Gate passed, still connecting: no call yet.
    expect(contextsGet).toHaveBeenCalledWith("ctx1", true);
    expect(sdk.switchTo).toHaveBeenCalledWith("ctx1");
    expect(sdk.startCall).not.toHaveBeenCalled();

    sdk.liveContextId = "ctx1";
    sdk.status = "connected";
    sdk.callAvailable = true;
    await act(async () => {
      rerender(<ChatPage contextId="ctx1" />);
    });
    expect(sdk.startCall).toHaveBeenCalledTimes(1);
    expect(router.replace).toHaveBeenCalledWith("/app/chat/ctx1");
    expect(sdk.send).not.toHaveBeenCalled();

    // The call runs, ends, and the page re-renders with the param still in
    // the (mocked) URL: never a second call.
    inCall("active");
    rerender(<ChatPage contextId="ctx1" />);
    sdk.status = "connected";
    sdk.callStatus = "idle";
    sdk.callAvailable = true;
    rerender(<ChatPage contextId="ctx1" />);
    expect(sdk.startCall).toHaveBeenCalledTimes(1);
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("keeps the other query parameters", async () => {
    await renderConnected("ctx1", "call=1&tab=x");
    expect(sdk.startCall).toHaveBeenCalledTimes(1);
    expect(router.replace).toHaveBeenCalledWith("/app/chat/ctx1?tab=x");
  });

  it("waits for switchTo to fully resolve (message hydration) before calling", async () => {
    nav.search = "call=1";
    let resolveSwitch!: () => void;
    sdk.switchTo.mockImplementation(
      () =>
        new Promise<void>((r) => {
          resolveSwitch = r;
        })
    );
    const { rerender } = await renderExisting("ctx1");

    sdk.liveContextId = "ctx1";
    sdk.status = "connected";
    await act(async () => {
      rerender(<ChatPage contextId="ctx1" />);
    });
    expect(sdk.startCall).not.toHaveBeenCalled();

    await act(async () => {
      resolveSwitch();
    });
    expect(sdk.startCall).toHaveBeenCalledTimes(1);
    expect(router.replace).toHaveBeenCalledWith("/app/chat/ctx1");
  });

  it("starts no call on a conversation the access gate refuses", async () => {
    contextsGet.mockImplementation(async () => {
      throw new ApiError(403, { error: "Context does not belong to user" });
    });
    nav.search = "call=1";
    await renderExisting("theirs");
    expect(
      await screen.findByText("This conversation isn't available to this account")
    ).toBeInTheDocument();
    expect(sdk.startCall).not.toHaveBeenCalled();
    expect(sdk.switchTo).not.toHaveBeenCalled();
  });

  it("does not call a wrong context (URL and live id must match)", async () => {
    nav.search = "call=1";
    sdk.liveContextId = "ctx1"; // stale live context from before navigation
    sdk.status = "connected";
    await renderExisting("ctx2");
    expect(sdk.startCall).not.toHaveBeenCalled();
    expect(sdk.switchTo).toHaveBeenCalledWith("ctx2");
  });

  it("ignores other values of the param, and a new chat", async () => {
    await renderConnected("ctx1", "call=0");
    expect(sdk.startCall).not.toHaveBeenCalled();
    expect(router.replace).not.toHaveBeenCalled();
    cleanup();

    nav.pathname = "/app/chat";
    nav.search = "call=1";
    sdk.liveContextId = null;
    sdk.status = "draft";
    render(<ChatPage />);
    expect(sdk.startCall).not.toHaveBeenCalled();
  });

  it("in a browser that cannot make calls: opens the conversation in text, says so once and strips the param", async () => {
    sdk.callSupported = false;
    sdk.messages = [{ kind: "text", localId: "m1", sender: "ai", content: "Earlier answer" }];
    const { rerender } = await renderConnected("ctx1", "call=1");

    expect(sdk.startCall).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalledTimes(1);
    expect(toast.error).toHaveBeenCalledWith(
      "This browser can't make voice calls. The conversation is open in text."
    );
    expect(router.replace).toHaveBeenCalledWith("/app/chat/ctx1");
    // The conversation is there, in text, with the call button disabled.
    expect(screen.getByText("Earlier answer")).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Message" })).not.toBeDisabled();
    expect(screen.getByRole("button", { name: "Start voice call" })).toBeDisabled();

    rerender(<ChatPage contextId="ctx1" />);
    expect(toast.error).toHaveBeenCalledTimes(1);
  });

  it("only says so once the conversation has loaded, not while it is still opening", async () => {
    sdk.callSupported = false;
    nav.search = "call=1";
    const { rerender } = await renderExisting("ctx1");
    expect(sdk.switchTo).toHaveBeenCalledWith("ctx1");
    expect(toast.error).not.toHaveBeenCalled();

    sdk.liveContextId = "ctx1";
    sdk.status = "connected";
    await act(async () => {
      rerender(<ChatPage contextId="ctx1" />);
    });
    expect(toast.error).toHaveBeenCalledTimes(1);
  });

  it("with voice turned off on the page: no call controls, and the link opens the conversation in text", async () => {
    sdk.callEnabled = false;
    await renderConnected("ctx1", "call=1");

    expect(sdk.startCall).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalledWith(
      "Voice calls are turned off here. The conversation is open in text."
    );
    expect(router.replace).toHaveBeenCalledWith("/app/chat/ctx1");
    expect(screen.queryByRole("button", { name: "Start voice call" })).toBeNull();
    expect(screen.getByRole("textbox", { name: "Message" })).toBeInTheDocument();
  });

  it("waits, without a message, while a call is possible but not right now", async () => {
    // Supported and enabled, the conversation loaded and idle, but the SDK
    // says not now: nothing is concluded from that any more.
    sdk.callAvailable = false;
    const { rerender } = await renderConnected("ctx1", "call=1");
    expect(sdk.startCall).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
    expect(router.replace).not.toHaveBeenCalled();

    sdk.callAvailable = true;
    await act(async () => {
      rerender(<ChatPage contextId="ctx1" />);
    });
    expect(sdk.startCall).toHaveBeenCalledTimes(1);
    expect(router.replace).toHaveBeenCalledWith("/app/chat/ctx1");
  });

  it("with ?add_message= too: sends the text first and calls after the reply", async () => {
    const { rerender } = await renderConnected("ctx1", "add_message=hi&call=1");
    expect(sdk.send).toHaveBeenCalledTimes(1);
    expect(sdk.send).toHaveBeenCalledWith("hi");
    expect(router.replace).toHaveBeenCalledWith("/app/chat/ctx1?call=1");
    expect(sdk.startCall).not.toHaveBeenCalled();

    // The agent answers the text: no call can start meanwhile.
    nav.search = "call=1";
    sdk.status = "streaming";
    sdk.callAvailable = false;
    rerender(<ChatPage contextId="ctx1" />);
    expect(sdk.startCall).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();

    sdk.status = "connected";
    sdk.callAvailable = true;
    await act(async () => {
      rerender(<ChatPage contextId="ctx1" />);
    });
    expect(sdk.startCall).toHaveBeenCalledTimes(1);
    expect(router.replace).toHaveBeenLastCalledWith("/app/chat/ctx1");
    expect(sdk.send).toHaveBeenCalledTimes(1);
  });
});

describe("ChatPage — ?add_message during a call", () => {
  it("sends once the call is up, not while it connects", async () => {
    const { rerender } = await renderConnected("ctx1");
    inCall("connecting");
    nav.search = "add_message=hello";
    rerender(<ChatPage contextId="ctx1" />);
    expect(sdk.send).not.toHaveBeenCalled();

    inCall("active");
    await act(async () => {
      rerender(<ChatPage contextId="ctx1" />);
    });
    expect(sdk.send).toHaveBeenCalledTimes(1);
    expect(sdk.send).toHaveBeenCalledWith("hello");
  });
});
