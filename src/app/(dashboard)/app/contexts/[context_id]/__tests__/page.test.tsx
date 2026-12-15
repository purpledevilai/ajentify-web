import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import type { ApiContext } from "@/types/api";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useParams: () => ({ context_id: "ctx1" }),
}));

vi.mock("@ajentify/chat", () => ({ useGetPageData: () => {} }));

const toastError = vi.fn();
vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: (...a: unknown[]) => toastError(...a) },
}));

// The voice dialog pulls in the voice SDK UI; it only mounts on demand.
vi.mock("@/components/blocks/context-voice-session-dialog", () => ({
  ContextVoiceSessionDialog: () => null,
}));

const ensureLoaded = vi.fn();
vi.mock("@/lib/stores/models-store", () => ({
  useModelsStore: (sel: (s: unknown) => unknown) => sel({ data: [], ensureLoaded }),
}));
vi.mock("@/lib/stores/agents-store", () => ({
  useAgentsStore: (sel: (s: unknown) => unknown) => sel({ data: [], ensureLoaded }),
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

  it("links the Chat button to the full chat page for text contexts", async () => {
    get.mockResolvedValueOnce(context());
    render(<ContextDetailPage />);
    await screen.findByText("hello");

    const chat = screen.getByRole("link", { name: "Chat" });
    expect(chat).toHaveAttribute("href", "/app/chat/ctx1");
    expect(screen.queryByRole("button", { name: "Voice call" })).toBeNull();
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
