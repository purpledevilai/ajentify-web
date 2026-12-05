import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, fireEvent, within } from "@testing-library/react";
import type { ApiAPIKey } from "@/types/api";

// --- next/navigation (the data table reads the router) -----------------------
const router = { push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() };
vi.mock("next/navigation", () => ({
  useRouter: () => router,
  usePathname: () => "/app/api-keys",
  useSearchParams: () => new URLSearchParams(),
}));

// --- Aj page hooks: hand the test what the page registers --------------------
type PageData = {
  data: Record<string, unknown>;
  actions: Record<string, { description: string }>;
};
type ActionHandler = (key: string, args: Record<string, unknown>) => Promise<unknown>;
const page: { getData: (() => PageData) | null; doAction: ActionHandler | null } = {
  getData: null,
  doAction: null,
};
vi.mock("@ajentify/chat", () => ({
  useGetPageData: (getter: () => PageData) => {
    page.getData = getter;
  },
  useDoPageAction: (handler: ActionHandler) => {
    page.doAction = handler;
  },
}));

// --- API (the real store sits on top of this) --------------------------------
const listKeys = vi.fn();
const generateKey = vi.fn();
vi.mock("@/lib/api/api-keys", () => ({
  apiKeysApi: {
    list: (...a: unknown[]) => listKeys(...a),
    generate: (...a: unknown[]) => generateKey(...a),
  },
}));

import ApiKeysPage from "../page";
import { useApiKeysStore } from "@/lib/stores/api-keys-store";
import { useOrgStore } from "@/lib/stores/org-store";

const MINTED: ApiAPIKey = {
  api_key_id: "k_new",
  org_id: "o1",
  type: "org",
  token: "raw-token-shown-once-12345678",
  valid: true,
  created_at: 1_700_000_000,
} as ApiAPIKey;

async function renderPage() {
  render(<ApiKeysPage />);
  await waitFor(() => expect(useApiKeysStore.getState().loaded).toBe(true));
}

beforeEach(() => {
  page.getData = null;
  page.doAction = null;
  listKeys.mockReset();
  generateKey.mockReset();
  useApiKeysStore.getState().reset();
  useOrgStore.setState({ activeOrgId: "o1" });
  listKeys.mockResolvedValue({ api_keys: [] });
  generateKey.mockResolvedValue(MINTED);
});

describe("/app/api-keys — Aj's create_new page action", () => {
  it("opens a confirmation and creates nothing until the user confirms", async () => {
    await renderPage();

    const result = await page.doAction!("create_new", {});

    expect(result).toMatchObject({ ok: true, status: "awaiting_user_confirmation" });
    expect(result).not.toHaveProperty("api_key_id");
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Create a new API key?")).toBeInTheDocument();
    expect(generateKey).not.toHaveBeenCalled();

    fireEvent.click(within(dialog).getByRole("button", { name: "Create key" }));

    await waitFor(() =>
      expect(generateKey).toHaveBeenCalledWith({ org_id: "o1", type: "org", client_id: undefined }),
    );
    // The one-time token dialog is for the user; the action result never had it.
    expect(await screen.findByText("raw-token-shown-once-12345678")).toBeInTheDocument();
    expect(JSON.stringify(result)).not.toContain("raw-token");
  });

  it("creates nothing when the user declines", async () => {
    await renderPage();

    await page.doAction!("create_new", {});
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(generateKey).not.toHaveBeenCalled();
  });

  it("tells Aj the action only asks", async () => {
    await renderPage();

    const { data, actions } = page.getData!();
    expect(actions.create_new.description).toContain("confirmation dialog");
    expect(String(data.note)).toContain("confirmed by the user");
  });

  it("still creates at once from the page's own button", async () => {
    await renderPage();

    fireEvent.click(screen.getAllByRole("button", { name: "New API key" })[0]);

    await waitFor(() => expect(generateKey).toHaveBeenCalledTimes(1));
    expect(await screen.findByText("raw-token-shown-once-12345678")).toBeInTheDocument();
  });
});
