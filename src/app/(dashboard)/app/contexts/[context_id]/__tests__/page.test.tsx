import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import type { ApiContext } from "@/types/api";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useParams: () => ({ context_id: "ctx1" }),
}));

// The page data Aj reads, as the page registers it.
type PageData = { data: Record<string, unknown>; actions: Record<string, unknown> };
const page: { getData: (() => PageData) | null } = { getData: null };
vi.mock("@ajentify/chat", () => ({
  useGetPageData: (getter: () => PageData) => {
    page.getData = getter;
  },
}));

const toastError = vi.fn();
vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: (...a: unknown[]) => toastError(...a) },
}));

// The voice dialog pulls in the voice SDK UI; it only mounts on demand. The
// stand-in shows what it was opened with.
vi.mock("@/components/blocks/context-voice-session-dialog", () => ({
  ContextVoiceSessionDialog: (props: {
    open: boolean;
    contextId: string;
    clientId: string | null;
    agentName: string;
  }) =>
    props.open ? (
      <div
        data-testid="voice-dialog"
        data-context-id={props.contextId}
        data-client-id={props.clientId ?? ""}
        data-agent-name={props.agentName}
      />
    ) : null,
}));

const ensureLoaded = vi.fn();
// A models list with a voice row and a text row, and agents on each: the page
// must not read either to decide what it offers (only to label the model).
const stores = vi.hoisted(() => ({
  models: [
    { model: "gpt", model_provider: "openai" },
    { model: "rt", model_provider: "openai", is_realtime: true },
  ],
  agents: [
    { agent_id: "ag1", agent_name: "Concierge", model_id: "gpt" },
    { agent_id: "ag_voice", agent_name: "Voice bot", model_id: "rt" },
  ],
}));
vi.mock("@/lib/stores/models-store", () => ({
  useModelsStore: (sel: (s: unknown) => unknown) => sel({ data: stores.models, ensureLoaded }),
  useModelDefaultsStore: (sel: (s: unknown) => unknown) => sel({ defaults: null }),
}));
vi.mock("@/lib/stores/agents-store", () => ({
  useAgentsStore: (sel: (s: unknown) => unknown) => sel({ data: stores.agents, ensureLoaded }),
}));

const get = vi.fn();
vi.mock("@/lib/api/contexts", () => ({
  contextsApi: { get: (...a: unknown[]) => get(...a) },
}));

import ContextDetailPage from "../page";

function context(over: Partial<ApiContext> = {}): ApiContext {
  return {
    context_id: "ctx1",
    agent_id: "ag1",
    client_id: "c1",
    model_id: "gpt",
    system_prompt: "",
    messages: [{ sender: "human", message: "hello" }],
    created_at: 1,
    updated_at: 1,
    ...over,
  } as ApiContext;
}

beforeEach(() => {
  get.mockReset();
  toastError.mockReset();
  page.getData = null;
});

describe("ContextDetailPage refresh", () => {
  it("renders top and bottom Refresh buttons that re-fetch the context", async () => {
    get.mockResolvedValueOnce(context());
    render(<ContextDetailPage />);

    expect(await screen.findByText("hello")).toBeInTheDocument();
    expect(get).toHaveBeenCalledTimes(1);
    expect(get).toHaveBeenCalledWith("ctx1", true);

    const buttons = screen.getAllByRole("button", { name: "Refresh" });
    expect(buttons).toHaveLength(2);

    // Bottom button: re-fetches and renders the new message.
    get.mockResolvedValueOnce(
      context({
        messages: [
          { sender: "human", message: "hello" },
          { sender: "ai", message: "world" },
        ],
      })
    );
    fireEvent.click(buttons[1]);
    await waitFor(() => expect(get).toHaveBeenCalledTimes(2));
    expect(await screen.findByText("world")).toBeInTheDocument();
    expect(screen.getByText("Messages (2)")).toBeInTheDocument();

    // Top button: same fetch.
    get.mockResolvedValueOnce(context());
    fireEvent.click(screen.getAllByRole("button", { name: "Refresh" })[0]);
    await waitFor(() => expect(get).toHaveBeenCalledTimes(3));
    expect(toastError).not.toHaveBeenCalled();
  });

  it.each([
    ["a text conversation", context()],
    ["a conversation started as a voice call (voice row in model_id)", context({ agent_id: "ag_voice", model_id: "rt" })],
    ["a conversation with no model on its row", context({ model_id: null })],
  ])("offers both Chat and Voice call on %s", async (_label, ctx) => {
    get.mockResolvedValueOnce(ctx);
    render(<ContextDetailPage />);
    await screen.findByText("hello");

    // Chat continues in the full chat page.
    const chat = screen.getByRole("link", { name: "Chat" });
    expect(chat).toHaveAttribute("href", "/app/chat/ctx1");
    // Voice call opens on this same context.
    const call = screen.getByRole("button", { name: "Voice call" });
    expect(call).toBeEnabled();
    expect(screen.queryByTestId("voice-dialog")).toBeNull();
  });

  it("opens the voice dialog on this same context, also for a text conversation", async () => {
    get.mockResolvedValueOnce(context());
    render(<ContextDetailPage />);
    await screen.findByText("hello");
    expect(page.getData!().data.session_open).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: "Voice call" }));

    const dialog = await screen.findByTestId("voice-dialog");
    expect(dialog).toHaveAttribute("data-context-id", "ctx1");
    expect(dialog).toHaveAttribute("data-client-id", "c1");
    expect(dialog).toHaveAttribute("data-agent-name", "Concierge");
    expect(page.getData!().data.session_open).toBe(true);
    // Both actions stay in the header.
    expect(screen.getByRole("link", { name: "Chat" })).toBeInTheDocument();
  });

  it("tells Aj that both are offered, and no longer names one session kind", async () => {
    get.mockResolvedValueOnce(context());
    render(<ContextDetailPage />);
    await screen.findByText("hello");

    const { data } = page.getData!();
    expect(data).not.toHaveProperty("session_kind");
    expect(data).not.toHaveProperty("session_model_id");
    expect(data.context).toMatchObject({ model_id: "gpt", model_kind: "messaging" });
    const note = String(data.note);
    expect(note).toContain("Chat opens this context in the full chat page (/app/chat/<context_id>)");
    expect(note).toContain("Voice call opens a voice session on this same context");
    expect(note).not.toMatch(/realtime/i);
  });

  it("labels the context's model as its messaging model", async () => {
    get.mockResolvedValueOnce(context());
    render(<ContextDetailPage />);
    await screen.findByText("hello");
    expect(screen.getByText("Messaging model").nextElementSibling).toHaveTextContent("gpt");
  });

  it("labels a voice row on an older voice conversation as what it is, and still offers both", async () => {
    get.mockResolvedValueOnce(context({ agent_id: "ag_voice", model_id: "rt" }));
    render(<ContextDetailPage />);
    await screen.findByText("hello");

    expect(screen.getByText("Voice model").nextElementSibling).toHaveTextContent("rt");
    expect(screen.queryByText("Messaging model")).not.toBeInTheDocument();
    expect(page.getData!().data.context).toMatchObject({ model_id: "rt", model_kind: "voice" });
    expect(screen.getByRole("link", { name: "Chat" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Voice call" })).toBeEnabled();
  });

  it("says just 'Model' for a model the list does not have", async () => {
    get.mockResolvedValueOnce(context({ model_id: "retired-model" }));
    render(<ContextDetailPage />);
    await screen.findByText("hello");
    expect(screen.getByText("Model").nextElementSibling).toHaveTextContent("retired-model");
    expect(page.getData!().data.context).toMatchObject({ model_kind: null });
  });

  it("toasts and keeps the stale view when a refresh fails", async () => {
    get.mockResolvedValueOnce(context());
    render(<ContextDetailPage />);
    await screen.findByText("hello");

    get.mockRejectedValueOnce({ status: 500, body: { error: "boom" } });
    fireEvent.click(screen.getAllByRole("button", { name: "Refresh" })[0]);
    await waitFor(() => expect(toastError).toHaveBeenCalledWith("boom"));
    expect(screen.getByText("hello")).toBeInTheDocument();
    for (const b of screen.getAllByRole("button", { name: "Refresh" })) {
      expect(b).toBeEnabled();
    }
  });
});

describe("ContextDetailPage usage fields", () => {
  /** The value shown under a summary field's label. */
  const field = (label: string) =>
    screen.getByText(label).nextElementSibling as HTMLElement;

  it("shows how full the context window is and what the context has cost", async () => {
    get.mockResolvedValueOnce(context({ context_percentage: 42.4, total_cost: 0.0042 }));
    render(<ContextDetailPage />);
    await screen.findByText("hello");

    expect(field("Context used")).toHaveTextContent("Context 42%");
    const meter = screen.getByRole("meter", { name: "Context window used" });
    expect(field("Context used")).toContainElement(meter);
    expect(meter).toHaveAttribute("aria-valuenow", "42.4");
    expect(field("Cost")).toHaveTextContent("$0.0042");
  });

  it("shows a dash for each when the API has no value", async () => {
    get.mockResolvedValueOnce(context({ context_percentage: null, total_cost: null }));
    const { unmount } = render(<ContextDetailPage />);
    await screen.findByText("hello");

    expect(field("Context used")).toHaveTextContent(/^—$/);
    expect(field("Cost")).toHaveTextContent(/^—$/);
    expect(screen.queryByRole("meter")).toBeNull();
    unmount();

    // Older API responses leave the keys out altogether.
    get.mockResolvedValueOnce(context());
    render(<ContextDetailPage />);
    await screen.findByText("hello");

    expect(field("Context used")).toHaveTextContent(/^—$/);
    expect(field("Cost")).toHaveTextContent(/^—$/);
    expect(screen.queryByRole("meter")).toBeNull();
  });

  it("shows zero as a value, not as missing", async () => {
    get.mockResolvedValueOnce(context({ context_percentage: 0, total_cost: 0 }));
    render(<ContextDetailPage />);
    await screen.findByText("hello");

    expect(field("Context used")).toHaveTextContent("Context 0%");
    expect(field("Cost")).toHaveTextContent("$0.00");
  });

  it("updates both when Refresh reloads the context", async () => {
    get.mockResolvedValueOnce(context({ context_percentage: 10, total_cost: null }));
    render(<ContextDetailPage />);
    await screen.findByText("hello");
    expect(field("Context used")).toHaveTextContent("Context 10%");
    expect(field("Cost")).toHaveTextContent(/^—$/);

    get.mockResolvedValueOnce(context({ context_percentage: 96, total_cost: 1.25 }));
    fireEvent.click(screen.getAllByRole("button", { name: "Refresh" })[0]);

    await waitFor(() => expect(field("Context used")).toHaveTextContent("Context 96%"));
    expect(field("Cost")).toHaveTextContent("$1.25");
    expect(
      screen.getByText("Context 96%").closest("[data-level]")
    ).toHaveAttribute("data-level", "danger");
  });
});
