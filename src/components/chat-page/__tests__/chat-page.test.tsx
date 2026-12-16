import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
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
  | "error"
  | "disconnected";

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
  AjentifyProvider: ({ children }: { children: ReactNode }) => children,
  useChat: () => ({
    messages: sdk.messages,
    pendingResponse: null,
    status: sdk.status,
    agent: sdk.agent,
    hasContext: !!sdk.liveContextId || sdk.status === "draft",
    error: null,
    isDraft: sdk.status === "draft",
    // Mirrors the real SDK (`creating || isDraft`) — a draft counts as "preparing".
    isPreparingNewChat: sdk.status === "draft",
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
  for (const k of ["send", "switchTo", "createNew", "clearCurrent", "load", "ensureLoaded"] as const) {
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
